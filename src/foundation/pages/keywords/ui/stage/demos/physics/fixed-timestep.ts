import { BoxGeometry, CapsuleGeometry, Mesh, Vector3 } from "three";
import {
  mix,
  palette,
  pointCloud,
  polyline,
  rng,
  segments,
  standard,
} from "../../kit";
import type { DemoContext, DemoModule } from "../../types";
import { hudCanvas } from "../../widgets";

const GRAVITY = 20;
const JUMP_SPEED = 9;
const RUN_SPEED = 4;
const TRACK = 14;
/** コースの端から端まで走る時間。跡はこれより少し短い間だけ残す。 */
const LAP = TRACK / RUN_SPEED;
const IDEAL_APEX = (JUMP_SPEED * JUMP_SPEED) / (2 * GRAVITY);
const LANE_GAP = 2.95;
/** 足元から体の中心までの高さ。 */
const CENTER = 0.42;
/** 1 フレームで進める時間の上限（秒）。長く止まったあとに計算が追いつかなくなるのを防ぐ。 */
const LONGEST_FRAME = 0.25;
const TIMELINE_SECONDS = 0.6;
const MAX_DOTS = 480;
/** 高さの範囲を読み取る、直前のジャンプの回数。 */
const RECENT_JUMPS = 4;

type Body = { x: number; y: number; vy: number; apex: number; apexX: number };
type Jump = { x: number; height: number; time: number };
type LaneKey = "variable" | "fixed" | "interpolated";

const LANES: readonly {
  key: LaneKey;
  label: string;
  short: string;
  color: string;
}[] = [
  { key: "variable", label: "可変", short: "可変", color: palette.coral },
  { key: "fixed", label: "固定", short: "固定", color: palette.amber },
  {
    key: "interpolated",
    label: "固定 + 補間",
    short: "補間",
    color: palette.cyan,
  },
];

const freshBody = (): Body => ({
  x: -TRACK / 2,
  y: 0,
  vy: JUMP_SPEED,
  apex: 0,
  apexX: -TRACK / 2,
});

/** 半陰的オイラー法で 1 ステップ。着地したらすぐにまた跳び、そのジャンプの頂点を返す。 */
function step(body: Body, dt: number) {
  body.vy -= GRAVITY * dt;
  body.y += body.vy * dt;
  body.x += RUN_SPEED * dt;
  if (body.x > TRACK / 2) {
    body.x -= TRACK;
  }
  if (body.y > body.apex) {
    body.apex = body.y;
    body.apexX = body.x;
  }
  if (body.y > 0) {
    return null;
  }
  const jump = { x: body.apexX, height: body.apex };
  body.y = 0;
  body.vy = JUMP_SPEED;
  body.apex = 0;
  return jump;
}

/** 前回と今回の物理の結果の間を、余った時間の割合で描く。端で折り返すときも手前から続ける。 */
function between(previous: Body, current: Body, alpha: number) {
  const fromX = current.x < previous.x ? previous.x - TRACK : previous.x;
  return {
    x: mix(fromX, current.x, alpha),
    y: mix(previous.y, current.y, alpha),
  };
}

function createLane(context: DemoContext, index: number) {
  const { scene } = context;
  const spec = LANES[index] ?? LANES[0];
  const color = spec?.color ?? palette.ink;
  const floor = (LANES.length - 1 - index) * LANE_GAP;
  const mesh = new Mesh(
    new CapsuleGeometry(0.22, CENTER * 2 - 0.44, 8, 20),
    standard(color, { roughness: 0.4 })
  );
  mesh.castShadow = true;
  const track = new Mesh(
    new BoxGeometry(TRACK + 0.8, 0.12, 1.2),
    standard("#3a4456", { roughness: 0.8 })
  );
  track.position.set(0, floor - 0.06, 0);
  track.receiveShadow = true;
  const idealY = floor + CENTER + IDEAL_APEX;
  const ideal = polyline(
    [
      new Vector3(-TRACK / 2 - 0.4, idealY, -0.1),
      new Vector3(TRACK / 2 + 0.4, idealY, -0.1),
    ],
    palette.ink,
    { width: 1.4, dashed: true, opacity: 0.7 }
  );
  const dots = pointCloud(MAX_DOTS, { size: 26, color, opacity: 0.75 });
  const marks = segments([], color, { width: 3.5 });
  const label = context.label(spec?.label ?? "", {
    color,
    size: "sm",
    short: spec?.short,
  });
  label.position.set(-TRACK / 2 - 1.55, floor + 0.95, 0);
  scene.add(mesh, track, ideal, dots, marks, label);

  const drawn: { x: number; y: number; time: number }[] = [];
  const jumps: Jump[] = [];
  return {
    key: spec?.key ?? "variable",
    name: spec?.label ?? "",
    current: freshBody(),
    previous: freshBody(),
    reset() {
      this.current = freshBody();
      this.previous = freshBody();
      drawn.length = 0;
      jumps.length = 0;
    },
    /** 描画 1 回分：体を置き、描いた位置に点を残す。 */
    place(x: number, y: number, time: number) {
      mesh.position.set(x, floor + y + CENTER, 0);
      drawn.push({ x, y: floor + y + CENTER, time });
      if (drawn.length > MAX_DOTS) {
        drawn.shift();
      }
    },
    landed(jump: { x: number; height: number }, time: number) {
      jumps.push({ ...jump, time });
      if (jumps.length > RECENT_JUMPS) {
        jumps.shift();
      }
    },
    draw(now: number) {
      while ((drawn[0]?.time ?? now) < now - LAP * 0.88) {
        drawn.shift();
      }
      dots.sizes.fill(0);
      for (const [at, dot] of drawn.entries()) {
        dots.positions.set([dot.x, dot.y, -0.05], at * 3);
        dots.sizes[at] = 1;
      }
      dots.commit();
      marks.setPoints(
        jumps
          .filter((jump) => jump.time > now - LAP * 0.95)
          .flatMap((jump) => {
            const y = floor + CENTER + jump.height;
            return [
              new Vector3(jump.x - 0.5, y, 0.02),
              new Vector3(jump.x + 0.5, y, 0.02),
            ];
          })
      );
    },
    heights: () => jumps.map((jump) => jump.height / IDEAL_APEX),
  };
}

/** 描画（上段）と物理の更新（下段）が起きた時刻を並べる帯。 */
function timeline(context: DemoContext) {
  const { canvas, paint } = hudCanvas(context, {
    title: "描画（上）と物理の更新（下）の時刻",
    height: 112,
  });
  const rows = [
    { color: palette.ink, top: 8, times: [] as number[] },
    { color: palette.amber, top: 62, times: [] as number[] },
  ] as const;
  return {
    render: rows[0].times,
    physics: rows[1].times,
    draw(now: number) {
      if (!paint) {
        return;
      }
      paint.clearRect(0, 0, canvas.width, canvas.height);
      for (const { color, top, times } of rows) {
        while ((times[0] ?? now) < now - TIMELINE_SECONDS) {
          times.shift();
        }
        paint.fillStyle = color;
        for (const time of times) {
          const x = canvas.width * (1 - (now - time) / TIMELINE_SECONDS);
          paint.fillRect(x - 2, top, 4, 42);
        }
      }
    },
  };
}

function describe(fps: number, hz: number, jitter: boolean) {
  if (jitter) {
    return "フレームの長さがばらつくので、赤は跳ぶ高さが毎回変わる。黄と青緑は物理を決まった刻みで進めるので、毎回同じ高さになる。";
  }
  if (fps === hz) {
    return "描画と物理の回数が同じで、フレームの長さもそろっている。このときは、3 つとも同じ高さと同じ間隔で動く。";
  }
  if (hz % fps === 0) {
    return `1 フレームに物理がちょうど ${hz / fps} 回進むので、黄も点の間隔がそろう。赤は 1 回の刻みが大きいぶん、跳ぶ高さが低い。`;
  }
  return "1 フレームに進む物理の回数がそろわないので、黄は描いた点の間隔がばらつく。青緑は前後の結果の間を描くので、等間隔になる。";
}

export const demo: DemoModule = {
  alt: "同じジャンプを、時間の進め方だけを変えた 3 本のコースで比べるデモ。フレームの時間でそのまま物理を進める赤は、フレームの長さがばらつくと跳ぶ高さが毎回変わる。決まった刻みで進める黄は毎回同じ高さになるが、描いた点の間隔がそろわない。前後 2 回の物理の結果を補間して描く青緑は、高さも動きのなめらかさもそろう。添えた図は、描画と物理の更新が起きた時刻。",
  camera: { position: [0, 4.9, 19.5], target: [0, 3.35, 0], fov: 33 },
  controls: [
    {
      type: "range",
      key: "fps",
      label: "描画のフレームレート",
      min: 10,
      max: 144,
      step: 1,
      value: 20,
      format: (value) => `${value} fps`,
    },
    {
      type: "toggle",
      key: "jitter",
      label: "フレームの長さのばらつき",
      value: true,
      hint: "ときどき、1 フレームが 4 倍に伸びる引っかかりも起こします。",
    },
    {
      type: "range",
      key: "hz",
      label: "物理の更新回数",
      min: 10,
      max: 120,
      step: 1,
      value: 50,
      format: (value) => `${value} 回/秒`,
    },
    {
      type: "range",
      key: "speed",
      label: "再生速度",
      min: 0.1,
      max: 1,
      step: 0.05,
      value: 0.5,
      format: (value) => `${value} 倍`,
    },
  ],
  legend: [
    ...LANES.map(({ color, label }) => ({ color, label })),
    { color: palette.ink, label: "本来のジャンプの高さ" },
  ],
  setup(context) {
    const { params } = context;
    const lanes = LANES.map((_, index) => createLane(context, index));
    const ticks = timeline(context);
    let random = rng(4);
    let simTime = 0;
    /** 次の描画の時刻と、そのフレームの長さ。 */
    let nextFrame = 0;
    let frameTime = 0;
    let accumulator = 0;

    const schedule = () => {
      frameTime = 1 / Number(params["fps"]);
      if (params["jitter"] === true) {
        const hitch = random() < 0.06 ? 4 : 1;
        frameTime *= (0.6 + random() * 0.8) * hitch;
      }
      nextFrame += frameTime;
    };

    const advance = (lane: (typeof lanes)[number], dt: number, at: number) => {
      Object.assign(lane.previous, lane.current);
      const jump = step(lane.current, dt);
      if (jump) {
        lane.landed(jump, at);
      }
    };

    /** ゲームの 1 フレーム：経過時間を受け取り、物理を進めて、描く。 */
    const gameFrame = (now: number, sinceLast: number, fixedDt: number) => {
      const elapsed = Math.min(sinceLast, LONGEST_FRAME);
      const [variable, ...fixed] = lanes;
      if (variable) {
        // 1. 可変：フレームの時間でそのまま進める
        advance(variable, elapsed, now);
      }
      // 2・3. 固定：時間をためておき、決まった刻みで消化する
      accumulator += elapsed;
      while (accumulator >= fixedDt - 1e-9) {
        accumulator -= fixedDt;
        ticks.physics.push(now - accumulator);
        for (const lane of fixed) {
          advance(lane, fixedDt, now);
        }
      }
      ticks.render.push(now);
      const alpha = Math.max(0, accumulator / fixedDt);
      for (const lane of lanes) {
        const { x, y } =
          lane.key === "interpolated"
            ? between(lane.previous, lane.current, alpha)
            : lane.current;
        lane.place(x, y, now);
      }
    };

    const runUntil = (time: number) => {
      const fixedDt = 1 / Number(params["hz"]);
      const isDue = () => nextFrame <= time;
      // 描画のフレームが来たときだけ進める。それ以外の間は前の絵のまま
      while (isDue()) {
        gameFrame(nextFrame, frameTime, fixedDt);
        schedule();
      }
      simTime = time;
    };

    const restart = () => {
      random = rng(4);
      nextFrame = 0;
      accumulator = 0;
      ticks.render.length = 0;
      ticks.physics.length = 0;
      schedule();
      for (const lane of lanes) {
        lane.reset();
      }
      // 開いた時点で跡が並んでいるよう、1 周半だけ先に進めておく
      runUntil(LAP * 1.5);
    };
    restart();

    const report = (lane: (typeof lanes)[number]) => {
      const percents = lane.heights().map((height) => Math.round(height * 100));
      const low = Math.min(...percents);
      const high = Math.max(...percents);
      context.readout(
        `${lane.name}の高さ`,
        low === high ? `${low}%` : `${low}〜${high}%`
      );
    };

    return {
      change(key) {
        if (key !== "speed") {
          restart();
        }
      },
      update({ dt }) {
        runUntil(simTime + dt * Number(params["speed"]));
        for (const lane of lanes) {
          lane.draw(simTime);
          report(lane);
        }
        ticks.draw(simTime);
        context.caption(
          describe(
            Number(params["fps"]),
            Number(params["hz"]),
            params["jitter"] === true
          )
        );
      },
    };
  },
};
