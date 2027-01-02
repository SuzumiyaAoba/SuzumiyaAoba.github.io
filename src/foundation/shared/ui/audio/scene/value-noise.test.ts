import { expect, it } from "vite-plus/test";
import { createNoiseRows, createRandom } from "./value-noise";

it("乱数は、C++ の minstd_rand と同じ並びになる", () => {
  const random = createRandom(1);
  let value = 0;
  for (let count = 0; count < 10_000; count += 1) {
    value = random();
  }
  // 規格が定める 10,000 番目の値。割り算を省いた計算が正しいことを表す。
  expect(Math.round(value * (2 ** 31 - 1))).toBe(399_268_537);
});

it("格子点の値を通り、端と端が滑らかにつながる模様を作る", () => {
  const cells = 4;
  const size = 32;
  const random = createRandom(7);
  const samples = Array.from({ length: cells ** 2 }, random);
  const readRow = createNoiseRows(samples, cells, size);
  const rows = Array.from({ length: size }, (_, row) => {
    const values = new Float64Array(size);
    readRow(row, values);
    return [...values];
  });
  for (const [index, sample] of samples.entries()) {
    const row = Math.floor(index / cells) * (size / cells);
    const column = (index % cells) * (size / cells);
    expect(rows[row]?.[column]).toBeCloseTo(sample);
  }
  const steepest = Math.max(
    ...rows.flatMap((row, y) =>
      row.flatMap((value, x) => [
        Math.abs(value - (row[(x + 1) % size] ?? 0)),
        Math.abs(value - (rows[(y + 1) % size]?.[x] ?? 0)),
      ])
    )
  );
  // 1 画素での変化は、滑らかにつないだ曲線のいちばん急な所を超えない。
  expect(steepest).toBeLessThanOrEqual((1.5 * cells) / size);
});
