import {
  BoxGeometry,
  Color,
  Mesh,
  MeshStandardMaterial,
  SphereGeometry,
  Vector3,
} from "three";
import { glslHash } from "../../glsl";
import { palette, valueNoise3 } from "../../kit";
import type { DemoModule } from "../../types";

const modes = { uv: 0, triplanar: 1, world: 2 } as const;
type Mode = keyof typeof modes;
const isMode = (value: unknown): value is Mode =>
  typeof value === "string" && Object.hasOwn(modes, value);

const captions: Record<Mode, string> = {
  uv: "球の UV は上下の極で一点に集まるので、岩の模様が歪む。細長い柱では、模様が縦に引き伸ばされる。",
  triplanar:
    "面の向きに応じて、x・y・z の 3 方向から投影した模様を混ぜる。岩でも柱でも、石の大きさがそろう。",
  world:
    "ワールド座標で投影するので、模様は空間に固定される。物体が回ると、表面を模様が滑っていく。",
};

const describe = (mode: Mode, showsWeights: boolean) =>
  showsWeights && mode !== "uv"
    ? "色は、x・y・z のどの方向から投影した模様を使うかの重み。2 色が混ざった場所では、2 枚の模様が重なる。"
    : captions[mode];

const pattern = /* glsl */ `
  ${glslHash}
  // 石積みの模様（目地つきのレンガ）
  vec3 stones(vec2 p) {
    p *= 2.2;
    float row = floor(p.y);
    p.x += mod(row, 2.0) * 0.5;
    vec2 cell = floor(p);
    vec2 f = fract(p);
    float mortar = min(min(f.x, 1.0 - f.x) * 2.0, min(f.y, 1.0 - f.y) * 4.0);
    float tone = hash12(cell);
    vec3 stone = mix(vec3(0.46, 0.42, 0.37), vec3(0.66, 0.6, 0.5), tone);
    stone *= 0.85 + 0.15 * hash12(floor(p * 9.0));
    return mix(vec3(0.15, 0.13, 0.12), stone, smoothstep(0.02, 0.09, mortar));
  }
`;

const ROCK_COLUMNS = 160;
const ROCK_ROWS = 100;

/** 岩の表面の凹凸。-0.5〜0.5。 */
const bump = (p: Vector3, frequency: number, offset: number) =>
  valueNoise3(p.x * frequency + offset, p.y * frequency, p.z * frequency) - 0.5;

/** 表面に凹凸を付けた球。UV は球のまま残すので、上下の極に集まる。 */
function buildRock() {
  const geometry = new SphereGeometry(1.1, ROCK_COLUMNS, ROCK_ROWS);
  const position = geometry.getAttribute("position");
  const vertex = new Vector3();
  for (let index = 0; index < position.count; index++) {
    vertex.fromBufferAttribute(position, index).normalize();
    const radius =
      1.1 *
      (1 +
        bump(vertex, 1.8, 0) * 0.55 +
        bump(vertex, 5, 9) * 0.2 +
        bump(vertex, 13, 4) * 0.05);
    position.setXYZ(
      index,
      vertex.x * radius,
      vertex.y * radius * 0.8,
      vertex.z * radius
    );
  }
  geometry.computeVertexNormals();
  // 同じ位置に重なる頂点（経度 0° と 360°、上下の極）の法線をそろえ、継ぎ目を消す
  const normal = geometry.getAttribute("normal");
  const weld = (indices: number[]) => {
    vertex.set(0, 0, 0);
    for (const index of indices) {
      vertex.x += normal.getX(index);
      vertex.y += normal.getY(index);
      vertex.z += normal.getZ(index);
    }
    vertex.normalize();
    for (const index of indices) {
      normal.setXYZ(index, vertex.x, vertex.y, vertex.z);
    }
  };
  const stride = ROCK_COLUMNS + 1;
  for (let row = 1; row < ROCK_ROWS; row++) {
    weld([row * stride, row * stride + ROCK_COLUMNS]);
  }
  for (const row of [0, ROCK_ROWS]) {
    weld(Array.from({ length: stride }, (_, column) => row * stride + column));
  }
  return geometry;
}

/** 凡例の色を、シェーダーの中で sRGB のまま使えるように書き出す。 */
const legendColor = (hex: string) =>
  `vec3(${new Color(hex)
    .convertLinearToSRGB()
    .toArray()
    .map((value) => value.toFixed(3))
    .join(", ")})`;

function triplanarMaterial(
  uniforms: Record<string, { value: number }>,
  key: string
) {
  const material = new MeshStandardMaterial({
    roughness: 0.85,
    flatShading: false,
  });
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader = shader.vertexShader
      .replace(
        "#include <common>",
        `#include <common>
        varying vec3 vObjPos;
        varying vec3 vObjNormal;
        varying vec3 vWorldPos;
        varying vec3 vWorldNormal;
        varying vec2 vUvCoord;`
      )
      .replace(
        "#include <begin_vertex>",
        `#include <begin_vertex>
        vObjPos = position;
        vObjNormal = normal;
        vWorldPos = (modelMatrix * vec4(position, 1.0)).xyz;
        vWorldNormal = normalize(mat3(modelMatrix) * normal);
        vUvCoord = uv;`
      );
    shader.fragmentShader = shader.fragmentShader
      .replace(
        "#include <common>",
        `#include <common>
        uniform float uMode;
        uniform float uSharpness;
        uniform float uDebug;
        uniform float uScale;
        varying vec3 vObjPos;
        varying vec3 vObjNormal;
        varying vec3 vWorldPos;
        varying vec3 vWorldNormal;
        varying vec2 vUvCoord;
        ${pattern}`
      )
      .replace(
        "#include <color_fragment>",
        `#include <color_fragment>
        vec3 texel;
        if (uMode < 0.5) {
          texel = stones(vUvCoord * vec2(uScale * 2.0, uScale));
        } else {
          vec3 pos = uMode < 1.5 ? vObjPos : vWorldPos;
          vec3 nrm = normalize(uMode < 1.5 ? vObjNormal : vWorldNormal);
          vec3 w = pow(abs(nrm), vec3(uSharpness));
          w /= (w.x + w.y + w.z);
          if (uDebug > 0.5) {
            texel = ${legendColor(palette.coral)} * w.x + ${legendColor(palette.lime)} * w.y + ${legendColor(palette.sky)} * w.z;
          } else {
            vec3 x = stones(pos.zy * uScale * 0.5);
            vec3 y = stones(pos.xz * uScale * 0.5);
            vec3 z = stones(pos.xy * uScale * 0.5);
            texel = x * w.x + y * w.y + z * w.z;
          }
        }
        diffuseColor.rgb = pow(texel, vec3(2.2));`
      );
  };
  material.customProgramCacheKey = () => `triplanar-${key}`;
  return material;
}

export const demo: DemoModule = {
  alt: "回転する岩と背の高い石柱に、石積みの模様を貼るデモ。UV で貼ると岩では模様が極に集まって歪み、柱では縦に引き伸ばされる。トライプラナーでは x・y・z の 3 方向から投影した模様を面の向きで混ぜるため、どんな形でも模様の大きさがそろう。",
  camera: { position: [0.3, 2.6, 7], target: [0, 1.4, 0] },
  controls: [
    {
      type: "select",
      key: "mode",
      label: "模様の貼り方",
      value: "triplanar",
      options: [
        { value: "uv", label: "UV" },
        { value: "triplanar", label: "トライプラナー（物体）" },
        { value: "world", label: "トライプラナー（ワールド）" },
      ],
      hint: "ワールド基準では、物体が回転すると模様が表面を滑ります。地形や建物の壁に向きます。",
    },
    {
      type: "range",
      key: "sharpness",
      label: "混ぜ方の鋭さ",
      min: 1,
      max: 16,
      step: 0.5,
      value: 6,
      hint: "小さいと 3 方向の模様が広く混ざってぼやけ、大きいと境目がくっきりします。",
    },
    {
      type: "toggle",
      key: "debug",
      label: "3 方向の重みを色で表示",
      value: false,
      hint: "「UV」のときは投影を使わないので、表示も変わりません。",
    },
  ],
  legend: [
    {
      color: palette.coral,
      label: "x 方向からの投影",
      when: [{ key: "debug", is: [true] }],
    },
    {
      color: palette.lime,
      label: "y 方向からの投影",
      when: [{ key: "debug", is: [true] }],
    },
    {
      color: palette.sky,
      label: "z 方向からの投影",
      when: [{ key: "debug", is: [true] }],
    },
  ],
  setup(context) {
    const { scene, params } = context;
    const uniforms = {
      uMode: { value: 1 },
      uSharpness: { value: 6 },
      uDebug: { value: 0 },
      uScale: { value: 2 },
    };
    const rock = new Mesh(buildRock(), triplanarMaterial(uniforms, "rock"));
    rock.position.set(-1.5, 1.2, 0);
    rock.castShadow = true;
    const pillar = new Mesh(
      new BoxGeometry(0.9, 3.2, 0.9),
      triplanarMaterial(uniforms, "pillar")
    );
    pillar.position.set(1.7, 1.6, -0.2);
    pillar.castShadow = true;
    scene.add(rock, pillar);

    return {
      update({ dt }) {
        const mode = isMode(params["mode"]) ? params["mode"] : "triplanar";
        const showsWeights = params["debug"] === true;
        uniforms.uMode.value = modes[mode];
        uniforms.uSharpness.value = Number(params["sharpness"]);
        uniforms.uDebug.value = showsWeights ? 1 : 0;
        rock.rotation.y += dt * 0.35;
        rock.rotation.x += dt * 0.12;
        pillar.rotation.y += dt * 0.2;
        context.readout(
          "模様の読み込み",
          mode === "uv" ? "1 回（UV）" : "3 回（x・y・z の投影）"
        );
        context.caption(describe(mode, showsWeights));
      },
    };
  },
};
