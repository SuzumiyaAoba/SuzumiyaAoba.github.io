import {
  AdditiveBlending,
  CylinderGeometry,
  Group,
  Mesh,
  MeshBasicMaterial,
  RingGeometry,
  SphereGeometry,
  Sprite,
  SpriteMaterial,
  Vector3,
} from "three";
import { ANKLE_HEIGHT, HIP_JOINT_HEIGHT, solveLeg } from "../../gait";
import {
  clamp,
  glowSprite,
  mix,
  palette,
  polyline,
  rng,
  smoothstep,
  standard,
} from "../../kit";
import { BODY, mannequin } from "../../mannequin";
import type { Mannequin, Side } from "../../mannequin";
import type { DemoModule } from "../../types";
import { hudGraph } from "../../widgets";

const CLIP = 1.6;
const PAUSE = 0.8;
/** 移動を変えてよい区間（踏み込みの始まりから、突きの瞬間まで）。 */
const WINDOW = { start: 0.35, end: 0.85 } as const;
/** アニメーションに入っている前進の量（m）。 */
const AUTHORED = 1.5;
const APPROACH = 0.1;
const TARGET_RADIUS = 0.18;
/** 拳と相手の表面がこれより近ければ当たり（m）。 */
const HIT = 0.08;

/** アニメーションの本体が、時刻 t までに前へ進む量。 */
const authored = (t: number) =>
  APPROACH * smoothstep(0, WINDOW.start, t) +
  (AUTHORED - APPROACH) * smoothstep(WINDOW.start, WINDOW.end, t);

type FootPlan = { z: number; y: number; pitch: number };

/** 突きの姿勢：構え → 大きく踏み込んで右の拳を突き出す → 構えに戻る。足の位置から脚の角度を求める。 */
function strikePose(man: Mannequin, t: number) {
  const windUp =
    smoothstep(0, WINDOW.start, t) * (1 - smoothstep(WINDOW.start, 0.6, t));
  const lunge =
    smoothstep(WINDOW.start, WINDOW.end, t) * (1 - smoothstep(1.2, CLIP, t));
  const airborne = Math.sin(
    Math.PI * clamp((t - WINDOW.start) / (WINDOW.end - WINDOW.start))
  );
  const drop = 0.07 + 0.05 * windUp + 0.15 * lunge - 0.03 * airborne;
  man.hips.position.y = BODY.hipHeight - drop;
  man.spine.rotation.x = 0.08 + 0.1 * windUp + 0.18 * lunge;
  man.chest.rotation.y = 0.15 + 0.4 * windUp - 0.6 * lunge;
  man.head.rotation.set(-0.12 * lunge, -0.15 - 0.4 * windUp + 0.55 * lunge, 0);
  const feet: Record<Side, FootPlan> = {
    L: {
      z: mix(0.14, 0.42, lunge),
      y: 0.12 * airborne,
      pitch: 0.35 * airborne,
    },
    R: {
      z: mix(-0.14, -0.44, lunge),
      y: 0.05 * airborne + 0.1 * lunge,
      pitch: -0.75 * lunge,
    },
  };
  for (const side of ["L", "R"] as const) {
    const { z, y, pitch } = feet[side];
    const { hip, knee, ankle } = solveLeg(
      z,
      ANKLE_HEIGHT + y - (HIP_JOINT_HEIGHT - drop),
      pitch
    );
    man.upperLeg[side].rotation.set(-hip, 0, 0);
    man.lowerLeg[side].rotation.set(knee, 0, 0);
    man.foot[side].rotation.set(-ankle, 0, 0);
  }
  // 左手は顔の前に残し、右の拳を引いてから突く
  man.upperArm.L.rotation.set(-0.75 + 0.35 * lunge, 0, 0.15);
  man.forearm.L.rotation.set(-1.75, 0, 0);
  man.upperArm.R.rotation.set(
    mix(-0.45 + 0.75 * windUp, -1.62, lunge),
    0,
    -0.12 * (1 - lunge)
  );
  man.forearm.R.rotation.set(mix(-1.75, -0.04, lunge), 0, 0);
}

/** 突きの瞬間の拳の位置を、本体から見た位置として測る。 */
function measureFist() {
  const man = mannequin();
  man.rest();
  strikePose(man, WINDOW.end);
  man.root.updateMatrixWorld(true);
  return man.hand.R.getWorldPosition(new Vector3());
}

type Warp = { from: Vector3; to: Vector3; yaw: number };

/** 拳が相手の表面に届くように、突きの瞬間に本体がいるべき位置と向きを逆算する。 */
function planWarp(from: Vector3, target: Vector3, fist: Vector3): Warp {
  const toTarget = target.clone().sub(from).setY(0);
  const distance = Math.max(toTarget.length(), 0.3);
  const side = Math.asin(clamp(fist.x / distance, -1, 1));
  const yaw = Math.atan2(toTarget.x, toTarget.z) - side;
  const reach = new Vector3(
    fist.x,
    0,
    fist.z + TARGET_RADIUS + 0.03
  ).applyAxisAngle(new Vector3(0, 1, 0), yaw);
  return { from: from.clone(), to: target.clone().setY(0).sub(reach), yaw };
}

function dummy() {
  const root = new Group();
  const cloth = standard("#a8574a", { roughness: 0.85 });
  const wood = standard("#6d5a45", { roughness: 0.8 });
  const add = (mesh: Mesh, y: number) => {
    mesh.position.y = y;
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    root.add(mesh);
  };
  add(new Mesh(new CylinderGeometry(0.26, 0.3, 0.06, 32), wood), 0.03);
  add(new Mesh(new CylinderGeometry(0.05, 0.05, 0.8, 16), wood), 0.45);
  add(
    new Mesh(new CylinderGeometry(TARGET_RADIUS, 0.15, 0.72, 28), cloth),
    1.12
  );
  add(new Mesh(new SphereGeometry(0.13, 24, 16), cloth), 1.62);
  return root;
}

const placeTarget = (p: Vector3) => {
  const distance = Math.max(Math.hypot(p.x, p.z), 1e-3);
  p.y = 0.09;
  if (distance < 1.05) {
    p.x *= 1.05 / distance;
    p.z *= 1.05 / distance;
  }
  return p.set(clamp(p.x, -1.6, 1.6), 0.09, clamp(p.z, 0.4, 3.1));
};

export const demo: DemoModule = {
  alt: "踏み込んで突く攻撃のアニメーションを、離れた位置や斜めにいる相手に当てる、モーションワーピングのデモ。アニメーションには 1.5 m 前へ進む動きが入っているので、そのまま再生すると、相手が近ければ行き過ぎ、遠ければ届かない。モーションワーピングは踏み込みの区間だけ移動の量と向きを変え、突きの瞬間に相手の手前へ着くようにする。グラフに、時間と前進量の関係が描かれる。",
  camera: { position: [4.2, 2.1, -0.5], target: [0.1, 0.8, 1.15], fov: 36 },
  controls: [
    { type: "toggle", key: "warp", label: "モーションワーピング", value: true },
    { type: "button", key: "random", label: "相手をランダムな位置に置く" },
    {
      type: "toggle",
      key: "ghost",
      label: "ワープしない場合の着地点を表示",
      value: true,
    },
  ],
  legend: [
    { color: palette.coral, label: "相手（足元の球をドラッグ）" },
    { color: palette.sky, label: "本体が通った道すじ" },
    {
      color: palette.ink,
      label: "ワープしない場合の着地点",
      when: [{ key: "ghost", is: [true] }],
    },
  ],
  hint: "相手の足元の赤い球をドラッグすると、近くや遠く、斜めに置けます。",
  setup(context) {
    const { scene, params } = context;
    const random = rng(4);
    const man = mannequin({ accent: "#c58b2f" });
    const target = dummy();
    const grip = new Mesh(
      new SphereGeometry(0.09, 24, 16),
      standard(palette.coral, { emissive: 0.7 })
    );
    grip.position.set(0.55, 0.09, 2.45);
    const ghost = new Mesh(
      new RingGeometry(0.21, 0.25, 48),
      new MeshBasicMaterial({ color: palette.ink })
    );
    ghost.rotation.x = -Math.PI / 2;
    ghost.position.set(0, 0.01, AUTHORED);
    const path = polyline([], palette.sky, { width: 4 });
    const flash = new Sprite(
      new SpriteMaterial({
        map: context.track(glowSprite()),
        color: "#ffdf9a",
        blending: AdditiveBlending,
        depthWrite: false,
        depthTest: false,
      })
    );
    scene.add(man.root, target, grip, ghost, path, flash);
    context.draggable(grip, {
      normal: [0, 1, 0],
      origin: [0, 0.09, 0],
      clamp: placeTarget,
    });
    const graph = hudGraph(context, {
      title: "本体が進んだ距離（m）",
      min: 0,
      max: 3,
      xMax: CLIP,
      xLabel: "時間（秒）",
    });

    const fistReach = measureFist();
    const start = new Vector3(0, 0, authored(WINDOW.start));
    const points: Vector3[] = [];
    const position = new Vector3();
    const fist = new Vector3();
    let time = 0;
    let warp = planWarp(start, grip.position, fistReach);
    let isWarping = true;
    let gap = Number.POSITIVE_INFINITY;

    /** 区間の中を、アニメーションの前進量の割合に合わせて進む。 */
    const progressAt = (t: number) =>
      clamp((authored(t) - start.z) / (AUTHORED - start.z));
    const travelledAt = (t: number, isWarped: boolean) =>
      isWarped
        ? Math.min(authored(t), start.z) +
          warp.from.distanceTo(warp.to) * progressAt(t)
        : authored(t);

    const moveBody = (t: number) => {
      const progress = progressAt(t);
      if (isWarping && t >= WINDOW.start) {
        position.lerpVectors(warp.from, warp.to, progress);
        // 向きは区間の前半で合わせ終える
        man.root.rotation.y = warp.yaw * smoothstep(0, 0.6, progress);
      } else {
        position.set(0, 0, authored(t));
        man.root.rotation.y = 0;
      }
      man.root.position.copy(position);
    };
    const measureHit = (t: number) => {
      man.root.updateMatrixWorld(true);
      man.hand.R.getWorldPosition(fist);
      if (t >= WINDOW.end - 0.03 && t < WINDOW.end + 0.2) {
        const distance = Math.hypot(
          fist.x - target.position.x,
          fist.z - target.position.z
        );
        gap = Math.min(gap, Math.abs(distance - TARGET_RADIUS));
      }
      const isHit = gap < HIT;
      const since = t - WINDOW.end;
      const glow = isHit && since > 0 ? Math.exp(-since * 9) : 0;
      flash.visible = glow > 0.02;
      flash.position.copy(fist);
      flash.scale.setScalar(0.25 + glow * 0.7);
      flash.material.opacity = glow;
      return isHit;
    };
    const resultText = (t: number, isHit: boolean) => {
      if (t < WINDOW.end + 0.2) {
        return "―";
      }
      return isHit ? "命中" : `${(gap * 100).toFixed(0)} cm 外れ`;
    };

    const restart = () => {
      time = 0;
      points.length = 0;
      gap = Number.POSITIVE_INFINITY;
    };

    return {
      change(key) {
        // 切り替えた結果がすぐ見えるように、突きを最初からやり直す
        if (key === "warp") {
          restart();
        }
      },
      action(key) {
        if (key === "random") {
          restart();
          const angle = (random() - 0.5) * 1.1;
          const distance = 1.3 + random() * 1.7;
          placeTarget(
            grip.position.set(
              Math.sin(angle) * distance,
              0,
              Math.cos(angle) * distance
            )
          );
        }
      },
      update({ dt }) {
        target.position.set(grip.position.x, 0, grip.position.z);
        time += dt;
        if (time > CLIP + PAUSE) {
          restart();
        }
        const t = Math.min(time, CLIP);
        if (t < WINDOW.start) {
          // 踏み込みの直前まで、相手の位置に合わせて行き先を決め直す
          isWarping = params["warp"] === true;
          warp = planWarp(start, grip.position, fistReach);
        }
        man.rest();
        strikePose(man, t);
        moveBody(t);
        const isHit = measureHit(t);
        if (points.length === 0 || dt > 0) {
          points.push(position.clone().setY(0.012));
        }
        path.setPoints(points);
        ghost.visible = params["ghost"] === true;
        graph.setSeries([
          {
            fn: (at) => travelledAt(at, false),
            color: palette.ink,
            label: "元のアニメーション",
            dashed: true,
          },
          {
            fn: (at) => travelledAt(at, isWarping),
            color: palette.sky,
            label: "実際の移動",
          },
        ]);
        graph.setMarker(t);

        const ratio = isWarping
          ? warp.from.distanceTo(warp.to) / (AUTHORED - start.z)
          : 1;
        context.readout("突きの結果", resultText(t, isHit));
        context.readout("踏み込みの伸び縮み", `${(ratio * 100).toFixed(0)}%`);
        context.caption(
          isWarping
            ? "踏み込みの直前に、拳が届く位置と向きを逆算する。踏み込みの区間だけ、前進量をそこへ着くように伸び縮みさせる。"
            : "アニメーションの前進量のまま動くので、いつも同じ 1.5 m だけまっすぐ踏み込む。相手の位置が合わなければ外れる。"
        );
      },
    };
  },
};
