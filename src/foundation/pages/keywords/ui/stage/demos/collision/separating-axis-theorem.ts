import {
  DoubleSide,
  Mesh,
  MeshBasicMaterial,
  Shape,
  ShapeGeometry,
  Vector2,
  Vector3,
} from "three";
import type { Vec2 } from "../../gjk2d";
import { arrow, clamp, palette, polyline, segments, TAU } from "../../kit";
import { poseTour } from "../../pose-tour";
import type { DemoContext, DemoModule } from "../../types";
import { handle, HUD_FONT, hudCanvas } from "../../widgets";
import { leastIndex } from "../../numeric";

const PENTAGON: readonly Vec2[] = [0, 1, 2, 3, 4].map((corner) => ({
  x: 1.08 * Math.sin((corner / 5) * TAU),
  y: -1.08 * Math.cos((corner / 5) * TAU),
}));
const QUAD: readonly Vec2[] = [
  { x: -1.35, y: -0.6 },
  { x: 1.35, y: -0.6 },
  { x: 1.05, y: 0.6 },
  { x: -1.05, y: 0.6 },
];
const CENTER_B: Vec2 = { x: 0.75, y: 0.25 };
const ANGLE_B = -0.32;
/** 影を落とす直線を、図形からどれだけ離して描くか。 */
const AXIS_GAP = 0.42;
const HOLD = 2.6;
const ROW_HEIGHT = 27;
/** 自動で動かすときに止まる、緑の形の位置。 */
const STOPS = [
  [-2.3, 0.55],
  [-1.25, 0.1],
  [-2.05, -0.75],
  [-0.65, -0.55],
] as const;

type AxisName = { shape: "A" | "B"; edge: number };
type Shadow = { min: number; max: number };
type AxisResult = AxisName & {
  normal: Vec2;
  a: Shadow;
  b: Shadow;
  /** 影が離れるまで A を動かす長さ。すでに隙間があるときは負。 */
  overlap: number;
  /** その長さに当たる、軸の上の範囲。 */
  span: readonly [number, number];
  /** 影を離すとき、A を軸の正の向き（1）と負の向き（-1）のどちらへ動かすか。 */
  side: number;
};

const place = (points: readonly Vec2[], center: Vec2, angle: number): Vec2[] =>
  points.map(({ x, y }) => ({
    x: center.x + x * Math.cos(angle) - y * Math.sin(angle),
    y: center.y + x * Math.sin(angle) + y * Math.cos(angle),
  }));

/** 辺ごとに、辺に垂直な単位ベクトルを求める。影を比べるだけなので、向きは内外を問わない。 */
const edgeNormals = (points: readonly Vec2[]) =>
  points.map((from, index) => {
    const to = points[(index + 1) % points.length] ?? from;
    const length = Math.hypot(to.x - from.x, to.y - from.y);
    return { x: (to.y - from.y) / length, y: (from.x - to.x) / length };
  });

function shadowOf(points: readonly Vec2[], axis: Vec2): Shadow {
  const values = points.map(({ x, y }) => x * axis.x + y * axis.y);
  return { min: Math.min(...values), max: Math.max(...values) };
}

/** 両方の形のすべての辺について、垂直な軸に落ちる影を比べる。 */
function compareShadows(shapeA: readonly Vec2[], shapeB: readonly Vec2[]) {
  const candidates = [
    { shape: "A" as const, points: shapeA },
    { shape: "B" as const, points: shapeB },
  ].flatMap(({ shape, points }) =>
    edgeNormals(points).map((normal, index) => ({
      shape,
      edge: index + 1,
      normal,
    }))
  );
  return candidates.map((candidate): AxisResult => {
    const a = shadowOf(shapeA, candidate.normal);
    const b = shadowOf(shapeB, candidate.normal);
    // 近いほうの端から抜ける。片方の影が他方に含まれるときも、外へ出るまでの長さになる
    const forward = b.max - a.min;
    const backward = a.max - b.min;
    return forward < backward
      ? { ...candidate, a, b, overlap: forward, span: [a.min, b.max], side: 1 }
      : {
          ...candidate,
          a,
          b,
          overlap: backward,
          span: [b.min, a.max],
          side: -1,
        };
  });
}

/** A を B から押し出す、いちばん短いずらし方。 */
function smallestPush(results: readonly AxisResult[]) {
  const [best] = results.toSorted((p, q) => p.overlap - q.overlap);
  const length = best ? best.overlap * best.side : 0;
  return {
    x: (best?.normal.x ?? 0) * length,
    y: (best?.normal.y ?? 0) * length,
  };
}

const nameOf = ({ shape, edge }: AxisName) => `${shape} の辺 ${edge}`;
const shadowText = (overlap: number) =>
  `${overlap < 0 ? "隙間" : "重なり"} ${Math.abs(overlap).toFixed(2)}`;
const lift = ({ x, y }: Vec2, height = 0.04) => new Vector3(x, height, y);

function polygonView(
  context: DemoContext,
  points: readonly Vec2[],
  color: string
) {
  const fill = new Mesh(
    new ShapeGeometry(
      new Shape(points.map(({ x, y }) => new Vector2(x, -y)))
    ).rotateX(-Math.PI / 2),
    new MeshBasicMaterial({
      color,
      transparent: true,
      opacity: 0.26,
      side: DoubleSide,
      depthWrite: false,
    })
  );
  const outline = polyline([], color, { width: 3 });
  context.scene.add(fill, outline);
  return (center: Vec2, angle: number) => {
    fill.position.set(center.x, 0.02, center.y);
    fill.rotation.y = -angle;
    const placed = place(points, center, angle);
    outline.setPoints([...placed, ...placed.slice(0, 1)].map((p) => lift(p)));
    return placed;
  };
}

/** 選んだ軸を図形から離した直線として描き、2 つの影と、その間の隙間を載せる。 */
function axisView(context: DemoContext) {
  const line = segments([], palette.amber, {
    width: 1.5,
    opacity: 0.7,
    dashed: true,
  });
  const edgeLine = polyline([], palette.amber, { width: 6 });
  const shadowA = segments([], palette.lime, { width: 8 });
  const shadowB = segments([], palette.sky, { width: 8 });
  const between = segments([], palette.ink, { width: 4 });
  const guides = segments([], palette.muted, {
    width: 1,
    opacity: 0.6,
    dashed: true,
    dashSize: 0.08,
    gapSize: 0.08,
  });
  const label = context.label("", { color: palette.ink });
  context.scene.add(line, edgeLine, guides, shadowA, shadowB, between, label);

  return (
    result: AxisResult,
    shapeA: readonly Vec2[],
    shapeB: readonly Vec2[]
  ) => {
    const { normal, a, b, overlap, span } = result;
    // 軸に垂直な 2 つの向きのうち、画面の奥になる側へ離して描く
    const flip = normal.x > 0 ? -1 : 1;
    const outward = { x: -normal.y * flip, y: normal.x * flip };
    const offset =
      Math.max(
        ...[...shapeA, ...shapeB].map(
          ({ x, y }) => x * outward.x + y * outward.y
        )
      ) + AXIS_GAP;
    const onAxis = (at: number, lane = 0, height = 0.05) =>
      lift(
        {
          x: outward.x * (offset + lane) + normal.x * at,
          y: outward.y * (offset + lane) + normal.y * at,
        },
        height
      );
    line.setPoints([onAxis(-7), onAxis(7)]);
    // 重なっても両方が見えるように、影の線を少しずらす
    shadowA.setPoints([onAxis(a.min, 0.05), onAxis(a.max, 0.05)]);
    shadowB.setPoints([onAxis(b.min, -0.05), onAxis(b.max, -0.05)]);
    between.visible = overlap < 0;
    between.setPoints(span.map((at) => onAxis(at, 0, 0.08)));
    guides.setPoints(
      [
        { points: shapeA, shadow: a },
        { points: shapeB, shadow: b },
      ].flatMap(({ points, shadow }) =>
        [shadow.min, shadow.max].flatMap((end) => {
          const [corner = CENTER_B] = points.toSorted(
            (p, q) =>
              Math.abs(p.x * normal.x + p.y * normal.y - end) -
              Math.abs(q.x * normal.x + q.y * normal.y - end)
          );
          return [lift(corner), onAxis(end)];
        })
      )
    );
    const source = result.shape === "A" ? shapeA : shapeB;
    edgeLine.setPoints(
      [result.edge - 1, result.edge % source.length].map((corner) =>
        lift(source[corner] ?? CENTER_B, 0.06)
      )
    );
    label.setText(shadowText(overlap), Math.abs(overlap).toFixed(2));
    // 札の幅の分だけ、傾いた軸からは遠くに置く
    label.position.copy(
      onAxis((span[0] + span[1]) / 2, 0.28 + 0.45 * Math.abs(outward.x))
    );
  };
}

/** 調べた軸の影を、上から順に並べる図。 */
function shadowTable(context: DemoContext, count: number) {
  const { canvas, paint } = hudCanvas(context, {
    title: "軸ごとの影（白は隙間、赤は最小の重なり）",
    height: count * ROW_HEIGHT + 4,
  });
  const middle = 268;
  const scale = 43;
  return (
    results: readonly AxisResult[],
    progress: number,
    shown: number,
    best: number
  ) => {
    if (!paint) {
      return;
    }
    paint.clearRect(0, 0, canvas.width, canvas.height);
    paint.font = `20px ${HUD_FONT}`;
    for (const [index, result] of results.entries()) {
      const y = 2 + index * ROW_HEIGHT;
      const { normal, a, b, overlap, span } = result;
      const center = CENTER_B.x * normal.x + CENTER_B.y * normal.y;
      const toX = (value: number) => middle + (value - center) * scale;
      if (index === shown) {
        paint.fillStyle = "rgb(247 182 76 / 0.22)";
        paint.fillRect(0, y, canvas.width, ROW_HEIGHT - 1);
      }
      paint.fillStyle = index <= progress ? "#e9e5df" : "#6b665e";
      paint.fillText(nameOf(result), 4, y + 20);
      if (index > progress) {
        continue;
      }
      paint.fillStyle = palette.lime;
      paint.fillRect(toX(a.min), y + 4, (a.max - a.min) * scale, 8);
      paint.fillStyle = palette.sky;
      paint.fillRect(toX(b.min), y + 15, (b.max - b.min) * scale, 8);
      const [from, to] = [toX(span[0]), toX(span[1])];
      if (overlap < 0 || index === best) {
        paint.fillStyle = overlap < 0 ? "#ffffff" : palette.coral;
        paint.fillRect(Math.min(from, to), y + 10, Math.abs(to - from), 7);
      }
    }
  };
}

type Phase = "moving" | "checking" | "apart" | "overlapping" | "pushed";

const CAPTIONS: Record<Phase, string> = {
  moving:
    "形が動くと、軸に落ちる影も動く。どれか 1 本の軸で影が離れていれば、2 つの形は重なっていない。",
  checking:
    "辺に垂直な軸を 1 本ずつ取り、2 つの形の影を比べる。この軸では影が重なっているので、次の軸を調べる。",
  apart:
    "影の間に隙間がある（白い線）。軸に垂直な直線で 2 つの形を分けられるので、残りの軸は調べずに終わる。",
  overlapping:
    "どの軸でも影が重なるので、2 つの形は重なっている。重なりが最小の軸の向きへ、その長さだけずらせば離れる（赤い矢印）。",
  pushed:
    "緑の細い輪郭の位置から、最小移動ベクトル（赤い矢印）の分だけ押し出した。2 つの形は、ちょうど触れ合う。",
};

const phaseOf = (state: {
  colliding: boolean;
  finished: boolean;
  pushed: boolean;
  moving: boolean;
}): Phase => {
  if (!state.finished) {
    return "checking";
  }
  if (state.pushed) {
    return "pushed";
  }
  if (state.moving) {
    return "moving";
  }
  return state.colliding ? "overlapping" : "apart";
};

export const demo: DemoModule = {
  alt: "2 つの凸多角形が重なっているかを、分離軸定理で調べるデモ。五角形と四角形の辺に垂直な軸を 1 本ずつ取り、2 つの形をその軸に映した影を比べる。影の間に隙間のある軸が見つかれば、2 つの形は重なっていないと決まり、そこで打ち切る。9 本のどの軸でも影が重なれば、形は重なっており、重なりが最小の軸の向きへその長さだけ押し出せば離れる。",
  camera: {
    position: [-0.45, 7.3, 2.1],
    target: [-0.45, 0, -0.12],
    fov: 40,
    orbit: false,
  },
  controls: [
    {
      type: "range",
      key: "angle",
      label: "緑の形の向き",
      min: -36,
      max: 36,
      step: 1,
      value: 10,
      format: (value) => `${value}°`,
    },
    {
      type: "range",
      key: "interval",
      label: "1 本の軸を見る時間",
      min: 0.2,
      max: 2,
      step: 0.1,
      value: 0.8,
      format: (value) => `${value.toFixed(1)} 秒`,
    },
    {
      type: "toggle",
      key: "resolve",
      label: "重なったら押し出す",
      value: false,
    },
    { type: "toggle", key: "auto", label: "自動で動かす", value: true },
    { type: "button", key: "replay", label: "軸をもう一度調べる" },
  ],
  legend: [
    { color: palette.lime, label: "形 A と、その影" },
    { color: palette.sky, label: "形 B と、その影" },
    { color: palette.amber, label: "調べている軸と、もとの辺" },
    { color: palette.coral, label: "最小移動ベクトル" },
  ],
  hint: "緑の形の中心の球をドラッグすると、動かせます。",
  setup(context) {
    const { scene, params } = context;
    const drawA = polygonView(context, PENTAGON, palette.lime);
    const drawB = polygonView(context, QUAD, palette.sky);
    const drawAxis = axisView(context);
    const before = polyline([], palette.lime, { width: 1.5, opacity: 0.55 });
    const push = arrow(palette.coral, { radius: 0.032, overlay: true });
    const grip = handle(palette.lime, 0.12);
    grip.position.set(STOPS[0][0], 0.1, STOPS[0][1]);
    scene.add(before, push, grip);
    const drawTable = shadowTable(context, PENTAGON.length + QUAD.length);

    const tour = poseTour(STOPS);
    let checked = 0;
    let timer = 0;
    let dragged = false;
    const replay = () => {
      checked = 0;
      timer = 0;
    };
    context.draggable(grip, {
      normal: [0, 1, 0],
      clamp: (position) => {
        position.x = clamp(position.x, -2.9, 3);
        position.z = clamp(position.z, -1, 1);
      },
      onDrag: () => {
        dragged = true;
        context.setParam("auto", false);
      },
    });

    const advance = (dt: number, last: number) => {
      timer += dt;
      if (checked < last) {
        if (timer > Number(params["interval"])) {
          checked++;
          timer = 0;
        }
      } else if (timer > HOLD && params["auto"] === true) {
        tour.next(grip.position);
        replay();
      }
    };

    /** 調べる軸を進め、いまどこまで分かっているかを返す。 */
    const examine = (results: readonly AxisResult[], dt: number) => {
      const separating = results.findIndex(({ overlap }) => overlap < 0);
      const colliding = separating === -1;
      // 隙間のある軸が見つかった所で打ち切る
      const last = colliding ? results.length - 1 : separating;
      if (dragged) {
        replay();
        dragged = context.pointer.down;
      }
      const moving = tour.moving || dragged;
      if (!moving) {
        advance(dt, last);
      }
      const finished = moving || checked >= last;
      const answer = colliding
        ? leastIndex(results.map(({ overlap }) => overlap))
        : separating;
      return {
        colliding,
        moving,
        finished,
        /** 図に示す軸と、調べ終えた軸の番号。 */
        shown: finished ? answer : checked,
        progress: finished ? last : checked,
      };
    };

    return {
      update({ dt }) {
        if (params["auto"] === true) {
          tour.advance(dt, grip.position);
        }
        const center = { x: grip.position.x, y: grip.position.z };
        const angle = (Number(params["angle"]) * Math.PI) / 180;
        const shapeA = place(PENTAGON, center, angle);
        const shapeB = drawB(CENTER_B, ANGLE_B);
        const results = compareShadows(shapeA, shapeB);
        const { colliding, moving, finished, shown, progress } = examine(
          results,
          dt
        );

        const shift = smallestPush(results);
        const isOverlapping = colliding && finished;
        const pushed = isOverlapping && params["resolve"] === true;
        const settled = pushed
          ? { x: center.x + shift.x, y: center.y + shift.y }
          : center;
        const placedA = drawA(settled, angle);
        before.visible = pushed;
        before.setPoints(
          [...shapeA, ...shapeA.slice(0, 1)].map((point) => lift(point))
        );
        push.set(
          lift(center, 0.12),
          isOverlapping ? lift(shift, 0) : new Vector3()
        );

        const current = results[shown];
        const after = pushed ? compareShadows(placedA, shapeB)[shown] : current;
        if (current && after) {
          // 押し出した後は計算の丸めで、影がごくわずかに離れることがある
          const touching = { ...after, overlap: Math.max(after.overlap, 0) };
          drawAxis(pushed ? touching : after, placedA, shapeB);
          context.readout("見ている軸", `${nameOf(current)} に垂直`);
          context.readout(
            "2 つの影",
            `${shadowText(current.overlap)}${pushed ? " → 0.00" : ""}`
          );
        }
        drawTable(results, progress, shown, isOverlapping ? shown : -1);
        context.readout("調べた軸", `${progress + 1} / ${results.length} 本`);
        const verdict = colliding ? "重なっている" : "離れている";
        context.readout("結果", finished ? verdict : "調べている");

        const phase = phaseOf({ colliding, finished, pushed, moving });
        context.caption(CAPTIONS[phase]);
      },
      action: replay,
      change(key) {
        if (key === "angle") {
          replay();
        }
      },
    };
  },
};
