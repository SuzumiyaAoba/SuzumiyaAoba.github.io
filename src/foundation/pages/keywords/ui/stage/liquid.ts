import {
  BoxGeometry,
  BufferAttribute,
  BufferGeometry,
  Color,
  CustomBlending,
  CylinderGeometry,
  DynamicDrawUsage,
  EdgesGeometry,
  Group,
  HalfFloatType,
  InstancedMesh,
  LinearMipmapLinearFilter,
  LineBasicMaterial,
  LineSegments,
  Matrix4,
  Mesh,
  OneFactor,
  OrthographicCamera,
  Points,
  Scene,
  ShaderMaterial,
  SphereGeometry,
  Vector3,
  WebGLRenderTarget,
} from "three";
import { clamp, palette, rng, standard } from "./kit";
import type { DemoContext } from "./types";

/** 水槽の中の粒子。位置は水槽の左下を原点とする。 */
export type LiquidParticles = {
  readonly count: number;
  readonly x: ArrayLike<number>;
  readonly y: ArrayLike<number>;
  readonly vx: ArrayLike<number>;
  readonly vy: ArrayLike<number>;
  /** 材料の番号（0〜2）。省くとすべて 0。 */
  readonly material?: ArrayLike<number>;
};

/** 材料の見た目。 */
export type LiquidMaterial = {
  /** 奥の色と、光の当たる上のほうの色。 */
  deep: string;
  shallow: string;
  /** 濁り。大きいほど向こうが透けない。 */
  clouding: number;
  /** 表面のつや（0〜1）。 */
  gloss: number;
};

const WATER_LOOK: LiquidMaterial = {
  deep: "#123f86",
  shallow: "#3f9be0",
  clouding: 3,
  gloss: 1,
};
/** 描き分けられる材料の数。テクスチャの赤・緑・青に 1 つずつ割り当てる。 */
const MATERIAL_SLOTS = 3;

/** 描き方の選択肢。操作パネルの「表示」にそのまま使う。 */
export const LIQUID_LOOKS = [
  { value: "both", label: "水面と粒子" },
  { value: "surface", label: "水面だけ" },
  { value: "particles", label: "粒子だけ" },
] as const;

/** 遅い粒子と速い粒子の色。 */
export const SPEED_COLORS = ["#1d5fd6", "#bfeaff"] as const;
/** いちばん明るい色にする速さ（m/s）。 */
const FULL_SPEED = 3;

/** 粒子の影響を広げる範囲（粒子の間隔に対する倍率）。静かな水の中では合計が 3.8 ほどになる。 */
const REACH = 2.2;
/** 水面とみなす合計の値。粒が 1 つだけでも、しぶきとして残る値にする。 */
const LEVEL = 0.8;
const FIELD_WIDTH = 640;
/** しぶきかどうかを見分けるために、周りの水量を平均する幅（粒子の間隔に対する倍率）。 */
const SURROUNDINGS = 6;
/** 上にある水の量を調べるときの、1 歩の長さ（m）。 */
const LOOK_UP = 0.08;

const splatVertex = /* glsl */ `
  uniform vec2 uSize;
  uniform float uDiameter;
  attribute vec4 aShare;
  varying vec4 vShare;
  void main() {
    vShare = aShare;
    gl_Position = vec4(position.xy / uSize * 2.0 - 1.0, 0.0, 1.0);
    gl_PointSize = uDiameter;
  }
`;

// 粒子の中心で 1、範囲の端で 0 になる重みを足し込む。
// 赤・緑・青は材料ごとの量、アルファは水の量に速さを掛けたもの（泡の量に使う）
const splatFragment = /* glsl */ `
  varying vec4 vShare;
  void main() {
    vec2 offset = gl_PointCoord * 2.0 - 1.0;
    float falloff = max(0.0, 1.0 - dot(offset, offset));
    gl_FragColor = vShare * falloff * falloff * falloff;
  }
`;

const waterVertex = /* glsl */ `
  varying vec3 vPosition;
  varying vec3 vNormalLocal;
  void main() {
    vPosition = position;
    vNormalLocal = normal;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

const waterFragment = /* glsl */ `
  #define STEPS 24
  varying vec3 vPosition;
  varying vec3 vNormalLocal;
  uniform sampler2D uField;
  uniform vec3 uEye;
  uniform vec3 uHalf;
  uniform float uLevel;
  uniform float uWideLod;
  uniform float uStepLod;
  uniform vec3 uDeep[${MATERIAL_SLOTS}];
  uniform vec3 uShallow[${MATERIAL_SLOTS}];
  uniform vec3 uClouding;
  uniform vec3 uGloss;
  uniform vec3 uSky;

  vec4 field(vec2 p) { return textureLod(uField, p / (2.0 * uHalf.xy) + 0.5, 0.0); }
  float total(vec4 f) { return f.r + f.g + f.b; }

  // 計算は 2 次元なので、奥行きの広がりはここで決める。
  // 周りに水が多い所は水槽の幅いっぱいに、しぶきは小さな塊にする
  float reachAt(vec2 p) {
    vec2 uv = p / (2.0 * uHalf.xy) + 0.5;
    vec2 shift = 0.5 * exp2(uWideLod) / vec2(textureSize(uField, 0));
    float around = 0.25 * total(
      textureLod(uField, uv + shift, uWideLod) +
      textureLod(uField, uv - shift, uWideLod) +
      textureLod(uField, uv + vec2(shift.x, -shift.y), uWideLod) +
      textureLod(uField, uv + vec2(-shift.x, shift.y), uWideLod)
    );
    return uHalf.z * mix(0.16, 2.4, smoothstep(0.25, 1.1, around));
  }

  float reach;
  float amount(vec3 p) {
    return total(field(p.xy)) * (1.0 - smoothstep(reach * 0.45, reach, abs(p.z)));
  }

  void main() {
    vec3 ray = normalize(vPosition - uEye);
    // 水槽の反対側の面までの距離
    vec3 toWall = (uHalf * sign(ray) - vPosition) / (ray + vec3(1e-6));
    float depth = max(0.0, min(toWall.x, min(toWall.y, toWall.z)));
    float stride = depth / float(STEPS);
    reach = reachAt(vPosition.xy + ray.xy * depth * 0.5);

    // 視線をたどり、水に入る所と、水の中を通る長さを調べる
    float before = amount(vPosition);
    bool touchesGlass = before > uLevel;
    float entry = touchesGlass ? 0.0 : -1.0;
    float opened = 0.0;
    float thickness = 0.0;
    for (int i = 1; i <= STEPS; i++) {
      float t = stride * float(i);
      float now = amount(vPosition + ray * t);
      if ((before > uLevel) != (now > uLevel)) {
        float crossing = t - stride * (now - uLevel) / (now - before);
        if (now > uLevel) {
          opened = crossing;
          entry = entry < 0.0 ? crossing : entry;
        } else {
          thickness += crossing - opened;
        }
      }
      before = now;
    }
    if (before > uLevel) { thickness += depth - opened; }
    if (entry < 0.0) { discard; }

    vec3 hit = vPosition + ray * entry;
    vec2 p = hit.xy;
    vec4 here = field(p);
    float sum = max(total(here), 1e-3);
    // 材料の割合。境目がにじまないよう、多いほうへ寄せる
    vec3 share = here.rgb * here.rgb;
    share *= share;
    share /= max(share.r + share.g + share.b, 1e-5);
    vec2 e = vec2(0.014, 0.0);
    vec3 slope = vec3(
      amount(hit + e.xyy) - amount(hit - e.xyy),
      amount(hit + e.yxy) - amount(hit - e.yxy),
      amount(hit + e.yyx) - amount(hit - e.yyx)
    );
    vec3 normal = touchesGlass ? vNormalLocal : normalize(vec3(0.0, 0.0, 1e-4) - slope);

    // 水面から深いほど、上からの光が届かず暗くなる。
    // 離れた所ほど広い範囲の平均を読み、上の凹凸の影をぼかす
    float above = 0.0;
    for (int i = 1; i <= 6; i++) {
      vec2 up = vec2(0.0, ${LOOK_UP} * float(i));
      vec4 there = textureLod(uField, (p + up) / (2.0 * uHalf.xy) + 0.5, uStepLod + log2(float(i)));
      above += ${LOOK_UP} * smoothstep(0.0, 3.4, total(there));
    }
    vec3 deep = uDeep[0] * share.r + uDeep[1] * share.g + uDeep[2] * share.b;
    vec3 shallow = uShallow[0] * share.r + uShallow[1] * share.g + uShallow[2] * share.b;
    vec3 color = mix(deep, shallow, exp(-above * 3.2));
    float gloss = dot(uGloss, share);
    // 視線が底や側面へすぐ抜ける所も、水があると分かる濃さにする
    thickness = touchesGlass ? max(thickness, 0.26) : thickness;
    float opacity = 1.0 - exp(-thickness * dot(uClouding, share));

    // ガラスに触れている所のふち
    float rim = touchesGlass ? 1.0 - smoothstep(uLevel, uLevel + 0.7, sum) : 0.0;
    color = mix(color, uSky, rim * 0.55 * gloss);

    // 水面での反射
    if (!touchesGlass) {
      float fresnel = 0.04 + 0.96 * pow(1.0 - clamp(dot(-ray, normal), 0.0, 1.0), 4.0);
      vec3 halfway = normalize(normalize(vec3(0.35, 0.85, 0.4)) - ray);
      float highlight = pow(max(0.0, dot(normal, halfway)), 48.0);
      float sky = 0.35 + 0.65 * max(0.0, normal.y);
      color = mix(color, uSky, clamp(fresnel, 0.0, 1.0) * sky * 0.7 * gloss);
      color += uSky * highlight * 0.7 * gloss;
      opacity = max(opacity, 0.4 + 0.5 * fresnel);
    }

    // 速く、まばらな所は泡立って白くなる
    float speed = here.a / max(here.r, 1e-3);
    float foam = share.r * smoothstep(1.4, 3.6, speed) * (1.0 - smoothstep(1.2, 3.4, sum));
    color = mix(color, vec3(0.86, 0.93, 0.97), foam * 0.75);
    opacity = max(opacity, foam * 0.85);

    gl_FragColor = vec4(color, max(opacity, rim * 0.7));
    #include <colorspace_fragment>
  }
`;

/**
 * 粒子の集まりを、水面のある水として水槽に描く。
 * 粒子の重みをテクスチャに足し込み、合計が一定の値を超える範囲を水とみなす。
 */
export function liquidView(
  context: DemoContext,
  options: {
    /** 水槽の左下（奥行きの中央）の位置。 */
    origin: Vector3;
    width: number;
    height: number;
    depth?: number;
    /** 静かな水での粒子の間隔。 */
    spacing: number;
    capacity: number;
    /** 粒子の座標で、水槽の左下にあたる x・y の値（既定は 0）。 */
    offset?: number;
    /** 粒子の影響を広げる倍率（既定は 1）。粒子の並びがまばらになる計算では大きくする。 */
    smoothing?: number;
    /** 材料の見た目（3 つまで）。省くと水だけ。 */
    materials?: readonly LiquidMaterial[];
  }
) {
  const { scene, renderer, camera } = context;
  const { width, height, spacing, capacity, origin } = options;
  const depth = options.depth ?? 0.45;
  const offset = options.offset ?? 0;
  const smoothing = options.smoothing ?? 1;
  const center = new Vector3(
    origin.x + width / 2,
    origin.y + height / 2,
    origin.z
  );

  // 粒子の重みを足し込むテクスチャ
  const pixelsPerUnit = FIELD_WIDTH / width;
  const target = context.track(
    new WebGLRenderTarget(FIELD_WIDTH, Math.round(height * pixelsPerUnit), {
      type: HalfFloatType,
      depthBuffer: false,
      generateMipmaps: true,
      minFilter: LinearMipmapLinearFilter,
    })
  );
  const splatGeometry = context.track(new BufferGeometry());
  const splatPosition = new BufferAttribute(new Float32Array(capacity * 3), 3);
  const splatShare = new BufferAttribute(new Float32Array(capacity * 4), 4);
  splatPosition.setUsage(DynamicDrawUsage);
  splatShare.setUsage(DynamicDrawUsage);
  splatGeometry.setAttribute("position", splatPosition);
  splatGeometry.setAttribute("aShare", splatShare);
  const splats = new Points(
    splatGeometry,
    context.track(
      new ShaderMaterial({
        vertexShader: splatVertex,
        fragmentShader: splatFragment,
        uniforms: {
          uSize: { value: [width, height] },
          uDiameter: {
            value: 2 * REACH * smoothing * spacing * pixelsPerUnit,
          },
        },
        // 値をそのまま足し合わせる（色ではないので、アルファを掛けない）
        blending: CustomBlending,
        blendSrc: OneFactor,
        blendDst: OneFactor,
        depthTest: false,
        depthWrite: false,
        transparent: true,
      })
    )
  );
  splats.frustumCulled = false;
  const splatScene = new Scene();
  splatScene.add(splats);
  const splatCamera = new OrthographicCamera();

  const materials = options.materials ?? [WATER_LOOK];
  const slots = Array.from(
    { length: MATERIAL_SLOTS },
    (_, k) => materials[k] ?? WATER_LOOK
  );
  const box = new BoxGeometry(width, height, depth);
  const eye = new Vector3();
  const water = new Mesh(
    box,
    new ShaderMaterial({
      vertexShader: waterVertex,
      fragmentShader: waterFragment,
      uniforms: {
        uField: { value: target.texture },
        uEye: { value: eye },
        uHalf: { value: new Vector3(width / 2, height / 2, depth / 2) },
        uLevel: { value: LEVEL },
        uWideLod: { value: Math.log2(SURROUNDINGS * spacing * pixelsPerUnit) },
        uStepLod: { value: Math.log2(LOOK_UP * pixelsPerUnit) - 0.5 },
        uDeep: { value: slots.map(({ deep }) => new Color(deep)) },
        uShallow: { value: slots.map(({ shallow }) => new Color(shallow)) },
        uClouding: { value: slots.map(({ clouding }) => clouding) },
        uGloss: { value: slots.map(({ gloss }) => gloss) },
        uSky: { value: new Color("#d3ecfb") },
      },
      transparent: true,
      depthWrite: false,
    })
  );
  water.position.copy(center);
  water.renderOrder = 2;
  const edges = new LineSegments(
    new EdgesGeometry(box),
    new LineBasicMaterial({ color: "#8d867c" })
  );
  edges.position.copy(center);

  // 粒子そのもの
  const spheres = new InstancedMesh(
    new SphereGeometry(1, 10, 8),
    standard("#ffffff", { roughness: 0.35, metalness: 0 }),
    capacity
  );
  spheres.frustumCulled = false;
  const matrix = new Matrix4();
  const white = new Color("#ffffff");
  for (let i = 0; i < capacity; i++) {
    spheres.setMatrixAt(i, matrix);
    spheres.setColorAt(i, white);
  }
  const random = rng(3);
  const offsets = Float32Array.from(
    { length: capacity },
    () => (random() - 0.5) * depth * 0.6
  );
  /** 粒子だけを描くときは、隠れる粒がないように、手前の 1 枚の面に並べる。 */
  let flat = false;
  const depthOf = (i: number) =>
    origin.z + (flat ? depth / 2 : (offsets[i] ?? 0));
  const group = new Group();
  group.add(spheres, water, edges);
  scene.add(group);

  const slow = new Color(SPEED_COLORS[0]);
  const fast = new Color(SPEED_COLORS[1]);
  const color = new Color();
  const clear = new Color();

  const placeSpheres = (
    particles: LiquidParticles,
    radius: number,
    paint: ((i: number, out: Color) => void) | undefined
  ) => {
    const matrices = spheres.instanceMatrix.array;
    const colors = spheres.instanceColor?.array ?? new Float32Array(0);
    for (let i = 0; i < particles.count; i++) {
      const at = i * 16;
      matrices[at] = radius;
      matrices[at + 5] = radius;
      matrices[at + 10] = radius;
      matrices[at + 12] = origin.x + (particles.x[i] ?? 0) - offset;
      matrices[at + 13] = origin.y + (particles.y[i] ?? 0) - offset;
      matrices[at + 14] = depthOf(i);
      if (paint) {
        paint(i, color);
      } else {
        const speed = Math.hypot(particles.vx[i] ?? 0, particles.vy[i] ?? 0);
        color.copy(slow).lerp(fast, clamp(speed / FULL_SPEED));
      }
      color.toArray(colors, i * 3);
    }
    spheres.count = particles.count;
    spheres.instanceMatrix.needsUpdate = true;
    if (spheres.instanceColor) {
      spheres.instanceColor.needsUpdate = true;
    }
  };

  const accumulate = (particles: LiquidParticles) => {
    for (let i = 0; i < particles.count; i++) {
      splatPosition.array[i * 3] = (particles.x[i] ?? 0) - offset;
      splatPosition.array[i * 3 + 1] = (particles.y[i] ?? 0) - offset;
      const material = particles.material?.[i] ?? 0;
      splatShare.array.fill(0, i * 4, i * 4 + 4);
      // 影響を広げた分だけ薄めて、水の中での合計を変えない
      const share = 1 / smoothing ** 2;
      splatShare.array[i * 4 + material] = share;
      if (material === 0) {
        splatShare.array[i * 4 + 3] =
          share * Math.hypot(particles.vx[i] ?? 0, particles.vy[i] ?? 0);
      }
    }
    splatPosition.needsUpdate = true;
    splatShare.needsUpdate = true;
    splatGeometry.setDrawRange(0, particles.count);
    const previous = renderer.getRenderTarget();
    renderer.getClearColor(clear);
    const alpha = renderer.getClearAlpha();
    renderer.setClearColor("#000000", 0);
    renderer.setRenderTarget(target);
    renderer.render(splatScene, splatCamera);
    renderer.setRenderTarget(previous);
    renderer.setClearColor(clear, alpha);
  };

  return {
    /** 水と水槽をまとめたもの。表示の切り替えに使う。 */
    group,
    /** 粒子 i を描く奥行き（計算は 2 次元なので、水面と重ねるときは散らしてある）。 */
    depthOf,
    /** look は LIQUID_LOOKS の value。paint を渡すと、粒子の色を速さ以外で塗れる。 */
    show(
      particles: LiquidParticles,
      look: string,
      paint?: (i: number, out: Color) => void
    ) {
      flat = look === "particles";
      water.visible = !flat;
      spheres.visible = look !== "surface";
      if (water.visible) {
        eye.copy(camera.position).sub(center);
        accumulate(particles);
      }
      if (spheres.visible) {
        // 水面と重ねるときは、水が粒で埋まって見えない大きさにする
        placeSpheres(particles, spacing * (water.visible ? 0.3 : 0.56), paint);
      }
    },
  };
}

/** 棒を動かせる速さの上限（m/s）。これより速いドラッグには遅れて付いていく。 */
const ROD_SPEED = 4;

/** 水槽に差し込んだ、ドラッグで動かせる棒。 */
export function stirringRod(
  context: DemoContext,
  options: {
    origin: Vector3;
    width: number;
    height: number;
    depth?: number;
    radius: number;
    x: number;
    y: number;
    onDrag?: () => void;
  }
) {
  const { origin, width, height, radius } = options;
  const mesh = new Mesh(
    new CylinderGeometry(radius, radius, (options.depth ?? 0.45) + 0.06, 48),
    standard(palette.coral, { roughness: 0.45 })
  );
  mesh.rotation.x = Math.PI / 2;
  mesh.castShadow = true;
  const group = new Group();
  group.position.copy(origin);
  group.add(mesh);
  context.scene.add(group);
  const goal = { x: options.x, y: options.y };
  /** 水槽の左下を原点とする棒の位置と速度。 */
  const rod = { x: options.x, y: options.y, r: radius, vx: 0, vy: 0 };
  const place = () => mesh.position.set(rod.x, rod.y, 0);
  place();
  context.draggable(mesh, {
    normal: [0, 0, 1],
    clamp(position) {
      position.set(
        clamp(position.x, radius, width - radius),
        clamp(position.y, radius, height),
        0
      );
    },
    onDrag(position) {
      goal.x = position.x;
      goal.y = position.y;
      options.onDrag?.();
    },
  });
  return {
    rod,
    /** ドラッグ先へ向けて、h 秒ぶん動かす。 */
    move(h: number) {
      const dx = goal.x - rod.x;
      const dy = goal.y - rod.y;
      const scale = Math.min(
        1,
        (ROD_SPEED * h) / Math.max(1e-9, Math.hypot(dx, dy))
      );
      rod.vx = (dx * scale) / h;
      rod.vy = (dy * scale) / h;
      rod.x += dx * scale;
      rod.y += dy * scale;
    },
    /** 見た目を実際の位置に合わせる。一時停止中（dt = 0）はドラッグ先へすぐに移す。 */
    sync(dt: number) {
      if (dt <= 0) {
        rod.x = goal.x;
        rod.y = goal.y;
      }
      place();
    },
  };
}
