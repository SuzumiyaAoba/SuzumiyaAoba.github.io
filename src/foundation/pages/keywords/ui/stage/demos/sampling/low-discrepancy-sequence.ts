import { Group, Vector3 } from "three";
import { convergenceChart } from "../../charts";
import { flatStage, pixelPicture } from "../../flat-stage";
import { palette, pointCloud, rng, segments } from "../../kit";
import type { DemoContext, DemoModule } from "../../types";

type Pair = readonly [number, number];

const MOST = 1024;
/** 影の絵の 1 辺の画素数と、1 フレームに調べる光線のおよその数。 */
const PIXELS = 128;
const RAYS_PER_FRAME = 700_000;
/** 正解とみなす影を求めるときの、1 画素あたりの光線の数。 */
const REFERENCE_RAYS = 256;
/** 点の数が 2 倍になるまでの秒数。 */
const DOUBLING_SECONDS = 0.7;

/** 整数 index を base 進数で書き、桁の並びを小数点の反対側へ裏返す。 */
function radicalInverse(index: number, base: number) {
  let result = 0;
  let digit = 1 / base;
  for (let rest = index; rest > 0; rest = Math.floor(rest / base)) {
    result += (rest % base) * digit;
    digit /= base;
  }
  return result;
}

/** ソボル列の 2 次元目。桁が立っている所の方向数を、排他的論理和で重ねる。 */
function sobolSecond(index: number) {
  let direction = 0x80_00_00_00;
  let result = 0;
  for (let rest = index; rest > 0; rest >>>= 1) {
    if (rest & 1) {
      result ^= direction;
    }
    direction = (direction ^ (direction >>> 1)) >>> 0;
  }
  return (result >>> 0) / 2 ** 32;
}

/** x³ = x + 1 の解の逆数。R2 列が 1 回に進む幅。 */
const STEP = 1 / 1.324717957244746;

type Sequence = {
  name: string;
  short: string;
  color: string;
  point: (index: number, random: () => number) => Pair;
};
const SEQUENCES: readonly [Sequence, Sequence, Sequence, Sequence] = [
  {
    name: "でたらめ",
    short: "でたらめ",
    color: palette.coral,
    point: (_, random) => [random(), random()],
  },
  {
    name: "ハルトン列（2, 3）",
    short: "ハルトン",
    color: palette.amber,
    point: (index) => [
      radicalInverse(index + 1, 2),
      radicalInverse(index + 1, 3),
    ],
  },
  {
    name: "ソボル列",
    short: "ソボル",
    color: palette.lime,
    point: (index) => [radicalInverse(index, 2), sobolSecond(index)],
  },
  {
    name: "R2 列",
    short: "R2",
    color: palette.sky,
    point: (index) => [
      (0.5 + STEP * (index + 1)) % 1,
      (0.5 + STEP * STEP * (index + 1)) % 1,
    ],
  },
];

const pointsOf = ({ point }: Sequence, count: number, seed: number) => {
  const random = rng(seed);
  return Array.from({ length: count }, (_, index) => point(index, random));
};

/** 点の数ごとの、4 分の 1 円の面積の誤差。点全体を無作為にずらして 64 回試した二乗平均。 */
function areaErrors(sequence: Sequence) {
  const trials = 64;
  const random = rng(77);
  const marks = Array.from({ length: 19 }, (_, index) =>
    Math.round(2 ** (1 + index / 2))
  ).filter((mark) => mark <= MOST);
  const squares = new Map(marks.map((mark) => [mark, 0]));
  for (let trial = 0; trial < trials; trial++) {
    const shift: Pair = [random(), random()];
    let inside = 0;
    for (const [index, [u, v]] of pointsOf(
      sequence,
      MOST,
      trial + 1
    ).entries()) {
      const x = (u + shift[0]) % 1;
      const y = (v + shift[1]) % 1;
      inside += x * x + y * y < 1 ? 1 : 0;
      const sum = squares.get(index + 1);
      if (sum !== undefined) {
        const error = inside / (index + 1) - Math.PI / 4;
        squares.set(index + 1, sum + error * error);
      }
    }
  }
  return [...squares].map(([mark, sum]): Pair => [
    mark,
    Math.sqrt(sum / trials),
  ]);
}

/** 四角い光が (u, v) の所から照らす光を、球と柱が遮るか。x と z は床の位置（-1〜1）。 */
function isBlocked(x: number, z: number, u: number, v: number) {
  const lx = -1.15 + u * 0.9 - x;
  const ly = 2.2;
  const lz = -1 + v * 0.9 - z;
  // 球：中心 (-0.25, 0.42, -0.15)、半径 0.3
  const cx = -0.25 - x;
  const cy = 0.42;
  const cz = -0.15 - z;
  const along = (cx * lx + cy * ly + cz * lz) / (lx * lx + ly * ly + lz * lz);
  const dx = cx - lx * along;
  const dy = cy - ly * along;
  const dz = cz - lz * along;
  if (dx * dx + dy * dy + dz * dz < 0.09) {
    return true;
  }
  // 柱：床の (0.3〜0.55, -0.75〜-0.5) に立つ、高さ 0.9 の角柱
  const tx0 = (0.3 - x) / lx;
  const tx1 = (0.55 - x) / lx;
  const tz0 = (-0.75 - z) / lz;
  const tz1 = (-0.5 - z) / lz;
  const enter = Math.max(0, Math.min(tx0, tx1), Math.min(tz0, tz1));
  const exit = Math.min(0.9 / ly, Math.max(tx0, tx1), Math.max(tz0, tz1));
  return enter < exit;
}

/** 真上から見た床の画素の位置。 */
const floorAt = (pixel: number) => ((pixel + 0.5) / PIXELS) * 2 - 1;
/** 床の上に、真上から見て何が立っているか。 */
const coverAt = (x: number, z: number) => {
  if ((x + 0.25) ** 2 + (z + 0.15) ** 2 < 0.09) {
    return "ball";
  }
  return x > 0.3 && x < 0.55 && z > -0.75 && z < -0.5 ? "pillar" : null;
};

/** 光の見える割合を、画素ごとに求める。shifts があれば、画素ごとに点全体をずらす。 */
function lightAt(
  pixel: number,
  points: readonly Pair[],
  rays: number,
  shifts: Float32Array | null
) {
  const x = floorAt(pixel % PIXELS);
  const z = floorAt(Math.floor(pixel / PIXELS));
  const du = shifts?.[pixel * 2] ?? 0;
  const dv = shifts?.[pixel * 2 + 1] ?? 0;
  let lit = 0;
  for (let ray = 0; ray < rays; ray++) {
    const [u, v] = points[ray] ?? [0, 0];
    lit += isBlocked(x, z, (u + du) % 1, (v + dv) % 1) ? 0 : 1;
  }
  return lit / rays;
}

/** 1 つの列の図。点の並びと、影の絵を切り替える。 */
function panel(context: DemoContext, sequence: Sequence, seed: number) {
  const picture = pixelPicture(context, PIXELS);
  const edge = [
    [0, 0, 1, 0],
    [1, 0, 1, 1],
    [1, 1, 0, 1],
    [0, 1, 0, 0],
  ].flatMap(([ax = 0, ay = 0, bx = 0, by = 0]) => [
    new Vector3(ax, ay, 0.01),
    new Vector3(bx, by, 0.01),
  ]);
  const grid = segments(
    Array.from({ length: 7 }, (_, index) => (index + 1) / 8).flatMap((at) => [
      new Vector3(at, 0, 0),
      new Vector3(at, 1, 0),
      new Vector3(0, at, 0),
      new Vector3(1, at, 0),
    ]),
    palette.muted,
    { width: 1, opacity: 0.4 }
  );
  const arc = segments(
    Array.from({ length: 48 }, (_, step) => [step, step + 1])
      .flat()
      .map((step) => {
        const angle = (step / 48) * (Math.PI / 2);
        return new Vector3(Math.cos(angle), Math.sin(angle), 0);
      }),
    palette.ink,
    { width: 1.4, opacity: 0.55 }
  );
  const dots = pointCloud(MOST, { size: 9, color: sequence.color });
  dots.position.z = 0.02;
  const points = pointsOf(sequence, MOST, seed);
  for (const [index, [u, v]] of points.entries()) {
    dots.positions.set([u, v, 0], index * 3);
  }
  dots.commit();
  const plot = new Group();
  plot.add(grid, arc, dots);
  const group = new Group();
  group.add(picture.mesh, plot, segments(edge, palette.muted, { width: 1.5 }));
  const label = context.label(sequence.name, {
    color: sequence.color,
    short: sequence.short,
  });
  context.scene.add(group, label);

  /** 8 × 8 の区画のうち、点が 1 つもない区画の数。 */
  const emptyCells = (count: number) =>
    64 -
    new Set(
      points
        .slice(0, count)
        .map(([u, v]) => Math.floor(u * 8) + Math.floor(v * 8) * 8)
    ).size;
  let shown = 0;
  const showDots = (count: number) => {
    if (count === shown) {
      return;
    }
    shown = count;
    dots.geometry.setDrawRange(0, count);
    // 点が少ないうちは、大きく描く
    dots.sizes.fill(Math.min(2.2, (MOST / count) ** 0.24));
    dots.commit();
    const empty = emptyCells(count);
    label.setText(
      `${sequence.name}　空き ${empty}`,
      `${sequence.short} 空き ${empty}`
    );
  };
  const setPixel = (pixel: number, light: number) => {
    const column = pixel % PIXELS;
    const row = Math.floor(pixel / PIXELS);
    const cover = coverAt(floorAt(column), floorAt(row));
    if (cover === "ball") {
      picture.setPixel(column, row, 196, 108, 84);
    } else if (cover === "pillar") {
      picture.setPixel(column, row, 92, 128, 158);
    } else {
      picture.setPixel(
        column,
        row,
        44 + 186 * light,
        40 + 170 * light,
        44 + 134 * light
      );
    }
  };
  const showPicture = (error: number | null) => {
    picture.commit();
    const text = error === null ? "" : `${(error * 100).toFixed(1)}%`;
    label.setText(
      `${sequence.name}　誤差 ${text}`,
      `${sequence.short} ${text}`
    );
  };
  const showPlot = (isPlot: boolean) => {
    plot.visible = isPlot;
    picture.mesh.visible = !isPlot;
    shown = 0;
  };
  return { group, label, points, showPlot, showDots, setPixel, showPicture };
}

export const demo: DemoModule = {
  alt: "正方形に点を増やしていくときの埋まり方を、でたらめな乱数、ハルトン列、ソボル列、R2 列で比べるデモ。でたらめな点には、固まりとすき間ができる。低食い違い列は、点が少ないうちから全体がむらなく埋まる。同じ点で四角い光の明るさを調べ、やわらかい影を描くと、でたらめな点では影のふちがざらつき、低食い違い列ではざらつきが少ない。図は、点の数と、4 分の 1 円の面積の誤差の関係。",
  camera: { position: [0, 0, 10], target: [0, 0, 0], orbit: false, fov: 40 },
  studio: { floor: false, fog: false, shadows: false },
  controls: [
    {
      type: "select",
      key: "view",
      label: "見るもの",
      value: "points",
      options: [
        { value: "points", label: "点の並び" },
        { value: "shadow", label: "やわらかい影" },
      ],
    },
    {
      type: "range",
      key: "count",
      label: "点の数",
      min: 3,
      max: 10,
      step: 1,
      value: 8,
      format: (value) => String(2 ** value),
      when: { key: "view", is: ["points"] },
    },
    {
      type: "range",
      key: "rays",
      label: "1 画素に使う点の数",
      min: 0,
      max: 6,
      step: 1,
      value: 4,
      format: (value) => String(2 ** value),
      when: { key: "view", is: ["shadow"] },
    },
    {
      type: "toggle",
      key: "shift",
      label: "画素ごとに点をずらす",
      value: true,
      when: { key: "view", is: ["shadow"] },
    },
  ],
  legend: SEQUENCES.map(({ color, name }) => ({ color, label: name })),
  setup(context) {
    const { params } = context;
    const panels = SEQUENCES.map((sequence, index) =>
      panel(context, sequence, 9 + index)
    );
    const curves = SEQUENCES.map((sequence) => ({
      color: sequence.color,
      points: areaErrors(sequence),
    }));
    const chart = convergenceChart(context, {
      title: "点の数と、円の面積の誤差",
      xMax: MOST,
      yMin: 0.002,
      yMax: 0.4,
      height: 340,
      rem: 27,
    });

    flatStage(context, ({ width, height, isWide, at, put }) => {
      const columns = isWide ? 4 : 2;
      const gap = isWide ? 16 : 12;
      const text = isWide ? 26 : 20;
      const rows = 4 / columns;
      const side = Math.min(
        (width - gap * (columns + 1)) / columns,
        (height - gap * (rows + 1)) / rows - text
      );
      const left = (width - side * columns - gap * (columns - 1)) / 2;
      for (const [index, { group, label }] of panels.entries()) {
        const x = left + (index % columns) * (side + gap);
        const y = gap + Math.floor(index / columns) * (side + text + gap);
        put(group, { left: x, top: y, width: side });
        label.position.copy(at(x + side / 2, y + side + text * 0.62));
      }
    });

    const shifts = SEQUENCES.map((_, index) => {
      const random = rng(31 + index);
      return new Float32Array(PIXELS * PIXELS * 2).map(() => random());
    });
    /** でたらめな点は、画素ごとに別の乱数を使う。 */
    const randomPoints = pointsOf(SEQUENCES[0], 64 * 512, 5);
    let reference: Float32Array | null = null;
    const referenceImage = () => {
      // 比べるソボル列と同じ点にならないよう、全体をずらして使う
      const points = pointsOf(SEQUENCES[2], REFERENCE_RAYS, 1).map(
        ([u, v]): Pair => [(u + 0.382) % 1, (v + 0.618) % 1]
      );
      return new Float32Array(PIXELS * PIXELS).map((_, pixel) =>
        lightAt(pixel, points, REFERENCE_RAYS, null)
      );
    };

    let settings = "";
    let time = 0;
    let painted = 0;
    let squares = [0, 0, 0, 0];

    const paintRows = (rays: number, isShifted: boolean) => {
      reference ??= referenceImage();
      const pixels = Math.max(
        PIXELS,
        Math.floor(RAYS_PER_FRAME / rays / 4 / PIXELS) * PIXELS
      );
      const until = Math.min(PIXELS * PIXELS, painted + pixels);
      for (const [index, { points, setPixel }] of panels.entries()) {
        for (let pixel = painted; pixel < until; pixel++) {
          const from = ((pixel * 37) % 512) * 64;
          const own =
            index === 0 && isShifted
              ? randomPoints.slice(from, from + rays)
              : points;
          const light = lightAt(
            pixel,
            own,
            rays,
            isShifted ? (shifts[index] ?? null) : null
          );
          setPixel(pixel, light);
          squares[index] =
            (squares[index] ?? 0) + (light - (reference[pixel] ?? 0)) ** 2;
        }
      }
      painted = until;
      const isDone = painted === PIXELS * PIXELS;
      for (const [index, { showPicture }] of panels.entries()) {
        showPicture(isDone ? Math.sqrt((squares[index] ?? 0) / painted) : null);
      }
    };

    const describe = (isShadow: boolean, count: number) => {
      if (isShadow) {
        return params["shift"] === true
          ? "四角い光のどこが見えるかを、画素ごとに調べた。むらなく埋まる列ほど、影のふちのざらつきが少ない。"
          : "どの画素も同じ点を使うと、ざらつきの代わりに、影のふちが段々の縞になる。";
      }
      return count < 64
        ? "でたらめな点は固まりとすき間ができる。ほかの列は、点が少ないうちから全体に散らばる。"
        : "「空き」は、点が 1 つもない区画の数。ソボル列は、区画の数と同じ 64 個の点で 0 になる。";
    };

    return {
      update({ dt }) {
        const isShadow = params["view"] === "shadow";
        const rays = 2 ** Number(params["rays"]);
        const most = 2 ** Number(params["count"]);
        const now = [
          isShadow,
          params["count"],
          params["rays"],
          params["shift"],
        ].join("|");
        if (now !== settings) {
          settings = now;
          time = 0;
          painted = 0;
          squares = [0, 0, 0, 0];
          for (const { showPlot } of panels) {
            showPlot(!isShadow);
          }
        }
        time += dt;
        const count = isShadow
          ? rays
          : Math.min(most, Math.floor(2 ** (1 + time / DOUBLING_SECONDS)));
        if (!isShadow) {
          for (const { showDots } of panels) {
            showDots(count);
          }
        } else if (painted < PIXELS * PIXELS) {
          paintRows(rays, params["shift"] === true);
        }
        chart.draw(curves, count);
        context.readout(isShadow ? "1 画素の点の数" : "点の数", String(count));
        context.readout(isShadow ? "点の数" : "1 画素の点の数", "");
        context.caption(describe(isShadow, count));
      },
    };
  },
};
