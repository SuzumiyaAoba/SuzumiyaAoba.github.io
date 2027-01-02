import { Triangle, Vector2, Vector3 } from "three";
import { expect, it } from "vite-plus/test";
import { coversPlate, triangulatePlate } from "./triangulate-plate";

function circle(x: number, y: number, radius: number, corners: number) {
  return Array.from({ length: corners }, (_, corner) => {
    const angle = (corner / corners) * Math.PI * 2;
    return new Vector2(
      x + Math.cos(angle) * radius,
      y + Math.sin(angle) * radius
    );
  });
}

/** 縦横に穴の並ぶ板。外周は右回り、穴は左回りにたどる。 */
function perforated(columns: number, rows: number) {
  const holes = Array.from({ length: columns * rows }, (_, index) => {
    const row = Math.floor(index / columns);
    const x = (index % columns) + (row % 2) / 2;
    return { x, y: (row * Math.sqrt(3)) / 2 };
  });
  const outline = [
    new Vector2(-1, -1),
    new Vector2(-1, rows),
    new Vector2(columns + 0.5, rows),
    new Vector2(columns + 0.5, -1),
  ];
  return {
    holes,
    loops: [outline, ...holes.map(({ x, y }) => circle(x, y, 0.4, 12))],
  };
}

it.each([
  [4, 4],
  [24, 20],
])("%s × %s 個の穴を残し、板の残りをもれなく覆う", (columns, rows) => {
  const { holes, loops } = perforated(columns, rows);
  const faces = triangulatePlate(loops);
  expect(coversPlate(loops, faces)).toBe(true);
  const points = loops.flat();
  // 頂点の数と穴の数だけで、三角形の数が決まる。
  expect(faces).toHaveLength(points.length + 2 * holes.length - 2);
  const center = new Vector3();
  for (const face of faces) {
    const [a, b, c] = face.map((index) => {
      const { x = 0, y = 0 } = points[index] ?? {};
      return new Vector3(x, y, 0);
    });
    if (!a || !b || !c) {
      throw new Error("A face refers to a missing point.");
    }
    new Triangle(a, b, c).getMidpoint(center);
    const nearest = Math.min(
      ...holes.map(({ x, y }) => Math.hypot(center.x - x, center.y - y))
    );
    // 12 角形の穴の、辺の中ほどまでの距離。
    expect(nearest).toBeGreaterThan(0.4 * Math.cos(Math.PI / 12) - 1e-6);
  }
});

it("面が足りないときは、板を覆っていないと判定する", () => {
  const { loops } = perforated(4, 4);
  const faces = triangulatePlate(loops);
  expect(coversPlate(loops, faces.slice(0, -4))).toBe(false);
  expect(coversPlate(loops, [])).toBe(false);
});
