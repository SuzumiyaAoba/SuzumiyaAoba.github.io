import { Quaternion, Vector3 } from "three";
import { cycleLength } from "../../gait";
import { clamp, palette, TAU } from "../../kit";
import { mannequin, treadmill, walkPose } from "../../mannequin";
import type { Mannequin } from "../../mannequin";
import type { DemoModule } from "../../types";
import { historyGraph } from "../../widgets";

type Pose = { rotations: Quaternion[]; hips: Vector3 };
type Clip = "walk" | "wave";

const COLUMNS = [
  {
    title: "すぐ切り替え",
    short: "すぐ",
    accent: "#c4552d",
    color: palette.coral,
    x: -1.35,
  },
  {
    title: "クロスフェード",
    short: undefined,
    accent: "#c58b2f",
    color: palette.amber,
    x: 0,
  },
  {
    title: "慣性化ブレンド",
    short: "慣性化",
    accent: "#2fa597",
    color: palette.cyan,
    x: 1.35,
  },
] as const;
const WALK_RATE = 0.9;
const AUTO_INTERVAL = 2.2;
/** 速さを求めるときに、前の姿勢との差を取る時間の幅（秒）。 */
const VELOCITY_STEP = 1 / 60;

function poseClip(man: Mannequin, clip: Clip, time: number) {
  man.rest();
  if (clip === "walk") {
    walkPose(man, (time * WALK_RATE) % 1);
    return;
  }
  // 立ち止まって、右手を振る
  man.upperArm.R.rotation.set(0, 0, -2.45);
  man.forearm.R.rotation.set(0, 0, -0.45 + Math.sin(time * TAU * 1.2) * 0.5);
  man.upperArm.L.rotation.set(0.05, 0, 0.16);
  man.forearm.L.rotation.set(-0.2, 0, 0);
  man.chest.rotation.set(0, 0, 0.07);
  man.head.rotation.set(0, 0, 0.08);
}

function capture(man: Mannequin): Pose {
  return {
    rotations: man.bones.map((bone) => bone.quaternion.clone()),
    hips: man.hips.position.clone(),
  };
}

function apply(man: Mannequin, pose: Pose) {
  for (const [i, bone] of man.bones.entries()) {
    const rotation = pose.rotations[i];
    if (rotation) {
      bone.quaternion.copy(rotation);
    }
  }
  man.hips.position.copy(pose.hips);
}

/** 2 つの姿勢を、重み w（0 で a、1 で b）で混ぜる。 */
const blendPoses = (a: Pose, b: Pose, w: number): Pose => ({
  rotations: a.rotations.map((rotation, i) =>
    rotation.clone().slerp(b.rotations[i] ?? rotation, w)
  ),
  hips: a.hips.clone().lerp(b.hips, w),
});

/** 1 つの量の差。向き（軸）は固定し、大きさだけを時間とともに 0 へ減らす。 */
type Offset = { axis: Vector3; size: number; speed: number };

/**
 * 差を時間 blend で消す 5 次式（David Bollo の方法）。
 * 最初の大きさと速さを引き継ぎ、終わりでは大きさ・速さ・加速度がすべて 0 になる。
 */
function decay({ size, speed }: Offset, blend: number, t: number) {
  if (size < 1e-6) {
    return 0;
  }
  // 差が広がっていく向きの速さは使わない。速すぎるときは、行き過ぎる前に終わるよう時間を縮める
  const v0 = Math.min(0, speed);
  const end = v0 < 0 ? Math.min(blend, (-5 * size) / v0) : blend;
  if (t >= end) {
    return 0;
  }
  // 終わりで躍度（加速度の変化）も 0 になるように決めた、最初の加速度
  const a0 = (-8 * v0 * end - 20 * size) / (end * end);
  const a = -(a0 * end * end + 6 * v0 * end + 12 * size) / (2 * end ** 5);
  const b = (3 * a0 * end * end + 16 * v0 * end + 30 * size) / (2 * end ** 4);
  const c = -(3 * a0 * end * end + 12 * v0 * end + 20 * size) / (2 * end ** 3);
  return (
    a * t ** 5 + b * t ** 4 + c * t ** 3 + (a0 / 2) * t * t + v0 * t + size
  );
}

/** 回転の差を、軸と角度（0〜π）で表す。 */
function rotationOffset(from: Quaternion, to: Quaternion) {
  const q = from.clone().multiply(to.clone().invert());
  if (q.w < 0) {
    q.set(-q.x, -q.y, -q.z, -q.w);
  }
  return {
    axis: new Vector3(q.x, q.y, q.z).normalize(),
    angle: 2 * Math.acos(clamp(q.w)),
  };
}

/** 切り替えた瞬間の「見えていた姿勢」と「新しい動きの姿勢」の差を、骨ごとに記録する。 */
function recordOffsets(
  shown: readonly [before: Pose, now: Pose],
  next: readonly [before: Pose, now: Pose]
): { bones: Offset[]; hips: Offset } {
  const [shownBefore, shownNow] = shown;
  const [nextBefore, nextNow] = next;
  const bones = shownNow.rotations.map((rotation, i): Offset => {
    const { axis, angle } = rotationOffset(
      rotation,
      nextNow.rotations[i] ?? rotation
    );
    const before = rotationOffset(
      shownBefore.rotations[i] ?? rotation,
      nextBefore.rotations[i] ?? rotation
    );
    const beforeAlongAxis = before.angle * before.axis.dot(axis);
    return {
      axis,
      size: angle,
      speed: (angle - beforeAlongAxis) / VELOCITY_STEP,
    };
  });
  const gap = shownNow.hips.clone().sub(nextNow.hips);
  const gapBefore = shownBefore.hips.clone().sub(nextBefore.hips);
  const size = gap.length();
  const axis = gap.normalize();
  return {
    bones,
    hips: {
      axis,
      size,
      speed: (size - gapBefore.dot(axis)) / VELOCITY_STEP,
    },
  };
}

function describe(since: number, duration: number) {
  if (since > duration) {
    return "3 体とも同じ動きを再生している。切り替えると、つなぎ方の違いが出る。";
  }
  return "クロスフェードは、古い動きと新しい動きの両方を計算して混ぜる。慣性化ブレンドは新しい動きだけを計算し、切り替えた瞬間の差を消していく。";
}

const armAngle = (man: Mannequin) => {
  const down = new Vector3(0, -1, 0).applyQuaternion(man.upperArm.R.quaternion);
  return (down.angleTo(new Vector3(0, -1, 0)) * 180) / Math.PI;
};

export const demo: DemoModule = {
  alt: "歩く動きと手を振る動きを切り替えるときの、つなぎ方を 3 通り比べるデモ。すぐ切り替えると姿勢が一瞬で飛ぶ。クロスフェードはつなぐ間ずっと両方の動きを混ぜる。慣性化ブレンドは、切り替えた瞬間の姿勢の差と、その差が変化していた速さを覚えておき、新しい動きの上に重ねて、減速しながら消していく。グラフに右肩の角度の変化が描かれる。",
  camera: { position: [0, 1.6, 5.2], target: [0, 1.03, 0], fov: 34 },
  controls: [
    { type: "button", key: "switch", label: "動きを切り替える" },
    { type: "toggle", key: "auto", label: "自動で切り替える", value: true },
    {
      type: "range",
      key: "blend",
      label: "つなぐ時間",
      min: 0.1,
      max: 1.2,
      step: 0.05,
      value: 0.5,
      format: (value) => `${value.toFixed(2)} 秒`,
    },
    {
      type: "range",
      key: "rate",
      label: "再生速度",
      min: 0.1,
      max: 1,
      step: 0.05,
      value: 1,
      format: (value) => `${value.toFixed(2)} 倍`,
    },
  ],
  setup(context) {
    const { scene, params } = context;
    const actors = COLUMNS.map(({ title, short, accent, x }) => {
      const man = mannequin({ accent });
      const belt = treadmill();
      context.track(belt);
      man.root.position.x = x;
      belt.position.x = x;
      const label = context.label(title, { size: "md", short });
      label.position.set(x, 2.1, 0);
      scene.add(man.root, belt, label);
      return { man, belt };
    });
    const graph = historyGraph(context, {
      title: "右腕を上げた角度（度）",
      min: 0,
      max: 160,
      seconds: 3,
      series: COLUMNS.map(({ color, short, title }) => ({
        color,
        label: short ?? title,
      })),
    });
    // 姿勢の計算だけに使う、画面に出さない骨格
    const scratch = mannequin();
    const evaluate = (clip: Clip, at: number) => {
      poseClip(scratch, clip, at);
      return capture(scratch);
    };

    let time = 0;
    let clip: Clip = "walk";
    let since = Number.POSITIVE_INFINITY;
    // つなぐ時間は、切り替えた時点の設定を使う（途中で変えても、進行中のつなぎは変えない）
    let duration = 0;
    let autoTimer = 0;
    let offsets = recordOffsets(
      [evaluate("walk", 0), evaluate("walk", 0)],
      [evaluate("walk", 0), evaluate("walk", 0)]
    );

    /** 慣性化ブレンドの側で、時刻 at に見えている姿勢。 */
    const inertialPose = (at: number, elapsed: number) => {
      const pose = evaluate(clip, at);
      for (const [i, offset] of offsets.bones.entries()) {
        pose.rotations[i]?.premultiply(
          new Quaternion().setFromAxisAngle(
            offset.axis,
            decay(offset, duration, elapsed)
          )
        );
      }
      pose.hips.addScaledVector(
        offsets.hips.axis,
        decay(offsets.hips, duration, elapsed)
      );
      return pose;
    };
    const switchClip = () => {
      const shown = [
        inertialPose(time - VELOCITY_STEP, since - VELOCITY_STEP),
        inertialPose(time, since),
      ] as const;
      clip = clip === "walk" ? "wave" : "walk";
      offsets = recordOffsets(shown, [
        evaluate(clip, time - VELOCITY_STEP),
        evaluate(clip, time),
      ]);
      since = 0;
      autoTimer = 0;
      duration = Number(params["blend"]);
    };

    return {
      action(key) {
        if (key === "switch") {
          switchClip();
        }
      },
      update({ dt }) {
        const step = dt * Number(params["rate"]);
        time += step;
        since += step;
        autoTimer += step;
        if (params["auto"] === true && autoTimer > AUTO_INTERVAL) {
          switchClip();
        }
        const next = evaluate(clip, time);
        const [instant, crossfade, inertial] = actors;
        if (instant && crossfade && inertial) {
          apply(instant.man, next);
          const isBlending = since < duration;
          apply(
            crossfade.man,
            isBlending
              ? blendPoses(
                  evaluate(clip === "walk" ? "wave" : "walk", time),
                  next,
                  since / duration
                )
              : next
          );
          apply(inertial.man, inertialPose(time, since));
        }
        for (const { belt } of actors) {
          belt.advance(clip === "walk" ? step * WALK_RATE * cycleLength() : 0);
        }
        if (step > 0) {
          graph.push(
            actors.map(({ man }) => armAngle(man)),
            step
          );
        }
        context.readout("再生中の動き", clip === "walk" ? "歩く" : "手を振る");
        context.readout(
          "切り替えからの時間",
          since < AUTO_INTERVAL * 2 ? `${since.toFixed(2)} 秒` : "―"
        );
        context.caption(describe(since, duration));
      },
    };
  },
};
