import { Vector3 } from "three";

export type Twig = {
  at: Vector3;
  /** 1 つ根元側の節。根元の節だけ -1。 */
  parent: number;
  children: number[];
};

/** 節の新しい位置が、すでにある枝とほとんど同じと見なす距離（節の長さに対する割合）。 */
const SAME = 0.25;

/**
 * 空間占有法。誘引点の集まりへ向かって、root から節を伸ばしていく。
 * step は 1 回に伸びる長さ（節の長さ）、most は節の数の上限。
 */
export function createColony(options: {
  attractors: readonly Vector3[];
  root: Vector3;
  step: number;
  most: number;
}) {
  const { step, most } = options;
  const twigs: Twig[] = [];
  /** 残っている誘引点の数。消えた誘引点は、並びの後ろへ追いやる。 */
  let remaining = options.attractors.length;
  const points = new Float32Array(remaining * 3);
  for (const [index, at] of options.attractors.entries()) {
    at.toArray(points, index * 3);
  }
  /** 誘引点ごとの、いちばん近い節と、そこまでの距離の 2 乗。 */
  const nearest = new Int32Array(remaining).fill(-1);
  const gaps = new Float32Array(remaining).fill(Number.POSITIVE_INFINITY);

  const add = (at: Vector3, parent: number) => {
    twigs.push({ at, parent, children: [] });
    twigs[parent]?.children.push(twigs.length - 1);
  };

  /** 新しく増えた節（first 番目から後ろ）だけと比べて、いちばん近い節を選び直す。 */
  const refresh = (first: number) => {
    for (let index = first; index < twigs.length; index++) {
      const { x, y, z } = twigs[index]?.at ?? options.root;
      for (let point = 0; point < remaining; point++) {
        const dx = (points[point * 3] ?? 0) - x;
        const dy = (points[point * 3 + 1] ?? 0) - y;
        const dz = (points[point * 3 + 2] ?? 0) - z;
        const gap = dx * dx + dy * dy + dz * dz;
        if (gap < (gaps[point] ?? 0)) {
          gaps[point] = gap;
          nearest[point] = index;
        }
      }
    }
  };
  add(options.root, -1);
  refresh(0);

  /** 最後の誘引点を point の場所へ移して、1 つ減らす。 */
  const remove = (point: number) => {
    remaining--;
    points.copyWithin(point * 3, remaining * 3, remaining * 3 + 3);
    nearest[point] = nearest[remaining] ?? -1;
    gaps[point] = gaps[remaining] ?? 0;
  };

  /** 誘引点に届くまで、幹をまっすぐ上へ伸ばす。top を超えたらあきらめる。 */
  const raise = (influence: number, top: number) => {
    for (;;) {
      const tip = twigs.length - 1;
      const at = twigs[tip]?.at;
      const alive = gaps.subarray(0, remaining);
      const isReached = alive.some((gap) => gap < influence ** 2);
      if (!at || isReached || at.y >= top) {
        return;
      }
      add(at.clone().setY(at.y + step), tip);
      refresh(tip + 1);
    }
  };

  /** 節ごとに、自分を引っぱる誘引点への向き（長さ 1）を足し合わせる。 */
  const pull = (influence: number) => {
    const sums = new Map<number, Vector3>();
    const toward = new Vector3();
    for (let point = 0; point < remaining; point++) {
      const index = nearest[point] ?? -1;
      const twig = twigs[index];
      if (twig && (gaps[point] ?? 0) < influence ** 2) {
        toward
          .fromArray(points, point * 3)
          .sub(twig.at)
          .normalize();
        const sum = sums.get(index);
        if (sum) {
          sum.add(toward);
        } else {
          sums.set(index, toward.clone());
        }
      }
    }
    return sums;
  };

  /** 1 回分の成長。伸びた節の数を返す。 */
  const grow = (influence: number, kill: number) => {
    const first = twigs.length;
    for (const [index, sum] of pull(influence)) {
      const twig = twigs[index];
      // 引っぱる力がちょうど釣り合った節は、向きが決まらないので伸ばさない
      const isBalanced = sum.lengthSq() < 1e-8;
      if (!twig || isBalanced || twigs.length >= most) {
        continue;
      }
      const at = twig.at.clone().addScaledVector(sum.normalize(), step);
      // 反対向きの誘引点に引っぱられ続ける節は、同じ枝を何度も出すので止める
      const isRepeat = twig.children.some(
        (child) => (twigs[child]?.at.distanceTo(at) ?? step) < step * SAME
      );
      if (!isRepeat) {
        add(at, index);
      }
    }
    refresh(first);
    for (let point = remaining - 1; point >= 0; point--) {
      if ((gaps[point] ?? 0) < kill ** 2) {
        remove(point);
      }
    }
    return twigs.length - first;
  };

  return {
    twigs: twigs as readonly Twig[],
    /** 残っている誘引点を順に渡す。twig は、引っぱっている節（届かないときは undefined）。 */
    eachAttractor: (
      influence: number,
      visit: (at: readonly [number, number, number], twig?: Twig) => void
    ) => {
      for (let point = 0; point < remaining; point++) {
        const [x = 0, y = 0, z = 0] = points.subarray(point * 3, point * 3 + 3);
        const isPulling = (gaps[point] ?? 0) < influence ** 2;
        visit([x, y, z], isPulling ? twigs[nearest[point] ?? -1] : undefined);
      }
    },
    remaining: () => remaining,
    raise,
    grow,
  };
}

/**
 * パイプモデルによる、節ごとの半径。枝先を tip とし、枝分かれの所では
 * 「半径の exponent 乗」を足し合わせて、根元側の太さを決める。
 */
export function pipeRadii(
  twigs: readonly Twig[],
  tip: number,
  exponent: number
) {
  const power = new Float64Array(twigs.length);
  // 子は親より後ろに並ぶので、後ろから順に親へ足し込む
  for (let index = twigs.length - 1; index >= 0; index--) {
    const twig = twigs[index];
    if (twig) {
      power[index] ||= tip ** exponent;
      if (twig.parent >= 0) {
        power[twig.parent] = (power[twig.parent] ?? 0) + (power[index] ?? 0);
      }
    }
  }
  return power.map((value) => value ** (1 / exponent));
}
