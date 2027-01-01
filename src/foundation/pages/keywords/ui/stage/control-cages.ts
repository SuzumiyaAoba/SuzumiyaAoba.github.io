import { Vector3 } from "three";
import type { PolyMesh } from "./catmull-clark";
import { TAU } from "./kit";

/** 細分割する前の、角ばった形。 */
export type Cage = {
  points: Vector3[];
  mesh: PolyMesh;
  /** 名前を付けた部分の、頂点の番号。 */
  parts: Record<string, readonly number[]>;
};

type Faces = number[][];

const centerOf = (points: readonly Vector3[]) => {
  const sum = new Vector3();
  for (const point of points) {
    sum.add(point);
  }
  return sum.divideScalar(Math.max(1, points.length));
};

/**
 * 隣り合う面をまとめて押し出す。面の頂点を写し取って新しい位置に置き、ふちとの間を四角形でふさぐ。
 * 新しい頂点の番号を返す。
 */
function extrude(
  points: Vector3[],
  faces: Faces,
  region: readonly number[],
  target: { to: readonly [number, number, number]; scale: number }
) {
  const old = region.map((index) => faces[index] ?? []);
  const vertices = [...new Set(old.flat())];
  const center = centerOf(
    vertices.map((vertex) => points[vertex] ?? new Vector3())
  );
  const goal = new Vector3(...target.to);
  const copies = new Map(
    vertices.map((vertex) => {
      const moved = (points[vertex] ?? center)
        .clone()
        .sub(center)
        .multiplyScalar(target.scale)
        .add(goal);
      return [vertex, points.push(moved) - 1];
    })
  );
  const copyOf = (vertex: number) => copies.get(vertex) ?? vertex;
  const inside = new Set(
    old.flatMap((face) =>
      face.map((a, corner) => `${a},${face[(corner + 1) % face.length]}`)
    )
  );
  for (const [n, face] of old.entries()) {
    for (const [corner, a] of face.entries()) {
      const b = face[(corner + 1) % face.length] ?? a;
      if (!inside.has(`${b},${a}`)) {
        faces.push([a, b, copyOf(b), copyOf(a)]);
      }
    }
    faces[region[n] ?? 0] = face.map(copyOf);
  }
  return [...copies.values()];
}

/** 中心が、指定した場所にいちばん近い面。 */
function faceNear(
  points: readonly Vector3[],
  faces: Faces,
  place: readonly [number, number, number]
) {
  const goal = new Vector3(...place);
  let best = 0;
  let nearest = Number.POSITIVE_INFINITY;
  for (const [index, face] of faces.entries()) {
    const gap = centerOf(
      face.map((vertex) => points[vertex] ?? goal)
    ).distanceTo(goal);
    if (gap < nearest) {
      nearest = gap;
      best = index;
    }
  }
  return best;
}

/** 四角形の輪（下から上へ y、横に x）を並べた箱。面は外から見て反時計回り。 */
function gridBox(
  xs: readonly number[],
  ys: readonly [number, number],
  zs: readonly number[]
) {
  const points: Vector3[] = [];
  const slot = new Map<string, number>();
  const at = (i: number, j: number, k: number) => {
    const key = `${i},${j},${k}`;
    const known = slot.get(key);
    if (known !== undefined) {
      return known;
    }
    const index =
      points.push(new Vector3(xs[i] ?? 0, ys[j] ?? 0, zs[k] ?? 0)) - 1;
    slot.set(key, index);
    return index;
  };
  const faces: Faces = [];
  const lastX = xs.length - 1;
  const lastZ = zs.length - 1;
  for (let k = 0; k < lastZ; k++) {
    for (let i = 0; i < lastX; i++) {
      faces.push([
        at(i, 1, k),
        at(i, 1, k + 1),
        at(i + 1, 1, k + 1),
        at(i + 1, 1, k),
      ]);
      faces.push([
        at(i, 0, k),
        at(i + 1, 0, k),
        at(i + 1, 0, k + 1),
        at(i, 0, k + 1),
      ]);
    }
    faces.push([at(0, 0, k), at(0, 0, k + 1), at(0, 1, k + 1), at(0, 1, k)]);
    faces.push([
      at(lastX, 0, k),
      at(lastX, 1, k),
      at(lastX, 1, k + 1),
      at(lastX, 0, k + 1),
    ]);
  }
  for (let i = 0; i < lastX; i++) {
    faces.push([at(i, 0, 0), at(i, 1, 0), at(i + 1, 1, 0), at(i + 1, 0, 0)]);
    faces.push([
      at(i, 0, lastZ),
      at(i + 1, 0, lastZ),
      at(i + 1, 1, lastZ),
      at(i, 1, lastZ),
    ]);
  }
  return { points, faces };
}

export function cubeCage(): Cage {
  const { points, faces } = gridBox([-1.1, 1.1], [0.4, 2.6], [-1.1, 1.1]);
  return {
    points,
    mesh: { count: points.length, faces, creases: [] },
    parts: {},
  };
}

/** 箱から、足・首・頭・耳・しっぽを押し出した犬。+z を向く。 */
export function dogCage(): Cage {
  const { points, faces } = gridBox(
    [-0.46, 0, 0.46],
    [0.85, 1.6],
    [-1.25, -0.6, 0.35, 1]
  );
  const near = (...place: [number, number, number]) =>
    faceNear(points, faces, place);
  const push = (
    region: readonly number[],
    to: readonly [number, number, number],
    scale: number
  ) => extrude(points, faces, region, { to, scale });
  for (const side of [-1, 1]) {
    for (const z of [-0.92, 0.68]) {
      const leg = [near(0.23 * side, 0.85, z)];
      push(leg, [0.3 * side, 0.42, z], 0.72);
      push(leg, [0.3 * side, 0, z + 0.05], 1.05);
    }
  }
  const front = [near(-0.23, 1.22, 1), near(0.23, 1.22, 1)];
  const neck = push(front, [0, 1.8, 1.12], 0.72);
  const head = push(front, [0, 2.1, 1.22], 1.35);
  head.push(...push(front, [0, 2.08, 1.75], 0.95));
  head.push(...push(front, [0, 1.92, 1.86], 0.58));
  head.push(...push(front, [0, 1.9, 2.2], 0.85));
  for (const side of [-1, 1]) {
    // 根元を外側へ寄せて狭めてから伸ばし、左右の耳を離す
    const ear = [near(0.23 * side, 2.45, 1.45)];
    head.push(...push(ear, [0.3 * side, 2.5, 1.38], 0.55));
    head.push(...push(ear, [0.36 * side, 2.92, 1.36], 0.45));
  }
  const back = [near(-0.23, 1.22, -1.25), near(0.23, 1.22, -1.25)];
  push(back, [0, 1.52, -1.32], 0.34);
  const tail = push(back, [0, 1.85, -1.68], 0.9);
  tail.push(...push(back, [0, 2.35, -1.72], 0.7));
  return {
    points,
    mesh: { count: points.length, faces, creases: [] },
    parts: { neck, head, tail },
  };
}

/** 八角形の筒に取っ手を付けたマグカップ。口と底の縁を、とがらせる辺にする。 */
export function mugCage(): Cage {
  const sides = 8;
  const points: Vector3[] = [];
  const faces: Faces = [];
  const ring = (radius: number, y: number) =>
    Array.from({ length: sides }, (_, k) => {
      const angle = ((k - 0.5) / sides) * TAU;
      return (
        points.push(
          new Vector3(Math.cos(angle) * radius, y, Math.sin(angle) * radius)
        ) - 1
      );
    });
  /** 下の輪と上の輪の間の壁。取っ手を付ける面（向き 0）は、hole なら空けておく。 */
  const wall = (
    low: readonly number[],
    high: readonly number[],
    hole = false
  ) => {
    for (let k = hole ? 1 : 0; k < sides; k++) {
      const next = (k + 1) % sides;
      faces.push([low[k] ?? 0, high[k] ?? 0, high[next] ?? 0, low[next] ?? 0]);
    }
  };
  const outer = [0, 0.45, 0.95, 1.5, 2, 2.4].map((y) => ring(1.05, y));
  for (const [index, low] of outer.entries()) {
    const high = outer[index + 1];
    if (high) {
      wall(low, high, index === 1 || index === 3);
    }
  }
  const rim = ring(0.88, 2.4);
  const inner = ring(0.84, 0.25);
  const bottom = outer[0] ?? [];
  const lip = outer.at(-1) ?? [];
  wall(lip, rim);
  wall(rim, inner);
  faces.push(bottom, inner.toReversed());

  // 取っ手：断面の 4 点を、上の穴から外へ出し、下の穴まで運ぶ
  const across = (x: number, y: number) =>
    [-0.24, 0.24].map((z) => points.push(new Vector3(x, y, z)) - 1);
  const holeAt = (row: number) => {
    const low = outer[row] ?? [];
    const high = outer[row + 1] ?? [];
    return { low: [low[0], low[1]], high: [high[0], high[1]] };
  };
  const top = holeAt(3);
  const base = holeAt(1);
  const sections = [
    { far: top.high, near: top.low },
    { far: across(1.85, 1.95), near: across(1.5, 1.5) },
    { far: across(1.85, 0.5), near: across(1.5, 0.95) },
    { far: base.low, near: base.high },
  ].map(({ far, near }) => [far[0], far[1], near[1], near[0]]);
  for (const [index, from] of sections.entries()) {
    const to = sections[index + 1];
    if (!to) {
      break;
    }
    for (let corner = 0; corner < 4; corner++) {
      const next = (corner + 1) % 4;
      faces.push([
        from[corner] ?? 0,
        from[next] ?? 0,
        to[next] ?? 0,
        to[corner] ?? 0,
      ]);
    }
  }
  const creases = [bottom, lip, rim].flatMap((loop) =>
    loop.map((vertex, k): [number, number] => [
      vertex,
      loop[(k + 1) % sides] ?? vertex,
    ])
  );
  return { points, mesh: { count: points.length, faces, creases }, parts: {} };
}
