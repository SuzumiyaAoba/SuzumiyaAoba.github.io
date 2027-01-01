import { Quaternion, Vector3 } from "three";
import type { Object3D } from "three";
import { cycleLength } from "../../gait";
import { clamp, palette, polyline, smoothstep } from "../../kit";
import { crouchLegs, mannequin, treadmill, walkPose } from "../../mannequin";
import type { Mannequin } from "../../mannequin";
import type { DemoModule, DemoParams } from "../../types";
import { handle } from "../../widgets";

/** 差分：基準の姿勢（立ち姿勢）から、どの骨がどの軸の周りにどれだけ回るか。 */
type Delta = {
  bone: (man: Mannequin) => Object3D;
  /** 回転ベクトル（軸 × 角度、ラジアン）。 */
  rotation: readonly [number, number, number];
};

const RECOIL: readonly Delta[] = [
  { bone: (m) => m.spine, rotation: [-0.3, 0.22, 0] },
  { bone: (m) => m.chest, rotation: [-0.28, 0.12, 0.1] },
  { bone: (m) => m.head, rotation: [-0.42, 0, 0] },
  { bone: (m) => m.upperArm.L, rotation: [-0.7, 0, 0.55] },
  { bone: (m) => m.upperArm.R, rotation: [-0.7, 0, -0.55] },
];
const FATIGUE: readonly Delta[] = [
  { bone: (m) => m.spine, rotation: [0.28, 0, 0] },
  { bone: (m) => m.chest, rotation: [0.22, 0, 0] },
  { bone: (m) => m.head, rotation: [0.3, 0, 0] },
  { bone: (m) => m.shoulder.L, rotation: [0.1, 0, -0.12] },
  { bone: (m) => m.shoulder.R, rotation: [0.1, 0, 0.12] },
];

function breathing(time: number): readonly Delta[] {
  const breath = Math.sin(time * 2.2);
  return [
    { bone: (m) => m.chest, rotation: [-0.05 * breath, 0, 0] },
    { bone: (m) => m.head, rotation: [0.04 * breath, 0, 0] },
    { bone: (m) => m.shoulder.L, rotation: [0, 0, 0.06 * breath] },
    { bone: (m) => m.shoulder.R, rotation: [0, 0, -0.06 * breath] },
  ];
}

/** 狙う向き：正面との角度の差を、背骨・胸・頭に分ける。 */
const aiming = (yaw: number, pitch: number): readonly Delta[] => [
  { bone: (m) => m.spine, rotation: [pitch * 0.3, yaw * 0.35, 0] },
  { bone: (m) => m.chest, rotation: [pitch * 0.3, yaw * 0.35, 0] },
  { bone: (m) => m.head, rotation: [pitch * 0.4, yaw * 0.3, 0] },
];

const axis = new Vector3();
const weighted = new Quaternion();

/** 差分の角度に重みを掛け、今の姿勢の上に重ねる（骨の局所座標で、右から掛ける）。 */
function applyAdditive(
  man: Mannequin,
  deltas: readonly Delta[],
  weight: number
) {
  for (const { bone, rotation } of deltas) {
    axis.fromArray(rotation);
    const angle = axis.length();
    if (angle > 1e-6) {
      weighted.setFromAxisAngle(axis.divideScalar(angle), angle * weight);
      bone(man).quaternion.multiply(weighted);
    }
  }
}

/** 被弾の重み：すぐに 1 まで上がり、ゆっくり 0 へ戻る。 */
const hitWeight = (elapsed: number) =>
  smoothstep(0, 0.07, elapsed) * (1 - smoothstep(0.1, 0.75, elapsed));

const WALK_RATE = 0.85;

function basePose(man: Mannequin, kind: string, time: number) {
  man.rest();
  if (kind === "walk") {
    walkPose(man, (time * WALK_RATE) % 1);
  } else if (kind === "crouch") {
    crouchLegs(man, 0.34);
    man.spine.rotation.x = 0.35;
    man.head.rotation.x = -0.25;
    for (const side of ["L", "R"] as const) {
      man.upperArm[side].rotation.x = -0.5;
      man.forearm[side].rotation.x = -0.9;
    }
  }
}

function describe(params: DemoParams, isHit: boolean) {
  if (isHit) {
    return "被弾の差分を、重みを 1 から 0 へ下げながら重ねている。脚は基本の動きのまま動き続ける。";
  }
  if (Number(params["breath"]) > 1.5) {
    return "重みを 1 より大きくすると、差分の回転が作ったときより大きくなる。ここでは息切れのように見える。";
  }
  if (Number(params["fatigue"]) > 0.3) {
    return "疲れの差分は、背中を丸めて頭を下げるだけの動かない姿勢。歩きにも、しゃがみにも重ねられる。";
  }
  return "差分は「立ち姿勢から各骨がどれだけ回るか」だけを持つ。基本の動きが変わっても、同じ差分を重ねられる。";
}

const COLUMNS = [
  { x: -1.35, title: "基本の動き", short: "基本", accent: "#7f776c" },
  {
    x: 0,
    title: "差分（立ち姿勢に重ねた形）",
    short: "差分",
    accent: "#c58b2f",
  },
  { x: 1.35, title: "重ねた結果", short: "結果", accent: "#2fa597" },
] as const;

/** 目の位置と、顔の向き。 */
function gazeOf(man: Mannequin) {
  man.root.updateMatrixWorld(true);
  const rotation = man.head.getWorldQuaternion(new Quaternion());
  return {
    eye: man.head
      .getWorldPosition(new Vector3())
      .add(new Vector3(0, 0.13, 0.12).applyQuaternion(rotation)),
    forward: new Vector3(0, 0, 1).applyQuaternion(rotation),
  };
}

const heading = ({ x, z }: Vector3) => Math.atan2(x, z);
const elevation = ({ x, y, z }: Vector3) => Math.atan2(y, Math.hypot(x, z));

export const demo: DemoModule = {
  alt: "基本の動きに差分だけの動きを重ねる、加算アニメーションのデモ。3 体のマネキンが並ぶ。1 体目は歩く・立つ・しゃがむといった基本の動き、2 体目は呼吸・被弾の反動・疲れ・狙う向きの差分だけを立ち姿勢に重ねたもの、3 体目は基本の動きに差分を重ねた結果。どの基本の動きにも同じ差分が重なり、重みで強さが変わる。",
  camera: { position: [0, 1.55, 5], target: [0, 0.98, 0], fov: 34 },
  controls: [
    {
      type: "select",
      key: "base",
      label: "基本の動き",
      value: "walk",
      options: [
        { value: "walk", label: "歩く" },
        { value: "idle", label: "立つ" },
        { value: "crouch", label: "しゃがむ" },
      ],
    },
    { type: "button", key: "hit", label: "被弾させる" },
    {
      type: "range",
      key: "breath",
      label: "呼吸の重み",
      min: 0,
      max: 3,
      step: 0.05,
      value: 1,
    },
    {
      type: "range",
      key: "fatigue",
      label: "疲れの重み",
      min: 0,
      max: 1,
      step: 0.05,
      value: 0,
    },
    {
      type: "range",
      key: "aim",
      label: "狙う向きの重み",
      min: 0,
      max: 1,
      step: 0.05,
      value: 1,
    },
  ],
  legend: [{ color: palette.amber, label: "狙う目標と、顔の向き" }],
  hint: "黄色の球をドラッグすると、狙う向きが変わります。",
  setup(context) {
    const { scene, params } = context;
    const [plain, delta, result] = COLUMNS.map(
      ({ x, title, short, accent }) => {
        const man = mannequin({ accent });
        man.root.position.x = x;
        const belt = treadmill();
        belt.position.x = x;
        context.track(belt);
        const label = context.label(title, { size: "md", short });
        label.position.set(x, 2.05, 0);
        const gaze = polyline([], palette.amber, { width: 2, opacity: 0.75 });
        scene.add(man.root, belt, label, gaze);
        return { man, belt, gaze };
      }
    );
    for (const [x, sign] of [
      [-0.675, "＋"],
      [0.675, "＝"],
    ] as const) {
      const label = context.label(sign, { size: "md", tone: "strong" });
      label.position.set(x, 1.1, 0);
      scene.add(label);
    }
    const target = handle(palette.amber, 0.06);
    target.position.set(1.95, 1.5, 1.2);
    scene.add(target);
    context.draggable(target, {
      normal: [0, 0, 1],
      origin: [0, 0, 1.2],
      clamp: (p) => p.set(clamp(p.x, -0.4, 2.4), clamp(p.y, 0.35, 1.95), p.z),
    });

    let time = 0;
    let hitTime = Number.POSITIVE_INFINITY;

    // 狙う向きを求めるためだけに使う、画面に出さない骨格
    const scratch = mannequin();
    scratch.root.position.x = COLUMNS[2].x;
    /** 基本の動きに重ねたときに顔が目標を向く、左右と上下の角度。重ねてはずれを測り、数回で合わせる。 */
    const solveAim = (base: string) => {
      let yaw = 0;
      let pitch = 0;
      for (let i = 0; i < 4; i++) {
        basePose(scratch, base, time);
        applyAdditive(scratch, aiming(yaw, pitch), 1);
        const { eye, forward } = gazeOf(scratch);
        const to = target.position.clone().sub(eye);
        yaw = clamp(yaw + heading(to) - heading(forward), -1.3, 1.3);
        pitch = clamp(pitch + elevation(forward) - elevation(to), -0.8, 0.8);
      }
      return { yaw, pitch };
    };
    /** 顔の向きを線で示す。長さを省くと、目標までの距離だけ伸ばす。 */
    const drawGaze = (item: typeof plain, weight: number, length?: number) => {
      if (!item) {
        return;
      }
      item.gaze.visible = weight > 0;
      const { eye, forward } = gazeOf(item.man);
      const reach = length ?? eye.distanceTo(target.position);
      item.gaze.setPoints([eye, eye.clone().addScaledVector(forward, reach)]);
    };

    return {
      action(key) {
        if (key === "hit") {
          hitTime = 0;
        }
      },
      update({ dt }) {
        if (!plain || !delta || !result) {
          return;
        }
        time += dt;
        hitTime += dt;
        const base = String(params["base"]);
        basePose(plain.man, base, time);
        delta.man.rest();
        basePose(result.man, base, time);
        for (const { belt } of [plain, result]) {
          belt.advance(base === "walk" ? dt * WALK_RATE * cycleLength() : 0);
        }
        const { yaw, pitch } = solveAim(base);
        const hit = hitWeight(hitTime);
        const layers = [
          {
            name: "呼吸",
            deltas: breathing(time),
            weight: Number(params["breath"]),
          },
          { name: "疲れ", deltas: FATIGUE, weight: Number(params["fatigue"]) },
          {
            name: "狙う向き",
            deltas: aiming(yaw, pitch),
            weight: Number(params["aim"]),
          },
          { name: "被弾", deltas: RECOIL, weight: hit },
        ];
        for (const { deltas, weight } of layers) {
          applyAdditive(delta.man, deltas, weight);
          applyAdditive(result.man, deltas, weight);
        }
        const aim = Number(params["aim"]);
        drawGaze(delta, aim, 0.6);
        drawGaze(result, aim);
        const active = layers.filter(({ weight }) => weight > 0.01);
        context.readout(
          "重ねている差分",
          active.map(({ name }) => name).join("・") || "なし"
        );
        context.caption(describe(params, hit > 0.02));
      },
    };
  },
};
