import { BoxGeometry, Shape, Vector3 } from "three";
import { expect, it, vi } from "vite-plus/test";
import { withTolerance } from "./curve-detail";
import { createSharedGeometries } from "./shared-geometry";

function square(size: number) {
  return new Shape().lineTo(size, 0).lineTo(size, size).closePath();
}

function cube(size = 1) {
  return new BoxGeometry(size, size, size);
}

function slab(size = 1) {
  return new BoxGeometry(size, size, 0.1);
}

it("同じ関数と引数で作る形状は、1 つだけ作って使い回す", () => {
  const shared = createSharedGeometries();
  const build = vi.fn<(outline: Shape, at: Vector3) => BoxGeometry>(
    () => new BoxGeometry()
  );
  const first = shared(build, square(2), new Vector3(1, 2, 3));
  // 図形を作り直しても、輪郭が同じなら同じ形とみなす。
  expect(shared(build, square(2), new Vector3(1, 2, 3))).toBe(first);
  expect(build).toHaveBeenCalledTimes(1);
  expect(shared(build, square(3), new Vector3(1, 2, 3))).not.toBe(first);
  expect(shared(build, square(2), new Vector3(1, 2, 4))).not.toBe(first);
  expect(shared(cube)).toBe(shared(cube));
  expect(shared(cube)).not.toBe(shared(slab));
});

it("精度の違う形状と、別の機器の形状は混ぜない", () => {
  const shared = createSharedGeometries();
  const first = shared(cube, 2);
  expect(withTolerance(0.1, () => shared(cube, 2))).not.toBe(first);
  expect(createSharedGeometries()(cube, 2)).not.toBe(first);
});
