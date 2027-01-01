import {
  BoxGeometry,
  BufferAttribute,
  BufferGeometry,
  Color,
  DoubleSide,
  Group,
  Mesh,
  MeshStandardMaterial,
  ShapeUtils,
  Vector2,
  Vector3,
} from "three";
import type { ColorRepresentation } from "three";
import { flipWorstEdge } from "./delaunay";
import type { Point2, Triangle } from "./delaunay";
import { palette, segments, standard } from "./kit";
import { MinHeap } from "./navgrid";
import { length2 } from "./numeric";

/** 軸に平行な長方形（x, y は xz 平面の x, z）。 */
export type Rect = { x0: number; y0: number; x1: number; y1: number };

/** 隣の面と、境目の辺（ポータル）の両端。 */
export type NavLink = { to: number; a: Point2; b: Point2 };

export type NavMesh = {
  vertices: Point2[];
  /** 面ごとの、頂点の番号。どれも凸で、同じ向きに並ぶ。 */
  polygons: number[][];
  links: NavLink[][];
  centroids: Point2[];
  bounds: Rect;
  obstacles: Rect[];
};

const NONE: Point2 = { x: 0, y: 0 };
const at = (points: readonly Point2[], index: number | undefined) =>
  points[index ?? -1] ?? NONE;

const inside = (rect: Rect, x: number, y: number) =>
  x > rect.x0 && x < rect.x1 && y > rect.y0 && y < rect.y1;

/** o から見て、a から b へ反時計回り（x が右、y が上のとき）なら正。 */
const cross = (o: Point2, a: Point2, b: Point2) =>
  (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x);

const distanceOf = (a: Point2, b: Point2) => {
  const dx = a.x - b.x;
  const dy = a.y - b.y;
  return length2(dx, dy);
};

const signedArea = (loop: readonly Point2[]) => {
  let area = 0;
  for (const [index, point] of loop.entries()) {
    const next = at(loop, (index + 1) % loop.length);
    area += point.x * next.y - next.x * point.y;
  }
  return area / 2;
};

const contains = (loop: readonly Point2[], { x, y }: Point2) => {
  let odd = false;
  for (const [index, a] of loop.entries()) {
    const b = at(loop, (index + 1) % loop.length);
    if (
      a.y > y !== b.y > y &&
      x < a.x + ((y - a.y) / (b.y - a.y)) * (b.x - a.x)
    ) {
      odd = !odd;
    }
  }
  return odd;
};

const sortedUnique = (values: number[]) =>
  [...new Set(values.map((value) => Number(value.toFixed(6))))].toSorted(
    (a, b) => a - b
  );

type Border = { from: string; to: string; start: Point2; end: Point2 };

/** マスの 4 辺の両端（左手側がマスの中になる向き）と、辺の向こうのマス。 */
const CELL_SIDES = [
  { from: [0, 0], to: [1, 0], beyond: [0, -1] },
  { from: [1, 0], to: [1, 1], beyond: [1, 0] },
  { from: [1, 1], to: [0, 1], beyond: [0, 1] },
  { from: [0, 1], to: [0, 0], beyond: [-1, 0] },
] as const;

/** 歩ける所のふちを、左手側が歩ける所になる向きの線分に分けて集める。 */
function collectBorders(area: Rect, obstacles: readonly Rect[]) {
  const xs = sortedUnique([
    area.x0,
    area.x1,
    ...obstacles.flatMap(({ x0, x1 }) => [x0, x1]),
  ]);
  const ys = sortedUnique([
    area.y0,
    area.y1,
    ...obstacles.flatMap(({ y0, y1 }) => [y0, y1]),
  ]);
  const isFree = (i: number, j: number) => {
    if (i < 0 || j < 0 || i >= xs.length - 1 || j >= ys.length - 1) {
      return false;
    }
    const x = ((xs[i] ?? 0) + (xs[i + 1] ?? 0)) / 2;
    const y = ((ys[j] ?? 0) + (ys[j + 1] ?? 0)) / 2;
    return !obstacles.some((rect) => inside(rect, x, y));
  };
  const borders: Border[] = [];
  const add = (i0: number, j0: number, i1: number, j1: number) =>
    borders.push({
      from: `${i0},${j0}`,
      to: `${i1},${j1}`,
      start: { x: xs[i0] ?? 0, y: ys[j0] ?? 0 },
      end: { x: xs[i1] ?? 0, y: ys[j1] ?? 0 },
    });
  for (let i = 0; i < xs.length - 1; i++) {
    for (let j = 0; j < ys.length - 1; j++) {
      if (!isFree(i, j)) {
        continue;
      }
      for (const { from, to, beyond } of CELL_SIDES) {
        if (!isFree(i + beyond[0], j + beyond[1])) {
          add(i + from[0], j + from[1], i + to[0], j + to[1]);
        }
      }
    }
  }
  return borders;
}

/** ふちの線分をつないで、閉じた折れ線にする。まっすぐ続く所の頂点は省く。 */
function traceLoops(area: Rect, obstacles: readonly Rect[]): Point2[][] {
  const rest = new Set(collectBorders(area, obstacles));
  const loops: Point2[][] = [];
  for (const first of rest) {
    const loop: Point2[] = [];
    let current: Border | undefined = first;
    while (current) {
      const here: Border = current;
      rest.delete(here);
      loop.push(here.start);
      // 角どうしで接する所では、いちばん左へ曲がる線分を選び、別の面とつなげない
      const options = [...rest].filter(({ from }) => from === here.to);
      [current] = options.toSorted(
        (a, b) =>
          cross(here.start, here.end, b.end) -
          cross(here.start, here.end, a.end)
      );
    }
    loops.push(
      loop.filter((point, index) => {
        const before = at(loop, (index + loop.length - 1) % loop.length);
        const after = at(loop, (index + 1) % loop.length);
        return Math.abs(cross(before, point, after)) > 1e-9;
      })
    );
  }
  return loops;
}

const toVectors = (loop: readonly Point2[]) =>
  loop.map(({ x, y }) => new Vector2(x, y));

/** 穴のある面を三角形に分け、細長い三角形が減るように辺をつなぎ替える（制約つきドロネー分割）。 */
function triangulate(loops: readonly Point2[][]) {
  const vertices: Point2[] = [];
  let triangles: Triangle[] = [];
  for (const outer of loops.filter((loop) => signedArea(loop) > 0)) {
    const holes = loops.filter(
      (loop) => signedArea(loop) < 0 && contains(outer, at(loop, 0))
    );
    const offset = vertices.length;
    vertices.push(...outer, ...holes.flat());
    const faces = ShapeUtils.triangulateShape(
      toVectors(outer),
      holes.map(toVectors)
    );
    for (const [a = 0, b = 0, c = 0] of faces) {
      const face: Triangle = [a + offset, b + offset, c + offset];
      const turned =
        cross(
          at(vertices, face[0]),
          at(vertices, face[1]),
          at(vertices, face[2])
        ) < 0;
      triangles.push(turned ? [face[0], face[2], face[1]] : face);
    }
  }
  for (;;) {
    const flipped = flipWorstEdge(vertices, triangles);
    if (!flipped) {
      return { vertices, triangles };
    }
    ({ triangles } = flipped);
  }
}

/** 向きつきの辺から、その辺を持つ面の番号と、面の中での位置を引く表。 */
function edgeTable(polygons: readonly (readonly number[])[]) {
  const owners = new Map<string, { polygon: number; edge: number }>();
  for (const [polygon, ring] of polygons.entries()) {
    for (const [edge, a] of ring.entries()) {
      owners.set(`${a},${ring[(edge + 1) % ring.length]}`, { polygon, edge });
    }
  }
  return owners;
}

const isConvex = (vertices: readonly Point2[], ring: readonly number[]) =>
  ring.every((index, k) => {
    const before = at(vertices, ring[(k + ring.length - 1) % ring.length]);
    const after = at(vertices, ring[(k + 1) % ring.length]);
    return cross(before, at(vertices, index), after) > -1e-9;
  });

/** 2 つの面を、共有する辺（それぞれ i 番目と j 番目の辺）でつなぐ。 */
const joinRings = (
  p: readonly number[],
  i: number,
  q: readonly number[],
  j: number
) => [
  ...p.map((_, k) => p[(i + 1 + k) % p.length] ?? 0),
  ...q.slice(2).map((_, k) => q[(j + 2 + k) % q.length] ?? 0),
];

/** 頂点の数が limit を超えず、つないでも凸のままの組を、共有する辺の長い順にまとめる。 */
function mergeConvex(
  vertices: readonly Point2[],
  triangles: readonly Triangle[],
  limit: number
) {
  let polygons: number[][] = triangles.map((triangle) => [...triangle]);
  for (;;) {
    const owners = edgeTable(polygons);
    let longest = 0;
    let merged: { ring: number[]; pair: [number, number] } | null = null;
    for (const [key, { polygon, edge }] of owners) {
      const [a = "", b = ""] = key.split(",");
      const other = owners.get(`${b},${a}`);
      const length = distanceOf(
        at(vertices, Number(a)),
        at(vertices, Number(b))
      );
      const p = polygons[polygon];
      const q = other ? polygons[other.polygon] : undefined;
      if (!other || !p || !q || length <= longest) {
        continue;
      }
      const ring = joinRings(p, edge, q, other.edge);
      if (ring.length <= limit && isConvex(vertices, ring)) {
        longest = length;
        merged = { ring, pair: [polygon, other.polygon] };
      }
    }
    if (!merged) {
      return polygons;
    }
    const { ring, pair } = merged;
    polygons = polygons.filter((_, index) => !pair.includes(index));
    polygons.push(ring);
  }
}

/** 隣り合う面どうしの、境目の辺。同じ相手との辺が続くときは、1 本につなぐ。 */
function linkPolygons(vertices: readonly Point2[], polygons: number[][]) {
  const owners = edgeTable(polygons);
  return polygons.map((ring) => {
    const shared = new Map<number, Point2[]>();
    for (const [edge, a] of ring.entries()) {
      const b = ring[(edge + 1) % ring.length] ?? 0;
      const other = owners.get(`${b},${a}`)?.polygon;
      if (other !== undefined) {
        shared.set(other, [
          ...(shared.get(other) ?? []),
          at(vertices, a),
          at(vertices, b),
        ]);
      }
    }
    return [...shared].map(([to, ends]): NavLink => {
      let link: NavLink = { to, a: at(ends, 0), b: at(ends, 1) };
      for (const a of ends) {
        for (const b of ends) {
          if (distanceOf(a, b) > distanceOf(link.a, link.b)) {
            link = { to, a, b };
          }
        }
      }
      return link;
    });
  });
}

/** 凸多角形 1 つの頂点の数の上限（Recast の既定と同じ）。 */
const MAX_CORNERS = 6;

/**
 * 歩ける領域（bounds から obstacles を除いた所）を、凸多角形に分ける。
 * 障害物は radius だけ広げる（キャラクターの太さの分だけ、歩ける面を縮める）。
 * merge が false なら、三角形のまま返す。
 */
export function buildNavMesh(
  bounds: Rect,
  obstacles: readonly Rect[],
  radius: number,
  merge = true
): NavMesh {
  const area: Rect = {
    x0: bounds.x0 + radius,
    y0: bounds.y0 + radius,
    x1: bounds.x1 - radius,
    y1: bounds.y1 - radius,
  };
  const grown = obstacles.map((rect) => ({
    x0: Math.max(area.x0, rect.x0 - radius),
    y0: Math.max(area.y0, rect.y0 - radius),
    x1: Math.min(area.x1, rect.x1 + radius),
    y1: Math.min(area.y1, rect.y1 + radius),
  }));
  const { vertices, triangles } = triangulate(traceLoops(area, grown));
  const polygons = mergeConvex(vertices, triangles, merge ? MAX_CORNERS : 3);
  return {
    vertices,
    polygons,
    links: linkPolygons(vertices, polygons),
    centroids: polygons.map((ring) => ({
      x: ring.reduce((sum, i) => sum + at(vertices, i).x, 0) / ring.length,
      y: ring.reduce((sum, i) => sum + at(vertices, i).y, 0) / ring.length,
    })),
    bounds: area,
    obstacles: grown,
  };
}

/** 点を含む面（なければ -1）。 */
export function locate({ vertices, polygons }: NavMesh, p: Point2) {
  return polygons.findIndex((ring) =>
    ring.every((index, k) => {
      const next = at(vertices, ring[(k + 1) % ring.length]);
      return cross(at(vertices, index), next, p) >= -1e-7;
    })
  );
}

/** 点にいちばん近い、歩ける面の上の点。 */
export function nearestPoint(mesh: NavMesh, p: Point2): Point2 {
  if (locate(mesh, p) >= 0) {
    return p;
  }
  let best = p;
  let bestDistance = Number.POSITIVE_INFINITY;
  for (const [polygon, ring] of mesh.polygons.entries()) {
    const center = mesh.centroids[polygon] ?? p;
    for (const [k, index] of ring.entries()) {
      const a = at(mesh.vertices, index);
      const b = at(mesh.vertices, ring[(k + 1) % ring.length]);
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const t = ((p.x - a.x) * dx + (p.y - a.y) * dy) / (dx * dx + dy * dy);
      const along = Math.min(1, Math.max(0, t));
      const point = { x: a.x + dx * along, y: a.y + dy * along };
      const distance = distanceOf(point, p);
      if (distance < bestDistance) {
        bestDistance = distance;
        // ふちの真上だと誤差で外れることがあるので、わずかに面の内側へ寄せる
        best = {
          x: point.x + (center.x - point.x) * 1e-4,
          y: point.y + (center.y - point.y) * 1e-4,
        };
      }
    }
  }
  return best;
}

/**
 * 面をノードとする A*。境目の辺の中点を通るとみなして、コストを求める（Detour と同じ近似）。
 * 通る面の列と、調べ終えた面の数を返す。届かなければ列は空。
 */
export function findCorridor(mesh: NavMesh, start: Point2, goal: Point2) {
  const from = locate(mesh, start);
  const to = locate(mesh, goal);
  if (from < 0 || to < 0) {
    return { corridor: [], expanded: 0 };
  }
  const n = mesh.polygons.length;
  const g = new Float64Array(n).fill(Number.POSITIVE_INFINITY);
  const parent = new Int32Array(n).fill(-1);
  const closed = new Uint8Array(n);
  /** 面ごとの、そこへ入った点。 */
  const entry: Point2[] = mesh.polygons.map(() => start);
  const heap = new MinHeap();
  g[from] = 0;
  heap.push(from, distanceOf(start, goal));
  let expanded = 0;
  while (heap.size > 0) {
    const current = heap.pop();
    if (current === undefined || closed[current] === 1) {
      continue;
    }
    closed[current] = 1;
    expanded++;
    if (current === to) {
      break;
    }
    for (const { to: next, a, b } of mesh.links[current] ?? []) {
      const middle = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
      const candidate =
        (g[current] ?? 0) + distanceOf(entry[current] ?? start, middle);
      if (candidate < (g[next] ?? 0)) {
        g[next] = candidate;
        parent[next] = current;
        entry[next] = middle;
        heap.push(next, candidate + distanceOf(middle, goal));
      }
    }
  }
  const corridor: number[] = [];
  if (closed[to] === 1) {
    for (let index = to; index >= 0; index = parent[index] ?? -1) {
      corridor.push(index);
    }
    corridor.reverse();
  }
  return { corridor, expanded };
}

/** 境目の辺。左右は、進む向きに歩く人から見た左手と右手の端。 */
export type Portal = { left: Point2; right: Point2 };

/**
 * o から a へ向かって立ったとき、b が左手側にあれば正、右手側にあれば負。
 * 点の y は z 座標で、上から見ると下向きなので、ふつうの外積とは符号が逆になる。
 */
const leftness = (o: Point2, a: Point2, b: Point2) => -cross(o, a, b);

/** 通る面の列から、境目の辺（ポータル）を、進む向きに対して左右をそろえて並べる。 */
export function portalsOf(
  mesh: NavMesh,
  corridor: readonly number[],
  start: Point2,
  goal: Point2
) {
  const portals: Portal[] = [{ left: start, right: start }];
  for (const [k, here] of corridor.entries()) {
    const next = corridor[k + 1];
    const link = mesh.links[here]?.find(({ to }) => to === next);
    if (link) {
      const { a, b } = link;
      // 面の中から辺を見て、左手側にある端を left にする
      const isLeft = leftness(mesh.centroids[here] ?? NONE, b, a) > 0;
      portals.push(isLeft ? { left: a, right: b } : { left: b, right: a });
    }
  }
  portals.push({ left: goal, right: goal });
  return portals;
}

export type FunnelStep = {
  /** 調べているポータルの番号（0 は始点、最後はゴール）。 */
  portal: number;
  apex: Point2;
  left: Point2;
  right: Point2;
  /** 左右の線を、このポータルの端まで狭めたか。 */
  moved: { left: boolean; right: boolean };
  /** 反対側の線に越えられて、曲がり角になった側。 */
  corner: "left" | "right" | null;
  /** ここまでに決まった経路。 */
  path: Point2[];
};

const same = (a: Point2, b: Point2) =>
  Math.abs(a.x - b.x) < 1e-9 && Math.abs(a.y - b.y) < 1e-9;

/**
 * ファネル法（Simple Stupid Funnel Algorithm, Mononen）。
 * 頂点（apex）から左右の線を張り、ポータルを 1 つずつ見て漏斗を狭めていく。
 * 片側の線が反対側の線を越えたら、越えられた側の端を曲がり角として経路に加え、そこから探し直す。
 */
export function funnel(portals: readonly Portal[]): {
  path: Point2[];
  steps: FunnelStep[];
} {
  const [first] = portals;
  const last = portals.at(-1);
  return first && last
    ? pullString(portals, first, last)
    : { path: [], steps: [] };
}

/** ファネル法の本体。first と last は、出発点とゴール（左右の端が同じ点のポータル）。 */
function pullString(portals: readonly Portal[], first: Portal, last: Portal) {
  const path: Point2[] = [first.left];
  const steps: FunnelStep[] = [];
  let apex = first.left;
  let { left, right } = first;
  let leftIndex = 0;
  let rightIndex = 0;
  const record = (
    portal: number,
    moved: FunnelStep["moved"],
    corner: FunnelStep["corner"]
  ) =>
    steps.push({ portal, apex, left, right, moved, corner, path: [...path] });
  /** 角を新しい頂点にする。返すのは、調べ直しを始めるポータルの番号。 */
  const turnAt = (side: "left" | "right", portal: number) => {
    const corner = side === "left" ? left : right;
    const index = side === "left" ? leftIndex : rightIndex;
    const isNew = !same(corner, apex);
    apex = corner;
    left = corner;
    right = corner;
    leftIndex = index;
    rightIndex = index;
    if (isNew) {
      path.push(corner);
      record(portal, { left: false, right: false }, side);
    }
    return index;
  };

  for (let i = 1; i < portals.length; i++) {
    const portal: Portal = portals[i] ?? last;
    const rightNarrows = leftness(apex, right, portal.right) >= 0;
    const leftNarrows = leftness(apex, left, portal.left) <= 0;
    if (portal === last && rightNarrows && leftNarrows) {
      // ゴールが漏斗の中にあるので、頂点からまっすぐ行ける
      break;
    }
    if (
      rightNarrows &&
      !same(apex, right) &&
      leftness(apex, left, portal.right) >= 0
    ) {
      i = turnAt("left", i);
      continue;
    }
    if (rightNarrows) {
      ({ right } = portal);
      rightIndex = i;
    }
    if (
      leftNarrows &&
      !same(apex, left) &&
      leftness(apex, right, portal.left) <= 0
    ) {
      i = turnAt("right", i);
      continue;
    }
    if (leftNarrows) {
      ({ left } = portal);
      leftIndex = i;
    }
    record(i, { left: leftNarrows, right: rightNarrows }, null);
  }
  if (!same(path.at(-1) ?? apex, last.left)) {
    path.push(last.left);
  }
  record(portals.length - 1, { left: false, right: false }, null);
  return { path, steps };
}

export const toVector = (p: Point2, y = 0) => new Vector3(p.x, y, p.y);

/** 折れ線の長さ。 */
export const pathLength = (points: readonly Point2[]) =>
  points.reduce(
    (total, point, index) =>
      total + (index > 0 ? distanceOf(at(points, index - 1), point) : 0),
    0
  );

/** ナビメッシュの面（色分けできる）と、辺の線。 */
export function navMeshView(mesh: NavMesh, y = 0.015) {
  const { vertices, polygons } = mesh;
  const group = new Group();
  // 凸なので、最初の頂点から扇形に三角形へ分けて塗れる
  const owners: number[] = [];
  const points: Vector3[] = [];
  for (const [polygon, ring] of polygons.entries()) {
    for (let k = 1; k < ring.length - 1; k++) {
      for (const index of [ring[0], ring[k + 1], ring[k]]) {
        points.push(toVector(at(vertices, index), y));
        owners.push(polygon);
      }
    }
  }
  const geometry = new BufferGeometry().setFromPoints(points);
  const colors = new Float32Array(points.length * 3);
  geometry.setAttribute("color", new BufferAttribute(colors, 3));
  geometry.computeVertexNormals();
  const material = new MeshStandardMaterial({
    vertexColors: true,
    roughness: 0.95,
    side: DoubleSide,
  });
  const fill = new Mesh(geometry, material);
  fill.receiveShadow = true;
  const edges = edgeTable(polygons);
  const borders: Vector3[] = [];
  const portals: Vector3[] = [];
  for (const key of edges.keys()) {
    const [a = 0, b = 0] = key.split(",").map(Number);
    const ends = [
      toVector(at(vertices, a), y + 0.006),
      toVector(at(vertices, b), y + 0.006),
    ];
    if (!edges.has(`${b},${a}`)) {
      borders.push(...ends);
    } else if (a < b) {
      portals.push(...ends);
    }
  }
  group.add(
    fill,
    segments(portals, palette.ink, { width: 1.2, opacity: 0.35 }),
    segments(borders, palette.ink, { width: 2, opacity: 0.75 })
  );
  const color = new Color();
  const tint = (polygon: number, value: ColorRepresentation) => {
    color.set(value);
    for (const [index, owner] of owners.entries()) {
      if (owner === polygon) {
        color.toArray(colors, index * 3);
      }
    }
  };
  const commit = () => {
    geometry.getAttribute("color").needsUpdate = true;
  };
  return Object.assign(group, { tint, commit });
}

/** 障害物の箱（元の大きさ）。 */
export function obstacleBoxes(obstacles: readonly Rect[], height = 0.6) {
  const group = new Group();
  const material = standard("#8c857a", { roughness: 0.85 });
  for (const rect of obstacles) {
    const box = new Mesh(
      new BoxGeometry(rect.x1 - rect.x0, height, rect.y1 - rect.y0),
      material
    );
    box.position.set(
      (rect.x0 + rect.x1) / 2,
      height / 2,
      (rect.y0 + rect.y1) / 2
    );
    box.castShadow = true;
    box.receiveShadow = true;
    group.add(box);
  }
  return group;
}

/** ナビメッシュのデモで共通に使う地図。中央の壁に、幅の違う 3 つの通り道がある。 */
export const NAV_BOUNDS: Rect = { x0: -7, y0: -4.5, x1: 7, y1: 4.5 };
export const NAV_OBSTACLES: readonly Rect[] = [
  { x0: -0.5, y0: -2.7, x1: 0.5, y1: -0.3 },
  { x0: -0.5, y0: 0.4, x1: 0.5, y1: 2 },
  { x0: -0.5, y0: 3.1, x1: 0.5, y1: 4.5 },
  { x0: -5, y0: -2.9, x1: -3.4, y1: 0.6 },
  { x0: -4.4, y0: 2, x1: -2, y1: 3 },
  { x0: 2, y0: -1.8, x1: 4.6, y1: -0.7 },
  { x0: 2.6, y0: 1.2, x1: 3.6, y1: 3.2 },
  { x0: 4.9, y0: 2, x1: 6, y1: 3 },
];
