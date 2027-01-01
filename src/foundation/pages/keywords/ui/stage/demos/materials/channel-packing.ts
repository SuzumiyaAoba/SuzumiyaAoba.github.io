import {
  DataTexture,
  LinearFilter,
  LinearMipmapLinearFilter,
  Mesh,
  MeshStandardMaterial,
  PlaneGeometry,
  RGBAFormat,
  RepeatWrapping,
  ShaderMaterial,
  SRGBColorSpace,
  Vector3,
  Vector4,
} from "three";
import { RoundedBoxGeometry } from "three/addons/geometries/RoundedBoxGeometry.js";
import { clamp, fract, hash2, palette, perlin2 } from "../../kit";
import type { DemoModule, DemoParams } from "../../types";
import { shiftScene } from "../../widgets";

const SIZE = 256;

/** パネル模様の ORM + 発光マスク（R = AO, G = 粗さ, B = 金属, A = 発光）と色を作る。 */
function buildTextures() {
  const packed = new Uint8Array(SIZE * SIZE * 4);
  const albedo = new Uint8Array(SIZE * SIZE * 4);
  for (let y = 0; y < SIZE; y++) {
    paintMaterialRow(y, packed, albedo);
  }
  const make = (data: Uint8Array) => {
    const texture = new DataTexture(data, SIZE, SIZE, RGBAFormat);
    texture.wrapS = RepeatWrapping;
    texture.wrapT = RepeatWrapping;
    texture.magFilter = LinearFilter;
    texture.minFilter = LinearMipmapLinearFilter;
    texture.generateMipmaps = true;
    texture.needsUpdate = true;
    return texture;
  };
  const albedoTexture = make(albedo);
  albedoTexture.colorSpace = SRGBColorSpace;
  return { packed: make(packed), albedo: albedoTexture };
}

const channels = [
  { key: "ao", name: "R：AO（隙間の暗さ）", short: "R：AO" },
  { key: "roughness", name: "G：粗さ", short: "G：粗さ" },
  { key: "metalness", name: "B：金属度", short: "B：金属" },
  { key: "emissive", name: "A：発光", short: "A：発光" },
] as const;

const withoutChannel: Record<(typeof channels)[number]["key"], string> = {
  ao: "R を使わないと、板の継ぎ目の溝が暗くならず、段差が読み取りにくくなる。",
  roughness:
    "G を使わないと、粗さが全面 0.5 になる。金属の鋭い映り込みも、塗装のつや消しも失われる。",
  metalness:
    "B を使わないと、金属度が全面 0 になる。金属の板が、灰色に塗った板と同じ質感になる。",
  emissive:
    "A を使わないと、灯りの帯が光らない。ほかの 3 つのチャンネルはそのまま効いている。",
};

/** 使っていないチャンネルに合わせた説明文。 */
function describe(params: DemoParams) {
  const unused = channels.filter(({ key }) => params[key] !== true);
  const [first] = unused;
  if (!first) {
    return "白黒のマスクは 1 チャンネルで足りる。4 種類を RGBA に詰めれば、1 枚のテクスチャを 1 回読むだけで材質が決まる。";
  }
  if (unused.length === 1) {
    return withoutChannel[first.key];
  }
  const letters = unused.map(({ name }) => name.slice(0, 1)).join("・");
  return `${letters} を使わず、全面を同じ値にしている。板ごとの材質の違いが、その分だけ減っている。`;
}

export const demo: DemoModule = {
  alt: "SF 風の金属パネルのデモ。1 枚のテクスチャの R・G・B・A の 4 チャンネルに、隙間の暗さ・粗さ・金属度・発光する場所という別々のマスクを入れ、シェーダーで 1 回読むだけで材質全体を決める。右の 4 枚は、各チャンネルを白黒で表示したもの。",
  camera: { position: [0.6, 1.8, 5.6], target: [0.6, 1.4, 0] },
  bloom: { strength: 0.35, radius: 0.4, threshold: 0.9 },
  controls: [
    { type: "toggle", key: "ao", label: "R を AO に使う", value: true },
    { type: "toggle", key: "roughness", label: "G を粗さに使う", value: true },
    {
      type: "toggle",
      key: "metalness",
      label: "B を金属度に使う",
      value: true,
    },
    { type: "toggle", key: "emissive", label: "A を発光に使う", value: true },
  ],
  legend: [
    {
      color: palette.cyan,
      label: "発光マスク（A）の部分",
      when: [{ key: "emissive", is: [true] }],
    },
  ],
  hint: "視点を回すと、金属の板だけが周囲を映し、塗装の板はつや消しのままです。",
  setup(context) {
    const { scene, params } = context;
    shiftScene(context, {
      wide: { right: 0, down: 0 },
      narrow: { right: 0.02, down: 0, zoom: 1.32 },
    });
    const { packed, albedo } = buildTextures();
    context.track(packed);
    context.track(albedo);
    const uniforms = {
      uPacked: { value: packed },
      // 各チャンネルを使うかどうか（1 = 使う）
      uUse: { value: new Vector4(1, 1, 1, 1) },
    };
    const material = new MeshStandardMaterial({ map: albedo });
    // aoMap・roughnessMap・metalnessMap に同じテクスチャを渡すと 3 回読まれるので、
    // 1 回だけ読んで 4 つの値を使い回すように差し替える
    material.onBeforeCompile = (shader) => {
      Object.assign(shader.uniforms, uniforms);
      shader.fragmentShader = shader.fragmentShader
        .replace(
          "#include <common>",
          "#include <common>\nuniform sampler2D uPacked;\nuniform vec4 uUse;"
        )
        .replace(
          "#include <roughnessmap_fragment>",
          `vec4 masks = texture2D(uPacked, vMapUv);
          float roughnessFactor = mix(0.5, masks.g, uUse.g);`
        )
        .replace(
          "#include <metalnessmap_fragment>",
          "float metalnessFactor = masks.b * uUse.b;"
        )
        .replace(
          "#include <emissivemap_fragment>",
          "totalEmissiveRadiance += vec3(0.12, 1.0, 0.92) * masks.a * uUse.a;"
        )
        .replace(
          "#include <aomap_fragment>",
          `float ambientOcclusion = mix(1.0, masks.r, uUse.r);
          reflectedLight.indirectDiffuse *= ambientOcclusion;
          reflectedLight.indirectSpecular *= computeSpecularOcclusion(
            saturate(dot(geometryNormal, geometryViewDir)), ambientOcclusion, material.roughness);`
        );
    };
    material.customProgramCacheKey = () => "channel-packing";
    const panel = new Mesh(
      new RoundedBoxGeometry(2.2, 2.2, 0.35, 4, 0.08),
      material
    );
    panel.position.set(-0.8, 1.4, 0);
    panel.castShadow = true;
    scene.add(panel);

    const previews = channels.map(({ name, short }, channel) => {
      const preview = new Mesh(
        new PlaneGeometry(0.85, 0.85),
        new ShaderMaterial({
          uniforms: { uMap: { value: packed }, uChannel: { value: channel } },
          vertexShader: `varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }`,
          fragmentShader: /* glsl */ `
            uniform sampler2D uMap;
            uniform float uChannel;
            varying vec2 vUv;
            void main() {
              vec4 t = texture2D(uMap, vUv);
              float v = uChannel < 0.5 ? t.r : uChannel < 1.5 ? t.g : uChannel < 2.5 ? t.b : t.a;
              gl_FragColor = vec4(vec3(v * 0.72), 1.0);
            }
          `,
        })
      );
      const column = channel % 2;
      const row = Math.floor(channel / 2);
      preview.position.set(1.35 + column * 1.05, 2.05 - row * 1.25, 0);
      const label = context.label(name, { tone: "muted", size: "sm", short });
      label.position.copy(preview.position).add(new Vector3(0, -0.56, 0));
      scene.add(preview, label);
      return preview;
    });

    return {
      update({ time }) {
        panel.rotation.y = Math.sin(time * 0.3) * 0.6;
        for (const [index, { key }] of channels.entries()) {
          const used = params[key] === true;
          uniforms.uUse.value.setComponent(index, used ? 1 : 0);
          previews[index]?.scale.setScalar(used ? 1 : 0.8);
        }
        context.readout(
          "マスクのテクスチャ",
          `1 枚（${SIZE}×${SIZE}、4 チャンネル）`
        );
        context.readout("読み込み", "1 回で 4 つのマスク");
        context.caption(describe(params));
      },
    };
  },
};

function paintMaterialRow(
  y: number,
  packed: Uint8Array<ArrayBuffer>,
  albedo: Uint8Array<ArrayBuffer>
) {
  for (let x = 0; x < SIZE; x++) {
    const u = x / SIZE;
    const v = y / SIZE;
    const cellX = Math.floor(u * 4);
    const cellY = Math.floor(v * 4);
    const fx = fract(u * 4);
    const fy = fract(v * 4);
    const edge = Math.min(fx, 1 - fx, fy, 1 - fy);
    const groove = clamp(edge / 0.07);
    const seed = hash2(cellX + 0.5, cellY + 0.5);
    const painted = seed > 0.45;
    const stripe = painted && seed > 0.8 && fract((u + v) * 12) < 0.5;
    const scratch = clamp(perlin2(u * 60, v * 8) * 3 - 0.9);
    const light =
      !painted && Math.abs(fy - 0.5) < 0.05 && fx > 0.2 && fx < 0.8 ? 1 : 0;
    const ao = 0.1 + 0.9 * groove;
    const roughness = painted
      ? 0.7 - scratch * 0.4
      : 0.27 + perlin2(u * 30, v * 30) * 0.08;
    const metal = painted ? scratch : 1;
    const index = (y * SIZE + x) * 4;
    packed[index] = ao * 255;
    packed[index + 1] = clamp(roughness) * 255;
    packed[index + 2] = clamp(metal) * 255;
    packed[index + 3] = light * 255;
    const base = calculateBaseColor(stripe, painted, seed);
    const worn = painted ? scratch : 0;
    const [red = 0, green = 0, blue = 0] = base;
    albedo[index] = red * (1 - worn) + 175 * worn;
    albedo[index + 1] = green * (1 - worn) + 178 * worn;
    albedo[index + 2] = blue * (1 - worn) + 185 * worn;
    albedo[index + 3] = 255;
  }
}

function calculateBaseColor(stripe: boolean, painted: boolean, seed: number) {
  if (stripe) {
    return [230, 180, 40];
  }
  return painted
    ? [60 + seed * 60, 90 + seed * 40, 110 + seed * 30]
    : [170, 175, 185];
}
