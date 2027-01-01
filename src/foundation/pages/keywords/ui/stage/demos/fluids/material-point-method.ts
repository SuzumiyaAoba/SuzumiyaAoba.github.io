import {
  BoxGeometry,
  Color,
  EdgesGeometry,
  LineBasicMaterial,
  LineSegments,
  Mesh,
  MeshBasicMaterial,
  Vector3,
} from "three";
import { gridOverlay } from "../../grid-overlay";
import { clamp, fixedStep, palette } from "../../kit";
import { LIQUID_LOOKS, liquidView, stirringRod } from "../../liquid";
import type { LiquidMaterial } from "../../liquid";
import { JELLY, MARGIN, MpmSolid, SNOW, WATER } from "../../mpm2d";
import type { DemoModule, DemoParams } from "../../types";

const CELL = 0.045;
const CELLS_X = 78;
const CELLS_Y = 40;
const WIDTH = CELLS_X * CELL;
const HEIGHT = CELLS_Y * CELL;
const DEPTH = 0.45;
const ORIGIN = new Vector3(-WIDTH / 2, 0, 0);
/** 1 つの材料に割り当てる幅。 */
const LANE = WIDTH / 3;
const BLOCK = { width: 0.6, height: 0.54, y: 1.4 };
const ROD = { radius: 0.14, y: 0.46, shift: -0.05 };
const FRAME = 1 / 60;
/** 落としてから、次に落とすまでの秒数。 */
const CYCLE = 6;
const SOFT_JELLY = 25;

const MATERIALS = [
  { kind: WATER, name: "水", color: "#4f9dff" },
  { kind: JELLY, name: "ゼリー", color: "#ff8fba" },
  { kind: SNOW, name: "雪", color: "#e8eef5" },
] as const;

const LOOKS: readonly LiquidMaterial[] = [
  { deep: "#123f86", shallow: "#3f9be0", clouding: 3, gloss: 1 },
  { deep: "#8f2459", shallow: "#ff86b4", clouding: 5, gloss: 0.9 },
  { deep: "#8797ad", shallow: "#f4f7fa", clouding: 40, gloss: 0.12 },
];

const describe = (params: DemoParams) => {
  if (params["grid"] === true) {
    return "粒子の質量と速度を格子に集め、重力と衝突を格子の上で計算してから、粒子へ戻す。";
  }
  if (params["color"] === "strain") {
    return "黄色いほど大きく変形した粒子。ゼリーは離れると元に戻り、雪は変形したまま残る。";
  }
  if (Number(params["jelly"]) <= SOFT_JELLY) {
    return "ゼリーを軟らかくすると、自分の重さでもつぶれ、棒に垂れかかる。";
  }
  if (Number(params["hardening"]) === 0) {
    return "押されても硬くならない雪は、落ちた勢いと自分の重さでつぶれ、かさが大きく減る。";
  }
  return "計算の手順は 3 つとも同じ。変形から力を求める式だけが違い、水は流れ、ゼリーは弾み、雪は積もる。";
};

export const demo: DemoModule = {
  alt: "同じ大きさの水・ゼリー・雪のかたまりを、それぞれ棒の上に落とすデモ。3 つとも MPM（物質点法）という同じ方法で計算し、粒子ごとに変形を覚えている。変形から力を求める式だけを変えると、水は棒をよけて流れ落ち、ゼリーはつぶれてから弾み、雪は割れて積もる。棒はドラッグで動かせる。仕切りを外すと、3 つの材料が同じ水槽の中でぶつかり合う。",
  camera: { position: [0.5, 1.5, 4.3], target: [0, 0.82, 0], fov: 34 },
  controls: [
    { type: "button", key: "drop", label: "落とす" },
    { type: "toggle", key: "loop", label: "自動でくり返す", value: true },
    { type: "toggle", key: "dividers", label: "仕切り", value: true },
    {
      type: "range",
      key: "jelly",
      label: "ゼリーの硬さ（ヤング率）",
      min: 10,
      max: 200,
      step: 5,
      value: 70,
      format: (value) => `${value} kPa`,
    },
    {
      type: "range",
      key: "hardening",
      label: "雪の固まりやすさ",
      min: 0,
      max: 20,
      step: 1,
      value: 10,
      hint: "押し固められた雪が、どれだけ硬くなるかです。",
    },
    {
      type: "select",
      key: "look",
      label: "表示",
      value: "both",
      options: LIQUID_LOOKS.map(({ value, label }) => ({
        value,
        label: label.replace("水面", "表面"),
      })),
    },
    {
      type: "select",
      key: "color",
      label: "粒子の色",
      value: "material",
      options: [
        { value: "material", label: "材料" },
        { value: "strain", label: "変形の大きさ" },
      ],
    },
    {
      type: "toggle",
      key: "grid",
      label: "格子の速度と、材料のあるマスを表示",
      value: false,
    },
  ],
  legend: [
    ...MATERIALS.map(({ name, color }) => ({
      color,
      label: name,
      when: [{ key: "color", is: ["material"] }],
    })),
    {
      color: palette.amber,
      label: "大きな変形",
      when: [{ key: "color", is: ["strain"] }],
    },
    {
      color: palette.amber,
      label: "格子の速度",
      when: [{ key: "grid", is: [true] }],
    },
    { color: palette.coral, label: "動かせる棒" },
  ],
  hint: "棒をドラッグすると、材料を押せます。",
  setup(context) {
    const { scene, params } = context;
    const solid = new MpmSolid({
      columns: CELLS_X + 1 + 2 * MARGIN,
      rows: CELLS_Y + 1 + 2 * MARGIN,
      cell: CELL,
      capacity: 2200,
    });
    /** 計算の座標で、水槽の左下にあたる値。 */
    const offset = MARGIN * CELL;
    const view = liquidView(context, {
      origin: ORIGIN,
      width: WIDTH,
      height: HEIGHT,
      depth: DEPTH,
      spacing: solid.spacing,
      capacity: solid.capacity,
      offset,
      smoothing: 1.6,
      materials: LOOKS,
    });
    const laneCenter = (index: number) => (index + 0.5) * LANE;
    const rods = MATERIALS.map((_, index) =>
      stirringRod(context, {
        origin: ORIGIN,
        width: WIDTH,
        height: HEIGHT,
        depth: DEPTH,
        radius: ROD.radius,
        x: laneCenter(index) + ROD.shift,
        y: ROD.y,
        onDrag: () => context.setParam("loop", false),
      })
    );
    for (const [index, { name, color }] of MATERIALS.entries()) {
      const label = context.label(name, { tone: "strong", color });
      label.position.set(ORIGIN.x + laneCenter(index), HEIGHT + 0.12, 0);
      scene.add(label);
    }

    // 仕切りの板
    const plateGeometry = context.track(new BoxGeometry(0.02, HEIGHT, DEPTH));
    const plates = [1, 2].map((index) => {
      const plate = new Mesh(
        plateGeometry,
        new MeshBasicMaterial({
          color: palette.ink,
          transparent: true,
          opacity: 0.08,
          depthWrite: false,
        })
      );
      plate.add(
        new LineSegments(
          new EdgesGeometry(plateGeometry),
          new LineBasicMaterial({ color: "#8d867c" })
        )
      );
      plate.position.set(ORIGIN.x + index * LANE, HEIGHT / 2, 0);
      scene.add(plate);
      return plate;
    });
    const placeDividers = () => {
      const used = params["dividers"] === true;
      for (const plate of plates) {
        plate.visible = used;
      }
      const column = CELLS_X / 3;
      solid.setDividers(used ? [MARGIN + column, MARGIN + 2 * column] : []);
    };

    const drawGrid = gridOverlay(context, {
      origin: ORIGIN.clone().setZ(DEPTH / 2 + 0.005),
      cellsX: CELLS_X,
      cellsY: CELLS_Y,
      cell: CELL,
      sample(i, j, out) {
        const k = (j + MARGIN) * solid.columns + i + MARGIN;
        out.filled = solid.hasMaterial(i + MARGIN, j + MARGIN);
        out.vx = solid.u[k] ?? 0;
        out.vy = solid.v[k] ?? 0;
      },
    });

    let clock = 0;
    const drop = () => {
      solid.clear();
      for (const [index, { kind }] of MATERIALS.entries()) {
        solid.addBlock(
          kind,
          offset + laneCenter(index),
          offset + BLOCK.y,
          BLOCK.width,
          BLOCK.height
        );
      }
      clock = 0;
    };
    const advance = () => {
      clock += FRAME;
      if (clock > CYCLE && params["loop"] === true) {
        drop();
      }
      const settings = {
        jellyYoung: Number(params["jelly"]) * 1000,
        hardening: Number(params["hardening"]),
      };
      // 硬い材料があるほど細かく刻む
      const steps = Math.ceil(FRAME / solid.stableStep(settings));
      for (const rod of rods) {
        rod.move(FRAME);
      }
      const obstacles = rods.map(({ rod }) => ({
        ...rod,
        x: rod.x + offset,
        y: rod.y + offset,
      }));
      for (let k = 0; k < steps; k++) {
        solid.step(FRAME / steps, settings, obstacles);
      }
    };
    placeDividers();
    drop();
    // 開いた瞬間に、棒に当たる直前から始める
    for (let k = 0; k < 20; k++) {
      advance();
    }
    const run = fixedStep(FRAME, 2);

    const tones = MATERIALS.map(({ color }) => new Color(color));
    const calm = new Color("#26416b");
    const strained = new Color(palette.amber);
    const paintMaterial = (p: number, out: Color) => {
      out.copy(tones[solid.material[p] ?? 0] ?? calm);
    };
    const paintStrain = (p: number, out: Color) => {
      out.copy(calm).lerp(strained, clamp(solid.strain(p) / 0.35));
    };

    return {
      action(key) {
        if (key === "drop") {
          drop();
        }
      },
      change(key, value) {
        if (key === "dividers") {
          placeDividers();
          drop();
        }
        if (key === "jelly" || key === "hardening") {
          drop();
        }
        if (key === "color" && value === "strain") {
          context.setParam("look", "particles");
        }
      },
      update({ dt }) {
        run(dt, advance);
        for (const rod of rods) {
          rod.sync(dt);
        }
        view.show(
          solid,
          String(params["look"]),
          params["color"] === "strain" ? paintStrain : paintMaterial
        );
        drawGrid(params["grid"] === true);
        context.readout("粒子", `${solid.count}`);
        context.readout("格子", `${CELLS_X}×${CELLS_Y}`);
        context.caption(describe(params));
      },
    };
  },
};
