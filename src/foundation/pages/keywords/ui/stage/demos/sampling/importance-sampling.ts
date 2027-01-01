import { Group } from "three";
import { convergenceChart } from "../../charts";
import type { Curve } from "../../charts";
import { flatStage, pixelPicture } from "../../flat-stage";
import type { FlatStage } from "../../flat-stage";
import { clamp, palette, pointCloud, rng } from "../../kit";
import {
  SKY_COLUMNS,
  SKY_ROWS,
  ballScene,
  brightnessPicker,
  elsewherePicker,
  errorOfOneRay,
  evenPicker,
  shadeBySky,
  skyTexel,
} from "../../sky-light";
import type { SkyPicker, Surface } from "../../sky-light";
import { ROW_ANSWER, drawFromRow, rowError, skyRow } from "../../sky-row";
import type { RowPlan } from "../../sky-row";
import type { DemoContext, DemoModule } from "../../types";
import { historyGraph, isHudOverStage } from "../../widgets";

/** 1 回の見積もりに使う標本の数。 */
const BATCH = 16;
const ESTIMATE_SECONDS = 0.12;
/** 1 フレームに飛ばす光線のおよその数と、正解とみなす絵の 1 画素の光線の数。 */
const RAYS_PER_FRAME = 36_000;
const REFERENCE_RAYS = 160;
const EXPOSURE = 0.62;

type Rgb = readonly [number, number, number];
/** 光の量を、画面に出す 0〜255 の値に直す。 */
const encode = (light: number) => 255 * clamp(light * EXPOSURE) ** (1 / 2.2);

const isPlan = (value: unknown): value is RowPlan =>
  value === "uniform" || value === "matched" || value === "mismatched";

const BALLS: readonly {
  name: string;
  short: string;
  color: string;
  picker: SkyPicker;
}[] = [
  {
    name: "一様",
    short: "一様",
    color: palette.coral,
    picker: evenPicker,
  },
  {
    name: "明るさと同じ形",
    short: "同じ形",
    color: palette.lime,
    picker: brightnessPicker,
  },
  {
    name: "形が合わない分布",
    short: "合わない",
    color: palette.violet,
    picker: elsewherePicker,
  },
];

/** 空の光で照らした球の絵と、空のどこから光を集めたかを示す図。 */
function litBall(
  context: DemoContext,
  size: number,
  scene: readonly (Surface | null)[],
  picker: SkyPicker
) {
  const picture = pixelPicture(context, size);
  const sky = pixelPicture(context, SKY_COLUMNS, SKY_ROWS);
  for (let texel = 0; texel < SKY_COLUMNS * SKY_ROWS; texel++) {
    const [red, green, blue] = skyTexel(texel);
    sky.setPixel(
      texel % SKY_COLUMNS,
      SKY_ROWS - 1 - Math.floor(texel / SKY_COLUMNS),
      encode(red),
      encode(green),
      encode(blue)
    );
  }
  sky.commit();
  const dots = pointCloud(64, { size: 15, color: palette.coral });
  dots.position.z = 0.02;
  sky.mesh.add(dots);
  const group = new Group();
  group.add(picture.mesh, sky.mesh);

  let random = rng(5);
  let next = 0;
  /** 上の行から順に、budget 本までの光線で画素を塗る。塗り終えたら true。 */
  const paint = (rays: number, budget: number) => {
    const until = Math.min(
      scene.length,
      next + Math.max(size, Math.floor(budget / rays))
    );
    for (; next < until; next++) {
      const surface = scene[next];
      const [red, green, blue]: Rgb = surface
        ? shadeBySky(surface, picker, rays, random)
        : [0.62, 0.7, 0.78];
      picture.setPixel(
        next % size,
        Math.floor(next / size),
        encode(red),
        encode(green),
        encode(blue)
      );
    }
    picture.commit();
    return next === scene.length;
  };
  const restart = (rays: number) => {
    random = rng(5);
    next = 0;
    for (let index = 0; index < rays; index++) {
      const { azimuth, height } = picker.pick(random);
      dots.positions.set([azimuth, height, 0], index * 3);
    }
    dots.geometry.setDrawRange(0, rays);
    dots.commit();
  };
  return { group, picture, sky, dots, paint, restart };
}

/** 3 つの選び方で照らした球を並べる。 */
function ballComparison(context: DemoContext) {
  const isWide = isHudOverStage();
  // 広い画面では正解の絵も並べ、1 画素を 2 × 2 の大きさで描く
  const columns = isWide ? 4 : 3;
  const gap = isWide ? 16 : 10;
  const room = (context.canvas.clientWidth - gap * (columns + 1)) / columns;
  const size = Math.max(64, Math.floor(isWide ? room / 2 : room));
  const surfaces = ballScene(size);
  const panels = BALLS.map(({ name, short, color, picker }) => ({
    ...litBall(context, size, surfaces, picker),
    label: context.label(name, { color, short }),
  }));
  const answer = litBall(context, size, surfaces, brightnessPicker);
  answer.dots.visible = false;
  const answerLabel = context.label("正解（光線を十分に増やした絵）", {
    tone: "muted",
    short: "",
  });
  const group = new Group();
  group.add(...panels.flatMap((panel) => [panel.group, panel.label]));
  if (isWide) {
    group.add(answer.group, answerLabel);
  }

  const place = ({ width, height, at, put, crisp }: FlatStage) => {
    const text = isWide ? 28 : 24;
    const side = crisp((width - gap * (columns + 1)) / columns, size);
    const left = (width - side * columns - gap * (columns - 1)) / 2;
    const total = side * 1.25 + 6 + text;
    const top = isWide ? gap : (height - total) / 2;
    for (const [index, panel] of [...panels, answer].entries()) {
      const x = left + index * (side + gap);
      put(panel.picture.mesh, { left: x, top, width: side });
      put(panel.sky.mesh, {
        left: x,
        top: top + side + 6,
        width: side,
        height: side / 4,
      });
      const label = index < panels.length ? panels[index]?.label : answerLabel;
      label?.position.copy(at(x + side / 2, top + total - text * 0.36));
    }
  };

  /** 画素を間引いて光線 1 本あたりの誤差を求め、光線の数との関係を直線で返す。 */
  const measure = () => {
    const errors = errorOfOneRay(
      surfaces
        .filter((_, index) => index % 199 === 0)
        .filter((surface) => surface !== null),
      BALLS.map(({ picker }) => picker)
    );
    return BALLS.map(({ color }, index): Curve => {
      const error = errors[index] ?? 0;
      return {
        color,
        points: [
          [1, error],
          [256, error / Math.sqrt(256)],
        ],
      };
    });
  };
  let curves: Curve[] | null = null;
  const curvesOf = () => {
    curves ??= measure();
    return curves;
  };

  let isAnswered = !isWide;
  answer.restart(0);
  const restart = (rays: number) => {
    for (const panel of panels) {
      panel.restart(rays);
    }
  };
  /** 絵の続きを描く。3 枚がそろったら、正解の絵を描き進める。 */
  const paint = (rays: number) => {
    const isPainted = panels
      .map((panel) => panel.paint(rays, RAYS_PER_FRAME / panels.length))
      .every(Boolean);
    if (isPainted && !isAnswered) {
      isAnswered = answer.paint(REFERENCE_RAYS, RAYS_PER_FRAME);
    }
  };
  return { group, place, restart, paint, curvesOf };
}

const ROW_NOTES: Record<RowPlan, string> = {
  uniform:
    "どこも同じ確率で選ぶ。太陽に当たる標本は少なく、当たった数しだいで、見積もりが大きく上下する。",
  matched:
    "明るい所ほど多く選び、その分だけ軽く数える。f ÷ p がどの標本でもほぼ同じ値になり、見積もりがほとんどぶれない。",
  mismatched:
    "太陽ではない所を多く選んだ。まれに太陽に当たると f ÷ p が大きく跳ね、一様に選ぶよりぶれる。",
};

export const demo: DemoModule = {
  alt: "細く明るい太陽のある空の明るさを、少ない標本で見積もるデモ。1 行の空から標本を選ぶ図では、上に空の明るさと標本のヒストグラム、下に累積分布の曲線があり、縦軸の一様な乱数から横へ読んだ所が標本の場所になる。明るさと同じ形の分布で選ぶと太陽に標本が集まり、見積もりがぶれない。空の光で球を照らす絵では、一様に選ぶと、太陽に当たった画素だけが白く飛んだざらざらの絵になり、明るさに合わせて選ぶと、同じ光線の数でも影までなめらかに出る。",
  camera: { position: [0, 0, 10], target: [0, 0, 0], orbit: false, fov: 40 },
  studio: { floor: false, fog: false, shadows: false },
  controls: [
    {
      type: "select",
      key: "view",
      label: "見るもの",
      value: "row",
      options: [
        { value: "row", label: "1 行の空から標本を選ぶ" },
        { value: "ball", label: "空の光で球を照らす" },
      ],
    },
    {
      type: "select",
      key: "plan",
      label: "標本を選ぶ分布 p",
      value: "matched",
      options: [
        { value: "uniform", label: "一様" },
        { value: "matched", label: "明るさと同じ形（重要度）" },
        { value: "mismatched", label: "形が合わない分布" },
      ],
      when: { key: "view", is: ["row"] },
    },
    {
      type: "range",
      key: "speed",
      label: "1 秒に選ぶ標本の数",
      min: 1,
      max: 100,
      step: 1,
      value: 16,
      when: { key: "view", is: ["row"] },
    },
    {
      type: "range",
      key: "rays",
      label: "1 画素に使う光線の数",
      min: 0,
      max: 6,
      step: 1,
      value: 4,
      format: (value) => String(2 ** value),
      when: { key: "view", is: ["ball"] },
    },
  ],
  legend: [
    {
      color: palette.amber,
      label: "明るさ f（面積を 1 にそろえた形）",
      when: [{ key: "view", is: ["row"] }],
    },
    {
      color: palette.lime,
      label: "標本を選ぶ確率密度 p",
      when: [{ key: "view", is: ["row"] }],
    },
    {
      color: palette.sky,
      label: "選んだ標本のヒストグラム",
      when: [{ key: "view", is: ["row"] }],
    },
    {
      color: palette.violet,
      label: "累積分布（CDF）",
      when: [{ key: "view", is: ["row"] }],
    },
  ],
  setup(context) {
    const { scene, params } = context;
    const row = skyRow(context);
    const balls = ballComparison(context);
    scene.add(row.group, balls.group);
    flatStage(context, (stage) => {
      row.place(stage);
      balls.place(stage);
    });
    const history = historyGraph(context, {
      title: `標本 ${BATCH} 個での見積もり`,
      min: 0,
      max: Number((ROW_ANSWER * 3).toFixed(1)),
      length: 90,
      series: [
        { color: palette.coral, label: "一様" },
        { color: palette.lime, label: "選んだ分布" },
        { color: palette.ink, label: "正解", dashed: true },
      ],
    });
    const chart = convergenceChart(context, {
      title: "光線の数と、画素の誤差",
      xMax: 256,
      yMin: 0.03,
      yMax: 60,
    });

    let settings = "";
    let budget = 0;
    let timer = 0;
    let ratio = 0;
    let random = rng(8);

    const estimate = (plan: RowPlan) => {
      let sum = 0;
      for (let index = 0; index < BATCH; index++) {
        sum += drawFromRow(plan, random()).ratio;
      }
      return sum / BATCH;
    };
    const beginRow = (plan: RowPlan) => {
      row.restart(plan);
      history.clear();
      budget = 0;
      timer = 0;
      ratio = 0;
      random = rng(8);
      for (let index = 0; index < 40; index++) {
        ratio = row.add(plan);
      }
      for (let index = 0; index < 60; index++) {
        history.push([estimate("uniform"), estimate(plan), ROW_ANSWER]);
      }
      row.commit();
    };
    const runRow = (plan: RowPlan, dt: number) => {
      budget += dt * Number(params["speed"]);
      if (budget >= 1) {
        while (budget >= 1) {
          budget -= 1;
          ratio = row.add(plan);
        }
        row.commit();
      }
      timer += dt;
      if (timer >= ESTIMATE_SECONDS) {
        timer = 0;
        history.push([estimate("uniform"), estimate(plan), ROW_ANSWER]);
      }
      context.readout("正解（明るさの平均）", ROW_ANSWER.toFixed(2));
      context.readout("直前の標本の f ÷ p", ratio.toFixed(2));
      context.readout(
        `標本 ${BATCH} 個の誤差（一様 / 選んだ分布）`,
        [rowError("uniform", BATCH), rowError(plan, BATCH)]
          .map((error) => `${(error * 100).toFixed(0)}%`)
          .join(" / ")
      );
    };

    const begin = (isRow: boolean, plan: RowPlan, rays: number) => {
      row.group.visible = isRow;
      balls.group.visible = !isRow;
      history.setVisible(isRow);
      chart.setVisible(!isRow);
      if (isRow) {
        context.readout("画素の誤差（一様 / 同じ形 / 合わない）", "");
        beginRow(plan);
        return;
      }
      for (const name of [
        "正解（明るさの平均）",
        "直前の標本の f ÷ p",
        `標本 ${BATCH} 個の誤差（一様 / 選んだ分布）`,
      ]) {
        context.readout(name, "");
      }
      balls.restart(rays);
      const curves = balls.curvesOf();
      chart.draw(curves, rays);
      context.readout(
        "画素の誤差（一様 / 同じ形 / 合わない）",
        curves
          .map((curve) => `${(chart.valueAt(curve, rays) * 100).toFixed(0)}%`)
          .join(" / ")
      );
    };

    return {
      update({ dt }) {
        const { plan } = params;
        if (!isPlan(plan)) {
          return;
        }
        const isRow = params["view"] === "row";
        const rays = 2 ** Number(params["rays"]);
        const now = isRow ? `row|${plan}` : `ball|${rays}`;
        if (now !== settings) {
          settings = now;
          begin(isRow, plan, rays);
        }
        if (isRow) {
          runRow(plan, dt);
          context.caption(ROW_NOTES[plan]);
          return;
        }
        balls.paint(rays);
        context.caption(
          `1 画素につき ${rays} 本で、空から届く光を見積もった。一様に選ぶと、太陽に当たった画素だけが白く飛ぶ。`
        );
      },
    };
  },
};
