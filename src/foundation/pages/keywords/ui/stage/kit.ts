import {
  AdditiveBlending,
  BufferAttribute,
  BufferGeometry,
  CanvasTexture,
  Color,
  ConeGeometry,
  CylinderGeometry,
  DynamicDrawUsage,
  Group,
  InstancedInterleavedBuffer,
  InterleavedBufferAttribute,
  Mesh,
  MeshStandardMaterial,
  NormalBlending,
  Points,
  Quaternion,
  ShaderMaterial,
  SphereGeometry,
  SRGBColorSpace,
  Vector2,
  Vector3,
} from "three";
import type { ColorRepresentation, Object3D } from "three";
import { LineMaterial } from "three/addons/lines/LineMaterial.js";
import { LineSegments2 } from "three/addons/lines/LineSegments2.js";
import { LineSegmentsGeometry } from "three/addons/lines/LineSegmentsGeometry.js";

/**
 * 全デモ共通の配色。ステージの地と文字はサイトの夜の配色（墨と生成り）に合わせ、
 * 描き分けに使う色だけを暗いステージ上での判別しやすさで選ぶ。
 */
export const palette = {
  background: "#131211",
  backgroundTop: "#1c1a18",
  ink: "#e9e5df",
  muted: "#9a948b",
  faint: "#3a3733",
  base: "#d6d1c8",
  cyan: "#3fd6c6",
  sky: "#5aa9ff",
  amber: "#f7b64c",
  coral: "#f5736f",
  violet: "#a88bfa",
  lime: "#a6e052",
  pink: "#f58fc7",
} as const;

export const TAU = Math.PI * 2;

export const clamp = (value: number, min = 0, max = 1) =>
  Math.min(max, Math.max(min, value));
export const mix = (a: number, b: number, t: number) => a + (b - a) * t;
export const smoothstep = (edge0: number, edge1: number, value: number) => {
  const t = clamp((value - edge0) / (edge1 - edge0));
  return t * t * (3 - 2 * t);
};
export const fract = (value: number) => value - Math.floor(value);

/**
 * 画面の更新頻度によらず、決まった刻み（秒）で計算を進める。
 * 返す関数に経過時間を渡すと、たまった分だけ advance を呼び、次の刻みまでの端数（0〜1）を返す。
 */
export function fixedStep(step: number, maxSteps = 16) {
  let rest = 0;
  return (dt: number, advance: () => void) => {
    rest = Math.min(rest + dt, step * maxSteps);
    while (rest >= step - 1e-9) {
      advance();
      rest -= step;
    }
    return clamp(rest / step);
  };
}

/** 再現性のある乱数（mulberry32）。 */
export function rng(seed = 1) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d_2b_79_f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296;
  };
}

/** 整数格子のハッシュから 0〜1 を返す。 */
export const hash2 = (x: number, y: number) =>
  fract(Math.sin(x * 127.1 + y * 311.7) * 43_758.545);
export const hash3 = (x: number, y: number, z: number) =>
  fract(Math.sin(x * 127.1 + y * 311.7 + z * 74.7) * 43_758.545);

const gradients2 = Array.from({ length: 16 }, (_, index) => {
  const angle = (index / 16) * TAU;
  return [Math.cos(angle), Math.sin(angle)] as const;
});

const fade = (t: number) => t * t * t * (t * (t * 6 - 15) + 10);

const gradientDot = (ix: number, iy: number, x: number, y: number) => {
  const g = gradients2[Math.floor(hash2(ix, iy) * 16) % 16] ?? [1, 0];
  return g[0] * (x - ix) + g[1] * (y - iy);
};

/** 2 次元パーリン（勾配）ノイズ。おおよそ -0.7〜0.7。 */
export function perlin2(x: number, y: number) {
  const x0 = Math.floor(x);
  const y0 = Math.floor(y);
  const u = fade(x - x0);
  const v = fade(y - y0);
  const a = mix(gradientDot(x0, y0, x, y), gradientDot(x0 + 1, y0, x, y), u);
  const b = mix(
    gradientDot(x0, y0 + 1, x, y),
    gradientDot(x0 + 1, y0 + 1, x, y),
    u
  );
  return mix(a, b, v);
}

/** 3 次元値ノイズ（0〜1）。 */
export function valueNoise3(x: number, y: number, z: number) {
  const x0 = Math.floor(x);
  const y0 = Math.floor(y);
  const z0 = Math.floor(z);
  const u = fade(x - x0);
  const v = fade(y - y0);
  const w = fade(z - z0);
  const corner = (dx: number, dy: number, dz: number) =>
    hash3(x0 + dx, y0 + dy, z0 + dz);
  return mix(
    mix(
      mix(corner(0, 0, 0), corner(1, 0, 0), u),
      mix(corner(0, 1, 0), corner(1, 1, 0), u),
      v
    ),
    mix(
      mix(corner(0, 0, 1), corner(1, 0, 1), u),
      mix(corner(0, 1, 1), corner(1, 1, 1), u),
      v
    ),
    w
  );
}

export function fbm2(x: number, y: number, octaves = 5) {
  let sum = 0;
  let amplitude = 0.5;
  let frequency = 1;
  for (let octave = 0; octave < octaves; octave++) {
    sum += perlin2(x * frequency, y * frequency) * amplitude;
    frequency *= 2;
    amplitude *= 0.5;
  }
  return sum;
}

/** 標準的な PBR マテリアル。 */
export function standard(
  color: ColorRepresentation,
  options: { roughness?: number; metalness?: number; emissive?: number } = {}
) {
  const material = new MeshStandardMaterial({
    color,
    roughness: options.roughness ?? 0.55,
    metalness: options.metalness ?? 0.05,
  });
  if (options.emissive !== undefined) {
    material.emissive = new Color(color);
    material.emissiveIntensity = options.emissive;
  }
  return material;
}

/** 発光する小球（目標点や制御点の表示に使う）。 */
export function marker(color: ColorRepresentation, radius = 0.08) {
  const mesh = new Mesh(
    new SphereGeometry(radius, 24, 16),
    standard(color, { emissive: 0.6, roughness: 0.3 })
  );
  mesh.castShadow = true;
  return mesh;
}

type LineOptions = {
  width?: number;
  opacity?: number;
  dashed?: boolean;
  dashSize?: number;
  gapSize?: number;
};

const lineMaterial = (color: ColorRepresentation, options: LineOptions) => {
  const material = new LineMaterial({
    color: new Color(color).getHex(),
    linewidth: options.width ?? 2,
    transparent: (options.opacity ?? 1) < 1,
    opacity: options.opacity ?? 1,
    dashed: options.dashed ?? false,
    dashSize: options.dashSize ?? 0.12,
    gapSize: options.gapSize ?? 0.08,
    worldUnits: false,
  });
  return material;
};

/** 値の並びを、線分ごとに 2 組の属性（始点側と終点側）へ割り当てる。 */
const pairedAttributes = (
  geometry: LineSegmentsGeometry,
  values: Float32Array,
  itemSize: number,
  names: readonly [string, string]
) => {
  const buffer = new InstancedInterleavedBuffer(values, itemSize * 2, 1);
  buffer.setUsage(DynamicDrawUsage);
  geometry.setAttribute(
    names[0],
    new InterleavedBufferAttribute(buffer, itemSize, 0)
  );
  geometry.setAttribute(
    names[1],
    new InterleavedBufferAttribute(buffer, itemSize, itemSize)
  );
  return buffer;
};

/** 線分のバッファー。values は 1 本につき始点と終点の 6 個、lengths は破線の位置を決める道のり。 */
function lineBuffers(capacity: number, dashed: boolean) {
  const geometry = new LineSegmentsGeometry();
  const values = new Float32Array(capacity * 6);
  const lengths = new Float32Array(dashed ? capacity * 2 : 0);
  const position = pairedAttributes(geometry, values, 3, [
    "instanceStart",
    "instanceEnd",
  ]);
  const distance = dashed
    ? pairedAttributes(geometry, lengths, 1, [
        "instanceDistanceStart",
        "instanceDistanceEnd",
      ])
    : undefined;

  /** 書き込んだ先頭 count 本を描画に反映する。 */
  const commit = (count: number) => {
    geometry.instanceCount = count;
    position.needsUpdate = true;
    if (!distance) {
      return;
    }
    let travelled = 0;
    for (let index = 0; index < count; index++) {
      const at = index * 6;
      lengths[index * 2] = travelled;
      travelled += Math.hypot(
        (values[at + 3] ?? 0) - (values[at] ?? 0),
        (values[at + 4] ?? 0) - (values[at + 1] ?? 0),
        (values[at + 5] ?? 0) - (values[at + 2] ?? 0)
      );
      lengths[index * 2 + 1] = travelled;
    }
    distance.needsUpdate = true;
  };
  return { geometry, values, capacity, commit };
}

/**
 * 書き換えられる線の本体。reserve で必要な本数の置き場所を用意する。
 * 毎フレーム形が変わる線も多いので、足りるあいだは同じバッファーを上書きする。
 */
function lineObject(color: ColorRepresentation, options: LineOptions) {
  const dashed = options.dashed ?? false;
  let buffers = lineBuffers(1, dashed);
  const line = new LineSegments2(
    buffers.geometry,
    lineMaterial(color, options)
  );
  // 形が変わるたびに範囲を計算し直す代わりに、画面外でも描く
  line.frustumCulled = false;
  const reserve = (count: number) => {
    if (count > buffers.capacity) {
      buffers.geometry.dispose();
      buffers = lineBuffers(
        Math.max(count, Math.ceil(buffers.capacity * 1.5)),
        dashed
      );
      line.geometry = buffers.geometry;
    }
    return buffers;
  };
  return { line, reserve };
}

/** 太さを持つ折れ線。setPoints で頂点を差し替えられる。 */
export function polyline(
  points: readonly Vector3[],
  color: ColorRepresentation,
  options: LineOptions = {}
) {
  const { line, reserve } = lineObject(color, options);
  const setPoints = (next: readonly Vector3[]) => {
    const count = Math.max(0, next.length - 1);
    const { values, commit } = reserve(count);
    let previous: Vector3 | undefined;
    let at = 0;
    for (const point of next) {
      if (previous) {
        previous.toArray(values, at);
        point.toArray(values, at + 3);
        at += 6;
      }
      previous = point;
    }
    commit(count);
  };
  setPoints(points);
  return Object.assign(line, { setPoints });
}

/** 独立した線分の集合（2 点ずつ）。 */
export function segments(
  points: readonly Vector3[],
  color: ColorRepresentation,
  options: LineOptions = {}
) {
  const { line, reserve } = lineObject(color, options);
  const setPoints = (next: readonly Vector3[]) => {
    const count = Math.floor(next.length / 2);
    const { values, commit } = reserve(count);
    let at = 0;
    for (const point of next) {
      point.toArray(values, at);
      at += 3;
    }
    commit(count);
  };
  setPoints(points);
  return Object.assign(line, { setPoints });
}

/**
 * 流れ場などに並べる小さな矢印を、segments に渡す線分（軸と矢羽 2 本）にする。
 * normal は矢印を載せる面の法線。
 */
export function arrowSegments(
  center: Vector3,
  vector: Vector3,
  normal: Vector3
): Vector3[] {
  const tip = center.clone().addScaledVector(vector, 0.5);
  const side = normal.clone().cross(vector).multiplyScalar(0.18);
  const neck = tip.clone().addScaledVector(vector, -0.32);
  return [
    center.clone().addScaledVector(vector, -0.5),
    tip,
    neck.clone().add(side),
    tip,
    neck.sub(side),
    tip,
  ];
}

/** 軸に平行な箱の 12 本の辺を、segments に渡す線分にする。 */
export function boxEdges(min: Vector3, max: Vector3): Vector3[] {
  const corner = (x: boolean, y: boolean, z: boolean) =>
    new Vector3(x ? max.x : min.x, y ? max.y : min.y, z ? max.z : min.z);
  const points: Vector3[] = [];
  for (const a of [false, true]) {
    for (const b of [false, true]) {
      points.push(corner(false, a, b), corner(true, a, b));
      points.push(corner(a, false, b), corner(a, true, b));
      points.push(corner(a, b, false), corner(a, b, true));
    }
  }
  return points;
}

/** 床に平行な長方形の 4 本の辺を、segments に渡す線分にする。 */
export function floorRect(
  rect: { left: number; right: number; back: number; front: number },
  y: number
): Vector3[] {
  const a = new Vector3(rect.left, y, rect.back);
  const b = new Vector3(rect.right, y, rect.back);
  const c = new Vector3(rect.right, y, rect.front);
  const d = new Vector3(rect.left, y, rect.front);
  return [a, b, b, c, c, d, d, a];
}

const up = new Vector3(0, 1, 0);
const tmpQuaternion = new Quaternion();

/** 太い矢印。set(origin, vector) で向きと長さを変えられる。 */
export function arrow(
  color: ColorRepresentation,
  options: {
    radius?: number;
    headLength?: number;
    emissive?: number;
    /** 他の物体に隠れず常に手前に描く。 */
    overlay?: boolean;
  } = {}
) {
  const radius = options.radius ?? 0.022;
  const headLength = options.headLength ?? 0.16;
  const material = standard(color, {
    emissive: options.emissive ?? 0.35,
    roughness: 0.4,
  });
  if (options.overlay ?? false) {
    material.depthTest = false;
    material.transparent = true;
  }
  const shaft = new Mesh(new CylinderGeometry(radius, radius, 1, 12), material);
  const head = new Mesh(new ConeGeometry(radius * 3, headLength, 16), material);
  shaft.castShadow = !(options.overlay ?? false);
  head.castShadow = !(options.overlay ?? false);
  if (options.overlay ?? false) {
    shaft.renderOrder = 10;
    head.renderOrder = 10;
  }
  const group = new Group();
  group.add(shaft, head);
  const direction = new Vector3();
  const set = (origin: Vector3, vector: Vector3) => {
    const length = vector.length();
    group.visible = length > 1e-4;
    if (!group.visible) {
      return;
    }
    direction.copy(vector).divideScalar(length);
    const head_ = Math.min(headLength, length * 0.5);
    const shaftLength = Math.max(1e-3, length - head_);
    group.position.copy(origin);
    tmpQuaternion.setFromUnitVectors(up, direction);
    group.quaternion.copy(tmpQuaternion);
    shaft.scale.set(1, shaftLength, 1);
    shaft.position.set(0, shaftLength / 2, 0);
    head.scale.set(1, head_ / headLength, 1);
    head.position.set(0, shaftLength + head_ / 2, 0);
  };
  return Object.assign(group, { set, material });
}

/**
 * 上から下へ色が変わる背景。colors は [上からの割合, 色] の並びで、最後の色が下まで続く。
 */
export function gradientBackdrop(
  colors: readonly (readonly [number, string])[]
) {
  const canvas = document.createElement("canvas");
  canvas.width = 16;
  canvas.height = 256;
  const context = canvas.getContext("2d");
  if (context) {
    const gradient = context.createLinearGradient(0, 0, 0, 256);
    for (const [share, color] of colors) {
      gradient.addColorStop(share, color);
    }
    context.fillStyle = gradient;
    context.fillRect(0, 0, 16, 256);
  }
  const texture = new CanvasTexture(canvas);
  texture.colorSpace = SRGBColorSpace;
  return texture;
}

let glowTexture: CanvasTexture | undefined;

/** 柔らかい光点のテクスチャ（加算合成の粒子用）。 */
export function glowSprite() {
  if (glowTexture) {
    return glowTexture;
  }
  const size = 128;
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const context = canvas.getContext("2d");
  if (context) {
    const gradient = context.createRadialGradient(
      size / 2,
      size / 2,
      0,
      size / 2,
      size / 2,
      size / 2
    );
    gradient.addColorStop(0, "rgba(255,255,255,1)");
    gradient.addColorStop(0.25, "rgba(255,255,255,0.65)");
    gradient.addColorStop(0.6, "rgba(255,255,255,0.12)");
    gradient.addColorStop(1, "rgba(255,255,255,0)");
    context.fillStyle = gradient;
    context.fillRect(0, 0, size, size);
  }
  glowTexture = new CanvasTexture(canvas);
  glowTexture.colorSpace = SRGBColorSpace;
  return glowTexture;
}

/** 点の大きさを決めたときの、描画面の大きさ（画素） */
const REFERENCE_CANVAS = { width: 1088, height: 612 };
const canvasSize = new Vector2();

/**
 * 狭い画面では、場面と一緒に点も小さくする。
 * 画面の幅にそのまま比例させると細かい点が見えなくなるので、ゆるく縮める。
 */
function pointScale({ x, y }: Vector2) {
  const ratio = Math.min(
    x / REFERENCE_CANVAS.width,
    y / REFERENCE_CANVAS.height
  );
  return Math.min(1, ratio) ** 0.6;
}

/**
 * 点群。位置と色を毎フレーム書き換える用途向け。
 * 丸く柔らかい見た目のシェーダーを使う。
 */
export function pointCloud(
  count: number,
  options: {
    size?: number;
    color?: ColorRepresentation;
    additive?: boolean;
    opacity?: number;
  } = {}
) {
  const positions = new Float32Array(count * 3);
  const colors = new Float32Array(count * 3);
  const sizes = new Float32Array(count).fill(1);
  const base = new Color(options.color ?? palette.ink);
  for (let index = 0; index < count; index++) {
    colors[index * 3] = base.r;
    colors[index * 3 + 1] = base.g;
    colors[index * 3 + 2] = base.b;
  }
  const geometry = new BufferGeometry();
  geometry.setAttribute("position", new BufferAttribute(positions, 3));
  geometry.setAttribute("color", new BufferAttribute(colors, 3));
  geometry.setAttribute("size", new BufferAttribute(sizes, 1));
  const additive = options.additive ?? false;
  const material = new ShaderMaterial({
    uniforms: {
      uSize: { value: options.size ?? 6 },
      uOpacity: { value: options.opacity ?? 1 },
      uPixelRatio: { value: Math.min(2, window.devicePixelRatio || 1) },
    },
    vertexShader: /* glsl */ `
      attribute float size;
      varying vec3 vColor;
      uniform float uSize;
      uniform float uPixelRatio;
      void main() {
        vColor = color;
        vec4 mv = modelViewMatrix * vec4(position, 1.0);
        gl_Position = projectionMatrix * mv;
        gl_PointSize = uSize * size * uPixelRatio * (4.0 / max(0.1, -mv.z));
        // 大きさ 0 でも 1 画素の点が描かれることがあるので、画面の外へ出す
        if (size <= 0.0) gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      varying vec3 vColor;
      uniform float uOpacity;
      void main() {
        vec2 c = gl_PointCoord - 0.5;
        float d = length(c);
        ${
          additive
            ? "float a = 1.0 - smoothstep(0.0, 0.5, d); a *= a;"
            : "float a = 1.0 - smoothstep(0.4, 0.5, d);"
        }
        if (a < 0.01) discard;
        gl_FragColor = vec4(vColor, a * uOpacity);
        #include <colorspace_fragment>
      }
    `,
    vertexColors: true,
    transparent: true,
    depthWrite: !additive,
    blending: additive ? AdditiveBlending : NormalBlending,
  });
  const points = new Points(geometry, material);
  points.frustumCulled = false;
  points.onBeforeRender = (renderer) => {
    const { uPixelRatio } = material.uniforms;
    if (uPixelRatio) {
      uPixelRatio.value =
        renderer.getPixelRatio() * pointScale(renderer.getSize(canvasSize));
    }
  };
  const commit = () => {
    const position = geometry.getAttribute("position");
    const color = geometry.getAttribute("color");
    const size = geometry.getAttribute("size");
    position.needsUpdate = true;
    color.needsUpdate = true;
    size.needsUpdate = true;
  };
  return Object.assign(points, {
    positions,
    colors,
    sizes,
    commit,
    shader: material,
  });
}

/** HSL のグラデーション上の色を返す（0〜1）。 */
export function ramp(
  t: number,
  stops: readonly ColorRepresentation[] = [
    palette.background,
    palette.sky,
    palette.cyan,
    palette.ink,
  ]
) {
  const clamped = clamp(t) * (stops.length - 1);
  const index = Math.min(stops.length - 2, Math.floor(clamped));
  const from = new Color(stops[index] ?? palette.ink);
  const to = new Color(stops[index + 1] ?? palette.ink);
  return from.lerp(to, clamped - index);
}

// 頂点ごとに毎フレーム呼ばれることがあるので、色は先に Color にしておく。
const terrainStops = [
  [0, new Color("#123a5c")],
  [0.3, new Color("#2a7f9e")],
  [0.36, new Color("#d8c48f")],
  [0.42, new Color("#6aa04f")],
  [0.6, new Color("#3f7240")],
  [0.74, new Color("#7c7266")],
  [0.86, new Color("#9d958a")],
  [0.93, new Color("#eef2f6")],
] as const;
const terrainRock = new Color("#6f675d");

/** 標高（0〜1）と傾き（0 = 平ら〜1 = 垂直）から地形の色を決める。 */
export function terrainColor(height01: number, slope: number, out: Color) {
  const h = clamp(height01);
  let index = 0;
  while (
    index < terrainStops.length - 2 &&
    h > (terrainStops[index + 1]?.[0] ?? 1)
  ) {
    index++;
  }
  const [h0, c0] = terrainStops[index] ?? terrainStops[0];
  const [h1, c1] = terrainStops[index + 1] ?? terrainStops[0];
  out.copy(c0).lerp(c1, clamp((h - h0) / Math.max(1e-4, h1 - h0)));
  if (h > 0.36 && slope > 0.55) {
    out.lerp(terrainRock, clamp((slope - 0.55) * 3));
  }
  return out;
}

/** 子孫のジオメトリとマテリアルを破棄する。 */
export function disposeObject(root: Object3D) {
  root.traverse((child) => {
    const candidate = child as Object3D & {
      geometry?: { dispose: () => void };
      material?: { dispose: () => void } | { dispose: () => void }[];
    };
    candidate.geometry?.dispose();
    const { material } = candidate;
    if (Array.isArray(material)) {
      for (const item of material) {
        item.dispose();
      }
    } else {
      material?.dispose();
    }
  });
}

/**
 * 通った位置を記録して、先端ほど明るい光の尾を描く（加算合成）。
 * 明るい地面の上では色が白く飛ぶので、fade に地面の色を渡し、古い端ほどその色に溶ける線にする。
 */
export function trail(
  length: number,
  color: ColorRepresentation,
  options: { width?: number; fade?: ColorRepresentation } = {}
) {
  const base = new Color(color);
  const end = new Color(options.fade ?? "#000000");
  const history: Vector3[] = [];
  const capacity = Math.max(1, length - 1);
  const { geometry, values, commit } = lineBuffers(capacity, false);
  const colors = new Float32Array(capacity * 6);
  const colorBuffer = pairedAttributes(geometry, colors, 3, [
    "instanceColorStart",
    "instanceColorEnd",
  ]);
  const line = new LineSegments2(
    geometry,
    new LineMaterial({
      vertexColors: true,
      linewidth: options.width ?? 3,
      transparent: true,
      depthWrite: false,
      blending: options.fade === undefined ? AdditiveBlending : NormalBlending,
      worldUnits: false,
    })
  );
  line.frustumCulled = false;
  line.visible = false;

  const shade = new Color();
  /** 古い端から数えて index 番目の点の色。 */
  const shadeAt = (index: number) =>
    shade.lerpColors(end, base, ((index + 1) / history.length) ** 1.6);
  const rebuild = () => {
    let previous: Vector3 | undefined;
    let at = 0;
    for (const [index, point] of history.entries()) {
      if (previous) {
        previous.toArray(values, at);
        point.toArray(values, at + 3);
        shadeAt(index - 1).toArray(colors, at);
        shadeAt(index).toArray(colors, at + 3);
        at += 6;
      }
      previous = point;
    }
    commit(at / 6);
    colorBuffer.needsUpdate = true;
    line.visible = at > 0;
  };
  const push = (point: Vector3) => {
    const oldest = history.length >= length ? history.shift() : undefined;
    history.push((oldest ?? new Vector3()).copy(point));
    rebuild();
  };
  const reset = () => {
    history.length = 0;
    rebuild();
  };
  return Object.assign(line, { push, reset });
}
