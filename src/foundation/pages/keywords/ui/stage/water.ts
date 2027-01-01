import {
  BufferAttribute,
  BufferGeometry,
  Color,
  DataTexture,
  DataUtils,
  DoubleSide,
  HalfFloatType,
  LinearFilter,
  Mesh,
  RGBAFormat,
  RGFormat,
  Scene,
  ShaderMaterial,
  Vector2,
  Vector3,
} from "three";
import type { IUniform } from "three";
import { fullscreenPass, fullscreenVertex, screenTarget } from "./post";
import type { DemoContext } from "./types";

/**
 * 水面の形。glsl には次の 2 つの関数を定義する。
 *   vec3 seaOffset(vec2 rest)                 … 元の位置 rest にある水面の点のずれ（x・高さ・z）
 *   vec3 seaNormal(vec2 rest, out float foam) … その点の法線と、泡の量（0〜1）
 * flows が true のときは、水平の流れの速さ（m/s）を返す関数も定義する。さざ波と泡の網目が、流れに乗って動く。
 *   vec2 seaDrift(vec2 rest)
 */
export type WaterShape = {
  glsl: string;
  uniforms: Record<string, IUniform>;
  flows?: boolean;
};

export type WaterLook = {
  /** 1 m 進むごとに失われる光の強さ（赤・緑・青）。赤が先に消えるので、深いほど青くなる。 */
  absorption?: readonly [number, number, number];
  /** 水の中で散らばって目に届く光の色。 */
  scatter?: string;
  /** 濁り。大きいほど向こうが見えない。 */
  turbidity?: number;
  /** 細かいさざ波の強さ。 */
  ripple?: number;
  /** 波の高さの目安（m）。これより高い波頭は、向こうから来る光が透けて明るくなる。 */
  crest?: number;
  /** さざ波と泡の網目の細かさの倍率。広い海を縮めて見せるときに大きくする。 */
  grain?: number;
};

/** 奥の低い太陽。手前へ向かって光るので、水面のきらめきと、波頭を透ける光が見える。 */
const SUN = new Vector3(-5.5, 5, -8).normalize();

/** 水面に映る空の色。地平と、太陽のある側が明るい。 */
const glslSky = /* glsl */ `
  uniform vec3 uSun;
  vec3 skyColor(vec3 direction) {
    float up = clamp(direction.y, 0.0, 1.0);
    float toward = max(dot(direction, uSun), 0.0);
    vec3 horizon = mix(vec3(0.22, 0.33, 0.41), vec3(0.85, 0.77, 0.67), pow(toward, 5.0));
    vec3 sky = mix(horizon, vec3(0.04, 0.09, 0.16), pow(up, 0.55));
    return sky + vec3(1.0, 0.86, 0.68) * pow(toward, 28.0) * 0.45;
  }
`;

const waterVertex = (shape: WaterShape) => /* glsl */ `
  uniform float uBottom;
  uniform float uLevel;
  varying vec3 vPoint;
  varying vec3 vFace;
  varying vec2 vRest;
  varying float vUnder;
  ${shape.glsl}
  void main() {
    // 横へのずれを打ち消す元の位置を、くり返しで求める。
    // こうすると、水面を切り取った面がまっすぐな平面になる
    vec2 rest = position.xz;
    for (int i = 0; i < 6; i++) { rest = position.xz - seaOffset(rest).xz; }
    float surface = seaOffset(rest).y;
    vRest = rest;
    vFace = normal;
    // position.y は、水面で 0、底で 1
    vUnder = position.y * (surface - uBottom);
    vPoint = vec3(position.x, uLevel + surface - vUnder, position.z);
    gl_Position = projectionMatrix * viewMatrix * vec4(vPoint, 1.0);
  }
`;

/** さざ波の傾き surfaceRipple と、泡の濃さ surfaceFoam。 */
const stillDetail = /* glsl */ `
  vec2 surfaceRipple(vec2 rest, float footprint) {
    return rippleSlope(rest * uGrain, footprint * uGrain) * uRipple;
  }
  float surfaceFoam(float amount, vec2 rest, float footprint) {
    return foamMask(amount, rest * uGrain, footprint * uGrain);
  }
`;

/**
 * 流れに乗せて動かす場合。同じ模様を流し続けると引き伸ばされるので、
 * 半周期ずらした 2 枚を用意し、片方が最初に戻る瞬間はもう片方だけを見せる。
 */
const flowingDetail = /* glsl */ `
  const float CARRY = 0.9; // 1 周期の秒数
  vec2 carried(vec2 rest, float phase) {
    return (rest - seaDrift(rest) * (phase - 0.5) * CARRY) * uGrain;
  }
  vec2 surfaceRipple(vec2 rest, float footprint) {
    float phase = fract(uClock / CARRY);
    float swap = abs(phase * 2.0 - 1.0);
    vec2 first = rippleSlope(carried(rest, phase), footprint * uGrain);
    vec2 second = rippleSlope(carried(rest, fract(phase + 0.5)) + 3.7, footprint * uGrain);
    return mix(first, second, swap) * uRipple;
  }
  float surfaceFoam(float amount, vec2 rest, float footprint) {
    if (amount <= 0.003) { return 0.0; }
    float phase = fract(uClock / CARRY);
    float swap = abs(phase * 2.0 - 1.0);
    float first = foamMask(amount, carried(rest, phase), footprint * uGrain);
    float second = foamMask(amount, carried(rest, fract(phase + 0.5)) + 3.7, footprint * uGrain);
    return mix(first, second, swap);
  }
`;

const waterFragment = (shape: WaterShape) => /* glsl */ `
  #include <common>
  #include <packing>
  uniform sampler2D uSceneColor;
  uniform sampler2D uSceneDepth;
  uniform vec2 uResolution;
  uniform vec2 uClip;
  uniform vec3 uBoxMin;
  uniform vec3 uBoxMax;
  uniform vec3 uAbsorption;
  uniform vec3 uScatter;
  uniform float uTurbidity;
  uniform float uRipple;
  uniform float uCrest;
  uniform float uGrain;
  uniform float uLevel;
  uniform float uClock;
  varying vec3 vPoint;
  varying vec3 vFace;
  varying vec2 vRest;
  varying float vUnder;
  uniform mat4 projectionMatrix;
  ${glslSky}
  ${shape.glsl}

  /** 画面の uv に写っている物まで、視線に沿って何 m あるか。 */
  float solidDistance(vec2 uv, vec3 ray) {
    float depth = texture2D(uSceneDepth, uv).x;
    float along = -perspectiveDepthToViewZ(depth, uClip.x, uClip.y);
    vec3 forward = -vec3(viewMatrix[0][2], viewMatrix[1][2], viewMatrix[2][2]);
    return along / max(dot(ray, forward), 1e-3);
  }

  /** 水の中の点から進んで、水のかたまりの外へ出るまでの長さ。 */
  float exitLength(vec3 from, vec3 direction) {
    vec3 wall = mix(uBoxMin, uBoxMax, step(0.0, direction));
    vec3 lengths = (wall - from) / (direction + vec3(1e-5) * sign(direction + 1e-6));
    return max(0.0, min(lengths.x, min(lengths.y, lengths.z)));
  }

  /** 水の中の点 target が写っている画面の位置と、そこにある物の位置。隠れていれば false。 */
  bool findInWater(vec3 target, vec3 ray, bool cut, out vec2 uv, out vec3 hit) {
    vec4 clip = projectionMatrix * viewMatrix * vec4(target, 1.0);
    uv = clip.xy / clip.w * 0.5 + 0.5;
    vec3 toward = normalize(target - cameraPosition);
    hit = cameraPosition + toward * solidDistance(uv, toward);
    bool outside = any(lessThan(uv, vec2(0.0))) || any(greaterThan(uv, vec2(1.0)));
    bool hidden = dot(hit - vPoint, ray) < 0.0 || (!cut && hit.y > vPoint.y);
    return !outside && !hidden;
  }

  float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
  vec2 hash2(vec2 p) { return vec2(hash(p), hash(p + 17.3)); }

  /** 泡の網目：いちばん近い点と 2 番目に近い点の差が小さい所（セルのふち）ほど大きい。 */
  float foamCells(vec2 p) {
    vec2 cell = floor(p);
    vec2 local = fract(p);
    float nearest = 8.0;
    float second = 8.0;
    for (int j = -1; j <= 1; j++) {
      for (int i = -1; i <= 1; i++) {
        vec2 corner = vec2(float(i), float(j));
        vec2 to = corner + 0.15 + 0.7 * hash2(cell + corner) - local;
        float d = dot(to, to);
        if (d < nearest) { second = nearest; nearest = d; }
        else if (d < second) { second = d; }
      }
    }
    return 1.0 - smoothstep(0.02, 0.5, sqrt(second) - sqrt(nearest));
  }

  /** 細かさ scale の網目。1 画素より細かくなる所は、平均の濃さに近づける。 */
  float foamLayer(vec2 p, float scale, float footprint) {
    float blur = smoothstep(0.1, 0.45, footprint * scale);
    return mix(foamCells(p * scale + scale), 0.45, blur);
  }

  /** 泡の量 amount（0〜1）を、網目のある白さに直す。footprint は 1 画素の幅。 */
  float foamMask(float amount, vec2 p, float footprint) {
    if (amount <= 0.003) { return 0.0; }
    float pattern = 0.6 * foamLayer(p, 2.3, footprint) + 0.4 * foamLayer(p, 6.1, footprint);
    return smoothstep(1.0 - amount, 1.45 - amount * 0.75, pattern + amount * 0.5);
  }

  /** 格子の角に置いた乱数をなめらかにつないだノイズの、傾き。 */
  vec2 noiseSlope(vec2 p) {
    vec2 cell = floor(p);
    vec2 f = fract(p);
    vec2 u = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);
    vec2 du = 30.0 * f * f * (f * (f - 2.0) + 1.0);
    float a = hash(cell);
    float b = hash(cell + vec2(1.0, 0.0));
    float c = hash(cell + vec2(0.0, 1.0));
    float d = hash(cell + vec2(1.0, 1.0));
    return du * (vec2(b - a, c - a) + (a - b - c + d) * u.yx);
  }

  /** 向きと細かさの違うノイズを流して重ねた、さざ波の傾き。footprint は 1 画素の幅（m）。 */
  vec2 rippleSlope(vec2 p, float footprint) {
    vec2 slope = vec2(0.0);
    float scale = 2.3;
    for (int i = 0; i < 4; i++) {
      float n = float(i);
      float angle = n * 1.9 + 0.4;
      mat2 turn = mat2(cos(angle), sin(angle), -sin(angle), cos(angle));
      vec2 q = turn * p * scale + vec2(0.9, 0.25) * uClock * (1.0 + 0.4 * n);
      // 1 画素より細かい波は、ちらつくだけなので消す
      float fade = 1.0 - smoothstep(0.2, 0.7, footprint * scale);
      slope += (noiseSlope(q) * turn) * (0.036 + 0.012 * n) * fade;
      scale *= 2.1;
    }
    return slope;
  }

  ${shape.flows === true ? flowingDetail : stillDetail}

  /** 切り口の輪郭：いちばん近い角の線までの長さ。 */
  float edgeDistance() {
    vec3 toMin = abs(vPoint - uBoxMin);
    vec3 toMax = abs(uBoxMax - vPoint);
    vec3 nearest = min(toMin, toMax);
    float side = abs(vFace.x) > 0.5 ? nearest.z : nearest.x;
    return min(side, toMin.y);
  }

  void main() {
    vec2 screen = gl_FragCoord.xy / uResolution;
    vec3 toPoint = vPoint - cameraPosition;
    float reach = length(toPoint);
    vec3 ray = toPoint / reach;
    // 手前に物があるときは、先に描いた場面をそのまま見せる
    if (solidDistance(screen, ray) < reach + 0.004) { discard; }

    float footprint = length(fwidth(vPoint));
    bool cut = vFace.y < 0.5;
    vec3 normal = normalize(vFace);
    float foam = 0.0;
    if (!cut) {
      normal = seaNormal(vRest, foam);
      vec2 slope = surfaceRipple(vRest, footprint);
      normal = normalize(normal + vec3(-slope.x, 0.0, -slope.y) * normal.y);
      // 波の裏側が見える所では、手前へ向ける
      float away = dot(normal, ray);
      normal = away > -0.02 ? normalize(normal - ray * (away + 0.02)) : normal;
    }

    // 水の中を進む向きと、水から出る点。切り口は薄いガラスとみなし、曲げない
    vec3 inside = ray;
    vec3 end = vPoint;
    if (cut) {
      end += ray * exitLength(vPoint, ray);
    } else {
      inside = refract(ray, normal, 1.0 / 1.33);
      float toBottom = (uBoxMin.y - vPoint.y) / min(inside.y, -0.05);
      end += inside * min(toBottom, solidDistance(screen, ray) - reach);
      // 横から出ていく光はふちの底に当たったことにして、海がまだ続いているように見せる
      end.xz = clamp(end.xz, uBoxMin.xz + 0.02, uBoxMax.xz - 0.02);
    }
    vec2 bent;
    vec3 hit;
    bool found = findInWater(end, ray, cut, bent, hit);
    // 底の浅い所では、決めた深さまで進むと地面に潜る。もっと手前で当たる所を探す
    for (int i = 1; i < 6 && !found && !cut; i++) {
      found = findInWater(mix(vPoint, end, pow(0.55, float(i))), ray, cut, bent, hit)
        && all(greaterThan(hit.xz, uBoxMin.xz - 0.05))
        && all(lessThan(hit.xz, uBoxMax.xz + 0.05));
    }
    // 曲がった先が手前の物に隠れて写っていないときは、左右の見えている所の色を借りる
    vec3 side = normalize(vec3(-ray.z, 0.0, ray.x)) * (uBoxMax.x - uBoxMin.x) * 0.04;
    vec3 entry = vPoint;
    for (int i = 0; i < 14 && !found; i++) {
      float away = floor(float(i) / 2.0) + 1.0;
      away += max(0.0, away - 4.0) * 2.0;
      vec3 near = end + side * (i % 2 == 0 ? away : -away);
      near.xz = clamp(near.xz, uBoxMin.xz + 0.02, uBoxMax.xz - 0.02);
      found = findInWater(near, ray, cut, bent, hit);
      entry = vPoint + near - end;
    }
    if (!found) {
      bent = screen;
      hit = cameraPosition + ray * solidDistance(screen, ray);
    }
    // 見つからず、まっすぐ進んでも水の外へ抜けてしまうときは、底の色で埋める
    bool lost = !found && !cut && hit.y < uBoxMin.y - 0.5;
    float path = min(distance(vPoint, end), distance(found ? entry : vPoint, hit));

    // 水の中：向こうの景色は進むほど暗くなり、散らばった光が加わる
    float deepest = vUnder + max(0.0, -inside.y) * path;
    vec3 behind = lost ? vec3(0.2, 0.18, 0.13) : texture2D(uSceneColor, bent).rgb;
    vec3 seen = behind * exp(-uAbsorption * (path + 0.4 * deepest));
    vec3 glow = uScatter * exp(-uAbsorption * (0.35 * vUnder + 0.45 * deepest));
    // 太陽の側を見ているとき、薄い波頭は、向こうから来た光が透けて明るい緑になる
    float raised = clamp((vPoint.y - uLevel) / uCrest * 0.5 + 0.35, 0.0, 1.5);
    float backlit = pow(max(dot(ray, normalize(vec3(uSun.x, 0.0, uSun.z))), 0.0), 2.0);
    glow += vec3(0.05, 0.42, 0.36) * raised * raised * backlit * exp(-1.6 * vUnder);
    vec3 color = seen + glow * (1.0 - exp(-uTurbidity * path));

    float facing = max(dot(-ray, normal), 0.0);
    vec3 mirrored = reflect(ray, normal);
    mirrored.y = abs(mirrored.y);
    if (cut) {
      float fresnel = 0.02 + 0.3 * pow(1.0 - facing, 5.0);
      color = mix(color, skyColor(normalize(mirrored)), fresnel);
      // 水面のふちと角に細い線を入れて、切り取った形をはっきりさせる
      float rim = 1.0 - smoothstep(footprint, footprint * 2.4, vUnder);
      float frame = 1.0 - smoothstep(footprint * 0.4, footprint * 1.6, edgeDistance());
      color += vec3(0.3, 0.42, 0.45) * rim + vec3(0.08, 0.14, 0.16) * frame;
    } else {
      float fresnel = 0.02 + 0.98 * pow(1.0 - facing, 5.0);
      color = mix(color, skyColor(normalize(mirrored)), min(fresnel, 0.85));
      float glint = max(dot(normal, normalize(uSun - ray)), 0.0);
      color += vec3(1.0, 0.9, 0.76) * (min(pow(glint, 3000.0) * 4.0, 1.8) + pow(glint, 110.0) * 0.12);
      float white = surfaceFoam(foam, vRest, footprint);
      vec3 foamColor = vec3(0.78, 0.84, 0.87) * (0.45 + 0.6 * max(dot(normal, uSun), 0.0));
      color = mix(color, foamColor, white);
    }
    gl_FragColor = vec4(color, 1.0);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`;

/**
 * 縦横に並べた点の高さで決まる水面。write で、点ごとの高さ（m）と泡の量を書き換える。
 * 点は水面の端から端まで、columns×rows 個を等間隔に並べる。
 * flows を true にすると、点ごとの流れの速さも書き込めて、泡の網目が流れに乗る。
 */
export function gridSurface(
  context: DemoContext,
  options: {
    width: number;
    length: number;
    columns: number;
    rows: number;
    flows?: boolean;
  }
) {
  const { width, length, columns, rows } = options;
  const flows = options.flows ?? false;
  const channels = flows ? 4 : 2;
  const values = new Uint16Array(columns * rows * channels);
  const texture = context.track(
    new DataTexture(
      values,
      columns,
      rows,
      flows ? RGBAFormat : RGFormat,
      HalfFloatType
    )
  );
  texture.minFilter = LinearFilter;
  texture.magFilter = LinearFilter;
  texture.unpackAlignment = 1;
  const cell = (width / (columns - 1)).toFixed(5);
  const shape: WaterShape = {
    uniforms: { uHeights: { value: texture } },
    flows,
    glsl: /* glsl */ `
      uniform sampler2D uHeights; // 高さと、泡の量。続けて、流れの速さ（右向き・手前向き）
      vec4 heightCell(vec2 rest) {
        const vec2 points = vec2(${columns.toFixed(1)}, ${rows.toFixed(1)});
        const vec2 size = vec2(${width.toFixed(4)}, ${length.toFixed(4)});
        return texture2D(uHeights, ((rest / size + 0.5) * (points - 1.0) + 0.5) / points);
      }
      vec2 seaDrift(vec2 rest) { return heightCell(rest).zw; }
      vec3 seaOffset(vec2 rest) { return vec3(0.0, heightCell(rest).x, 0.0); }
      vec3 seaNormal(vec2 rest, out float foam) {
        const vec2 e = vec2(${cell}, 0.0);
        foam = heightCell(rest).y;
        return normalize(vec3(
          heightCell(rest - e.xy).x - heightCell(rest + e.xy).x,
          2.0 * e.x,
          heightCell(rest - e.yx).x - heightCell(rest + e.yx).x
        ));
      }
    `,
  };
  const write = (
    heightAt: (index: number) => number,
    foamAt?: (index: number) => number,
    driftAt?: (index: number) => { x: number; z: number }
  ) => {
    for (let index = 0; index < columns * rows; index++) {
      const at = index * channels;
      values[at] = DataUtils.toHalfFloat(heightAt(index));
      values[at + 1] = foamAt ? DataUtils.toHalfFloat(foamAt(index)) : 0;
      if (flows && driftAt) {
        const { x, z } = driftAt(index);
        values[at + 2] = DataUtils.toHalfFloat(x);
        values[at + 3] = DataUtils.toHalfFloat(z);
      }
    }
    texture.needsUpdate = true;
  };
  return { shape, write };
}

/** 水面の格子と、まわりの 4 つの切り口。y は水面で 0、底で 1。 */
function blockGeometry(
  width: number,
  length: number,
  columns: number,
  rows: number
) {
  const positions: number[] = [];
  const normals: number[] = [];
  const indices: number[] = [];
  const xAt = (i: number) => (i / columns - 0.5) * width;
  const zAt = (j: number) => (j / rows - 0.5) * length;
  for (let j = 0; j <= rows; j++) {
    for (let i = 0; i <= columns; i++) {
      positions.push(xAt(i), 0, zAt(j));
      normals.push(0, 1, 0);
    }
  }
  for (let j = 0; j < rows; j++) {
    for (let i = 0; i < columns; i++) {
      const a = j * (columns + 1) + i;
      const b = a + columns + 1;
      indices.push(a, b, a + 1, b, b + 1, a + 1);
    }
  }
  /** 外から見て左から右へ点を並べた、1 つの切り口。 */
  const wall = (
    steps: number,
    at: (t: number) => readonly [number, number],
    face: readonly [number, number]
  ) => {
    const base = positions.length / 3;
    for (let s = 0; s <= steps; s++) {
      const [x, z] = at(s / steps);
      positions.push(x, 0, z, x, 1, z);
      normals.push(face[0], 0, face[1], face[0], 0, face[1]);
    }
    for (let s = 0; s < steps; s++) {
      const a = base + s * 2;
      indices.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
    }
  };
  const right = width / 2;
  const front = length / 2;
  wall(columns, (t) => [(t - 0.5) * width, front], [0, 1]);
  wall(columns, (t) => [(0.5 - t) * width, -front], [0, -1]);
  wall(rows, (t) => [right, (0.5 - t) * length], [1, 0]);
  wall(rows, (t) => [-right, (t - 0.5) * length], [-1, 0]);
  const geometry = new BufferGeometry();
  geometry.setAttribute(
    "position",
    new BufferAttribute(new Float32Array(positions), 3)
  );
  geometry.setAttribute(
    "normal",
    new BufferAttribute(new Float32Array(normals), 3)
  );
  geometry.setIndex(indices);
  return geometry;
}

const outputFragment = /* glsl */ `
  varying vec2 vUv;
  uniform sampler2D uSceneColor;
  void main() {
    gl_FragColor = vec4(texture2D(uSceneColor, vUv).rgb, 1.0);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`;

/**
 * 四角く切り取った水。水面は shape に合わせて動き、切り口から水の中が見える。
 * 場面を先に描いて色と深さを取り、その上に水を重ねるので、沈んだ物も水を通して見える。
 * overlay に入れた物は、水に隠れず手前に描く（矢印や目印用。照明は当たらない）。
 */
export function waterBlock(
  context: DemoContext,
  options: {
    shape: WaterShape;
    width: number;
    length: number;
    /** 水面から底までの深さ。 */
    depth: number;
    /** 波がないときの水面の高さ。 */
    level: number;
    /** 横方向の分割数。 */
    segments: number;
    look?: WaterLook;
  }
) {
  const { renderer, scene, camera } = context;
  const { shape, width, length, depth, level } = options;
  const look = {
    absorption: [0.75, 0.26, 0.2] as const,
    scatter: "#1c7f96",
    turbidity: 0.55,
    ripple: 1,
    crest: 0.6,
    grain: 1,
    ...options.look,
  };
  const target = screenTarget(context, { depth: true });
  const resolution = new Vector2(1, 1);
  context.onResize(() => {
    renderer.getDrawingBufferSize(resolution);
  });
  /** 波の山が切れないよう、水の範囲の上端は少し高く取る。 */
  const headroom = 3;
  const uniforms = {
    ...shape.uniforms,
    uSceneColor: { value: target.texture },
    uSceneDepth: { value: target.depthTexture },
    uResolution: { value: resolution },
    uClip: { value: new Vector2(camera.near, camera.far) },
    uBoxMin: { value: new Vector3(-width / 2, level - depth, -length / 2) },
    uBoxMax: { value: new Vector3(width / 2, level + headroom, length / 2) },
    uAbsorption: { value: new Vector3(...look.absorption) },
    uScatter: { value: new Color(look.scatter) },
    uTurbidity: { value: look.turbidity },
    uRipple: { value: look.ripple },
    uCrest: { value: look.crest },
    uGrain: { value: look.grain },
    uClock: { value: 0 },
    uSun: { value: SUN.clone() },
    uBottom: { value: -depth },
    uLevel: { value: level },
  };
  const rows = Math.max(1, Math.round((options.segments * length) / width));
  const mesh = new Mesh(
    context.track(blockGeometry(width, length, options.segments, rows)),
    context.track(
      new ShaderMaterial({
        vertexShader: waterVertex(shape),
        fragmentShader: waterFragment(shape),
        uniforms,
        side: DoubleSide,
      })
    )
  );
  mesh.frustumCulled = false;
  const waterScene = new Scene();
  waterScene.add(mesh);
  const overlay = new Scene();
  const output = fullscreenPass(
    context,
    new ShaderMaterial({
      vertexShader: fullscreenVertex,
      fragmentShader: outputFragment,
      uniforms: { uSceneColor: { value: target.texture } },
      depthTest: false,
      depthWrite: false,
    })
  );
  context.setRender(() => {
    renderer.setRenderTarget(target);
    renderer.render(scene, camera);
    output.render(renderer, null);
    renderer.autoClear = false;
    renderer.clearDepth();
    if (mesh.visible) {
      renderer.render(waterScene, camera);
    }
    renderer.clearDepth();
    renderer.render(overlay, camera);
    renderer.autoClear = true;
  });
  return {
    mesh,
    overlay,
    uniforms,
    /** さざ波を進める。 */
    advance(dt: number) {
      uniforms.uClock.value += dt;
    },
    /** 底の高さはそのままで、水の深さを変える。 */
    setDepth(next: number) {
      const bottom = uniforms.uBoxMin.value.y;
      uniforms.uBottom.value = -next;
      uniforms.uLevel.value = bottom + next;
      uniforms.uBoxMax.value.y = bottom + next + headroom;
    },
  };
}
