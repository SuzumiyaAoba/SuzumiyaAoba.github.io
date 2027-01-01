/**
 * 長さ。Math.hypot は桁あふれを避ける処理のぶん遅いので、
 * 粒子や画素ごとに何度も呼ぶ所ではこちらを使う。
 */
export const length2 = (x: number, y: number) => {
  const squared = x * x + y * y;
  return Math.sqrt(squared);
};

export const length3 = (x: number, y: number, z: number) => {
  const squared = x * x + y * y + z * z;
  return Math.sqrt(squared);
};

/** いちばん小さい値の番号。空なら -1。 */
export function leastIndex(values: readonly number[]) {
  let best = -1;
  let least = Number.POSITIVE_INFINITY;
  for (const [index, value] of values.entries()) {
    if (value < least) {
      least = value;
      best = index;
    }
  }
  return best;
}
