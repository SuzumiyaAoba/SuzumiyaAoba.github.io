import { ShapeUtils, Vector2 } from "three";
import type { Point } from "./outline";

/** 板の輪郭。先頭は右回りの外周、残りは左回りの穴。 */
type Loops = Vector2[][];
type Hole = { start: number; count: number; center: Vector2; radius: number };
type Region = { loop: number[]; area: number; holes: number[][] };

// 穴が少ない板は、まとめて分けても時間がかからない。
const manyHoles = 100;
// 中心の間隔が、小さいほうの半径のこの倍数より短い穴を、隣どうしとみなす。
const neighborReach = 2.8;

/** 三角形の合計が板の面積に等しいか。輪郭が交わっていると合わなくなる。 */
export function coversPlate(loops: Loops, faces: readonly number[][]) {
  const points = loops.flat();
  // 外周と穴は逆向きに並ぶので、符号付きの面積を足すと板の面積になる。
  const expected = Math.abs(
    loops.reduce((sum, loop) => sum + ShapeUtils.area(loop), 0)
  );
  let covered = 0;
  for (const face of faces) {
    const triangle = face.flatMap((index) => points[index] ?? []);
    covered += Math.abs(ShapeUtils.area(triangle));
  }
  return Math.abs(covered - expected) <= expected * 1e-3;
}

function measureHoles([contour = [], ...holes]: Loops) {
  let start = contour.length;
  return holes.map((hole): Hole => {
    const center = new Vector2();
    for (const point of hole) {
      center.addScaledVector(point, 1 / hole.length);
    }
    const radius = Math.max(...hole.map((point) => point.distanceTo(center)));
    const measured = { start, count: hole.length, center, radius };
    start += hole.length;
    return measured;
  });
}

/** 穴の縁を、板が左に見える向きにたどったとき、target の方を向く辺。 */
function facingEdge(
  points: readonly Vector2[],
  { start, count, center }: Hole,
  target: Vector2
) {
  const sideOf = (offset: number) => {
    const { x = 0, y = 0 } = points[start + (offset % count)] ?? {};
    return (
      (target.x - center.x) * (y - center.y) -
      (target.y - center.y) * (x - center.x)
    );
  };
  let offset = 0;
  while (offset < count && (sideOf(offset) > 0 || sideOf(offset + 1) <= 0)) {
    offset += 1;
  }
  return offset < count
    ? ([start + ((offset + 1) % count), start + offset] as const)
    : undefined;
}

/** 2 つの穴の向かい合う辺を四角形で結び、next をつなぎ替える。 */
function bridgePair(
  points: readonly Vector2[],
  next: Uint32Array,
  hole: Hole,
  other: Hole
) {
  const edge = facingEdge(points, hole, other.center);
  const opposite = facingEdge(points, other, hole.center);
  if (!edge || !opposite) {
    return [];
  }
  const [a, b] = edge;
  const [c, d] = opposite;
  // 1 つの辺は 1 度しか使えない。
  if (next[a] !== b || next[c] !== d) {
    return [];
  }
  next[a] = d;
  next[c] = b;
  return [
    [a, b, c],
    [a, c, d],
  ];
}

/**
 * 隣り合う穴の間に四角形を張る。
 * next は、残った領域を左に見て縁をたどるときの、次の点の番号。
 */
function bridgeHoles(loops: Loops, next: Uint32Array) {
  const points = loops.flat();
  const faces: number[][] = [];
  const holes = measureHoles(loops).toSorted(
    (first, second) => first.center.x - second.center.x
  );
  for (const [index, hole] of holes.entries()) {
    for (const other of holes.slice(index + 1)) {
      if (other.center.x - hole.center.x > hole.radius * neighborReach) {
        break;
      }
      const reach = Math.min(hole.radius, other.radius) * neighborReach;
      if (hole.center.distanceTo(other.center) <= reach) {
        faces.push(...bridgePair(points, next, hole, other));
      }
    }
  }
  return faces;
}

/** 残った領域の縁を 1 周ずつたどる。 */
function traceLoops(next: Uint32Array) {
  const visited = new Uint8Array(next.length);
  const loops: number[][] = [];
  for (let first = 0; first < next.length; first += 1) {
    const loop: number[] = [];
    let vertex = first;
    while (visited[vertex] === 0) {
      visited[vertex] = 1;
      loop.push(vertex);
      vertex = next[vertex] ?? first;
    }
    if (loop.length > 2) {
      loops.push(loop);
    }
  }
  return loops;
}

/** 点が輪郭の内側にあるか。 */
export function contains(outline: readonly Point[], { x, y }: Point) {
  let inside = false;
  for (const [index, end] of outline.entries()) {
    const start = outline.at(index - 1) ?? end;
    const crosses = start.y > y !== end.y > y;
    const crossing =
      start.x + ((end.x - start.x) * (y - start.y)) / (end.y - start.y);
    if (crosses && x < crossing) {
      inside = !inside;
    }
  }
  return inside;
}

/** 規則的に並ぶ穴の間を先に張り、残った領域だけを一般の方法で分ける。 */
function bridgePlate(loops: Loops) {
  const points = loops.flat();
  const next = new Uint32Array(points.length);
  let start = 0;
  for (const { length } of loops) {
    for (let index = 0; index < length; index += 1) {
      next[start + index] = start + ((index + length - 1) % length);
    }
    start += length;
  }
  const faces = bridgeHoles(loops, next);
  const outlineOf = (loop: readonly number[]) =>
    loop.flatMap((vertex) => points[vertex] ?? []);
  const regions = traceLoops(next)
    .map((loop): Region => ({
      loop,
      area: ShapeUtils.area(outlineOf(loop)),
      holes: [],
    }))
    .toSorted((first, second) => first.area - second.area);
  // 右回りの輪郭は穴なので、それを囲むいちばん小さな領域に含める。
  for (const { loop, area } of regions.filter((region) => region.area < 0)) {
    const [point] = outlineOf(loop);
    regions
      .find(
        (region) =>
          region.area > -area &&
          point &&
          contains(outlineOf(region.loop), point)
      )
      ?.holes.push(loop);
  }
  for (const { loop, area, holes } of regions) {
    if (area > 0) {
      const members = [loop, ...holes].flat();
      const triangles = ShapeUtils.triangulateShape(
        outlineOf(loop),
        holes.map(outlineOf)
      );
      for (const triangle of triangles) {
        faces.push(triangle.map((index) => members[index] ?? 0));
      }
    }
  }
  return faces;
}

/** 穴のある板を三角形に分ける。点の番号は、輪郭を順に並べたときの番号。 */
export function triangulatePlate(loops: Loops) {
  const [contour = [], ...holes] = loops;
  const faces = holes.length < manyHoles ? [] : bridgePlate(loops);
  return coversPlate(loops, faces)
    ? faces
    : ShapeUtils.triangulateShape(contour, holes);
}
