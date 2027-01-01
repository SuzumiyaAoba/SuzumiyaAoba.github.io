import {
  BoxGeometry,
  CatmullRomCurve3,
  ConeGeometry,
  CylinderGeometry,
  Vector3,
} from "three";
import { part, plantField, propField } from "../../flora";
import { fixedStep, palette, rng, TAU, trail } from "../../kit";
import { meadow } from "../../meadow";
import { raceCar } from "../../racecar";
import { groundStrip } from "../../roadway";
import { hudGraph } from "../../widgets";
import type { DemoModule } from "../../types";

const PYLONS = 24;
/** 1 周の時間（秒）。 */
const LAP = 9;
/** コースの形を描く点の数。正確な弧長を求めるときの分割数にも使う。 */
const FINE = 480;
/** 道の中心から端までと、2 台がそれぞれ走る線までの距離（m）。 */
const ROAD_HALF = 0.56;
const LANE = 0.27;

/** 三角コーン。上から見て分かるように、少し大きめに作る。 */
const pylons = (color: string) =>
  propField(
    [
      part(new BoxGeometry(0.26, 0.03, 0.26).translate(0, 0.015, 0), color),
      part(new ConeGeometry(0.105, 0.34, 10).translate(0, 0.19, 0), color),
      part(
        new CylinderGeometry(0.052, 0.072, 0.065, 10).translate(0, 0.19, 0),
        "#f2ede4"
      ),
    ],
    PYLONS
  );

/** コースの曲がり具合（1/m）。急なカーブにだけ縁石を置くために使う。 */
function bendAt(points: readonly Vector3[], index: number) {
  const count = points.length;
  const REACH = 4;
  const before = points[(index - REACH + count) % count];
  const here = points[index];
  const after = points[(index + REACH) % count];
  if (!(before && here && after)) {
    return 0;
  }
  const incoming = Math.atan2(here.x - before.x, here.z - before.z);
  const outgoing = Math.atan2(after.x - here.x, after.z - here.z);
  const turn = Math.atan2(
    Math.sin(outgoing - incoming),
    Math.cos(outgoing - incoming)
  );
  return Math.abs(turn) / Math.max(1e-6, here.distanceTo(after));
}

/** アスファルトの路面、端の線、中央の破線、急なカーブの縁石。 */
function circuit(points: readonly Vector3[]) {
  const line = (sides: readonly [number, number]) =>
    groundStrip(points, sides, {
      height: 0.014,
      color: () => "#d9d4ca",
      closed: true,
    });
  const curb = (sides: readonly [number, number]) =>
    groundStrip(points, sides, {
      height: 0.016,
      closed: true,
      color: (index) => {
        if (bendAt(points, index) < 0.55) {
          return null;
        }
        return Math.floor(index / 5) % 2 === 0 ? "#b9473f" : "#e4ded2";
      },
    });
  return [
    groundStrip(points, [-ROAD_HALF, ROAD_HALF], {
      height: 0.01,
      color: () => "#4b4a4c",
      closed: true,
    }),
    line([-ROAD_HALF + 0.03, -ROAD_HALF + 0.07]),
    line([ROAD_HALF - 0.07, ROAD_HALF - 0.03]),
    curb([-ROAD_HALF - 0.13, -ROAD_HALF]),
    curb([ROAD_HALF, ROAD_HALF + 0.13]),
    groundStrip(points, [-0.02, 0.02], {
      height: 0.014,
      closed: true,
      color: (index) => (index % 16 < 8 ? "#b5b0a5" : null),
    }),
  ];
}

/** スタート位置の市松模様。 */
function startLine(at: Vector3, turn: number) {
  const SIZE = (ROAD_HALF * 2 - 0.14) / 8;
  const squares = Array.from({ length: 16 }, (_, index) => {
    const column = index % 8;
    const row = Math.floor(index / 8);
    return part(
      new BoxGeometry(SIZE, 0.008, SIZE).translate(
        (column - 3.5) * SIZE,
        0.016,
        (row - 0.5) * SIZE
      ),
      (column + row) % 2 === 0 ? "#efe9de" : "#1d1d1f"
    );
  });
  const line = propField(squares, 1);
  line.castShadow = false;
  line.plant(at, 1, turn);
  line.commit();
  return line;
}

/** コースの内と外に植える木と茂み。 */
function greenery() {
  const random = rng(8);
  const trees = plantField("broadleaf", 12);
  const conifers = plantField("conifer", 12);
  const shrubs = plantField("shrub", 12);
  const at = new Vector3();
  for (const [x, z, kind] of [
    [-2.5, -0.5, "tree"],
    [-1.6, 0.2, "shrub"],
    [-3, 0.6, "shrub"],
    [0.1, -0.4, "tree"],
    [1.8, 0.5, "conifer"],
    [2.4, 0, "conifer"],
    [1.3, 0.2, "shrub"],
    [-5.3, -3.2, "conifer"],
    [-4.7, -3.4, "tree"],
    [-3.1, -3.3, "shrub"],
    [3.9, -3.2, "tree"],
    [4.7, -2.7, "conifer"],
    [5.3, -3.3, "conifer"],
    [5.5, -1.9, "shrub"],
  ] as const) {
    at.set(x, 0, z);
    const turn = random() * TAU;
    if (kind === "tree") {
      trees.plant(at, 1.1 + random() * 0.3, turn);
    } else if (kind === "conifer") {
      conifers.plant(at, 1.1 + random() * 0.4, turn);
    } else {
      shrubs.plant(at, 0.32 + random() * 0.14, turn);
    }
  }
  const fields = [trees, conifers, shrubs];
  for (const field of fields) {
    field.commit();
  }
  return fields;
}

export const demo: DemoModule = {
  alt: "同じサーキットを走る 2 台の車。パラメータ t を一定に増やす赤い車は、通過点が詰まったカーブで遅く、間隔の広い直線で急加速する。弧長で位置を決める水色の車は、常に同じ速さで走る。道の両側のコーンも、赤は間隔が偏り、水色は等間隔に並ぶ。",
  camera: { position: [0.8, 7.7, 7.6], target: [0.8, 0, 0.3] },
  controls: [
    {
      type: "range",
      key: "samples",
      label: "弧長テーブルの分割数",
      min: 3,
      max: 200,
      step: 1,
      value: 200,
      hint: "少ないほど弧長の近似が粗くなり、水色の車にも速度むらが出ます。",
    },
    { type: "toggle", key: "ticks", label: "コーンを置く", value: true },
  ],
  legend: [
    { color: palette.coral, label: "t を一定に増やす" },
    { color: palette.cyan, label: "弧長で位置を決める" },
  ],
  setup(context) {
    const { scene, params } = context;
    const curve = new CatmullRomCurve3(
      [
        [-4.7, -1.3],
        [-4.65, 0.85],
        [-4.25, 1.85],
        [-3.5, 2.4],
        [-2.5, 2.6],
        [-0.3, 2.6],
        [3.2, 2.3],
        [4.2, -0.2],
        [1.2, -2.35],
        [-2.8, -2.6],
      ].map(([x = 0, z = 0]) => new Vector3(x, 0, z)),
      true,
      "catmullrom",
      0.5
    );
    // 区画線や縁石の長さがそろうように、弧長で等間隔の点を使う
    const outline = curve.getSpacedPoints(FINE).slice(0, FINE);
    const start = curve.getPoint(0);
    const heading = curve.getTangent(0);
    scene.add(
      meadow(12, 7.6),
      ...circuit(outline),
      startLine(start, Math.atan2(heading.x, heading.z)),
      ...greenery()
    );

    const runners = [
      { car: raceCar(palette.coral), side: -LANE, tail: palette.coral },
      { car: raceCar(palette.cyan), side: LANE, tail: palette.cyan },
    ].map(({ car, side, tail }) => {
      const wake = trail(46, tail, { width: 3 });
      scene.add(car, wake);
      return { car, side, wake, center: new Vector3(), speed: 0 };
    });
    const [red, blue] = runners;

    const inside = pylons(palette.coral);
    const outside = pylons(palette.cyan);
    scene.add(inside, outside);

    const graph = hudGraph(context, {
      title: "パラメータ t と進んだ距離 s",
      xLabel: "t",
    });

    /** 弧長テーブル：t = i/N までの累積距離。 */
    const buildTable = (count: number) => {
      const lengths = [0];
      const previous = curve.getPoint(0);
      const point = new Vector3();
      for (let index = 1; index <= count; index++) {
        curve.getPoint(index / count, point);
        lengths.push((lengths[index - 1] ?? 0) + point.distanceTo(previous));
        previous.copy(point);
      }
      return lengths;
    };
    const exact = buildTable(FINE);
    const total = exact.at(-1) ?? 1;
    graph.setSeries([
      {
        fn: (t) => (exact[Math.round(t * FINE)] ?? 0) / total,
        color: palette.amber,
        label: "s(t)（正規化）",
      },
      {
        fn: (t) => t,
        color: palette.muted,
        label: "等速なら直線",
        dashed: true,
      },
    ]);
    let table = exact;

    /** 距離 s（0〜1 の割合）から t を二分探索と線形補間で逆引きする。 */
    const tFromDistance = (fraction: number) => {
      const target = fraction * (table.at(-1) ?? 1);
      let low = 0;
      let high = table.length - 1;
      while (low < high - 1) {
        const middle = (low + high) >> 1;
        if ((table[middle] ?? 0) < target) {
          low = middle;
        } else {
          high = middle;
        }
      }
      const a = table[low] ?? 0;
      const b = table[high] ?? 1;
      return (low + (target - a) / Math.max(1e-6, b - a)) / (table.length - 1);
    };

    const position = new Vector3();
    const tangent = new Vector3();
    /** 道の中心から右へ side（m）ずれた、t の位置。 */
    const beside = (t: number, side: number) => {
      curve.getPoint(t, position);
      curve.getTangent(t, tangent).setY(0).normalize();
      return new Vector3(
        position.x - tangent.z * side,
        0,
        position.z + tangent.x * side
      );
    };
    const PYLON_SIDE = ROAD_HALF + 0.32;
    const placePylons = () => {
      inside.restart();
      outside.restart();
      for (let index = 0; index < PYLONS; index++) {
        const fraction = index / PYLONS;
        inside.plant(beside(fraction, -PYLON_SIDE), 1, 0);
        outside.plant(beside(tFromDistance(fraction), PYLON_SIDE), 1, 0);
      }
      inside.commit();
      outside.commit();
    };

    /** 車を t の位置へ動かし、道の中心で測った速さを求める。 */
    const drive = (runner: (typeof runners)[number], t: number, dt: number) => {
      const at = beside(t, runner.side);
      if (dt > 0) {
        const moved = position.distanceTo(runner.center);
        runner.speed = moved / dt;
        runner.car.drive(moved);
      }
      runner.center.copy(position);
      runner.car.position.copy(at);
      runner.car.rotation.y = Math.atan2(tangent.x, tangent.z);
    };
    const tick = fixedStep(1 / 60);
    let clock = 0.04;
    let lastSamples = 0;
    let isFirst = true;

    return {
      update({ dt }) {
        const samples = Number(params["samples"]);
        if (samples !== lastSamples) {
          lastSamples = samples;
          table = buildTable(samples);
          placePylons();
        }
        inside.visible = params["ticks"] === true;
        outside.visible = inside.visible;

        clock = (clock + dt / LAP) % 1;
        const elapsed = isFirst ? 0 : dt;
        isFirst = false;
        if (red && blue) {
          drive(red, clock, elapsed);
          drive(blue, tFromDistance(clock), elapsed);
          context.readout("赤の速さ", `${red.speed.toFixed(2)} m/s`);
          context.readout("水色の速さ", `${blue.speed.toFixed(2)} m/s`);
        }
        tick(dt, () => {
          for (const { car, wake } of runners) {
            wake.push(position.copy(car.position).setY(0.12));
          }
        });
        graph.setMarker(clock);
        context.caption(
          "t を等間隔に進めても、進む距離は等間隔にならない。弧長テーブルで「距離 → t」を逆引きすると、一定の速さで走らせられる。"
        );
      },
    };
  },
};
