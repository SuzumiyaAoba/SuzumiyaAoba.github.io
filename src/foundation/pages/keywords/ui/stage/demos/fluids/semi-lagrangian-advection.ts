import {
  Color,
  DataTexture,
  LinearFilter,
  Mesh,
  MeshBasicMaterial,
  PlaneGeometry,
  RGBAFormat,
  SRGBColorSpace,
  Vector2,
  Vector3,
} from "three";
import { clamp, palette, segments, smoothstep, TAU } from "../../kit";
import type { DemoModule, DemoParams } from "../../types";
import { length2 } from "../../numeric";

const N = 112;
const CELLS = N * N;
const PANEL = 2.72;
const GAP = 0.16;
const CENTER_Y = 1.72;
/** 元の絵に戻るまでの時間（秒）。 */
const PERIOD = 8;
/** 何周期たったら、最初の絵からやり直すか。 */
const ROUNDS = 4;
const TRACE_STEPS = 8;
const ROTATION = TAU / PERIOD;
const TWIST = 1.6;
/** 値がこれより大きくならないようにする（素朴な方法は、放っておくと際限なく大きくなる）。 */
const LIMIT = 1e4;
/** 濃淡が元のこの倍率を超えたら、壊れたとみなす。 */
const BROKEN = 1.5;
/** 「回転」で、絵がそのままの形で回る範囲（中心からの距離）。この外は、ずれながら止まっていく。 */
const RIGID = 0.4;

type Field = Float32Array<ArrayBuffer>; // RGB × N × N
type Flow = { u: Float32Array; v: Float32Array };
/** 各マスの中心から流れをたどった先（マスの座標）。 */
type Trace = { x: Float32Array; y: Float32Array };

const paper = new Color("#e6dfd2").convertLinearToSRGB();
const ink = new Color("#3a342d").convertLinearToSRGB();
const disc = new Color("#d8553a").convertLinearToSRGB();
const bar = new Color("#4f9be8").convertLinearToSRGB();

/** 最初の絵：市松模様と、丸と、棒。 */
function initialImage(): Field {
  const field = new Float32Array(CELLS * 3);
  for (let k = 0; k < CELLS; k++) {
    const x = ((k % N) + 0.5) / N;
    const y = (Math.floor(k / N) + 0.5) / N;
    const light = (Math.floor(x * 8) + Math.floor(y * 8)) % 2 === 1;
    let color = light ? paper : ink;
    if (Math.hypot(x - 0.5, y - 0.69) < 0.15) {
      color = disc;
    } else if (Math.abs(x - 0.5) < 0.032 && y > 0.18 && y < 0.5) {
      color = bar;
    }
    color.toArray(field, k * 3);
  }
  return field;
}

/**
 * 中心のまわりを回る速さ（ラジアン/秒）。r は中心からの距離（絵の幅を 1 とする）。
 * 「ねじって戻す」は周期の半分で向きが反転し、「回転」は周期でちょうど 1 周する。
 */
function spin(kind: string, r: number, time: number) {
  if (kind === "rotate") {
    return ROTATION * (1 - smoothstep(0.42, 0.49, r));
  }
  return Math.max(0, 1 - r / 0.5) * TWIST * Math.cos((Math.PI * time) / PERIOD);
}

/** いちばん速い所の速さ（マス/秒）。 */
function topSpeed(kind: string) {
  let top = 0;
  for (let r = 0; r < 0.5; r += 0.002) {
    top = Math.max(top, r * Math.abs(spin(kind, r, 0)) * N);
  }
  return top;
}

/** 流れの速さをマスごとに求める（マス/秒）。 */
function fillFlow(flow: Flow, kind: string, time: number) {
  for (let k = 0; k < CELLS; k++) {
    const x = ((k % N) + 0.5) / N - 0.5;
    const y = (Math.floor(k / N) + 0.5) / N - 0.5;
    const speed = spin(kind, Math.hypot(x, y), time) * N;
    flow.u[k] = -y * speed;
    flow.v[k] = x * speed;
  }
}

const inside = (value: number) => clamp(value, 0, N - 1.001);

/**
 * 絵の中心から見た場所 from を、流れに沿って dt 秒だけさかのぼる（dt が負なら、流れの先へ進む）。
 * 半分だけさかのぼった場所の速度を使う（中点法）ので、渦の中でも曲がり方に沿ってたどれる。
 */
function goBack(from: Vector2, kind: string, time: number, dt: number) {
  const { x, y } = from;
  const half = (spin(kind, length2(x, y), time) * dt) / 2;
  const middleX = x + y * half;
  const middleY = y - x * half;
  const middle = length2(middleX, middleY);
  const turn = spin(kind, middle, time) * dt;
  return from.set(x + middleY * turn, y - middleX * turn);
}

function fillTrace(trace: Trace, kind: string, time: number, dt: number) {
  const at = new Vector2();
  for (let k = 0; k < CELLS; k++) {
    at.set(((k % N) + 0.5) / N - 0.5, (Math.floor(k / N) + 0.5) / N - 0.5);
    goBack(at, kind, time, dt);
    trace.x[k] = inside((at.x + 0.5) * N - 0.5);
    trace.y[k] = inside((at.y + 0.5) * N - 0.5);
  }
}

/** 半ラグランジュ移流：各マスの中心から流れをさかのぼり、たどり着いた場所の値を補間して持ってくる。 */
function semiLagrangian(source: Field, target: Field, trace: Trace) {
  for (let k = 0; k < CELLS; k++) {
    const x = trace.x[k] ?? 0;
    const y = trace.y[k] ?? 0;
    const i = Math.floor(x);
    const j = Math.floor(y);
    const s = x - i;
    const t = y - j;
    const a = (j * N + i) * 3;
    const b = a + N * 3;
    for (let c = 0; c < 3; c++) {
      target[k * 3 + c] =
        ((source[a + c] ?? 0) * (1 - s) + (source[a + 3 + c] ?? 0) * s) *
          (1 - t) +
        ((source[b + c] ?? 0) * (1 - s) + (source[b + 3 + c] ?? 0) * s) * t;
    }
  }
}

/** MacCormack 法：前に進めてから逆に戻し、戻らなかった分（誤差）の半分を補正する。 */
function macCormack(
  source: Field,
  target: Field,
  scratch: readonly [Field, Field],
  upstream: Trace,
  downstream: Trace
) {
  const [forward, back] = scratch;
  semiLagrangian(source, forward, upstream);
  semiLagrangian(forward, back, downstream);
  for (let k = 0; k < CELLS; k++) {
    const i = Math.floor(upstream.x[k] ?? 0);
    const j = Math.floor(upstream.y[k] ?? 0);
    const a = (j * N + i) * 3;
    const b = a + N * 3;
    for (let c = 0; c < 3; c++) {
      const index = k * 3 + c;
      const value =
        (forward[index] ?? 0) +
        ((source[index] ?? 0) - (back[index] ?? 0)) * 0.5;
      // 補正で元になかった明るさが生まれないよう、たどった先の 4 マスの範囲に収める
      const p = source[a + c] ?? 0;
      const q = source[a + 3 + c] ?? 0;
      const r = source[b + c] ?? 0;
      const s = source[b + 3 + c] ?? 0;
      target[index] = Math.min(
        Math.max(value, Math.min(p, q, r, s)),
        Math.max(p, q, r, s)
      );
    }
  }
}

/** 素朴な方法：その場の傾きと速度から、前向きに差分で進める（不安定）。 */
function forwardDifference(
  source: Field,
  target: Field,
  flow: Flow,
  dt: number
) {
  for (let k = 0; k < CELLS; k++) {
    const i = k % N;
    const right = (i < N - 1 ? k + 1 : k) * 3;
    const left = (i > 0 ? k - 1 : k) * 3;
    const above = (k < CELLS - N ? k + N : k) * 3;
    const below = (k >= N ? k - N : k) * 3;
    for (let c = 0; c < 3; c++) {
      const dx = ((source[right + c] ?? 0) - (source[left + c] ?? 0)) / 2;
      const dy = ((source[above + c] ?? 0) - (source[below + c] ?? 0)) / 2;
      const next =
        (source[k * 3 + c] ?? 0) -
        dt * ((flow.u[k] ?? 0) * dx + (flow.v[k] ?? 0) * dy);
      target[k * 3 + c] = clamp(next, -LIMIT, LIMIT);
    }
  }
}

/** 絵の濃淡の強さ（平均からのばらつき）。ぼやけるほど小さくなる。 */
function contrast(field: Field, kind: string) {
  const reach = kind === "rotate" ? RIGID : 1;
  const sum = [0, 0, 0];
  const squares = [0, 0, 0];
  let count = 0;
  for (let k = 0; k < CELLS; k++) {
    const x = ((k % N) + 0.5) / N - 0.5;
    const y = (Math.floor(k / N) + 0.5) / N - 0.5;
    if (x * x + y * y > reach * reach) {
      continue;
    }
    count++;
    for (let c = 0; c < 3; c++) {
      const value = field[k * 3 + c] ?? 0;
      sum[c] = (sum[c] ?? 0) + value;
      squares[c] = (squares[c] ?? 0) + value * value;
    }
  }
  let variance = 0;
  for (let c = 0; c < 3; c++) {
    variance += (squares[c] ?? 0) / count - ((sum[c] ?? 0) / count) ** 2;
  }
  return Math.sqrt(variance);
}

const describe = (params: DemoParams) => {
  if (Number(params["cfl"]) > 2.5) {
    return "1 ステップで何マスも流れても、中央と右は壊れない。補間の回数が減るので、中央のぼやけはむしろ小さくなる。";
  }
  return params["flow"] === "rotate"
    ? "1 周するたびに元の絵へ戻るはずの流れ。中央は回るほどぼやけ、右は丸や棒のふちが残る。"
    : "周期の後半で逆向きに流れ、元の絵へ戻るはずの流れ。中央は補間のたびにぼやけ、右はその誤差を補正する。";
};

export const demo: DemoModule = {
  alt: "流れに乗せて絵を運ぶ（移流する）方法を 3 つ並べて比べるデモ。左の素朴な方法は、その場所の傾きから前向きに計算するので、しま模様が大きくなって絵が壊れる。中央の半ラグランジュ移流は、各マスから流れを逆向きにたどり、たどり着いた場所の色を持ってくるので壊れないが、補間のたびに少しずつぼやける。右の MacCormack 法は、その誤差を見積もって補正するので、模様が長く残る。",
  camera: {
    position: [0, CENTER_Y - 0.28, 6.6],
    target: [0, CENTER_Y - 0.28, 0],
    orbit: false,
  },
  studio: { floor: false },
  controls: [
    {
      type: "select",
      key: "flow",
      label: "流れ",
      value: "twist",
      options: [
        { value: "twist", label: "ねじって戻す" },
        { value: "rotate", label: "回転（周期で 1 周）" },
      ],
    },
    {
      type: "range",
      key: "cfl",
      label: "1 ステップで流れる距離",
      min: 0.25,
      max: 5,
      step: 0.25,
      value: 1.5,
      format: (value) => `最大 ${value} マス`,
      hint: "いちばん速い所で、1 ステップに何マス流れるか。大きいほど、周期あたりのステップ数が減ります。",
    },
    { type: "toggle", key: "trace", label: "逆向きにたどる様子", value: true },
    { type: "button", key: "reset", label: "最初の絵に戻す" },
  ],
  legend: [
    {
      color: palette.amber,
      label: "マスの中心から流れをさかのぼった道筋（8 ステップ分）",
      when: [{ key: "trace", is: [true] }],
    },
  ],
  setup(context) {
    const { scene, params } = context;
    const original = initialImage();
    const panels = [
      "素朴な前進差分",
      "半ラグランジュ移流",
      "MacCormack 法",
    ].map((name, index) => {
      const pixels = new Uint8Array(CELLS * 4).fill(255);
      const texture = context.track(new DataTexture(pixels, N, N, RGBAFormat));
      texture.colorSpace = SRGBColorSpace;
      texture.magFilter = LinearFilter;
      const x = (index - 1) * (PANEL + GAP);
      const mesh = new Mesh(
        new PlaneGeometry(PANEL, PANEL),
        new MeshBasicMaterial({ map: texture, toneMapped: false })
      );
      mesh.position.set(x, CENTER_Y, 0);
      const title = context.label(name, { tone: "strong" });
      title.position.set(x, CENTER_Y + PANEL / 2 + 0.2, 0);
      const result = context.label("", { tone: "muted" });
      result.position.set(x, CENTER_Y - PANEL / 2 - 0.2, 0);
      scene.add(mesh, title, result);
      return {
        x,
        pixels,
        texture,
        result,
        field: new Float32Array(original),
        next: new Float32Array(CELLS * 3),
      };
    });
    const [naive, semi, mac] = panels;
    const scratch = [
      new Float32Array(CELLS * 3),
      new Float32Array(CELLS * 3),
    ] as const;
    const flow: Flow = {
      u: new Float32Array(CELLS),
      v: new Float32Array(CELLS),
    };
    const makeTrace = (): Trace => ({
      x: new Float32Array(CELLS),
      y: new Float32Array(CELLS),
    });
    const upstream = makeTrace();
    const downstream = makeTrace();
    const traces = segments([], palette.amber, { width: 1.6 });
    scene.add(traces);

    let step = 0;
    let round = 0;
    let waiting = 0;
    /** 周期をちょうど割り切るステップ数。向きの反転で、行きと帰りが打ち消し合う。 */
    const stepsPerPeriod = () =>
      Math.max(
        8,
        Math.round(
          (topSpeed(String(params["flow"])) * PERIOD) / Number(params["cfl"])
        )
      );
    const reset = () => {
      step = 0;
      round = 0;
      waiting = 0;
      for (const { field, result } of panels) {
        field.set(original);
        result.setText("");
      }
    };

    const advance = (dt: number, time: number) => {
      const kind = String(params["flow"]);
      fillFlow(flow, kind, time);
      fillTrace(upstream, kind, time, dt);
      fillTrace(downstream, kind, time, -dt);
      if (naive && semi && mac) {
        forwardDifference(naive.field, naive.next, flow, dt);
        semiLagrangian(semi.field, semi.next, upstream);
        macCormack(mac.field, mac.next, scratch, upstream, downstream);
      }
      for (const panel of panels) {
        [panel.field, panel.next] = [panel.next, panel.field];
      }
    };
    /** 周期の終わりに、濃淡がどれだけ残ったかを測る。 */
    const finishRound = () => {
      round++;
      const kind = String(params["flow"]);
      const whole = contrast(original, kind);
      for (const { field, result } of panels) {
        const left = contrast(field, kind) / whole;
        const percent = `${Math.round(left * 100)}%`;
        result.setText(
          left > BROKEN
            ? `${round} 周期後：壊れた`
            : `${round} 周期後：濃淡の ${percent} が残る`,
          left > BROKEN ? "壊れた" : `濃淡 ${percent}`
        );
      }
      // 素朴な方法は壊れたままになるので、周期ごとに元の絵から始める
      naive?.field.set(original);
    };
    const run = (dt: number) => {
      const steps = stepsPerPeriod();
      const stepDt = PERIOD / steps;
      waiting = Math.min(waiting + dt, stepDt * 6);
      while (waiting >= stepDt) {
        waiting -= stepDt;
        if (step >= steps && round >= ROUNDS) {
          reset();
        }
        step = step >= steps ? 0 : step;
        advance(stepDt, (step + 0.5) * stepDt);
        step++;
        if (step === steps) {
          finishRound();
        }
      }
    };

    /** 中央のパネルに、流れをさかのぼった道筋を描く。 */
    const drawTraces = () => {
      const kind = String(params["flow"]);
      const stepDt = PERIOD / stepsPerPeriod();
      const time = step * stepDt;
      const left = (semi?.x ?? 0) - PANEL / 2;
      const bottom = CENTER_Y - PANEL / 2;
      const points: Vector3[] = [];
      const at = new Vector2();
      const mark = () =>
        points.push(
          new Vector3(
            left + (at.x + 0.5) * PANEL,
            bottom + (at.y + 0.5) * PANEL,
            0.02
          )
        );
      for (let k = 0; k < 49; k++) {
        at.set(((k % 7) + 0.5) / 7 - 0.5, (Math.floor(k / 7) + 0.5) / 7 - 0.5);
        for (let s = 0; s < TRACE_STEPS; s++) {
          mark();
          goBack(at, kind, time, stepDt);
          mark();
        }
      }
      traces.setPoints(points);
    };
    const paint = () => {
      for (const { field, pixels, texture } of panels) {
        for (let k = 0; k < CELLS; k++) {
          for (let c = 0; c < 3; c++) {
            pixels[k * 4 + c] = clamp(field[k * 3 + c] ?? 0) * 255;
          }
        }
        texture.needsUpdate = true;
      }
    };

    return {
      action(key) {
        if (key === "reset") {
          reset();
        }
      },
      change(key) {
        if (key === "flow" || key === "cfl") {
          reset();
        }
      },
      update({ dt }) {
        run(dt);
        paint();
        traces.visible = params["trace"] === true;
        if (traces.visible) {
          drawTraces();
        }
        const steps = stepsPerPeriod();
        context.readout("1 周期のステップ数", `${steps}`);
        context.readout("周期の進み", `${Math.round((step / steps) * 100)}%`);
        context.caption(describe(params));
      },
    };
  },
};
