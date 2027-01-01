import { describe, expect, it } from "vite-plus/test";
import { blelloch, exclusiveScan, hillisSteele, traceSources } from "./scan";

const input = [3, 1, 4, 1, 5, 9, 2, 6];
const exclusive = [0, 3, 4, 8, 9, 14, 23, 25];
const inclusive = [3, 4, 8, 9, 14, 23, 25, 31];

const additions = (rows: ReturnType<typeof blelloch>) =>
  rows.reduce((sum, row) => sum + row.added.size, 0);

describe("scan", () => {
  it("sums everything before each value one by one", () => {
    expect(exclusiveScan(input)).toStrictEqual(exclusive);
  });

  it("reaches the inclusive scan in log2(n) steps with Hillis–Steele", () => {
    const rows = hillisSteele(input);
    expect(rows).toHaveLength(1 + 3);
    expect(rows.at(-1)?.values).toStrictEqual(inclusive);
    // 段ごとに n − offset 回ずつ足す
    expect(additions(rows)).toBe(7 + 6 + 4);
  });

  it("reaches the exclusive scan with 2(n − 1) additions with Blelloch", () => {
    const rows = blelloch(input);
    expect(rows.at(-1)?.values).toStrictEqual(exclusive);
    expect(additions(rows)).toBe(2 * (input.length - 1));
  });

  it("traces a result back to every value it was made from", () => {
    const rows = hillisSteele(input);
    const reached = traceSources(rows, rows.length - 1, 5);
    expect([...(reached[0] ?? [])].toSorted((a, b) => a - b)).toStrictEqual([
      0, 1, 2, 3, 4, 5,
    ]);
  });
});
