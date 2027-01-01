import { Mesh, Quaternion, SphereGeometry, Vector3 } from "three";
import { ANKLE_HEIGHT, LEG } from "../../gait";
import { clamp, palette, polyline, standard } from "../../kit";
import { applyTwoBone, BODY, levelFoot, mannequin } from "../../mannequin";
import type { Mannequin, Side } from "../../mannequin";
import type { DemoModule, DemoParams } from "../../types";
import { handle } from "../../widgets";

const SIDES: readonly Side[] = ["L", "R"];
const sign = (side: Side) => (side === "L" ? 1 : -1);
const ARM = BODY.upperArm + BODY.forearm;
const LEG_LENGTH = LEG.upper + LEG.lower;
const BALL_RADIUS = 0.13;
/** 足の目標（つま先の先に置く球）から足首までの前後の長さ。 */
const TOE_TO_ANKLE = 0.23;
/** 姿勢の限界：背骨の傾き、腰の高さの下限、両足のまん中から腰が外れてよい幅。 */
const MAX_LEAN = (84 * Math.PI) / 180;
const MIN_HIP = 0.44;
const SUPPORT = { side: 0.12, front: 0.1, back: 0.26 } as const;
/** 1 回の反復で、手の足りない分を腰の移動と背骨の傾きに割り振る割合。 */
const HIP_SHARE = 0.4;
const SPINE_SHARE = 0.6;

type Goals = { hands: Record<Side, Vector3>; ankles: Record<Side, Vector3> };

/** 腰の位置と背骨の傾きを、手が目標に届くまで少しずつ直す。 */
class BodySolver {
  /** 立ち姿勢からの腰のずれ。 */
  readonly offset = new Vector3();

  readonly lean = new Quaternion();

  readonly #man: Mannequin;

  readonly #shoulder = new Vector3();

  constructor(man: Mannequin) {
    this.#man = man;
  }

  get leanAngle() {
    return 2 * Math.acos(clamp(Math.abs(this.lean.w)));
  }

  solve(goals: Goals, iterations: number) {
    this.offset.set(0, 0, 0);
    this.lean.identity();
    for (let i = 0; i < iterations; i++) {
      this.apply();
      this.#reach(goals);
      this.#keepFeet(goals);
      this.#keepBalance(goals);
    }
    this.apply();
  }

  /** 求めた腰と背骨を骨格に書き込む。背骨と胸に傾きを分けて、背中を丸める。 */
  apply() {
    const man = this.#man;
    man.hips.position.set(0, BODY.hipHeight, 0).add(this.offset);
    man.spine.quaternion.identity().slerp(this.lean, 0.62);
    man.chest.quaternion.identity().slerp(this.lean, 0.38);
    man.root.updateMatrixWorld(true);
  }

  /** 腕の長さで足りない分を両手で平均し、腰の移動と背骨の傾きに分けて近づける。 */
  #reach({ hands }: Goals) {
    const hips = this.#man.hips.getWorldPosition(new Vector3());
    const lack = new Vector3();
    const arm = new Vector3();
    for (const side of SIDES) {
      this.#man.upperArm[side].getWorldPosition(this.#shoulder);
      const toTarget = hands[side].clone().sub(this.#shoulder);
      const excess = toTarget.length() - ARM * 0.96;
      if (excess > 0) {
        lack.addScaledVector(toTarget.normalize(), excess / SIDES.length);
      }
      arm.addScaledVector(this.#shoulder.sub(hips), 1 / SIDES.length);
    }
    if (lack.lengthSq() < 1e-10) {
      return;
    }
    this.offset.addScaledVector(lack, HIP_SHARE);
    // 腰から肩までを腕木とみて、肩が目標へ近づく向きに背骨を回す
    const turn = new Vector3()
      .crossVectors(arm, lack)
      .multiplyScalar(SPINE_SHARE / arm.lengthSq());
    const angle = turn.length();
    if (angle > 1e-6) {
      this.lean.premultiply(
        new Quaternion().setFromAxisAngle(turn.divideScalar(angle), angle)
      );
      const overshoot = this.leanAngle / MAX_LEAN;
      if (overshoot > 1) {
        this.lean.slerp(new Quaternion(), 1 - 1 / overshoot);
      }
    }
  }

  /** 腰と足首の距離が脚の長さを超えないよう、腰を引き戻す。 */
  #keepFeet({ ankles }: Goals) {
    for (const side of SIDES) {
      const joint = new Vector3(
        sign(side) * BODY.hipWidth,
        BODY.hipHeight - 0.02,
        0
      ).add(this.offset);
      const toFoot = ankles[side].clone().sub(joint);
      const over = toFoot.length() - LEG_LENGTH * 0.985;
      if (over > 0) {
        this.offset.addScaledVector(toFoot.normalize(), over);
      }
    }
  }

  /** しゃがめる深さを守り、体を前へ倒した分だけ腰を後ろへ引いて、両足の上に重心を残す。 */
  #keepBalance({ ankles }: Goals) {
    const centerX = (ankles.L.x + ankles.R.x) / 2;
    const centerZ = (ankles.L.z + ankles.R.z) / 2 + 0.03;
    const back = Math.sin(this.leanAngle) * 0.2;
    this.offset.set(
      clamp(this.offset.x, centerX - SUPPORT.side, centerX + SUPPORT.side),
      clamp(this.offset.y, MIN_HIP - BODY.hipHeight, 0),
      clamp(
        this.offset.z,
        centerZ - SUPPORT.back,
        centerZ + SUPPORT.front - back
      )
    );
  }
}

function describe(params: DemoParams, gap: number) {
  if (params["mode"] === "limbs") {
    return gap > 0.01
      ? "手足の 2 ボーン IK だけでは、腕の長さより遠い所に届かない。赤い点線が、足りない距離。"
      : "ボールが腕の届く範囲にあるので、手足の 2 ボーン IK だけで届いている。";
  }
  if (gap > 0.01) {
    return Number(params["iterations"]) < 4
      ? "反復が足りず、腰と背骨が目標に合う前に打ち切られている。"
      : "腰の深さ・背骨の傾き・重心の限界に達したので、そこで止まっている。";
  }
  return "腕で足りない分だけ腰を近づけて背骨を倒し、足と重心の条件に合わせて引き戻す。これをくり返してから手足を解く。";
}

export const demo: DemoModule = {
  alt: "両手と両足の 4 つの目標に合わせて、全身の姿勢を調整するフルボディ IK のデモ。ボールを低い所や遠くへ動かすと、腕を伸ばすだけでは届かないので、腰を落とし、背中を曲げて手を届かせる。そのあいだ両足は床の目標に着いたまま、膝の曲げ方で腰の高さを受け止める。手足だけを動かす方式に切り替えると、届かない距離が赤い点線で示される。",
  camera: { position: [3.1, 1.2, 1.9], target: [0, 0.78, 0.25], fov: 34 },
  controls: [
    {
      type: "select",
      key: "mode",
      label: "解き方",
      value: "full",
      options: [
        { value: "full", label: "全身（腰と背骨も動かす）" },
        { value: "limbs", label: "手足だけ（2 ボーン IK）" },
      ],
    },
    {
      type: "range",
      key: "iterations",
      label: "反復回数",
      min: 1,
      max: 20,
      step: 1,
      value: 12,
      hint: "腰と背骨を直す回数です。",
    },
    {
      type: "toggle",
      key: "auto",
      label: "ボールを自動で動かす",
      value: true,
    },
  ],
  legend: [
    { color: palette.amber, label: "ボール（両手の目標、ドラッグ）" },
    { color: palette.sky, label: "足の目標（ドラッグ）" },
    { color: palette.coral, label: "届いていない距離" },
  ],
  hint: "ボールと、つま先の青い球をドラッグできます。",
  setup(context) {
    const { scene, params } = context;
    const man = mannequin({ accent: "#3a7fc4" });
    scene.add(man.root);
    const solver = new BodySolver(man);
    const ball = new Mesh(
      new SphereGeometry(BALL_RADIUS, 32, 20),
      standard("#d99a3d", { roughness: 0.45 })
    );
    ball.castShadow = true;
    ball.position.set(0, 0.5, 0.55);
    scene.add(ball);
    context.draggable(ball, {
      normal: [1, 0, 0],
      origin: [0, 0, 0],
      clamp: (p) =>
        p.set(0, clamp(p.y, BALL_RADIUS, 1.95), clamp(p.z, 0.3, 1.25)),
      onDrag: () => context.setParam("auto", false),
    });
    const goals: Goals = {
      hands: { L: new Vector3(), R: new Vector3() },
      ankles: { L: new Vector3(), R: new Vector3() },
    };
    const toes = {
      L: handle(palette.sky, 0.045),
      R: handle(palette.sky, 0.045),
    };
    toes.L.position.set(0.14, 0.05, 0.34);
    toes.R.position.set(-0.14, 0.05, 0.2);
    for (const side of SIDES) {
      scene.add(toes[side]);
      context.draggable(toes[side], {
        normal: [0, 1, 0],
        origin: [0, 0.05, 0],
        clamp: (p) =>
          p.set(
            sign(side) * clamp(sign(side) * p.x, 0.06, 0.4),
            0.05,
            clamp(p.z, -0.15, 0.65)
          ),
      });
    }
    const gaps = SIDES.map(() =>
      polyline([], palette.coral, { width: 3, dashed: true })
    );
    scene.add(...gaps);
    const joint = new Vector3();
    let time = 0;

    const readGoals = () => {
      for (const side of SIDES) {
        goals.hands[side]
          .copy(ball.position)
          .add(new Vector3(sign(side) * (BALL_RADIUS + 0.02), 0.02, 0));
        goals.ankles[side]
          .copy(toes[side].position)
          .add(new Vector3(0, ANKLE_HEIGHT - 0.05, -TOE_TO_ANKLE));
      }
    };
    /** 片側の手足を 2 ボーン IK で目標に合わせ、手の届かなかった距離を返す。 */
    const solveLimbs = (side: Side, index: number) => {
      man.upperArm[side].getWorldPosition(joint);
      const elbow = joint
        .clone()
        .add(new Vector3(sign(side) * 0.45, -0.25, -0.5));
      const arm = applyTwoBone(
        man.upperArm[side],
        man.forearm[side],
        goals.hands[side],
        elbow,
        BODY.upperArm,
        BODY.forearm
      );
      man.upperLeg[side].getWorldPosition(joint);
      const knee = joint.clone().add(new Vector3(sign(side) * 0.18, -0.2, 0.8));
      applyTwoBone(
        man.upperLeg[side],
        man.lowerLeg[side],
        goals.ankles[side],
        knee,
        BODY.upperLeg,
        BODY.lowerLeg
      );
      levelFoot(man.foot[side]);
      const distance = arm.end.distanceTo(goals.hands[side]);
      const line = gaps[index];
      if (line) {
        line.visible = distance > 0.01;
        line.setPoints([arm.end, goals.hands[side].clone()]);
      }
      return distance;
    };

    return {
      update({ dt }) {
        if (params["auto"] === true) {
          time += dt;
          ball.position.set(
            0,
            0.74 - Math.cos(time * 0.55) * 0.58,
            0.55 + Math.sin(time * 0.83) * 0.14
          );
        }
        readGoals();
        man.rest();
        const isFull = params["mode"] === "full";
        if (isFull) {
          solver.solve(goals, Number(params["iterations"]));
        } else {
          man.root.updateMatrixWorld(true);
        }
        const gap = Math.max(
          ...SIDES.map((side, index) => solveLimbs(side, index))
        );
        // 顔はボールのほうへ向ける
        man.neck.getWorldPosition(joint);
        const toBall = ball.position.clone().sub(joint);
        const down = Math.atan2(-toBall.y, Math.max(0.05, toBall.z));
        const trunk = isFull ? solver.leanAngle : 0;
        man.head.rotation.x = clamp(down - trunk, -0.7, 0.6);

        context.readout(
          "腰の移動",
          isFull ? `${(solver.offset.length() * 100).toFixed(0)} cm` : ""
        );
        context.readout(
          "背骨の傾き",
          isFull ? `${((solver.leanAngle * 180) / Math.PI).toFixed(0)}°` : ""
        );
        context.readout("手が届いていない距離", `${(gap * 100).toFixed(1)} cm`);
        context.caption(describe(params, gap));
      },
    };
  },
};
