import { Box3, Vector3 } from "three";
import type { BufferGeometry } from "three";

/** 曲面と、それを近似する面との隙間の上限(mm)。0 なら指定どおりの分割数で作る。 */
let tolerance = 0;
const recipes = new WeakMap<BufferGeometry, () => BufferGeometry>();

// 隣り合う面のなす角と、補間した法線のずれの上限。輪郭と反射の形を保つ。
const maxTurn = Math.PI / 4;
export const maxTurnCosine = Math.cos(maxTurn) - 1e-9;
export const normalCosine = Math.cos(Math.PI / 150);
// 許容誤差の数倍しかない面は 1 画素ほどにしか写らないので、角度の条件を外す。
export const visibleLength = 4;
// 図形の大きさに対してこれより長い面は、小さくても輪郭の太さを左右する。
const visibleShare = 1 / 4;
const collinear = 1e-6; // mm

export function currentTolerance() {
  return tolerance;
}

/** build の中で作る曲面の精度を決める。 */
export function withTolerance<T>(value: number, build: () => T) {
  const previous = tolerance;
  tolerance = value;
  try {
    return build();
  } finally {
    tolerance = previous;
  }
}

/** 後から作る部品にも、今と同じ精度を使うための関数を返す。 */
export function keepTolerance() {
  const value = tolerance;
  return <T>(build: () => T) => withTolerance(value, build);
}

/** 作った後に factor 倍する形を、仕上がりの寸法で同じ精度になるように作る。 */
export function withScale<T>(factor: number, build: () => T) {
  return withTolerance(tolerance / factor, build);
}

/** 面取りや丸みを形として作るか。許容誤差に収まる大きさなら、角のままでも見分けられない。 */
export function isResolved(size: number) {
  return size > tolerance;
}

/** 形状の作り方を覚えておき、視点に合わせて別の精度で作り直せるようにする。 */
export function adaptiveGeometry<T extends BufferGeometry>(build: () => T) {
  const geometry = build();
  recipes.set(geometry, build);
  return geometry;
}

/** 作った後の加工を、作り直すときにも同じように行う。modify の返り値は使わない。 */
export function reshapeGeometry<T extends BufferGeometry>(
  geometry: T,
  modify: (geometry: BufferGeometry) => unknown
) {
  const build = recipes.get(geometry);
  modify(geometry);
  if (build) {
    recipes.set(geometry, () => {
      const rebuilt = build();
      modify(rebuilt);
      return rebuilt;
    });
  }
  return geometry;
}

/** 同じ形を別の精度で作る。作り方を登録していない形状では undefined を返す。 */
export function rebuildGeometry(geometry: BufferGeometry, value: number) {
  const build = recipes.get(geometry);
  return build && withTolerance(value, () => adaptiveGeometry(build));
}

/**
 * 円弧の分割数。limit は最も細かくするときの分割数。
 * 4 分円ごとに 2 の累乗で分け、同心の部品どうしの頂点の向きをそろえる。
 * 向きが食い違うと、わずかに内側の部品が外側の面を突き抜けて見える。
 */
export function arcSegments(
  radius: number,
  limit: number,
  sweep = Math.PI * 2
) {
  const quarters = Math.max(1, Math.ceil((sweep * 2) / Math.PI - 1e-6));
  // 小さな丸みは 1 枚の面取りにできるが、棒や穴の断面は八角形より粗くしない。
  const isCorner = quarters === 1;
  for (let count = quarters; count < limit; count *= 2) {
    const turn = sweep / count;
    const gap = radius * (1 - Math.cos(turn / 2));
    const length = 2 * radius * Math.sin(turn / 2);
    const smooth = turn <= maxTurn + 1e-9;
    const hidden = isCorner && length < tolerance * visibleLength;
    if (gap <= tolerance && (smooth || hidden)) {
      return count;
    }
  }
  return limit;
}

/** 同心の部品と重ならない円の分割数。頂点の向きをそろえず、いちばん少ない数を選ぶ。 */
export function fewestSegments(radius: number, limit: number) {
  const turn =
    tolerance < radius ? 2 * Math.acos(1 - tolerance / radius) : Math.PI;
  return Math.min(limit, Math.max(6, Math.ceil((Math.PI * 2) / turn)));
}

/** 半径が等しい正多角形どうしで比べるための、面積の大きさ。 */
function polygonArea(segments: number) {
  return segments * Math.sin((Math.PI * 2) / segments);
}

/**
 * 円を segments 角形で代えるとき、面積が limit 角形と等しくなるよう半径に掛ける倍率。
 * 1 画素より細かい穴や点の並びでは、面積の合計が遠くから見た明るさを決める。
 */
export function equalAreaScale(segments: number, limit: number) {
  return Math.sqrt(polygonArea(limit) / polygonArea(segments));
}

/** 面の上の点。角では、入る側と出る側で法線が異なる。 */
export type SurfacePoint = {
  position: Vector3;
  before: Vector3;
  after: Vector3;
};

const chord = new Vector3();
const offset = new Vector3();
const normal = new Vector3();

/** 長さの違いが許容誤差に収まるか。許容誤差が 0 でも、丸め誤差は違いとみなさない。 */
function isHidden(length: number) {
  return length <= Math.max(tolerance, collinear);
}

/**
 * 2 本の線の間を 2 枚の三角形で張っても、間の面から離れないか。
 * 両端の向きがねじれていると、三角形の境目が面から浮く。
 */
export function isUntwisted(
  first: readonly SurfacePoint[],
  second: readonly SurfacePoint[],
  start: number,
  end: number
) {
  const [a, b, c, d] = [first[start], first[end], second[start], second[end]];
  if (!a || !b || !c || !d) {
    return true;
  }
  const twist = offset
    .subVectors(b.position, a.position)
    .sub(d.position)
    .add(c.position);
  return isHidden(twist.length() / 4);
}

/**
 * 補間した法線が、元の法線の代わりになるか。
 * ずれが見分けられない大きさか、同じ向きの法線が現れる位置のずれが許容誤差に収まればよい。
 * turn は、長さ length の面の両端で法線が変わる角度。
 */
function isSameShading(
  interpolated: Vector3,
  original: Vector3,
  length: number,
  turn: number
) {
  return (
    interpolated.dot(original) >= normalCosine * interpolated.length() ||
    interpolated.angleTo(original) * length <= tolerance * turn
  );
}

/** 2 点を結ぶ面が、間の点の位置と法線を許容誤差の範囲で再現できるか。 */
function spanFits(
  from: SurfacePoint,
  to: SurfacePoint,
  between: readonly SurfacePoint[],
  size: number
) {
  const limit = Math.max(tolerance, collinear);
  const length = chord.subVectors(to.position, from.position).length();
  const visible = length > Math.min(limit * visibleLength, size * visibleShare);
  if (visible && from.after.dot(to.before) < maxTurnCosine) {
    return false;
  }
  const turn = from.after.angleTo(to.before);
  return between.every(({ position, before }) => {
    offset.subVectors(position, from.position);
    const along = length
      ? Math.min(1, Math.max(0, offset.dot(chord) / length ** 2))
      : 0;
    if (!isHidden(offset.addScaledVector(chord, -along).length())) {
      return false;
    }
    normal.lerpVectors(from.after, to.before, along);
    return !visible || isSameShading(normal, before, length, turn);
  });
}

/**
 * 同じ並びの線をまとめて間引き、残す点の番号を返す。landmarks の点は必ず残す。
 * 残すのは元の点だけで、粗くしたときの点は細かくしたときの点に必ず含まれる。
 * isFlat には、線どうしの間の面について、区間をまとめてよい条件を渡す。
 */
export function thinLines(
  lines: readonly (readonly SurfacePoint[])[],
  landmarks: readonly number[],
  isFlat: (start: number, end: number) => boolean = () => true
) {
  const size = new Box3()
    .setFromPoints(lines.flat().map(({ position }) => position))
    .getSize(new Vector3())
    .length();
  const fits = (start: number, end: number) =>
    lines.every((line) => {
      const from = line[start];
      const to = line[end];
      const between = line.slice(start + 1, end);
      return !from || !to || spanFits(from, to, between, size);
    });
  const kept: number[] = [];
  const visit = (start: number, end: number) => {
    if (end - start < 2 || (fits(start, end) && isFlat(start, end))) {
      kept.push(end);
      return;
    }
    const middle = Math.floor((start + end) / 2);
    visit(start, middle);
    visit(middle, end);
  };
  for (const [index, landmark] of landmarks.entries()) {
    const previous = landmarks[index - 1];
    if (previous === undefined) {
      kept.push(landmark);
    } else {
      visit(previous, landmark);
    }
  }
  return kept;
}
