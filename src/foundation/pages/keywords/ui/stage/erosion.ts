/** 斜面の崩れと、雨粒による侵食の計算（CPU、描画には依存しない）。 */

const AROUND = [
  [-1, 0],
  [1, 0],
  [0, -1],
  [0, 1],
  [-1, -1],
  [1, -1],
  [-1, 1],
  [1, 1],
] as const;

/** 縦横に並べた点ごとに、周りの 8 点の番号を並べた表。外側は -1。 */
function neighborTable(columns: number, rows: number) {
  const links = new Int32Array(columns * rows * 8);
  for (let index = 0; index < columns * rows; index++) {
    for (const [side, [di, dj]] of AROUND.entries()) {
      const column = (index % columns) + di;
      const row = Math.floor(index / columns) + dj;
      const inside = column >= 0 && column < columns && row >= 0 && row < rows;
      links[index * 8 + side] = inside ? row * columns + column : -1;
    }
  }
  return links;
}

/**
 * 急すぎる斜面を崩す計算。
 * heights は点ごとの高さ、firm はこれまででいちばん低くなったときの高さ（それより上は、崩れてたまった土）。
 */
export function createTalus(options: {
  columns: number;
  rows: number;
  /** 点の間隔（m）。 */
  cell: number;
}) {
  const { columns, rows, cell } = options;
  const count = columns * rows;
  const heights = new Float32Array(count);
  const firm = new Float32Array(count);
  const steep = new Uint8Array(count);
  const delta = new Float32Array(count);
  const links = neighborTable(columns, rows);
  const reach = AROUND.map(([di, dj]) => Math.hypot(di, dj) * cell);

  /** index の点から side の側の隣へ、許される差を何 m 超えているか。 */
  const excess = (index: number, side: number, limit: number) => {
    const other = links[index * 8 + side] ?? -1;
    return other < 0
      ? 0
      : (heights[index] ?? 0) -
          (heights[other] ?? 0) -
          limit * (reach[side] ?? cell);
  };
  /** 超えた分に比例して、低い隣へ配る。 */
  const share = (
    index: number,
    limit: number,
    amount: number,
    total: number
  ) => {
    delta[index] = (delta[index] ?? 0) - amount;
    for (let side = 0; side < 8; side++) {
      const over = excess(index, side, limit);
      if (over > 0) {
        const other = links[index * 8 + side] ?? 0;
        delta[other] = (delta[other] ?? 0) + (amount * over) / total;
      }
    }
  };

  /**
   * 1 回分の崩れ。limit は崩れずにいられる傾き（水平 1 m あたりの高低差）、
   * rate はいちばん大きな超過のうち 1 回に動かす割合。0 なら、調べるだけで動かさない。
   * 急すぎる点の数と、いちばん急な傾きを返す。
   */
  const relax = (limit: number, rate: number) => {
    delta.fill(0);
    let steepCount = 0;
    let steepest = 0;
    for (let index = 0; index < count; index++) {
      let total = 0;
      let most = 0;
      let worst = 0;
      for (let side = 0; side < 8; side++) {
        const over = excess(index, side, limit);
        if (over > 0) {
          total += over;
          most = Math.max(most, over);
          worst = Math.max(worst, over / (reach[side] ?? cell));
        }
      }
      // わずかな超過は、崩れ終わったものとみなす
      const isSteep = worst > limit * 0.03;
      steep[index] = isSteep ? 1 : 0;
      steepCount += isSteep ? 1 : 0;
      steepest = Math.max(steepest, worst);
      if (total > 0 && rate > 0) {
        share(index, limit, most * rate, total);
      }
    }
    for (let index = 0; index < count; index++) {
      const next = (heights[index] ?? 0) + (delta[index] ?? 0);
      heights[index] = next;
      firm[index] = Math.min(firm[index] ?? 0, next);
    }
    return { steepCount, steepest: steepest + limit };
  };
  return { heights, firm, steep, relax };
}

/** 削るときに土を取る範囲（マス）。1 点だけから取ると、針で刺したような穴になる。 */
const BRUSH_RADIUS = 2;
/** 運べる土の量の係数と、通った水の量が平均の 1 倍増えるごとに足す分。 */
const CAPACITY = 0.45;
const CROWD_CAPACITY = 1.5;
const LEAST_CAPACITY = 0.01;
/** 運びきれない土のうち、1 歩で落とす割合。 */
const SETTLING = 0.2;
/** 1 歩で蒸発する水の割合。 */
const EVAPORATION = 0.004;
/** 下った高さが速さに変わる割合。高さの単位に合わせて決めた値で、重力加速度そのものではない。 */
const PULL = 4;
const LIFETIME = 240;
/** 地図のふちから、この幅（マス）では削る量を減らす。ふちが低くなると、土がたまる前に外へ流れ出てしまう。 */
const RIM = 8;
/** 雨粒をこれだけ流すと、通った水の記録は約 1/3 に薄れる。 */
const MEMORY = 20_000;

/**
 * 雨粒 1 粒ずつの侵食。heights はおよそ 0〜1 の高さ、firm はこれまででいちばん低い高さ。
 * 位置は、点の番号をそのまま座標にした値（0〜columns−1）で表す。
 * まとめて流すたびに settle を呼ぶと、水の集まり方が次の雨粒に反映される。
 */
export function createDroplets(options: {
  columns: number;
  rows: number;
  random: () => number;
}) {
  const { columns, rows, random } = options;
  const heights = new Float32Array(columns * rows);
  const firm = new Float32Array(columns * rows);
  const flow = new Float32Array(columns * rows);
  const brush: { offset: number; dx: number; dz: number; weight: number }[] =
    [];
  for (let dz = -BRUSH_RADIUS; dz <= BRUSH_RADIUS; dz++) {
    for (let dx = -BRUSH_RADIUS; dx <= BRUSH_RADIUS; dx++) {
      const weight = 1 - Math.hypot(dx, dz) / BRUSH_RADIUS;
      if (weight > 0) {
        brush.push({ offset: dz * columns + dx, dx, dz, weight });
      }
    }
  }
  const whole = brush.reduce((sum, { weight }) => sum + weight, 0);
  /** 点ごとの削れやすさ。ふちで 0、内側で 1。 */
  const softness = Float32Array.from({ length: columns * rows }, (_, index) => {
    const i = index % columns;
    const j = Math.floor(index / columns);
    return Math.min(1, Math.min(i, columns - 1 - i, j, rows - 1 - j) / RIM);
  });
  let flowMean = 1;

  /** (x, z) の高さと、右・手前への傾き。周りの 4 点から補間する。 */
  const sample = (x: number, z: number) => {
    const i = Math.floor(x);
    const j = Math.floor(z);
    const u = x - i;
    const v = z - j;
    const at = j * columns + i;
    const a = heights[at] ?? 0;
    const b = heights[at + 1] ?? 0;
    const c = heights[at + columns] ?? 0;
    const d = heights[at + columns + 1] ?? 0;
    return {
      height: (a * (1 - u) + b * u) * (1 - v) + (c * (1 - u) + d * u) * v,
      slopeX: (b - a) * (1 - v) + (d - c) * v,
      slopeZ: (c - a) * (1 - u) + (d - b) * u,
    };
  };
  /** 周りの 4 点に分けて足す。 */
  const spread = (
    field: Float32Array,
    x: number,
    z: number,
    amount: number
  ) => {
    const i = Math.floor(x);
    const j = Math.floor(z);
    const u = x - i;
    const v = z - j;
    const at = j * columns + i;
    field[at] = (field[at] ?? 0) + amount * (1 - u) * (1 - v);
    field[at + 1] = (field[at + 1] ?? 0) + amount * u * (1 - v);
    field[at + columns] = (field[at + columns] ?? 0) + amount * (1 - u) * v;
    field[at + columns + 1] = (field[at + columns + 1] ?? 0) + amount * u * v;
  };
  /** 筆の範囲から削り、削れた量を返す。 */
  const carve = (x: number, z: number, amount: number) => {
    const i = Math.round(x);
    const j = Math.round(z);
    let taken = 0;
    for (const { offset, dx, dz, weight } of brush) {
      const inside =
        i + dx >= 0 && i + dx < columns && j + dz >= 0 && j + dz < rows;
      if (inside) {
        const at = j * columns + i + offset;
        const now = heights[at] ?? 0;
        const cut = Math.min(
          now,
          ((amount * weight) / whole) * (softness[at] ?? 0)
        );
        heights[at] = now - cut;
        firm[at] = Math.min(firm[at] ?? 0, now - cut);
        taken += cut;
      }
    }
    return taken;
  };

  /**
   * 雨粒を 1 粒、消えるまで流す。path を渡すと、通った位置と高さを順に入れる。
   * erode は余裕のうち 1 歩で削る割合、inertia は前の向きを残す割合。
   */
  const run = (
    erode: number,
    inertia: number,
    path?: { x: number; z: number; height: number }[]
  ) => {
    let x = random() * (columns - 2);
    let z = random() * (rows - 2);
    let headingX = 0;
    let headingZ = 0;
    let speed = 1;
    let water = 1;
    let sediment = 0;
    for (let step = 0; step < LIFETIME; step++) {
      const here = sample(x, z);
      path?.push({ x, z, height: here.height });
      spread(flow, x, z, water);
      headingX = headingX * inertia - here.slopeX * (1 - inertia);
      headingZ = headingZ * inertia - here.slopeZ * (1 - inertia);
      const length = Math.hypot(headingX, headingZ);
      if (length < 1e-7) {
        break;
      }
      headingX /= length;
      headingZ /= length;
      const nextX = x + headingX;
      const nextZ = z + headingZ;
      const isOutside =
        nextX < 0 || nextX >= columns - 1 || nextZ < 0 || nextZ >= rows - 1;
      if (isOutside) {
        return;
      }
      const rise = sample(nextX, nextZ).height - here.height;
      // 水が多く通る所ほど、たくさん運べる。ここが深くなり、さらに水が集まる
      const passed = flow[Math.round(z) * columns + Math.round(x)] ?? 0;
      const strength = CAPACITY + (CROWD_CAPACITY * passed) / flowMean;
      const capacity = Math.max(
        -rise * speed * water * strength,
        LEAST_CAPACITY * water
      );
      if (rise > 0 || sediment > capacity) {
        const amount =
          rise > 0
            ? Math.min(rise, sediment)
            : (sediment - capacity) * SETTLING;
        spread(heights, x, z, amount);
        sediment -= amount;
      } else {
        sediment += carve(x, z, Math.min((capacity - sediment) * erode, -rise));
      }
      speed = Math.sqrt(Math.max(0, speed * speed - rise * PULL));
      water *= 1 - EVAPORATION;
      x = nextX;
      z = nextZ;
    }
    // 途中で止まった雨粒が運んでいた土は、その場に残す
    spread(heights, x, z, sediment);
  };
  /** 古い通り道の記録を薄れさせ、平均を取り直す。amount は前回から流した雨粒の数。 */
  const settle = (amount: number) => {
    const fade = Math.exp(-amount / MEMORY);
    let sum = 0;
    for (let index = 0; index < flow.length; index++) {
      const next = (flow[index] ?? 0) * fade;
      flow[index] = next;
      sum += next;
    }
    flowMean = Math.max(sum / flow.length, 1e-3);
  };
  /** 点を通った水の量が、平均の何倍か。 */
  const crowd = (index: number) => (flow[index] ?? 0) / flowMean;
  const reset = (start: Float32Array) => {
    heights.set(start);
    firm.set(start);
    flow.fill(0);
    flowMean = 1;
  };
  return { heights, firm, run, settle, crowd, reset };
}
