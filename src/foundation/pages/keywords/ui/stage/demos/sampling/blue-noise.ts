import { convergenceChart } from "../../charts";
import type { Curve } from "../../charts";
import { flatStage, pixelPicture } from "../../flat-stage";
import { clamp, fixedStep, palette, rng } from "../../kit";
import type { DemoContext, DemoModule } from "../../types";
import { hudGraph, isHudOverStage } from "../../widgets";

/** 乱数の表の 1 辺。絵の上には、これをくり返し並べて使う。 */
const TABLE = 64;
/** 点の周りの混み具合を測るガウス関数の広がりと、打ち切る距離（画素）。 */
const SIGMA = 1.5;
const REACH = 8;
const GOLDEN = 0.618033988749895;
const FRAMES_PER_SECOND = 30;
const MOST_FRAMES = 64;
const FRAME_MARKS = new Set([1, 2, 4, 8, 16, 32, 64]);
/** 平均する正方形の 1 辺の画素数。 */
const BLOCKS = [1, 2, 4, 8, 16];
const SHOWN_BLOCK = 4;

/**
 * ボイド・アンド・クラスター法で、0〜1 の値が均等に散らばる表を作る。
 * 点の周りの混み具合をガウス関数の和で測り、すいた所から順に番号を付けていく。
 */
function voidAndCluster(size: number, seed: number) {
  const total = size * size;
  const width = REACH * 2 + 1;
  const weights = Array.from({ length: width * width }, (_, index) => {
    const dx = (index % width) - REACH;
    const dy = Math.floor(index / width) - REACH;
    return Math.exp(-(dx * dx + dy * dy) / (2 * SIGMA * SIGMA));
  });
  const crowd = new Float64Array(total);
  const isOn = new Uint8Array(total);
  const put = (index: number, sign: 1 | -1) => {
    isOn[index] = sign === 1 ? 1 : 0;
    const column = index % size;
    const row = Math.floor(index / size);
    for (const [at, weight] of weights.entries()) {
      // 端は反対側とつながっているものとして足す
      const x = (column + (at % width) - REACH + size) % size;
      const y = (row + Math.floor(at / width) - REACH + size) % size;
      crowd[y * size + x] = (crowd[y * size + x] ?? 0) + sign * weight;
    }
  };
  /** 点のある所で、最も混んだ場所。 */
  const tightest = () => {
    let best = 0;
    let most = Number.NEGATIVE_INFINITY;
    for (let index = 0; index < total; index++) {
      const value = crowd[index] ?? 0;
      if (isOn[index] === 1 && value > most) {
        most = value;
        best = index;
      }
    }
    return best;
  };
  /** 点のない所で、最もすいた場所。 */
  const emptiest = () => {
    let best = 0;
    let least = Number.POSITIVE_INFINITY;
    for (let index = 0; index < total; index++) {
      const value = crowd[index] ?? 0;
      if (isOn[index] === 0 && value < least) {
        least = value;
        best = index;
      }
    }
    return best;
  };

  // でたらめに置いた点を、混んだ所からすいた所へ、動かなくなるまで移す
  const random = rng(seed);
  const first = Math.floor(total / 10);
  let placed = 0;
  while (placed < first) {
    const index = Math.floor(random() * total);
    if (isOn[index] === 0) {
      put(index, 1);
      placed++;
    }
  }
  for (let move = 0; move < total; move++) {
    const from = tightest();
    put(from, -1);
    const to = emptiest();
    put(to, 1);
    if (from === to) {
      break;
    }
  }

  const table = new Float32Array(total);
  const start = new Uint8Array(isOn);
  // 最初の点には、混んだ所から取り除きながら、大きい番号から付ける
  for (let rank = first - 1; rank >= 0; rank--) {
    const index = tightest();
    put(index, -1);
    table[index] = (rank + 0.5) / total;
  }
  for (const [index, on] of start.entries()) {
    if (on === 1) {
      put(index, 1);
    }
  }
  // 残りには、最もすいた所へ点を足しながら、続きの番号を付ける
  for (let rank = first; rank < total; rank++) {
    const index = emptiest();
    put(index, 1);
    table[index] = (rank + 0.5) / total;
  }
  return table;
}

/** 周波数ごとの強さ（2 次元のフーリエ変換）。平均が 1 になるように割り、低い周波数を中心に並べる。 */
function spectrumOf(table: Float32Array) {
  const turn = (step: number) => ((step % TABLE) * 2 * Math.PI) / TABLE;
  const cos = Array.from({ length: TABLE }, (_, step) => Math.cos(turn(step)));
  const sin = Array.from({ length: TABLE }, (_, step) => Math.sin(turn(step)));
  const re = new Float64Array(TABLE * TABLE);
  const im = new Float64Array(TABLE * TABLE);
  for (let row = 0; row < TABLE; row++) {
    for (let k = 0; k < TABLE; k++) {
      for (let x = 0; x < TABLE; x++) {
        const value = (table[row * TABLE + x] ?? 0) - 0.5;
        const at = row * TABLE + k;
        re[at] = (re[at] ?? 0) + value * (cos[(k * x) % TABLE] ?? 0);
        im[at] = (im[at] ?? 0) - value * (sin[(k * x) % TABLE] ?? 0);
      }
    }
  }
  const power = new Float32Array(TABLE * TABLE);
  // 0〜1 に一様な値の分散は 1/12
  const mean = (TABLE * TABLE) / 12;
  for (let k = 0; k < TABLE; k++) {
    for (let l = 0; l < TABLE; l++) {
      let real = 0;
      let imaginary = 0;
      for (let y = 0; y < TABLE; y++) {
        const c = cos[(l * y) % TABLE] ?? 0;
        const s = sin[(l * y) % TABLE] ?? 0;
        const a = re[y * TABLE + k] ?? 0;
        const b = im[y * TABLE + k] ?? 0;
        real += a * c + b * s;
        imaginary += b * c - a * s;
      }
      const column = (k + TABLE / 2) % TABLE;
      const row = (l + TABLE / 2) % TABLE;
      power[row * TABLE + column] = (real ** 2 + imaginary ** 2) / mean;
    }
  }
  return power;
}

/** 中心からの距離（周波数の高さ）ごとに、強さを平均する。 */
function radialMean(power: Float32Array) {
  const bins = 16;
  const sums = Array.from({ length: bins }, () => ({ sum: 0, count: 0 }));
  for (const [index, value] of power.entries()) {
    const dx = (index % TABLE) - TABLE / 2;
    const dy = Math.floor(index / TABLE) - TABLE / 2;
    const bin = sums[Math.floor((Math.hypot(dx, dy) / (TABLE / 2)) * bins)];
    if (bin && index !== (TABLE / 2) * (TABLE + 1)) {
      bin.sum += value;
      bin.count++;
    }
  }
  const means = sums.map(({ sum, count }) => sum / Math.max(1, count));
  return (t: number) => {
    const at = clamp(t * bins - 0.5, 0, bins - 1);
    const low = Math.floor(at);
    const a = means[low] ?? 0;
    return a + ((means[low + 1] ?? a) - a) * (at - low);
  };
}

/** 絵の明るさ（光の量）。u は左から右、v は上から下へ 0〜1。 */
function brightness(u: number, v: number) {
  const radius = 0.3;
  const x = (u - 0.42) / radius;
  const y = (v - 0.45) / radius;
  const depth = 1 - x * x - y * y;
  if (depth > 0) {
    // 左上から照らした球
    const light = Math.max(0, -0.5 * x - 0.62 * y + 0.6 * Math.sqrt(depth));
    return 0.03 + 0.85 * light;
  }
  if (v > 0.64) {
    const shade = Math.exp(
      -(((u - 0.56) / 0.27) ** 2) - ((v - 0.78) / 0.07) ** 2
    );
    return (0.28 + 0.4 * u) * (1 - 0.9 * shade);
  }
  return 0.03 + 0.45 * u;
}

/** 直近の数枚だけの和。古い 1 枚を引き、新しい 1 枚を足す。 */
function slidingSum(size: number) {
  const frames: Uint8Array[] = [];
  const sum = new Uint16Array(size);
  const push = (frame: Uint8Array, most: number) => {
    frames.push(frame);
    for (let index = 0; index < size; index++) {
      sum[index] = (sum[index] ?? 0) + (frame[index] ?? 0);
    }
    while (frames.length > most) {
      const oldest = frames.shift();
      for (let index = 0; index < size; index++) {
        sum[index] = (sum[index] ?? 0) - (oldest?.[index] ?? 0);
      }
    }
  };
  return { sum, push };
}

/** block × block 画素の平均どうしを比べた、誤差の二乗平均。 */
function blockError(
  shown: ArrayLike<number>,
  target: ArrayLike<number>,
  size: number,
  block: number
) {
  let squares = 0;
  let count = 0;
  for (let top = 0; top + block <= size; top += block) {
    for (let left = 0; left + block <= size; left += block) {
      let difference = 0;
      for (let at = 0; at < block * block; at++) {
        const index =
          (top + Math.floor(at / block)) * size + left + (at % block);
        difference += (shown[index] ?? 0) - (target[index] ?? 0);
      }
      squares += (difference / (block * block)) ** 2;
      count++;
    }
  }
  return Math.sqrt(squares / count);
}

/** 2 枚の絵の間と、周りの余白。 */
const marginOf = (isWide: boolean) => (isWide ? 16 : 12);
/** 絵の 1 辺の画素数。狭い画面では、1 画素を 2 × 2 の大きさにして、2 枚がちょうど並ぶ数にする。 */
const pictureSize = ({ canvas }: DemoContext) =>
  isHudOverStage()
    ? 128
    : Math.max(48, Math.floor((canvas.clientWidth - marginOf(false) * 3) / 4));

const percent = (value: number) => `${(value * 100).toFixed(1)}%`;

type View = "picture" | "threshold" | "spectrum" | "temporal";
const isView = (value: unknown): value is View =>
  value === "picture" ||
  value === "threshold" ||
  value === "spectrum" ||
  value === "temporal";

/** 画素ごとの値（0〜1）を、白黒の濃さで描く。 */
const paint = (
  panel: ReturnType<typeof pixelPicture>,
  columns: number,
  valueAt: (index: number) => number
) => {
  for (let row = 0; row < columns; row++) {
    for (let column = 0; column < columns; column++) {
      panel.setPixel(column, row, 255 * clamp(valueAt(row * columns + column)));
    }
  }
  panel.commit();
};

/** 光の量を、画面に出す値に直す。 */
const encode = (light: number) => light ** (1 / 2.2);

export const demo: DemoModule = {
  alt: "ふつうの乱数（白色雑音）とブルーノイズを、並べて比べるデモ。球の絵を白と黒の点だけで描くと、白色雑音ではざらざらしたむらが出て、ブルーノイズでは粒がそろい、離れて見ると濃淡がなめらかに見える。乱数の表をしきい値で切ると、ブルーノイズの点は、どの割合でも均等に散らばる。周波数で見ると、ブルーノイズの中心は暗く、大きなむらの成分がほとんどない。毎フレーム値をずらして平均すると、少ない枚数でもとの絵に近づく。",
  camera: { position: [0, 0, 10], target: [0, 0, 0], orbit: false, fov: 40 },
  studio: { floor: false, fog: false, shadows: false },
  controls: [
    {
      type: "select",
      key: "view",
      label: "見るもの",
      value: "picture",
      options: [
        { value: "picture", label: "絵を白と黒だけで描く" },
        { value: "threshold", label: "表をしきい値で切る" },
        { value: "spectrum", label: "周波数ごとの強さ" },
        { value: "temporal", label: "フレームを重ねて平均する" },
      ],
    },
    {
      type: "range",
      key: "threshold",
      label: "しきい値（白い点の割合）",
      min: 0.02,
      max: 0.98,
      step: 0.01,
      value: 0.1,
      when: { key: "view", is: ["threshold"] },
    },
    {
      type: "range",
      key: "frames",
      label: "平均するフレームの数",
      min: 0,
      max: 6,
      step: 1,
      value: 3,
      format: (value) => String(2 ** value),
      when: { key: "view", is: ["temporal"] },
    },
  ],
  legend: [
    { color: palette.coral, label: "白色雑音（ふつうの乱数）" },
    { color: palette.sky, label: "ブルーノイズ" },
  ],
  setup(context) {
    const { scene, params } = context;
    const size = pictureSize(context);
    const pixels = size * size;
    const random = rng(3);
    const white = new Float32Array(pixels).map(() => random());
    const blue = voidAndCluster(TABLE, 7);
    const blueAt = (index: number) =>
      blue[
        (Math.floor(index / size) % TABLE) * TABLE + ((index % size) % TABLE)
      ] ?? 0;
    const picture = new Float32Array(pixels).map((_, index) =>
      brightness(
        ((index % size) + 0.5) / size,
        (Math.floor(index / size) + 0.5) / size
      )
    );

    const left = pixelPicture(context, size);
    const right = pixelPicture(context, size);
    const side = pixelPicture(context, 128);
    const leftLabel = context.label("白色雑音（ふつうの乱数）", {
      color: palette.coral,
      short: "白色雑音",
    });
    const rightLabel = context.label("ブルーノイズ", { color: palette.sky });
    const sideLabel = context.label("", { tone: "muted", short: "" });
    scene.add(
      left.mesh,
      right.mesh,
      side.mesh,
      leftLabel,
      rightLabel,
      sideLabel
    );
    flatStage(context, ({ width, height, isWide, at, put, crisp }) => {
      const gap = marginOf(isWide);
      const text = isWide ? 28 : 24;
      const large = crisp(
        isWide ? 384 : Math.min((width - gap * 3) / 2, height - gap - text),
        size
      );
      const top = isWide ? gap : Math.round((height - large - text) / 2);
      const from = isWide ? gap : Math.round((width - large * 2 - gap) / 2);
      put(left.mesh, { left: from, top, width: large });
      put(right.mesh, { left: from + large + gap, top, width: large });
      const under = top + large + text * 0.6;
      leftLabel.position.copy(at(from + large / 2, under));
      rightLabel.position.copy(at(from + large * 1.5 + gap, under));
      // 右の空きに、もとの絵や表を小さく置く。狭い画面では場所がないので出さない
      const rest = width - from - large * 2 - gap * 3;
      const small = crisp(rest, 128);
      side.mesh.visible = isWide && small <= rest;
      sideLabel.visible = side.mesh.visible;
      put(side.mesh, { left: width - gap - small, top, width: small });
      sideLabel.position.copy(
        at(width - gap - small / 2, top + small + text * 0.6)
      );
    });

    const blockChart = convergenceChart(context, {
      title: "近くの画素を平均した後の誤差",
      xMax: 256,
      yMin: 0.001,
      yMax: 0.6,
    });
    const frameChart = convergenceChart(context, {
      title: "平均した枚数と、残る誤差",
      xMax: MOST_FRAMES,
      yMin: 0.008,
      yMax: 0.6,
    });
    const spectrumChart = hudGraph(context, {
      title: "周波数ごとの強さ（平均が 1）",
      max: 2,
      xStart: "大きなむら",
      xLabel: "細かい粒",
    });

    /** しきい値の表と比べて、白と黒の 2 つの値にする。 */
    const compare = (
      target: ArrayLike<number>,
      noiseAt: (index: number) => number
    ) => {
      const result = new Uint8Array(pixels);
      for (let index = 0; index < pixels; index++) {
        result[index] = (target[index] ?? 0) > noiseAt(index) ? 1 : 0;
      }
      return result;
    };
    const whiteFrame = () => compare(picture, random);
    const blueFrame = (frame: number) =>
      compare(picture, (index) => (blueAt(index) + frame * GOLDEN) % 1);

    const showTwoTone = (target: ArrayLike<number>) => {
      const results = [
        compare(target, (index) => white[index] ?? 0),
        compare(target, blueAt),
      ] as const;
      paint(left, size, (index) => results[0][index] ?? 0);
      paint(right, size, (index) => results[1][index] ?? 0);
      const curves = results.map((result, index): Curve => ({
        color: index === 0 ? palette.coral : palette.sky,
        points: BLOCKS.map((block) => [
          block * block,
          blockError(result, target, size, block),
        ]),
      }));
      blockChart.draw(curves, SHOWN_BLOCK * SHOWN_BLOCK);
      context.readout(
        `${SHOWN_BLOCK} × ${SHOWN_BLOCK} 画素の平均の誤差（左 / 右）`,
        curves
          .map((curve) =>
            percent(blockChart.valueAt(curve, SHOWN_BLOCK * SHOWN_BLOCK))
          )
          .join(" / ")
      );
    };

    const showSpectrum = () => {
      // 左の表も、同じ大きさの 64 × 64 を切り出して比べる
      const cut = new Float32Array(TABLE * TABLE).map(
        (_, index) =>
          white[Math.floor(index / TABLE) * size + (index % TABLE)] ?? 0
      );
      const powers = [spectrumOf(cut), spectrumOf(blue)] as const;
      for (const [index, panel] of [left, right].entries()) {
        const power = powers[index];
        paint(panel, size, (at) => {
          const column = Math.floor(((at % size) / size) * TABLE);
          const row = Math.floor((Math.floor(at / size) / size) * TABLE);
          return Math.sqrt(power?.[row * TABLE + column] ?? 0) / 2;
        });
      }
      spectrumChart.setSeries([
        { fn: radialMean(powers[0]), color: palette.coral },
        { fn: radialMean(powers[1]), color: palette.sky },
      ]);
    };

    /** 重ねた枚数ごとの誤差。画面に出す計算とは別に、先に 64 枚を重ねて求める。 */
    const measureFrames = () => {
      const sums = [slidingSum(pixels), slidingSum(pixels)] as const;
      const points: [number, number][][] = [[], []];
      for (let frame = 1; frame <= MOST_FRAMES; frame++) {
        sums[0].push(whiteFrame(), MOST_FRAMES);
        sums[1].push(blueFrame(frame), MOST_FRAMES);
        if (FRAME_MARKS.has(frame)) {
          for (const [index, { sum }] of sums.entries()) {
            const mean = Array.from(sum, (value) => value / frame);
            points[index]?.push([frame, blockError(mean, picture, size, 1)]);
          }
        }
      }
      return points.map((own, index): Curve => ({
        color: index === 0 ? palette.coral : palette.sky,
        points: own,
      }));
    };
    let frameCurves: Curve[] | null = null;

    let settings = "";
    let history = [slidingSum(pixels), slidingSum(pixels)] as const;
    let frame = 0;
    let tick = fixedStep(1 / FRAMES_PER_SECOND, 2);

    const addFrame = (most: number) => {
      frame++;
      history[0].push(whiteFrame(), most);
      history[1].push(blueFrame(frame), most);
    };
    const showAverage = (most: number) => {
      const [whiteSum, blueSum] = history;
      paint(left, size, (at) => encode((whiteSum.sum[at] ?? 0) / most));
      paint(right, size, (at) => encode((blueSum.sum[at] ?? 0) / most));
    };
    const beginTemporal = (most: number) => {
      frameCurves ??= measureFrames();
      history = [slidingSum(pixels), slidingSum(pixels)] as const;
      tick = fixedStep(1 / FRAMES_PER_SECOND, 2);
      for (let added = 0; added < most; added++) {
        addFrame(most);
      }
      showAverage(most);
      frameChart.draw(frameCurves, most);
      context.readout(
        "残る誤差（左 / 右）",
        frameCurves
          .map((curve) => percent(frameChart.valueAt(curve, most)))
          .join(" / ")
      );
    };

    const showSide = (isTable: boolean) => {
      paint(side, 128, (index) => {
        const column = index % 128;
        const row = Math.floor(index / 128);
        return isTable
          ? (blue[Math.floor(row / 2) * TABLE + Math.floor(column / 2)] ?? 0)
          : encode(brightness((column + 0.5) / 128, (row + 0.5) / 128));
      });
      sideLabel.setText(isTable ? "ブルーノイズの表" : "もとの絵", "");
    };

    const begin = (view: View, most: number) => {
      const isTwoTone = view === "picture" || view === "threshold";
      blockChart.setVisible(isTwoTone);
      frameChart.setVisible(view === "temporal");
      spectrumChart.setVisible(view === "spectrum");
      context.readout(
        `${SHOWN_BLOCK} × ${SHOWN_BLOCK} 画素の平均の誤差（左 / 右）`,
        ""
      );
      context.readout("残る誤差（左 / 右）", "");
      showSide(view === "threshold" || view === "spectrum");
      if (view === "picture") {
        showTwoTone(picture);
      } else if (view === "threshold") {
        showTwoTone(new Float32Array(pixels).fill(Number(params["threshold"])));
      } else if (view === "spectrum") {
        showSpectrum();
      } else {
        beginTemporal(most);
      }
    };

    const captions: Record<View, (most: number) => string> = {
      picture: () =>
        "濃淡を、白い点の密度で表した。白色雑音はざらつき、ブルーノイズは粒がそろって見える。",
      threshold: () =>
        "値がしきい値より小さい画素を白くした。ブルーノイズの点は、どの割合で切っても均等に散らばる。",
      spectrum: () =>
        "中心が大きなむら、外側が細かい粒の強さ。ブルーノイズは中心が暗く、大きなむらを含まない。",
      temporal: (most) =>
        most === 1
          ? "平均せずに、毎フレーム違う乱数で描いた。このままでは、どちらもちらつく。"
          : `毎フレーム乱数を変え、直近の ${most} 枚を平均した。ブルーノイズの表は、黄金比ずつずらして使う。`,
    };

    return {
      update({ dt }) {
        const { view } = params;
        if (!isView(view)) {
          return;
        }
        const most = 2 ** Number(params["frames"]);
        const now = [view, params["threshold"], most].join("|");
        if (now !== settings) {
          settings = now;
          begin(view, most);
        }
        if (view === "temporal") {
          const before = frame;
          tick(dt, () => addFrame(most));
          if (frame !== before) {
            showAverage(most);
          }
        }
        context.caption(captions[view](most));
      },
    };
  },
};
