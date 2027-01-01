import {
  Color,
  InstancedMesh,
  Matrix4,
  MeshBasicMaterial,
  PlaneGeometry,
  Vector3,
} from "three";
import { fixedStep, floorRect, palette, rng, segments, TAU } from "../../kit";
import type { DemoModule } from "../../types";

const COUNT = 30;
const WIDTH = 11.4;
const DEPTH = 3.7;
/** 箱の動き回る範囲の中心と、区間の帯を置く範囲。 */
const FIELD_Z = 0.45;
const LANE = 0.052;
const LANES_BACK = -3.3;
const AXIS_Z = LANES_BACK + COUNT * LANE + 0.06;
const FRAME = 1 / 60;
/** 箱を動かす、端点を順に見る、結果を見せる、の長さ（秒）。 */
const CYCLE = { move: 1.2, sweep: 4.5, hold: 1.8 };

type Box = {
  x: number;
  y: number;
  w: number;
  h: number;
  vx: number;
  vy: number;
};
type Endpoint = { value: number; box: number; isStart: boolean };
type Pair = readonly [number, number];
type Phase = "move" | "sweep" | "hold" | "live";

/** 箱を散らす。spread は、x 方向に広がる幅。 */
function scatter(spread: number) {
  const random = rng(8);
  return Array.from({ length: COUNT }, (): Box => {
    const angle = random() * TAU;
    return {
      x: (random() - 0.5) * (spread - 1),
      y: (random() - 0.5) * (DEPTH - 0.9),
      w: 0.35 + random() * 0.55,
      h: 0.3 + random() * 0.45,
      vx: Math.cos(angle),
      vy: Math.sin(angle),
    };
  });
}

function moveBox(box: Box, distance: number, spread: number) {
  const limitX = (spread - box.w) / 2;
  const limitY = (DEPTH - box.h) / 2;
  box.x += box.vx * distance;
  box.y += box.vy * distance;
  if (Math.abs(box.x) > limitX) {
    box.vx *= -1;
    box.x = Math.sign(box.x) * limitX;
  }
  if (Math.abs(box.y) > limitY) {
    box.vy *= -1;
    box.y = Math.sign(box.y) * limitY;
  }
}

/** 前回の並びを、隣どうしの入れ替え（挿入ソート）で直す。返すのは入れ替えた回数。 */
function repairOrder(endpoints: Endpoint[]) {
  let swaps = 0;
  for (const [index, moving] of [...endpoints].entries()) {
    let at = index;
    for (; at > 0; at--) {
      const before = endpoints[at - 1];
      if (!before || before.value <= moving.value) {
        break;
      }
      endpoints[at] = before;
      swaps++;
    }
    endpoints[at] = moving;
  }
  return swaps;
}

/** 端点を limit まで順に見て、x の区間が重なる組を集める。 */
function sweep(endpoints: readonly Endpoint[], limit: number) {
  const open = new Set<number>();
  const pairs: Pair[] = [];
  for (const { value, box, isStart } of endpoints) {
    if (value > limit) {
      break;
    }
    if (isStart) {
      for (const other of open) {
        pairs.push([other, box]);
      }
      open.add(box);
    } else {
      open.delete(box);
    }
  }
  return { open, pairs };
}

const CAPTIONS: Record<Phase, string> = {
  move: "箱が少し動いても、端点の並びはほとんど変わらない。前の並びを、隣どうしの入れ替えで直せば足りる。",
  sweep:
    "端点を左から順に見る。始まりの端点では、開いている区間（黄）のすべてと組にし、終わりの端点ではその区間を閉じる。",
  hold: "x の区間が重なった組（青）だけが候補になった。その中で y の区間も重なる組（赤）が、AABB の重なっている組になる。",
  live: "箱を動かし続け、更新のたびに調べ直している。並びの入れ替えは、1 回の更新で数回しか起きない。",
};
const CROWDED_CAPTION =
  "箱が x の同じ所に集まると、多くの区間が同時に開き、候補が増える。この散らばり方なら、y 軸で調べるほうがよい。";

export const demo: DemoModule = {
  alt: "重なっている箱の組を探すスイープ・アンド・プルーンのデモ。30 個の箱を x 軸に映した区間の端点を、小さい順に並べておく。端点を左から順に見て、始まりの端点に来たら、開いている区間のすべてと組にし、終わりの端点に来たら閉じる。x の区間が重なった組だけを候補にして、y の区間も比べる。箱が少し動いたときは、前の並びを隣どうしの入れ替えで直す。",
  camera: {
    position: [0, 9.4, 3.4],
    target: [0, 0, 0.1],
    fov: 40,
    orbit: false,
  },
  controls: [
    {
      type: "select",
      key: "layout",
      label: "箱の散らばり方",
      value: "wide",
      options: [
        { value: "wide", label: "x 軸に沿って広がる" },
        { value: "stack", label: "x 軸の同じ所に集まる" },
      ],
    },
    {
      type: "range",
      key: "speed",
      label: "箱の速さ",
      min: 0,
      max: 3,
      step: 0.1,
      value: 0.8,
      format: (value) => `${value.toFixed(1)} m/s`,
    },
    {
      type: "toggle",
      key: "animate",
      label: "箱を止めて、端点を順に見る",
      value: true,
    },
  ],
  legend: [
    { color: palette.amber, label: "開いている区間と、その箱" },
    { color: palette.sky, label: "x の区間が重なった組（候補）" },
    { color: palette.coral, label: "x と y の両方で重なった組" },
  ],
  setup(context) {
    const { scene, params } = context;
    const planes = (opacity: number) => {
      const mesh = new InstancedMesh(
        new PlaneGeometry(1, 1).rotateX(-Math.PI / 2),
        new MeshBasicMaterial({ transparent: true, opacity }),
        COUNT
      );
      mesh.frustumCulled = false;
      scene.add(mesh);
      return mesh;
    };
    const rects = planes(0.8);
    const bars = planes(1);
    const frame = segments(
      floorRect(
        {
          left: -WIDTH / 2,
          right: WIDTH / 2,
          back: FIELD_Z - DEPTH / 2,
          front: FIELD_Z + DEPTH / 2,
        },
        0.01
      ),
      palette.muted,
      { width: 1.2, opacity: 0.7 }
    );
    const ticks = segments([], palette.ink, { width: 1.5, opacity: 0.8 });
    const sweepLine = segments([], palette.amber, { width: 3 });
    const candidateLines = segments([], palette.sky, {
      width: 2,
      opacity: 0.85,
    });
    const hitLines = segments([], palette.coral, { width: 4 });
    const label = context.label(
      "x 軸に映した区間（1 本が箱 1 個）と、その端点",
      {
        tone: "muted",
        short: "x 軸に映した区間",
      }
    );
    label.position.set(0, 0, LANES_BACK - 0.28);
    scene.add(frame, ticks, sweepLine, candidateLines, hitLines, label);

    const matrix = new Matrix4();
    const colors = {
      idle: new Color("#5d6b80"),
      open: new Color(palette.amber),
      hit: new Color(palette.coral),
    };
    let spread = WIDTH;
    let boxes: Box[] = [];
    let endpoints: Endpoint[] = [];
    let clock = 0;
    const swapHistory: number[] = [];
    const tick = fixedStep(FRAME, 5);

    const readPositions = () => {
      for (const endpoint of endpoints) {
        const box = boxes[endpoint.box];
        const half = ((box?.w ?? 0) / 2) * (endpoint.isStart ? -1 : 1);
        endpoint.value = (box?.x ?? 0) + half;
      }
    };

    const restart = () => {
      spread = params["layout"] === "stack" ? 2.6 : WIDTH;
      boxes = scatter(spread);
      endpoints = boxes.flatMap((_, box) => [
        { value: 0, box, isStart: true },
        { value: 0, box, isStart: false },
      ]);
      readPositions();
      endpoints.sort((a, b) => a.value - b.value);
      swapHistory.length = 0;
      // 端点を見始めた所から始める
      clock = CYCLE.move;
    };

    const advance = (speed: number) => {
      for (const box of boxes) {
        moveBox(box, speed * FRAME, spread);
      }
      readPositions();
      swapHistory.push(repairOrder(endpoints));
      if (swapHistory.length > 60) {
        swapHistory.shift();
      }
    };

    /** 1 周期のどこにいるかと、端点を見る線の位置。 */
    const readClock = (): { phase: Phase; limit: number } => {
      if (params["animate"] !== true) {
        return { phase: "live", limit: Number.POSITIVE_INFINITY };
      }
      if (clock < CYCLE.move) {
        return { phase: "move", limit: Number.POSITIVE_INFINITY };
      }
      const progress = (clock - CYCLE.move) / CYCLE.sweep;
      if (progress >= 1) {
        return { phase: "hold", limit: Number.POSITIVE_INFINITY };
      }
      const reach = spread / 2 + 0.3;
      return { phase: "sweep", limit: -reach + 2 * reach * progress };
    };

    const overlapsInY = ([a, b]: Pair) => {
      const p = boxes[a];
      const q = boxes[b];
      return p !== undefined && q !== undefined
        ? Math.abs(p.y - q.y) * 2 < p.h + q.h
        : false;
    };
    const centerOf = (index: number, height: number) => {
      const box = boxes[index];
      return new Vector3(box?.x ?? 0, height, FIELD_Z + (box?.y ?? 0));
    };
    const link = (pairs: readonly Pair[], height: number) =>
      pairs.flatMap(([a, b]) => [centerOf(a, height), centerOf(b, height)]);

    const drawBoxes = (
      open: ReadonlySet<number>,
      touching: ReadonlySet<number>
    ) => {
      for (const [index, box] of boxes.entries()) {
        const closed = touching.has(index) ? colors.hit : colors.idle;
        const color = open.has(index) ? colors.open : closed;
        matrix
          .makeScale(box.w, 1, box.h)
          .setPosition(box.x, 0.02, FIELD_Z + box.y);
        rects.setMatrixAt(index, matrix);
        rects.setColorAt(index, color);
        matrix
          .makeScale(box.w, 1, LANE * 0.72)
          .setPosition(box.x, 0.02, LANES_BACK + (index + 0.5) * LANE);
        bars.setMatrixAt(index, matrix);
        bars.setColorAt(index, color);
      }
      for (const mesh of [rects, bars]) {
        mesh.instanceMatrix.needsUpdate = true;
        if (mesh.instanceColor) {
          mesh.instanceColor.needsUpdate = true;
        }
      }
    };

    restart();

    return {
      update({ dt }) {
        clock = (clock + dt) % (CYCLE.move + CYCLE.sweep + CYCLE.hold);
        const { phase, limit } = readClock();
        if (phase === "move" || phase === "live") {
          tick(dt, () => advance(Number(params["speed"])));
        }
        const { open, pairs } = sweep(endpoints, limit);
        const hits = pairs.filter(overlapsInY);
        drawBoxes(open, new Set(hits.flat()));
        candidateLines.setPoints(link(pairs, 0.05));
        hitLines.setPoints(link(hits, 0.07));
        candidateLines.visible = phase !== "move";
        hitLines.visible = phase !== "move";
        ticks.setPoints(
          endpoints.flatMap(({ value, isStart }) => [
            new Vector3(value, 0.03, AXIS_Z),
            new Vector3(value, 0.03, AXIS_Z + (isStart ? 0.2 : 0.1)),
          ])
        );
        sweepLine.visible = phase === "sweep";
        if (phase === "sweep") {
          sweepLine.setPoints([
            new Vector3(limit, 0.06, LANES_BACK - 0.05),
            new Vector3(limit, 0.06, FIELD_Z + DEPTH / 2),
          ]);
        }

        // 数値は、途中経過ではなく、端点をすべて見た結果を出す
        const all = sweep(endpoints, Number.POSITIVE_INFINITY).pairs;
        const swaps = swapHistory.reduce((sum, value) => sum + value, 0);
        context.readout("全部の組", `${(COUNT * (COUNT - 1)) / 2} 組`);
        context.readout("x で重なった組（候補）", `${all.length} 組`);
        context.readout(
          "x と y で重なった組",
          `${all.filter(overlapsInY).length} 組`
        );
        context.readout(
          "並びの入れ替え",
          swapHistory.length > 0
            ? `平均 ${(swaps / swapHistory.length).toFixed(1)} 回 / 更新`
            : "まだ動いていない"
        );
        const isCrowded = params["layout"] === "stack" && phase !== "move";
        context.caption(isCrowded ? CROWDED_CAPTION : CAPTIONS[phase]);
      },
      change(key) {
        if (key === "layout") {
          restart();
        }
      },
      dispose() {
        rects.dispose();
        bars.dispose();
      },
    };
  },
};
