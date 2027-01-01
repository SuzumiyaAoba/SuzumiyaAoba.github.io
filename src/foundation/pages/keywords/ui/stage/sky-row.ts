import {
  BufferAttribute,
  BufferGeometry,
  Group,
  InstancedMesh,
  Matrix4,
  Mesh,
  MeshBasicMaterial,
  PlaneGeometry,
  Vector3,
} from "three";
import { pixelPicture } from "./flat-stage";
import type { FlatStage } from "./flat-stage";
import { clamp, palette, pointCloud, polyline, rng, segments } from "./kit";
import type { DemoContext } from "./types";

/** 分布の表の区間の数と、ヒストグラムの棒の数。 */
const BINS = 256;
const BARS = 48;
const CURVE_STEPS = 320;
/** 標本を選んだ場所の目印と、CDF を読む線の数。 */
const MARKS = 160;
const READS = 4;

const sunAt = (x: number) => 2.4 * Math.exp(-(((x - 0.72) / 0.035) ** 2));
/** 空の 1 行の明るさ。広い空と、細く明るい太陽。 */
const skyAt = (x: number) =>
  0.1 + 0.3 * Math.exp(-(((x - 0.62) / 0.2) ** 2)) + sunAt(x);
/** 太陽とは別の所を多く選ぶ重み。 */
const elsewhereAt = (x: number) =>
  0.1 + 1.2 * Math.exp(-(((x - 0.26) / 0.07) ** 2));

export type RowPlan = "uniform" | "matched" | "mismatched";

/** 重みを区間ごとの確率に直し、累積和（CDF）を作る。 */
function distribution(weightAt: (x: number) => number) {
  const weights = Array.from({ length: BINS }, (_, bin) =>
    weightAt((bin + 0.5) / BINS)
  );
  const total = weights.reduce((sum, weight) => sum + weight, 0);
  const cdf = [0];
  for (const weight of weights) {
    cdf.push((cdf.at(-1) ?? 0) + weight / total);
  }
  cdf[BINS] = 1;
  const binAt = (x: number) => Math.min(BINS - 1, Math.floor(x * BINS));
  /** x での確率密度。0〜1 の全体で足すと 1 になる。 */
  const density = (x: number) => ((weights[binAt(x)] ?? 0) / total) * BINS;
  /** x までの確率の合計。 */
  const cumulative = (x: number) => {
    const bin = binAt(x);
    const from = cdf[bin] ?? 0;
    return from + ((cdf[bin + 1] ?? 1) - from) * (x * BINS - bin);
  };
  /** 縦軸の u から、CDF の曲線に当たる x を読む。 */
  const inverse = (u: number) => {
    let low = 0;
    let high = BINS - 1;
    while (low < high) {
      const middle = Math.floor((low + high) / 2);
      if ((cdf[middle + 1] ?? 1) > u) {
        high = middle;
      } else {
        low = middle + 1;
      }
    }
    const from = cdf[low] ?? 0;
    const share = (cdf[low + 1] ?? 1) - from;
    return (low + (share > 0 ? (u - from) / share : 0.5)) / BINS;
  };
  return { density, cumulative, inverse };
}
const PLANS: Record<RowPlan, ReturnType<typeof distribution>> = {
  uniform: distribution(() => 1),
  matched: distribution(skyAt),
  mismatched: distribution(elsewhereAt),
};

const integrate = (valueAt: (x: number) => number, steps = 20_000) => {
  let sum = 0;
  for (let step = 0; step < steps; step++) {
    sum += valueAt((step + 0.5) / steps);
  }
  return sum / steps;
};
/** 空の 1 行の明るさの平均。これを標本から見積もる。 */
export const ROW_ANSWER = integrate(skyAt);

/** count 個の標本で見積もったときの、正解に対する誤差の割合。 */
export const rowError = (plan: RowPlan, count: number) => {
  const { density } = PLANS[plan];
  const square = integrate((x) => skyAt(x) ** 2 / density(x));
  return Math.sqrt(Math.max(0, square - ROW_ANSWER ** 2) / count) / ROW_ANSWER;
};

/** 標本を 1 つ選び、場所と f ÷ p を返す。 */
export const drawFromRow = (plan: RowPlan, u: number) => {
  const { density, inverse } = PLANS[plan];
  const x = inverse(u);
  return { x, ratio: skyAt(x) / density(x) };
};

/** 光の量を、画面の 0〜255 の値に直す。 */
const tone = (value: number) => 255 * clamp(value) ** (1 / 2.2);

/** 空の色。明るさをそのまま見せると太陽しか見えないので、暗い側を持ち上げる。 */
function paintSky(context: DemoContext) {
  const strip = pixelPicture(context, 512, 1);
  for (let column = 0; column < 512; column++) {
    const x = (column + 0.5) / 512;
    const light = skyAt(x);
    const heat = clamp(sunAt(x) / 2.4) ** 2.2;
    strip.setPixel(
      column,
      0,
      tone(light * 0.42 + heat),
      tone(light * 0.68 + heat * 0.86),
      tone(light * 1.25 + heat * 0.5)
    );
  }
  strip.commit();
  return strip.mesh;
}

/** 曲線の下を塗った面。 */
function filledCurve(valueAt: (x: number) => number, color: string) {
  const positions = new Float32Array((CURVE_STEPS + 1) * 6);
  const faces: number[] = [];
  for (let step = 0; step <= CURVE_STEPS; step++) {
    const x = step / CURVE_STEPS;
    positions.set([x, 0, 0, x, valueAt(x), 0], step * 6);
    if (step < CURVE_STEPS) {
      const at = step * 2;
      faces.push(at, at + 2, at + 1, at + 1, at + 2, at + 3);
    }
  }
  const geometry = new BufferGeometry();
  geometry.setAttribute("position", new BufferAttribute(positions, 3));
  geometry.setIndex(faces);
  return new Mesh(
    geometry,
    new MeshBasicMaterial({
      color,
      transparent: true,
      opacity: 0.22,
      depthWrite: false,
      toneMapped: false,
    })
  );
}

/** 図の軸の線。 */
const axis = (points: readonly [number, number][]) =>
  segments(
    points.map(([x, y]) => new Vector3(x, y, 0)),
    palette.muted,
    { width: 1.3, opacity: 0.8 }
  );

/**
 * 空の 1 行から標本を選ぶ図。上に明るさと標本のヒストグラム、下に累積分布（CDF）を描き、
 * CDF の縦軸の u から標本の場所を読む線を、上の図までつなぐ。
 */
export function skyRow(context: DemoContext) {
  const group = new Group();
  const upper = new Group();
  const lower = new Group();
  const strip = paintSky(context);

  // 縦の目盛りは、面積を 1 にそろえた明るさの、最大の値に合わせる
  const highest =
    Math.max(
      ...Array.from({ length: CURVE_STEPS }, (_, step) =>
        skyAt(step / CURVE_STEPS)
      )
    ) / ROW_ANSWER;
  const scaled = (value: number) => value / (highest * 1.06);
  const curveOf = (valueAt: (x: number) => number, z: number) =>
    Array.from({ length: CURVE_STEPS + 1 }, (_, step) => {
      const x = step / CURVE_STEPS;
      return new Vector3(x, valueAt(Math.min(x, 1 - 1e-6)), z);
    });
  const lightAt = (x: number) => scaled(skyAt(x) / ROW_ANSWER);
  const plan = polyline([], palette.lime, { width: 2.6 });
  const bars = new InstancedMesh(
    new PlaneGeometry(0.86 / BARS, 1).translate(0, 0.5, 0),
    new MeshBasicMaterial({
      color: palette.sky,
      transparent: true,
      opacity: 0.55,
      depthWrite: false,
      toneMapped: false,
    }),
    BARS
  );
  bars.frustumCulled = false;
  bars.position.z = 0.01;
  upper.add(
    filledCurve(lightAt, palette.amber),
    bars,
    polyline(curveOf(lightAt, 0.02), palette.amber, { width: 2.6 }),
    plan,
    axis([
      [0, 0],
      [1, 0],
    ])
  );

  const cdf = polyline([], palette.violet, { width: 3 });
  const reads = segments([], palette.ink, { width: 1.5, opacity: 0.75 });
  const marks = pointCloud(MARKS, { size: 13, color: palette.sky });
  lower.add(
    cdf,
    reads,
    marks,
    axis([
      [0, 0],
      [1, 0],
      [0, 0],
      [0, 1],
      [0, 1],
      [1, 1],
    ])
  );
  const title = context.label("累積分布（CDF）", {
    color: palette.violet,
    short: "CDF",
  });
  const ends = [
    context.label("u = 1", { tone: "muted", short: "1" }),
    context.label("u = 0", { tone: "muted", short: "0" }),
  ];
  group.add(strip, upper, lower, title, ...ends);

  /** 目印を置く高さ。下の図の高さを 1 とした、上の図との間。 */
  let gapInLower = 0.12;
  const place = ({ isWide, at, put, width }: FlatStage) => {
    const left = isWide ? 64 : 26;
    const span = (isWide ? width - 264 : width - 12) - left;
    const rows = isWide
      ? { strip: [16, 26], upper: [54, 182], lower: [276, 170] }
      : { strip: [8, 10], upper: [24, 100], lower: [148, 100] };
    const [stripTop = 0, stripHeight = 0] = rows.strip;
    const [upperTop = 0, upperHeight = 0] = rows.upper;
    const [lowerTop = 0, lowerHeight = 0] = rows.lower;
    put(strip, { left, top: stripTop, width: span, height: stripHeight });
    put(upper, { left, top: upperTop, width: span, height: upperHeight });
    put(lower, { left, top: lowerTop, width: span, height: lowerHeight });
    // 曲線の右下には、読み取りの線が通らない
    title.position.copy(
      at(
        left + span - (isWide ? 74 : 30),
        lowerTop + lowerHeight - (isWide ? 24 : 16)
      )
    );
    ends[0]?.position.copy(at(left - (isWide ? 28 : 10), lowerTop));
    ends[1]?.position.copy(
      at(left - (isWide ? 28 : 10), lowerTop + lowerHeight)
    );
    gapInLower = (lowerTop - upperTop - upperHeight) / lowerHeight;
  };

  const counts = new Float32Array(BARS);
  const matrix = new Matrix4();
  let recent: { u: number; x: number }[] = [];
  let total = 0;
  let random = rng(21);

  const drawBars = () => {
    for (const [bar, count] of counts.entries()) {
      // 棒の面積の合計を 1 にそろえ、確率密度と同じ目盛りで比べる
      const height = total > 0 ? scaled((count / total) * BARS) : 0;
      matrix.makeScale(1, Math.min(1.08, Math.max(1e-4, height)), 1);
      matrix.setPosition((bar + 0.5) / BARS, 0, 0);
      bars.setMatrixAt(bar, matrix);
    }
    bars.instanceMatrix.needsUpdate = true;
  };
  const drawMarks = () => {
    const markY = 1 + gapInLower * 0.6;
    for (const [index, { x }] of recent.entries()) {
      marks.positions.set([x, markY, 0.03], index * 3);
    }
    marks.geometry.setDrawRange(0, recent.length);
    marks.commit();
    reads.setPoints(
      recent
        .slice(-READS)
        .flatMap(({ u, x }) => [
          new Vector3(0, u, 0.02),
          new Vector3(x, u, 0.02),
          new Vector3(x, u, 0.02),
          new Vector3(x, markY, 0.02),
        ])
    );
  };

  /** 選び方を替えて、標本を選び直す。 */
  const restart = (kind: RowPlan) => {
    const { density, cumulative } = PLANS[kind];
    plan.setPoints(curveOf((x) => scaled(density(x)), 0.04));
    cdf.setPoints(curveOf(cumulative, 0.01));
    counts.fill(0);
    recent = [];
    total = 0;
    random = rng(21);
    drawBars();
    drawMarks();
  };
  /** 標本を 1 つ選んで図に加え、その f ÷ p を返す。 */
  const add = (kind: RowPlan) => {
    const u = random();
    const { x, ratio } = drawFromRow(kind, u);
    const bar = Math.min(BARS - 1, Math.floor(x * BARS));
    counts[bar] = (counts[bar] ?? 0) + 1;
    total++;
    recent.push({ u, x });
    if (recent.length > MARKS) {
      recent.shift();
    }
    return ratio;
  };
  const commit = () => {
    drawBars();
    drawMarks();
  };
  return { group, place, restart, add, commit, total: () => total };
}
