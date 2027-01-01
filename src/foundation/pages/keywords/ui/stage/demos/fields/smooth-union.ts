import { palette } from "../../kit";
import { distanceSection, glslSdf, raymarchWorld } from "../../raymarch";
import type { DemoModule, DemoParams } from "../../types";
import { hudGraph } from "../../widgets";

/** 多項式スムーズ最小値（Inigo Quilez）。h は a 側の重み。 */
const smoothMin = (a: number, b: number, k: number) => {
  if (k <= 1e-4) {
    return Math.min(a, b);
  }
  const h = Math.min(1, Math.max(0, 0.5 + (0.5 * (b - a)) / k));
  return b + (a - b) * h - k * h * (1 - h);
};

/** グラフの横軸（2 つの距離の差）の片側の幅。 */
const GRAPH_HALF = 1.2;

const blobGlsl = /* glsl */ `
  ${glslSdf}
  // 距離（w）と色（rgb）を、同じ重み h で滑らかに合成する
  vec4 blend(vec4 a, vec4 b, float k) {
    if (k < 1e-4) return a.w < b.w ? a : b;
    float h = clamp(0.5 + 0.5 * (b.w - a.w) / k, 0.0, 1.0);
    float d = mix(b.w, a.w, h) - k * h * (1.0 - h);
    return vec4(mix(b.rgb, a.rgb, h), d);
  }
  vec4 slime(vec3 p) {
    float t = uTime;
    vec4 body = vec4(0.25, 0.85, 0.78, sdSphere(p - vec3(-0.55, 0.72, 0.0), 0.72));
    vec4 buddy = vec4(0.96, 0.52, 0.76, sdSphere(p - vec3(0.6 + 0.4 * sin(t * 0.8), 0.62 + 0.14 * sin(t * 1.3), 0.0), 0.5));
    vec4 drop = vec4(0.98, 0.74, 0.32, sdSphere(p - vec3(-0.35, 1.85 + 0.42 * sin(t * 0.9), 0.0), 0.26));
    vec4 arm = vec4(0.25, 0.85, 0.78, sdCapsule(p, vec3(-0.9, 0.9, 0.0), vec3(-1.55, 1.25 + 0.2 * sin(t * 1.7), 0.0), 0.14));
    vec4 d = blend(body, buddy, uK);
    d = blend(d, drop, uK);
    return blend(d, arm, uK);
  }
  // 床とつないだ距離。w が距離、x が塊の側の重み（1 = 塊、0 = 床）
  vec4 grounded(vec3 p, float d) {
    float k = max(uK * 0.8, 1e-4) * uFloorBlend;
    if (k < 1e-4) return vec4(1.0, 0.0, 0.0, d);
    float h = clamp(0.5 + 0.5 * (p.y - d) / k, 0.0, 1.0);
    return vec4(h, 0.0, 0.0, mix(p.y, d, h) - k * h * (1.0 - h));
  }
  float jelly(vec3 p) { return grounded(p, slime(p).w).w; }
`;

function describe(params: DemoParams, k: number) {
  if (k < 0.01) {
    return "ふつうの min では、2 つの形の境目に鋭い谷（折れ目）ができる。";
  }
  if (params["section"] === true) {
    return "継ぎ目の近くでは等距離線の間隔が広がる。合成した値は、本当の距離より小さめになっている。";
  }
  return "2 つの距離の差が k より小さい範囲で、距離を混ぜてから少し引く。引いた分だけ継ぎ目に肉が付く。";
}

export const demo: DemoModule = {
  alt: "スライムのような柔らかい塊が、互いに近づくと滑らかにくっつくスムーズユニオンのデモ。ふつうの和（min）では接合部に鋭い谷ができるが、smooth min を使うと、合成の幅 k の範囲で距離が滑らかに混ざり、丸みのある継ぎ目になる。色も同じ重みで混ぜている。",
  camera: { position: [0.4, 1.8, 5.1], target: [-0.1, 1.05, 0] },
  studio: { floor: false },
  controls: [
    {
      type: "range",
      key: "k",
      label: "合成の幅 k",
      min: 0,
      max: 1.2,
      step: 0.01,
      value: 0.45,
      format: (value) => `${value.toFixed(2)} m`,
      hint: "0 にすると、ふつうの min（和）になります。",
    },
    {
      type: "toggle",
      key: "floor",
      label: "床ともなめらかにつなぐ",
      value: true,
    },
    {
      type: "toggle",
      key: "section",
      label: "断面の等距離線を表示",
      value: false,
    },
    { type: "toggle", key: "move", label: "動かす", value: true },
  ],
  setup(context) {
    const { scene, params } = context;
    const uniforms = {
      uTime: { value: 0 },
      uK: { value: 0.45 },
      uFloorBlend: { value: 1 },
      uCut: { value: 0 },
    };
    raymarchWorld(context, {
      uniforms,
      stepScale: 0.85,
      functions: /* glsl */ `
        ${blobGlsl}
        float map(vec3 p) {
          float d = jelly(p);
          return uCut > 0.5 ? max(d, p.z + 0.006) : d;
        }
        vec4 surface(vec3 p, vec3 n) {
          vec4 body = slime(p);
          // 床に溶け込む部分は、色もつやも床へ近づける
          float weight = grounded(p, body.w).x;
          vec3 ground = floorAlbedo(p, length(cameraPosition - p));
          return vec4(mix(ground, body.rgb, weight), mix(0.9, 0.18, weight));
        }
      `,
    });
    const section = distanceSection({
      width: 5.6,
      height: 3.2,
      spacing: 0.1,
      uniforms,
      functions: /* glsl */ `
        ${blobGlsl}
        float sectionDistance(vec3 p) { return jelly(vec3(p.xy, 0.0)); }
      `,
    });
    section.position.set(-0.1, 1.5, 0.004);
    scene.add(section);

    const graph = hudGraph(context, {
      title: "合成した距離（横軸：dA − dB、中央が 0）",
      min: -GRAPH_HALF,
      max: 0.1,
    });
    const drawGraph = (k: number) => {
      const difference = (t: number) => (t * 2 - 1) * GRAPH_HALF;
      graph.setSeries([
        {
          fn: (t) => Math.min(difference(t), 0),
          color: palette.cyan,
          label: "min",
          dashed: true,
        },
        {
          fn: (t) => smoothMin(difference(t), 0, k),
          color: palette.amber,
          label: "smooth min",
        },
      ]);
      graph.setMarker(0.5);
    };
    let drawnK = -1;
    let time = 0;

    return {
      update({ dt }) {
        if (params["move"] === true) {
          time += dt;
        }
        const k = Number(params["k"]);
        uniforms.uTime.value = time;
        uniforms.uK.value = k;
        uniforms.uFloorBlend.value = params["floor"] === true ? 1 : 0;
        const showSection = params["section"] === true;
        uniforms.uCut.value = showSection ? 1 : 0;
        section.visible = showSection;
        if (k !== drawnK) {
          drawnK = k;
          drawGraph(k);
        }
        context.readout(
          "min から引く量（最大）",
          `k / 4 = ${(k / 4).toFixed(3)} m`
        );
        context.caption(describe(params, k));
      },
    };
  },
};
