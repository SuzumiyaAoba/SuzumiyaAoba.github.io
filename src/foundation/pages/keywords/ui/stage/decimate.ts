/**
 * 二次誤差（QEM, Garland & Heckbert 1997）による辺の縮約。
 * 辺を 1 本ずつ点に縮めていき、その順番（縮約の列）を記録する。
 * 列を先頭から k 個だけ適用すれば、好きな面数の形をすぐに作れる（プログレッシブメッシュ）。
 */

import type { Surface } from "./triangle-surface";
import { length3 } from "./numeric";

/** 減らした形。owner は、元の頂点がどの頂点にまとめられたか。 */
export type Reduced = Surface & { owner: Uint32Array };

type Quadric = Float64Array; // 対称 4×4 行列の上三角 10 要素

const quadric = () => new Float64Array(10);

function addPlane(
  q: Quadric,
  a: number,
  b: number,
  c: number,
  d: number,
  weight: number
) {
  q[0] = (q[0] ?? 0) + a * a * weight;
  q[1] = (q[1] ?? 0) + a * b * weight;
  q[2] = (q[2] ?? 0) + a * c * weight;
  q[3] = (q[3] ?? 0) + a * d * weight;
  q[4] = (q[4] ?? 0) + b * b * weight;
  q[5] = (q[5] ?? 0) + b * c * weight;
  q[6] = (q[6] ?? 0) + b * d * weight;
  q[7] = (q[7] ?? 0) + c * c * weight;
  q[8] = (q[8] ?? 0) + c * d * weight;
  q[9] = (q[9] ?? 0) + d * d * weight;
}

/** 点 (x, y, z) の二次誤差 vᵀQv。 */
const evaluate = (q: Quadric, x: number, y: number, z: number) =>
  x *
    ((q[0] ?? 0) * x + 2 * ((q[1] ?? 0) * y + (q[2] ?? 0) * z + (q[3] ?? 0))) +
  y * ((q[4] ?? 0) * y + 2 * ((q[5] ?? 0) * z + (q[6] ?? 0))) +
  z * ((q[7] ?? 0) * z + 2 * (q[8] ?? 0)) +
  (q[9] ?? 0);

/** 誤差が最小になる位置（3×3 の連立方程式）。解けなければ null。 */
function optimal(q: Quadric): [number, number, number] | null {
  const a = q[0] ?? 0;
  const b = q[1] ?? 0;
  const c = q[2] ?? 0;
  const d = q[3] ?? 0;
  const e = q[4] ?? 0;
  const f = q[5] ?? 0;
  const g = q[6] ?? 0;
  const h = q[7] ?? 0;
  const i = q[8] ?? 0;
  // | a b c | |x|   |-d|
  // | b e f | |y| = |-g|
  // | c f h | |z|   |-i|
  const det = a * (e * h - f * f) - b * (b * h - f * c) + c * (b * f - e * c);
  if (Math.abs(det) < 1e-10) {
    return null;
  }
  const x =
    (-d * (e * h - f * f) - b * (-g * h + f * i) + c * (-g * f + e * i)) / det;
  const y =
    (a * (-g * h + f * i) + d * (b * h - f * c) + c * (-b * i + g * c)) / det;
  const z =
    (a * (e * -i + g * f) - b * (b * -i + g * c) - d * (b * f - e * c)) / det;
  return [x, y, z];
}

export type Collapse = {
  keep: number;
  remove: number;
  x: number;
  y: number;
  z: number;
  cost: number;
  triangles: number;
};

/** 最小ヒープ（辺の誤差が小さい順に取り出す）。 */
class Heap {
  private readonly items: {
    cost: number;
    a: number;
    b: number;
    stamp: number;
  }[] = [];

  push(item: { cost: number; a: number; b: number; stamp: number }) {
    const { items } = this;
    items.push(item);
    let index = items.length - 1;
    while (index > 0) {
      const parent = (index - 1) >> 1;
      const p = items[parent];
      if (!p || p.cost <= item.cost) {
        break;
      }
      items[index] = p;
      index = parent;
    }
    items[index] = item;
  }

  pop() {
    const { items } = this;
    const [top] = items;
    const last = items.pop();
    if (items.length > 0 && last) {
      let index = 0;
      for (;;) {
        const left = index * 2 + 1;
        const right = left + 1;
        let smallest = index;
        let smallestCost = last.cost;
        const l = items[left];
        const r = items[right];
        if (l && l.cost < smallestCost) {
          smallest = left;
          smallestCost = l.cost;
        }
        if (r && r.cost < smallestCost) {
          smallest = right;
        }
        if (smallest === index) {
          break;
        }
        items[index] = items[smallest] ?? last;
        index = smallest;
      }
      items[index] = last;
    }
    return top;
  }

  get size() {
    return this.items.length;
  }
}

/**
 * 縮約の列を作る。
 * 面が裏返る縮約はしない。境界の辺には、面に垂直な平面の誤差を足して形を保つ。
 */
export function qemSequence(
  { positions, triangles }: Surface,
  minTriangles = 8
) {
  const vertexCount = positions.length / 3;
  const pos = Float64Array.from(positions);
  const tris = Int32Array.from(triangles);
  const triCount = tris.length / 3;
  const alive = new Uint8Array(triCount).fill(1);
  const vertexTris = Array.from(
    { length: vertexCount },
    () => new Set<number>()
  );
  for (let t = 0; t < triCount; t++) {
    for (let k = 0; k < 3; k++) {
      vertexTris[tris[t * 3 + k] ?? 0]?.add(t);
    }
  }
  const quadrics = Array.from({ length: vertexCount }, quadric);
  const edgeUse = new Map<number, number>();
  countEdgeUsage(triCount, tris, pos, quadrics, edgeUse);
  // 境界の辺：辺を含み、面に垂直な平面を強い重みで足す（輪郭が崩れないように）
  collectValidTriangles(triCount, tris, edgeUse, pos, quadrics);

  const stamps = new Uint32Array(vertexCount);
  const removed = new Uint8Array(vertexCount);
  const heap = new Heap();
  const target = new Float64Array(3);
  const combined = quadric();
  const edgeCost = (a: number, b: number) => {
    const qa = quadrics[a] ?? quadric();
    const qb = quadrics[b] ?? quadric();
    for (let k = 0; k < 10; k++) {
      combined[k] = (qa[k] ?? 0) + (qb[k] ?? 0);
    }
    const best = optimal(combined);
    const ax = pos[a * 3] ?? 0;
    const ay = pos[a * 3 + 1] ?? 0;
    const az = pos[a * 3 + 2] ?? 0;
    const bx = pos[b * 3] ?? 0;
    const by = pos[b * 3 + 1] ?? 0;
    const bz = pos[b * 3 + 2] ?? 0;
    const mx = (ax + bx) / 2;
    const my = (ay + by) / 2;
    const mz = (az + bz) / 2;
    let cost = Number.POSITIVE_INFINITY;
    const consider = (x: number, y: number, z: number) => {
      const value = evaluate(combined, x, y, z);
      if (value < cost) {
        cost = value;
        target[0] = x;
        target[1] = y;
        target[2] = z;
      }
    };
    // 最適な位置が辺から遠く離れる場合（ほぼ平らな所で起きやすい）は使わない
    if (
      best &&
      length3(best[0] - mx, best[1] - my, best[2] - mz) <
        length3(ax - bx, ay - by, az - bz) * 2
    ) {
      consider(...best);
    }
    consider(ax, ay, az);
    consider(bx, by, bz);
    consider(mx, my, mz);
    return Math.max(0, cost);
  };
  /** v につながる辺をキューに入れる。from より小さい番号の相手とは結ばない。 */
  const pushEdges = (v: number, from = 0) => {
    const neighbors = new Set<number>();
    for (const t of vertexTris[v] ?? []) {
      for (let k = 0; k < 3; k++) {
        const other = tris[t * 3 + k] ?? 0;
        if (other !== v && other >= from) {
          neighbors.add(other);
        }
      }
    }
    for (const other of neighbors) {
      heap.push({
        cost: edgeCost(v, other),
        a: v,
        b: other,
        stamp: (stamps[v] ?? 0) + (stamps[other] ?? 0),
      });
    }
  };
  // 最初は、どの辺も番号の小さい頂点の側から 1 回だけ入れる
  for (let v = 0; v < vertexCount; v++) {
    pushEdges(v, v);
  }

  /** v を (x, y, z) へ動かしたとき、v の周りの面が裏返らないか。skipWith を含む面は消えるので調べない。 */
  const flips = (
    v: number,
    skipWith: number,
    x: number,
    y: number,
    z: number
  ) => {
    for (const t of vertexTris[v] ?? []) {
      // v の次と、その次の頂点（面の並び順のまま）
      let corner = 0;
      while (corner < 2 && tris[t * 3 + corner] !== v) {
        corner++;
      }
      const p = tris[t * 3 + ((corner + 1) % 3)] ?? 0;
      const q = tris[t * 3 + ((corner + 2) % 3)] ?? 0;
      if (
        p !== skipWith &&
        q !== skipWith &&
        turnsOver(pos, v, p, q, x, y, z)
      ) {
        return true;
      }
    }
    return false;
  };

  const sequence: Collapse[] = [];
  let triangleCount = triCount;
  while (heap.size > 0 && triangleCount > minTriangles) {
    const item = heap.pop();
    if (!item) {
      break;
    }
    const { a, b } = item;
    if (
      removed[a] === 1 ||
      removed[b] === 1 ||
      item.stamp !== (stamps[a] ?? 0) + (stamps[b] ?? 0)
    ) {
      continue;
    }
    const cost = edgeCost(a, b);
    const [x = 0, y = 0, z = 0] = target;
    if (flips(a, b, x, y, z) || flips(b, a, x, y, z)) {
      continue;
    }
    // b を a にまとめる
    triangleCount = remapCollapsedTriangles(
      vertexTris,
      b,
      tris,
      a,
      alive,
      triangleCount
    );
    vertexTris[b]?.clear();
    removed[b] = 1;
    pos[a * 3] = x;
    pos[a * 3 + 1] = y;
    pos[a * 3 + 2] = z;
    const qa = quadrics[a] ?? quadric();
    const qb = quadrics[b] ?? quadric();
    for (let k = 0; k < 10; k++) {
      qa[k] = (qa[k] ?? 0) + (qb[k] ?? 0);
    }
    stamps[a] = (stamps[a] ?? 0) + 1;
    sequence.push({
      keep: a,
      remove: b,
      x,
      y,
      z,
      cost,
      triangles: triangleCount,
    });
    pushEdges(a);
  }
  return sequence;
}

/** 辺を、向きによらない 1 つの数で表す。 */
export const edgeKey = (p: number, q: number) =>
  Math.min(p, q) * 1e6 + Math.max(p, q);

/** 三角形 (v, p, q) の v を (x, y, z) へ動かすと、面の向きが大きく変わるか。 */
function turnsOver(
  pos: Float64Array,
  v: number,
  p: number,
  q: number,
  x: number,
  y: number,
  z: number
) {
  const px = pos[p * 3] ?? 0;
  const py = pos[p * 3 + 1] ?? 0;
  const pz = pos[p * 3 + 2] ?? 0;
  const ex = (pos[q * 3] ?? 0) - px;
  const ey = (pos[q * 3 + 1] ?? 0) - py;
  const ez = (pos[q * 3 + 2] ?? 0) - pz;
  // 動かさない辺 p→q と、動かす前後の頂点へ向かう辺の外積
  const ax = (pos[v * 3] ?? 0) - px;
  const ay = (pos[v * 3 + 1] ?? 0) - py;
  const az = (pos[v * 3 + 2] ?? 0) - pz;
  const bx = x - px;
  const by = y - py;
  const bz = z - pz;
  const n0 = ey * az - ez * ay;
  const n1 = ez * ax - ex * az;
  const n2 = ex * ay - ey * ax;
  const m0 = ey * bz - ez * by;
  const m1 = ez * bx - ex * bz;
  const m2 = ex * by - ey * bx;
  const lengths = length3(n0, n1, n2) * length3(m0, m1, m2);
  return lengths < 1e-18 || (n0 * m0 + n1 * m1 + n2 * m2) / lengths < 0.2;
}

function countEdgeUsage(
  triCount: number,
  tris: Int32Array<ArrayBuffer>,
  pos: Float64Array<ArrayBuffer>,
  quadrics: Float64Array<ArrayBuffer>[],
  edgeUse: Map<number, number>
) {
  for (let t = 0; t < triCount; t++) {
    const a = tris[t * 3] ?? 0;
    const b = tris[t * 3 + 1] ?? 0;
    const c = tris[t * 3 + 2] ?? 0;
    const ux = (pos[b * 3] ?? 0) - (pos[a * 3] ?? 0);
    const uy = (pos[b * 3 + 1] ?? 0) - (pos[a * 3 + 1] ?? 0);
    const uz = (pos[b * 3 + 2] ?? 0) - (pos[a * 3 + 2] ?? 0);
    const vx = (pos[c * 3] ?? 0) - (pos[a * 3] ?? 0);
    const vy = (pos[c * 3 + 1] ?? 0) - (pos[a * 3 + 1] ?? 0);
    const vz = (pos[c * 3 + 2] ?? 0) - (pos[a * 3 + 2] ?? 0);
    let nx = uy * vz - uz * vy;
    let ny = uz * vx - ux * vz;
    let nz = ux * vy - uy * vx;
    const area = length3(nx, ny, nz);
    if (area < 1e-12) {
      continue;
    }
    nx /= area;
    ny /= area;
    nz /= area;
    const d = -(
      nx * (pos[a * 3] ?? 0) +
      ny * (pos[a * 3 + 1] ?? 0) +
      nz * (pos[a * 3 + 2] ?? 0)
    );
    for (const v of [a, b, c]) {
      addPlane(quadrics[v] ?? quadric(), nx, ny, nz, d, area);
    }
    for (const [p, q] of [
      [a, b],
      [b, c],
      [c, a],
    ] as const) {
      const key = edgeKey(p, q);
      edgeUse.set(key, (edgeUse.get(key) ?? 0) + 1);
    }
  }
}

function collectValidTriangles(
  triCount: number,
  tris: Int32Array<ArrayBuffer>,
  edgeUse: Map<number, number>,
  pos: Float64Array<ArrayBuffer>,
  quadrics: Float64Array<ArrayBuffer>[]
) {
  for (let t = 0; t < triCount; t++) {
    const a = tris[t * 3] ?? 0;
    const b = tris[t * 3 + 1] ?? 0;
    const c = tris[t * 3 + 2] ?? 0;
    for (const [p, q] of [
      [a, b],
      [b, c],
      [c, a],
    ] as const) {
      const key = edgeKey(p, q);
      if (edgeUse.get(key) !== 1) {
        continue;
      }
      const ex = (pos[q * 3] ?? 0) - (pos[p * 3] ?? 0);
      const ey = (pos[q * 3 + 1] ?? 0) - (pos[p * 3 + 1] ?? 0);
      const ez = (pos[q * 3 + 2] ?? 0) - (pos[p * 3 + 2] ?? 0);
      const fx = (pos[c * 3] ?? 0) - (pos[a * 3] ?? 0);
      const fy = (pos[c * 3 + 1] ?? 0) - (pos[a * 3 + 1] ?? 0);
      const fz = (pos[c * 3 + 2] ?? 0) - (pos[a * 3 + 2] ?? 0);
      const gx = (pos[b * 3] ?? 0) - (pos[a * 3] ?? 0);
      const gy = (pos[b * 3 + 1] ?? 0) - (pos[a * 3 + 1] ?? 0);
      const gz = (pos[b * 3 + 2] ?? 0) - (pos[a * 3 + 2] ?? 0);
      const fnx = gy * fz - gz * fy;
      const fny = gz * fx - gx * fz;
      const fnz = gx * fy - gy * fx;
      let nx = ey * fnz - ez * fny;
      let ny = ez * fnx - ex * fnz;
      let nz = ex * fny - ey * fnx;
      const length = length3(nx, ny, nz);
      if (length < 1e-12) {
        continue;
      }
      nx /= length;
      ny /= length;
      nz /= length;
      const d = -(
        nx * (pos[p * 3] ?? 0) +
        ny * (pos[p * 3 + 1] ?? 0) +
        nz * (pos[p * 3 + 2] ?? 0)
      );
      const weight = length3(ex, ey, ez) * 1000;
      addPlane(quadrics[p] ?? quadric(), nx, ny, nz, d, weight);
      addPlane(quadrics[q] ?? quadric(), nx, ny, nz, d, weight);
    }
  }
}

function remapCollapsedTriangles(
  vertexTris: Set<number>[],
  b: number,
  tris: Int32Array<ArrayBuffer>,
  a: number,
  alive: Uint8Array<ArrayBuffer>,
  initialTriangleCount: number
) {
  let triangleCount = initialTriangleCount;

  for (const t of vertexTris[b] ?? []) {
    const corners = [
      tris[t * 3] ?? 0,
      tris[t * 3 + 1] ?? 0,
      tris[t * 3 + 2] ?? 0,
    ];
    if (corners.includes(a)) {
      alive[t] = 0;
      triangleCount--;
      for (const c of corners) {
        vertexTris[c]?.delete(t);
      }
    } else {
      for (let k = 0; k < 3; k++) {
        if (tris[t * 3 + k] === b) {
          tris[t * 3 + k] = a;
        }
      }
      vertexTris[a]?.add(t);
    }
  }
  return triangleCount;
}

/** 縮約の列の先頭 count 個を適用した形。頂点の番号は元の形のまま使う。 */
export function applyCollapses(
  source: Surface,
  sequence: readonly Collapse[],
  count: number
): Reduced {
  const owner = new Uint32Array(source.positions.length / 3);
  for (let v = 0; v < owner.length; v++) {
    owner[v] = v;
  }
  const positions = Float32Array.from(source.positions);
  for (const step of sequence.slice(0, count)) {
    owner[step.remove] = step.keep;
    positions[step.keep * 3] = step.x;
    positions[step.keep * 3 + 1] = step.y;
    positions[step.keep * 3 + 2] = step.z;
  }
  for (let v = 0; v < owner.length; v++) {
    let root = v;
    while (owner[root] !== root) {
      root = owner[root] ?? root;
    }
    owner[v] = root;
  }
  return { positions, triangles: mergeTriangles(source, owner), owner };
}

/** 頂点をまとめたあとに残る三角形。つぶれたものと、同じ向きに重なったものは除く。 */
function mergeTriangles({ positions, triangles }: Surface, owner: Uint32Array) {
  const span = positions.length / 3;
  const kept: number[] = [];
  const seen = new Set<number>();
  for (let t = 0; t < triangles.length; t += 3) {
    const a = owner[triangles[t] ?? 0] ?? 0;
    const b = owner[triangles[t + 1] ?? 0] ?? 0;
    const c = owner[triangles[t + 2] ?? 0] ?? 0;
    if (a === b || b === c || c === a) {
      continue;
    }
    // いちばん小さい番号から始まるように回し、並び順（表裏）は変えない
    const least = Math.min(a, b, c);
    let ring = [a, b, c];
    if (least === b) {
      ring = [b, c, a];
    } else if (least === c) {
      ring = [c, a, b];
    }
    const key =
      ((ring[0] ?? 0) * span + (ring[1] ?? 0)) * span + (ring[2] ?? 0);
    if (!seen.has(key)) {
      seen.add(key);
      kept.push(a, b, c);
    }
  }
  return new Uint32Array(kept);
}

/** 頂点クラスタリング：空間を 1 辺 size の格子に分け、同じマスの頂点を平均の 1 点にまとめる。 */
export function clusterVertices(source: Surface, size: number): Reduced {
  const min = [0, 1, 2].map((axis) => {
    let least = Number.POSITIVE_INFINITY;
    for (let at = axis; at < source.positions.length; at += 3) {
      least = Math.min(least, source.positions[at] ?? 0);
    }
    return least;
  });
  const cellAt = (at: number) =>
    Math.floor(((source.positions[at] ?? 0) - (min[at % 3] ?? 0)) / size);
  const owner = new Uint32Array(source.positions.length / 3);
  const cells = new Map<number, number>();
  const sums: number[] = [];
  const counts: number[] = [];
  for (let v = 0; v < owner.length; v++) {
    const at = v * 3;
    const key = cellAt(at) + 4096 * (cellAt(at + 1) + 4096 * cellAt(at + 2));
    let cell = cells.get(key);
    if (cell === undefined) {
      cell = counts.length;
      cells.set(key, cell);
      counts.push(0);
      sums.push(0, 0, 0);
    }
    owner[v] = cell;
    counts[cell] = (counts[cell] ?? 0) + 1;
    for (let axis = 0; axis < 3; axis++) {
      sums[cell * 3 + axis] =
        (sums[cell * 3 + axis] ?? 0) + (source.positions[at + axis] ?? 0);
    }
  }
  const positions = Float32Array.from(
    sums,
    (sum, at) => sum / (counts[Math.floor(at / 3)] ?? 1)
  );
  return { positions, triangles: mergeTriangles(source, owner), owner };
}
