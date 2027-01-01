import { Color, Vector3 } from "three";
import { clamp, fixedStep, palette, polyline, TAU } from "../../kit";
import {
  LIQUID_LOOKS,
  liquidView,
  SPEED_COLORS,
  stirringRod,
} from "../../liquid";
import { SphWater } from "../../sph-water";
import type { DemoModule, DemoParams } from "../../types";

const WIDTH = 3.6;
const HEIGHT = 1.8;
const SPACING = 0.04;
const RADIUS = SPACING * 2.4;
const ORIGIN = new Vector3(-WIDTH / 2, 0, 0);
const COLUMN = { width: 1.2, height: 1.5 };
const STEP = 1 / 120;
/** ダムを崩してから、次に崩すまでの秒数。 */
const CYCLE = 9;
/** 粘り気のつまみを端まで上げたときの、速度をそろえる速さ（1/秒）。 */
const MAX_VISCOSITY = 300;
/** これより弱いと、水の重さで目に見えて縮む。 */
const WEAK_PRESSURE = 25;
const STICKY = 0.6;

const describe = (params: DemoParams) => {
  if (params["color"] === "neighbors") {
    return "黄色の円の中にいる粒子だけを、近いほど重く数える。その合計が、中心の粒子の密度になる。";
  }
  if (params["near"] !== true) {
    return "ごく近い粒子どうしの反発がないと、粒子が重なって固まり、水のかさが減る。";
  }
  if (Number(params["stiffness"]) < WEAK_PRESSURE) {
    return "圧力が弱いと、水は自分の重さで縮む。底ほど混み合い、弾むように揺れる。";
  }
  if (Number(params["viscosity"]) > STICKY) {
    return "近くの粒子と速度を強くそろえるので、はちみつのようにゆっくり広がる。";
  }
  return "粒子は、周りが基準より混んでいれば押しのけ合い、すいていれば引き寄せ合う。それだけで水面ができる。";
};

export const demo: DemoModule = {
  alt: "水槽の左に積んだ水の柱が崩れ、棒にぶつかってしぶきを上げ、壁で跳ね返って平らな水面に落ち着くまでを、SPH（平滑化粒子流体力学）で計算するデモ。水は約 1,100 個の粒子でできている。各粒子は、決まった範囲にいる粒子を近いほど重く数えて自分の密度を求め、混みすぎていれば周りを押しのける。棒はドラッグで動かせる。",
  camera: { position: [0.6, 1.6, 4.3], target: [0, 0.8, 0], fov: 34 },
  controls: [
    { type: "button", key: "dam", label: "ダムを崩す" },
    { type: "toggle", key: "loop", label: "自動でくり返す", value: true },
    {
      type: "range",
      key: "stiffness",
      label: "圧力の強さ",
      min: 5,
      max: 80,
      step: 1,
      value: 60,
    },
    {
      type: "toggle",
      key: "near",
      label: "近距離の反発（粒の固まり防止）",
      value: true,
    },
    {
      type: "range",
      key: "viscosity",
      label: "粘り気",
      min: 0,
      max: 1,
      step: 0.05,
      value: 0.1,
    },
    {
      type: "select",
      key: "look",
      label: "表示",
      value: "both",
      options: LIQUID_LOOKS,
    },
    {
      type: "select",
      key: "color",
      label: "粒子の色",
      value: "speed",
      options: [
        { value: "speed", label: "速さ" },
        { value: "density", label: "密度（混み具合）" },
        { value: "neighbors", label: "1 つの粒子の近傍" },
      ],
    },
  ],
  legend: [
    {
      color: SPEED_COLORS[0],
      label: "遅い",
      when: [{ key: "color", is: ["speed"] }],
    },
    {
      color: SPEED_COLORS[0],
      label: "すいている",
      when: [{ key: "color", is: ["density"] }],
    },
    {
      color: SPEED_COLORS[1],
      label: "速い",
      when: [{ key: "color", is: ["speed"] }],
    },
    {
      color: SPEED_COLORS[1],
      label: "混んでいる",
      when: [{ key: "color", is: ["density"] }],
    },
    {
      color: palette.amber,
      label: "近傍（近いほど明るい）",
      when: [{ key: "color", is: ["neighbors"] }],
    },
    { color: palette.coral, label: "動かせる棒" },
  ],
  hint: "棒をドラッグすると、水をかき混ぜられます。",
  setup(context) {
    const { scene, params } = context;
    const water = new SphWater({
      width: WIDTH,
      height: HEIGHT,
      radius: RADIUS,
      spacing: SPACING,
      capacity: 1300,
    });
    const view = liquidView(context, {
      origin: ORIGIN,
      width: WIDTH,
      height: HEIGHT,
      spacing: SPACING,
      capacity: water.capacity,
    });
    const rod = stirringRod(context, {
      origin: ORIGIN,
      width: WIDTH,
      height: HEIGHT,
      radius: 0.17,
      x: 2.35,
      y: 0.24,
      onDrag: () => context.setParam("loop", false),
    });

    // 追いかける 1 粒と、密度を数える範囲
    const ring = polyline(
      Array.from({ length: 49 }, (_, k) => {
        const angle = (k / 48) * TAU;
        return new Vector3(Math.cos(angle), Math.sin(angle), 0).multiplyScalar(
          RADIUS
        );
      }),
      palette.amber,
      { width: 2.5 }
    );
    ring.material.depthTest = false;
    ring.renderOrder = 5;
    scene.add(ring);

    let clock = 0;
    // 水の柱の中ほどにいる粒子
    const perRow = Math.ceil(COLUMN.width / SPACING);
    const middleRow = Math.floor(COLUMN.height / SPACING / 2);
    const tracked = middleRow * perRow + Math.floor(perRow * 0.6);
    const dam = () => {
      water.fillColumn(COLUMN.width, COLUMN.height);
      clock = 0;
    };
    const advance = () => {
      clock += STEP;
      if (clock > CYCLE && params["loop"] === true) {
        dam();
      }
      rod.move(STEP);
      water.step(
        STEP,
        {
          stiffness: Number(params["stiffness"]),
          nearRepulsion: params["near"] === true,
          viscosity: MAX_VISCOSITY * Number(params["viscosity"]) ** 3,
        },
        rod.rod
      );
    };
    dam();
    // 開いた瞬間に、水が棒へ向かって崩れ出しているところから始める
    for (let k = 0; k < 50; k++) {
      advance();
    }
    const run = fixedStep(STEP, 5);

    const sparse = new Color(SPEED_COLORS[0]);
    const dense = new Color(SPEED_COLORS[1]);
    const near = new Color(palette.amber);
    const paintDensity = (i: number, out: Color) => {
      const ratio = (water.density[i] ?? 0) / water.restDensity;
      out.copy(sparse).lerp(dense, clamp((ratio - 0.6) / 0.9));
    };
    const paintNeighbors = (i: number, out: Color) => {
      const r = Math.hypot(
        (water.x[i] ?? 0) - (water.x[tracked] ?? 0),
        (water.y[i] ?? 0) - (water.y[tracked] ?? 0)
      );
      out.copy(sparse).multiplyScalar(0.45);
      if (r < RADIUS) {
        out.lerp(near, 0.25 + 0.75 * (1 - r / RADIUS) ** 2);
      }
    };
    const painters: Record<string, typeof paintDensity> = {
      density: paintDensity,
      neighbors: paintNeighbors,
    };

    return {
      action(key) {
        if (key === "dam") {
          dam();
        }
      },
      change(key, value) {
        if (key === "color" && value === "neighbors") {
          context.setParam("look", "particles");
        }
      },
      update({ dt }) {
        run(dt, advance);
        rod.sync(dt);
        const color = String(params["color"]);
        const showsNeighbors = color === "neighbors";
        view.show(water, String(params["look"]), painters[color]);
        ring.visible = showsNeighbors;
        ring.position.set(
          ORIGIN.x + (water.x[tracked] ?? 0),
          ORIGIN.y + (water.y[tracked] ?? 0),
          view.depthOf(tracked)
        );
        context.readout("粒子", `${water.count}`);
        context.readout(
          "水の中の密度 / 基準",
          `${Math.round(water.innerDensity() * 100)}%`
        );
        context.caption(describe(params));
      },
    };
  },
};
