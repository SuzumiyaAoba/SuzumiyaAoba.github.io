/** 縦横に並べたマス。番号は、奥の行から、左の列から数える。 */
export type Board = { columns: number; rows: number };

const sides = [
  [1, 0],
  [-1, 0],
  [0, 1],
  [0, -1],
] as const;

/** 上下左右の隣のマス。盤の外は含めない。 */
function neighborsOf({ columns, rows }: Board, index: number) {
  const column = index % columns;
  const row = Math.floor(index / columns);
  return sides.flatMap(([dx, dy]) => {
    const x = column + dx;
    const y = row + dy;
    const isInside = x >= 0 && y >= 0 && x < columns && y < rows;
    return isInside ? [y * columns + x] : [];
  });
}

/** 周りの 8 マスのうち、1 のマスの数。盤の外は outside とみなす。 */
export function countAround(
  { columns, rows }: Board,
  cells: Uint8Array,
  index: number,
  outside: 0 | 1
) {
  const column = index % columns;
  const row = Math.floor(index / columns);
  let count = 0;
  for (let y = row - 1; y <= row + 1; y++) {
    for (let x = column - 1; x <= column + 1; x++) {
      const isInside = x >= 0 && y >= 0 && x < columns && y < rows;
      const at = y * columns + x;
      if (at !== index || !isInside) {
        count += isInside ? (cells[at] ?? 0) : outside;
      }
    }
  }
  return count;
}

/** 周りの 1 の数から、次の状態を決めるルール。 */
export type Rule = {
  /** 0 のマスが 1 になる条件。 */
  birth: (count: number) => boolean;
  /** 1 のマスが 1 のまま残る条件。 */
  survive: (count: number) => boolean;
  outside: 0 | 1;
};

export const nextState = (rule: Rule, now: number, count: number) => {
  const isFilled = now === 1 ? rule.survive(count) : rule.birth(count);
  return isFilled ? 1 : 0;
};

/** 全部のマスを同時に更新する。結果は新しい配列に書き、元の配列は変えない。 */
export const evolve = (board: Board, cells: Uint8Array, rule: Rule) =>
  cells.map((now, index) =>
    nextState(rule, now, countAround(board, cells, index, rule.outside))
  );

/** 値が 0 のマスを、上下左右のつながりごとに分け、番号を付ける。 */
export function labelRegions(board: Board, cells: Uint8Array) {
  const regionOf = new Int32Array(cells.length).fill(-1);
  const sizes: number[] = [];
  for (const [start, value] of cells.entries()) {
    if (value !== 0 || regionOf[start] !== -1) {
      continue;
    }
    const region = sizes.length;
    const queue = [start];
    regionOf[start] = region;
    for (const cell of queue) {
      for (const next of neighborsOf(board, cell)) {
        if (cells[next] === 0 && regionOf[next] === -1) {
          regionOf[next] = region;
          queue.push(next);
        }
      }
    }
    sizes.push(queue.length);
  }
  return { regionOf, sizes, largest: sizes.indexOf(Math.max(0, ...sizes)) };
}

/** 領域 from のふちから領域 to まで、壁を掘って進む最短の道。通るマスの番号を返す。 */
export function digBetween(
  board: Board,
  regionOf: Int32Array,
  from: number,
  to: number
) {
  const cameFrom = new Int32Array(regionOf.length).fill(-2);
  const queue: number[] = [];
  for (const [index, region] of regionOf.entries()) {
    if (region === from) {
      cameFrom[index] = -1;
      queue.push(index);
    }
  }
  for (const cell of queue) {
    if (regionOf[cell] === to) {
      const path: number[] = [];
      for (let at = cell; at >= 0; at = cameFrom[at] ?? -1) {
        path.push(at);
      }
      return path;
    }
    for (const next of neighborsOf(board, cell)) {
      if (cameFrom[next] === -2) {
        cameFrom[next] = cell;
        queue.push(next);
      }
    }
  }
  return [];
}

/** 森のマスの状態。burning から数が減っていき、燃え尽きると burnt になる。 */
export const forest = { ground: 0, tree: 1, burnt: 2, burning: 7 } as const;
export const isBurning = (state: number) => state > forest.burnt;

/** 燃えている木の上下左右の木に、確率 chance で火が移る。 */
export const spreadFire = (
  board: Board,
  cells: Uint8Array,
  chance: number,
  random: () => number
) =>
  cells.map((now, index) => {
    if (isBurning(now)) {
      return now - 1;
    }
    const caught =
      now === forest.tree &&
      neighborsOf(board, index).some(
        (next) => isBurning(cells[next] ?? 0) && random() < chance
      );
    return caught ? forest.burning : now;
  });

/** 上下左右の、燃えている木の数。 */
export const flamesAround = (board: Board, cells: Uint8Array, index: number) =>
  neighborsOf(board, index).filter((next) => isBurning(cells[next] ?? 0))
    .length;
