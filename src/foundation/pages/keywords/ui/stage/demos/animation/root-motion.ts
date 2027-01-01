import { CylinderGeometry, Mesh, Vector3 } from "three";
import { cycleLength, plantedZ } from "../../gait";
import { fract, palette, segments, standard } from "../../kit";
import { BODY, mannequin, strideForSpeed, walkPose } from "../../mannequin";
import type { Side } from "../../mannequin";
import type { DemoModule } from "../../types";
import { historyGraph } from "../../widgets";

const WALK_SPEED = 1.1;
/** 歩き出しにかける時間、減速を始める時刻、止まる時刻、1 回の長さ（秒）。 */
const START = 1;
const BRAKE = 3.2;
const STOP = 4.2;
const CLIP = 6;
const RATE = 120;
const START_Z = -1.75;

/** アニメーションに付けられた前進の速さ。 */
function clipSpeed(time: number) {
  if (time < START) {
    return WALK_SPEED * (time / START);
  }
  if (time < BRAKE) {
    return WALK_SPEED;
  }
  return Math.max(0, (WALK_SPEED * (STOP - time)) / (STOP - BRAKE));
}

type Frame = {
  phase: number;
  stride: number;
  /** ルートボーンの前後の位置。 */
  rootZ: number;
  support: Side;
  /** 体重を支えている足が、本体から見て踏んでいる位置。 */
  footZ: number;
};

/** 左右どちらの足で体重を支えているか。接地している区間のまん中に近いほうを選ぶ。 */
const supportSide = (phase: number): Side =>
  phase > 0.06 && phase <= 0.56 ? "L" : "R";

/** 歩き出して止まるまでの、1 本のアニメーション。支える足が地面に固定されるように、ルートの移動を付ける。 */
function buildClip() {
  const frames: Frame[] = [];
  let phase = 0.31;
  let rootZ = 0;
  let previous: { phase: number; stride: number } | null = null;
  for (let index = 0; index <= CLIP * RATE; index++) {
    const time = index / RATE;
    const speed = clipSpeed(time);
    const settle = Math.min(1, speed / 0.35);
    const stride = strideForSpeed(speed).stride * settle;
    if (stride > 0.02) {
      phase = fract(phase + speed / RATE / cycleLength(stride));
    }
    const support = supportSide(phase);
    const legPhase = (value: number) =>
      support === "L" ? value : fract(value + 0.5);
    const footZ = plantedZ(legPhase(phase), stride);
    if (previous) {
      const before = plantedZ(legPhase(previous.phase), previous.stride);
      rootZ += Math.max(0, before - footZ);
    }
    frames.push({ phase, stride, rootZ, support, footZ });
    previous = { phase, stride };
  }
  return frames;
}

const CLIP_FRAMES = buildClip();
const CLIP_DISTANCE = CLIP_FRAMES.at(-1)?.rootZ ?? 0;
/** その場再生の側で、前進の入力が入っている長さ。進む距離が同じになるように決める。 */
const INPUT_TIME = CLIP_DISTANCE / WALK_SPEED;

function describe(time: number) {
  if (time < START) {
    return "歩き出し。一定の速さで動かす側は、足がまだ小さくしか出ていないのに本体が先へ進むので、足が滑る。";
  }
  if (time < BRAKE) {
    return "歩いているあいだは、どちらも本体の速さと足の運びが合っている。";
  }
  if (time < STOP) {
    return "止まるとき。一定の速さで動かす側は、入力が切れると本体だけが先に止まり、足は動き続ける。";
  }
  return "進んだ距離は同じ。ルートモーションの側には、足が滑った跡（黄色）がほとんど残らない。";
}

const LANES = [
  {
    x: -0.65,
    isRootMotion: false,
    title: "その場再生 + 一定の速さ",
    short: "速さ一定",
    accent: "#c4552d",
  },
  {
    x: 0.65,
    isRootMotion: true,
    title: "ルートモーション",
    short: "ルート",
    accent: "#3a7fc4",
  },
] as const;

const PRINTS = 14;

function buildLane(
  context: Parameters<DemoModule["setup"]>[0],
  lane: (typeof LANES)[number]
) {
  const man = mannequin({ accent: lane.accent });
  const slip = segments([], palette.amber, { width: 4 });
  const geometry = context.track(new CylinderGeometry(0.05, 0.05, 0.008, 20));
  const material = standard(palette.coral, { emissive: 0.35, roughness: 0.8 });
  const prints = Array.from({ length: PRINTS }, () => {
    const print = new Mesh(geometry, material);
    print.scale.set(0.8, 1, 2.2);
    print.visible = false;
    return print;
  });
  const label = context.label(lane.title, { size: "md", short: lane.short });
  context.scene.add(man.root, slip, label, ...prints);

  let z = 0;
  let support: Side | null = null;
  let contact = 0;
  let slipped = 0;
  let nextPrint = 0;
  let marks: Vector3[] = [];

  const reset = () => {
    support = null;
    slipped = 0;
    marks = [];
    nextPrint = 0;
    for (const print of prints) {
      print.visible = false;
    }
  };
  const stamp = (x: number, at: number) => {
    const print = prints[nextPrint % PRINTS];
    nextPrint++;
    if (print) {
      print.visible = true;
      print.position.set(x, 0.004, at + 0.04);
    }
  };
  /** 支えている足が、前のフレームから地面の上をどれだけ動いたかを測る。 */
  const measure = (frame: Frame) => {
    const x = lane.x + (frame.support === "L" ? 1 : -1) * BODY.hipWidth;
    const at = z + frame.footZ;
    if (frame.support === support) {
      const moved = Math.abs(at - contact);
      if (moved > 1e-4) {
        slipped += moved;
        marks.push(new Vector3(x, 0.012, contact), new Vector3(x, 0.012, at));
      }
    } else {
      stamp(x, at);
    }
    ({ support } = frame);
    contact = at;
  };
  const update = (time: number, frame: Frame, isPlaying: boolean) => {
    z =
      START_Z +
      (lane.isRootMotion
        ? frame.rootZ
        : WALK_SPEED * Math.min(time, INPUT_TIME));
    man.rest();
    walkPose(man, frame.phase, frame.stride);
    man.root.position.set(lane.x, 0, z);
    label.position.set(lane.x, 2, z);
    if (isPlaying) {
      measure(frame);
    }
  };
  const drawSlip = (isVisible: boolean) => {
    slip.visible = isVisible;
    slip.setPoints(marks);
  };
  return {
    update,
    drawSlip,
    reset,
    get slipped() {
      return slipped;
    },
  };
}

const centimeters = (value = 0) => `${(value * 100).toFixed(0)} cm`;

export const demo: DemoModule = {
  alt: "歩き出して、歩いて、止まるアニメーションを 2 通りの方法で動かすデモ。片方はアニメーションをその場で再生し、本体を入力に合わせて一定の速さで動かすので、歩き出しと止まるときに足が地面の上を滑り、黄色い跡が残る。もう片方はルートモーションで、アニメーションに含まれる移動量をそのまま本体の移動に使うので、着いた足が足跡の上から動かない。",
  camera: { position: [3.7, 2.3, 4.3], target: [0.1, 0.74, 0], fov: 34 },
  controls: [
    {
      type: "range",
      key: "rate",
      label: "再生速度",
      min: 0.2,
      max: 1.5,
      step: 0.05,
      value: 0.8,
      format: (value) => `${value.toFixed(2)} 倍`,
    },
    { type: "toggle", key: "trail", label: "足の滑りを線で表示", value: true },
  ],
  legend: [
    { color: palette.coral, label: "足跡（着地した位置）" },
    {
      color: palette.amber,
      label: "着地中に足が滑った跡",
      when: [{ key: "trail", is: [true] }],
    },
  ],
  setup(context) {
    const { params } = context;
    const lanes = LANES.map((lane) => buildLane(context, lane));
    const graph = historyGraph(context, {
      title: "本体が前へ進む速さ（m/s）",
      min: 0,
      max: 1.4,
      seconds: CLIP,
      series: [
        { color: palette.coral, label: "一定の速さ" },
        { color: palette.sky, label: "ルートモーション" },
      ],
    });
    let time = 0;

    return {
      update({ dt }) {
        const step = dt * Number(params["rate"]);
        time += step;
        if (time >= CLIP) {
          time -= CLIP;
          for (const lane of lanes) {
            lane.reset();
          }
        }
        // 本体の位置も、足の位置と同じフレームの時刻で求める
        const index = Math.min(CLIP_FRAMES.length - 1, Math.round(time * RATE));
        const frame = CLIP_FRAMES[index];
        if (!frame) {
          return;
        }
        for (const lane of lanes) {
          lane.update(index / RATE, frame, step > 0);
          lane.drawSlip(params["trail"] === true);
        }
        if (step > 0) {
          graph.push(
            [time < INPUT_TIME ? WALK_SPEED : 0, clipSpeed(time)],
            step
          );
        }
        const [inPlace, root] = lanes;
        context.readout(
          "足の滑り（一定の速さ）",
          centimeters(inPlace?.slipped)
        );
        context.readout(
          "足の滑り（ルートモーション）",
          centimeters(root?.slipped)
        );
        context.caption(describe(time));
      },
    };
  },
};
