import { Color, CylinderGeometry, Mesh } from "three";
import { fixedStep, palette, standard } from "../../kit";
import { fluidScreen, gpuFluid } from "../../fluid2d";
import type { DemoModule, DemoParams } from "../../types";
import { historyGraph } from "../../widgets";

const WIDTH = 3.5;
const HEIGHT = 4.3;
const GAP = 0.2;
const CENTER_Y = 2.2;
const STEP = 1 / 60;
const GRID_WIDTH = 96;
/** 足す力が強すぎるとみなす境目。 */
const TOO_STRONG = 28;
const SMOKE = new Color("#cfc6b8").multiplyScalar(0.2);

const describe = (params: DemoParams) => {
  const strength = Number(params["strength"]);
  if (strength === 0) {
    return "強さが 0 なので、左右は同じ計算になる。細かい渦は補間でならされ、煙はなめらかな帯になる。";
  }
  if (strength > TOO_STRONG) {
    return "足す力が強すぎると、煙の形と関係のない細かい渦が全体に広がり、流れが暴れて見える。";
  }
  return params["view"] === "curl"
    ? "赤は反時計回り、青は時計回り。右では、細かく強い渦が左より多く残っている。"
    : "同じ煙と同じ揺れを左右に与えている。右は渦のある所で回転を強めるので、細かく巻きながらのぼる。";
};

export const demo: DemoModule = {
  alt: "同じ煙を、渦度閉じ込めなし（左）とあり（右）で比べるデモ。格子で流体を計算すると、細かな渦は補間でならされて消え、煙がなめらかな帯になって立ちのぼる。右では、渦がある所で回転をさらに強める力を足すので、同じ粗い格子でも、煙が細かく巻きながら立ちのぼる。",
  camera: {
    position: [0, CENTER_Y + 0.1, 6.6],
    target: [0, CENTER_Y + 0.1, 0],
    orbit: false,
  },
  studio: { floor: false },
  controls: [
    {
      type: "range",
      key: "strength",
      label: "渦度閉じ込めの強さ（右）",
      min: 0,
      max: 40,
      step: 1,
      value: 16,
    },
    {
      type: "select",
      key: "view",
      label: "表示",
      value: "dye",
      options: [
        { value: "dye", label: "煙" },
        { value: "curl", label: "渦の回転" },
      ],
    },
    { type: "button", key: "clear", label: "煙を消す" },
  ],
  legend: [
    { color: palette.coral, label: "反時計回りの渦" },
    { color: palette.sky, label: "時計回りの渦" },
  ],
  setup(context) {
    const { scene, params } = context;
    const tanks = [-1, 1].map((side) => {
      const x = (side * (WIDTH + GAP)) / 2;
      const fluid = gpuFluid(context, {
        simWidth: GRID_WIDTH,
        dyeWidth: 448,
        aspect: WIDTH / HEIGHT,
        openTop: true,
      });
      const display = fluidScreen(context, fluid, {
        width: WIDTH,
        height: HEIGHT,
        position: [x, CENTER_Y, 0],
        arrows: 18,
        full: { speed: 90, pressure: 300, curl: 45 },
      });
      const chimney = new Mesh(
        new CylinderGeometry(0.15, 0.2, 0.42, 32),
        standard("#8d857a", { roughness: 0.9 })
      );
      chimney.position.set(x, CENTER_Y - HEIGHT / 2 + 0.02, 0.18);
      const label = context.label(
        side < 0 ? "渦度閉じ込めなし" : "渦度閉じ込めあり",
        { tone: "strong" }
      );
      label.position.set(x, CENTER_Y + HEIGHT / 2 + 0.2, 0);
      scene.add(chimney, label);
      return { fluid, display, side, meter: fluid.vortexMeter() };
    });
    const graph = historyGraph(context, {
      title: "渦の強さ（渦度の大きさ）",
      min: 0,
      max: 16,
      seconds: 8,
      series: [
        { color: palette.muted, label: "なし" },
        { color: palette.amber, label: "あり" },
      ],
    });

    let time = 0;
    let measured = false;
    const advance = () => {
      time += STEP;
      // 両方に、まったく同じ煙と揺れを与える
      const sway = Math.sin(time * 0.9) * 14 + Math.sin(time * 2.3) * 7;
      for (const { fluid, side } of tanks) {
        fluid.splat({
          x: 0.5,
          y: 0.08,
          velocity: [sway, 48],
          color: SMOKE,
          radius: 0.034,
        });
        fluid.step({
          dt: STEP,
          pressureIterations: 25,
          vorticity: side > 0 ? Number(params["strength"]) : 0,
          buoyancy: 75,
          velocityDissipation: 0.1,
          dyeDissipation: 0.15,
        });
      }
    };
    const run = fixedStep(STEP, 3);
    for (let k = 0; k < 160; k++) {
      advance();
    }

    return {
      action(key) {
        if (key === "clear") {
          for (const { fluid } of tanks) {
            fluid.clear();
          }
        }
      },
      update({ dt }) {
        run(dt, advance);
        for (const { display, meter } of tanks) {
          display.show(String(params["view"]));
          void meter.measure();
        }
        // 最初の計測が GPU から戻るまでは、グラフを描き始めない
        const strengths = tanks.map(({ meter }) => meter.strength);
        measured ||= strengths.every((strength) => strength > 0);
        if (measured) {
          graph.push(strengths, dt);
        }
        const { simSize } = tanks[0]?.fluid ?? { simSize: { x: 0, y: 0 } };
        context.readout("格子", `${simSize.x}×${simSize.y}`);
        context.caption(describe(params));
      },
    };
  },
};
