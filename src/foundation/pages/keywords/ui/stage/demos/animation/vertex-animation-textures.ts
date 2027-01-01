import {
  BufferAttribute,
  BufferGeometry,
  Color,
  DataTexture,
  DataUtils,
  DoubleSide,
  Fog,
  HalfFloatType,
  InstancedBufferAttribute,
  InstancedMesh,
  Matrix4,
  MeshStandardMaterial,
  NearestFilter,
  Quaternion,
  RGBAFormat,
  Vector3,
} from "three";
import { clamp, fract, mix, palette, rng, TAU } from "../../kit";
import type { DemoContext, DemoModule, DemoParams } from "../../types";
import { hudCanvas } from "../../widgets";

const MAX_FISH = 1500;
const WATER = "#06202c";
/** 群れが回る輪の半径と、輪の中心の高さ。 */
const RING = { radius: 2.7, height: 1.95 } as const;
/** 位置と法線の 2 枚。どちらも 1 画素 8 バイト（16 ビット浮動小数点 × 4）。 */
const BYTES_PER_PIXEL = 8;
const TEXTURES = 2;

// ---- 魚の形 ------------------------------------------------------------

/** 胴の輪切り：前後の位置、高さの半分、幅の半分。+Z が頭。 */
const RINGS = [
  [0.5, 0.012, 0.01],
  [0.47, 0.05, 0.032],
  [0.41, 0.09, 0.052],
  [0.32, 0.125, 0.068],
  [0.21, 0.15, 0.076],
  [0.09, 0.158, 0.077],
  [-0.03, 0.148, 0.07],
  [-0.14, 0.124, 0.058],
  [-0.24, 0.093, 0.043],
  [-0.32, 0.064, 0.029],
  [-0.39, 0.042, 0.018],
  [-0.45, 0.034, 0.011],
] as const;
const AROUND = 12;

type Scheme = Record<"back" | "side" | "belly" | "fin", Color>;

const SCHOOL_COLORS: Scheme = {
  back: new Color("#a8481c"),
  side: new Color("#f39a3c"),
  belly: new Color("#fbe3b4"),
  fin: new Color("#f0b45a"),
};
const GUIDE_COLORS: Scheme = {
  back: new Color("#1f5f9e"),
  side: new Color(palette.sky),
  belly: new Color("#e3f0ff"),
  fin: new Color("#9accff"),
};
const EYE = new Color("#0d0b0a");

type Part = { points: Vector3[]; colors: Color[]; indices: number[] };

function bodyColor({ back, side, belly }: Scheme, height: number) {
  return height > 0
    ? side.clone().lerp(back, height)
    : side.clone().lerp(belly, -height);
}

function bodyPart(scheme: Scheme): Part {
  const part: Part = { points: [], colors: [], indices: [] };
  for (const [ring, [z, height, width]] of RINGS.entries()) {
    for (let k = 0; k < AROUND; k++) {
      const angle = (k / AROUND) * TAU;
      part.points.push(
        new Vector3(Math.cos(angle) * width, Math.sin(angle) * height, z)
      );
      part.colors.push(bodyColor(scheme, Math.sin(angle)));
      if (ring + 1 < RINGS.length) {
        const a = ring * AROUND + k;
        const b = ring * AROUND + ((k + 1) % AROUND);
        part.indices.push(a, a + AROUND, b, b, a + AROUND, b + AROUND);
      }
    }
  }
  return part;
}

/** ひれ：格子状の薄い板。along は付け根から先、across は幅の方向（どちらも 0〜1）。 */
function finPart(
  { side, fin }: Scheme,
  columns: number,
  rows: number,
  at: (along: number, across: number) => Vector3
): Part {
  const part: Part = { points: [], colors: [], indices: [] };
  for (let i = 0; i < columns; i++) {
    for (let j = 0; j < rows; j++) {
      const along = i / (columns - 1);
      part.points.push(at(along, j / (rows - 1)));
      part.colors.push(side.clone().lerp(fin, along));
      if (i + 1 < columns && j + 1 < rows) {
        const a = i * rows + j;
        part.indices.push(a, a + 1, a + rows, a + 1, a + rows + 1, a + rows);
      }
    }
  }
  return part;
}

function eyePart(side: 1 | -1): Part {
  const centre = new Vector3(side * 0.062, 0.035, 0.375);
  const part: Part = {
    points: [centre.clone().setX(side * 0.074)],
    colors: [EYE],
    indices: [],
  };
  const corners = 8;
  for (let k = 0; k < corners; k++) {
    const angle = (k / corners) * TAU;
    part.points.push(
      new Vector3(
        centre.x,
        centre.y + Math.sin(angle) * 0.022,
        centre.z + Math.cos(angle) * 0.022
      )
    );
    part.colors.push(EYE);
    part.indices.push(0, 1 + k, 1 + ((k + 1) % corners));
  }
  return part;
}

function fishGeometry(scheme: Scheme) {
  const parts = [
    bodyPart(scheme),
    // 尾びれ（二またに分かれる）
    finPart(scheme, 4, 7, (along, across) => {
      const y = across * 2 - 1;
      return new Vector3(
        0,
        y * mix(0.034, 0.21, along ** 0.8),
        -0.44 - along * (0.1 + 0.16 * Math.abs(y) ** 1.3)
      );
    }),
    // 背びれと尻びれ
    finPart(scheme, 3, 6, (along, across) => {
      const back = mix(0.17, -0.22, across);
      const base = mix(0.148, 0.09, across ** 1.6);
      return new Vector3(
        0,
        base + along * mix(0.085, 0.05, across),
        back - along * 0.07
      );
    }),
    finPart(scheme, 3, 4, (along, across) => {
      const back = mix(-0.06, -0.24, across);
      const base = mix(-0.135, -0.085, across);
      return new Vector3(0, base - along * 0.06, back - along * 0.06);
    }),
    // 胸びれ
    ...([1, -1] as const).map((side) =>
      finPart(
        scheme,
        3,
        4,
        (along, across) =>
          new Vector3(
            side * (0.066 + along * 0.08),
            -0.035 - across * 0.035 - along * 0.05,
            0.2 - across * 0.05 - along * 0.11
          )
      )
    ),
    eyePart(1),
    eyePart(-1),
  ];
  const points = parts.flatMap((part) => part.points);
  const colors = parts.flatMap((part) => part.colors);
  const indices: number[] = [];
  let offset = 0;
  for (const part of parts) {
    for (const index of part.indices) {
      indices.push(index + offset);
    }
    offset += part.points.length;
  }
  const geometry = new BufferGeometry().setFromPoints(points);
  geometry.setAttribute(
    "color",
    new BufferAttribute(
      new Float32Array(colors.flatMap((color) => color.toArray())),
      3
    )
  );
  geometry.setIndex(indices);
  // 法線の属性がないと、面ごとに平らな陰影になる（値は頂点シェーダーで画像から読み直す）
  geometry.computeVertexNormals();
  return geometry;
}

// ---- 焼き込み ----------------------------------------------------------

/** 泳ぎの 1 周期のうち、割合 cycle（0〜1）での形。頭から尾へ、横に振れる波が伝わる。 */
function swim(rest: Vector3, cycle: number, out: Vector3) {
  // 頭はほとんど動かず、尾ほど大きく振れる
  const tailward = clamp((0.42 - rest.z) / 1.05);
  const amplitude = 0.012 + 0.2 * tailward ** 1.7;
  const phase = cycle * TAU + rest.z * 4.4;
  const sway = Math.sin(phase) * amplitude;
  // 背骨の傾きに合わせて、輪切りも回す（体の幅がつぶれないように）
  const slope =
    Math.cos(phase) * amplitude * 4.4 -
    (Math.sin(phase) * 0.34 * tailward ** 0.7) / 1.05;
  const turn = Math.atan(slope);
  return out.set(
    sway + rest.x * Math.cos(turn),
    rest.y,
    rest.z - rest.x * Math.sin(turn)
  );
}

type Baked = {
  position: DataTexture;
  normal: DataTexture;
  /** 画面に見せるための画像（x・y・z を赤・緑・青に置き換えたもの）。 */
  preview: HTMLCanvasElement;
};

/** ベクトルの 3 成分を、半精度の小数にして書き込む。 */
const store = (target: Uint16Array, k: number, value: Vector3) => {
  for (const [axis, number] of value.toArray().entries()) {
    target[k + axis] = DataUtils.toHalfFloat(number);
  }
};

/** 全フレームの頂点の位置と法線を、画像（横 = 頂点、縦 = フレーム）に焼き込む。 */
function bake(geometry: BufferGeometry, frames: number): Baked {
  const rest = geometry.getAttribute("position");
  const { count } = rest;
  const temp = geometry.clone();
  const moved = temp.getAttribute("position");
  const positions = new Uint16Array(count * frames * 4);
  const normals = new Uint16Array(count * frames * 4);
  const preview = document.createElement("canvas");
  preview.width = count;
  preview.height = frames;
  const context2d = preview.getContext("2d");
  const pixels = context2d?.createImageData(count, frames);
  const from = new Vector3();
  const to = new Vector3();
  for (let frame = 0; frame < frames; frame++) {
    for (let i = 0; i < count; i++) {
      swim(from.fromBufferAttribute(rest, i), frame / frames, to);
      moved.setXYZ(i, to.x, to.y, to.z);
      const k = (frame * count + i) * 4;
      store(positions, k, to);
      pixels?.data.set(
        [
          (to.x / 0.5 + 0.5) * 255,
          (to.y / 0.5 + 0.5) * 255,
          (to.z / 1.4 + 0.55) * 255,
          255,
        ],
        k
      );
    }
    temp.computeVertexNormals();
    const normal = temp.getAttribute("normal");
    for (let i = 0; i < count; i++) {
      store(
        normals,
        (frame * count + i) * 4,
        to.fromBufferAttribute(normal, i)
      );
    }
  }
  temp.dispose();
  if (pixels) {
    context2d?.putImageData(pixels, 0, 0);
  }
  const texture = (data: Uint16Array) => {
    // 既定のフィルタは最近傍。隣の頂点の値が混ざらない
    const made = new DataTexture(
      data,
      count,
      frames,
      RGBAFormat,
      HalfFloatType
    );
    made.minFilter = NearestFilter;
    made.magFilter = NearestFilter;
    made.needsUpdate = true;
    return made;
  };
  return { position: texture(positions), normal: texture(normals), preview };
}

// ---- 描画 --------------------------------------------------------------

type Uniforms = {
  uPositions: { value: DataTexture | null };
  uNormals: { value: DataTexture | null };
  uFrames: { value: number };
  uVertices: { value: number };
  uCycle: { value: number };
  uBlend: { value: number };
  uSpread: { value: number };
};

/** 頂点の位置と法線を、焼き込んだ画像から読む材質。 */
function vatMaterial(uniforms: Uniforms) {
  const material = new MeshStandardMaterial({
    vertexColors: true,
    roughness: 0.42,
    metalness: 0.05,
    side: DoubleSide,
  });
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader = shader.vertexShader
      .replace(
        "#include <common>",
        `#include <common>
        uniform sampler2D uPositions;
        uniform sampler2D uNormals;
        uniform float uFrames;
        uniform float uVertices;
        uniform float uCycle;
        uniform float uBlend;
        uniform float uSpread;
        attribute float aVertex;
        attribute float aOffset;
        vec2 vatUv(float frame) {
          return vec2((aVertex + 0.5) / uVertices, (mod(frame, uFrames) + 0.5) / uFrames);
        }`
      )
      .replace(
        "#include <beginnormal_vertex>",
        `// 魚ごとにずらした再生位置から、前後 2 フレームを読んで補間する
        float vatFrame = fract(uCycle + aOffset * uSpread) * uFrames;
        float vatA = floor(vatFrame);
        float vatT = (vatFrame - vatA) * uBlend;
        vec3 objectNormal = normalize(mix(texture2D(uNormals, vatUv(vatA)).xyz, texture2D(uNormals, vatUv(vatA + 1.0)).xyz, vatT));`
      )
      .replace(
        "#include <begin_vertex>",
        "vec3 transformed = mix(texture2D(uPositions, vatUv(vatA)).xyz, texture2D(uPositions, vatUv(vatA + 1.0)).xyz, vatT);"
      );
  };
  material.customProgramCacheKey = () => "vat-fish";
  return material;
}

/** 焼き込んだ画像と、手前の魚が今読んでいる行を見せる枠。 */
function texturePanel(context: DemoContext) {
  const { canvas, paint } = hudCanvas(context, {
    title: "焼き込んだ画像（横：頂点、縦：フレーム）",
    height: 192,
  });
  return (preview: HTMLCanvasElement, row: number) => {
    if (!paint) {
      return;
    }
    paint.imageSmoothingEnabled = false;
    paint.drawImage(preview, 0, 0, canvas.width, canvas.height);
    const y = ((row + 0.5) / preview.height) * canvas.height;
    paint.fillStyle = "#131211";
    paint.fillRect(0, y - 4, canvas.width, 8);
    paint.fillStyle = palette.sky;
    paint.fillRect(0, y - 2, canvas.width, 4);
  };
}

function describe(params: DemoParams) {
  if (params["blend"] !== true) {
    return "補間を切ると、次のフレームになるまで同じ形のまま止まる。フレーム数が少ないほど、カクカクして見える。";
  }
  if (Number(params["frames"]) <= 8) {
    return "フレーム数が少ないと、間を直線で結ぶので尾の振りが小さくなる瞬間ができ、泳ぎがぎこちない。";
  }
  if (params["spread"] !== true) {
    return "すべての魚が画像の同じ行を読むので、尾を振るタイミングがそろう。";
  }
  return "頂点シェーダーが、画像から「自分の頂点の、今のフレームの位置」を読んで形を作る。骨の計算はしていない。";
}

export const demo: DemoModule = {
  alt: "頂点アニメーションテクスチャ（VAT）で、泳ぐ魚の群れを動かすデモ。1 匹の魚の泳ぐ動きを、あらかじめ 1 周期ぶん計算し、各頂点の位置を画像の画素（横が頂点、縦がフレーム）として焼き込んでおく。描くときは、頂点シェーダーが画像から今のフレームの位置を読む。手前の青い魚が今読んでいる行を、画像の上に線で示している。フレーム数を減らしたり、補間を切ったりすると、動きの粗さが分かる。",
  camera: { position: [0, 2.7, 8], target: [0, 1.8, 0], fov: 40 },
  studio: { floor: false, background: WATER },
  controls: [
    {
      type: "range",
      key: "count",
      label: "魚の数",
      min: 50,
      max: MAX_FISH,
      step: 50,
      value: 800,
    },
    {
      type: "range",
      key: "frames",
      label: "焼き込むフレーム数",
      min: 4,
      max: 64,
      step: 1,
      value: 24,
    },
    {
      type: "range",
      key: "speed",
      label: "泳ぐ速さ",
      min: 0.2,
      max: 3,
      step: 0.05,
      value: 1,
    },
    {
      type: "toggle",
      key: "blend",
      label: "フレームの間を補間する",
      value: true,
    },
    {
      type: "toggle",
      key: "spread",
      label: "魚ごとに再生位置をずらす",
      value: true,
    },
  ],
  legend: [
    { color: palette.amber, label: "群れ（1 回の描画命令で描く）" },
    { color: palette.sky, label: "画像の線の行を読んでいる魚" },
  ],
  setup(context) {
    const { scene, params } = context;
    const random = rng(3);
    scene.fog = new Fog(WATER, 5.5, 15);
    const geometry = context.track(fishGeometry(SCHOOL_COLORS));
    const guideGeometry = context.track(fishGeometry(GUIDE_COLORS));
    const vertexCount = geometry.getAttribute("position").count;
    const vertexIds = new Float32Array(vertexCount).map((_, i) => i);
    const offsets = new Float32Array(MAX_FISH).map(() => random());
    for (const target of [geometry, guideGeometry]) {
      target.setAttribute("aVertex", new BufferAttribute(vertexIds, 1));
      target.setAttribute("aOffset", new InstancedBufferAttribute(offsets, 1));
    }

    const uniforms: Uniforms = {
      uPositions: { value: null },
      uNormals: { value: null },
      uFrames: { value: 24 },
      uVertices: { value: vertexCount },
      uCycle: { value: 0 },
      uBlend: { value: 1 },
      uSpread: { value: 1 },
    };
    const material = vatMaterial(uniforms);
    const school = new InstancedMesh(geometry, material, MAX_FISH);
    const guide = new InstancedMesh(guideGeometry, material, 1);
    school.frustumCulled = false;
    guide.frustumCulled = false;
    scene.add(school, guide);

    const drawPanel = texturePanel(context);
    let baked: Baked | null = null;
    const discard = () => {
      baked?.position.dispose();
      baked?.normal.dispose();
    };
    const rebake = (frames: number) => {
      discard();
      baked = bake(geometry, frames);
      uniforms.uPositions.value = baked.position;
      uniforms.uNormals.value = baked.normal;
      uniforms.uFrames.value = frames;
    };

    // 群れは、太い輪の中をらせんを描いて回る
    const fish = Array.from({ length: MAX_FISH }, () => ({
      around: random() * TAU,
      tube: random() * TAU,
      thickness: Math.sqrt(random()) * 1.15,
      twist: 0.4 + random() * 0.7,
      pace: 0.62 + random() * 0.3,
      scale: 0.3 + random() * 0.16,
    }));
    const swimAt = (
      { around, tube, thickness, twist, pace }: (typeof fish)[number],
      travel: number,
      out: Vector3
    ) => {
      const angle = around + (travel * pace) / RING.radius;
      const spin = tube + (angle - around) * twist;
      const radius = RING.radius + Math.cos(spin) * thickness;
      return out.set(
        Math.cos(angle) * radius,
        RING.height + Math.sin(spin) * thickness,
        Math.sin(angle) * radius
      );
    };
    const matrix = new Matrix4();
    const quaternion = new Quaternion();
    const position = new Vector3();
    const ahead = new Vector3();
    const up = new Vector3(0, 1, 0);
    const origin = new Vector3();
    const rotation = new Matrix4();
    const placeSchool = (count: number, travel: number) => {
      school.count = count;
      for (const [i, one] of fish.slice(0, count).entries()) {
        swimAt(one, travel, position);
        // 少し先の位置との差を、進む向きにする
        swimAt(one, travel + 0.05, ahead).sub(position);
        quaternion.setFromRotationMatrix(rotation.lookAt(ahead, origin, up));
        matrix.compose(position, quaternion, ahead.setScalar(one.scale));
        school.setMatrixAt(i, matrix);
      }
      school.instanceMatrix.needsUpdate = true;
    };
    let travel = 0;
    let cycle = 0;
    let time = 0;

    return {
      dispose: discard,
      update({ dt }) {
        const frames = Number(params["frames"]);
        const speed = Number(params["speed"]);
        if (frames !== baked?.preview.height) {
          rebake(frames);
        }
        time += dt;
        travel += dt * speed;
        cycle = fract(cycle + dt * speed * 1.3);
        uniforms.uCycle.value = cycle;
        uniforms.uBlend.value = params["blend"] === true ? 1 : 0;
        uniforms.uSpread.value = params["spread"] === true ? 1 : 0;
        placeSchool(Number(params["count"]), travel);
        // 見本の 1 匹は、手前で同じ場所にとどまって泳ぐ
        position.set(-0.35, 1.1 + Math.sin(time * 0.9) * 0.04, 4);
        quaternion.setFromAxisAngle(up, 1.15);
        guide.setMatrixAt(
          0,
          matrix.compose(position, quaternion, ahead.setScalar(1.1))
        );
        guide.instanceMatrix.needsUpdate = true;

        const offset = (offsets[0] ?? 0) * uniforms.uSpread.value;
        const frame = fract(cycle + offset) * frames;
        if (baked) {
          drawPanel(
            baked.preview,
            uniforms.uBlend.value > 0 ? frame % frames : Math.floor(frame)
          );
        }
        const bytes = vertexCount * frames * BYTES_PER_PIXEL * TEXTURES;
        context.readout("1 匹の頂点数", `${vertexCount}`);
        context.readout("画像の大きさ", `${vertexCount}×${frames}`);
        context.readout("位置と法線の 2 枚", `${(bytes / 1024).toFixed(0)} KB`);
        context.caption(describe(params));
      },
    };
  },
};
