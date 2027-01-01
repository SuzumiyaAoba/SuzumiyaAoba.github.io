import { TAU } from "./kit";

type Triple = readonly [x: number, y: number, z: number];
type Box = { min: Triple; max: Triple };

/** 床の 1 辺の長さ（m）。床は原点を中心に、y = 0 に広がる。 */
export const ROOM_SIZE = 4.2;
/** 空を遮る物。壁、壁から張り出した屋根、木箱。 */
export const ROOM_BOXES: readonly Box[] = [
  { min: [-2.1, 0, -2.25], max: [2.1, 1.75, -2.1] },
  { min: [-2.1, 1.5, -2.1], max: [0.3, 1.62, -0.75] },
  { min: [0.65, 0, -0.2], max: [1.35, 0.7, 0.5] },
];

/** 床の点から向き ray へ進み、箱に当たるまでの距離。当たらなければ Infinity。 */
export function roomDistance(x: number, z: number, ray: Triple) {
  const from: Triple = [x, 0, z];
  let nearest = Number.POSITIVE_INFINITY;
  for (const { min, max } of ROOM_BOXES) {
    let enter = 0;
    let exit = nearest;
    for (const axis of [0, 1, 2] as const) {
      const inverse = 1 / (ray[axis] || 1e-9);
      const a = (min[axis] - from[axis]) * inverse;
      const b = (max[axis] - from[axis]) * inverse;
      enter = Math.max(enter, Math.min(a, b));
      exit = Math.min(exit, Math.max(a, b));
    }
    if (enter < exit) {
      nearest = enter;
    }
  }
  return nearest;
}

export type HemisphereMethod = "even" | "cosine";

/** 半球（法線は +y）の向き。u で法線からの傾き、v で方位が決まる。 */
export function hemisphereDirection(
  method: HemisphereMethod,
  u: number,
  v: number
): Triple {
  // 一様なら高さが一様、余弦重みなら円盤の上で一様
  const height = method === "even" ? 1 - u : Math.sqrt(1 - u);
  const ring = Math.sqrt(1 - height * height);
  return [ring * Math.cos(TAU * v), height, ring * Math.sin(TAU * v)];
}

/** 空に抜けた光線 1 本を、いくつ分として数えるか。cosθ/π を確率密度で割った値。 */
export const skyWeight = (method: HemisphereMethod, cosine: number) =>
  method === "even" ? 2 * cosine : 1;

/** 床の点の明るさを、rays 本の光線で見積もる。空が全部見えれば 1。 */
export function estimateSky(
  method: HemisphereMethod,
  x: number,
  z: number,
  options: { rays: number; hasWalls: boolean; random: () => number }
) {
  const { rays, hasWalls, random } = options;
  let sum = 0;
  for (let index = 0; index < rays; index++) {
    const ray = hemisphereDirection(method, random(), random());
    const isOpen = !(hasWalls && Number.isFinite(roomDistance(x, z, ray)));
    sum += isOpen ? skyWeight(method, ray[1]) : 0;
  }
  return sum / rays;
}

/**
 * 床の点の正しい明るさと、光線 1 本で見積もったときの分散。
 * 円盤を細かく分けて、余弦重みの向きをくまなく調べる。
 */
export function exactSky(x: number, z: number, hasWalls: boolean, steps = 40) {
  let light = 0;
  let weighted = 0;
  for (let row = 0; row < steps; row++) {
    for (let column = 0; column < steps; column++) {
      const ray = hemisphereDirection(
        "cosine",
        (row + 0.5) / steps,
        (column + 0.5) / steps
      );
      if (!(hasWalls && Number.isFinite(roomDistance(x, z, ray)))) {
        light += 1 / steps ** 2;
        weighted += (2 * ray[1]) / steps ** 2;
      }
    }
  }
  return {
    light,
    variance: {
      even: Math.max(0, weighted - light ** 2),
      cosine: Math.max(0, light - light ** 2),
    },
  };
}
