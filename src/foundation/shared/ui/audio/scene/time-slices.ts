// 操作への応答を妨げないよう、一度に続けて働く時間を区切る。
const sliceDuration = 8; // ms

/** yield で区切られた処理を、一度に許された時間だけ進める。 */
export function advanceSlice<Result>(steps: Generator<unknown, Result>) {
  const deadline = performance.now() + sliceDuration;
  let step = steps.next();
  while (!step.done && performance.now() < deadline) {
    step = steps.next();
  }
  return step;
}

/** yield で区切られた処理を、操作や描画に順番を譲りながら最後まで進める。 */
export async function runInSlices<Result>(steps: Generator<unknown, Result>) {
  let step = advanceSlice(steps);
  while (!step.done) {
    // oxlint-disable-next-line no-await-in-loop, promise/avoid-new -- 区切りごとにタイマーで順番を譲り、待っている操作や描画を先に済ませる。
    await new Promise((resolve) => {
      setTimeout(resolve);
    });
    step = advanceSlice(steps);
  }
  return step.value;
}
