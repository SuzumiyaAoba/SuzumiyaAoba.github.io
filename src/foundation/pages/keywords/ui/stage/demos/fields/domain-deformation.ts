import { Vector3 } from "three";
import { marker, palette, polyline } from "../../kit";
import { glslSdf, raymarchWorld } from "../../raymarch";
import type { DemoModule, DemoParams, Vec3 } from "../../types";

const modes = { twist: 0, bend: 1, wobble: 2 } as const;
type Mode = keyof typeof modes;
const isMode = (value: unknown): value is Mode =>
  typeof value === "string" && Object.hasOwn(modes, value);

/** ねじり・曲げの強さ 1 での、1 m あたりの回転（ラジアン）。 */
const TWIST = 2.2;
const BEND = 0.9;

type Layout = {
  /** 元の形の半分の大きさ。 */
  half: Vec3;
  /** 変形して描く形の中心。 */
  drawn: Vec3;
  /** 変形前の形を置く中心。 */
  source: Vec3;
  /** 描く側の空間に引く、まっすぐな線の両端（中心からの位置）。 */
  line: readonly [Vec3, Vec3];
  /** ラベルを置く、それぞれの中心からの高さ。 */
  drawnLabel: number;
  sourceLabel: number;
};

const layouts: Record<Mode, Layout> = {
  twist: {
    half: [0.55, 1.4, 0.55],
    drawn: [-1.35, 1.45, 0],
    source: [1.35, 1.45, 0],
    line: [
      [0.3, -1.4, 0.78],
      [0.3, 1.4, 0.78],
    ],
    drawnLabel: 1.75,
    sourceLabel: 1.75,
  },
  bend: {
    half: [1.55, 0.16, 0.4],
    drawn: [0, 1.5, 0],
    source: [0, 2.6, 0],
    line: [
      [-1, 0.32, 0.42],
      [1, 0.32, 0.42],
    ],
    drawnLabel: -0.62,
    sourceLabel: -0.36,
  },
  wobble: {
    half: [0.75, 0.9, 0.75],
    drawn: [-1.35, 0.95, 0],
    source: [1.35, 0.95, 0],
    line: [
      [0.2, -0.9, 0.95],
      [0.2, 0.95, 0.95],
    ],
    drawnLabel: 1.3,
    sourceLabel: 1.3,
  },
};

const LINE_SAMPLES = 64;

const glslVec3 = (value: Vec3) =>
  `vec3(${value.map((item) => item.toFixed(3)).join(", ")})`;

/** 描く側の点（中心からの位置）を、元の形の座標へ写す。シェーダーの deform と同じ式。 */
function deform(p: Vector3, mode: Mode, amount: number, time: number) {
  const { x, y, z } = p;
  if (mode === "twist") {
    const angle = amount * TWIST * y;
    const c = Math.cos(angle);
    const s = Math.sin(angle);
    return p.set(c * x + s * z, y, -s * x + c * z);
  }
  if (mode === "bend") {
    const angle = amount * BEND * x;
    const c = Math.cos(angle);
    const s = Math.sin(angle);
    return p.set(c * x - s * y, s * x + c * y, z);
  }
  const h = Math.min(1, Math.max(0, (y + 0.9) / 1.8));
  return p.set(
    x + Math.sin(time * 5 + y * 2.5) * 0.28 * amount * h * h,
    y * (1 + 0.12 * amount * Math.sin(time * 7)),
    z + Math.cos(time * 4.3 + y * 2) * 0.2 * amount * h * h
  );
}

/** 座標の変化で、距離がどれだけ大きく出るかの上限。 */
function stretch(mode: Mode, amount: number) {
  if (mode === "twist") {
    // 高さが 1 変わるごとに、軸からいちばん遠い角が横へずれる量。そのずれ（せん断）で最も伸びる向きの倍率を返す
    const [x, , z] = layouts.twist.half;
    const shear = amount * TWIST * Math.hypot(x, z);
    return (shear + Math.hypot(shear, 2)) / 2;
  }
  if (mode === "bend") {
    return 1 + amount * BEND * layouts.bend.half[0];
  }
  return 1 + amount * 0.9;
}

const captions: Record<Mode, string> = {
  twist:
    "描く点を、高さに比例した角度だけ回してから箱の距離を測る。まっすぐな線は、元の座標ではらせんになる。",
  bend: "描く点を、横位置に比例した角度だけ回してから板の距離を測る。板は下へ弓なりに曲がって見える。",
  wobble:
    "描く点を、時間と高さで決まる量だけずらしてから箱の距離を測る。箱のほうは動いていない。",
};

function describe(params: DemoParams, mode: Mode, amount: number) {
  return params["safe"] !== true && amount > 0.5
    ? "測った値が本当の距離より大きいまま進むので、光線が表面を飛び越え、欠けやちぎれが出る。"
    : captions[mode];
}

export const demo: DemoModule = {
  alt: "形そのものではなく、形を評価する座標を変形させる座標変形のデモ。変形して描いた形と、変形していない元の形を並べている。高さに応じて座標を回すとねじれた塔に、横位置に応じて回すと曲がった板に、時間で揺らすと震えるゼリーになる。描く側のまっすぐな線が、元の形の座標では曲線に写ることも示す。",
  camera: { position: [1.7, 2.9, 6.6], target: [0, 1.4, 0] },
  studio: { floor: false },
  controls: [
    {
      type: "select",
      key: "mode",
      label: "変形",
      value: "twist",
      options: [
        { value: "twist", label: "ねじり（Twist）" },
        { value: "bend", label: "曲げ（Bend）" },
        { value: "wobble", label: "揺れ（Wobble）" },
      ],
    },
    {
      type: "range",
      key: "amount",
      label: "変形の強さ",
      min: 0,
      max: 1,
      step: 0.01,
      value: 0.55,
    },
    {
      type: "toggle",
      key: "animate",
      label: "強さを自動で変える",
      value: true,
    },
    {
      type: "toggle",
      key: "safe",
      label: "歩幅を縮めて安全に進む",
      value: true,
      hint: "オフにして強く変形すると、光線が表面を飛び越えて欠けやちぎれが出ます。",
    },
    {
      type: "toggle",
      key: "line",
      label: "点の写り先を表示",
      value: true,
    },
  ],
  legend: [
    {
      color: palette.amber,
      label: "描く点 p と、写した先 T(p)",
      when: [{ key: "line", is: [true] }],
    },
  ],
  setup(context) {
    const { scene, params } = context;
    const uniforms = {
      uTime: { value: 0 },
      uMode: { value: 0 },
      uAmount: { value: 0.55 },
      uDrawn: { value: new Vector3() },
      uSource: { value: new Vector3() },
    };
    const world = raymarchWorld(context, {
      uniforms,
      steps: 220,
      shadowOffset: 0.02,
      functions: /* glsl */ `
        ${glslSdf}
        // 変形：描く点 p を、元の形の座標に写す
        vec3 deform(vec3 p) {
          if (uMode < 0.5) {
            p.xz = rot2(uAmount * ${TWIST.toFixed(2)} * p.y) * p.xz;
            return p;
          }
          if (uMode < 1.5) {
            p.xy = rot2(-uAmount * ${BEND.toFixed(2)} * p.x) * p.xy;
            return p;
          }
          vec3 q = p;
          float h = clamp((p.y + 0.9) / 1.8, 0.0, 1.0);
          q.x += sin(uTime * 5.0 + p.y * 2.5) * 0.28 * uAmount * h * h;
          q.z += cos(uTime * 4.3 + p.y * 2.0) * 0.2 * uAmount * h * h;
          q.y *= 1.0 + 0.12 * uAmount * sin(uTime * 7.0);
          return q;
        }
        // 元の形
        float shape(vec3 q) {
          if (uMode < 0.5) {
            float body = sdRoundBox(q, ${glslVec3(layouts.twist.half)}, 0.05);
            // 階ごとの溝
            float groove = abs(fract(q.y * 2.5) - 0.5) / 2.5 - 0.02;
            return max(body, -max(groove, -(max(abs(q.x), abs(q.z)) - 0.5)));
          }
          if (uMode < 1.5) return sdRoundBox(q, ${glslVec3(layouts.bend.half)}, 0.05);
          return sdRoundBox(q, ${glslVec3(layouts.wobble.half)}, 0.25);
        }
        float map(vec3 p) {
          return min(shape(deform(p - uDrawn)), shape(p - uSource));
        }
        vec4 surface(vec3 p, vec3 n) {
          bool drawn = shape(deform(p - uDrawn)) < shape(p - uSource);
          // 格子の模様も元の形の座標で描く。変形した側では、模様ごと歪む
          vec3 q = drawn ? deform(p - uDrawn) : p - uSource;
          vec3 g = abs(fract(q * 4.0) - 0.5);
          float line = 1.0 - smoothstep(0.0, 0.06, min(min(g.x, g.y), g.z) - 0.02);
          vec3 tone = uMode < 0.5 ? vec3(0.42, 0.62, 0.95) : uMode < 1.5 ? vec3(0.95, 0.66, 0.3) : vec3(0.4, 0.9, 0.6);
          if (!drawn) tone = vec3(0.52, 0.5, 0.47);
          return vec4(mix(tone, vec3(0.95), line * 0.55), uMode > 1.5 ? 0.15 : 0.45);
        }
      `,
    });

    const straight = polyline([], palette.amber, { width: 2.4 });
    const mapped = polyline([], palette.amber, { width: 2.4 });
    const from = marker(palette.amber, 0.07);
    const to = marker(palette.amber, 0.07);
    const drawnLabel = context.label("変形して描いた形", { short: "変形後" });
    const sourceLabel = context.label("元の形（距離を測る座標）", {
      tone: "muted",
      short: "元の形",
    });
    scene.add(straight, mapped, from, to, drawnLabel, sourceLabel);

    let time = 0;
    let wave = 0;
    let shown = 0;

    const place = (layout: Layout) => {
      uniforms.uDrawn.value.set(...layout.drawn);
      uniforms.uSource.value.set(...layout.source);
      drawnLabel.position.set(...layout.drawn);
      drawnLabel.position.y += layout.drawnLabel;
      sourceLabel.position.set(...layout.source);
      sourceLabel.position.y += layout.sourceLabel;
    };

    const drawLine = (mode: Mode, amount: number) => {
      const layout = layouts[mode];
      const [start, end] = layout.line;
      const drawn = new Vector3(...layout.drawn);
      const source = new Vector3(...layout.source);
      const at = (t: number) =>
        new Vector3(...start).lerp(new Vector3(...end), t);
      straight.setPoints([at(0).add(drawn), at(1).add(drawn)]);
      mapped.setPoints(
        Array.from({ length: LINE_SAMPLES + 1 }, (_, index) =>
          deform(at(index / LINE_SAMPLES), mode, amount, time).add(source)
        )
      );
      const t = 0.5 - 0.5 * Math.cos(time * 0.7);
      from.position.copy(at(t)).add(drawn);
      to.position.copy(deform(at(t), mode, amount, time)).add(source);
    };

    return {
      change(key) {
        if (key === "amount") {
          context.setParam("animate", false);
        }
        if (key === "animate" && params["animate"] !== true) {
          context.setParam("amount", Math.round(shown * 100) / 100);
        }
      },
      update({ dt }) {
        time += dt;
        const mode: Mode = isMode(params["mode"]) ? params["mode"] : "twist";
        const animated = params["animate"] === true;
        wave += animated ? dt : 0;
        const amount = animated
          ? 0.5 - 0.5 * Math.cos(wave * 0.8 + 0.9)
          : Number(params["amount"]);
        shown = amount;
        place(layouts[mode]);
        uniforms.uMode.value = modes[mode];
        uniforms.uAmount.value = amount;
        uniforms.uTime.value = time;
        const scale = params["safe"] === true ? 1 / stretch(mode, amount) : 1;
        const stepScale = world.uniforms["uStepScale"];
        if (stepScale) {
          stepScale.value = scale;
        }
        drawLine(mode, amount);
        for (const item of [straight, mapped, from, to]) {
          item.visible = params["line"] === true;
        }
        context.readout("変形の強さ", amount.toFixed(2));
        context.readout("歩幅の倍率", scale.toFixed(2));
        context.caption(describe(params, mode, amount));
      },
    };
  },
};
