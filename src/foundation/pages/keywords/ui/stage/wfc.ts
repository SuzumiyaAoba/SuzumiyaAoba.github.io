/** 隣の向き。奥・右・手前・左の順で、向かい合う向きは 2 つ先になる。 */
export const WAYS = [
  [0, -1],
  [1, 0],
  [0, 1],
  [-1, 0],
] as const;

/** タイルの決まり。候補の集まりは、タイルの番号をビットにした整数で表す。 */
export type TileRules = {
  /** 選ばれやすさ。 */
  weights: readonly number[];
  /** beside[タイル][向き]：その向きの隣に置けるタイルの集まり。 */
  beside: readonly (readonly number[])[];
};

export const isSingle = (options: number) =>
  options !== 0 && (options & (options - 1)) === 0;
export const tilesIn = (options: number, kinds: number) =>
  Array.from({ length: kinds }, (_, tile) => tile).filter(
    (tile) => ((options >> tile) & 1) === 1
  );

/** 1 手前の状態。行き詰まったら、ここへ戻って別のタイルを選ぶ。 */
type Choice = { before: Uint32Array; cell: number; tile: number };

/**
 * 波動関数崩壊。候補のいちばん絞られたマスから 1 つずつ決め、隣の候補を減らしていく。
 * weightAt は、マスの場所に応じて、選ばれやすさに掛ける倍率を返す。
 */
export function createWave(options: {
  columns: number;
  rows: number;
  rules: TileRules;
  random: () => number;
  /** 外周の外へ向けて置けないタイルを除いた、はじめの候補。 */
  initial: (column: number, row: number) => number;
  weightAt?: (cell: number, tile: number) => number;
}) {
  const { columns, rows, rules, random } = options;
  const count = columns * rows;
  const kinds = rules.weights.length;
  let cells: Uint32Array = new Uint32Array(count);
  let history: Choice[] = [];
  let retreats = 0;

  const neighborOf = (cell: number, way: number) => {
    const [dx, dy] = WAYS[way] ?? [0, 0];
    const column = (cell % columns) + dx;
    const row = Math.floor(cell / columns) + dy;
    const isInside = column >= 0 && row >= 0 && column < columns && row < rows;
    return isInside ? row * columns + column : -1;
  };

  /** 候補のどれかの隣に置けるタイルを、全部合わせたもの。 */
  const supported = (candidates: number, way: number) => {
    let allowed = 0;
    for (let tile = 0; tile < kinds; tile++) {
      if ((candidates >> tile) & 1) {
        const beside = rules.beside[tile]?.[way] ?? 0;
        allowed |= beside;
      }
    }
    return allowed;
  };

  /** starts から、候補の変化を隣へ伝える。候補のないマスが出たら false を返す。 */
  const propagate = (starts: readonly number[]) => {
    const queue = [...starts];
    while (queue.length > 0) {
      const cell = queue.pop() ?? 0;
      for (const way of WAYS.keys()) {
        const next = neighborOf(cell, way);
        if (next < 0) {
          continue;
        }
        const before = cells[next] ?? 0;
        const after = before & supported(cells[cell] ?? 0, way);
        if (after === before) {
          continue;
        }
        cells[next] = after;
        if (after === 0) {
          return false;
        }
        queue.push(next);
      }
    }
    return true;
  };

  const restart = () => {
    cells = Uint32Array.from({ length: count }, (_, cell) =>
      options.initial(cell % columns, Math.floor(cell / columns))
    );
    history = [];
    propagate([...cells.keys()]);
  };
  restart();

  const weightOf = (cell: number, tile: number) =>
    (rules.weights[tile] ?? 1) * (options.weightAt?.(cell, tile) ?? 1);

  /** 選ばれやすさを考えに入れた、候補のばらけ具合（シャノンのエントロピー）。 */
  const entropyOf = (cell: number, candidates: number) => {
    let total = 0;
    let sum = 0;
    for (let tile = 0; tile < kinds; tile++) {
      if ((candidates >> tile) & 1) {
        const weight = weightOf(cell, tile);
        total += weight;
        sum += weight * Math.log(weight);
      }
    }
    return Math.log(total) - sum / total;
  };

  /** 次に決めるマス。どのマスも決まっていれば -1。 */
  const nextCell = () => {
    let best = -1;
    let least = Number.POSITIVE_INFINITY;
    for (const [cell, candidates] of cells.entries()) {
      if (!isSingle(candidates)) {
        // 同じエントロピーのマスが並んだときに、いつも端から選ばないようにする
        const entropy = entropyOf(cell, candidates) + random() * 1e-3;
        if (entropy < least) {
          least = entropy;
          best = cell;
        }
      }
    }
    return best;
  };

  const pick = (cell: number) => {
    const candidates = tilesIn(cells[cell] ?? 0, kinds);
    const total = candidates.reduce((sum, t) => sum + weightOf(cell, t), 0);
    let rest = random() * total;
    for (const tile of candidates) {
      rest -= weightOf(cell, tile);
      if (rest <= 0) {
        return tile;
      }
    }
    return candidates.at(-1) ?? 0;
  };

  /** 直前の選択に戻り、選んだタイルを候補から外す。それも行き詰まれば、さらに戻る。 */
  const retreat = () => {
    for (let last = history.pop(); last; last = history.pop()) {
      retreats++;
      cells = last.before;
      cells[last.cell] = (cells[last.cell] ?? 0) & ~(1 << last.tile);
      if (cells[last.cell] !== 0 && propagate([last.cell])) {
        return;
      }
    }
    restart();
  };

  /**
   * マスを 1 つ決めて、影響を伝える。cell と tile を省くと、次に決めるマスを自分で選ぶ。
   * 行き詰まったときは onStuck に従い、何が起きたかを返す。
   */
  const decide = (
    onStuck: "retreat" | "restart",
    cell = nextCell(),
    tile = cell < 0 ? 0 : pick(cell)
  ): "decided" | "stuck" | "done" => {
    if (cell < 0) {
      return "done";
    }
    history.push({ before: new Uint32Array(cells), cell, tile });
    cells[cell] = 1 << tile;
    if (propagate([cell])) {
      return "decided";
    }
    if (onStuck === "retreat") {
      retreat();
    } else {
      retreats++;
      restart();
    }
    return "stuck";
  };

  return {
    cells: () => cells as Readonly<Uint32Array>,
    /** 行き詰まって戻った回数。 */
    retreats: () => retreats,
    nextCell,
    decide,
  };
}
export type Wave = ReturnType<typeof createWave>;
