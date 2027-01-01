import {
  BufferAttribute,
  BufferGeometry,
  Color,
  CylinderGeometry,
  DoubleSide,
  InstancedBufferAttribute,
  InstancedBufferGeometry,
  Mesh,
  MeshDepthMaterial,
  MeshStandardMaterial,
  Quaternion,
  RGBADepthPacking,
  ShaderChunk,
  Vector2,
  Vector3,
  Vector4,
} from "three";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
import { palette, rng, smoothstep, TAU } from "./kit";
import type { DemoContext } from "./types";

/** 木の高さ（m）。大きさを変えるときは、メッシュごと拡大する。 */
const TREE_HEIGHT = 4.2;

/** 木と草で共有する、風の状態。 */
export function createWind() {
  return {
    uTime: { value: 0 },
    /** 突風の模様が風下へ進んだ距離（m）。 */
    uTravel: { value: 0 },
    uStrength: { value: 1 },
    /** 風下の向き（x と z、長さ 1）。 */
    uWind: { value: new Vector2(1, 0) },
    /** 幹のしなり・枝の揺れ・葉のはためき・突風を、それぞれ使うか（0 か 1）。 */
    uLayers: { value: new Vector4(1, 1, 1, 1) },
    /** 草を押しのける中心（x と z）と半径。 */
    uPush: { value: new Vector3(0, 0, 0) },
  };
}
type Wind = ReturnType<typeof createWind>;

const glslWind = /* glsl */ `
  uniform float uTime;
  uniform float uTravel;
  uniform float uStrength;
  uniform vec2 uWind;
  uniform vec4 uLayers;
  float gustHash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
  float gustNoise(vec2 p) {
    vec2 cell = floor(p);
    vec2 f = fract(p);
    f = f * f * (3.0 - 2.0 * f);
    return mix(
      mix(gustHash(cell), gustHash(cell + vec2(1.0, 0.0)), f.x),
      mix(gustHash(cell + vec2(0.0, 1.0)), gustHash(cell + vec2(1.0, 1.0)), f.x),
      f.y
    );
  }
  /** 場所 p に吹く風の強弱。風下へ流れるノイズなので、強い所が帯になって渡っていく。 */
  float gustAt(vec2 p) {
    vec2 across = vec2(-uWind.y, uWind.x);
    vec2 q = vec2(dot(p, uWind) - uTravel, dot(p, across) * 0.4);
    float n = gustNoise(q * 0.42) * 0.75 + gustNoise(q * 1.1 + 7.0) * 0.25;
    return mix(1.0, 0.25 + 1.55 * smoothstep(0.3, 0.75, n), uLayers.w);
  }
`;

const treeHeader = /* glsl */ `
  attribute vec3 aAnchor; // 枝の付け根
  attribute vec4 aWind;   // 枝の長さ・枝の位相・葉の付け根からの割合・葉の位相
  ${glslWind}
  /** 根元や付け根からの長さを変えずに、点を動かす。 */
  vec3 keepLength(vec3 moved, float reach) {
    return reach > 1e-4 ? normalize(moved) * reach : moved;
  }
  vec3 blowTree(vec3 p, vec3 face) {
    vec2 root = modelMatrix[3].xz;
    float force = uStrength * gustAt(root);
    // 枝と葉は、風が強くなるほど曲がりにくくする（葉や枝の形が崩れないように）
    float light = 1.4 * force / (1.0 + 0.4 * force);
    // 葉：付け根から先へ行くほど大きく、面の表裏へはためく
    float beat = sin(uTime * (9.0 + 6.0 * aWind.w) + aWind.w * 40.0);
    p += face * beat * aWind.z * 0.075 * light * uLayers.z;
    // 枝：付け根を支点に、枝ごとに違う周期で振れる
    if (aWind.x > 0.0) {
      vec3 arm = p - aAnchor;
      float reach = length(arm);
      float along = min(reach / aWind.x, 1.0);
      float swing = sin(uTime * (1.8 + 1.5 * aWind.y) + aWind.y * TAU);
      vec3 moved = arm;
      moved.y += swing * 0.18 * along * reach * light * uLayers.y;
      moved.xz += uWind * (0.12 + 0.1 * swing) * along * reach * light * uLayers.y;
      p = aAnchor + keepLength(moved, reach);
    }
    // 幹：高い所ほど（高さの 2 乗で）大きく風下へ倒す
    float reach = length(p);
    float h = max(p.y, 0.0) / ${TREE_HEIGHT.toFixed(2)};
    float sway = 0.85 + 0.15 * sin(uTime * 1.4 + root.x * 0.9 + root.y * 1.3);
    p.xz += uWind * 0.62 * h * h * force * sway * uLayers.x;
    return keepLength(p, reach);
  }
`;

/** 草の葉 1 枚を、根元から先まで一定の曲がり方で弧にする。長さは変わらない。 */
const grassHeader = /* glsl */ `
  attribute vec4 aBlade; // 根元の位置と、葉の長さ
  attribute vec4 aStyle; // 向き・幅・位相・色のばらつき
  uniform vec3 uPush;
  varying float vTip;
  varying float vTilt;
  varying float vTone;
  ${glslWind}
  vec3 bladePoint;
  vec3 bladeNormal;
  void bendBlade(float side, float t) {
    vec2 root = aBlade.xz;
    vec2 face = vec2(cos(aStyle.x), sin(aStyle.x));
    float force = uStrength * gustAt(root);
    float shiver = sin(uTime * (6.0 + 4.0 * aStyle.z) + aStyle.z * 40.0);
    vec2 blown = uWind * force * (0.72 * uLayers.x + 0.14 * shiver * uLayers.z);
    vec2 away = root - uPush.xy;
    float distance = length(away);
    float near = max(0.0, 1.0 - distance / max(uPush.z, 1e-3));
    vec2 pushed = away / max(distance, 1e-3) * smoothstep(0.0, 0.6, near) * 2.6;
    vec2 bend = face * 0.4 + blown + pushed;
    float turn = clamp(length(bend), 1e-3, 1.75);
    vec2 toward = normalize(bend);
    float forward = (1.0 - cos(turn * t)) / turn;
    float upward = sin(turn * t) / turn;
    bladePoint = aBlade.xyz + aBlade.w * vec3(toward.x * forward, upward, toward.y * forward);
    bladePoint.xz += vec2(-face.y, face.x) * side * aStyle.y * (1.0 - t * t);
    // 上を向いた法線に、倒れた葉の面の向きを混ぜる
    vec3 upper = vec3(-toward.x * cos(turn * t), sin(turn * t), -toward.y * cos(turn * t));
    bladeNormal = normalize(vec3(0.0, 1.0, 0.0) + 0.5 * upper);
    vTip = t;
    vTilt = smoothstep(0.55, 1.5, length(blown));
    vTone = aStyle.w;
  }
`;

const grassColor = /* glsl */ `
  #include <color_fragment>
  vec3 blade = mix(vec3(0.035, 0.06, 0.018), vec3(0.17, 0.26, 0.06), vTip);
  blade *= 0.75 + 0.5 * vTone;
  // 風で倒れた葉は、明るい裏側や照り返しが見えて白っぽくなる
  blade = mix(blade, vec3(0.42, 0.5, 0.24), vTilt * vTip * 0.7);
  diffuseColor.rgb = blade;
`;

/** 裏から見た面でも法線を裏返さない。葉のかたまりを、なめらかな丸みとして照らす。 */
const evenNormal = ShaderChunk.normal_fragment_begin.replace(
  "gl_FrontFacing ? 1.0 : - 1.0",
  "1.0"
);

function treeMaterials(wind: Wind) {
  const surface = new MeshStandardMaterial({
    vertexColors: true,
    roughness: 0.85,
    side: DoubleSide,
  });
  const depth = new MeshDepthMaterial({
    depthPacking: RGBADepthPacking,
    side: DoubleSide,
  });
  for (const material of [surface, depth]) {
    material.onBeforeCompile = (shader) => {
      Object.assign(shader.uniforms, wind);
      shader.vertexShader = shader.vertexShader
        .replace(
          "#include <common>",
          `#include <common>\n#define TAU ${TAU.toFixed(5)}\n${treeHeader}`
        )
        .replace(
          "#include <begin_vertex>",
          "vec3 transformed = blowTree(position, normal);"
        );
      shader.fragmentShader = shader.fragmentShader.replace(
        "#include <normal_fragment_begin>",
        evenNormal
      );
    };
    material.customProgramCacheKey = () => `windy-tree-${material.type}`;
  }
  return { surface, depth };
}

type Part = "trunk" | "branch" | "leaf";
/** 木を作る途中の、部品ごとの三角形。 */
type Piece = {
  geometry: BufferGeometry;
  part: Part;
  anchor: Vector3;
  /** 枝の長さ。0 なら枝の揺れを使わない。 */
  reach: number;
  phase: number;
};

const upward = new Vector3(0, 1, 0);

/** start から end まで、先が細くなる円柱。 */
function limb(start: Vector3, end: Vector3, r0: number, r1: number) {
  const direction = end.clone().sub(start);
  const length = direction.length();
  const geometry = new CylinderGeometry(r1, r0, length, 7, 5);
  geometry.translate(0, length / 2, 0);
  geometry.applyQuaternion(
    new Quaternion().setFromUnitVectors(upward, direction.normalize())
  );
  geometry.translate(start.x, start.y, start.z);
  return geometry;
}

/** ひし形の葉。付け根・左右のふち・先の 4 点で、中央の筋に沿って軽く折る。 */
function leafGeometry(at: Vector3, length: number, random: () => number) {
  const along = new Vector3(
    random() - 0.5,
    random() * 0.8 - 0.25,
    random() - 0.5
  ).normalize();
  const side = new Vector3(random() - 0.5, random() - 0.5, random() - 0.5)
    .cross(along)
    .normalize();
  const face = side.clone().cross(along);
  const edge = (sign: number) =>
    at
      .clone()
      .addScaledVector(along, length * 0.45)
      .addScaledVector(side, sign * length * 0.27)
      .addScaledVector(face, length * 0.08);
  const tip = at.clone().addScaledVector(along, length);
  const geometry = new BufferGeometry();
  geometry.setFromPoints([at, edge(-1), tip, at, tip, edge(1)]);
  return geometry;
}

const LEAF_ALONG = [0, 0.45, 1, 0, 1, 0.45] as const;

/** 幹・枝・葉を 1 つにまとめる。枝の付け根や位相は、頂点ごとの値として持たせる。 */
function assemble(pieces: Piece[], seed: number) {
  const random = rng(seed);
  const crown = new Vector3(0, TREE_HEIGHT * 0.67, 0);
  const natural = {
    trunk: new Color("#6d5642"),
    branch: new Color("#6d5642"),
    leaf: new Color("#5f8a3c"),
  };
  const coded = {
    trunk: new Color(palette.amber),
    branch: new Color(palette.sky),
    leaf: new Color(palette.lime),
  };
  const naturalColors: number[] = [];
  const codedColors: number[] = [];
  const point = new Vector3();
  const parts = pieces.map(({ geometry, part, anchor, reach, phase }) => {
    const flat = geometry.index ? geometry.toNonIndexed() : geometry;
    const position = flat.getAttribute("position");
    const { count } = position;
    const anchors = new Float32Array(count * 3);
    const winds = new Float32Array(count * 4);
    const normals = new Float32Array(count * 3);
    const isLeaf = part === "leaf";
    const leafPhase = random();
    const tone = 0.8 + random() * 0.4;
    for (let index = 0; index < count; index++) {
      point.fromBufferAttribute(position, index);
      anchor.toArray(anchors, index * 3);
      winds.set(
        [reach, phase, isLeaf ? (LEAF_ALONG[index % 6] ?? 0) : 0, leafPhase],
        index * 4
      );
      // 葉の法線は木の外側へ向け、内側の葉ほど暗くする
      const outward = point.clone().sub(crown);
      const outside = outward.length() / (TREE_HEIGHT * 0.42);
      outward.normalize().toArray(normals, index * 3);
      const shade = isLeaf
        ? tone * (0.4 + 0.75 * smoothstep(0.25, 1, outside))
        : 1;
      const plain = natural[part];
      naturalColors.push(plain.r * shade, plain.g * shade, plain.b * shade);
      codedColors.push(coded[part].r, coded[part].g, coded[part].b);
    }
    if (isLeaf) {
      flat.setAttribute("normal", new BufferAttribute(normals, 3));
    }
    flat.setAttribute("aAnchor", new BufferAttribute(anchors, 3));
    flat.setAttribute("aWind", new BufferAttribute(winds, 4));
    flat.deleteAttribute("uv");
    return flat;
  });
  const merged = mergeGeometries(parts);
  for (const geometry of [...parts, ...pieces.map((piece) => piece.geometry)]) {
    geometry.dispose();
  }
  const color = new BufferAttribute(new Float32Array(naturalColors), 3);
  merged.setAttribute("color", color);
  /** 層ごとの色分けと、自然な色を切り替える。 */
  const paint = (byLayer: boolean) => {
    color.set(byLayer ? codedColors : naturalColors);
    color.needsUpdate = true;
  };
  return { geometry: merged, paint };
}

function growTree(seed: number) {
  const random = rng(seed);
  const H = TREE_HEIGHT;
  const pieces: Piece[] = [];
  const top = new Vector3(0, H * 0.84, 0);
  const ground = new Vector3();
  pieces.push({
    geometry: limb(ground, top, H * 0.036, H * 0.012),
    part: "trunk",
    anchor: ground,
    reach: 0,
    phase: 0,
  });
  /** start から direction へ伸びる小枝と、そのまわりの葉。 */
  const twig = (
    start: Vector3,
    direction: Vector3,
    length: number,
    branch: { anchor: Vector3; reach: number; phase: number }
  ) => {
    const end = start.clone().addScaledVector(direction, length);
    pieces.push({
      ...branch,
      geometry: limb(start, end, H * 0.005, H * 0.002),
      part: "branch",
    });
    for (let leaf = 0; leaf < 32; leaf++) {
      const at = start
        .clone()
        .lerp(end, 0.15 + random() * 0.95)
        .add(
          new Vector3(
            random() - 0.5,
            random() - 0.4,
            random() - 0.5
          ).multiplyScalar(H * 0.12)
        );
      pieces.push({
        ...branch,
        geometry: leafGeometry(at, H * (0.05 + random() * 0.022), random),
        part: "leaf",
      });
    }
  };
  const branches = 11;
  for (let index = 0; index < branches; index++) {
    const height = index / (branches - 1);
    const angle = index * 2.4 + random() * 0.6;
    const rise = 0.45 + height * 0.9 + random() * 0.25;
    const direction = new Vector3(
      Math.cos(angle),
      rise,
      Math.sin(angle)
    ).normalize();
    const length = H * (0.29 - 0.12 * height) * (0.85 + random() * 0.3);
    const anchor = new Vector3(0, H * (0.36 + 0.45 * height), 0);
    const branch = { anchor, reach: length * 1.4, phase: random() };
    const end = anchor.clone().addScaledVector(direction, length);
    pieces.push({
      ...branch,
      geometry: limb(anchor, end, H * (0.014 - 0.006 * height), H * 0.004),
      part: "branch",
    });
    for (const along of [0.5, 0.72, 0.95]) {
      const spread = new Vector3(
        random() - 0.5,
        random() * 0.7 - 0.1,
        random() - 0.5
      );
      twig(
        anchor.clone().lerp(end, along),
        direction.clone().addScaledVector(spread, 1.8).normalize(),
        length * 0.45,
        branch
      );
    }
  }
  return assemble(pieces, seed + 100);
}

/** 風に揺れる木。影も同じ計算で揺らす。 */
export function windyTrees(context: DemoContext, wind: Wind) {
  const { surface, depth } = treeMaterials(wind);
  context.track(surface);
  context.track(depth);
  const paints: ((byLayer: boolean) => void)[] = [];
  let vertices = 0;
  /** 根元を at に置いて、scale 倍の木を 1 本植える。 */
  const plant = (seed: number, at: Vector3, scale: number) => {
    const { geometry, paint } = growTree(seed);
    const mesh = new Mesh(context.track(geometry), surface);
    mesh.customDepthMaterial = depth;
    mesh.position.copy(at);
    mesh.scale.setScalar(scale);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    mesh.frustumCulled = false;
    context.scene.add(mesh);
    paints.push(paint);
    vertices += geometry.getAttribute("position").count;
  };
  return {
    plant,
    paint(byLayer: boolean) {
      for (const paint of paints) {
        paint(byLayer);
      }
    },
    vertexCount: () => vertices,
  };
}

/** 草 1 本分の形：3 段に分けた帯で、先を 1 点にすぼめる。x は左右（-1〜1）、y は根元から先（0〜1）。 */
const BLADE_LEVELS = 3;

/** 風に揺れる草。rootAt は根元の位置を返す関数。長さと幅は m で、最小と最大を渡す。 */
export function windyGrass(
  context: DemoContext,
  wind: Wind,
  options: {
    count: number;
    rootAt: (random: () => number) => Vector3;
    length?: readonly [number, number];
    width?: readonly [number, number];
  }
) {
  const { count, rootAt } = options;
  const [shortest, longest] = options.length ?? [0.26, 0.52];
  const [thinnest, widest] = options.width ?? [0.013, 0.023];
  const positions: number[] = [];
  const indices: number[] = [];
  for (let level = 0; level < BLADE_LEVELS; level++) {
    positions.push(-1, level / BLADE_LEVELS, 0, 1, level / BLADE_LEVELS, 0);
    const base = level * 2;
    if (level < BLADE_LEVELS - 1) {
      indices.push(base, base + 1, base + 2, base + 1, base + 3, base + 2);
    } else {
      indices.push(base, base + 1, base + 2);
    }
  }
  positions.push(0, 1, 0);
  const geometry = new InstancedBufferGeometry();
  geometry.setAttribute(
    "position",
    new BufferAttribute(new Float32Array(positions), 3)
  );
  geometry.setIndex(indices);
  geometry.instanceCount = count;
  const blades = new Float32Array(count * 4);
  const styles = new Float32Array(count * 4);
  const random = rng(31);
  for (let index = 0; index < count; index++) {
    rootAt(random).toArray(blades, index * 4);
    blades[index * 4 + 3] = shortest + random() * (longest - shortest);
    styles.set(
      [
        random() * TAU,
        thinnest + random() * (widest - thinnest),
        random(),
        random(),
      ],
      index * 4
    );
  }
  const full = Float32Array.from(
    { length: count },
    (_, index) => blades[index * 4 + 3] ?? 0
  );
  const blade = new InstancedBufferAttribute(blades, 4);
  geometry.setAttribute("aBlade", blade);
  geometry.setAttribute("aStyle", new InstancedBufferAttribute(styles, 4));

  const material = new MeshStandardMaterial({
    roughness: 0.8,
    side: DoubleSide,
  });
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, wind);
    shader.vertexShader = shader.vertexShader
      .replace("#include <common>", `#include <common>\n${grassHeader}`)
      .replace(
        "#include <beginnormal_vertex>",
        "bendBlade(position.x, position.y);\nvec3 objectNormal = bladeNormal;"
      )
      .replace("#include <begin_vertex>", "vec3 transformed = bladePoint;");
    shader.fragmentShader = shader.fragmentShader
      .replace(
        "#include <common>",
        "#include <common>\nvarying float vTip;\nvarying float vTilt;\nvarying float vTone;"
      )
      .replace("#include <color_fragment>", grassColor)
      .replace("#include <normal_fragment_begin>", evenNormal);
  };
  material.customProgramCacheKey = () => "windy-grass";
  const mesh = new Mesh(geometry, material);
  mesh.receiveShadow = true;
  mesh.frustumCulled = false;
  context.scene.add(mesh);
  /** 葉ごとに、伸びきった長さの何割まで伸ばすかを決める。 */
  const grow = (shareAt: (index: number) => number) => {
    for (let index = 0; index < count; index++) {
      blades[index * 4 + 3] = (full[index] ?? 0) * shareAt(index);
    }
    blade.needsUpdate = true;
  };
  return Object.assign(mesh, { grow });
}
