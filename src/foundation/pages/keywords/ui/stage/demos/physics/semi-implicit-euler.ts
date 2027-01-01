import {
  AdditiveBlending,
  BoxGeometry,
  Group,
  Mesh,
  SphereGeometry,
  Sprite,
  SpriteMaterial,
  Vector3,
} from "three";
import {
  clamp,
  fixedStep,
  glowSprite,
  palette,
  polyline,
  segments,
  standard,
  TAU,
  trail,
} from "../../kit";
import type { DemoContext, DemoModule } from "../../types";
import { historyGraph } from "../../widgets";

type Kind = "orbit" | "spring";
type Method = "explicit" | "semi" | "exact";
type State = { x: number; y: number; vx: number; vy: number };

/** 太陽の引力の強さ（万有引力定数 × 質量）。1 周が約 6 秒になる値。 */
const GM = 27;
/** 軌道の中で太陽にいちばん近い所の距離と、軌道の長半径。 */
const NEAREST = 2.4;
const SEMI_MAJOR = 2.9;
const START_SPEED = Math.sqrt(GM * (2 / NEAREST - 1 / SEMI_MAJOR));
/** これより遠くへ出た惑星は、飛び去ったものとして最初の位置から出し直す。 */
const ESCAPE_RADIUS = 6;
const SPRING_K = 3;
const SPRING_AMPLITUDE = 1.4;
/** 揺れがこの幅を超えた箱は、最初の位置から揺らし直す。 */
const SPRING_LIMIT = 2.8;
/** 開いた時点で差が見えるよう、この秒数だけ先に計算しておく。 */
const LEAD = 6.6;
/** これより刻みが細かいときは、説明文を「細かくしても残るずれ」の話に変える。 */
const FINE_HZ = 60;
const TRAIL_RATE = 30;
const LANE = 1.9;
const BOX = 0.7;
const WALL_X = -4.2;
const PLANET_Y = 0.6;

const METHODS: readonly { key: Method; color: string; label: string }[] = [
  { key: "explicit", color: palette.coral, label: "陽的オイラー法" },
  { key: "semi", color: palette.cyan, label: "半陰的オイラー法" },
  { key: "exact", color: palette.ink, label: "正確な解" },
];

/** 軌道なら太陽の引力、ばねならフックの法則。 */
function acceleration(kind: Kind, x: number, y: number) {
  if (kind === "spring") {
    return { ax: -SPRING_K * x, ay: 0 };
  }
  const r = Math.hypot(x, y);
  const factor = -GM / (r * r * r);
  return { ax: factor * x, ay: factor * y };
}

const startState = (kind: Kind): State =>
  kind === "spring"
    ? { x: SPRING_AMPLITUDE, y: 0, vx: 0, vy: 0 }
    : { x: NEAREST, y: 0, vx: 0, vy: START_SPEED };

function energy(kind: Kind, state: State) {
  const kinetic = 0.5 * (state.vx * state.vx + state.vy * state.vy);
  return kind === "spring"
    ? kinetic + 0.5 * SPRING_K * state.x * state.x
    : kinetic - GM / Math.hypot(state.x, state.y);
}

/** 1 周（1 往復）の中での位置を角度で表す。 */
const phase = (kind: Kind, state: State) =>
  kind === "spring"
    ? Math.atan2(-state.vx / Math.sqrt(SPRING_K), state.x)
    : Math.atan2(state.y, state.x);

const isLost = (kind: Kind, state: State) =>
  kind === "spring"
    ? Math.abs(state.x) > SPRING_LIMIT
    : Math.hypot(state.x, state.y) > ESCAPE_RADIUS;

const add = (s: State, d: State, k: number): State => ({
  x: s.x + d.x * k,
  y: s.y + d.y * k,
  vx: s.vx + d.vx * k,
  vy: s.vy + d.vy * k,
});

/** 比べる相手：同じ 1 ステップをさらに 8 分割した 4 次のルンゲ・クッタ法。 */
function stepExact(kind: Kind, state: State, dt: number) {
  const derivative = (s: State): State => {
    const { ax, ay } = acceleration(kind, s.x, s.y);
    return { x: s.vx, y: s.vy, vx: ax, vy: ay };
  };
  const h = dt / 8;
  for (let sub = 0; sub < 8; sub++) {
    const k1 = derivative(state);
    const k2 = derivative(add(state, k1, h / 2));
    const k3 = derivative(add(state, k2, h / 2));
    const k4 = derivative(add(state, k3, h));
    for (const key of ["x", "y", "vx", "vy"] as const) {
      state[key] += (h / 6) * (k1[key] + 2 * k2[key] + 2 * k3[key] + k4[key]);
    }
  }
}

function step(kind: Kind, method: Method, state: State, dt: number) {
  if (method === "exact") {
    stepExact(kind, state, dt);
    return;
  }
  const { ax, ay } = acceleration(kind, state.x, state.y);
  if (method === "explicit") {
    // 位置を「古い速度」で進めてから、速度を更新する
    state.x += state.vx * dt;
    state.y += state.vy * dt;
    state.vx += ax * dt;
    state.vy += ay * dt;
    return;
  }
  // 速度を先に更新し、「新しい速度」で位置を進める
  state.vx += ax * dt;
  state.vy += ay * dt;
  state.x += state.vx * dt;
  state.y += state.vy * dt;
}

/** 太陽を焦点に置いた楕円。引力だけで動く惑星の正確な軌道になる。 */
function exactOrbit() {
  const eccentricity = 1 - NEAREST / SEMI_MAJOR;
  const semiMinor = SEMI_MAJOR * Math.sqrt(1 - eccentricity * eccentricity);
  return Array.from({ length: 129 }, (_, index) => {
    const angle = (index / 128) * TAU;
    return new Vector3(
      SEMI_MAJOR * (Math.cos(angle) - eccentricity),
      PLANET_Y,
      -semiMinor * Math.sin(angle)
    );
  });
}

function orbitView(context: DemoContext) {
  const root = new Group();
  context.scene.add(root);
  const sun = new Mesh(
    new SphereGeometry(0.5, 40, 24),
    standard("#ffcf6b", { emissive: 1.4 })
  );
  sun.position.y = PLANET_Y;
  const halo = new Sprite(
    new SpriteMaterial({
      map: glowSprite(),
      color: "#ff9f43",
      opacity: 0.55,
      blending: AdditiveBlending,
      depthWrite: false,
    })
  );
  halo.position.copy(sun.position);
  halo.scale.setScalar(3.2);
  root.add(
    sun,
    halo,
    polyline(exactOrbit(), palette.ink, { width: 1.5, dashed: true })
  );
  const planets = METHODS.map(({ key, color }) => {
    const ball = new Mesh(
      new SphereGeometry(key === "exact" ? 0.13 : 0.2, 24, 16),
      standard(color, { emissive: 0.5 })
    );
    ball.castShadow = true;
    const path = trail(480, color, { width: 2.6 });
    path.visible = false;
    root.add(ball, path);
    return { ball, path, drawsPath: key !== "exact" };
  });
  return {
    root,
    restart: (index: number) => planets[index]?.path.reset(),
    record: (states: readonly State[]) => {
      for (const [index, { ball, path, drawsPath }] of planets.entries()) {
        const state = states[index];
        if (state && drawsPath) {
          ball.position.set(state.x, PLANET_Y, -state.y);
          path.push(ball.position);
        }
      }
    },
    draw: (states: readonly State[]) => {
      for (const [index, { ball }] of planets.entries()) {
        const state = states[index];
        if (state) {
          ball.position.set(state.x, PLANET_Y, -state.y);
        }
      }
    },
  };
}

/** ばねのコイルの形。 */
const coilPoints = (from: number, to: number, lane: number) => {
  const turns = 12;
  return Array.from({ length: turns * 10 + 1 }, (_, index) => {
    const t = index / (turns * 10);
    const angle = t * turns * TAU;
    return new Vector3(
      from + (to - from) * t,
      BOX / 2 + Math.sin(angle) * 0.2,
      lane + Math.cos(angle) * 0.2
    );
  });
};

function springView(context: DemoContext) {
  const root = new Group();
  context.scene.add(root);
  const depth = LANE * 2 + 1.4;
  const wall = new Mesh(
    new BoxGeometry(0.3, 1.5, depth),
    standard("#4a5568", { roughness: 0.6 })
  );
  wall.position.set(WALL_X - 0.15, 0.75, 0);
  wall.castShadow = true;
  // 正しい揺れ幅：箱の両端が届く位置
  const edge = SPRING_AMPLITUDE + BOX / 2;
  const limits = segments(
    [-edge, edge].flatMap((x) => [
      new Vector3(x, 0.02, -depth / 2),
      new Vector3(x, 0.02, depth / 2),
    ]),
    palette.ink,
    { width: 1.6 }
  );
  root.add(wall, limits);
  const lanes = METHODS.map(({ color }, index) => {
    const z = (index - 1) * LANE;
    const box = new Mesh(
      new BoxGeometry(BOX, BOX, BOX),
      standard(color, { roughness: 0.5 })
    );
    box.castShadow = true;
    box.position.set(0, BOX / 2, z);
    const coil = polyline([], "#b9b2a6", { width: 2.2 });
    const marks = segments([], color, { width: 3 });
    root.add(box, coil, marks);
    return { z, box, coil, marks, peaks: [] as number[], last: 0 };
  });
  return {
    root,
    restart: (index: number) => {
      const lane = lanes[index];
      if (lane) {
        lane.peaks.length = 0;
        lane.last = 0;
      }
    },
    record: (states: readonly State[]) => {
      // 折り返した所を覚えておき、床に印を付ける
      for (const [index, lane] of lanes.entries()) {
        const { x = 0, vx = 0 } = states[index] ?? {};
        if (lane.last * vx < 0) {
          lane.peaks.push(x);
          if (lane.peaks.length > 6) {
            lane.peaks.shift();
          }
        }
        lane.last = vx;
      }
    },
    draw: (states: readonly State[]) => {
      for (const [index, lane] of lanes.entries()) {
        const x = states[index]?.x ?? 0;
        lane.box.position.x = x;
        lane.coil.setPoints(coilPoints(WALL_X, x - BOX / 2, lane.z));
        lane.marks.setPoints(
          lane.peaks.flatMap((peak) => {
            const at = peak + Math.sign(peak) * (BOX / 2);
            return [
              new Vector3(at, 0.03, lane.z - 0.55),
              new Vector3(at, 0.03, lane.z + 0.55),
            ];
          })
        );
      }
    },
  };
}

function describe(kind: Kind, hz: number, escapes: number) {
  if (kind === "spring") {
    return hz >= FINE_HZ
      ? "刻みが細かいと赤の揺れはゆっくり広がるが、往復するたびに大きくなることは変わらない。青緑は同じ幅で揺れ続ける。"
      : "赤は往復するたびに揺れが大きくなり、青緑は床の白い線で示した正しい幅で揺れ続ける。計算の量は同じで、順番だけが違う。";
  }
  if (escapes > 0) {
    return `赤は画面の外へ飛び去ったので、最初の位置から出し直した（${escapes} 回目）。青緑は、何周しても白い楕円の近くを回っている。`;
  }
  return hz >= FINE_HZ
    ? "刻みが細かいと赤の軌道はゆっくり広がるが、同じ向きにずれ続けることは変わらない。青緑は白い楕円の近くを回り続ける。"
    : "赤は古い速度で位置を進めるので、少しずつ外へ出て軌道が広がる。青緑は新しい速度で進め、白い楕円の近くを回り続ける。";
}

const signedPercent = (value: number) =>
  `${value < 0 ? "−" : "+"}${Math.abs(value * 100).toFixed(1)}%`;

export const demo: DemoModule = {
  alt: "同じ位置と速さから始めた惑星を、陽的オイラー法、半陰的オイラー法、正確な解の 3 つで動かして比べるデモ。位置を先に進める陽的オイラー法の惑星は、回るたびに軌道が広がって画面の外へ飛び去る。速度を先に更新する半陰的オイラー法の惑星は、正確な楕円の近くを回り続ける。ばねにつないだ箱に切り替えると、陽的オイラー法の箱だけ揺れが大きくなっていく。",
  camera: { position: [-0.2, 9.4, 6.5], target: [-0.4, 0, 0.35] },
  controls: [
    {
      type: "select",
      key: "scene",
      label: "題材",
      value: "orbit",
      options: [
        { value: "orbit", label: "惑星の軌道" },
        { value: "spring", label: "ばねの振動" },
      ],
    },
    {
      type: "range",
      key: "hz",
      label: "物理の更新回数",
      min: 5,
      max: 120,
      step: 1,
      value: 30,
      format: (value) => `${value} 回/秒`,
      hint: "少ないほど 1 回の時間刻みが大きくなり、誤差が目立ちます。",
    },
    {
      type: "range",
      key: "speed",
      label: "再生速度",
      min: 0.25,
      max: 4,
      step: 0.25,
      value: 1,
      format: (value) => `${value} 倍`,
    },
  ],
  legend: METHODS.map(({ color, label }) => ({ color, label })),
  setup(context) {
    const { params } = context;
    const views = { orbit: orbitView(context), spring: springView(context) };
    const graph = historyGraph(context, {
      title: "エネルギーのずれ（0 が正しい）",
      min: -0.2,
      max: 1,
      seconds: 14,
      series: METHODS.map(({ color }) => ({ color })),
    });

    let kind: Kind = "orbit";
    let hz = 30;
    let run = fixedStep(1 / hz);
    let sinceRecord = 0;
    let runners = METHODS.map(({ key }) => ({
      method: key,
      state: startState(kind),
      turns: 0,
      restarts: 0,
    }));
    const errorOf = (state: State) => {
      const start = energy(kind, startState(kind));
      return (energy(kind, state) - start) / Math.abs(start);
    };

    const advance = () => {
      const h = 1 / hz;
      const view = views[kind];
      for (const [index, runner] of runners.entries()) {
        const before = phase(kind, runner.state);
        step(kind, runner.method, runner.state, h);
        const turned = phase(kind, runner.state) - before;
        runner.turns += (turned - Math.round(turned / TAU) * TAU) / TAU;
        if (isLost(kind, runner.state)) {
          runner.state = startState(kind);
          runner.turns = 0;
          runner.restarts++;
          view.restart(index);
        }
      }
      sinceRecord += h;
      const states = runners.map(({ state }) => state);
      if (kind === "spring" || sinceRecord >= 1 / TRAIL_RATE - 1e-6) {
        sinceRecord = 0;
        view.record(states);
      }
      graph.push(states.map(errorOf), h);
    };

    const restart = () => {
      kind = params["scene"] === "spring" ? "spring" : "orbit";
      hz = Number(params["hz"]);
      run = fixedStep(1 / hz, 60);
      sinceRecord = 0;
      graph.clear();
      runners = METHODS.map(({ key }) => ({
        method: key,
        state: startState(kind),
        turns: 0,
        restarts: 0,
      }));
      for (const [index] of METHODS.entries()) {
        views.orbit.restart(index);
        views.spring.restart(index);
      }
      views.orbit.root.visible = kind === "orbit";
      views.spring.root.visible = kind === "spring";
      for (let count = Math.round(LEAD * hz); count > 0; count--) {
        advance();
      }
    };
    restart();

    const report = (index: number, label: string) => {
      const runner = runners[index];
      if (!runner) {
        return;
      }
      const turns = Math.max(0, runner.turns).toFixed(1);
      context.readout(
        label,
        `${turns} ${kind === "spring" ? "往復" : "周"}・エネルギー ${signedPercent(errorOf(runner.state))}`
      );
    };

    return {
      change(key) {
        if (key !== "speed") {
          restart();
        }
      },
      update({ dt }) {
        run(clamp(dt * Number(params["speed"]), 0, 0.2), advance);
        views[kind].draw(runners.map(({ state }) => state));
        report(0, "陽的オイラー法");
        report(1, "半陰的オイラー法");
        context.caption(describe(kind, hz, runners[0]?.restarts ?? 0));
      },
    };
  },
};
