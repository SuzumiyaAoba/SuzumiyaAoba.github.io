import { Color, Vector3 } from "three";
import { fixedStep, palette, TAU } from "../../kit";
import { liquidView } from "../../liquid";
import { PicFluid } from "../../pic2d";
import type { Transfer } from "../../pic2d";
import type { DemoContext, DemoModule, DemoParams } from "../../types";
import { historyGraph } from "../../widgets";

const SIZE = 1.6;
const GAP = 0.2;
const STEP = 1 / 60;
/** 渦の中心での回る速さ（rad/s）。外へ行くほど遅くし、壁ぎわで 0 にする。 */
const SPIN = 5;
/** 最初の並びを塗り分ける扇形の数。 */
const SECTORS = 10;
/** 始めから、自動でやり直すまでの秒数。 */
const CYCLE = { spin: 14, dam: 7 } as const;

type SceneKind = keyof typeof CYCLE;

const METHODS: readonly {
  mode: Transfer;
  label: string;
  flip: number;
  color: string;
}[] = [
  { mode: "pic", label: "PIC", flip: 0, color: palette.coral },
  { mode: "flip", label: "FLIP", flip: 0.97, color: palette.amber },
  { mode: "apic", label: "APIC", flip: 0, color: palette.lime },
];

const describe = (params: DemoParams, picRemains: number) => {
  if (params["scene"] === "dam") {
    return "PIC はとろりと崩れて早く静まる。FLIP は勢いが残る代わりに、粒子ごとの速度がばらつく。APIC はどちらも避ける。";
  }
  return picRemains > 0.35
    ? "3 つとも同じ渦から始める。粘り気のない水なら、渦はなかなか弱まらないはず。"
    : "PIC は格子でならすたびに回転を失い、先に止まる。FLIP と APIC は回り続ける。";
};

/** 中心の周りに回る流れ。APIC の粒子には、速度の傾きも同じ流れから渡す。 */
const stir = (fluid: PicFluid) => {
  const center = fluid.cell + SIZE / 2;
  const reach = SIZE / 2;
  for (let i = 0; i < fluid.count; i++) {
    const rx = (fluid.x[i] ?? 0) - center;
    const ry = (fluid.y[i] ?? 0) - center;
    const r = Math.max(1e-6, Math.hypot(rx, ry));
    if (r >= reach) {
      continue;
    }
    const spin = SPIN * (1 - r / reach);
    const fall = -SPIN / reach / r;
    fluid.vx[i] = -ry * spin;
    fluid.vy[i] = rx * spin;
    fluid.affine[4 * i] = -ry * fall * rx;
    fluid.affine[4 * i + 1] = -spin - ry * fall * ry;
    fluid.affine[4 * i + 2] = spin + rx * fall * rx;
    fluid.affine[4 * i + 3] = rx * fall * ry;
  }
};

/** 中心の周りの回転の量（角運動量）。 */
const angularMomentum = (fluid: PicFluid) => {
  const center = fluid.cell + SIZE / 2;
  let sum = 0;
  for (let i = 0; i < fluid.count; i++) {
    const rx = (fluid.x[i] ?? 0) - center;
    const ry = (fluid.y[i] ?? 0) - center;
    sum += rx * (fluid.vy[i] ?? 0) - ry * (fluid.vx[i] ?? 0);
  }
  return sum;
};

const averageSpeed = (fluid: PicFluid) => {
  let sum = 0;
  for (let i = 0; i < fluid.count; i++) {
    sum += Math.hypot(fluid.vx[i] ?? 0, fluid.vy[i] ?? 0);
  }
  return sum / Math.max(1, fluid.count);
};

/** 3 つの方法で同じ場面を計算する、3 つの水槽。 */
function tankRow(context: DemoContext, kind: SceneKind) {
  const cells = kind === "spin" ? 24 : 32;
  const cell = SIZE / cells;
  return METHODS.map((method, index) => {
    const fluid = new PicFluid({
      cellsX: cells + 2,
      cellsY: cells + 2,
      cell,
      capacity: 2000,
      closed: kind === "spin",
    });
    const view = liquidView(context, {
      origin: new Vector3((index - 1) * (SIZE + GAP) - SIZE / 2, 0, 0),
      width: SIZE,
      height: SIZE,
      depth: 0.3,
      spacing: 2 * fluid.radius,
      capacity: fluid.capacity,
      offset: cell,
    });
    const tones = new Uint8Array(fluid.capacity);
    const restart = () => {
      if (kind === "dam") {
        fluid.fill((x, y) => x < SIZE * 0.4 && y < SIZE * 0.7);
      } else {
        fluid.fill(() => true);
        stir(fluid);
      }
      const center = cell + SIZE / 2;
      for (let i = 0; i < fluid.count; i++) {
        const angle = Math.atan2(
          (fluid.y[i] ?? 0) - center,
          (fluid.x[i] ?? 0) - center
        );
        tones[i] = Math.floor((angle / TAU + 0.5) * SECTORS) % 2;
      }
    };
    return { ...method, fluid, view, tones, restart };
  });
}

export const demo: DemoModule = {
  alt: "水で満たした 3 つの水槽に同じ渦を起こし、PIC・FLIP・APIC の 3 つの方法で同時に計算して比べるデモ。水は扇形に塗り分けてあり、回るほど模様が渦に巻き込まれる。PIC は粒子と格子の間で速度を受け渡すたびに回転を失い、数秒で止まる。FLIP と APIC は回り続ける。どれだけ回転が残っているかをグラフで示す。ダムが崩れる場面に切り替えて比べることもできる。",
  camera: {
    position: [0, 0.43, 6.6],
    target: [0, 0.43, 0],
    fov: 27.4,
    orbit: false,
  },
  controls: [
    {
      type: "select",
      key: "scene",
      label: "題材",
      value: "spin",
      options: [
        { value: "spin", label: "水槽の中の渦（無重力）" },
        { value: "dam", label: "ダム崩壊" },
      ],
    },
    { type: "button", key: "reset", label: "はじめからやり直す" },
    {
      type: "select",
      key: "color",
      label: "粒子の色",
      value: "pattern",
      options: [
        { value: "pattern", label: "最初の位置" },
        { value: "speed", label: "速さ" },
      ],
    },
  ],
  legend: METHODS.map(({ label, color }) => ({ label, color })),
  setup(context) {
    const { params, scene } = context;
    const rows = {
      spin: tankRow(context, "spin"),
      dam: tankRow(context, "dam"),
    };
    const labels = METHODS.map(({ label, color }, index) => {
      const tag = context.label(label, { tone: "strong", color });
      tag.position.set((index - 1) * (SIZE + GAP), SIZE + 0.14, 0);
      scene.add(tag);
      return tag;
    });
    const series = METHODS.map(({ label, color }) => ({ label, color }));
    const rotation = historyGraph(context, {
      title: "残っている回転",
      min: 0,
      max: 1.1,
      seconds: 10,
      series,
    });
    const speed = historyGraph(context, {
      title: "粒子の平均の速さ（m/s）",
      min: 0,
      max: 2,
      seconds: 6,
      series,
    });

    const light = new Color("#9ad4ff");
    const dark = new Color("#1f55b5");
    const currentScene = (): SceneKind =>
      params["scene"] === "dam" ? "dam" : "spin";
    let clock = 0;
    let startRotation = 1;
    const restart = () => {
      clock = 0;
      const kind = currentScene();
      for (const tank of rows[kind]) {
        tank.restart();
      }
      const [first] = rows[kind];
      startRotation =
        kind === "spin" && first ? angularMomentum(first.fluid) : 1;
      rotation.clear();
      speed.clear();
      rotation.setVisible(kind === "spin");
      speed.setVisible(kind === "dam");
      for (const tank of rows.spin) {
        tank.view.group.visible = kind === "spin";
      }
      for (const tank of rows.dam) {
        tank.view.group.visible = kind === "dam";
      }
    };
    const advance = () => {
      const kind = currentScene();
      clock += STEP;
      if (clock > CYCLE[kind]) {
        restart();
      }
      for (const tank of rows[kind]) {
        tank.fluid.step({
          dt: STEP,
          gravity: kind === "spin" ? 0 : -9.81,
          mode: tank.mode,
          flipRatio: tank.flip,
          iterations: 40,
          rod: null,
        });
      }
    };
    restart();
    const run = fixedStep(STEP, 3);

    return {
      action(key) {
        if (key === "reset") {
          restart();
        }
      },
      change(key) {
        if (key === "scene") {
          restart();
        }
      },
      update({ dt }) {
        run(dt, advance);
        const kind = currentScene();
        const values = rows[kind].map(({ fluid }) =>
          kind === "spin"
            ? angularMomentum(fluid) / startRotation
            : averageSpeed(fluid)
        );
        (kind === "spin" ? rotation : speed).push(values, dt);
        for (const [index, tank] of rows[kind].entries()) {
          const paint = (i: number, out: Color) =>
            out.copy(tank.tones[i] === 1 ? light : dark);
          tank.view.show(
            tank.fluid,
            kind === "spin" ? "particles" : "both",
            params["color"] === "pattern" ? paint : undefined
          );
          const remains = Math.max(0, Math.round((values[index] ?? 0) * 100));
          labels[index]?.setText(
            kind === "spin" ? `${tank.label} 回転 ${remains}%` : tank.label,
            kind === "spin" ? `${tank.label} ${remains}%` : tank.label
          );
          context.readout(
            `${tank.label} の速度のばらつき`,
            kind === "dam" ? `${tank.fluid.roughness().toFixed(2)} m/s` : ""
          );
        }
        context.caption(describe(params, values[0] ?? 0));
      },
    };
  },
};
