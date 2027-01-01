import {
  CircleGeometry,
  InstancedMesh,
  Matrix4,
  Mesh,
  MeshBasicMaterial,
  PlaneGeometry,
  Vector3,
} from "three";
import { TAU, palette, pointCloud, polyline, rng, segments } from "../../kit";
import type { DemoContext, DemoModule } from "../../types";
import { length2 } from "../../numeric";

/** 的の半分の幅と、左右の的の中心の、中央からの距離。 */
const HALF = 1.95;
const SIDE = 2.5;
const BOARD_Y = 0.92;
/** 的の下に置くヒストグラムの、横軸の高さと、密度 1 あたりの高さ。 */
const BASE_Y = -2.42;
const DENSITY_HEIGHT = 2.3;
const TALLEST = 1.2;
const MAX = 2000;
const BINS = 28;
/** ヒストグラムの範囲（σ の倍数）。 */
const RANGE = 3.5;
const FLASHES = 24;
const FLASH_SECONDS = 0.25;

type Method = "gaussian" | "disk" | "square" | "radius" | "sum";
type Pair = readonly [number, number];

const NAMES: Record<Method, string> = {
  gaussian: "正規分布",
  disk: "円の中に一様",
  square: "四角の中に一様",
  radius: "距離だけ正規分布",
  sum: "一様乱数 3 個の和",
};
const isMethod = (value: unknown): value is Method =>
  typeof value === "string" && value in NAMES;

/** ボックス＝ミュラー法。2 つの一様乱数から、2 つの独立した正規乱数を作る。 */
function gaussianPair(random: () => number): Pair {
  const radius = Math.sqrt(-2 * Math.log(1 - random()));
  const angle = TAU * random();
  return [radius * Math.cos(angle), radius * Math.sin(angle)];
}

const onCircle = (radius: number, random: () => number): Pair => {
  const angle = TAU * random();
  return [radius * Math.cos(angle), radius * Math.sin(angle)];
};

/** 縦と横のずれ（σ の倍数）。円と四角は、縦も横も標準偏差が 1 になる大きさにそろえる。 */
const OFFSETS: Record<Method, (random: () => number) => Pair> = {
  gaussian: gaussianPair,
  disk: (random) => onCircle(2 * Math.sqrt(random()), random),
  square: (random) => [
    (random() * 2 - 1) * Math.sqrt(3),
    (random() * 2 - 1) * Math.sqrt(3),
  ],
  radius: (random) => onCircle(gaussianPair(random)[0], random),
  sum: (random) => {
    const total = () => (random() + random() + random() - 1.5) * 2;
    return [total(), total()];
  },
};

const normal = (x: number) => Math.exp((-x * x) / 2) / Math.sqrt(TAU);

const CAPTIONS: Record<Method, string> = {
  gaussian: "",
  disk: "右は、同じ大きさのばらつきを円の中に一様に散らした。中心に集まらず、ふちに境目ができる。",
  square:
    "右は、縦と横をそれぞれ一様に選んだ。四角く広がり、角にも中心と同じ確率で当たる。",
  radius:
    "右は、中心からの距離だけを正規分布にした。面積の小さい中心に、弾が集まりすぎる。",
  sum: "右は、一様乱数を 3 個ずつ足した。形は正規分布に近いが、縦も横も 3σ より外には出ない。",
};

const RINGS = [1, 2, 3];
/** 初めから当たっている弾の数。 */
const ALREADY = 200;

/** 1 枚の的と、横のずれのヒストグラム。 */
function target(context: DemoContext, x: number) {
  const { scene } = context;
  const board = new Mesh(
    new PlaneGeometry(HALF * 2, HALF * 2),
    new MeshBasicMaterial({ color: "#cfc8b8", toneMapped: false })
  );
  board.position.set(x, BOARD_Y, 0);
  const cross = segments(
    [
      new Vector3(x - HALF, BOARD_Y, 0.004),
      new Vector3(x + HALF, BOARD_Y, 0.004),
      new Vector3(x, BASE_Y, 0.004),
      new Vector3(x, BOARD_Y + HALF, 0.004),
    ],
    "#8d8576",
    { width: 1.2 }
  );
  const rings = segments([], "#b5542e", { width: 2 });
  const holes = new InstancedMesh(
    new CircleGeometry(0.03, 10),
    new MeshBasicMaterial({ color: "#1c1a18" }),
    MAX
  );
  holes.position.set(x, BOARD_Y, 0.01);
  holes.frustumCulled = false;
  holes.count = 0;
  const flash = pointCloud(FLASHES, {
    size: 26,
    color: palette.amber,
    additive: true,
  });
  flash.position.set(x, BOARD_Y, 0.03);
  const bars = new InstancedMesh(
    new PlaneGeometry(1, 1).translate(0, 0.5, 0),
    new MeshBasicMaterial({ color: palette.sky, toneMapped: false }),
    BINS
  );
  bars.position.set(x, BASE_Y, 0);
  bars.frustumCulled = false;
  const curve = polyline([], palette.ink, { width: 2.2 });
  curve.position.set(x, BASE_Y, 0.02);
  const axis = segments(
    [new Vector3(x - HALF, BASE_Y, 0), new Vector3(x + HALF, BASE_Y, 0)],
    palette.muted,
    { width: 1.4 }
  );
  const name = context.label("", { tone: "strong" });
  name.position.set(x, BASE_Y - 0.33, 0);
  const tags = RINGS.map((k) =>
    context.label(`${k}σ`, { tone: "muted", color: "#8f3d1c", short: "" })
  );
  scene.add(
    board,
    cross,
    rings,
    holes,
    flash,
    bars,
    curve,
    axis,
    name,
    ...tags
  );

  const matrix = new Matrix4();
  const shots: Pair[] = [];
  const recent: { x: number; y: number; age: number }[] = [];
  let next = 0;
  let sigma = 1;

  const reset = (method: Method, size: number) => {
    sigma = size;
    shots.length = 0;
    recent.length = 0;
    next = 0;
    holes.count = 0;
    name.setText(NAMES[method]);
    rings.setPoints(
      RINGS.flatMap((k) =>
        Array.from({ length: 96 }, (_, step) => [step, step + 1])
          .flat()
          .map(
            (step) =>
              new Vector3(
                x + Math.cos((step / 96) * TAU) * k * sigma,
                BOARD_Y + Math.sin((step / 96) * TAU) * k * sigma,
                0.006
              )
          )
      )
    );
    for (const [index, tag] of tags.entries()) {
      tag.position.set(x, BOARD_Y - (index + 1) * sigma - 0.1, 0.05);
    }
    curve.setPoints(
      Array.from({ length: 81 }, (_, index) => {
        const t = (index / 80) * 2 * RANGE - RANGE;
        return new Vector3(t * sigma, normal(t) * DENSITY_HEIGHT, 0);
      })
    );
  };

  /** 1 発撃つ。いちばん古い穴から消していく。 */
  const shoot = ([dx, dy]: Pair) => {
    shots[next] = [dx, dy];
    matrix.makeTranslation(dx * sigma, dy * sigma, 0);
    holes.setMatrixAt(next, matrix);
    holes.instanceMatrix.needsUpdate = true;
    next = (next + 1) % MAX;
    holes.count = shots.length;
    recent.unshift({ x: dx * sigma, y: dy * sigma, age: 0 });
    recent.length = Math.min(recent.length, FLASHES);
  };

  const drawFlashes = (dt: number) => {
    for (const [index, hit] of recent.entries()) {
      hit.age += dt;
      flash.positions.set([hit.x, hit.y, 0], index * 3);
      flash.sizes[index] = Math.max(0, 1 - hit.age / FLASH_SECONDS);
    }
    flash.geometry.setDrawRange(0, recent.length);
    flash.commit();
  };

  /** 円に入った割合と、横のずれの分布を数え直す。 */
  const count = () => {
    const inside = [0, 0, 0];
    const histogram = new Float32Array(BINS);
    for (const [dx, dy] of shots) {
      const distance = length2(dx, dy);
      for (const [index, total] of inside.entries()) {
        inside[index] = total + (distance <= index + 1 ? 1 : 0);
      }
      const bin = Math.floor(((dx + RANGE) / (2 * RANGE)) * BINS);
      histogram[bin] = (histogram[bin] ?? 0) + 1;
    }
    const total = Math.max(1, shots.length);
    const width = (2 * RANGE) / BINS;
    for (const [index, value] of histogram.entries()) {
      const height = (value / total / width) * DENSITY_HEIGHT;
      matrix.makeScale(
        width * sigma * 0.86,
        Math.max(1e-4, Math.min(TALLEST, height)),
        1
      );
      matrix.setPosition((-RANGE + (index + 0.5) * width) * sigma, 0, 0);
      bars.setMatrixAt(index, matrix);
    }
    bars.instanceMatrix.needsUpdate = true;
    return inside.map((value) => `${((value / total) * 100).toFixed(0)}%`);
  };
  /** 当たった光と集計を描き直し、円の内側に入った割合を返す。 */
  const update = (dt: number) => {
    drawFlashes(dt);
    return count();
  };
  const dispose = () => {
    holes.dispose();
    bars.dispose();
  };
  return { reset, shoot, update, dispose, shots };
}

export const demo: DemoModule = {
  alt: "2 枚の的に弾を撃ち込み、ばらつきの作り方を比べるデモ。左は正規分布で、中心の近くに多く当たり、外へ行くほどまれになる。右は、円の中に一様、四角の中に一様、中心からの距離だけ正規分布、一様乱数 3 個の和から選べる。1σ・2σ・3σ の円の内側に入った弾の割合を数え、的の下に、横のずれのヒストグラムと正規分布の曲線を重ねる。",
  camera: {
    position: [-0.62, 0, 11.6],
    target: [-0.62, 0, 0],
    orbit: false,
    fov: 30,
  },
  studio: { floor: false, fog: false, shadows: false },
  controls: [
    {
      type: "select",
      key: "method",
      label: "右の的のばらつき",
      value: "disk",
      options: [
        { value: "disk", label: NAMES.disk },
        { value: "square", label: NAMES.square },
        { value: "radius", label: NAMES.radius },
        { value: "sum", label: NAMES.sum },
      ],
    },
    {
      type: "range",
      key: "sigma",
      label: "ばらつきの大きさ σ",
      min: 0.3,
      max: 0.6,
      step: 0.05,
      value: 0.5,
    },
    {
      type: "range",
      key: "rate",
      label: "1 秒に撃つ弾の数",
      min: 5,
      max: 300,
      step: 5,
      value: 100,
    },
  ],
  legend: [
    { color: "#b5542e", label: "1σ・2σ・3σ の円" },
    { color: palette.sky, label: "横のずれのヒストグラム" },
    { color: palette.ink, label: "正規分布の曲線" },
  ],
  setup(context) {
    const { params } = context;
    const left = target(context, -SIDE);
    const right = target(context, SIDE);
    const random = rng(8);
    let settings = "";
    let method: Method = "disk";
    let budget = 0;

    return {
      update({ dt }) {
        const { method: chosen } = params;
        const now = `${String(chosen)}|${String(params["sigma"])}`;
        if (now !== settings && isMethod(chosen)) {
          settings = now;
          method = chosen;
          left.reset("gaussian", Number(params["sigma"]));
          right.reset(method, Number(params["sigma"]));
          budget = ALREADY;
          context.caption(CAPTIONS[method]);
        }
        budget += dt * Number(params["rate"]);
        while (budget >= 1) {
          budget -= 1;
          left.shoot(OFFSETS.gaussian(random));
          right.shoot(OFFSETS[method](random));
        }
        const inside = [left.update(dt), right.update(dt)];
        context.readout("弾の数", String(left.shots.length));
        for (const [index, k] of RINGS.entries()) {
          context.readout(
            `${k}σ の内側（左 / 右）`,
            inside.map((side) => side[index] ?? "").join(" / ")
          );
        }
      },
      dispose() {
        left.dispose();
        right.dispose();
      },
    };
  },
};
