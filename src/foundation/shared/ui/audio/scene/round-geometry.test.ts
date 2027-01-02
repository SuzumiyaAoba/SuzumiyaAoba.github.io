import {
  Box3,
  CatmullRomCurve3,
  CylinderGeometry,
  LatheGeometry,
  Path,
  RingGeometry,
  SphereGeometry,
  TorusGeometry,
  TubeGeometry,
  Vector3,
} from "three";
import type { BufferGeometry } from "three";
import { expect, it } from "vite-plus/test";
import { withTolerance } from "./curve-detail";
import {
  circleGeometry,
  cylinderGeometry,
  latheGeometry,
  ringGeometry,
  sphereGeometry,
  torusGeometry,
} from "./round-geometry";
import {
  roundedBoxGeometry,
  texturedBoxGeometry,
} from "./rounded-box-geometry";
import {
  deviationOf,
  distanceTo,
  openEdgesOf,
  trianglesOf,
  verticesOf,
  volumeOf,
} from "./test-fixtures";
import { tubeGeometry } from "./tube-geometry";

const fine = 0;

/** 底から丸い肩を通って、回転軸まで閉じる断面。 */
function bottle() {
  const path = new Path();
  path.moveTo(0, 0);
  path.lineTo(8, 0);
  path.lineTo(8, 12);
  path.absarc(4, 12, 4, 0, Math.PI / 2, false);
  path.lineTo(0, 16);
  return path.getPoints(24);
}

const spiral = new CatmullRomCurve3([
  new Vector3(0, 0, 0),
  new Vector3(20, 0, 5),
  new Vector3(25, 15, 0),
  new Vector3(0, 30, -5),
]);

const shapes: [string, () => BufferGeometry, () => BufferGeometry][] = [
  [
    "円柱",
    () => cylinderGeometry(5, 7, 12, 64),
    () => new CylinderGeometry(5, 7, 12, 64),
  ],
  ["球", () => sphereGeometry(6, 64, 32), () => new SphereGeometry(6, 64, 32)],
  [
    "輪",
    () => torusGeometry(9, 2, 16, 64),
    () => new TorusGeometry(9, 2, 16, 64),
  ],
  [
    "回転体",
    () => latheGeometry(bottle(), 64),
    () => new LatheGeometry(bottle(), 64),
  ],
  [
    "管",
    () => tubeGeometry(spiral, 96, 1.5, 16, false),
    () => new TubeGeometry(spiral, 96, 1.5, 16, false),
  ],
  ["平らな輪", () => ringGeometry(4, 9, 64), () => new RingGeometry(4, 9, 64)],
];

function sizeOf(geometry: BufferGeometry) {
  const { min, max } = new Box3().setFromPoints(verticesOf(geometry));
  return [...min.toArray(), ...max.toArray()];
}

it.each(shapes)(
  "%s は、いちばん細かい形では three.js と一致し、粗くしても面が離れない",
  (_, build, original) => {
    const reference = original();
    const exact = withTolerance(fine, build);
    expect(sizeOf(exact)).toStrictEqual(
      sizeOf(reference).map((value): unknown => expect.closeTo(value, 4))
    );
    expect(volumeOf(exact)).toBeCloseTo(volumeOf(reference), 2);
    let triangles = trianglesOf(exact).length;
    for (const tolerance of [0.06, 0.3]) {
      const coarse = withTolerance(tolerance, build);
      expect(deviationOf(reference, coarse)).toBeLessThan(tolerance * 2);
      expect(trianglesOf(coarse).length).toBeLessThan(triangles);
      triangles = trianglesOf(coarse).length;
    }
  }
);

it("円板は中心に頂点を置かず、三角形を 2 枚減らす", () => {
  const disc = circleGeometry(5, 32);
  expect(trianglesOf(disc)).toHaveLength(30);
  const normals = disc.getAttribute("normal");
  expect(verticesOf(disc).every((_, index) => normals.getZ(index) === 1)).toBe(
    true
  );
  let area = 0;
  for (const triangle of trianglesOf(disc)) {
    area += triangle.getArea();
  }
  expect(area).toBeCloseTo(16 * 25 * Math.sin(Math.PI / 16));
});

it.each([0, 0.02, 0.15, 0.3, 2])(
  "丸みのある箱は、許容誤差 %s mm でも隙間のない箱として寸法を保つ",
  (tolerance) => {
    const radius = 1;
    const box = withTolerance(tolerance, () =>
      roundedBoxGeometry(30, 20, 10, radius)
    );
    expect(sizeOf(box)).toStrictEqual([-15, -10, -5, 15, 10, 5]);
    expect(openEdgesOf(box)).toHaveLength(0);
    expect(volumeOf(box)).toBeGreaterThan(5900);
    expect(volumeOf(box)).toBeLessThanOrEqual(6000);
    // 画像を貼らない箱には UV を持たせず、GPU のメモリーを使わない。
    expect(box.hasAttribute("uv")).toBe(false);
    const distance = distanceTo(box);
    const allowed = Math.max(tolerance, radius * 0.06);
    for (const direction of [
      [1, 1, 1],
      [1, 1, 0],
      [3, 1, 2],
      [0, 1, 4],
    ] as const) {
      const point = new Vector3(...direction).normalize();
      point.multiplyScalar(radius).add(new Vector3(14, 9, 4));
      expect(distance(point)).toBeLessThan(allowed);
    }
  }
);

it("画像を貼る箱は、粗くしても面ごとの UV を保つ", () => {
  for (const tolerance of [0, 0.3, 2]) {
    const box = withTolerance(tolerance, () =>
      texturedBoxGeometry(30, 20, 10, 1)
    );
    const uvs = box.getAttribute("uv");
    const values = Array.from({ length: uvs.count }, (_, index) => [
      uvs.getX(index),
      uvs.getY(index),
    ]).flat();
    expect(Math.min(...values)).toBeGreaterThanOrEqual(0);
    expect(Math.max(...values)).toBeLessThanOrEqual(1);
    expect(sizeOf(box)).toStrictEqual([-15, -10, -5, 15, 10, 5]);
  }
});
