import {
  edgeTable,
  triTable,
} from "three/examples/jsm/objects/MarchingCubes.js";
import { mix } from "./kit";
import { length3 } from "./numeric";

/**
 * 立方体の 8 つの角（Paul Bourke の表の並び）。
 * 角 i の値が等値より大きい（内側）とき、ケース番号の i ビット目を立てる。
 */
export const CUBE_CORNERS = [
  [0, 0, 0],
  [1, 0, 0],
  [1, 1, 0],
  [0, 1, 0],
  [0, 0, 1],
  [1, 0, 1],
  [1, 1, 1],
  [0, 1, 1],
] as const;

/** 12 本の辺がつなぐ角の番号。 */
export const CUBE_EDGES = [
  [0, 1],
  [1, 2],
  [2, 3],
  [3, 0],
  [4, 5],
  [5, 6],
  [6, 7],
  [7, 4],
  [0, 4],
  [1, 5],
  [2, 6],
  [3, 7],
] as const;

export type ScalarGrid = {
  /** 各軸の標本点の数。 */
  nx: number;
  ny: number;
  nz: number;
  /** 標本点の値（x が最も速く変わる並び）。 */
  values: Float32Array;
  /** 標本点 (0,0,0) の位置と、標本点の間隔。 */
  origin: readonly [number, number, number];
  spacing: number;
};

export function scalarGrid(
  nx: number,
  ny: number,
  nz: number,
  origin: readonly [number, number, number],
  spacing: number
): ScalarGrid {
  return {
    nx,
    ny,
    nz,
    values: new Float32Array(nx * ny * nz),
    origin,
    spacing,
  };
}

/** 各標本点の位置で関数を評価して値を埋める。 */
export function fillGrid(
  grid: ScalarGrid,
  field: (x: number, y: number, z: number) => number
) {
  const { nx, ny, nz, values, origin, spacing } = grid;
  for (let k = 0; k < nz; k++) {
    for (let j = 0; j < ny; j++) {
      for (let i = 0; i < nx; i++) {
        values[i + nx * (j + ny * k)] = field(
          origin[0] + i * spacing,
          origin[1] + j * spacing,
          origin[2] + k * spacing
        );
      }
    }
  }
}

export type MarchedMesh = {
  positions: Float32Array;
  normals: Float32Array;
  triangles: number;
  activeCells: number;
};

/** 長さが足りなくなるたびに 2 倍に伸ばす、x, y, z の並び。 */
function vectorList() {
  let data = new Float32Array(3 * 1024);
  let length = 0;
  return {
    push(x: number, y: number, z: number) {
      if (length === data.length) {
        const longer = new Float32Array(length * 2);
        longer.set(data);
        data = longer;
      }
      data[length] = x;
      data[length + 1] = y;
      data[length + 2] = z;
      length += 3;
    },
    toArray: () => data.slice(0, length),
  };
}

/** 1 つのセルの 12 本の辺について、表面が横切る点の位置と法線を求める。 */
function cellEdges(grid: ScalarGrid, iso: number, interpolate: boolean) {
  const { nx, ny, nz, values, origin, spacing } = grid;
  const points = new Float64Array(36);
  const normals = new Float64Array(36);
  /** 標本点の値。格子の外は、いちばん近い標本点の値にする。 */
  const at = (i: number, j: number, k: number) =>
    values[
      Math.min(nx - 1, Math.max(0, i)) +
        nx *
          (Math.min(ny - 1, Math.max(0, j)) +
            ny * Math.min(nz - 1, Math.max(0, k)))
    ] ?? 0;
  /** 値が増える向きの反対（外向き）を、weight の割合で法線に足す。 */
  const lean = (
    offset: number,
    [i, j, k]: readonly [number, number, number],
    weight: number
  ) => {
    normals[offset] =
      (normals[offset] ?? 0) - (at(i + 1, j, k) - at(i - 1, j, k)) * weight;
    normals[offset + 1] =
      (normals[offset + 1] ?? 0) - (at(i, j + 1, k) - at(i, j - 1, k)) * weight;
    normals[offset + 2] =
      (normals[offset + 2] ?? 0) - (at(i, j, k + 1) - at(i, j, k - 1)) * weight;
  };
  /** セル (i, j, k) の辺のうち、bits のビットが立ったものを計算する。 */
  const solve = (bits: number, i: number, j: number, k: number) => {
    for (const [edge, [from, to]] of CUBE_EDGES.entries()) {
      if ((bits & (1 << edge)) === 0) {
        continue;
      }
      const [ax, ay, az] = CUBE_CORNERS[from];
      const [bx, by, bz] = CUBE_CORNERS[to];
      const a = [i + ax, j + ay, k + az] as const;
      const b = [i + bx, j + by, k + bz] as const;
      const va = at(...a);
      const vb = at(...b);
      const t =
        interpolate && Math.abs(vb - va) > 1e-9 ? (iso - va) / (vb - va) : 0.5;
      const offset = edge * 3;
      points[offset] = origin[0] + mix(a[0], b[0], t) * spacing;
      points[offset + 1] = origin[1] + mix(a[1], b[1], t) * spacing;
      points[offset + 2] = origin[2] + mix(a[2], b[2], t) * spacing;
      normals.fill(0, offset, offset + 3);
      lean(offset, a, 1 - t);
      lean(offset, b, t);
    }
  };
  return { points, normals, solve };
}

/** 表の三角形は内側から見て反時計回りなので、外から見て反時計回りになる順に読む。 */
const OUTWARD = [0, 2, 1] as const;

/**
 * マーチングキューブ：値が iso を超える領域の境界を三角形で取り出す。
 * 頂点は辺の両端の値から線形補間し、法線は値の勾配（中心差分）から作る。
 * interpolate を false にすると、辺の中点に頂点を置く（補間の効果を比べる用）。
 */
export function marchCubes(
  grid: ScalarGrid,
  iso: number,
  interpolate = true
): MarchedMesh {
  const { nx, ny, nz, values } = grid;
  const edges = cellEdges(grid, iso, interpolate);
  const positions = vectorList();
  const normals = vectorList();
  let corners = 0;
  let activeCells = 0;

  /** セルの標本点 (0, 0, 0) の番号に足すと、角の標本点の番号になる数。 */
  const steps = CUBE_CORNERS.map(([dx, dy, dz]) => dx + nx * (dy + ny * dz));
  const caseOf = (cell: number) => {
    let index = 0;
    for (let corner = 0; corner < 8; corner++) {
      if ((values[cell + (steps[corner] ?? 0)] ?? 0) > iso) {
        index |= 1 << corner;
      }
    }
    return index;
  };
  const addTriangles = (index: number) => {
    // 表は 1 ケース 16 個で、三角形の終わりに -1 が入っている
    for (let n = index * 16; (triTable[n] ?? -1) >= 0; n += 3) {
      for (const step of OUTWARD) {
        const at = (triTable[n + step] ?? 0) * 3;
        positions.push(
          edges.points[at] ?? 0,
          edges.points[at + 1] ?? 0,
          edges.points[at + 2] ?? 0
        );
        const x = edges.normals[at] ?? 0;
        const y = edges.normals[at + 1] ?? 0;
        const z = edges.normals[at + 2] ?? 0;
        const length = length3(x, y, z) || 1;
        normals.push(x / length, y / length, z / length);
        corners++;
      }
    }
  };

  for (let k = 0; k < nz - 1; k++) {
    for (let j = 0; j < ny - 1; j++) {
      const row = nx * (j + ny * k);
      for (let i = 0; i < nx - 1; i++) {
        const index = caseOf(row + i);
        const bits = edgeTable[index] ?? 0;
        if (bits !== 0) {
          activeCells++;
          edges.solve(bits, i, j, k);
          addTriangles(index);
        }
      }
    }
  }
  return {
    positions: positions.toArray(),
    normals: normals.toArray(),
    triangles: corners / 3,
    activeCells,
  };
}

/** マーチングスクエアの 16 通りのケースで、線を引く辺の組（辺 0: 下, 1: 右, 2: 上, 3: 左）。 */
export const SQUARE_SEGMENTS: readonly (readonly [number, number])[][] = [
  [],
  [[3, 0]],
  [[0, 1]],
  [[3, 1]],
  [[1, 2]],
  [
    [3, 2],
    [1, 0],
  ],
  [[0, 2]],
  [[3, 2]],
  [[2, 3]],
  [[2, 0]],
  [
    [0, 3],
    [2, 1],
  ],
  [[2, 1]],
  [[1, 3]],
  [[1, 0]],
  [[0, 3]],
  [],
];

/** マーチングスクエアの 4 つの角（左下から反時計回り）。角 i が内側なら i ビット目を立てる。 */
export const SQUARE_CORNERS = [
  [0, 0],
  [1, 0],
  [1, 1],
  [0, 1],
] as const;

export type MarchedContour = {
  /** 輪郭の線分（x0, y0, x1, y1 の並び）。 */
  lines: number[];
  /** 内側の塗り（三角形の x, y の並び）。 */
  fill: number[];
  /** セルごとのケース番号。 */
  cases: Uint8Array;
};

/** 4 つの角が、すべて内側のケース。 */
const FULL = 15;

/**
 * マーチングスクエア：2 次元の格子の値から、iso を境にした輪郭線と内側の塗りを作る。
 * values は (nx × ny) 個の格子点の値（x が速く変わる並び）。
 */
export function marchSquares(
  values: Float32Array,
  nx: number,
  ny: number,
  origin: readonly [number, number],
  spacing: number,
  iso: number,
  interpolate = true
): MarchedContour {
  const lines: number[] = [];
  const fill: number[] = [];
  const cases = new Uint8Array((nx - 1) * (ny - 1));
  const valueAt = (i: number, j: number) => values[i + nx * j] ?? 0;
  /** 調べているセルの、角 c と、角 c から次の角への辺を境界が横切る点（x, y の並び）。 */
  const corners = new Float64Array(8);
  const crossings = new Float64Array(8);

  const caseOf = (i: number, j: number) =>
    (valueAt(i, j) > iso ? 1 : 0) +
    (valueAt(i + 1, j) > iso ? 2 : 0) +
    (valueAt(i + 1, j + 1) > iso ? 4 : 0) +
    (valueAt(i, j + 1) > iso ? 8 : 0);
  const readCell = (i: number, j: number) => {
    for (const [corner, [dx, dy]] of SQUARE_CORNERS.entries()) {
      const [ex, ey] = SQUARE_CORNERS[(corner + 1) % 4] ?? SQUARE_CORNERS[0];
      const from = valueAt(i + dx, j + dy);
      const change = valueAt(i + ex, j + ey) - from;
      const t =
        interpolate && Math.abs(change) > 1e-9 ? (iso - from) / change : 0.5;
      corners[corner * 2] = origin[0] + (i + dx) * spacing;
      corners[corner * 2 + 1] = origin[1] + (j + dy) * spacing;
      crossings[corner * 2] = origin[0] + (i + mix(dx, ex, t)) * spacing;
      crossings[corner * 2 + 1] = origin[1] + (j + mix(dy, ey, t)) * spacing;
    }
  };
  /** 角と辺の点を反時計回りにたどり、内側の角と境界の点だけで作った多角形（x, y の並び）。 */
  const insideOutline = (index: number) => {
    const outline: number[] = [];
    for (let corner = 0; corner < 4; corner++) {
      const isInside = (index & (1 << corner)) !== 0;
      const isNextInside = (index & (1 << ((corner + 1) % 4))) !== 0;
      if (isInside) {
        outline.push(corners[corner * 2] ?? 0, corners[corner * 2 + 1] ?? 0);
      }
      if (isInside !== isNextInside) {
        outline.push(
          crossings[corner * 2] ?? 0,
          crossings[corner * 2 + 1] ?? 0
        );
      }
    }
    return outline;
  };

  for (let j = 0; j < ny - 1; j++) {
    for (let i = 0; i < nx - 1; i++) {
      const index = caseOf(i, j);
      cases[i + (nx - 1) * j] = index;
      if (index === 0) {
        continue;
      }
      readCell(i, j);
      for (const edge of (SQUARE_SEGMENTS[index] ?? []).flat()) {
        lines.push(crossings[edge * 2] ?? 0, crossings[edge * 2 + 1] ?? 0);
      }
      pushFan(fill, index === FULL ? corners : insideOutline(index));
    }
  }
  return { lines, fill, cases };
}

/** 多角形を、最初の点を共有する三角形に分けて fill に足す。 */
function pushFan(fill: number[], outline: ArrayLike<number>) {
  const [x = 0, y = 0] = [outline[0], outline[1]];
  for (let n = 2; n + 3 < outline.length; n += 2) {
    fill.push(
      x,
      y,
      outline[n] ?? 0,
      outline[n + 1] ?? 0,
      outline[n + 2] ?? 0,
      outline[n + 3] ?? 0
    );
  }
}
