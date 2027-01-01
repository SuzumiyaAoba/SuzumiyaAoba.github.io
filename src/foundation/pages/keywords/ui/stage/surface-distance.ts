import { Triangle, Vector3 } from "three";
import type { Surface } from "./triangle-surface";

/** 1 辺あたりのマスの数。 */
const CELLS = 20;

type Bounds = { min: [number, number, number]; size: number };

function boundsOf(positions: Float32Array): Bounds {
  const min: [number, number, number] = [0, 0, 0];
  let size = 0;
  for (const axis of [0, 1, 2] as const) {
    let least = Number.POSITIVE_INFINITY;
    let most = Number.NEGATIVE_INFINITY;
    for (let at = axis; at < positions.length; at += 3) {
      const value = positions[at] ?? 0;
      least = Math.min(least, value);
      most = Math.max(most, value);
    }
    min[axis] = least;
    size = Math.max(size, most - least);
  }
  return { min, size };
}

/** 形の大きさ（いちばん長い辺）。 */
export const extentOf = ({ positions }: Surface) => boundsOf(positions).size;

const inRange = (value: number) => value >= 0 && value < CELLS;

/** 中心から ring マス離れたマスを、範囲の外を除いて順に訪ねる。 */
function visitShell(
  [x, y, z]: readonly [number, number, number],
  ring: number,
  visit: (index: number) => void
) {
  for (let k = z - ring; k <= z + ring; k++) {
    for (let j = y - ring; j <= y + ring; j++) {
      const onShell = Math.abs(k - z) === ring || Math.abs(j - y) === ring;
      const step = onShell ? 1 : Math.max(1, ring * 2);
      for (let i = x - ring; i <= x + ring; i += step) {
        if (inRange(i) && inRange(j) && inRange(k)) {
          visit(i + CELLS * (j + CELLS * k));
        }
      }
    }
  }
}

/**
 * 点からいちばん近い面までの距離を求める関数を作る。
 * 三角形を、囲む箱が重なるマスに振り分けておき、点のあるマスから外へ向かって調べる。
 */
export function distanceToSurface({ positions, triangles }: Surface) {
  const { min, size } = boundsOf(positions);
  const cell = size / CELLS;
  const slot = (value: number, axis: 0 | 1 | 2) =>
    Math.min(CELLS - 1, Math.max(0, Math.floor((value - min[axis]) / cell)));
  const buckets: number[][] = Array.from({ length: CELLS ** 3 }, () => []);
  const range = (t: number, axis: 0 | 1 | 2) => {
    const values = [0, 1, 2].map(
      (corner) => positions[(triangles[t + corner] ?? 0) * 3 + axis] ?? 0
    );
    return [slot(Math.min(...values), axis), slot(Math.max(...values), axis)];
  };
  for (let t = 0; t < triangles.length; t += 3) {
    const [x0 = 0, x1 = 0] = range(t, 0);
    const [y0 = 0, y1 = 0] = range(t, 1);
    const [z0 = 0, z1 = 0] = range(t, 2);
    for (let k = z0; k <= z1; k++) {
      for (let j = y0; j <= y1; j++) {
        for (let i = x0; i <= x1; i++) {
          buckets[i + CELLS * (j + CELLS * k)]?.push(t);
        }
      }
    }
  }
  /** 同じ三角形を 2 度調べないための印。 */
  const checked = new Uint32Array(triangles.length);
  let query = 0;
  const triangle = new Triangle();
  const closest = new Vector3();

  return (point: Vector3) => {
    query++;
    const home = [
      slot(point.x, 0),
      slot(point.y, 1),
      slot(point.z, 2),
    ] as const;
    let gap = Number.POSITIVE_INFINITY;
    const search = (index: number) => {
      for (const t of buckets[index] ?? []) {
        if (checked[t] === query) {
          continue;
        }
        checked[t] = query;
        triangle.a.fromArray(positions, (triangles[t] ?? 0) * 3);
        triangle.b.fromArray(positions, (triangles[t + 1] ?? 0) * 3);
        triangle.c.fromArray(positions, (triangles[t + 2] ?? 0) * 3);
        triangle.closestPointToPoint(point, closest);
        gap = Math.min(gap, closest.distanceTo(point));
      }
    };
    // ring マス離れた所まで調べれば、ring マス分より近い面は見落とさない
    for (let ring = 0; ring < CELLS && gap > (ring - 1) * cell; ring++) {
      visitShell(home, ring, search);
    }
    return gap;
  };
}
