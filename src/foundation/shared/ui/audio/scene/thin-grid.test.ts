import { PlaneGeometry, TorusGeometry, Vector3 } from "three";
import type { BufferGeometry } from "three";
import { expect, it } from "vite-plus/test";
import { withTolerance } from "./curve-detail";
import { gridGeometry } from "./grid-geometry";
import {
  deviationOf,
  openEdgesOf,
  trianglesOf,
  verticesOf,
  volumeOf,
} from "./test-fixtures";
import { thinGrid } from "./thin-grid";

const columns = 64;
const rows = 48;

/** 左半分が平らで、右半分が波打つ面。 */
function wave() {
  const plane = new PlaneGeometry(40, 30, columns, rows);
  const positions = plane.getAttribute("position");
  for (const [index, { x, y }] of verticesOf(plane).entries()) {
    const swell = Math.max(0, x / 20) ** 2;
    positions.setZ(index, swell * Math.cos(y / 4) * 2);
  }
  plane.computeVertexNormals();
  return plane;
}

const layout = {
  columns,
  rows,
  vertexAt: (column: number, row: number) => row * (columns + 1) + column,
};

/** 三角形の一覧。並び順と、どの頂点から始まるかは問わない。 */
function facesOf(geometry: BufferGeometry) {
  return trianglesOf(geometry)
    .map(({ a, b, c }) =>
      [a, b, c].map((point) => point.toArray().join(",")).toSorted()
    )
    .map((corners) => corners.join("/"))
    .toSorted();
}

/** 両端をふさいだ、半径 5・長さ 8 の円柱。 */
function rod() {
  return gridGeometry(
    (u, v) => {
      const angle = u * Math.PI * 2;
      return new Vector3(Math.cos(angle) * 5, Math.sin(angle) * 5, v * 8);
    },
    {
      columns: 64,
      rows: 16,
      uv: (u, v) => [u, v],
      ends: [() => new Vector3(0, 0, 0), () => new Vector3(0, 0, 8)],
    }
  );
}

it("許容誤差 0 では、元の面をそのまま再現する", () => {
  const source = wave();
  expect(facesOf(thinGrid(source, layout))).toStrictEqual(facesOf(source));
});

it.each([0.005, 0.05, 0.3])(
  "許容誤差 %s mm では平らな所ほど大きな面にまとめ、途中に隙間を作らない",
  (tolerance) => {
    const source = wave();
    const thinned = withTolerance(tolerance, () => thinGrid(source, layout));
    expect(deviationOf(source, thinned)).toBeLessThan(tolerance * 2);
    // 残した頂点は、位置も法線も元のまま使う。
    const known = new Set(
      verticesOf(source).map((point) => point.toArray().join(","))
    );
    expect(
      verticesOf(thinned).every((point) => known.has(point.toArray().join(",")))
    ).toBe(true);
    for (const { x, y } of openEdgesOf(thinned)) {
      const isOutline =
        Math.abs(Math.abs(x) - 20) < 1e-4 || Math.abs(Math.abs(y) - 15) < 1e-4;
      expect(isOutline).toBe(true);
    }
    const flat = trianglesOf(thinned).filter(
      ({ a, b, c }) => Math.max(a.x, b.x, c.x) <= 0
    );
    expect(flat.length).toBeLessThan(trianglesOf(thinned).length / 4);
  }
);

it.each([0, 0.1])(
  "許容誤差 %s mm でも、開けた範囲に面を張らない",
  (tolerance) => {
    const opening = { columns: [16, 32], rows: [12, 36] } as const;
    const geometry = withTolerance(tolerance, () =>
      thinGrid(wave(), { ...layout, opening })
    );
    const inside = trianglesOf(geometry).filter((triangle) => {
      const { x, y } = triangle.getMidpoint(new Vector3());
      return x > -10 && x < 0 && Math.abs(y) < 7.5;
    });
    expect(inside).toHaveLength(0);
  }
);

it("一周して閉じる面では、継ぎ目にも隙間を作らない", () => {
  const torus = new TorusGeometry(10, 3, 32, 64);
  const thinned = withTolerance(0.1, () =>
    thinGrid(torus, {
      columns: 64,
      rows: 32,
      vertexAt: (column, row) => row * 65 + column,
    })
  );
  expect(openEdgesOf(thinned)).toHaveLength(0);
  expect(volumeOf(thinned) / volumeOf(torus)).toBeCloseTo(1, 1);
  expect(trianglesOf(thinned).length).toBeLessThan(
    trianglesOf(torus).length / 2
  );
});

it("式で決まる曲面を格子にし、両端を内側の線まで平らに閉じる", () => {
  const exact = rod();
  expect(openEdgesOf(exact)).toHaveLength(0);
  expect(volumeOf(exact)).toBeCloseTo(32 * 25 * Math.sin(Math.PI / 32) * 8, 1);
  const coarse = withTolerance(0.1, rod);
  expect(openEdgesOf(coarse)).toHaveLength(0);
  expect(deviationOf(exact, coarse)).toBeLessThan(0.1);
  const uvs = coarse.getAttribute("uv");
  for (const [index, { z }] of verticesOf(coarse).entries()) {
    expect(uvs.getY(index)).toBeCloseTo(z / 8);
  }
});
