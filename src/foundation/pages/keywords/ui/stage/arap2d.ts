import { delaunaySteps, uniqueEdges } from "./delaunay";
import type { Point2, Triangle } from "./delaunay";
import { length2 } from "./numeric";

/** 三角形に分けた平らな形。points の先頭 rim 個は輪郭の点で、順番どおりに並ぶ。 */
export type Sheet = {
  points: Point2[];
  triangles: Triangle[];
  edges: [number, number][];
  rim: number;
};

/** 形の中が負、外が正になる距離の関数。 */
type Shape = (x: number, y: number) => number;

/** 輪郭をたどるときの歩幅（m）と、ひと回りしたと認めるまでの歩数の上限。 */
const TRACE_STEP = 0.02;
const MAX_TRACE = 5000;

/** 距離がいちばん速く増える向き（長さ 1）。 */
function outward(shape: Shape, { x, y }: Point2): Point2 {
  const e = 1e-3;
  const gx = shape(x + e, y) - shape(x - e, y);
  const gy = shape(x, y + e) - shape(x, y - e);
  const length = length2(gx, gy) || 1;
  return { x: gx / length, y: gy / length };
}

/**
 * 距離が level になる線を、ほぼ同じ間隔の点でひと回りたどる。
 * 角の丸い形に限る。歩幅より鋭いへこみがあると、そこで行き来して先へ進めなくなる。
 */
export function traceOutline(
  shape: Shape,
  from: Point2,
  spacing: number,
  level = 0
): Point2[] {
  const snap = (point: Point2) => {
    let at = point;
    for (let n = 0; n < 4; n++) {
      const out = outward(shape, at);
      const distance = shape(at.x, at.y) - level;
      at = { x: at.x - out.x * distance, y: at.y - out.y * distance };
    }
    return at;
  };
  const first = snap(from);
  const path = [first];
  let at = first;
  const isBack = () =>
    path.length > 10 &&
    Math.hypot(at.x - first.x, at.y - first.y) < TRACE_STEP * 0.8;
  const walk = () => {
    const out = outward(shape, at);
    at = snap({ x: at.x - out.y * TRACE_STEP, y: at.y + out.x * TRACE_STEP });
  };
  walk();
  while (!isBack()) {
    path.push(at);
    if (path.length > MAX_TRACE) {
      throw new Error("輪郭がひと回りしない。鋭い角のある形はたどれない。");
    }
    walk();
  }
  const count = Math.max(3, Math.round((path.length * TRACE_STEP) / spacing));
  return Array.from(
    { length: count },
    (_, index) => path[Math.floor((index * path.length) / count)] ?? first
  );
}

/** 輪郭と内側に、ほぼ同じ間隔で点を並べ、ドロネー分割で三角形にする。 */
export function triangulateShape(
  shape: Shape,
  from: Point2,
  spacing: number
): Sheet {
  const points = traceOutline(shape, from, spacing);
  const rim = points.length;
  const reach = Math.max(...points.map(({ x, y }) => Math.hypot(x, y)));
  const rowHeight = (spacing * Math.sqrt(3)) / 2;
  const rows = Math.ceil(reach / rowHeight);
  const columns = Math.ceil(reach / spacing);
  for (let row = -rows; row <= rows; row++) {
    const shift = row % 2 === 0 ? 0 : spacing / 2;
    for (let column = -columns; column <= columns; column++) {
      const x = column * spacing + shift;
      const y = row * rowHeight;
      if (shape(x, y) < -0.6 * spacing) {
        points.push({ x, y });
      }
    }
  }
  const middleIsInside = ([a, b, c]: Triangle) => {
    const pa = points[a];
    const pb = points[b];
    const pc = points[c];
    return (
      pa !== undefined &&
      pb !== undefined &&
      pc !== undefined &&
      shape((pa.x + pb.x + pc.x) / 3, (pa.y + pb.y + pc.y) / 3) < 0
    );
  };
  const triangles = delaunaySteps(points).triangles.filter(middleIsInside);
  return { points, triangles, edges: uniqueEdges(triangles), rim };
}

/** 変形したあとの形。頂点の位置と、頂点ごとの回転（cos と sin）を持つ。 */
export type Pose = {
  x: Float64Array;
  y: Float64Array;
  cos: Float64Array;
  sin: Float64Array;
};

export function restPose({ points }: Sheet): Pose {
  return {
    x: Float64Array.from(points, (point) => point.x),
    y: Float64Array.from(points, (point) => point.y),
    cos: new Float64Array(points.length).fill(1),
    sin: new Float64Array(points.length),
  };
}

/** 辺 (i, j) の余接重み：辺の向かいの角の cot の和の半分。 */
function cotangentWeights({ points, triangles }: Sheet) {
  const weights = new Map<number, number>();
  const add = (o: number, a: number, b: number) => {
    const po = points[o];
    const pa = points[a];
    const pb = points[b];
    if (!po || !pa || !pb) {
      return;
    }
    const ux = pa.x - po.x;
    const uy = pa.y - po.y;
    const vx = pb.x - po.x;
    const vy = pb.y - po.y;
    const cot =
      (ux * vx + uy * vy) / Math.max(1e-9, Math.abs(ux * vy - uy * vx));
    const key = Math.min(a, b) * points.length + Math.max(a, b);
    weights.set(key, (weights.get(key) ?? 0) + cot / 2);
  };
  for (const [a, b, c] of triangles) {
    add(c, a, b);
    add(a, b, c);
    add(b, c, a);
  }
  return (a: number, b: number) =>
    Math.max(
      0.02,
      weights.get(Math.min(a, b) * points.length + Math.max(a, b)) ?? 0
    );
}

/**
 * 対称で正定値の行列を、下三角の行列 L とその転置の積に分ける（コレスキー分解）。
 * 行 i は first[i] 列より前がすべて 0 で、分けたあとも 0 のまま残るので、そこは計算しない。
 */
function factorize(matrix: Float64Array, first: Int32Array) {
  const size = first.length;
  for (let i = 0; i < size; i++) {
    const row = i * size;
    const from = first[i] ?? 0;
    for (let j = from; j <= i; j++) {
      const other = j * size;
      let sum = matrix[row + j] ?? 0;
      for (let k = Math.max(from, first[j] ?? 0); k < j; k++) {
        sum -= (matrix[row + k] ?? 0) * (matrix[other + k] ?? 0);
      }
      matrix[row + j] =
        i === j ? Math.sqrt(sum) : sum / (matrix[other + j] ?? 1);
    }
  }
}

/** 分解した行列を使って、連立一次方程式を解く。答えで values を上書きする。 */
function substitute(
  matrix: Float64Array,
  first: Int32Array,
  values: Float64Array
) {
  const size = first.length;
  for (let i = 0; i < size; i++) {
    let sum = values[i] ?? 0;
    for (let k = first[i] ?? 0; k < i; k++) {
      sum -= (matrix[i * size + k] ?? 0) * (values[k] ?? 0);
    }
    values[i] = sum / (matrix[i * size + i] ?? 1);
  }
  for (let i = size - 1; i >= 0; i--) {
    const value = (values[i] ?? 0) / (matrix[i * size + i] ?? 1);
    values[i] = value;
    for (let k = first[i] ?? 0; k < i; k++) {
      values[k] = (values[k] ?? 0) - (matrix[i * size + k] ?? 0) * value;
    }
  }
}

/** なるべく回転だけで変形させる計算（ARAP）。固定する頂点が変わらない間は、行列の分解を使い回す。 */
export function createSheetSolver(sheet: Sheet) {
  const { points, edges } = sheet;
  const count = points.length;
  const weightOf = cotangentWeights(sheet);
  const adjacent = Array.from({ length: count }, () => [] as number[]);
  for (const [a, b] of edges) {
    adjacent[a]?.push(b);
    adjacent[b]?.push(a);
  }
  // 頂点 i の隣は、start[i] 番から start[i + 1] 番の手前まで
  const start = new Int32Array(count + 1);
  const to = new Int32Array(edges.length * 2);
  const weight = new Float64Array(edges.length * 2);
  const restX = new Float64Array(edges.length * 2);
  const restY = new Float64Array(edges.length * 2);
  let slot = 0;
  for (const [i, list] of adjacent.entries()) {
    for (const j of list) {
      to[slot] = j;
      weight[slot] = weightOf(i, j);
      restX[slot] = (points[i]?.x ?? 0) - (points[j]?.x ?? 0);
      restY[slot] = (points[i]?.y ?? 0) - (points[j]?.y ?? 0);
      slot++;
    }
    start[i + 1] = slot;
  }
  // 高さの順に並べると、隣どうしの番号が近くなり、行列の 0 でない所が対角線の近くに集まる
  const byHeight = [...points.keys()].toSorted(
    (a, b) =>
      (points[a]?.y ?? 0) - (points[b]?.y ?? 0) ||
      (points[a]?.x ?? 0) - (points[b]?.x ?? 0)
  );

  let free: number[] = [];
  const rowOf = new Int32Array(count).fill(-1);
  let matrix = new Float64Array(0);
  let first = new Int32Array(0);
  let rightX = new Float64Array(0);
  let rightY = new Float64Array(0);

  return {
    /** 固定する頂点を決めて、残りの頂点の行列を分解する。 */
    fix(isFixed: (vertex: number) => boolean) {
      free = byHeight.filter((vertex) => !isFixed(vertex));
      rowOf.fill(-1);
      for (const [row, vertex] of free.entries()) {
        rowOf[vertex] = row;
      }
      const size = free.length;
      matrix = new Float64Array(size * size);
      first = new Int32Array(size);
      rightX = new Float64Array(size);
      rightY = new Float64Array(size);
      for (const [row, vertex] of free.entries()) {
        let total = 0;
        let leftmost = row;
        for (let k = start[vertex] ?? 0; k < (start[vertex + 1] ?? 0); k++) {
          const w = weight[k] ?? 0;
          total += w;
          const column = rowOf[to[k] ?? 0] ?? -1;
          if (column >= 0) {
            matrix[row * size + column] = -w;
            leftmost = Math.min(leftmost, column);
          }
        }
        matrix[row * size + row] = total;
        first[row] = leftmost;
      }
      factorize(matrix, first);
    },
    /** 局所の一歩：頂点ごとに、まわりの元の辺を今の辺へいちばんよく重ねる回転を求める。 */
    rotate({ x, y, cos, sin }: Pose) {
      for (let i = 0; i < count; i++) {
        let along = 0;
        let across = 0;
        for (let k = start[i] ?? 0; k < (start[i + 1] ?? 0); k++) {
          const j = to[k] ?? 0;
          const w = weight[k] ?? 0;
          const ex = restX[k] ?? 0;
          const ey = restY[k] ?? 0;
          const fx = (x[i] ?? 0) - (x[j] ?? 0);
          const fy = (y[i] ?? 0) - (y[j] ?? 0);
          along += w * (ex * fx + ey * fy);
          across += w * (ex * fy - ey * fx);
        }
        const length = length2(along, across) || 1;
        cos[i] = along / length;
        sin[i] = across / length;
      }
    },
    /** 全体の一歩：両端の回転の平均で回した元の辺に、今の辺がいちばん近くなる位置を解く。 */
    place({ x, y, cos, sin }: Pose) {
      for (const [row, i] of free.entries()) {
        let bx = 0;
        let by = 0;
        for (let k = start[i] ?? 0; k < (start[i + 1] ?? 0); k++) {
          const j = to[k] ?? 0;
          const w = weight[k] ?? 0;
          const ex = restX[k] ?? 0;
          const ey = restY[k] ?? 0;
          const c = ((cos[i] ?? 1) + (cos[j] ?? 1)) / 2;
          const s = ((sin[i] ?? 0) + (sin[j] ?? 0)) / 2;
          bx += w * (c * ex - s * ey);
          by += w * (s * ex + c * ey);
          if ((rowOf[j] ?? -1) < 0) {
            bx += w * (x[j] ?? 0);
            by += w * (y[j] ?? 0);
          }
        }
        rightX[row] = bx;
        rightY[row] = by;
      }
      substitute(matrix, first, rightX);
      substitute(matrix, first, rightY);
      for (const [row, i] of free.entries()) {
        x[i] = rightX[row] ?? 0;
        y[i] = rightY[row] ?? 0;
      }
    },
  };
}

/** 三角形ごとの伸び縮みを調べる。頂点ごとの値は、まわりの三角形の平均にする。 */
export function createStrainGauge({ points, triangles }: Sheet) {
  const stretch = new Float64Array(points.length);
  const squash = new Float64Array(points.length);
  const share = new Float64Array(points.length);
  const cells = triangles.map(([a, b, c]) => {
    const pa = points[a] ?? { x: 0, y: 0 };
    const pb = points[b] ?? pa;
    const pc = points[c] ?? pa;
    const ux = pb.x - pa.x;
    const uy = pb.y - pa.y;
    const vx = pc.x - pa.x;
    const vy = pc.y - pa.y;
    const twice = ux * vy - vx * uy;
    for (const vertex of [a, b, c]) {
      share[vertex] = (share[vertex] ?? 0) + 1;
    }
    return { a, b, c, ux, uy, vx, vy, twice };
  });
  return {
    stretch,
    squash,
    /** 伸び縮みの平均（面積の重みつき）と、元に対する面積の割合を返す。 */
    measure({ x, y }: Pose) {
      stretch.fill(0);
      squash.fill(0);
      let strain = 0;
      let area = 0;
      let restArea = 0;
      for (const { a, b, c, ux, uy, vx, vy, twice } of cells) {
        const qx = (x[b] ?? 0) - (x[a] ?? 0);
        const qy = (y[b] ?? 0) - (y[a] ?? 0);
        const rx = (x[c] ?? 0) - (x[a] ?? 0);
        const ry = (y[c] ?? 0) - (y[a] ?? 0);
        // 元の三角形を今の三角形へ移す行列と、その 2 つの特異値（いちばん伸びる向きと、いちばん縮む向きの倍率）
        const f00 = (qx * vy - rx * uy) / twice;
        const f01 = (rx * ux - qx * vx) / twice;
        const f10 = (qy * vy - ry * uy) / twice;
        const f11 = (ry * ux - qy * vx) / twice;
        const sum = length2(f00 + f11, f10 - f01) / 2;
        const difference = length2(f00 - f11, f10 + f01) / 2;
        const longer = Math.max(0, sum + difference - 1);
        const shorter = Math.max(0, 1 - Math.abs(sum - difference));
        const size = Math.abs(twice);
        strain += Math.max(longer, shorter) * size;
        area += qx * ry - rx * qy;
        restArea += twice;
        for (const vertex of [a, b, c]) {
          const part = share[vertex] ?? 1;
          stretch[vertex] = (stretch[vertex] ?? 0) + longer / part;
          squash[vertex] = (squash[vertex] ?? 0) + shorter / part;
        }
      }
      return { strain: strain / Math.abs(restArea), area: area / restArea };
    },
  };
}
