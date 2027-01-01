import { Vector3 } from "three";
import { arrowheadGeometry, crowd } from "../../agents";
import { glslSimplex } from "../../glsl";
import { palette, segments } from "../../kit";
import { distanceSection, glslSdf, raymarchWorld } from "../../raymarch";
import { gradient, sdBox, sdSphere } from "../../sdf";
import type { DemoModule, DemoParams } from "../../types";

const methods = { central: 0, tetra: 1, forward: 2 } as const;
type Method = keyof typeof methods;
const isMethod = (value: unknown): value is Method =>
  typeof value === "string" && Object.hasOwn(methods, value);

const samples: Record<Method, number> = { central: 6, tetra: 4, forward: 4 };
const views: Record<string, number> = { shade: 0, normal: 1, error: 2 };

const GRID_X = 17;
const GRID_Y = 8;
/** 法線のずれを色にするときの、いちばん明るい色にあたる角度（度）。 */
const ERROR_LIMIT = 10;
/** ずれの基準にする中心差分の幅。 */
const REFERENCE_EPSILON = 0.0005;

const formatLength = (metres: number) => {
  const [value, unit] =
    metres < 0.001 ? [metres * 1e6, "μm"] : [metres * 1000, "mm"];
  return `${Number(value.toPrecision(2))} ${unit}`;
};

/** 断面の矢印用に CPU で評価する形（床を含み、細かい凹凸は含まない）。 */
const baseField = (x: number, y: number, z: number) =>
  Math.min(
    sdBox(x + 0.95, y - 0.66, z, 0.52, 0.52, 0.52) - 0.12,
    sdSphere(x - 0.72, y - 0.8, z, 0.78),
    y
  );

const baseGlsl = /* glsl */ `
  ${glslSdf}
  ${glslSimplex}
  float baseShape(vec3 p) {
    return min(sdRoundBox(p - vec3(-0.95, 0.66, 0.0), vec3(0.64), 0.12), sdSphere(p - vec3(0.72, 0.8, 0.0), 0.78));
  }
`;

function describe(params: DemoParams, epsilon: number) {
  if (params["section"] === true) {
    return "断面に勾配を矢印で描いた。外側の矢印は、最も近い表面からまっすぐ遠ざかる向きになる。";
  }
  if (params["view"] === "error") {
    return "幅 0.5 mm の中心差分を基準に、法線のずれを色で示した。明るいほどずれが大きい。";
  }
  if (params["view"] === "normal") {
    return "法線の x・y・z を赤・緑・青に割り当てた。同じ向きの面は同じ色になる。";
  }
  if (epsilon > 0.05) {
    return "ε が大きいと、広い範囲をならした傾きになり、細かい凹凸の陰影が消える。";
  }
  if (epsilon < 0.0000008) {
    return "ε が小さすぎると、距離の差が浮動小数点の誤差に埋もれ、法線がばらついて表面がざらつく。";
  }
  return "表面の近くの数点で距離を測り、その差から、距離が最も速く増える向き（法線）を求める。";
}

export const demo: DemoModule = {
  alt: "距離場の値の変化（勾配）から表面の向き（法線）を求めるデモ。細かな凹凸を付けた石の箱と球を、中心差分・四面体・前進差分の 3 つの方法と、差分を取る幅 ε を変えて陰影付けする。断面には各点の勾配を矢印で描いており、外側の矢印は最も近い表面からまっすぐ遠ざかる向きを指す。",
  camera: { position: [0.7, 1.9, 4.7], target: [0, 0.8, 0] },
  studio: { floor: false },
  controls: [
    {
      type: "select",
      key: "method",
      label: "差分の取り方",
      value: "tetra",
      options: [
        { value: "central", label: "中心差分（6 回）" },
        { value: "tetra", label: "四面体（4 回）" },
        { value: "forward", label: "前進差分（4 回）" },
      ],
    },
    {
      type: "range",
      key: "epsilon",
      label: "差分の幅 ε（対数）",
      min: -7,
      max: -0.7,
      step: 0.05,
      value: -2.6,
      format: (value) => formatLength(10 ** value),
      hint: "小さすぎると数値誤差でざらつき、大きすぎると細かい凹凸が消えます。",
    },
    {
      type: "select",
      key: "view",
      label: "表示",
      value: "shade",
      options: [
        { value: "shade", label: "陰影" },
        { value: "normal", label: "法線を色で" },
        { value: "error", label: "法線のずれ" },
      ],
    },
    {
      type: "toggle",
      key: "section",
      label: "断面と勾配の矢印",
      value: false,
      hint: "断面では、細かい凹凸を除いた形と床までの距離を描きます。",
    },
    {
      type: "range",
      key: "detail",
      label: "表面の細かい凹凸",
      min: 0,
      max: 1,
      step: 0.05,
      value: 0.6,
    },
  ],
  legend: [
    {
      color: palette.lime,
      label: "勾配（外側）",
      when: [{ key: "section", is: [true] }],
    },
    {
      color: palette.sky,
      label: "勾配（内側）",
      when: [{ key: "section", is: [true] }],
    },
  ],
  setup(context) {
    const { scene, params } = context;
    const uniforms = {
      uEps: { value: 0.0025 },
      uMethod: { value: 1 },
      uView: { value: 0 },
      uCut: { value: 0 },
      uDetail: { value: 0.6 },
    };
    raymarchWorld(context, {
      uniforms,
      customNormal: true,
      emission: true,
      stepScale: 0.8,
      steps: 180,
      functions: /* glsl */ `
        ${baseGlsl}
        float shape(vec3 p) {
          float d = baseShape(p);
          // 凹凸は表面の近くだけで計算する
          if (uDetail > 0.0 && d < 0.1) d += uDetail * 0.035 * fbm3(p * 6.0, 3);
          return d;
        }
        float map(vec3 p) {
          float d = shape(p);
          return uCut > 0.5 ? max(d, p.z + 0.006) : d;
        }
        vec3 centralNormal(vec3 p, float e) {
          return normalize(vec3(
            map(p + vec3(e, 0, 0)) - map(p - vec3(e, 0, 0)),
            map(p + vec3(0, e, 0)) - map(p - vec3(0, e, 0)),
            map(p + vec3(0, 0, e)) - map(p - vec3(0, 0, e))));
        }
        vec3 customNormal(vec3 p) {
          float e = uEps;
          if (uMethod < 0.5) return centralNormal(p, e);
          if (uMethod < 1.5) {
            const vec2 k = vec2(1.0, -1.0);
            return normalize(
              k.xyy * map(p + k.xyy * e) + k.yyx * map(p + k.yyx * e) +
              k.yxy * map(p + k.yxy * e) + k.xxx * map(p + k.xxx * e));
          }
          float c = map(p);
          return normalize(vec3(map(p + vec3(e, 0, 0)) - c, map(p + vec3(0, e, 0)) - c, map(p + vec3(0, 0, e)) - c));
        }
        vec4 surface(vec3 p, vec3 n) {
          if (uView > 0.5) return vec4(0.0, 0.0, 0.0, 1.0);
          return vec4(0.76, 0.72, 0.66, 0.6);
        }
        vec3 emission(vec3 p, vec3 n) {
          if (uView < 0.5) return vec3(0.0);
          if (uView < 1.5) return n * 0.5 + 0.5;
          float angle = degrees(acos(clamp(dot(n, centralNormal(p, ${REFERENCE_EPSILON})), -1.0, 1.0)));
          float x = clamp(angle / ${ERROR_LIMIT.toFixed(1)}, 0.0, 1.0);
          vec3 low = mix(vec3(0.16, 0.15, 0.22), vec3(0.96, 0.45, 0.42), smoothstep(0.0, 0.5, x));
          return mix(low, vec3(1.0, 0.92, 0.6), smoothstep(0.5, 1.0, x));
        }
      `,
    });

    const section = distanceSection({
      width: 5.6,
      height: 2.6,
      spacing: 0.15,
      functions: /* glsl */ `
        ${baseGlsl}
        float sectionDistance(vec3 p) { return min(baseShape(vec3(p.xy, 0.0)), p.y); }
      `,
    });
    section.position.set(0, 1.3, 0.004);
    scene.add(section);

    const heads = crowd(GRID_X * GRID_Y, "#ffffff", {
      geometry: arrowheadGeometry(0.09, 0.05),
      emissive: 0.1,
    });
    const outside = segments([], palette.lime, { width: 1.6 });
    const inside = segments([], palette.sky, { width: 1.6 });
    scene.add(heads, outside, inside);
    const point = new Vector3();
    const direction = new Vector3();
    const outsidePoints: Vector3[] = [];
    const insidePoints: Vector3[] = [];
    for (let j = 0; j < GRID_Y; j++) {
      for (let i = 0; i < GRID_X; i++) {
        const index = j * GRID_X + i;
        point.set(
          -2.4 + (i / (GRID_X - 1)) * 4.8,
          0.1 + (j / (GRID_Y - 1)) * 2.1,
          0.02
        );
        gradient(baseField, point, direction);
        direction.z = 0;
        direction.normalize();
        const tip = point.clone().addScaledVector(direction, 0.16);
        const isInside = baseField(point.x, point.y, 0) < 0;
        (isInside ? insidePoints : outsidePoints).push(point.clone(), tip);
        heads.set(index, tip, direction, 1);
        heads.paint(index, isInside ? palette.sky : palette.lime);
      }
    }
    heads.commit();
    outside.setPoints(outsidePoints);
    inside.setPoints(insidePoints);

    return {
      update() {
        const method: Method = isMethod(params["method"])
          ? params["method"]
          : "tetra";
        const epsilon = 10 ** Number(params["epsilon"]);
        const showSection = params["section"] === true;
        const showsError = params["view"] === "error" && !showSection;
        uniforms.uMethod.value = methods[method];
        uniforms.uEps.value = epsilon;
        uniforms.uView.value = views[String(params["view"])] ?? 0;
        uniforms.uDetail.value = showSection ? 0 : Number(params["detail"]);
        uniforms.uCut.value = showSection ? 1 : 0;
        for (const item of [section, heads, outside, inside]) {
          item.visible = showSection;
        }
        context.readout("1 画素あたりの距離評価", `${samples[method]} 回`);
        context.readout("差分の幅 ε", formatLength(epsilon));
        context.readout(
          "ずれの色",
          showsError ? `暗 0° 〜 明 ${ERROR_LIMIT}°` : ""
        );
        context.caption(describe(params, epsilon));
      },
    };
  },
};
