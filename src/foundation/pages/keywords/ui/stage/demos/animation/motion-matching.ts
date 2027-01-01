import {
  Mesh,
  MeshBasicMaterial,
  RingGeometry,
  SphereGeometry,
  Vector2,
  Vector3,
} from "three";
import { cycleLength } from "../../gait";
import {
  clamp,
  fract,
  palette,
  polyline,
  rng,
  smoothstep,
  TAU,
} from "../../kit";
import { mannequin, strideForSpeed, walkPose } from "../../mannequin";
import type { DemoModule, DemoParams } from "../../types";

const FPS = 30;
const CLIP_FRAMES = 150;
/** 未来の軌道を見るフレーム（0.33・0.67・1 秒後）。 */
const FUTURE = [10, 20, 30] as const;
const HORIZON = 30;
const WALK_SPEED = 1.1;
const RUN_SPEED = 2.5;
/** 入力に速度が追いつく速さ（1 秒あたり）。 */
const RESPONSE = 4;
/** 今の再生を続ける場合に差し引く値。小さな差で切り替え続けるのを防ぐ。 */
const CONTINUE_BONUS = 0.02;
/** 止まった位置が目的地からこれより離れていたら、もう一度向かう。 */
const MISSED_DISTANCE = 0.45;
/** 歩き回る範囲（中心からの距離）。 */
const AREA = { x: 2.5, z: 1.5 } as const;

type Pose = { phase: number; stride: number; run: number };
type Placement = { x: number; z: number; yaw: number };
type Frame = Placement & Pose & { speed: number; features: readonly number[] };
type Clip = { name: string; frames: readonly Frame[] };

/** 照合に使う特徴：本体から見た未来の位置と向き、今の速さ、足の運び（歩行の位相）。 */
function features(
  current: Placement & { phase: number },
  future: readonly Placement[],
  speed: number
) {
  const c = Math.cos(current.yaw);
  const s = Math.sin(current.yaw);
  const values = future.flatMap((point) => {
    const dx = point.x - current.x;
    const dz = point.z - current.z;
    const turn = point.yaw - current.yaw;
    return [
      dx * c - dz * s,
      dx * s + dz * c,
      Math.sin(turn) * 0.5,
      Math.cos(turn) * 0.5,
    ];
  });
  values.push(
    speed * 0.4,
    Math.sin(current.phase * TAU) * 0.3,
    Math.cos(current.phase * TAU) * 0.3
  );
  return values;
}

/** 速さと曲がる速さ（どちらも時刻の関数）から、クリップを 1 本作る。モーションキャプチャの代わり。 */
function makeClip(
  name: string,
  speedAt: (seconds: number) => number,
  turnAt: (seconds: number) => number
): Clip {
  const raw: (Placement & Pose & { speed: number })[] = [];
  let x = 0;
  let z = 0;
  let yaw = 0;
  let phase = 0;
  for (let i = 0; i <= CLIP_FRAMES + HORIZON; i++) {
    const seconds = i / FPS;
    const speed = speedAt(seconds);
    const turn = turnAt(seconds);
    // その場で向きを変えるときも、小さく足踏みさせる
    const pace = Math.max(speed, Math.abs(turn) * 0.16);
    const { stride, run } =
      pace > 0.05 ? strideForSpeed(pace) : { stride: 0, run: 0 };
    raw.push({ x, z, yaw, phase, stride, run, speed });
    x += (Math.sin(yaw) * speed) / FPS;
    z += (Math.cos(yaw) * speed) / FPS;
    yaw += turn / FPS;
    phase =
      stride > 0 ? fract(phase + pace / FPS / cycleLength(stride, run)) : phase;
  }
  const frames = raw.slice(0, CLIP_FRAMES).map((frame, i) => ({
    ...frame,
    features: features(
      frame,
      FUTURE.map((offset) => raw[i + offset] ?? frame),
      frame.speed
    ),
  }));
  return { name, frames };
}

/** 時間によらず同じ値を返す関数を作る。 */
const always = (value: number) => () => value;

function buildDatabase(): readonly Clip[] {
  const turns = [
    ["左へ急旋回", 1.7],
    ["左へ旋回", 0.7],
    ["直進", 0],
    ["右へ旋回", -0.7],
    ["右へ急旋回", -1.7],
  ] as const;
  const gaits = [
    ["歩き", WALK_SPEED],
    ["走り", RUN_SPEED],
  ] as const;
  const moving = gaits.flatMap(([gait, speed]) => [
    ...turns.map(([direction, turn]) =>
      makeClip(`${gait}・${direction}`, always(speed), always(turn))
    ),
    makeClip(
      `${gait}・動き出し`,
      (t) => speed * smoothstep(0.4, 1.4, t),
      always(0)
    ),
    makeClip(
      `${gait}・減速して停止`,
      (t) => speed * (1 - smoothstep(1.4, 2.6, t)),
      always(0)
    ),
  ]);
  return [
    ...moving,
    makeClip("立ち止まり", always(0), always(0)),
    makeClip("その場で左を向く", always(0), always(2.2)),
    makeClip("その場で右を向く", always(0), always(-2.2)),
  ];
}

const angleDelta = (from: number, to: number) =>
  Math.atan2(Math.sin(to - from), Math.cos(to - from));

/** 本体から見たクリップ内の移動を、いまの本体の位置と向きに直して足す。 */
function place(body: Placement, from: Placement, to: Placement): Placement {
  const c = Math.cos(body.yaw - from.yaw);
  const s = Math.sin(body.yaw - from.yaw);
  const dx = to.x - from.x;
  const dz = to.z - from.z;
  return {
    x: body.x + dx * c + dz * s,
    z: body.z - dx * s + dz * c,
    yaw: body.yaw + to.yaw - from.yaw,
  };
}

type Match = { clip: number; frame: number; cost: number };

/** 総当たりで、クリップごとに最もよく合うフレームを探し、ずれの小さい順に並べる。 */
function search(database: readonly Clip[], wanted: readonly number[]) {
  return database
    .map((clip, index): Match => {
      let best: Match = { clip: index, frame: 0, cost: Infinity };
      for (let f = 0; f < CLIP_FRAMES - HORIZON; f++) {
        const candidate = clip.frames[f]?.features ?? [];
        let cost = 0;
        for (const [k, value] of wanted.entries()) {
          cost += (value - (candidate[k] ?? 0)) ** 2;
        }
        if (cost < best.cost) {
          best = { clip: index, frame: f, cost };
        }
      }
      return best;
    })
    .toSorted((a, b) => a.cost - b.cost);
}

/** 入力をやめてから止まるまでに進む距離。この手前で入力をやめると、目的地に止まれる。 */
const stoppingDistance = (speed: number) => speed / RESPONSE;

type Input = { goal: Vector3; topSpeed: number; isReleased: boolean };

/** 目的地へ向かう入力（スティックを倒す向きと速さ）。止まれる距離まで近づいたら、手を離す。 */
function steer(at: Placement, velocity: Vector2, input: Input) {
  const desired = new Vector2(input.goal.x - at.x, input.goal.z - at.z);
  if (desired.length() < stoppingDistance(velocity.length()) + 0.03) {
    input.isReleased = true;
  }
  return input.isReleased
    ? desired.set(0, 0)
    : desired.setLength(input.topSpeed);
}

/** 速度が入力にばねのように追いつくとして、この先 1 秒の軌道を予測する。 */
function predict(body: Placement, velocity: Vector2, input: Input) {
  const v = velocity.clone();
  const point: Placement = { ...body };
  const ahead = { ...input };
  const points: Placement[] = [];
  for (let f = 1; f <= HORIZON; f++) {
    const desired = steer(point, v, ahead);
    v.lerp(desired, 1 - Math.exp(-RESPONSE / FPS));
    point.x += v.x / FPS;
    point.z += v.y / FPS;
    if (desired.length() > 0.1) {
      const heading = Math.atan2(desired.x, desired.y);
      point.yaw +=
        angleDelta(point.yaw, heading) * (1 - Math.exp(-RESPONSE / FPS));
    }
    if ((FUTURE as readonly number[]).includes(f)) {
      points.push({ ...point });
    }
  }
  return points;
}

/** 軌道を、点と線で描く。 */
function trajectory(
  scene: Parameters<DemoModule["setup"]>[0]["scene"],
  color: string,
  y: number
) {
  const line = polyline([], color, { width: 4 });
  const dots = FUTURE.map(() => {
    const dot = new Mesh(
      new SphereGeometry(0.055, 16, 12),
      new MeshBasicMaterial({ color })
    );
    scene.add(dot);
    return dot;
  });
  scene.add(line);
  return (start: Placement, points: readonly Placement[], isShown: boolean) => {
    line.visible = isShown;
    line.setPoints(
      [start, ...points].map((point) => new Vector3(point.x, y, point.z))
    );
    for (const [i, dot] of dots.entries()) {
      const point = points[i];
      dot.visible = isShown && point !== undefined;
      if (point) {
        dot.position.set(point.x, y, point.z);
      }
    }
  };
}

function describe(params: DemoParams, isWaiting: boolean) {
  if (Number(params["interval"]) >= 0.6) {
    return "探し直す間隔が長いと、入力が変わっても次に探すまで前の動きを続けるので、目的地を行き過ぎる。";
  }
  if (isWaiting) {
    return "希望の軌道が短くなったので、立ち止まる動きや、その場で向きを変える動きが選ばれる。";
  }
  return "入力から予測したこの先 1 秒の軌道と、今の速さ・足の運びに最も近いフレームを探し、そこから再生を続ける。";
}

export const demo: DemoModule = {
  alt: "モーションマッチングで、目的地へ向かう入力に合う動きを、アニメーションのデータベースから探して再生するデモ。歩き・走り・旋回・動き出し・停止などのクリップの全フレームについて、この先 1 秒の移動の軌道と、今の速さ・足の運びを特徴として持たせておく。一定時間ごとに、入力から予測した希望の軌道に最も近い特徴を持つフレームを探し、そこから再生を続ける。",
  camera: { position: [0, 3.5, 5.6], target: [0, 0.55, 0.05], fov: 36 },
  controls: [
    {
      type: "select",
      key: "gait",
      label: "希望の速さ",
      value: "walk",
      options: [
        { value: "walk", label: "歩く" },
        { value: "run", label: "走る" },
      ],
    },
    {
      type: "range",
      key: "interval",
      label: "探し直す間隔",
      min: 0.05,
      max: 1.5,
      step: 0.05,
      value: 0.15,
      format: (value) => `${value.toFixed(2)} 秒`,
    },
    { type: "toggle", key: "auto", label: "目的地を自動で変える", value: true },
    { type: "toggle", key: "trajectory", label: "軌道を表示", value: true },
  ],
  legend: [
    {
      color: palette.sky,
      label: "入力から予測した希望の軌道",
      when: [{ key: "trajectory", is: [true] }],
    },
    {
      color: palette.amber,
      label: "再生中のフレームが持つ軌道",
      when: [{ key: "trajectory", is: [true] }],
    },
    { color: palette.coral, label: "目的地" },
  ],
  hint: "床をクリックすると、そこが目的地になります。",
  setup(context) {
    const { scene, params } = context;
    const random = rng(7);
    const database = buildDatabase();
    const standing = database.findIndex(({ name }) => name === "立ち止まり");
    const man = mannequin({ accent: "#3a7fc4" });
    scene.add(man.root);
    const marker = new Mesh(
      new RingGeometry(0.17, 0.23, 48),
      new MeshBasicMaterial({ color: palette.coral })
    );
    marker.rotation.x = -Math.PI / 2;
    scene.add(marker);
    const drawWanted = trajectory(scene, palette.sky, 0.03);
    const drawPlaying = trajectory(scene, palette.amber, 0.06);

    const input: Input = {
      goal: new Vector3(),
      topSpeed: WALK_SPEED,
      isReleased: false,
    };
    const { goal } = input;
    const setGoal = (x: number, z: number) => {
      goal.set(clamp(x, -AREA.x, AREA.x), 0, clamp(z, -AREA.z, AREA.z));
      marker.position.set(goal.x, 0.012, goal.z);
      input.isReleased = false;
    };
    setGoal(1.7, 1);
    context.onPick((point) => {
      context.setParam("auto", false);
      setGoal(point.x, point.z);
    });

    let body: Placement = { x: -1.6, z: -0.6, yaw: 0.6 };
    const velocity = new Vector2();
    let playing: Match = { clip: standing, frame: 0, cost: 0 };
    let frameTime = 0;
    let searchTimer = 0;
    let waited = 0;
    let ranking: readonly Match[] = [];
    // 画面に出す足の運び。切り替えの差は、短い時間で消していく
    const shown = { phaseGap: 0, stride: 0, run: 0 };

    const frameAt = ({ clip, frame }: Match, offset = 0) =>
      database[clip]?.frames[Math.min(frame + offset, CLIP_FRAMES - 1)];

    /** この先 1 秒の軌道を持たない、クリップの終わりに入ったか。 */
    const isEnding = () => playing.frame >= CLIP_FRAMES - HORIZON;
    const pickNext = (wanted: readonly number[]) => {
      const current = frameAt(playing);
      ranking = search(database, wanted);
      const [best] = ranking;
      if (!best || !current) {
        return;
      }
      let stay = 0;
      for (const [k, value] of wanted.entries()) {
        stay += (value - (current.features[k] ?? 0)) ** 2;
      }
      if (isEnding() || best.cost < stay - CONTINUE_BONUS) {
        const next = frameAt(best);
        const before = current.phase + shown.phaseGap;
        shown.phaseGap = next
          ? angleDelta(next.phase * TAU, before * TAU) / TAU
          : 0;
        playing = { ...best };
        frameTime = 0;
      }
    };

    /** 再生中のクリップに含まれる移動量（ルートモーション）で、本体を動かす。 */
    const advance = (dt: number) => {
      frameTime += dt * FPS;
      while (frameTime >= 1) {
        frameTime -= 1;
        const from = frameAt(playing);
        const to = frameAt(playing, 1);
        if (from && to) {
          body = place(body, from, to);
        }
        playing.frame = Math.min(playing.frame + 1, CLIP_FRAMES - 1);
      }
    };

    const render = (dt: number) => {
      const frame = frameAt(playing);
      if (!frame) {
        return;
      }
      const ease = 1 - Math.exp(-dt * 10);
      shown.stride += (frame.stride - shown.stride) * ease;
      shown.run += (frame.run - shown.run) * ease;
      shown.phaseGap *= 1 - ease;
      man.rest();
      walkPose(
        man,
        fract(frame.phase + shown.phaseGap),
        shown.stride,
        shown.run
      );
      man.root.position.set(body.x, 0, body.z);
      man.root.rotation.y = body.yaw;
    };

    return {
      update({ dt }) {
        input.topSpeed = params["gait"] === "run" ? RUN_SPEED : WALK_SPEED;
        const isWaiting = input.isReleased && velocity.length() < 0.2;
        waited = isWaiting ? waited + dt : 0;
        if (
          isWaiting &&
          Math.hypot(goal.x - body.x, goal.z - body.z) > MISSED_DISTANCE
        ) {
          // 行き過ぎたり、届かなかったりしたら、もう一度向かう
          input.isReleased = false;
        }
        if (params["auto"] === true && waited > 0.8) {
          waited = 0;
          let x = 0;
          let z = 0;
          do {
            x = (random() * 2 - 1) * AREA.x;
            z = (random() * 2 - 1) * AREA.z;
          } while (Math.hypot(x - body.x, z - body.z) < 1.8);
          setGoal(x, z);
        }
        const points = predict(body, velocity, input);
        velocity.lerp(
          steer(body, velocity, input),
          1 - Math.exp(-RESPONSE * dt)
        );
        searchTimer -= dt;
        const current = frameAt(playing);
        // クリップが終わるときは、間隔を待たずに次を探す
        const isDue = searchTimer <= 0 || ranking.length === 0 || isEnding();
        if (current && isDue) {
          searchTimer = Number(params["interval"]);
          pickNext(
            features(
              { ...body, phase: current.phase },
              points,
              velocity.length()
            )
          );
        }
        advance(dt);
        render(dt);

        const isShown = params["trajectory"] === true;
        drawWanted(body, points, isShown);
        const now = frameAt(playing);
        drawPlaying(
          body,
          now
            ? FUTURE.map((offset) =>
                place(body, now, frameAt(playing, offset) ?? now)
              )
            : [],
          isShown
        );
        context.readout("再生中", database[playing.clip]?.name ?? "");
        for (const [i, match] of ranking.slice(0, 3).entries()) {
          context.readout(
            `${i + 1} 位（ずれ）`,
            `${database[match.clip]?.name ?? ""} ${match.cost.toFixed(2)}`
          );
        }
        context.readout(
          "データベース",
          `${database.length} 本・${database.length * CLIP_FRAMES} フレーム`
        );
        context.caption(describe(params, isWaiting));
      },
    };
  },
};
