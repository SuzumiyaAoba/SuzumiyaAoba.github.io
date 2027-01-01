import { Vector3 } from "three";
import {
  circleSupport,
  differenceSupport,
  gjk,
  polygonSupport,
} from "../../gjk2d";
import type { Support, Vec2 } from "../../gjk2d";
import {
  arrow,
  clamp,
  marker,
  palette,
  polyline,
  segments,
  TAU,
} from "../../kit";
import { poseTour } from "../../pose-tour";
import type { DemoContext, DemoModule } from "../../types";
import { handle } from "../../widgets";

const PENTAGON: readonly Vec2[] = [0, 1, 2, 3, 4].map((corner) => ({
  x: 0.88 * Math.sin((corner / 5) * TAU + 0.12),
  y: -0.88 * Math.cos((corner / 5) * TAU + 0.12),
}));
const QUAD: readonly Vec2[] = [
  { x: -0.72, y: -0.62 },
  { x: 0.86, y: -0.4 },
  { x: 0.55, y: 0.72 },
  { x: -0.66, y: 0.5 },
];
const CIRCLE_RADIUS = 0.75;
/** 形 B の中心と、ミンコフスキー差の図で原点を置く位置。 */
const CENTER_B: Vec2 = { x: -2.5, y: 0 };
const ORIGIN_X = 3.3;
const OUTLINE_SAMPLES = 120;
/** 最後の手順を見せておく秒数。 */
const HOLD = 2.4;
/** 自動で動かすときに止まる、緑の形の位置。 */
const STOPS = [
  [-4.6, 0.65],
  [-3.35, -0.75],
  [-4.35, -0.9],
  [-2.95, 0.3],
  [-3.7, 1],
] as const;

const onLeft = ({ x, y }: Vec2, height = 0.04) => new Vector3(x, height, y);
const onRight = ({ x, y }: Vec2, height = 0.04) =>
  new Vector3(ORIGIN_X + x, height, y);
const moved = (points: readonly Vec2[], by: Vec2): Vec2[] =>
  points.map(({ x, y }) => ({ x: x + by.x, y: y + by.y }));

/** いろいろな方向のサポート点をつないだ、形の輪郭。 */
const outlineOf = (support: Support) =>
  Array.from({ length: OUTLINE_SAMPLES + 1 }, (_, index) => {
    const angle = (index / OUTLINE_SAMPLES) * TAU;
    return support({ x: Math.cos(angle), y: Math.sin(angle) });
  });

type Phase = "moving" | "searching" | "apart" | "overlapping";

function describe(phase: Phase, round: boolean) {
  if (phase === "moving") {
    return "緑の形を動かすと、ミンコフスキー差も同じだけ動く。その中に原点が入ったとき、2 つの形は重なっている。";
  }
  if (phase === "searching") {
    return "単体の中で原点に最も近い点（赤）から、原点へ向かう方向を取る。その方向で最も遠い点を両方の形から選び、差を単体に足す。";
  }
  if (phase === "overlapping") {
    return "単体の三角形が原点を囲んだ。ミンコフスキー差が原点を含むので、2 つの形は重なっている。";
  }
  return round
    ? "円には角がなく、差の縁へ少しずつ近づくので手順が増える。赤い線の長さが、2 つの形の最短距離。"
    : "これより原点に近い点は見つからないので終わる。赤い線が 2 つの形の最短距離で、どちらの図でも同じ長さになる。";
}

/** 差の図で、原点の位置を示す十字。 */
function originCross(context: DemoContext) {
  const lines = segments(
    [
      onRight({ x: -4, y: 0 }, 0.01),
      onRight({ x: 1.6, y: 0 }, 0.01),
      onRight({ x: 0, y: -2.3 }, 0.01),
      onRight({ x: 0, y: 2.3 }, 0.01),
    ],
    palette.muted,
    { width: 1, opacity: 0.5 }
  );
  const dot = marker(palette.ink, 0.075);
  dot.position.copy(onRight({ x: 0, y: 0 }));
  const label = context.label("原点", { tone: "muted" });
  label.position.copy(onRight({ x: 0.42, y: 0.22 }));
  context.scene.add(lines, dot, label);
}

const SIMPLEX_NAMES = ["なし", "点", "線分", "三角形"];

export const demo: DemoModule = {
  alt: "2 つの凸形状の重なりと最短距離を求める GJK 法のデモ。片方に五角形と、四角形か円の 2 つの形を、もう片方にそのミンコフスキー差（A の点から B の点を引いた形）を描く。差が原点を含むとき 2 つの形は重なっており、離れているときは、差から原点までの距離が 2 つの形の最短距離になる。それぞれの形でいちばん遠い点を選んで差を取り、点・線分・三角形の単体を育てながら原点へ近づく手順を、1 つずつ見せる。",
  camera: {
    position: [-0.5, 8.5, 2.7],
    target: [-0.5, 0, 0.42],
    fov: 40,
    orbit: false,
  },
  controls: [
    {
      type: "select",
      key: "shape",
      label: "形 B",
      value: "quad",
      options: [
        { value: "quad", label: "四角形" },
        { value: "circle", label: "円" },
      ],
    },
    {
      type: "range",
      key: "interval",
      label: "1 手順の時間",
      min: 0.4,
      max: 3,
      step: 0.1,
      value: 1.3,
      format: (value) => `${value.toFixed(1)} 秒`,
    },
    { type: "toggle", key: "auto", label: "自動で動かす", value: true },
    { type: "button", key: "replay", label: "手順をもう一度見る" },
  ],
  legend: [
    { color: palette.lime, label: "形 A" },
    { color: palette.sky, label: "形 B" },
    { color: palette.violet, label: "ミンコフスキー差 A − B" },
    { color: palette.amber, label: "単体と、次に選ぶ点" },
    { color: palette.coral, label: "原点に最も近い点と、その距離" },
  ],
  hint: "緑の形の中心の球をドラッグすると、動かせます。",
  setup(context) {
    const { scene, params } = context;
    originCross(context);
    const outlineA = polyline([], palette.lime, { width: 3 });
    const outlineB = polyline([], palette.sky, { width: 3 });
    const outlineDifference = polyline([], palette.violet, { width: 3 });
    const simplexLine = segments([], palette.amber, { width: 4 });
    const distanceLines = segments([], palette.coral, { width: 4 });
    const toOrigin = segments([], palette.coral, {
      width: 2,
      dashed: true,
      dashSize: 0.09,
      gapSize: 0.07,
    });
    const arrowA = arrow(palette.amber, { radius: 0.02, overlay: true });
    const arrowB = arrow(palette.amber, { radius: 0.02, overlay: true });
    const nearest = marker(palette.coral, 0.085);
    const picks = [0, 1, 2].map(() => marker(palette.amber, 0.085));
    const corners = [0, 1, 2].map(() => marker(palette.amber, 0.065));
    const grip = handle(palette.lime, 0.12);
    grip.position.set(STOPS[0][0], 0.1, STOPS[0][1]);
    scene.add(
      outlineA,
      outlineB,
      outlineDifference,
      simplexLine,
      distanceLines,
      toOrigin,
      arrowA,
      arrowB,
      nearest,
      ...picks,
      ...corners,
      grip
    );
    for (const [text, x] of [
      ["2 つの形", -3.4],
      ["ミンコフスキー差 A − B", 2.2],
    ] as const) {
      const title = context.label(text, { tone: "strong" });
      title.position.set(x, 0, -2.78);
      scene.add(title);
    }

    const tour = poseTour(STOPS);
    let stepAt = 0;
    let timer = 0;
    let dragged = false;
    context.draggable(grip, {
      normal: [0, 1, 0],
      clamp: (position) => {
        position.x = clamp(position.x, -4.9, -1.2);
        position.z = clamp(position.z, -1.3, 1.3);
      },
      onDrag: () => {
        dragged = true;
        context.setParam("auto", false);
      },
    });

    const replay = () => {
      stepAt = 0;
      timer = 0;
    };

    /** 手順の時間を進め、最後まで見せたら次の位置へ動かす。 */
    const advance = (dt: number, last: number) => {
      timer += dt;
      if (stepAt < last) {
        if (timer > Number(params["interval"])) {
          stepAt++;
          timer = 0;
        }
      } else if (timer > HOLD && params["auto"] === true) {
        tour.next(grip.position);
        replay();
      }
    };

    /** 選んだ頂点と、選ぶのに使った方向を、2 つの形の上に描く。 */
    const drawPicks = (
      step: ReturnType<typeof gjk>["steps"][number] | undefined,
      visible: boolean
    ) => {
      const next = step?.next;
      const shown = visible && Boolean(next);
      arrowA.visible = shown;
      arrowB.visible = shown;
      for (const pick of picks) {
        pick.visible = shown;
      }
      if (!step || !next || !shown) {
        return;
      }
      const length = Math.hypot(step.closest.x, step.closest.y);
      const direction = new Vector3(-step.closest.x, 0, -step.closest.y)
        .divideScalar(length)
        .multiplyScalar(0.62);
      arrowA.set(grip.position.clone().setY(0.1), direction);
      arrowB.set(onLeft(CENTER_B, 0.1), direction.clone().negate());
      picks[0]?.position.copy(onLeft(next.a, 0.08));
      picks[1]?.position.copy(onLeft(next.b, 0.08));
      picks[2]?.position.copy(onRight(next.w, 0.08));
    };

    const drawSimplex = (
      step: ReturnType<typeof gjk>["steps"][number] | undefined,
      visible: boolean
    ) => {
      const points = visible
        ? (step?.simplex ?? []).map(({ w }) => onRight(w, 0.07))
        : [];
      for (const [index, corner] of corners.entries()) {
        const point = points[index];
        corner.visible = Boolean(point);
        if (point) {
          corner.position.copy(point);
        }
      }
      simplexLine.setPoints(
        points.flatMap((point, index) =>
          points.slice(index + 1).flatMap((other) => [point, other])
        )
      );
    };

    return {
      update({ dt }) {
        if (params["auto"] === true) {
          tour.advance(dt, grip.position);
        }
        const center = { x: grip.position.x, y: grip.position.z };
        const round = params["shape"] === "circle";
        const pointsA = moved(PENTAGON, center);
        const shapeA = polygonSupport(pointsA);
        const shapeB = round
          ? circleSupport(CENTER_B, CIRCLE_RADIUS)
          : polygonSupport(moved(QUAD, CENTER_B));
        const difference = differenceSupport(shapeA, shapeB);
        outlineA.setPoints(outlineOf(shapeA).map((point) => onLeft(point)));
        outlineB.setPoints(outlineOf(shapeB).map((point) => onLeft(point)));
        outlineDifference.setPoints(
          outlineOf((direction) => difference(direction).w).map((point) =>
            onRight(point)
          )
        );

        // 最初の方向は、答えから遠い所から始まるように選ぶ
        const result = gjk(shapeA, shapeB, { x: -0.5, y: -1 });
        const last = result.steps.length - 1;
        if (dragged) {
          replay();
          dragged = context.pointer.down;
        }
        const moving = tour.moving || dragged;
        if (!moving) {
          advance(dt, last);
        }
        const step = result.steps[moving ? last : Math.min(stepAt, last)];
        const finished = moving || stepAt >= last;
        drawSimplex(step, !moving);
        drawPicks(step, !finished);
        const closest = step?.closest ?? { x: 0, y: 0 };
        const apart = finished && !result.overlapping;
        nearest.visible = !(finished && result.overlapping);
        nearest.position.copy(onRight(closest, 0.09));
        toOrigin.visible = !finished;
        toOrigin.setPoints([
          onRight(closest, 0.08),
          onRight({ x: 0, y: 0 }, 0.08),
        ]);
        distanceLines.visible = apart;
        distanceLines.setPoints([
          onRight(closest, 0.08),
          onRight({ x: 0, y: 0 }, 0.08),
          onLeft(result.witness.a, 0.08),
          onLeft(result.witness.b, 0.08),
        ]);

        const found = result.overlapping
          ? "重なっている"
          : `離れている（距離 ${result.distance.toFixed(2)}）`;
        const name = SIMPLEX_NAMES[step?.simplex.length ?? 0] ?? "なし";
        context.readout(
          "手順",
          moving ? "—" : `${Math.min(stepAt, last) + 1} / ${last + 1}`
        );
        context.readout("単体", moving ? "—" : name);
        context.readout("結果", finished ? found : "探している");
        const settled: Phase = result.overlapping ? "overlapping" : "apart";
        const phase = finished ? settled : "searching";
        context.caption(describe(moving ? "moving" : phase, round));
      },
      action: replay,
      change(key) {
        if (key === "shape") {
          replay();
        }
      },
    };
  },
};
