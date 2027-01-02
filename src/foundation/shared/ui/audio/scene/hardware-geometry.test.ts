import { Mesh, MeshBasicMaterial, Raycaster, Vector3 } from "three";
import { expect, it } from "vitest";
import { screwHeadGeometry } from "./hardware-geometry";
import { bncBayonetGeometry } from "./bnc-geometry";
import { withTolerance } from "./curve-detail";
import { deviationOf, openEdgesOf, trianglesOf } from "./test-fixtures";
import { turnedProfileGeometry } from "./turned-profile";

it("旋削面では平面と内外の壁の法線を分け、段差と中心の開口を保つ", () => {
  const geometry = turnedProfileGeometry([
    [10, 0],
    [10, 8],
    [4, 8],
    [4, 0],
  ]);
  const material = new MeshBasicMaterial();
  const part = new Mesh(geometry, material);
  const ray = new Raycaster(new Vector3(8, 12, 0), new Vector3(0, -1, 0));
  expect(ray.intersectObject(part)[0]?.normal?.y).toBeCloseTo(1);
  ray.ray.origin.x = 0;
  expect(ray.intersectObject(part)).toHaveLength(0);
  ray.set(new Vector3(0, 4, 0), new Vector3(1, 0, 0));
  const [inner] = ray.intersectObject(part);
  expect(inner?.point.x).toBeCloseTo(4);
  expect(inner?.normal?.x).toBeCloseTo(-1);
  ray.set(new Vector3(14, 4, 0), new Vector3(-1, 0, 0));
  expect(ray.intersectObject(part)[0]?.normal?.x).toBeCloseTo(1);
  geometry.dispose();
  material.dispose();
});

it("丸みのある断面を粗く回転させても、段差と外形を保つ", () => {
  // 半径 10 の肩に、半径 3 の丸みを付けた蓋。
  const shoulder = Array.from({ length: 33 }, (_, index) => {
    const angle = (index / 32) * (Math.PI / 2);
    return [7 + 3 * Math.cos(angle), 5 + 3 * Math.sin(angle)] as const;
  });
  const profile = [[0, 0], [10, 0], ...shoulder, [0, 8]] as const;
  const fine = turnedProfileGeometry(profile);
  for (const tolerance of [0.03, 0.2]) {
    const coarse = withTolerance(tolerance, () =>
      turnedProfileGeometry(profile)
    );
    expect(openEdgesOf(coarse)).toHaveLength(0);
    expect(deviationOf(fine, coarse)).toBeLessThan(tolerance * 2);
    expect(trianglesOf(coarse).length).toBeLessThan(
      trianglesOf(fine).length / 3
    );
    coarse.computeBoundingBox();
    expect(coarse.boundingBox?.max.toArray()).toStrictEqual([10, 8, 10]);
  }
});

it("ねじの十字穴を貫通させ、外側の面取りを残す", () => {
  const geometry = screwHeadGeometry();
  const material = new MeshBasicMaterial();
  const screw = new Mesh(geometry, material);
  const ray = new Raycaster(new Vector3(0, 0, 2), new Vector3(0, 0, -1));
  expect(ray.intersectObject(screw)).toHaveLength(0);
  ray.set(new Vector3(1.2, 0, 2), new Vector3(0, 0, -1));
  expect(ray.intersectObject(screw).length).toBeGreaterThan(0);
  geometry.dispose();
  material.dispose();
});

it.each([0, Math.PI])("BNC の対向する L 字ロック溝を塞がない: %s", (side) => {
  const geometry = bncBayonetGeometry();
  const material = new MeshBasicMaterial();
  const collar = new Mesh(geometry, material);
  for (const [offset, depth] of [
    [-Math.PI / 4, 2],
    [-0.1, 4.8],
  ] as const) {
    const angle = offset + side;
    const direction = new Vector3(-Math.cos(angle), -Math.sin(angle), 0);
    const ray = new Raycaster(
      new Vector3(Math.cos(angle) * 9, Math.sin(angle) * 9, depth),
      direction,
      0,
      4
    );
    expect(ray.intersectObject(collar)).toHaveLength(0);
    ray.ray.origin.z = 6.5;
    expect(ray.intersectObject(collar).length).toBeGreaterThan(0);
  }
  geometry.dispose();
  material.dispose();
});
