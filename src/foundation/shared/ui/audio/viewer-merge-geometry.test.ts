import { BoxGeometry, Matrix4, SphereGeometry, Vector3 } from "three";
import { expect, it } from "vite-plus/test";
import { mergeShapes } from "./viewer-merge-geometry";

const identity = new Matrix4();
const attributes = ["normal", "position"];

it("位置と法線に部品の変換を焼き込み、材質の行番号を頂点に持たせる", () => {
  const geometry = new SphereGeometry(10, 24, 16);
  const transform = new Matrix4()
    .makeRotationX(0.7)
    .scale(new Vector3(1, 2, 0.5))
    .setPosition(5, -3, 20);
  const merged = mergeShapes(
    [
      { geometry, transform: identity, row: 3 },
      { geometry, transform, row: 12 },
    ],
    attributes
  );
  const { count } = geometry.getAttribute("position");
  const normals = merged.getAttribute("normal");
  const rows = merged.getAttribute("audioMaterial");
  const position = new Vector3();
  const normal = new Vector3();
  const expected = new Vector3();
  const normalMatrix = transform.clone().invert().transpose();
  let furthest = 0;
  let widestAngle = 0;
  for (let index = 0; index < count; index += 1) {
    const vertex = count + index;
    position.fromBufferAttribute(merged.getAttribute("position"), vertex);
    expected.fromBufferAttribute(geometry.getAttribute("position"), index);
    furthest = Math.max(
      furthest,
      expected.applyMatrix4(transform).distanceTo(position)
    );
    normal.fromBufferAttribute(normals, vertex);
    expected.fromBufferAttribute(geometry.getAttribute("normal"), index);
    expected.transformDirection(normalMatrix);
    widestAngle = Math.max(widestAngle, expected.angleTo(normal));
  }
  expect(furthest).toBeLessThan(1e-5);
  // 法線は 16 ビットに詰めるが、向きの違いは見分けられない。
  expect(widestAngle).toBeLessThan((0.002 * Math.PI) / 180);
  expect([rows.getX(0), rows.getX(count)]).toStrictEqual([3, 12]);
});

it("並べた部品の質感には、置き場所だけを反映した座標を渡す", () => {
  const geometry = new BoxGeometry(2, 2, 2);
  geometry.setAttribute(
    "audioOriginalPosition",
    geometry.getAttribute("position")
  );
  const placement = new Matrix4().makeTranslation(7, 0, 0);
  const transform = new Matrix4()
    .makeTranslation(100, 50, 0)
    .multiply(placement);
  const merged = mergeShapes(
    [{ geometry, transform, placement, row: 0 }],
    [...attributes, "audioOriginalPosition"]
  );
  const original = geometry.getAttribute("position");
  const rendered = merged.getAttribute("position");
  const grain = merged.getAttribute("audioOriginalPosition");
  expect(rendered.getX(0)).toBe(original.getX(0) + 107);
  expect(grain.getX(0)).toBe(original.getX(0) + 7);
  expect(grain.getY(0)).toBe(original.getY(0));
});

it("索引のある形とない形を、三角形の並びを保って 1 つにまとめる", () => {
  const indexed = new BoxGeometry(2, 2, 2);
  const plain = new BoxGeometry(2, 2, 2).toNonIndexed();
  const merged = mergeShapes(
    [
      { geometry: indexed, transform: identity, row: 0 },
      { geometry: plain, transform: identity, row: 0 },
    ],
    attributes
  );
  const length = indexed.index?.count ?? 0;
  const { index } = merged;
  const positions = merged.getAttribute("position");
  expect(index?.count).toBe(length * 2);
  expect(index?.array).toBeInstanceOf(Uint16Array);
  for (let corner = 0; corner < length; corner += 1) {
    const first = index?.getX(corner) ?? 0;
    const second = index?.getX(length + corner) ?? 0;
    expect(positions.getX(second)).toBe(positions.getX(first));
    expect(positions.getY(second)).toBe(positions.getY(first));
  }
});

it("頂点が 65,535 を超えるときだけ、32 ビットの索引を使う", () => {
  const geometry = new SphereGeometry(1, 255, 127);
  const shape = { geometry, transform: identity, row: 0 };
  const { count } = geometry.getAttribute("position");
  expect(count).toBe(32_768);
  expect(mergeShapes([shape], attributes).index?.array).toBeInstanceOf(
    Uint16Array
  );
  const merged = mergeShapes([shape, shape], attributes);
  expect(merged.index?.array).toBeInstanceOf(Uint32Array);
  expect(Math.max(...(merged.index?.array ?? []).slice(-3))).toBeGreaterThan(
    65_000
  );
});
