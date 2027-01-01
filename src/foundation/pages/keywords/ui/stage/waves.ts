import { Vector4 } from "three";
import type { IUniform } from "three";
import { rng, TAU } from "./kit";
import type { WaterShape } from "./water";

const GRAVITY = 9.81;
const MAX_WAVES = 12;

export type Wave = {
  /** 進む向き（+x からの角度）。 */
  angle: number;
  wavelength: number;
  amplitude: number;
  phase: number;
};

/** 風向きの周りに散らばった、波長と振幅の違う波の集合。短い波ほど低い。 */
export function waveSet(
  options: {
    seed?: number;
    wavelength?: number;
    amplitude?: number;
    spread?: number;
  } = {}
) {
  const random = rng(options.seed ?? 3);
  const wavelength = options.wavelength ?? 8;
  const amplitude = options.amplitude ?? 0.35;
  const spread = options.spread ?? 0.9;
  return Array.from({ length: MAX_WAVES }, (_, index): Wave => {
    const shorter = 0.76 ** index;
    return {
      angle: (random() - 0.5) * spread * 2,
      wavelength: wavelength * shorter * (0.92 + random() * 0.16),
      // 短い波ほど、長さのわりにも低くする
      amplitude: amplitude * shorter ** 1.5 * (0.85 + random() * 0.3),
      phase: random() * TAU,
    };
  });
}

/** GLSL に渡すための配列（向き x・向き z・波数 k・振幅）と位相。 */
export function waveUniforms(waves: readonly Wave[]) {
  return {
    uWaves: {
      value: waves.map(
        (wave) =>
          new Vector4(
            Math.cos(wave.angle),
            Math.sin(wave.angle),
            TAU / wave.wavelength,
            wave.amplitude
          )
      ),
    },
    uPhases: { value: waves.map((wave) => wave.phase) },
    uWaveCount: { value: waves.length },
    /** 横に動く幅が、上下に動く幅の何倍か。0 で正弦波、1 で円運動（ゲルストナー波）。 */
    uSway: { value: 1 },
    uAmplitudeScale: { value: 1 },
    uTime: { value: 0 },
  };
}

export type WaveState = ReturnType<typeof waveUniforms>;

/** 波を順に足し合わせる GLSL。body では d（向き）・k（波数）・a（振幅）・theta（位相）を使える。 */
const eachWave = (body: string) => /* glsl */ `
  for (int i = 0; i < ${MAX_WAVES}; i++) {
    if (float(i) >= uWaveCount) break;
    vec2 d = uWaves[i].xy;
    float k = uWaves[i].z;
    float a = uWaves[i].w * uAmplitudeScale;
    // 深い水の波は、長いほど速く進む：ω = √(gk)
    float theta = k * dot(d, rest) - sqrt(${GRAVITY.toFixed(2)} * k) * uTime + uPhases[i];
    ${body}
  }
`;

/** 水面の泡。amount は、もとの位置 rest での泡の量（0〜1）を求める GLSL の式。 */
type SurfaceFoam = {
  declarations: string;
  uniforms: Record<string, IUniform>;
  amount: string;
};

/** waterBlock に渡す、ゲルストナー波の水面。 */
export const gerstnerShape = (
  state: WaveState,
  foam?: SurfaceFoam
): WaterShape => ({
  uniforms: { ...state, ...foam?.uniforms },
  glsl: /* glsl */ `
    ${foam?.declarations ?? ""}
    uniform vec4 uWaves[${MAX_WAVES}];
    uniform float uPhases[${MAX_WAVES}];
    uniform float uWaveCount;
    uniform float uSway;
    uniform float uAmplitudeScale;
    uniform float uTime;
    vec3 seaOffset(vec2 rest) {
      vec3 offset = vec3(0.0);
      ${eachWave("offset += a * vec3(uSway * d.x * cos(theta), sin(theta), uSway * d.y * cos(theta));")}
      return offset;
    }
    vec3 seaNormal(vec2 rest, out float foam) {
      // 元の位置を x・z に少し動かしたとき、水面の点がどちらへ動くか
      vec3 alongX = vec3(1.0, 0.0, 0.0);
      vec3 alongZ = vec3(0.0, 0.0, 1.0);
      ${eachWave(`
        vec3 slope = k * a * vec3(-uSway * d.x * sin(theta), cos(theta), -uSway * d.y * sin(theta));
        alongX += d.x * slope;
        alongZ += d.y * slope;
      `)}
      foam = ${foam?.amount ?? "0.0"};
      return normalize(cross(alongZ, alongX));
    }
  `,
});

/**
 * もとの位置 (x, z) の周りの水面の面積が、もとの何倍になっているか（ヤコビアン）。
 * 波頭では水の粒が寄り集まるので小さくなり、0 を下回ると水面が裏返っている。
 */
export function areaRatio(state: WaveState, x: number, z: number) {
  let xx = 1;
  let zz = 1;
  let xz = 0;
  const waves = state.uWaves.value;
  for (let index = 0; index < state.uWaveCount.value; index++) {
    const wave = waves[index];
    if (!wave) {
      continue;
    }
    const k = wave.z;
    const theta =
      k * (wave.x * x + wave.y * z) -
      Math.sqrt(GRAVITY * k) * state.uTime.value +
      (state.uPhases.value[index] ?? 0);
    const squeeze =
      state.uSway.value *
      k *
      wave.w *
      state.uAmplitudeScale.value *
      Math.sin(theta);
    xx -= squeeze * wave.x * wave.x;
    zz -= squeeze * wave.y * wave.y;
    xz -= squeeze * wave.x * wave.y;
  }
  return xx * zz - xz * xz;
}

/** 使っている波について、k × 振幅の合計。uSway を掛けて 1 を超えると、水面が裏返る。 */
export function totalSteepness(state: WaveState) {
  let sum = 0;
  for (const wave of state.uWaves.value.slice(0, state.uWaveCount.value)) {
    sum += wave.z * wave.w * state.uAmplitudeScale.value;
  }
  return sum;
}

/**
 * CPU で同じ波を計算する（元の位置 → 移動後の位置）。
 * depth を渡すと、水面より下にある水の粒の位置を返す。深いほど小さな円を描く。
 */
export function gerstnerPoint(
  state: WaveState,
  x: number,
  z: number,
  depth = 0
) {
  let ox = 0;
  let oy = -depth;
  let oz = 0;
  const waves = state.uWaves.value;
  for (let index = 0; index < state.uWaveCount.value; index++) {
    const wave = waves[index];
    if (!wave) {
      continue;
    }
    const k = wave.z;
    const a = wave.w * state.uAmplitudeScale.value * Math.exp(-k * depth);
    const theta =
      k * (wave.x * x + wave.y * z) -
      Math.sqrt(GRAVITY * k) * state.uTime.value +
      (state.uPhases.value[index] ?? 0);
    const across = a * state.uSway.value * Math.cos(theta);
    ox += across * wave.x;
    oz += across * wave.y;
    oy += a * Math.sin(theta);
  }
  return { x: x + ox, y: oy, z: z + oz };
}

/** 元の位置が (x, z)、深さが depth の水の粒が、いま動いている速さ（m/s）。 */
export function gerstnerVelocity(
  state: WaveState,
  x: number,
  z: number,
  depth: number
) {
  let vx = 0;
  let vy = 0;
  let vz = 0;
  const waves = state.uWaves.value;
  for (let index = 0; index < state.uWaveCount.value; index++) {
    const wave = waves[index];
    if (!wave) {
      continue;
    }
    const k = wave.z;
    const omega = Math.sqrt(GRAVITY * k);
    const speed =
      omega * wave.w * state.uAmplitudeScale.value * Math.exp(-k * depth);
    const theta =
      k * (wave.x * x + wave.y * z) -
      omega * state.uTime.value +
      (state.uPhases.value[index] ?? 0);
    const across = speed * state.uSway.value * Math.sin(theta);
    vx += across * wave.x;
    vz += across * wave.y;
    vy -= speed * Math.cos(theta);
  }
  return { x: vx, y: vy, z: vz };
}

/** 水平位置 (x, z) にいま来ている水面の点。もとの位置を、横のずれを引き戻しながら求める。 */
export function surfaceAt(state: WaveState, x: number, z: number) {
  let restX = x;
  let restZ = z;
  let point = gerstnerPoint(state, restX, restZ);
  for (let iteration = 0; iteration < 4; iteration++) {
    restX -= point.x - x;
    restZ -= point.z - z;
    point = gerstnerPoint(state, restX, restZ);
  }
  return { height: point.y, restX, restZ };
}
