/** 並列の累積和（スキャン）を、段ごとの値と、値の受け渡しの表にする。 */

export type ScanRow = {
  name: string;
  /** 狭い画面で使う短い名前。 */
  short: string;
  values: readonly number[];
  /** そのマスの値を作るのに使った、1 つ上の段のマス。 */
  parents: readonly (readonly number[])[];
  /** この段で足し算をしたマス。 */
  added: ReadonlySet<number>;
  /** この段で、足し算をせずに、ほかのマスの値を受け取ったマス。 */
  moved: ReadonlySet<number>;
};

const NONE: ReadonlySet<number> = new Set();

const inputRow = (values: readonly number[]): ScanRow => ({
  name: "元の値",
  short: "元の値",
  values,
  parents: values.map(() => []),
  added: NONE,
  moved: NONE,
});

/** ヒリスとスティールの方法。offset 個前の値を、全員が同時に足す。 */
export function hillisSteele(input: readonly number[]) {
  const rows = [inputRow(input)];
  let values = input;
  for (let offset = 1; offset < input.length; offset *= 2) {
    const before = values;
    const added = new Set<number>();
    values = before.map((value, i) => {
      if (i < offset) {
        return value;
      }
      added.add(i);
      return value + (before[i - offset] ?? 0);
    });
    rows.push({
      name: `${offset} 個前の値を足す`,
      short: `${offset} 個前`,
      values,
      parents: values.map((_, i) => (i < offset ? [i] : [i, i - offset])),
      added,
      moved: NONE,
    });
  }
  return rows;
}

/** 2 個 1 組のまとまりの、右側のマス。d は組の中の距離。 */
function rightEnds(length: number, d: number) {
  const ends: number[] = [];
  for (let i = 2 * d - 1; i < length; i += 2 * d) {
    ends.push(i);
  }
  return ends;
}

/** ブレロックの方法。上りで部分和の木を作り、下りで配り直す。結果は排他的スキャン。長さは 2 の累乗。 */
export function blelloch(input: readonly number[]) {
  const { length } = input;
  const rows = [inputRow(input)];
  const values = [...input];
  for (let d = 1; d < length; d *= 2) {
    const parents = values.map((_, i) => [i]);
    const ends = rightEnds(length, d);
    for (const i of ends) {
      values[i] = (values[i] ?? 0) + (values[i - d] ?? 0);
      parents[i] = [i, i - d];
    }
    rows.push({
      name: `上り：${d} 離れた和をまとめる`,
      short: `上り ${d}`,
      values: [...values],
      parents,
      added: new Set(ends),
      moved: NONE,
    });
  }
  const last = length - 1;
  values[last] = 0;
  rows.push({
    name: "右端を 0 にする",
    short: "右端を 0",
    values: [...values],
    parents: values.map((_, i) => (i === last ? [] : [i])),
    added: NONE,
    moved: new Set([last]),
  });
  for (let d = length / 2; d >= 1; d /= 2) {
    const parents = values.map((_, i) => [i]);
    const ends = rightEnds(length, d);
    for (const i of ends) {
      const left = values[i - d] ?? 0;
      const right = values[i] ?? 0;
      values[i - d] = right;
      values[i] = right + left;
      parents[i - d] = [i];
      parents[i] = [i, i - d];
    }
    rows.push({
      name: `下り：${d} 離れた組へ配る`,
      short: `下り ${d}`,
      values: [...values],
      parents,
      added: new Set(ends),
      moved: new Set(ends.map((i) => i - d)),
    });
  }
  return rows;
}

/** 自分より手前の値の合計を、1 つずつ足して求める。 */
export function exclusiveScan(values: readonly number[]) {
  let sum = 0;
  return values.map((value) => {
    const before = sum;
    sum += value;
    return before;
  });
}

/** 選んだマスから上の段へたどり、その値の元になったマスを、段ごとに集める。 */
export function traceSources(
  rows: readonly ScanRow[],
  row: number,
  column: number
) {
  const reached = Array.from({ length: row + 1 }, () => new Set<number>());
  reached[row]?.add(column);
  for (let r = row; r > 0; r--) {
    for (const c of reached[r] ?? []) {
      for (const parent of rows[r]?.parents[c] ?? []) {
        reached[r - 1]?.add(parent);
      }
    }
  }
  return reached;
}
