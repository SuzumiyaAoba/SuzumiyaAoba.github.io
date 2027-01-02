import type { Vector3 } from "three";
import { adaptiveGeometry, thinLines } from "./curve-detail";
import type { SurfacePoint } from "./curve-detail";
import { createGeometryBuilder } from "./geometry-builder";
import type { GeometryBuilder } from "./geometry-builder";

/** u と v が 0 から 1 まで動く曲面。法線を求めるため、範囲の少し外でも値を返す。 */
type Surface = (u: number, v: number) => Vector3;

type GridOptions = {
  /** 最も細かくするときの分割数。 */
  columns: number;
  rows: number;
  uv?: (u: number, v: number, position: Vector3) => readonly [number, number];
  /** v = 0 と v = 1 の縁から内側の線まで張る、平らな切り口。 */
  ends?: readonly [start?: Rim | undefined, end?: Rim];
};

type Rim = (u: number) => Vector3;

const step = 1e-4;
// 行を間引くときに見比べる列の数と、列を間引くときに見比べる行の数。
const samples = 8;

/** 形を保つのに必要な線の番号。pointAt は、線の番号と線を横切る位置の点を返す。 */
function thinAxis(
  count: number,
  pointAt: (index: number, across: number) => SurfacePoint
) {
  const lines = Array.from({ length: samples + 1 }, (_, line) =>
    Array.from({ length: count + 1 }, (__, index) =>
      pointAt(index, line / samples)
    )
  );
  return thinLines(lines, [0, count]);
}

/** 格子の四角形を 2 枚ずつの三角形にする。頂点は列ごとに続けて並ぶ。 */
function pushCells(indices: number[], columns: number, rows: number) {
  for (let column = 1; column < columns; column += 1) {
    for (let row = 1; row < rows; row += 1) {
      const d = column * rows + row;
      const c = d - 1;
      const b = d - rows;
      const a = c - rows;
      indices.push(a, c, b, c, d, b);
    }
  }
}

/** 法線は、u が増える向きと v が増える向きの外積を向く。 */
function surfacePointAt(surface: Surface, u: number, v: number): SurfacePoint {
  const normal = surface(u + step, v)
    .sub(surface(u - step, v))
    .cross(surface(u, v + step).sub(surface(u, v - step)))
    .normalize();
  return { position: surface(u, v), before: normal, after: normal };
}

/** 曲面の縁と内側の線を、曲面と同じ列の位置で結ぶ。 */
function addEnd(
  { addVertex, indices }: GeometryBuilder,
  surface: Surface,
  [v, rimAt]: readonly [number, Rim],
  us: readonly number[],
  uv: GridOptions["uv"]
) {
  const origin = surface(0, v);
  const normal = surface(1 / 4, v)
    .sub(origin)
    .cross(rimAt(0).sub(origin))
    .normalize();
  const outward = surface(0, v + step).sub(surface(0, v - step));
  if (normal.dot(outward) > 0 !== v > 0) {
    normal.negate();
  }
  let previous: readonly [number, number] | undefined;
  for (const u of us) {
    const [edge = 0, inner = 0] = [surface(u, v), rimAt(u)].map((position) =>
      addVertex(position, normal, ...(uv?.(u, v, position) ?? []))
    );
    if (previous) {
      const [edgeBefore, innerBefore] = previous;
      const [a, b] = v > 0 ? [edgeBefore, edge] : [edge, edgeBefore];
      const [c, d] = v > 0 ? [innerBefore, inner] : [inner, innerBefore];
      indices.push(a, b, c, c, b, d);
    }
    previous = [edge, inner];
  }
}

/** 曲面を格子に分けて作る。曲がりの緩い行と列は省く。 */
export function gridGeometry(
  surface: Surface,
  { columns, rows, uv, ends = [] }: GridOptions
) {
  return adaptiveGeometry(() => {
    const us = thinAxis(columns, (column, v) =>
      surfacePointAt(surface, column / columns, v)
    ).map((column) => column / columns);
    const vs = thinAxis(rows, (row, u) =>
      surfacePointAt(surface, u, row / rows)
    ).map((row) => row / rows);
    const builder = createGeometryBuilder();
    for (const u of us) {
      for (const v of vs) {
        const { position, before } = surfacePointAt(surface, u, v);
        builder.addVertex(position, before, ...(uv?.(u, v, position) ?? []));
      }
    }
    pushCells(builder.indices, us.length, vs.length);
    for (const [v, rimAt] of ends.entries()) {
      if (rimAt) {
        addEnd(builder, surface, [v, rimAt], us, uv);
      }
    }
    return builder.build();
  });
}
