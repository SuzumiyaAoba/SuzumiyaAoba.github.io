/** 平面上の点とベクトル。 */
export type Vec2 = { x: number; y: number };

/** 形のうち、与えた方向にいちばん遠い点を返す関数。 */
export type Support = (direction: Vec2) => Vec2;

/** ミンコフスキー差 A − B の点 w と、その元になった A の点 a と B の点 b。 */
export type SupportPoint = { w: Vec2; a: Vec2; b: Vec2 };

type Step = {
  simplex: readonly SupportPoint[];
  /** 単体の中で、原点にいちばん近い点。 */
  closest: Vec2;
  /** 原点へ向かう方向で、次に見つけた点。原点を囲んで終わったときは null。 */
  next: SupportPoint | null;
};

const ORIGIN: Vec2 = { x: 0, y: 0 };
const MAX_STEPS = 32;
/** 新しい点が、これより原点側へ進まなければ終わる。 */
const TOLERANCE = 1e-4;

const dot = (a: Vec2, b: Vec2) => a.x * b.x + a.y * b.y;
const subtract = (a: Vec2, b: Vec2): Vec2 => ({ x: a.x - b.x, y: a.y - b.y });
const negate = (a: Vec2): Vec2 => ({ x: -a.x, y: -a.y });
const lerp = (a: Vec2, b: Vec2, t: number): Vec2 => ({
  x: a.x + (b.x - a.x) * t,
  y: a.y + (b.y - a.y) * t,
});
/** 原点が、a から b へ向かう直線のどちら側にあるか。 */
const side = (a: Vec2, b: Vec2) => b.x * a.y - a.x * b.y;

/** 多角形：方向との内積が最大の頂点。 */
export const polygonSupport =
  (points: readonly Vec2[]): Support =>
  (direction) => {
    let [best = ORIGIN] = points;
    for (const point of points) {
      if (dot(point, direction) > dot(best, direction)) {
        best = point;
      }
    }
    return best;
  };

/** 円：中心から、方向へ半径の分だけ進んだ点。 */
export const circleSupport =
  (center: Vec2, radius: number): Support =>
  (direction) => {
    const length = Math.hypot(direction.x, direction.y) || 1;
    return {
      x: center.x + (radius * direction.x) / length,
      y: center.y + (radius * direction.y) / length,
    };
  };

/** ミンコフスキー差 A − B の、方向 d にいちばん遠い点。それぞれの形の点の差で求まる。 */
export const differenceSupport =
  (shapeA: Support, shapeB: Support) =>
  (direction: Vec2): SupportPoint => {
    const a = shapeA(direction);
    const b = shapeB(negate(direction));
    return { w: subtract(a, b), a, b };
  };

/** 線分の中で原点にいちばん近い点の割合（0 = 始点、1 = 終点）。 */
function nearestRatio(from: Vec2, to: Vec2) {
  const along = subtract(to, from);
  const length = dot(along, along);
  return length === 0
    ? 0
    : Math.min(1, Math.max(0, -dot(from, along) / length));
}

function reduceSegment(p: SupportPoint, q: SupportPoint) {
  const t = nearestRatio(p.w, q.w);
  const ends = t === 0 ? [p] : [q];
  return {
    simplex: t > 0 && t < 1 ? [p, q] : ends,
    closest: lerp(p.w, q.w, t),
    inside: false,
  };
}

/** 単体（点・線分・三角形）の中で原点にいちばん近い点を求め、要らない頂点を捨てる。 */
function reduceSimplex(simplex: readonly SupportPoint[]) {
  const [p, q, r] = simplex;
  if (!p || !q) {
    return { simplex, closest: p?.w ?? ORIGIN, inside: false };
  }
  if (!r) {
    return reduceSegment(p, q);
  }
  const sides = [side(p.w, q.w), side(q.w, r.w), side(r.w, p.w)];
  if (
    sides.every((value) => value >= 0) ||
    sides.every((value) => value <= 0)
  ) {
    return { simplex, closest: ORIGIN, inside: true };
  }
  const [nearest = reduceSegment(p, q)] = [
    reduceSegment(p, q),
    reduceSegment(q, r),
    reduceSegment(r, p),
  ].toSorted((a, b) => dot(a.closest, a.closest) - dot(b.closest, b.closest));
  return nearest;
}

/** 最近点を、単体の頂点の元になった点の割合で表し、それぞれの形の上の最近点に直す。 */
function witnessPoints(simplex: readonly SupportPoint[]) {
  const [p, q] = simplex;
  if (!p) {
    return { a: ORIGIN, b: ORIGIN };
  }
  if (!q) {
    return { a: p.a, b: p.b };
  }
  const t = nearestRatio(p.w, q.w);
  return { a: lerp(p.a, q.a, t), b: lerp(p.b, q.b, t) };
}

/** GJK：差の形の中で原点にいちばん近い点を、単体を育てながら探す。途中の手順も返す。 */
export function gjk(shapeA: Support, shapeB: Support, start: Vec2) {
  const support = differenceSupport(shapeA, shapeB);
  const steps: Step[] = [];
  let simplex: readonly SupportPoint[] = [support(start)];
  let closest = ORIGIN;
  let overlapping = false;
  while (steps.length < MAX_STEPS) {
    const reduced = reduceSimplex(simplex);
    ({ simplex, closest } = reduced);
    overlapping = reduced.inside || dot(closest, closest) < TOLERANCE ** 2;
    if (overlapping) {
      steps.push({ simplex, closest, next: null });
      break;
    }
    const direction = negate(closest);
    const next = support(direction);
    steps.push({ simplex, closest, next });
    const progress =
      (dot(next.w, direction) - dot(closest, direction)) /
      Math.sqrt(dot(direction, direction));
    if (progress < TOLERANCE) {
      break;
    }
    simplex = [...simplex, next];
  }
  return {
    steps,
    overlapping,
    distance: overlapping ? 0 : Math.sqrt(dot(closest, closest)),
    witness: witnessPoints(simplex),
  };
}
