/** 床の上の 2 次元のベクトル。x は場面の x、y は場面の z。 */
export type V2 = { x: number; y: number };

/**
 * 速度の平面の半平面。point を通って direction へ延びる直線が境目で、
 * det(direction, v − point) が 0 以上の側が選んでよい速度。
 */
export type HalfPlane = { point: V2; direction: V2 };

export type Body = { position: V2; velocity: V2 };

const EPSILON = 1e-5;

const det = (a: V2, b: V2) => a.x * b.y - a.y * b.x;
const dot = (a: V2, b: V2) => a.x * b.x + a.y * b.y;
export const sub = (a: V2, b: V2): V2 => ({ x: a.x - b.x, y: a.y - b.y });
export const add = (a: V2, b: V2): V2 => ({ x: a.x + b.x, y: a.y + b.y });
export const scale = (a: V2, s: number): V2 => ({ x: a.x * s, y: a.y * s });
export const lengthOf = (a: V2) => Math.sqrt(dot(a, a));
export const distance = (a: V2, b: V2) => lengthOf(sub(a, b));
const normalize = (a: V2) => scale(a, 1 / Math.max(1e-9, lengthOf(a)));
/** 長さの上限を付ける。 */
export const limited = (a: V2, max: number) =>
  lengthOf(a) > max ? scale(normalize(a), max) : a;

/** 境目からのはみ出し。0 以下なら、選んでよい側にある。 */
export const excess = ({ point, direction }: HalfPlane, velocity: V2) =>
  det(direction, sub(point, velocity));

/** 円錐の側面（脚）のうち、w に近いほうの向き。 */
function nearerLeg(toOther: V2, w: V2, combined: number) {
  const distanceSq = dot(toOther, toOther);
  const leg = Math.sqrt(distanceSq - combined * combined);
  const { x, y } = toOther;
  if (det(toOther, w) > 0) {
    return scale(
      { x: x * leg - y * combined, y: x * combined + y * leg },
      1 / distanceSq
    );
  }
  return scale(
    { x: x * leg + y * combined, y: y * leg - x * combined },
    -1 / distanceSq
  );
}

/**
 * 相手 1 人についての ORCA の半平面。
 * combined は 2 人の半径の合計、horizon は先読みの時間、step は 1 回に進める時間、
 * share は避ける量のうち自分が受け持つ割合。
 */
export function orcaLine(
  self: Body,
  other: Body,
  {
    combined,
    horizon,
    step,
    share = 0.5,
  }: { combined: number; horizon: number; step: number; share?: number }
): HalfPlane {
  const toOther = sub(other.position, self.position);
  const relative = sub(self.velocity, other.velocity);
  const overlapping = dot(toOther, toOther) <= combined * combined;
  // すでに重なっていれば、次の 1 回で離れる速度を求める
  const time = overlapping ? step : horizon;
  // 先端の丸い部分の中心から、今の相対速度へのベクトル
  const w = sub(relative, scale(toOther, 1 / time));
  const ahead = dot(w, toOther);
  const nearCap =
    overlapping ||
    (ahead < 0 && ahead * ahead > combined * combined * dot(w, w));
  if (nearCap) {
    const unit = normalize(w);
    const u = scale(unit, combined / time - lengthOf(w));
    return {
      point: add(self.velocity, scale(u, share)),
      direction: { x: unit.y, y: -unit.x },
    };
  }
  const direction = nearerLeg(toOther, w, combined);
  const u = sub(scale(direction, dot(relative, direction)), relative);
  return { point: add(self.velocity, scale(u, share)), direction };
}

/** 直線 line の上で、前の半平面と最高速度の円を満たす範囲。なければ null。 */
function rangeOnLine(
  lines: readonly HalfPlane[],
  line: HalfPlane,
  count: number,
  maxSpeed: number
) {
  const along = dot(line.point, line.direction);
  const discriminant =
    along * along + maxSpeed * maxSpeed - dot(line.point, line.point);
  if (discriminant < 0) {
    return null;
  }
  const root = Math.sqrt(discriminant);
  let from = -along - root;
  let to = -along + root;
  for (const other of lines.slice(0, count)) {
    const denominator = det(line.direction, other.direction);
    const numerator = det(other.direction, sub(line.point, other.point));
    if (Math.abs(denominator) <= EPSILON) {
      if (numerator < 0) {
        return null;
      }
      continue;
    }
    const t = numerator / denominator;
    if (denominator > 0) {
      to = Math.min(to, t);
    } else {
      from = Math.max(from, t);
    }
    if (from > to) {
      return null;
    }
  }
  return { from, to };
}

/**
 * 半平面を 1 つずつ加えながら、goal に最も近い速度（farthest なら goal の向きに最も遠い速度）を求める。
 * 満たせなくなった半平面の番号を failed に返す。
 */
function solve(
  lines: readonly HalfPlane[],
  maxSpeed: number,
  goal: V2,
  farthest: boolean
) {
  let velocity = farthest ? scale(goal, maxSpeed) : limited(goal, maxSpeed);
  for (const [index, line] of lines.entries()) {
    if (excess(line, velocity) <= 0) {
      continue;
    }
    const range = rangeOnLine(lines, line, index, maxSpeed);
    if (!range) {
      return { velocity, failed: index };
    }
    const end = dot(goal, line.direction) > 0 ? range.to : range.from;
    const nearest = dot(line.direction, sub(goal, line.point));
    const t = farthest
      ? end
      : Math.min(range.to, Math.max(range.from, nearest));
    velocity = add(line.point, scale(line.direction, t));
  }
  return { velocity, failed: lines.length };
}

/** はみ出しの大きさが line と other で等しくなる境目。向きが同じなら null。 */
function balance(line: HalfPlane, other: HalfPlane): HalfPlane | null {
  const determinant = det(line.direction, other.direction);
  const direction = normalize(sub(other.direction, line.direction));
  if (Math.abs(determinant) > EPSILON) {
    const t = det(other.direction, sub(line.point, other.point)) / determinant;
    return { point: add(line.point, scale(line.direction, t)), direction };
  }
  return dot(line.direction, other.direction) > 0
    ? null
    : { point: scale(add(line.point, other.point), 0.5), direction };
}

/** 全部は満たせないとき、いちばん大きいはみ出しが最小になる速度を求める。 */
function leastExcess(
  lines: readonly HalfPlane[],
  begin: number,
  maxSpeed: number,
  start: V2
) {
  let velocity = start;
  let worst = 0;
  for (let index = begin; index < lines.length; index++) {
    const line = lines[index];
    if (!line || excess(line, velocity) <= worst) {
      continue;
    }
    const projected = lines
      .slice(0, index)
      .map((other) => balance(line, other))
      .filter((other) => other !== null);
    const inward = { x: -line.direction.y, y: line.direction.x };
    const found = solve(projected, maxSpeed, inward, true);
    if (found.failed === projected.length) {
      ({ velocity } = found);
    }
    worst = excess(line, velocity);
  }
  return velocity;
}

/**
 * すべての半平面と最高速度を満たし、preferred に最も近い速度を選ぶ。
 * 満たす速度がなければ feasible を false にし、はみ出しが最小の速度を返す。
 */
export function chooseVelocity(
  lines: readonly HalfPlane[],
  maxSpeed: number,
  preferred: V2
) {
  const { velocity, failed } = solve(lines, maxSpeed, preferred, false);
  return failed === lines.length
    ? { velocity, feasible: true }
    : {
        velocity: leastExcess(lines, failed, maxSpeed, velocity),
        feasible: false,
      };
}

/** 多角形を半平面で切り、選んでよい側だけを残す。 */
export function clipPolygon(polygon: readonly V2[], line: HalfPlane) {
  const kept: V2[] = [];
  for (const [index, a] of polygon.entries()) {
    const b = polygon[(index + 1) % polygon.length] ?? a;
    const outA = excess(line, a);
    const outB = excess(line, b);
    if (outA <= 0) {
      kept.push(a);
    }
    if (outA * outB < 0) {
      kept.push(add(a, scale(sub(b, a), outA / (outA - outB))));
    }
  }
  return kept;
}
