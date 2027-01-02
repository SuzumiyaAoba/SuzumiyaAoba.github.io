import { Box3, ExtrudeGeometry, Path, Shape, Vector3 } from "three";
import type { BufferGeometry } from "three";
import { expect, it } from "vite-plus/test";
import { bendGeometry } from "./bend-geometry";
import { withTolerance } from "./curve-detail";
import { extrudeGeometry, shapeGeometry } from "./extrude-geometry";
import {
  deviationOf,
  openEdgesOf,
  trianglesOf,
  verticesOf,
  volumeOf,
} from "./test-fixtures";

const options = {
  depth: 6,
  bevelEnabled: true,
  bevelSize: 0.5,
  bevelThickness: 0.5,
  bevelSegments: 3,
  curveSegments: 24,
};

/** 隅の丸い 40 × 20 の板。中央からずらした所に丸い穴がある。 */
function plate() {
  const shape = new Shape();
  shape.moveTo(-16, -10);
  shape.lineTo(16, -10);
  shape.absarc(16, -6, 4, -Math.PI / 2, 0, false);
  shape.lineTo(20, 10);
  shape.lineTo(-20, 10);
  shape.lineTo(-20, -6);
  shape.absarc(-16, -6, 4, Math.PI, Math.PI * 1.5, false);
  const hole = new Path();
  hole.absarc(8, 0, 5, 0, Math.PI * 2, true);
  shape.holes.push(hole);
  return shape;
}

function boundsOf(geometry: BufferGeometry) {
  const { min, max } = new Box3().setFromPoints(verticesOf(geometry));
  return [...min.toArray(), ...max.toArray()];
}

function closeTo(values: readonly number[]) {
  return values.map((value): unknown => expect.closeTo(value, 4));
}

const bendRadius = 20;
const bendReach = 15;

/** y 軸に沿った板の中ほどを、x 軸と平行な軸のまわりに丸める。 */
function deform(position: Vector3, normal: Vector3) {
  const bent = Math.min(bendReach, Math.max(-bendReach, position.y));
  const axis = new Vector3(1, 0, 0);
  const angle = -bent / bendRadius;
  position.y -= bent;
  position.z += bendRadius;
  position.applyAxisAngle(axis, angle).z -= bendRadius;
  normal.applyAxisAngle(axis, angle);
}

it.each([true, false])(
  "three.js の押し出しと同じ立体を、少ない頂点で隙間なく作る(面取り: %s)",
  (bevelEnabled) => {
    const original = new ExtrudeGeometry(plate(), { ...options, bevelEnabled });
    const geometry = extrudeGeometry(plate(), { ...options, bevelEnabled });
    expect(boundsOf(geometry)).toStrictEqual(closeTo(boundsOf(original)));
    expect(volumeOf(geometry)).toBeCloseTo(volumeOf(original), 2);
    expect(openEdgesOf(geometry)).toHaveLength(0);
    expect(deviationOf(original, geometry)).toBeLessThan(1e-5);
    // 許容誤差 0 では三角形を省かず、隣の面と頂点を共有するだけにする。
    expect(trianglesOf(geometry)).toHaveLength(trianglesOf(original).length);
    expect(verticesOf(geometry).length).toBeLessThan(
      verticesOf(original).length / 2
    );
  }
);

it.each([0.02, 0.1, 0.3, 1])(
  "許容誤差 %s mm でも、閉じた立体のまま元の面から離れない",
  (tolerance) => {
    const fine = extrudeGeometry(plate(), options);
    const coarse = withTolerance(tolerance, () =>
      extrudeGeometry(plate(), options)
    );
    expect(openEdgesOf(coarse)).toHaveLength(0);
    // 見えない大きさの面取りを省いても、外形の寸法は変えない。
    expect(boundsOf(coarse)).toStrictEqual(closeTo(boundsOf(fine)));
    // 隅の丸みと面取りが重なる所では、両方の誤差が加わる。
    expect(deviationOf(fine, coarse)).toBeLessThan(tolerance * 2);
    expect(trianglesOf(coarse).length).toBeLessThan(trianglesOf(fine).length);
  }
);

it("UV は three.js と同じく、蓋では平面の座標、側面では横と奥行きの位置にする", () => {
  const geometry = extrudeGeometry(plate(), options);
  const uvs = geometry.getAttribute("uv");
  const normals = geometry.getAttribute("normal");
  const misplaced = verticesOf(geometry).filter(({ x, y, z }, index) => {
    const [u, v] = [uvs.getX(index), uvs.getY(index)];
    const isLid = Math.abs(normals.getZ(index)) === 1;
    return isLid
      ? u !== x || v !== y
      : (u !== x && u !== y) || Math.abs(v - 1 + z) > 1e-6;
  });
  expect(misplaced).toStrictEqual([]);
});

it("面ごとの陰影を選ぶと、隣の面と法線を混ぜない", () => {
  const shape = new Shape();
  shape.absarc(0, 0, 5, 0, Math.PI * 2, false);
  const sidesOf = (flat: boolean) => {
    const geometry = extrudeGeometry(shape, {
      depth: 2,
      bevelEnabled: false,
      curveSegments: 8,
      flat,
    });
    const normals = geometry.getAttribute("normal");
    return verticesOf(geometry).flatMap((point, index) => {
      const normal = new Vector3().fromBufferAttribute(normals, index);
      return normal.z === 0 ? [normal.angleTo(point.setZ(0))] : [];
    });
  };
  expect(Math.max(...sidesOf(false))).toBeCloseTo(0);
  // three.js は、円を curveSegments の 2 倍の数に分ける。
  expect(Math.min(...sidesOf(true))).toBeCloseTo(Math.PI / 16);
});

/** 曲がる区間の途中まで、上下の切り欠きで左右に分かれる板。 */
function notchedStrip() {
  const strip = new Shape();
  strip.moveTo(-12, -30);
  strip.lineTo(-4, -30);
  strip.lineTo(0, -3);
  strip.lineTo(4, -30);
  strip.lineTo(12, -30);
  strip.lineTo(12, 30);
  strip.lineTo(4, 30);
  // 切り欠きの底は蓋を切り分ける高さに、左の角はそのすぐ上に置く。
  strip.lineTo(0, 3.75);
  strip.lineTo(-4, 30);
  strip.lineTo(-12, 30);
  strip.lineTo(-10, 3.75 + 1e-9);
  strip.closePath();
  return strip;
}

// 最後の組の面取りは、許容誤差より小さい。
it.each([
  [0, 0],
  [0.05, 0],
  [0.3, 0],
  [0.05, 0.2],
  [0.3, 0.2],
])(
  "曲げる板は、許容誤差 %s mm・面取り %s mm で蓋も曲面に沿うように切り分ける",
  (tolerance, bevel) => {
    const strip = notchedStrip();
    const bend = { from: -bendReach, to: bendReach, deform };
    const settings = {
      depth: 1,
      bevelEnabled: bevel > 0,
      bevelSize: bevel,
      bevelThickness: bevel,
      bend,
    };
    const geometry = withTolerance(tolerance, () =>
      bendGeometry(extrudeGeometry(strip, settings), deform)
    );
    expect(openEdgesOf(geometry)).toHaveLength(0);
    // 曲がった区間の面の、丸める軸からの距離。
    const distances = trianglesOf(geometry).flatMap((triangle) => {
      const { y, z } = triangle.getMidpoint(new Vector3());
      const angle = Math.atan2(y, z + bendRadius);
      return Math.abs(angle) < bendReach / bendRadius
        ? [Math.hypot(y, z + bendRadius)]
        : [];
    });
    expect(distances.length).toBeGreaterThan(8);
    // 板の厚みは 1 mm なので、面取りがなければ半径 20 から 21 の間に収まる。
    expect(Math.min(...distances)).toBeGreaterThan(
      bendRadius - bevel - Math.max(tolerance, 0.01)
    );
    expect(Math.max(...distances)).toBeLessThan(bendRadius + 1.001 + bevel);
  }
);

it("穴のある板は曲げられない", () => {
  const bend = { from: -bendReach, to: bendReach, deform };
  expect(() => extrudeGeometry(plate(), { ...options, bend })).toThrow(
    "cannot have holes"
  );
});

it("穴のある平らな図形を、片面だけの三角形にする", () => {
  const geometry = shapeGeometry(plate(), 24);
  const normals = geometry.getAttribute("normal");
  expect(verticesOf(geometry).every(({ z }) => z === 0)).toBe(true);
  expect(
    verticesOf(geometry).every((_, index) => normals.getZ(index) === 1)
  ).toBe(true);
  let area = 0;
  for (const triangle of trianglesOf(geometry)) {
    area += triangle.getArea();
  }
  // 40 × 20 の板から、下の 2 つの隅の丸みと穴を除いた面積。
  const expected = 800 - 2 * (16 - 4 * Math.PI) - 25 * Math.PI;
  expect(area).toBeCloseTo(expected, 0);
});
