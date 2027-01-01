import { Mesh, SphereGeometry, Vector3 } from "three";
import {
  arrow,
  arrowSegments,
  palette,
  pointCloud,
  polyline,
  segments,
  standard,
} from "../../kit";
import type { DemoContext, DemoModule } from "../../types";

type Vec2 = { x: number; z: number };
type Flow = (at: Vec2) => Vec2;
type Method = "euler" | "rk2" | "rk4";
type FieldKey = "single" | "double";

/** 1 周にかける表示上の時間（秒）。 */
const LAP_SECONDS = 6.5;
/** 正解の道筋を求めるときの刻み。 */
const FINE = 0.005;
/** これより遠くへ離れた粒は、正解の位置から出し直す。 */
const LOST = 5.2;
const HISTORY = 160;
const HEIGHT = 0.16;
const VORTEX_X = 2;

const METHODS: readonly {
  key: Method;
  color: string;
  name: string;
  /** 数値の欄の見出し。 */
  gapLabel: string;
  evaluations: number;
}[] = [
  {
    key: "euler",
    color: palette.coral,
    name: "オイラー法",
    gapLabel: "オイラー法のずれ",
    evaluations: 1,
  },
  {
    key: "rk2",
    color: palette.amber,
    name: "RK2（中点法）",
    gapLabel: "RK2 のずれ",
    evaluations: 2,
  },
  {
    key: "rk4",
    color: palette.cyan,
    name: "RK4",
    gapLabel: "RK4 のずれ",
    evaluations: 4,
  },
];

const FIELDS: Record<FieldKey, { flow: Flow; start: Vec2 }> = {
  single: {
    flow: ({ x, z }) => ({ x: -z, z: x }),
    start: { x: 0, z: 2.5 },
  },
  // 同じ向きに回る 2 つの渦。まとめて囲む道筋は、くびれのある輪になる
  double: {
    flow: ({ x, z }) => {
      const velocity = { x: 0, z: 0 };
      for (const center of [-VORTEX_X, VORTEX_X]) {
        const dx = x - center;
        const spin = 2.6 / (1 + (dx * dx + z * z) * 1.2);
        velocity.x -= z * spin;
        velocity.z += dx * spin;
      }
      return velocity;
    },
    start: { x: 0, z: 1.2 },
  },
};

const add = (p: Vec2, v: Vec2, k: number): Vec2 => ({
  x: p.x + v.x * k,
  z: p.z + v.z * k,
});

type Sample = { at: Vec2; slope: Vec2 };

/** 1 ステップ進め、途中で向きを調べた位置とその向きも返す。 */
function advance(flow: Flow, method: Method, p: Vec2, h: number) {
  const samples: Sample[] = [];
  const f = (at: Vec2) => {
    const slope = flow(at);
    samples.push({ at, slope });
    return slope;
  };
  const k1 = f(p);
  if (method === "euler") {
    return { next: add(p, k1, h), samples };
  }
  const k2 = f(add(p, k1, h / 2));
  if (method === "rk2") {
    // 半歩進んだ所（中点）の向きで 1 歩進む
    return { next: add(p, k2, h), samples };
  }
  const k3 = f(add(p, k2, h / 2));
  const k4 = f(add(p, k3, h));
  return {
    next: {
      x: p.x + (h / 6) * (k1.x + 2 * k2.x + 2 * k3.x + k4.x),
      z: p.z + (h / 6) * (k1.z + 2 * k2.z + 2 * k3.z + k4.z),
    },
    samples,
  };
}

const toVector = (p: Vec2, y = HEIGHT) => new Vector3(p.x, y, p.z);

/** 正解の道筋を 1 周分たどる。どちらの流れも、道筋は閉じた輪になる。 */
function traceLap({ flow, start }: (typeof FIELDS)[FieldKey]) {
  const points = [toVector(start, 0.06)];
  let p = start;
  let period = 0;
  let passedFarSide = false;
  while (period < 60) {
    const { next } = advance(flow, "rk4", p, FINE);
    period += FINE;
    passedFarSide ||= next.z < 0;
    const isBack = passedFarSide && next.z > 0 && p.x * next.x <= 0;
    p = next;
    if (points.length * 0.05 < period) {
      points.push(toVector(p, 0.06));
    }
    if (isBack) {
      break;
    }
  }
  points.push(toVector(start, 0.06));
  return { points, period };
}

/** 流れの向きを示す小さな矢印の格子。 */
function flowArrows(flow: Flow) {
  const up = new Vector3(0, 1, 0);
  const points: Vector3[] = [];
  for (let x = -5.4; x <= 5.41; x += 0.9) {
    for (let z = -3.6; z <= 3.61; z += 0.9) {
      const v = flow({ x, z });
      const speed = Math.hypot(v.x, v.z);
      if (speed > 1e-3) {
        const length = Math.min(0.62, 0.22 + speed * 0.16);
        points.push(
          ...arrowSegments(
            new Vector3(x, 0.03, z),
            new Vector3(v.x, 0, v.z).multiplyScalar(length / speed),
            up
          )
        );
      }
    }
  }
  return points;
}

function createTracer(context: DemoContext, spec: (typeof METHODS)[number]) {
  const { scene } = context;
  const ball = new Mesh(
    new SphereGeometry(0.15, 28, 18),
    standard(spec.color, { emissive: 0.5 })
  );
  ball.castShadow = true;
  const path = polyline([], spec.color, { width: 2.6 });
  const dots = pointCloud(HISTORY, { size: 16, color: spec.color });
  scene.add(ball, path, dots);
  const history: Vector3[] = [];
  return {
    ...spec,
    position: { x: 0, z: 0 },
    restart(at: Vec2) {
      this.position = { ...at };
      history.length = 0;
      history.push(toVector(at));
    },
    moveTo(at: Vec2) {
      this.position = at;
      history.push(toVector(at));
      if (history.length > HISTORY) {
        history.shift();
      }
    },
    draw() {
      ball.position.copy(toVector(this.position));
      path.setPoints(history);
      dots.sizes.fill(0);
      for (const [index, point] of history.entries()) {
        point.toArray(dots.positions, index * 3);
        dots.sizes[index] = 1;
      }
      dots.commit();
    },
  };
}

function describe(h: number, sameCost: boolean) {
  if (sameCost) {
    return "向きを調べる回数を、どの方法も同じにしてある。オイラー法は RK4 の 1 歩を 4 歩に分けて進むが、それでもずれは大きい。";
  }
  if (h < 0.15) {
    return "刻みが細かいと、RK2 と RK4 は白い点線に重なる。オイラー法だけは、細かくしても 1 周ごとに外へずれていく。";
  }
  if (h > 0.6) {
    return "刻みが粗いと、オイラー法は 1 周もせずに飛び去り、RK2 も目に見えてずれる。RK4 は、白い点線のそばに残っている。";
  }
  return "オイラー法は、今いる所の向きにまっすぐ進むので外へ外れる。RK4 は、1 歩の間に 4 か所（矢印）で向きを調べ、平均して進む。";
}

export const demo: DemoModule = {
  alt: "渦を巻く流れに乗せた粒を、オイラー法、2 次のルンゲ・クッタ法（中点法）、4 次のルンゲ・クッタ法で動かして比べるデモ。正しい道筋は白い点線の輪。今いる場所の向きだけで進むオイラー法は外へずれて飛び去る。1 歩の途中の 4 か所で向きを調べて平均する 4 次の方法は、大きな刻みでも点線に重なったまま回り続ける。",
  camera: { position: [0, 8.6, 6.1], target: [0, 0, 0.55] },
  controls: [
    {
      type: "select",
      key: "field",
      label: "流れ",
      value: "single",
      options: [
        { value: "single", label: "1 つの渦" },
        { value: "double", label: "2 つの渦" },
      ],
    },
    {
      type: "range",
      key: "h",
      label: "時間刻み h",
      min: 0.05,
      max: 0.8,
      step: 0.05,
      value: 0.4,
    },
    {
      type: "toggle",
      key: "sameCost",
      label: "計算の回数をそろえる",
      value: false,
      hint: "RK4 の 1 歩の間に、RK2 は 2 歩、オイラー法は 4 歩進めます。",
    },
    {
      type: "toggle",
      key: "samples",
      label: "RK4 が向きを調べる場所",
      value: true,
    },
  ],
  legend: [
    ...METHODS.map(({ color, name }) => ({ color, label: name })),
    { color: palette.ink, label: "正しい道筋" },
  ],
  setup(context) {
    const { scene, params } = context;
    const tracers = METHODS.map((spec) => createTracer(context, spec));
    const reference = polyline([], palette.ink, { width: 1.8, dashed: true });
    const arrows = segments([], "#8792a8", { width: 1.5, opacity: 0.65 });
    scene.add(reference, arrows);
    const probes = Array.from({ length: 4 }, () => {
      const probe = arrow(palette.ink, {
        radius: 0.028,
        headLength: 0.16,
        emissive: 0.6,
        overlay: true,
      });
      scene.add(probe);
      return probe;
    });

    let field = FIELDS.single;
    let period = 1;
    let exact: Vec2 = field.start;
    let samples: Sample[] = [];
    let pending = 0;

    const stepAll = (h: number) => {
      const sameCost = params["sameCost"] === true;
      for (let rest = Math.round(h / FINE); rest > 0; rest--) {
        exact = advance(field.flow, "rk4", exact, FINE).next;
      }
      for (const tracer of tracers) {
        const count = sameCost ? 4 / tracer.evaluations : 1;
        for (let index = 0; index < count; index++) {
          const result = advance(
            field.flow,
            tracer.key,
            tracer.position,
            h / count
          );
          tracer.moveTo(result.next);
          if (tracer.key === "rk4") {
            ({ samples } = result);
          }
        }
        if (Math.hypot(tracer.position.x, tracer.position.z) > LOST) {
          tracer.restart(exact);
        }
      }
    };

    const restart = () => {
      field = params["field"] === "double" ? FIELDS.double : FIELDS.single;
      const lap = traceLap(field);
      ({ period } = lap);
      reference.setPoints(lap.points);
      arrows.setPoints(flowArrows(field.flow));
      exact = field.start;
      samples = [];
      pending = 0;
      for (const tracer of tracers) {
        tracer.restart(field.start);
      }
      // 開いた時点でずれが見えるよう、1 周近くまで先に進めておく
      const h = Number(params["h"]);
      for (let time = h; time < period * 0.85; time += h) {
        stepAll(h);
      }
    };
    restart();

    return {
      change(key) {
        if (key !== "samples") {
          restart();
        }
      },
      update({ dt }) {
        const h = Number(params["h"]);
        pending += (dt * period) / LAP_SECONDS;
        while (pending >= h) {
          pending -= h;
          stepAll(h);
        }
        for (const tracer of tracers) {
          tracer.draw();
          const gap = Math.hypot(
            tracer.position.x - exact.x,
            tracer.position.z - exact.z
          );
          context.readout(
            tracer.gapLabel,
            gap < 0.0005 ? "0.001 m 未満" : `${gap.toFixed(3)} m`
          );
        }
        for (const [index, probe] of probes.entries()) {
          const sample = samples[index];
          probe.visible = params["samples"] === true && sample !== undefined;
          if (sample && probe.visible) {
            probe.set(
              toVector(sample.at, HEIGHT + 0.1),
              new Vector3(sample.slope.x, 0, sample.slope.z).multiplyScalar(
                Math.max(0.2, h * 0.6)
              )
            );
          }
        }
        context.caption(describe(h, params["sameCost"] === true));
      },
    };
  },
};
