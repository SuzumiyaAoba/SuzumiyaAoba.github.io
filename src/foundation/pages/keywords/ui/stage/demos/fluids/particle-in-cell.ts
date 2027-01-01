import { Vector3 } from "three";
import { gridOverlay } from "../../grid-overlay";
import { fixedStep, mix, palette } from "../../kit";
import {
  LIQUID_LOOKS,
  liquidView,
  SPEED_COLORS,
  stirringRod,
} from "../../liquid";
import { PicFluid } from "../../pic2d";
import type { DemoModule, DemoParams } from "../../types";

const CELL = 0.045;
/** 水のある範囲のマスの数（外側に 1 マスずつ壁が付く）。 */
const CELLS_X = 80;
const CELLS_Y = 40;
const WIDTH = CELLS_X * CELL;
const HEIGHT = CELLS_Y * CELL;
const ORIGIN = new Vector3(-WIDTH / 2, 0, 0);
const COLUMN = { width: 1.2, height: 1.5 };
const STEP = 1 / 60;
/** ダムを崩してから、次に崩すまでの秒数。 */
const CYCLE = 9;

const describe = (params: DemoParams) => {
  const flip = Number(params["flip"]);
  if (params["grid"] === true) {
    return "粒子の速度をマスの辺に集め、水のあるマス（青）だけで圧力を解く。矢印は、直したあとの格子の速度。";
  }
  if (flip <= 0.05) {
    return "PIC だけ。格子でならした速度をそのまま写すので、細かい動きが消え、とろりと落ち着く。";
  }
  if (flip >= 0.98) {
    return "FLIP だけ。格子で変わった分だけを足すので勢いは残るが、粒子ごとの速度がばらつく。";
  }
  return "格子で変わった分を粒子に足す FLIP に、PIC を少し混ぜ、勢いを残しながらばらつきを抑える。";
};

export const demo: DemoModule = {
  alt: "水槽の左に積んだ水の柱が崩れ、棒にぶつかって跳ね、平らな水面に落ち着くまでを、粒子と格子を組み合わせて計算するデモ。水は約 2,700 個の粒子で運び、速度はいったん格子に集めて、縮まない流れに直してから粒子へ戻す。格子の速度をそのまま写す PIC はとろりと動き、格子で変わった分だけを足す FLIP はしぶきが上がる。棒はドラッグで動かせる。",
  camera: { position: [0.6, 1.6, 4.3], target: [0, 0.8, 0], fov: 34 },
  controls: [
    { type: "button", key: "dam", label: "ダムを崩す" },
    { type: "toggle", key: "loop", label: "自動でくり返す", value: true },
    {
      type: "range",
      key: "flip",
      label: "FLIP の割合",
      min: 0,
      max: 1,
      step: 0.01,
      value: 0.95,
      hint: "0 は PIC だけ、1 は FLIP だけです。",
    },
    {
      type: "toggle",
      key: "grid",
      label: "格子の速度と、水のあるマスを表示",
      value: false,
    },
    {
      type: "select",
      key: "look",
      label: "表示",
      value: "both",
      options: LIQUID_LOOKS,
    },
  ],
  legend: [
    { color: SPEED_COLORS[0], label: "遅い粒子" },
    { color: SPEED_COLORS[1], label: "速い粒子" },
    {
      color: palette.amber,
      label: "格子の速度",
      when: [{ key: "grid", is: [true] }],
    },
    { color: palette.coral, label: "動かせる棒" },
  ],
  hint: "棒をドラッグすると、水をかき混ぜられます。",
  setup(context) {
    const { params } = context;
    const fluid = new PicFluid({
      cellsX: CELLS_X + 2,
      cellsY: CELLS_Y + 2,
      cell: CELL,
      capacity: 3000,
    });
    const view = liquidView(context, {
      origin: ORIGIN,
      width: WIDTH,
      height: HEIGHT,
      spacing: 2 * fluid.radius,
      capacity: fluid.capacity,
      // 計算の座標は、外側の壁 1 マスぶんずれている
      offset: CELL,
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
    const drawGrid = gridOverlay(context, {
      // 水槽の手前の面（奥行き 0.225）のすぐ前に置く
      origin: ORIGIN.clone().setZ(0.23),
      cellsX: CELLS_X,
      cellsY: CELLS_Y,
      cell: CELL,
      sample(i, j, out) {
        const k = (j + 1) * fluid.columns + i + 1;
        out.filled = fluid.hasWater(i + 1, j + 1);
        // 速度はマスの辺にあるので、向かい合う辺の平均をマスの中心の速度とする
        out.vx = mix(fluid.u[k] ?? 0, fluid.u[k + 1] ?? 0, 0.5);
        out.vy = mix(fluid.v[k] ?? 0, fluid.v[k + fluid.columns] ?? 0, 0.5);
      },
    });
    let clock = 0;
    const dam = () => {
      fluid.fill((x, y) => x < COLUMN.width && y < COLUMN.height);
      clock = 0;
    };
    const advance = () => {
      clock += STEP;
      if (clock > CYCLE && params["loop"] === true) {
        dam();
      }
      rod.move(STEP);
      const { x, y, r, vx, vy } = rod.rod;
      fluid.step({
        dt: STEP,
        gravity: -9.81,
        mode: "flip",
        flipRatio: Number(params["flip"]),
        iterations: 50,
        rod: { x: x + CELL, y: y + CELL, r, vx, vy },
      });
    };
    dam();
    // 開いた瞬間に、水が棒へ向かって崩れ出しているところから始める
    for (let k = 0; k < 25; k++) {
      advance();
    }
    const run = fixedStep(STEP, 3);
    let roughness = 0;

    return {
      action(key) {
        if (key === "dam") {
          dam();
        }
      },
      update({ dt }) {
        run(dt, advance);
        rod.sync(dt);
        view.show(fluid, String(params["look"]));
        drawGrid(params["grid"] === true);
        roughness = mix(roughness, fluid.roughness(), 0.1);
        context.readout("粒子", `${fluid.count}`);
        context.readout("格子", `${CELLS_X}×${CELLS_Y}`);
        context.readout("粒子と格子の速度の差", `${roughness.toFixed(2)} m/s`);
        context.caption(describe(params));
      },
    };
  },
};
