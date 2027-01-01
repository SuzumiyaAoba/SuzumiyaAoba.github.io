import {
  BoxGeometry,
  CylinderGeometry,
  Group,
  Mesh,
  RingGeometry,
  TorusGeometry,
  Vector3,
} from "three";
import { drone } from "../../drone";
import { flagstones } from "../../flagstones";
import { part, plantField, solidProp } from "../../flora";
import { arrow, clamp, palette, standard } from "../../kit";
import { meadow } from "../../meadow";
import { historyGraph } from "../../widgets";
import type { DemoModule } from "../../types";

const GRAVITY = 9.8;
const MASS = 1;
const MAX_THRUST = 15;
/** 着地しているときの機体の高さ。 */
const FLOOR = 0.2;
const SUBSTEPS = 6;
/** 突風の強さ（N）と、吹く時間（秒）。 */
const GUST = 12;
const GUST_SECONDS = 0.3;

/** 目盛りの柱の位置と高さ（m）。 */
const POLE = { x: -1.75, height: 5 };
/** 力の矢印の長さ（1 N あたりの m）と、機体の右に並べる位置。 */
const FORCE_SCALE = 0.07;
/** これより小さい力（N）は、矢印を描かない。 */
const MIN_FORCE = 0.4;
const TERMS = [
  { name: "P", color: palette.amber, x: 1.25 },
  { name: "I", color: palette.lime, x: 1.6 },
  { name: "D", color: palette.violet, x: 1.95 },
] as const;

const TREES = [
  [-5.6, -3.6, 2.6],
  [-3.7, -4.6, 2],
  [5.4, -4.4, 2.4],
  [3.4, -5, 1.7],
] as const;

/** いまのゲインで起こることを、釣り合いと安定性の条件から選んで説明する。 */
function describe(kp: number, ki: number, kd: number, goal: number) {
  const sag = (MASS * GRAVITY) / Math.max(kp, 1e-6);
  if (ki === 0 && sag >= goal - FLOOR) {
    return "釣り合う高さが床より低いので、床まで沈んで浮き上がれない。Kp を上げるか、Ki を足す。";
  }
  if (ki === 0 && kd === 0) {
    return "P だけ：誤差に比例した力は「ばね」と同じ。減速させる力がないので、上下に揺れ続ける。";
  }
  if (ki === 0) {
    return `P + D：揺れは収まるが、重力を支える推力を誤差から作るため、目標の約 ${sag.toFixed(2)} m 下で釣り合う。`;
  }
  // 特性方程式 s³ + Kd s² + Kp s + Ki = 0 が安定になる条件（ラウス・フルビッツ、質量 1）
  if (kp * kd <= ki) {
    return "Ki が Kp × Kd 以上：積み上げた推力が効きすぎて、揺れが収まらずに大きくなる。";
  }
  return `P + I + D：積み上げた I 項が重力分の推力を受け持ち、約 ${(kp / ki).toFixed(1)} 秒の時定数で誤差が 0 に近づく。`;
}

/** 0.5 m ごとに赤と白を塗り分けた、測量用の柱。 */
function measuringPole() {
  const band = 0.5;
  return solidProp([
    part(
      new CylinderGeometry(0.2, 0.24, 0.08, 12).translate(0, 0.04, 0),
      "#5a5f69"
    ),
    ...Array.from({ length: POLE.height / band }, (_, index) =>
      part(
        new CylinderGeometry(0.045, 0.045, band, 10).translate(
          0,
          (index + 0.5) * band,
          0
        ),
        index % 2 === 0 ? "#e8e2d6" : "#b8443a"
      )
    ),
  ]);
}

/** 白い輪と H の印を描いた離着陸場。 */
function helipad() {
  const paint = standard("#e8e2d6", { roughness: 0.9 });
  const ring = new Mesh(
    new RingGeometry(0.92, 1.04, 56).rotateX(-Math.PI / 2),
    paint
  );
  const bars = [
    new BoxGeometry(0.12, 0.004, 0.8).translate(-0.26, 0, 0),
    new BoxGeometry(0.12, 0.004, 0.8).translate(0.26, 0, 0),
    new BoxGeometry(0.42, 0.004, 0.12),
  ].map((geometry) => new Mesh(geometry, paint));
  const marks = new Group().add(ring, ...bars);
  for (const mark of marks.children) {
    mark.receiveShadow = true;
  }
  marks.position.y = 0.012;
  const pad = new Group().add(flagstones(4.8, 3.6, { tile: 0.6 }), marks);
  pad.position.y = 0.04;
  return pad;
}

export const demo: DemoModule = {
  alt: "離着陸場の上で、目標の高さの輪に合わせて浮こうとするドローン。比例（P）だけでは上下に揺れ続け、微分（D）を加えると揺れが収まるが、重力のせいで輪より少し下で止まる。積分（I）を加えるとその誤差も消える。機体の横の矢印は 3 つの項が出す推力、グラフは高さの変化。",
  camera: { position: [2.6, 3.4, 8], target: [0.55, 2.2, 0] },
  studio: { floor: false },
  controls: [
    {
      type: "range",
      key: "kp",
      label: "Kp（比例）",
      min: 0,
      max: 60,
      step: 0.5,
      value: 20,
    },
    {
      type: "range",
      key: "kd",
      label: "Kd（微分）",
      min: 0,
      max: 15,
      step: 0.1,
      value: 5,
    },
    {
      type: "range",
      key: "ki",
      label: "Ki（積分）",
      min: 0,
      max: 30,
      step: 0.5,
      value: 0,
    },
    {
      type: "select",
      key: "target",
      label: "目標の高さ",
      value: "2.5",
      options: [
        { value: "1.5", label: "1.5 m" },
        { value: "2.5", label: "2.5 m" },
        { value: "3.5", label: "3.5 m" },
      ],
    },
    { type: "button", key: "gust", label: "下向きの突風" },
  ],
  legend: [
    { color: palette.coral, label: "目標の高さ" },
    { color: palette.cyan, label: "実際の高さ" },
    { color: palette.amber, label: "P の推力" },
    { color: palette.lime, label: "I の推力" },
    { color: palette.violet, label: "D の推力" },
  ],
  setup(context) {
    const { scene, params } = context;
    const craft = drone({ core: palette.cyan });
    craft.scale.setScalar(1.25);
    const trees = plantField("broadleaf", TREES.length);
    for (const [x, z, height] of TREES) {
      trees.plant(new Vector3(x, 0, z), height, x * 3);
    }
    trees.commit();
    const pole = measuringPole();
    pole.position.set(POLE.x, 0, 0);
    const hoop = new Mesh(
      new TorusGeometry(1.05, 0.025, 8, 72).rotateX(Math.PI / 2),
      standard(palette.coral, { emissive: 0.7 })
    );
    scene.add(meadow(14, 11), helipad(), trees, pole, craft, hoop);
    for (let meter = 1; meter <= POLE.height; meter++) {
      const label = context.label(`${meter} m`, {
        tone: "muted",
        color: palette.muted,
      });
      label.position.set(POLE.x - 0.45, meter, 0);
      scene.add(label);
    }
    const terms = TERMS.map(({ name, color, x }) => {
      const shaft = arrow(color, { radius: 0.035 });
      const label = context.label(name, { color, short: "" });
      scene.add(shaft, label);
      return { shaft, label, x };
    });

    const graph = historyGraph(context, {
      title: "高さ（m、直近 5 秒）",
      min: 0,
      max: 5,
      seconds: 5,
      series: [{ color: palette.coral, dashed: true }, { color: palette.cyan }],
    });
    let height = FLOOR;
    let velocity = 0;
    let integral = 0;
    let thrust = 0;
    let gust = 0;

    const advance = (h: number, goal: number) => {
      const kp = Number(params["kp"]);
      const kd = Number(params["kd"]);
      const ki = Number(params["ki"]);
      const error = goal - height;
      // D 項は誤差ではなく測定値（高さ）の変化から取る。目標を切り替えても推力が跳ねない
      const wanted = kp * error + ki * integral - kd * velocity;
      thrust = clamp(wanted, 0, MAX_THRUST);
      // 推力が上限や 0 に張り付いている間は、張り付きを強める向きの積み上げを止める
      const isStuck =
        wanted !== thrust && Math.sign(error) === Math.sign(wanted - thrust);
      if (ki === 0) {
        integral = 0;
      } else if (!isStuck) {
        integral += error * h;
      }
      const push = gust > 0 ? GUST : 0;
      velocity += ((thrust - push) / MASS - GRAVITY) * h;
      height += velocity * h;
      if (height < FLOOR) {
        height = FLOOR;
        velocity = Math.max(0, velocity);
      }
    };

    /** 3 つの項が出す推力を、機体の右に矢印で並べる。 */
    const drawTerms = (forces: readonly number[]) => {
      for (const [index, { shaft, label, x }] of terms.entries()) {
        const length = clamp(forces[index] ?? 0, -MAX_THRUST, MAX_THRUST);
        shaft.visible = Math.abs(length) > MIN_FORCE;
        shaft.set(
          new Vector3(x, height, 0),
          new Vector3(0, length * FORCE_SCALE, 0)
        );
        label.position.set(x, height - Math.sign(length || 1) * 0.2, 0);
      }
    };

    return {
      action(key) {
        if (key === "gust") {
          gust = GUST_SECONDS;
        }
      },
      update({ dt, time }) {
        const kp = Number(params["kp"]);
        const kd = Number(params["kd"]);
        const ki = Number(params["ki"]);
        const goal = Number(params["target"]);
        const steps = dt > 0 ? SUBSTEPS : 0;
        for (let step = 0; step < steps; step++) {
          advance(dt / SUBSTEPS, goal);
        }
        gust = Math.max(0, gust - dt);
        craft.position.set(0, height, 0);
        craft.rotation.z = Math.sin(time * 1.3) * 0.02;
        craft.spin(dt * (6 + thrust * 1.6));
        hoop.position.y = goal;
        const error = goal - height;
        drawTerms([kp * error, ki * integral, -kd * velocity]);
        graph.push([goal, height], dt);
        context.readout("誤差 e", `${error.toFixed(3)} m`);
        context.readout(
          "推力",
          `${thrust.toFixed(1)} N（重力 ${(MASS * GRAVITY).toFixed(1)} N）`
        );
        context.caption(describe(kp, ki, kd, goal));
      },
    };
  },
};
