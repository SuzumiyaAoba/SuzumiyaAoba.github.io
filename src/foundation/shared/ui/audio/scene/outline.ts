import { Vector3 } from "three";
import type { SurfacePoint } from "./curve-detail";

export type Point = { x: number; y: number };

/** 折れ線の点。before / after は前後の辺の左側を向く法線、move は左へ 1 だけ平行移動した先。 */
export type Corner = {
  point: Point;
  move: Point;
  before: Point;
  after: Point;
  /** 後の辺の長さを、前の辺の長さで割った値。 */
  ratio: number;
};

// これより近い点は重なっているとみなす(mm)。
export const coincident = 1e-5;
// 直線から円弧へ移る点では、隣り合う辺の長さが大きく変わる。
const lengthChange = 3;

/** 隣り合う 2 辺を同じ幅だけ動かした線の交点へ向かう量。 */
function miter(before: Point, after: Point): Point {
  const opening = 1 + before.x * after.x + before.y * after.y;
  if (opening < coincident) {
    return { x: before.y * Math.SQRT2, y: -before.x * Math.SQRT2 };
  }
  // 鋭い角では、three.js と同じく √2 倍で止める。
  const scale = 1 / Math.max(opening, Math.sqrt(opening));
  return {
    x: (before.x + after.x) * scale,
    y: (before.y + after.y) * scale,
  };
}

export function cornerAt(previous: Point, point: Point, next: Point): Corner {
  const reach = Math.hypot(point.x - previous.x, point.y - previous.y);
  const leave = Math.hypot(next.x - point.x, next.y - point.y);
  const before = {
    x: (previous.y - point.y) / reach,
    y: (point.x - previous.x) / reach,
  };
  const after = {
    x: (point.y - next.y) / leave,
    y: (next.x - point.x) / leave,
  };
  const move = miter(before, after);
  return { point, move, before, after, ratio: leave / reach };
}

/** 線の上の点。滑らかな角では、前後の法線をならした向きにそろえる。 */
export function surfacePointOf(
  { point, move, before, after }: Corner,
  offset: number,
  smooth: boolean
): SurfacePoint {
  const position = new Vector3(
    point.x + move.x * offset,
    point.y + move.y * offset,
    0
  );
  if (smooth) {
    const normal = new Vector3(move.x, move.y, 0).normalize();
    return { position, before: normal, after: normal };
  }
  return {
    position,
    before: new Vector3(before.x, before.y, 0),
    after: new Vector3(after.x, after.y, 0),
  };
}

export function isSmooth({ before, after }: Corner, creaseCosine: number) {
  return before.x * after.x + before.y * after.y > creaseCosine;
}

function signOf(value: number) {
  return Math.abs(value) < coincident ? 0 : Math.sign(value);
}

/** 角・上下左右の端・直線の終わり。間引くと外形寸法や接する部品との境目が動く。 */
export function isLandmark(corner: Corner, creaseCosine: number) {
  const { before, after, ratio } = corner;
  return (
    !isSmooth(corner, creaseCosine) ||
    signOf(before.x) !== signOf(after.x) ||
    signOf(before.y) !== signOf(after.y) ||
    Math.max(ratio, 1 / ratio) > lengthChange
  );
}
