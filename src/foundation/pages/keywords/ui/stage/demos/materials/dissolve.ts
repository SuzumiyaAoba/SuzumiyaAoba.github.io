import {
  CapsuleGeometry,
  CylinderGeometry,
  DoubleSide,
  LatheGeometry,
  Mesh,
  MeshDepthMaterial,
  MeshStandardMaterial,
  Quaternion,
  SphereGeometry,
  SplineCurve,
  Vector2,
  Vector3,
} from "three";
import type { BufferGeometry } from "three";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
import { glslSimplex } from "../../glsl";
import { clamp, fract, palette, standard } from "../../kit";
import { hudGraph } from "../../widgets";
import type { DemoModule, DemoParams } from "../../types";

const HEIGHT = 2.75;
const PEDESTAL = 0.15;
/** 消えてから元に戻るまでの 1 周の秒数。 */
const CYCLE_SECONDS = 12;

/** 2 点を結ぶ腕。 */
function limb(from: Vector3, to: Vector3, radius: number) {
  const axis = to.clone().sub(from);
  const geometry = new CapsuleGeometry(radius, axis.length(), 8, 20);
  geometry.applyQuaternion(
    new Quaternion().setFromUnitVectors(
      new Vector3(0, 1, 0),
      axis.clone().normalize()
    )
  );
  const middle = from.clone().add(to).multiplyScalar(0.5);
  return geometry.translate(middle.x, middle.y, middle.z);
}

/** ひだのある衣を着た胴体。 */
function robeGeometry() {
  const outline = new SplineCurve(
    [
      [0.56, 0],
      [0.52, 0.14],
      [0.41, 0.62],
      [0.3, 1.12],
      [0.27, 1.34],
      [0.35, 1.62],
      [0.39, 1.8],
      [0.33, 1.95],
      [0.14, 2.05],
      [0.11, 2.2],
    ].map(([radius = 0, y = 0]) => new Vector2(radius, y))
  );
  const geometry = new LatheGeometry(outline.getPoints(64), 120);
  const position = geometry.getAttribute("position");
  const vertex = new Vector3();
  for (let index = 0; index < position.count; index++) {
    vertex.fromBufferAttribute(position, index);
    const fold = clamp((1.3 - vertex.y) / 1.1);
    const scale =
      1 + Math.cos(Math.atan2(vertex.z, vertex.x) * 14) * 0.07 * fold;
    position.setXYZ(
      index,
      vertex.x * scale,
      vertex.y,
      vertex.z * scale * (0.72 + 0.2 * fold)
    );
  }
  geometry.computeVertexNormals();
  return geometry;
}

/** 台座に立つ石像。 */
function statueGeometry() {
  const parts: BufferGeometry[] = [
    robeGeometry(),
    new SphereGeometry(0.21, 40, 28).scale(0.92, 1.18, 1).translate(0, 2.35, 0),
    new SphereGeometry(0.11, 24, 16).translate(0, 2.42, -0.22),
  ];
  for (const side of [-1, 1]) {
    const shoulder = new Vector3(side * 0.36, 1.84, 0);
    const elbow = new Vector3(side * 0.48, 1.42, 0.08);
    const hand = new Vector3(side * 0.05, 1.5, 0.36);
    parts.push(limb(shoulder, elbow, 0.1), limb(elbow, hand, 0.08));
  }
  return mergeGeometries(parts).translate(0, PEDESTAL, 0);
}

/** 各点の「消えやすさ」を返す GLSL。本体と影の両方のシェーダーに差し込む。 */
const dissolveChunk = /* glsl */ `
  ${glslSimplex}
  uniform float uThreshold;
  uniform float uEdge;
  uniform float uScale;
  uniform float uRise;
  varying vec3 vObj;
  float dissolveValue() {
    // fBm の値は中央に集まるので、広げてから 0〜1 に収める
    float n = clamp(fbm3(vObj * uScale, 4) * 1.5 + 0.5, 0.0, 1.0);
    if (uRise > 0.5) {
      n = clamp(vObj.y / ${HEIGHT.toFixed(2)} * 0.8 + n * 0.2, 0.0, 1.0);
    }
    // 最小値を縁の幅にそろえ、しきい値 0 で縁が光らないようにする
    return mix(uEdge, 0.999, n);
  }
`;

/** 1 周のうち、消えていく・消えたまま・戻る・元のまま、の順に進む。 */
function cycle(t: number) {
  const phase = fract(t);
  if (phase < 0.5) {
    return phase / 0.5;
  }
  if (phase < 0.58) {
    return 1;
  }
  return phase < 0.92 ? 1 - (phase - 0.58) / 0.34 : 0;
}

function describe(params: DemoParams) {
  if (Number(params["edge"]) === 0) {
    return "縁の幅が 0 なので光る帯がなく、しきい値より小さい場所に穴が開くだけになる。";
  }
  return params["mode"] === "rise"
    ? "ノイズに高さを混ぜたので、値の小さい足元から先に消える。境目はノイズの分だけでこぼこになる。"
    : "ノイズの値がしきい値より小さい場所を描かない。しきい値のすぐ上の帯を光らせると、燃える縁になる。";
}

export const demo: DemoModule = {
  alt: "石像がノイズ状に燃え落ちて消えていくディゾルブのデモ。表面の各点にノイズの値を持たせ、しきい値より小さい部分を描かずに切り抜く。しきい値のすぐ上の細い帯を光らせると、燃えて消える縁になる。高さを混ぜると、足元から頭へ順に消える。",
  camera: { position: [2.6, 2.1, 4.7], target: [0, 1.45, 0] },
  bloom: { strength: 0.6, radius: 0.5, threshold: 0.8 },
  controls: [
    {
      type: "select",
      key: "mode",
      label: "消え方",
      value: "noise",
      options: [
        { value: "noise", label: "ノイズのみ" },
        { value: "rise", label: "下から上へ" },
      ],
    },
    { type: "toggle", key: "auto", label: "自動で進める", value: true },
    {
      type: "range",
      key: "progress",
      label: "しきい値",
      min: 0,
      max: 1,
      step: 0.01,
      value: 0.45,
      hint: "動かすと自動の進行が止まります。",
    },
    {
      type: "range",
      key: "edge",
      label: "燃える縁の幅",
      min: 0,
      max: 0.2,
      step: 0.005,
      value: 0.04,
    },
    {
      type: "range",
      key: "scale",
      label: "ノイズの細かさ",
      min: 0.5,
      max: 6,
      step: 0.1,
      value: 2.4,
    },
  ],
  legend: [
    { color: palette.amber, label: "燃える縁（しきい値のすぐ上）" },
    { color: palette.muted, label: "残っている部分" },
  ],
  setup(context) {
    const { scene, params } = context;
    const uniforms = {
      uThreshold: { value: 0 },
      uEdge: { value: 0.04 },
      uScale: { value: 2.4 },
      uRise: { value: 0 },
    };
    /** 頂点の元の位置を渡し、しきい値より小さい画素を捨てる。 */
    const cut: MeshStandardMaterial["onBeforeCompile"] = (shader) => {
      Object.assign(shader.uniforms, uniforms);
      shader.vertexShader = shader.vertexShader
        .replace("#include <common>", "#include <common>\nvarying vec3 vObj;")
        .replace(
          "#include <begin_vertex>",
          "#include <begin_vertex>\nvObj = position;"
        );
      shader.fragmentShader = shader.fragmentShader
        .replace("#include <common>", `#include <common>\n${dissolveChunk}`)
        .replace(
          "#include <clipping_planes_fragment>",
          `#include <clipping_planes_fragment>
          float dissolve = dissolveValue();
          if (dissolve < uThreshold) discard;`
        );
    };
    const material = new MeshStandardMaterial({
      color: "#a7a39b",
      roughness: 0.8,
      metalness: 0,
      side: DoubleSide,
    });
    material.onBeforeCompile = (shader, renderer) => {
      cut(shader, renderer);
      shader.fragmentShader = shader.fragmentShader.replace(
        "#include <emissivemap_fragment>",
        `#include <emissivemap_fragment>
        float burn = step(0.001, uEdge) * (1.0 - smoothstep(0.0, max(uEdge, 0.001), dissolve - uThreshold));
        totalEmissiveRadiance += mix(vec3(1.2, 0.25, 0.03), vec3(2.2, 1.2, 0.35), burn * burn) * burn;
        diffuseColor.rgb *= 1.0 - burn * 0.8;`
      );
    };
    material.customProgramCacheKey = () => "dissolve-statue";
    const statue = new Mesh(statueGeometry(), material);
    statue.castShadow = true;
    // 影の描画にも同じ切り抜きを適用する（しないと、消えた部分の影が残る）
    const depthMaterial = new MeshDepthMaterial();
    depthMaterial.onBeforeCompile = cut;
    depthMaterial.customProgramCacheKey = () => "dissolve-depth";
    statue.customDepthMaterial = context.track(depthMaterial);
    scene.add(statue);
    const pedestal = new Mesh(
      new CylinderGeometry(0.82, 0.9, PEDESTAL, 64),
      standard("#4a4742", { roughness: 0.7 })
    );
    pedestal.position.y = PEDESTAL / 2;
    pedestal.receiveShadow = true;
    scene.add(pedestal);

    const graph = hudGraph(context, {
      title: "しきい値の変化",
      xLabel: "時間",
    });
    graph.setSeries([{ fn: cycle, color: palette.amber }]);
    let clock = 0.04;
    let threshold = 0;

    return {
      change(key) {
        if (key === "progress") {
          context.setParam("auto", false);
        } else if (key === "auto" && params["auto"] !== true) {
          // 止めた瞬間の値から、手で動かせるようにする
          context.setParam("progress", Math.round(threshold * 100) / 100);
        }
      },
      update({ dt }) {
        const auto = params["auto"] === true;
        if (auto) {
          clock += dt / CYCLE_SECONDS;
        }
        threshold = auto ? cycle(clock) : Number(params["progress"]);
        uniforms.uThreshold.value = threshold;
        uniforms.uEdge.value = Number(params["edge"]);
        uniforms.uScale.value = Number(params["scale"]);
        uniforms.uRise.value = params["mode"] === "rise" ? 1 : 0;
        statue.rotation.y += dt * 0.2;
        graph.setVisible(auto);
        graph.setMarker(fract(clock));
        context.readout("しきい値", threshold.toFixed(2));
        context.caption(describe(params));
      },
    };
  },
};
