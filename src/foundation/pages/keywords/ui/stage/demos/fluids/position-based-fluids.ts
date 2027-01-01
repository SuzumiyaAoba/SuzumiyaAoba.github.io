import { Color, Vector3 } from "three";
import { clamp, fixedStep, palette } from "../../kit";
import {
  LIQUID_LOOKS,
  liquidView,
  SPEED_COLORS,
  stirringRod,
} from "../../liquid";
import { PbfWater } from "../../pbf-water";
import type { DemoModule, DemoParams } from "../../types";

const WIDTH = 3.6;
const HEIGHT = 1.8;
const SPACING = 0.04;
const RADIUS = SPACING * 2;
const ORIGIN = new Vector3(-WIDTH / 2, 0, 0);
const COLUMN = { width: 1.2, height: 1.5 };
/** 画面の 1 コマ（1/60 秒）を、分けずに 1 回で進める。 */
const STEP = 1 / 60;
/** ダムを崩してから、次に崩すまでの秒数。 */
const CYCLE = 9;
const FEW_ITERATIONS = 2;

const describe = (params: DemoParams) => {
  if (Number(params["iterations"]) <= FEW_ITERATIONS) {
    return "位置を直す回数が少ないと、混み合いを直しきれない。水が重さで縮み、水面が低くなる。";
  }
  if (params["tension"] !== true) {
    return "人工圧力がないと、しぶきのようにまばらな所で、粒子がくっついて固まりやすい。";
  }
  return "混みすぎた粒子の位置を直接ずらして、どこも同じ密度に戻す。水は縮まず、かさが保たれる。";
};

export const demo: DemoModule = {
  alt: "水槽の左に積んだ水の柱が崩れ、棒にぶつかって跳ね、平らな水面に落ち着くまでを、位置ベース流体（PBF）で計算するデモ。約 1,100 個の粒子に「周りの密度が基準を超えない」という条件を課し、破っている粒子の位置を直接ずらすことをくり返す。くり返す回数を減らすと直しきれず、水が縮んで水面が下がる。棒はドラッグで動かせる。",
  camera: { position: [0.6, 1.6, 4.3], target: [0, 0.8, 0], fov: 34 },
  controls: [
    { type: "button", key: "dam", label: "ダムを崩す" },
    { type: "toggle", key: "loop", label: "自動でくり返す", value: true },
    {
      type: "range",
      key: "iterations",
      label: "密度拘束の反復回数",
      min: 1,
      max: 8,
      step: 1,
      value: 4,
    },
    {
      type: "toggle",
      key: "tension",
      label: "人工圧力（粒の固まり防止）",
      value: true,
    },
    {
      type: "range",
      key: "xsph",
      label: "XSPH 粘性",
      min: 0,
      max: 0.5,
      step: 0.01,
      value: 0.05,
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
    { color: palette.coral, label: "動かせる棒" },
  ],
  hint: "棒をドラッグすると、水をかき混ぜられます。",
  setup(context) {
    const { params } = context;
    const water = new PbfWater({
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
    let clock = 0;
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
          iterations: Number(params["iterations"]),
          artificialPressure: params["tension"] === true,
          viscosity: Number(params["xsph"]),
        },
        rod.rod
      );
    };
    dam();
    // 開いた瞬間に、水が棒へ向かって崩れ出しているところから始める
    for (let k = 0; k < 25; k++) {
      advance();
    }
    const run = fixedStep(STEP, 3);

    const sparse = new Color(SPEED_COLORS[0]);
    const dense = new Color(SPEED_COLORS[1]);
    const paintDensity = (i: number, out: Color) => {
      const ratio = (water.density[i] ?? 0) / water.restDensity;
      out.copy(sparse).lerp(dense, clamp((ratio - 0.7) / 0.6));
    };

    return {
      action(key) {
        if (key === "dam") {
          dam();
        }
      },
      update({ dt }) {
        run(dt, advance);
        rod.sync(dt);
        view.show(
          water,
          String(params["look"]),
          params["color"] === "density" ? paintDensity : undefined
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
