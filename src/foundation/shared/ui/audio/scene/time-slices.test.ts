import { afterEach, beforeEach, expect, it, vi } from "vite-plus/test";
import { advanceSlice, runInSlices } from "./time-slices";

const progress: number[] = [];
let clock = 0;

/** 1 歩に 3 ms かかる、10 歩の仕事。 */
function* work() {
  for (let step = 1; step <= 10; step += 1) {
    clock += 3;
    progress.push(step);
    yield;
  }
  return "完成";
}

beforeEach(() => {
  clock = 0;
  progress.length = 0;
  vi.spyOn(performance, "now").mockImplementation(() => clock);
});
afterEach(() => vi.restoreAllMocks());

it("決めた時間を超えたところで手を止め、続きから再開する", () => {
  const steps = work();
  expect(advanceSlice(steps).done).toBe(false);
  expect(progress).toStrictEqual([1, 2, 3]);
  expect(advanceSlice(steps).done).toBe(false);
  expect(progress).toHaveLength(6);
  advanceSlice(steps);
  expect(advanceSlice(steps)).toStrictEqual({ done: true, value: "完成" });
});

it("区切りごとに順番を譲り、待っていた処理を先に済ませてから結果を返す", async () => {
  const seen: number[] = [];
  const result = runInSlices(work());
  setTimeout(() => {
    seen.push(progress.length);
  });
  await expect(result).resolves.toBe("完成");
  expect(progress).toHaveLength(10);
  expect(seen).toHaveLength(1);
  expect(seen[0]).toBeLessThan(10);
});
