import { Color, CylinderGeometry, Mesh, Vector2, Vector3 } from "three";
import { fixedStep, palette, standard } from "../../kit";
import { fluidScreen, gpuFluid } from "../../fluid2d";
import type { DemoModule, DemoParams } from "../../types";

const WIDTH = 7.4;
const HEIGHT = 4.3;
const CENTER_Y = 2.2;
const STEP = 1 / 60;
const NOTHING = new Color(0, 0, 0);
/** かき混ぜる速さの上限（マス/秒）。すばやく払っても、煙が一度に消し飛ばないようにする。 */
const MAX_STIR = 400;
const CHIMNEYS = [
  { x: 0.2, color: palette.coral },
  { x: 0.5, color: palette.sky },
  { x: 0.8, color: palette.amber },
] as const;

/** 表示ごとの説明。 */
const VIEW_NOTES: Readonly<Record<string, string>> = {
  velocity:
    "矢印は、その場所の流れの向きと速さ。煙の外側でも、押しのけられた空気が回り込んで動いている。",
  pressure:
    "煙の先では、空気が押されて圧力が高い（赤）。渦の中心では低い（青）。この差が流れの向きを変える。",
  curl: "赤は反時計回り、青は時計回りの渦。立ちのぼる煙の左右のふちで、逆向きの渦が生まれる。",
};

const describe = (params: DemoParams) => {
  if (Number(params["iterations"]) === 0) {
    return "圧力投影をしないと、流れは前の空気を押しのけない。煙は渦を巻かず、真上へ伸びるだけになる。";
  }
  if (Number(params["buoyancy"]) === 0) {
    return "浮力がないと、煙は噴き出した勢いだけで進み、速さを失うとその場で丸まる。";
  }
  const note = VIEW_NOTES[String(params["view"])];
  if (note !== undefined) {
    return note;
  }
  return Number(params["vorticity"]) === 0
    ? "渦度閉じ込めをしないと、細かい渦は補間でならされて消え、煙の模様がなめらかになる。"
    : "各マスが流れの速さと煙の濃さを持つ。力を足し、流れに沿って運び、圧力で直すことをくり返す。";
};

export const demo: DemoModule = {
  alt: "格子の上で流体を計算する安定流体法のデモ。3 つの煙突から色の違う煙が立ちのぼり、渦を巻きながら混ざり合う。各マスは流れの速さと煙の濃さを持ち、毎ステップ、力を足し、流れに沿って運び（移流）、流れが湧き出したり吸い込まれたりしないよう速度を直す（圧力投影）。煙の中をドラッグすると、指でかき混ぜるように流れを起こせる。",
  camera: {
    position: [0, CENTER_Y, 6.3],
    target: [0, CENTER_Y, 0],
    orbit: false,
  },
  studio: { floor: false },
  controls: [
    {
      type: "select",
      key: "view",
      label: "表示",
      value: "dye",
      options: [
        { value: "dye", label: "煙" },
        { value: "velocity", label: "速度（矢印）" },
        { value: "pressure", label: "圧力" },
        { value: "curl", label: "渦の回転" },
      ],
    },
    {
      type: "range",
      key: "iterations",
      label: "圧力の反復回数",
      min: 0,
      max: 60,
      step: 1,
      value: 25,
      hint: "0 にすると、圧力投影をしません。",
    },
    {
      type: "range",
      key: "vorticity",
      label: "渦度閉じ込め",
      min: 0,
      max: 30,
      step: 1,
      value: 8,
    },
    {
      type: "range",
      key: "buoyancy",
      label: "浮力",
      min: 0,
      max: 300,
      step: 10,
      value: 140,
      hint: "煙の濃さに比例して、上向きの力を足します。",
    },
    { type: "toggle", key: "emit", label: "煙突から煙を出す", value: true },
    { type: "button", key: "clear", label: "煙を消す" },
  ],
  legend: [
    {
      color: palette.coral,
      label: "圧力が高い",
      when: [{ key: "view", is: ["pressure"] }],
    },
    {
      color: palette.coral,
      label: "反時計回りの渦",
      when: [{ key: "view", is: ["curl"] }],
    },
    {
      color: palette.sky,
      label: "圧力が低い",
      when: [{ key: "view", is: ["pressure"] }],
    },
    {
      color: palette.sky,
      label: "時計回りの渦",
      when: [{ key: "view", is: ["curl"] }],
    },
  ],
  hint: "煙の中をドラッグすると、かき混ぜられます。",
  setup(context) {
    const { scene, params, pointer } = context;
    const fluid = gpuFluid(context, {
      simWidth: 224,
      dyeWidth: 896,
      aspect: WIDTH / HEIGHT,
      openTop: true,
    });
    const display = fluidScreen(context, fluid, {
      width: WIDTH,
      height: HEIGHT,
      position: [0, CENTER_Y, 0],
      arrows: 34,
      full: { speed: 110, pressure: 70, curl: 45 },
    });
    const bottom = CENTER_Y - HEIGHT / 2;
    for (const { x } of CHIMNEYS) {
      const chimney = new Mesh(
        new CylinderGeometry(0.13, 0.17, 0.42, 32),
        standard("#8d857a", { roughness: 0.9 })
      );
      chimney.position.set((x - 0.5) * WIDTH, bottom + 0.02, 0.18);
      scene.add(chimney);
    }

    const smoke = CHIMNEYS.map(({ x, color }) => ({
      x,
      puff: new Color(color).multiplyScalar(0.2),
    }));
    let time = 0;
    const advance = () => {
      time += STEP;
      if (params["emit"] === true) {
        for (const [index, { x, puff }] of smoke.entries()) {
          // 噴き出す向きをゆっくり揺らして、左右が対称になりすぎないようにする
          const sway = Math.sin(time * 1.1 + index * 2.1) * 26;
          fluid.splat({
            x,
            y: 0.075,
            velocity: [sway, 85],
            color: puff,
            radius: 0.026,
          });
        }
      }
      fluid.step({
        dt: STEP,
        pressureIterations: Number(params["iterations"]),
        vorticity: Number(params["vorticity"]),
        buoyancy: Number(params["buoyancy"]),
        velocityDissipation: 0.1,
        dyeDissipation: 0.18,
      });
    };
    const run = fixedStep(STEP, 3);

    const point = new Vector3();
    const flick = new Vector2();
    let last: { x: number; y: number } | null = null;
    /** ドラッグした所の流れを、指の動く速さにそろえる。 */
    const stir = (dt: number) => {
      const hit = pointer.down
        ? context.pointerOnPlane(
            { normal: [0, 0, 1], origin: [0, CENTER_Y, 0] },
            point
          )
        : null;
      const now = hit
        ? { x: hit.x / WIDTH + 0.5, y: (hit.y - CENTER_Y) / HEIGHT + 0.5 }
        : null;
      if (now && last && (now.x !== last.x || now.y !== last.y)) {
        flick
          .set(now.x - last.x, now.y - last.y)
          .multiply(fluid.simSize)
          .divideScalar(dt)
          .clampLength(0, MAX_STIR);
        fluid.splat({
          x: now.x,
          y: now.y,
          velocity: [flick.x, flick.y],
          color: NOTHING,
          radius: 0.05,
        });
      }
      last = now;
    };

    // 開いたときに、もう立ちのぼっているところから始める
    for (let k = 0; k < 150; k++) {
      advance();
    }

    return {
      action(key) {
        if (key === "clear") {
          fluid.clear();
        }
      },
      update({ dt }) {
        if (dt > 0) {
          stir(dt);
          run(dt, advance);
        }
        display.show(String(params["view"]));
        context.readout("速度の格子", `${fluid.simSize.x}×${fluid.simSize.y}`);
        context.readout("煙の格子", `${fluid.dyeSize.x}×${fluid.dyeSize.y}`);
        context.caption(describe(params));
      },
    };
  },
};
