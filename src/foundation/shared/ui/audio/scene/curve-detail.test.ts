import { BoxGeometry, Vector3 } from "three";
import type { BufferGeometry } from "three";
import { expect, it } from "vite-plus/test";
import {
  adaptiveGeometry,
  arcSegments,
  currentTolerance,
  equalAreaScale,
  keepTolerance,
  rebuildGeometry,
  reshapeGeometry,
  thinLines,
  withScale,
  withTolerance,
} from "./curve-detail";

/** 半径 10 の半円と、その先へ 30 mm 伸びる直線。 */
function hook() {
  const arc = Array.from({ length: 257 }, (_, index) => {
    const angle = (index / 256) * Math.PI;
    const normal = new Vector3(Math.cos(angle), Math.sin(angle), 0);
    const position = normal.clone().multiplyScalar(10);
    return { position, before: normal, after: normal };
  });
  const facing = new Vector3(-1, 0, 0);
  const line = Array.from({ length: 30 }, (_, index) => ({
    position: new Vector3(-10, -index - 1, 0),
    before: facing,
    after: facing,
  }));
  return [...arc, ...line];
}

/** 形の右端の位置。 */
function endOf(geometry: BufferGeometry | undefined) {
  geometry?.computeBoundingBox();
  return geometry?.boundingBox?.max.x;
}

function polygonArea(segments: number, radius: number) {
  return (segments / 2) * radius ** 2 * Math.sin((Math.PI * 2) / segments);
}

it("指定した間だけ精度を変え、途中で失敗しても元へ戻す", () => {
  expect(currentTolerance()).toBe(0);
  expect(withTolerance(0.5, currentTolerance)).toBe(0.5);
  // 2 倍に拡大して使う形は、仕上がりで同じ精度になるよう細かく作る。
  expect(withTolerance(0.5, () => withScale(2, currentTolerance))).toBe(0.25);
  expect(() =>
    withTolerance(0.5, () => {
      throw new Error("Broken shape");
    })
  ).toThrow("Broken shape");
  expect(currentTolerance()).toBe(0);
});

it("後から作る部品にも、模型を作ったときの精度を使う", () => {
  const atModelTolerance = withTolerance(0.5, keepTolerance);
  expect(atModelTolerance(currentTolerance)).toBe(0.5);
  expect(currentTolerance()).toBe(0);
});

it("作り方を覚えた形だけを、後からの加工も含めて別の精度で作り直す", () => {
  const box = withTolerance(1, () =>
    adaptiveGeometry(() => new BoxGeometry(currentTolerance() + 1, 1, 1))
  );
  reshapeGeometry(box, (target) => target.translate(5, 0, 0));
  expect(endOf(box)).toBe(6);
  const rebuilt = rebuildGeometry(box, 3);
  expect(endOf(rebuilt)).toBe(7);
  // 作り直した形からも、同じように作り直せる。
  expect(endOf(rebuilt && rebuildGeometry(rebuilt, 0))).toBe(5.5);
  expect(rebuildGeometry(new BoxGeometry(), 0)).toBeUndefined();
});

it.each([0.05, 0.5, 5, 50])(
  "半径 %s mm の円を、許容誤差に収まる 2 の累乗の数に分ける",
  (radius) => {
    expect(arcSegments(radius, 48)).toBe(48);
    for (const tolerance of [0.01, 0.1, 1]) {
      const count = withTolerance(tolerance, () => arcSegments(radius, 256));
      const gap = radius * (1 - Math.cos(Math.PI / count));
      expect(gap).toBeLessThanOrEqual(tolerance);
      // 八角形より粗くせず、同心の円どうしで頂点の向きをそろえる。
      expect([8, 16, 32, 64, 128, 256]).toContain(count);
    }
  }
);

it("少ない角で代えた円の面積を、元の円とそろえる", () => {
  const scale = equalAreaScale(6, 32);
  expect(polygonArea(6, 3 * scale)).toBeCloseTo(polygonArea(32, 3));
  expect(equalAreaScale(32, 32)).toBe(1);
});

it("形の変わらない点だけを省き、粗い形の点は細かい形の点に必ず含める", () => {
  const points = hook();
  const landmarks = [0, 256, points.length - 1];
  const thin = (tolerance: number) =>
    withTolerance(tolerance, () => thinLines([points], landmarks));
  // 許容誤差 0 では、まっすぐな部分の途中の点だけを省く。
  expect(thin(0)).toStrictEqual([
    ...Array.from({ length: 257 }, (_, index) => index),
    points.length - 1,
  ]);
  let finer = thin(0);
  for (const tolerance of [0.01, 0.1, 0.4]) {
    const kept = thin(tolerance);
    expect(kept.length).toBeLessThan(finer.length);
    expect(finer).toStrictEqual(expect.arrayContaining(kept));
    expect(kept).toStrictEqual(expect.arrayContaining(landmarks));
    const widest = Math.max(
      ...kept.slice(1).map((end, index) => end - (kept[index] ?? end))
    );
    expect(widest).toBeGreaterThan(1);
    const arc = kept.filter((index) => index <= 256);
    for (const [index, end] of arc.slice(1).entries()) {
      const half = ((end - (arc[index] ?? end)) / 256) * (Math.PI / 2);
      expect(10 * (1 - Math.cos(half))).toBeLessThanOrEqual(tolerance);
    }
    finer = kept;
  }
});
