import { mix, smoothstep } from "./kit";

type Rgb = [red: number, green: number, blue: number];
type Triple = readonly [x: number, y: number, z: number];

/** 空の半球を、方位と高さで区切った表の大きさ。 */
export const SKY_COLUMNS = 128;
export const SKY_ROWS = 32;
const TEXELS = SKY_COLUMNS * SKY_ROWS;
const AZIMUTH_STEP = (2 * Math.PI) / SKY_COLUMNS;
const HEIGHT_STEP = Math.PI / 2 / SKY_ROWS;

/** 太陽の向き（方位 0〜1、高さ 0〜1）と、見かけの半径（ラジアン）、明るさ。 */
const SUN = { azimuth: 0.46, height: 0.45, radius: 0.085, light: 215 };

const directionAt = (azimuth: number, height: number): Triple => {
  const turn = azimuth * 2 * Math.PI;
  const lift = (height * Math.PI) / 2;
  return [
    Math.cos(lift) * Math.cos(turn),
    Math.sin(lift),
    Math.cos(lift) * Math.sin(turn),
  ];
};
const dot = (a: Triple, b: Triple) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const SUN_DIRECTION = directionAt(SUN.azimuth, SUN.height);

/** ある向きの空の明るさ。地平線に近いほど白く、太陽だけが桁違いに明るい。 */
function skyColor(azimuth: number, height: number): Rgb {
  const angle = Math.acos(
    Math.min(1, dot(directionAt(azimuth, height), SUN_DIRECTION))
  );
  const sun =
    SUN.light * (1 - smoothstep(SUN.radius * 0.8, SUN.radius * 1.2, angle));
  const glow = 0.5 * Math.exp(-((angle / 0.4) ** 2));
  return [
    mix(0.62, 0.13, height) + glow + sun,
    mix(0.7, 0.27, height) + glow * 0.8 + sun * 0.88,
    mix(0.78, 0.6, height) + glow * 0.5 + sun * 0.68,
  ];
}

/** 表のマスの中心の、方位と高さ（0〜1）。 */
const centerOf = (texel: number): [azimuth: number, height: number] => [
  ((texel % SKY_COLUMNS) + 0.5) / SKY_COLUMNS,
  (Math.floor(texel / SKY_COLUMNS) + 0.5) / SKY_ROWS,
];
const directions = Array.from({ length: TEXELS }, (_, texel) =>
  directionAt(...centerOf(texel))
);
const colors = new Float32Array(TEXELS * 3);
for (let texel = 0; texel < TEXELS; texel++) {
  colors.set(skyColor(...centerOf(texel)), texel * 3);
}
export const skyTexel = (texel: number): Rgb => [
  colors[texel * 3] ?? 0,
  colors[texel * 3 + 1] ?? 0,
  colors[texel * 3 + 2] ?? 0,
];
const luminanceOf = ([red, green, blue]: Rgb) =>
  0.2126 * red + 0.7152 * green + 0.0722 * blue;
/** 表の 1 マスが占める立体角。高い所ほど狭い。 */
const solidAngle = (texel: number) =>
  AZIMUTH_STEP *
  HEIGHT_STEP *
  Math.cos((Math.floor(texel / SKY_COLUMNS) + 0.5) * HEIGHT_STEP);

/** 空から選んだ 1 つの向き。density は、立体角あたりの確率密度。 */
export type SkySample = {
  azimuth: number;
  height: number;
  direction: Triple;
  texel: number;
  density: number;
};
/** 空の向きの選び方。densityAt は、表のマスの中での確率密度。 */
export type SkyPicker = {
  pick: (random: () => number) => SkySample;
  densityAt: (texel: number) => number;
};

/** 空のどの向きも同じ確率で選ぶ。 */
export const evenPicker: SkyPicker = {
  pick: (random) => {
    const azimuth = random();
    const height = Math.asin(random()) / (Math.PI / 2);
    const column = Math.min(SKY_COLUMNS - 1, Math.floor(azimuth * SKY_COLUMNS));
    const row = Math.min(SKY_ROWS - 1, Math.floor(height * SKY_ROWS));
    return {
      azimuth,
      height,
      direction: directionAt(azimuth, height),
      texel: row * SKY_COLUMNS + column,
      density: 1 / (2 * Math.PI),
    };
  },
  densityAt: () => 1 / (2 * Math.PI),
};

/** 累積和の表から、u が入る区間を二分探索で探す。 */
function intervalAt(sums: Float64Array, from: number, to: number, u: number) {
  let low = from;
  let high = to;
  while (low < high) {
    const middle = Math.floor((low + high) / 2);
    if ((sums[middle] ?? 1) > u) {
      high = middle;
    } else {
      low = middle + 1;
    }
  }
  return low;
}

/** 重みに比例した確率で、表のマスを選ぶ。マスの中では、方位と高さを一様に選ぶ。 */
function weightedPicker(weightAt: (texel: number) => number): SkyPicker {
  const sums = new Float64Array(TEXELS);
  let total = 0;
  for (let texel = 0; texel < TEXELS; texel++) {
    total += weightAt(texel);
    sums[texel] = total;
  }
  const chanceOf = (texel: number) =>
    ((sums[texel] ?? 0) - (sums[texel - 1] ?? 0)) / total;
  const pick = (random: () => number) => {
    const texel = intervalAt(sums, 0, TEXELS - 1, random() * total);
    const azimuth = ((texel % SKY_COLUMNS) + random()) / SKY_COLUMNS;
    const height = (Math.floor(texel / SKY_COLUMNS) + random()) / SKY_ROWS;
    const direction = directionAt(azimuth, height);
    const side = Math.sqrt(1 - direction[1] ** 2);
    return {
      azimuth,
      height,
      direction,
      texel,
      density:
        chanceOf(texel) / (AZIMUTH_STEP * HEIGHT_STEP * Math.max(1e-6, side)),
    };
  };
  return { pick, densityAt: (texel) => chanceOf(texel) / solidAngle(texel) };
}

/** 空の明るさに比例して選ぶ。 */
export const brightnessPicker = weightedPicker(
  (texel) => luminanceOf(skyTexel(texel)) * solidAngle(texel)
);
/** 太陽とは別の向きを多く選ぶ。 */
export const elsewherePicker = weightedPicker((texel) => {
  const direction = directionAt(...centerOf(texel));
  const angle = Math.acos(Math.min(1, dot(direction, directionAt(0.8, 0.45))));
  return (0.12 + 9 * Math.exp(-((angle / 0.35) ** 2))) * solidAngle(texel);
});

/** 画素に写る面。null なら空が写る。 */
export type Surface = { at: Triple; normal: Triple; albedo: Rgb };
const BALL = { center: [0, 0.62, 0] as Triple, radius: 0.62 };

/** 点 from から向き ray へ進むと球に当たるか。当たれば、そこまでの距離。 */
function ballDistance(from: Triple, ray: Triple) {
  const offset: Triple = [
    from[0] - BALL.center[0],
    from[1] - BALL.center[1],
    from[2] - BALL.center[2],
  ];
  const half = dot(offset, ray);
  const inside = half * half - dot(offset, offset) + BALL.radius ** 2;
  if (inside < 0) {
    return Number.POSITIVE_INFINITY;
  }
  const distance = -half - Math.sqrt(inside);
  return distance > 1e-4 ? distance : Number.POSITIVE_INFINITY;
}

/** 床に置いた球を、少し上から見たときに、各画素へ写る面。 */
export function ballScene(size: number): (Surface | null)[] {
  const eye: Triple = [0, 1.75, 3.5];
  const pitch = Math.atan2(eye[1] - 0.5, eye[2]);
  const spread = Math.tan(0.36);
  return Array.from({ length: size * size }, (_, pixel) => {
    const x = (((pixel % size) + 0.5) / size) * 2 - 1;
    const y = 1 - ((Math.floor(pixel / size) + 0.5) / size) * 2;
    const up = y * spread;
    const ray: Triple = [
      x * spread,
      up * Math.cos(pitch) - Math.sin(pitch),
      -Math.cos(pitch) - up * Math.sin(pitch),
    ];
    const length = Math.sqrt(dot(ray, ray));
    const unit: Triple = [ray[0] / length, ray[1] / length, ray[2] / length];
    const ball = ballDistance(eye, unit);
    if (Number.isFinite(ball)) {
      const at: Triple = [
        eye[0] + unit[0] * ball,
        eye[1] + unit[1] * ball,
        eye[2] + unit[2] * ball,
      ];
      const normal: Triple = [
        (at[0] - BALL.center[0]) / BALL.radius,
        (at[1] - BALL.center[1]) / BALL.radius,
        (at[2] - BALL.center[2]) / BALL.radius,
      ];
      return { at, normal, albedo: [0.78, 0.3, 0.2] };
    }
    const floor = -eye[1] / unit[1];
    if (floor <= 0 || floor > 60) {
      return null;
    }
    return {
      at: [eye[0] + unit[0] * floor, 0, eye[2] + unit[2] * floor],
      normal: [0, 1, 0],
      albedo: [0.72, 0.68, 0.6],
    };
  });
}

/**
 * 面から出る光の見積もり。空から rays 本の向きを選び、
 * 「明るさ × cosθ ÷ 確率密度」を平均する。球に遮られた向きは 0 とする。
 */
export function shadeBySky(
  { at, normal, albedo }: Surface,
  { pick }: SkyPicker,
  rays: number,
  random: () => number
): Rgb {
  const sum: Rgb = [0, 0, 0];
  for (let ray = 0; ray < rays; ray++) {
    const { direction, texel, density } = pick(random);
    const cosine = dot(normal, direction);
    if (cosine > 0 && !Number.isFinite(ballDistance(at, direction))) {
      const weight = cosine / (density * Math.PI * rays);
      sum[0] += (colors[texel * 3] ?? 0) * weight;
      sum[1] += (colors[texel * 3 + 1] ?? 0) * weight;
      sum[2] += (colors[texel * 3 + 2] ?? 0) * weight;
    }
  }
  return [sum[0] * albedo[0], sum[1] * albedo[1], sum[2] * albedo[2]];
}

/**
 * 1 本の光線で見積もったときの誤差（正しい明るさに対する割合）。表のマスを足し合わせて、
 * 正確に求める。光線が N 本なら、これを √N で割る。
 */
export function errorOfOneRay(
  surfaces: readonly Surface[],
  pickers: readonly SkyPicker[]
) {
  const spreads = pickers.map(() => 0);
  let brightness = 0;
  const densities = pickers.map(({ densityAt }) =>
    Float64Array.from({ length: TEXELS }, (_, texel) => densityAt(texel))
  );
  for (const { at, normal } of surfaces) {
    let light = 0;
    const squares = pickers.map(() => 0);
    for (const [texel, direction] of directions.entries()) {
      const cosine = dot(normal, direction);
      if (cosine <= 0 || Number.isFinite(ballDistance(at, direction))) {
        continue;
      }
      const value = luminanceOf(skyTexel(texel)) * cosine;
      const area = solidAngle(texel);
      light += value * area;
      for (const [index, density] of densities.entries()) {
        squares[index] =
          (squares[index] ?? 0) + (value ** 2 / (density[texel] ?? 1)) * area;
      }
    }
    brightness += light / surfaces.length;
    for (const [index, square] of squares.entries()) {
      spreads[index] =
        (spreads[index] ?? 0) + (square - light ** 2) / surfaces.length;
    }
  }
  return spreads.map((spread) => Math.sqrt(Math.max(0, spread)) / brightness);
}
