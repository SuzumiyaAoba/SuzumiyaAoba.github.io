const multiplier = 48_271;
const modulus = 2 ** 31 - 1;

/** 種が同じなら同じ並びになる、0 から 1 までの乱数。画素ごとに呼ぶので、速さを優先する。 */
export function createRandom(seed: number) {
  // 変数に小数を入れ直すたびにメモリを確保しないよう、配列に置く。
  const state = new Float64Array([seed]);
  return () => {
    const product = (state[0] ?? 0) * multiplier;
    // 2^31 - 1 で割った余りは、2^31 で割った商と余りを足すと求まる。
    const high = Math.floor(product / 2 ** 31);
    const sum = product - high * 2 ** 31 + high;
    const next = sum < modulus ? sum : sum - modulus;
    state[0] = next;
    return next / modulus;
  };
}

/** 画素ごとに、左側の格子点の番号と、そこから右側の格子点へ滑らかに移る割合を求める。 */
function latticeAxis(size: number, cells: number) {
  const starts = new Uint16Array(size);
  const ratios = new Float64Array(size);
  for (let pixel = 0; pixel < size; pixel += 1) {
    const place = (pixel * cells) / size;
    const start = Math.floor(place);
    const ratio = place - start;
    starts[pixel] = start;
    ratios[pixel] = ratio * ratio * (3 - 2 * ratio);
  }
  return { starts, ratios };
}

/** 格子点の値を滑らかにつないだ、端と端がつながる模様。1 行ずつ書き出す。 */
export function createNoiseRows(
  samples: ArrayLike<number>,
  cells: number,
  size: number
) {
  const { starts, ratios } = latticeAxis(size, cells);
  return (row: number, target: Float64Array) => {
    const top = (starts[row] ?? 0) * cells;
    const bottom = (top + cells) % (cells * cells);
    const along = ratios[row] ?? 0;
    for (let column = 0; column < size; column += 1) {
      const left = starts[column] ?? 0;
      const right = (left + 1) % cells;
      const across = ratios[column] ?? 0;
      const upper =
        (samples[top + left] ?? 0) * (1 - across) +
        (samples[top + right] ?? 0) * across;
      const lower =
        (samples[bottom + left] ?? 0) * (1 - across) +
        (samples[bottom + right] ?? 0) * across;
      target[column] = upper * (1 - along) + lower * along;
    }
  };
}
