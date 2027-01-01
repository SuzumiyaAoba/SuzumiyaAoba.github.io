/**
 * 歩き・走りの脚の動き。足首の通り道を先に決め、股関節と膝の角度を余弦定理で逆算する。
 * 接地しているあいだ、足は地面に対して動かないので、速さと周期が合っていれば滑らない。
 * 長さの単位はメートル、角度はラジアン。位相は 0〜1 で、0 が踵（走りでは足の裏）の着く瞬間。
 */

/** 片脚の関節角。脚を前へ振る・膝を曲げる・つま先を上げる向きを正とする。 */
type LegAngles = { hip: number; knee: number; ankle: number };

/** 腰から見た足首の位置（前後と、地面からの高さ）と、足の裏の傾き（つま先が上がる向きが正）。 */
type FootState = { z: number; y: number; pitch: number };

/** 太ももとすねの長さ。 */
export const LEG = { upper: 0.44, lower: 0.44 } as const;
/** 足首から足の裏までの高さ。 */
export const ANKLE_HEIGHT = 0.046;
/** まっすぐ立ったときの、股関節の高さ。 */
export const HIP_JOINT_HEIGHT = LEG.upper + LEG.lower + ANKLE_HEIGHT;

/** 足首から見た、踵と指の付け根（前後, 上下）。 */
const HEEL = [-0.055, -ANKLE_HEIGHT] as const;
const BALL = [0.12, -ANKLE_HEIGHT] as const;

const DEGREE = Math.PI / 180;
const wrap = (value: number) => value - Math.floor(value);
const mix = (a: number, b: number, t: number) => a + (b - a) * t;
const ease = (from: number, to: number, value: number) => {
  const t = Math.min(1, Math.max(0, (value - from) / (to - from)));
  return t * t * (3 - 2 * t);
};

type Gait = {
  /** 1 周期（2 歩）で進む距離。 */
  cycle: number;
  /** 足が地面に着いている割合。 */
  stance: number;
  /** 着地の瞬間の、腰から見た足首の前後の位置。 */
  reach: number;
  /** 着地の瞬間と、地面を離れる瞬間の足の裏の傾き（度）。 */
  strikePitch: number;
  pushPitch: number;
  /** 足の裏全体が着く位相と、踵が上がり始める位相。 */
  flat: number;
  heelOff: number;
  /** 遊脚の途中で通る点 [位相, 前後, 高さ, 傾き（度）]。 */
  swing: readonly (readonly [number, number, number, number])[];
  /** 股関節の高さ：平均の下がり、上下動の大きさ、最も高くなる位相。 */
  sink: number;
  bounce: number;
  top: number;
};

const WALK: Gait = {
  cycle: 1.2,
  stance: 0.62,
  reach: 0.29,
  strikePitch: 20,
  pushPitch: -52,
  flat: 0.09,
  heelOff: 0.36,
  swing: [
    [0.72, -0.19, 0.175, -38],
    [0.84, 0.1, 0.1, -4],
    [0.94, 0.275, 0.085, 18],
  ],
  sink: 0.021,
  bounce: 0.011,
  top: 0.31,
};
const RUN: Gait = {
  cycle: 1.9,
  stance: 0.36,
  reach: 0.21,
  strikePitch: 4,
  pushPitch: -56,
  flat: 0.03,
  heelOff: 0.16,
  swing: [
    [0.5, -0.42, 0.36, -88],
    [0.66, -0.1, 0.44, -52],
    [0.82, 0.29, 0.27, -8],
    [0.93, 0.31, 0.11, 6],
  ],
  sink: 0.05,
  bounce: 0.036,
  top: 0.43,
};

/** 接地しているあいだの足。踵か指の付け根を軸に回り、その点は地面から動かない。 */
function stanceFoot(gait: Gait, phase: number): FootState {
  const flatZ = gait.reach - gait.cycle * phase;
  const landing = 1 - ease(0, gait.flat, phase);
  const pushing = ease(gait.heelOff, gait.stance + 0.04, phase);
  const pitch =
    (gait.strikePitch * landing + gait.pushPitch * pushing) * DEGREE;
  const [pivotZ, pivotY] = pitch >= 0 ? HEEL : BALL;
  return {
    z: flatZ + pivotZ - (pivotZ * Math.cos(pitch) - pivotY * Math.sin(pitch)),
    y: -(pivotZ * Math.sin(pitch) + pivotY * Math.cos(pitch)),
    pitch,
  };
}

const knot = (at: number, foot: FootState) =>
  [at, foot.z, foot.y, foot.pitch] as const;

/** 接地から次の接地までの全体。遊脚は、前後の接地と速さがつながる曲線で結ぶ。 */
function footState(gait: Gait, phase: number): FootState {
  if (phase <= gait.stance) {
    return stanceFoot(gait, phase);
  }
  const step = 0.004;
  const first = knot(gait.stance, stanceFoot(gait, gait.stance));
  const last = knot(1, stanceFoot(gait, 0));
  const knots = [
    knot(gait.stance - step, stanceFoot(gait, gait.stance - step)),
    first,
    ...gait.swing.map(
      ([at, z, y, pitch]) => [at, z, y, pitch * DEGREE] as const
    ),
    last,
    knot(1 + step, stanceFoot(gait, step)),
  ];
  const index = knots.findIndex(
    (_, i) => i >= 1 && phase <= (knots[i + 1]?.[0] ?? 2)
  );
  const p1 = knots[index] ?? first;
  const p2 = knots[index + 1] ?? last;
  const p0 = knots[index - 1] ?? p1;
  const p3 = knots[index + 2] ?? p2;
  const width = p2[0] - p1[0];
  const t = (phase - p1[0]) / width;
  const read = (axis: 1 | 2 | 3) => {
    const m1 =
      index === 1
        ? ((p1[axis] - p0[axis]) / (p1[0] - p0[0])) * width
        : ((p2[axis] - p0[axis]) / (p2[0] - p0[0])) * width;
    const m2 =
      index === knots.length - 3
        ? ((p3[axis] - p2[axis]) / (p3[0] - p2[0])) * width
        : ((p3[axis] - p1[axis]) / (p3[0] - p1[0])) * width;
    const t2 = t * t;
    const t3 = t2 * t;
    return (
      (2 * t3 - 3 * t2 + 1) * p1[axis] +
      (t3 - 2 * t2 + t) * m1 +
      (3 * t2 - 2 * t3) * p2[axis] +
      (t3 - t2) * m2
    );
  };
  return { z: read(1), y: read(2), pitch: read(3) };
}

/** 股関節の高さ。stride = 歩幅の大きさ（0 で直立、1 でふつう）、run = 走りの割合（0〜1）。 */
export function hipJointHeight(phase: number, stride = 1, run = 0) {
  const drop = (gait: Gait) =>
    gait.sink - gait.bounce * Math.cos(4 * Math.PI * (phase - gait.top));
  // 歩幅が大きいほど、前後に開いた脚が届くように腰が下がる
  return HIP_JOINT_HEIGHT - mix(drop(WALK), drop(RUN), run) * stride * stride;
}

/** 足首を、腰から見た位置（前後, 上下）に届かせる関節角。 */
export function solveLeg(z: number, y: number, pitch: number): LegAngles {
  const { upper, lower } = LEG;
  const distance = Math.min(Math.hypot(z, y), (upper + lower) * 0.9999);
  const inner =
    (upper * upper + lower * lower - distance * distance) / (2 * upper * lower);
  const lift =
    (upper * upper + distance * distance - lower * lower) /
    (2 * upper * distance);
  const knee = Math.PI - Math.acos(Math.max(-1, Math.min(1, inner)));
  const hip = Math.atan2(z, -y) + Math.acos(Math.max(-1, Math.min(1, lift)));
  return { hip, knee, ankle: pitch - (hip - knee) };
}

/** 歩き・走りの片脚の関節角。jointZ は、骨盤の回転で股関節が前へ出ている量。 */
export function legAngles(phase: number, stride = 1, run = 0, jointZ = 0) {
  const at = wrap(phase);
  const walk = footState(WALK, at);
  const sprint = footState(RUN, at);
  const read = (axis: keyof FootState) => mix(walk[axis], sprint[axis], run);
  return solveLeg(
    read("z") * stride - jointZ,
    ANKLE_HEIGHT +
      (read("y") - ANKLE_HEIGHT) * stride -
      hipJointHeight(at, stride, run),
    read("pitch") * stride
  );
}

/** 1 周期（2 歩）で進む距離。 */
export const cycleLength = (stride = 1, run = 0) =>
  mix(WALK.cycle, RUN.cycle, run) * stride;

/** 接地している割合。 */
export const stanceRatio = (run = 0) => mix(WALK.stance, RUN.stance, run);

/** 接地している足が、腰から見てどこを踏んでいるか（前後）。phase はその脚の位相。 */
export const plantedZ = (phase: number, stride = 1, run = 0) =>
  (mix(WALK.reach, RUN.reach, run) -
    mix(WALK.cycle, RUN.cycle, run) * wrap(phase)) *
  stride;
