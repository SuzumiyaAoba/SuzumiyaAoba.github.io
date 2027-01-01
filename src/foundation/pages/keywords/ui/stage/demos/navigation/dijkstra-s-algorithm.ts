import {
  CanvasTexture,
  Mesh,
  MeshBasicMaterial,
  PlaneGeometry,
  SRGBColorSpace,
  Vector3,
} from "three";
import { pawns } from "../../agents";
import {
  arrowSegments,
  fixedStep,
  palette,
  polyline,
  ramp,
  rng,
  segments,
} from "../../kit";
import { mannequin } from "../../mannequin";
import {
  cellAt,
  cellCenter,
  floorRing,
  goalFlag,
  gridSearch,
  gridView,
  parseMap,
  SWAMP,
  TERRAIN,
  walkable,
  walker,
  WOODS,
} from "../../navgrid";
import type { GridMap } from "../../navgrid";
import type { DemoContext, DemoModule } from "../../types";
import { HUD_FONT } from "../../widgets";
import { leastIndex } from "../../numeric";

const LEVEL = [
  "........................",
  "..,,,,.......#......~~~.",
  "..,,,,.......#......~~~.",
  "..,,,,.......#..........",
  ".............#....,,,,..",
  "....####.....#....,,,,..",
  ".......#..........,,,,..",
  ".......#................",
  ".......#.....~~~~.......",
  ".......#.....~~~~..###..",
  ".............~~~~....#..",
  "..~~~~...............#..",
  "..~~~~.....,,,,,.....#..",
  "...........,,,,,........",
  "........................",
  "........................",
];
const HOME = [11, 7] as const;
/** 自動で進むときの行き先（列, 行）。順に回る。 */
const TOUR = [
  [20, 7],
  [19, 13],
  [9, 13],
  [2, 9],
  [4, 2],
  [11, 3],
] as const;
/** 行き先を決めてから動くまでの、経路を見せる時間（秒）。 */
const AIM = 1.6;

const GOALS = {
  field: [[21, 3]],
  exits: [
    [1, 1],
    [22, 13],
    [15, 1],
  ],
} as const;
const EXIT_COLORS = [palette.sky, palette.lime, palette.violet] as const;

const CROWD = 130;
const CROWD_SPEED = 1.3;
/** 人と人の間隔（m）。これより近いと、互いに押し離す。 */
const SPACING = 0.27;
/** 着いた人は、ゴールまでのコストがこれより大きいセルから出直す。 */
const RESPAWN_COST = 7;
const STEP = 1 / 60;
const FLOOR_NORMAL = new Vector3(0, 1, 0);

type Mode = "range" | "field" | "exits";
const modeOf = (value: unknown): Mode =>
  value === "field" || value === "exits" ? value : "range";

/** 始点から広げた結果。parent は、始点へいちばん安く戻る次の 1 歩。owner は、どの始点から来たか。 */
function spread(
  map: GridMap,
  sources: readonly number[],
  options: { diagonal: boolean; limit?: number; reversed?: boolean }
) {
  const { g, parent, order } = gridSearch(map, sources, -1, {
    mode: "dijkstra",
    ...options,
  });
  const owner = new Int8Array(g.length).fill(-1);
  for (const cell of order) {
    const from = parent[cell] ?? -1;
    owner[cell] = from < 0 ? sources.indexOf(cell) : (owner[from] ?? -1);
  }
  const farthest = g[order.at(-1) ?? 0] ?? 0;
  return { g, parent, order, owner, farthest };
}
type Spread = ReturnType<typeof spread>;

/** セルごとに数字を書く、床に重ねた絵。 */
function numberSheet(context: DemoContext, map: GridMap) {
  const unit = 64;
  const canvas = document.createElement("canvas");
  canvas.width = map.cols * unit;
  canvas.height = map.rows * unit;
  const paint = canvas.getContext("2d");
  const texture = context.track(new CanvasTexture(canvas));
  texture.colorSpace = SRGBColorSpace;
  texture.anisotropy = 8;
  const sheet = new Mesh(
    new PlaneGeometry(map.cols * map.cell, map.rows * map.cell).rotateX(
      -Math.PI / 2
    ),
    new MeshBasicMaterial({
      map: texture,
      transparent: true,
      depthWrite: false,
      toneMapped: false,
    })
  );
  sheet.position.y = 0.01;
  const clear = () => {
    paint?.clearRect(0, 0, canvas.width, canvas.height);
    texture.needsUpdate = true;
  };
  const write = (cell: number, text: string) => {
    if (paint) {
      paint.font = `600 25px ${HUD_FONT}`;
      paint.textAlign = "center";
      paint.textBaseline = "middle";
      paint.fillStyle = "#0f1a26";
      paint.fillText(
        text,
        ((cell % map.cols) + 0.5) * unit,
        (Math.floor(cell / map.cols) + 0.5) * unit
      );
      texture.needsUpdate = true;
    }
  };
  return Object.assign(sheet, { clear, write });
}

/** 距離の場を下って歩く人の群れ。 */
function flowCrowd(map: GridMap, random: () => number) {
  const figures = pawns(CROWD, palette.amber);
  const people = Array.from({ length: CROWD }, () => ({
    position: new Vector3(),
    velocity: new Vector3(),
  }));
  const wanted = new Vector3();
  const gap = new Vector3();

  const enter = (person: (typeof people)[number], field: Spread) => {
    for (let tries = 0; tries < 60; tries++) {
      const cell = Math.floor(random() * map.blocked.length);
      const cost = field.g[cell] ?? 0;
      if (walkable(map, cell) && cost > RESPAWN_COST && cost < 1e6) {
        cellCenter(map, cell, person.position);
        person.position.x += (random() - 0.5) * map.cell * 0.8;
        person.position.z += (random() - 0.5) * map.cell * 0.8;
        person.velocity.set(0, 0, 0);
        return;
      }
    }
  };
  const scatter = (field: Spread) => {
    for (const person of people) {
      enter(person, field);
    }
  };
  /** 行きたい速度。まだ波が届いていないセルでは立ち止まる。 */
  const steer = (
    cell: number,
    position: Vector3,
    field: Spread,
    shown: number
  ) => {
    const next = field.parent[cell] ?? -1;
    if (next < 0 || (field.g[cell] ?? 0) > shown) {
      return wanted.set(0, 0, 0);
    }
    cellCenter(map, next, wanted).sub(position).setY(0);
    return wanted.setLength(CROWD_SPEED / Math.sqrt(map.cost[cell] ?? 1));
  };
  const separate = () => {
    for (const [i, a] of people.entries()) {
      for (const b of people.slice(i + 1)) {
        gap.subVectors(a.position, b.position);
        const distance = gap.length();
        if (distance < SPACING && distance > 1e-5) {
          gap.multiplyScalar(((SPACING - distance) * 0.3) / distance);
          a.position.add(gap);
          b.position.sub(gap);
        }
      }
    }
  };
  /** 壁に入る動きは、縦横の片方だけを残して、壁沿いに滑らせる。 */
  const keepOut = (position: Vector3, x: number, z: number) => {
    if (walkable(map, cellAt(map, position.x, position.z))) {
      return;
    }
    if (walkable(map, cellAt(map, position.x, z))) {
      position.z = z;
    } else if (walkable(map, cellAt(map, x, position.z))) {
      position.x = x;
    } else {
      position.set(x, 0, z);
    }
  };
  const advance = (field: Spread, shown: number) => {
    const before = people.map(({ position }) => [position.x, position.z]);
    for (const person of people) {
      const { position, velocity } = person;
      const cell = cellAt(map, position.x, position.z);
      if ((field.g[cell] ?? 0) === 0) {
        enter(person, field);
        continue;
      }
      velocity.lerp(
        steer(cell, position, field, shown),
        1 - Math.exp(-8 * STEP)
      );
      position.addScaledVector(velocity, STEP);
    }
    separate();
    for (const [index, { position }] of people.entries()) {
      const [x = 0, z = 0] = before[index] ?? [];
      const moved = Math.abs(position.x - x) + Math.abs(position.z - z);
      if (moved < 0.2) {
        keepOut(position, x, z);
      }
    }
  };
  const draw = () => {
    for (const [index, { position, velocity }] of people.entries()) {
      figures.set(index, position, velocity, 0.8);
    }
    figures.commit();
  };
  return { figures, people, scatter, advance, draw };
}

const RANGE_NOTES = {
  spread:
    "出発点からのコストが小さいセルから順に確定していく。数字が、そこまで行くのにかかる最小のコスト。",
  move: "着いたセルを新しい出発点にして、範囲を求め直す。",
};

export const demo: DemoModule = {
  alt: "ダイクストラ法で、始点からのコストが小さい順に地図の上を広げていくデモ。移動範囲の場面では、林や沼、壁のために形のゆがんだ範囲が、コストの数字とともに広がる。範囲の中のセルを指すと、そこまでの最短の経路が出る。距離の場の場面では、ゴールから 1 回だけ広げて、すべてのセルにゴールまでの距離と進む向きを決め、130 人がそれに従って歩く。出口の場面では、3 つの出口を同時に始点にして、セルごとに最寄りの出口を決める。",
  camera: { position: [0, 11.6, 5.4], target: [0, 0, 0.45], fov: 40 },
  controls: [
    {
      type: "select",
      key: "mode",
      label: "使い方",
      value: "range",
      options: [
        { value: "range", label: "移動できる範囲" },
        { value: "field", label: "大勢を 1 つのゴールへ" },
        { value: "exits", label: "大勢を最寄りの出口へ" },
      ],
    },
    {
      type: "range",
      key: "budget",
      label: "移動力",
      min: 2,
      max: 14,
      step: 1,
      value: 7,
      when: { key: "mode", is: ["range"] },
    },
    {
      type: "range",
      key: "speed",
      label: "広がる速さ（1 秒に進むコスト）",
      min: 1,
      max: 30,
      step: 1,
      value: 6,
    },
    {
      type: "toggle",
      key: "auto",
      label: "自動で動かす",
      value: true,
      when: { key: "mode", is: ["range"] },
    },
    {
      type: "toggle",
      key: "arrows",
      label: "セルごとの進む向きを表示",
      value: true,
      when: { key: "mode", is: ["field", "exits"] },
    },
  ],
  legend: [
    {
      color: palette.sky,
      label: "確定したセル（始点に近いほど明るい）",
      when: [{ key: "mode", is: ["range", "field"] }],
    },
    {
      color: palette.coral,
      label: "経路",
      when: [{ key: "mode", is: ["range"] }],
    },
    {
      color: palette.coral,
      label: "ゴール",
      when: [{ key: "mode", is: ["field"] }],
    },
    { color: TERRAIN[WOODS]?.color ?? "", label: "林（コスト 2）" },
    { color: TERRAIN[SWAMP]?.color ?? "", label: "沼（コスト 4）" },
  ],
  hint: "床をクリックすると、「移動できる範囲」ではそのセルまで歩き、ほかの使い方では旗が移ります。",
  setup(context) {
    const { scene, params, pointer } = context;
    const map = parseMap(LEVEL);
    const view = gridView(map);
    const sheet = numberSheet(context, map);
    const man = mannequin({ accent: palette.lime });
    const unit = walker(man, { speed: 1.9 });
    const ring = floorRing(palette.lime, 0.22);
    const pathLine = polyline([], palette.coral, { width: 5 });
    const costLabel = context.label("", { tone: "strong" });
    const arrows = segments([], palette.background, {
      width: 1.6,
      opacity: 0.6,
    });
    const flags = {
      range: [],
      field: [goalFlag()],
      exits: EXIT_COLORS.map((color) => goalFlag(color)),
    };
    const exitLabels = EXIT_COLORS.map((color, index) =>
      context.label(`出口 ${index + 1}`, { color, short: String(index + 1) })
    );
    const crowd = flowCrowd(map, rng(6));
    scene.add(view, sheet, man.root, ring, pathLine, costLabel, arrows);
    scene.add(crowd.figures, ...flags.field, ...flags.exits, ...exitLabels);

    const cellOf = (col: number, row: number) => row * map.cols + col;
    const advance = fixedStep(STEP);
    let mode: Mode = "range";
    let home = cellOf(...HOME);
    let goals: number[] = [];
    let field = spread(map, [home], { diagonal: false, limit: 7 });
    /** 広げたところまでのコスト。 */
    let front = 0;
    /** 色を塗り終えたセルの数。 */
    let painted = 0;
    let settings = "";
    let leg = 0;
    let aimed = 0;
    let moving = false;

    const isRange = () => mode === "range";
    const restart = () => {
      field = isRange()
        ? spread(map, [home], {
            diagonal: false,
            limit: Number(params["budget"]),
          })
        : spread(map, goals, { diagonal: true, reversed: true });
      front = 0;
      painted = 0;
      aimed = 0;
      sheet.clear();
      arrows.setPoints([]);
      for (let cell = 0; cell < map.blocked.length; cell++) {
        view.tint(cell, null);
      }
      view.commit();
    };
    const begin = () => {
      mode = modeOf(params["mode"]);
      goals =
        mode === "range"
          ? []
          : GOALS[mode].map(([col, row]) => cellOf(col, row));
      moving = false;
      unit.setPath([cellCenter(map, home)]);
      restart();
      if (!isRange()) {
        crowd.scatter(field);
      }
    };

    const colorOf = (cell: number) => {
      const near = 1 - (field.g[cell] ?? 0) / Math.max(1, field.farthest);
      if (mode === "exits") {
        const own = EXIT_COLORS[field.owner[cell] ?? 0] ?? palette.sky;
        return ramp(near, ["#2a2724", own]);
      }
      return ramp(near, ["#2f4a68", palette.sky, "#a9d4ff"]);
    };
    /** 波が届いたセルを、届いた順に塗る。 */
    const paintFront = () => {
      const from = painted;
      const fresh: Vector3[] = [];
      while (painted < field.order.length) {
        const cell = field.order[painted] ?? 0;
        const cost = field.g[cell] ?? 0;
        if (cost > front) {
          break;
        }
        painted++;
        view.tint(cell, colorOf(cell), 0.85);
        if (isRange()) {
          sheet.write(cell, String(Math.round(cost)));
        }
      }
      if (painted === from) {
        return;
      }
      view.commit();
      if (!isRange()) {
        for (const cell of field.order.slice(0, painted)) {
          const next = field.parent[cell] ?? -1;
          if (next >= 0) {
            const center = cellCenter(map, cell).setY(0.02);
            const direction = cellCenter(map, next)
              .sub(center)
              .setY(0)
              .setLength(map.cell * 0.5);
            fresh.push(...arrowSegments(center, direction, FLOOR_NORMAL));
          }
        }
        arrows.setPoints(fresh);
      }
    };

    const routeTo = (cell: number) => {
      const route: number[] = [];
      for (let at = cell; at >= 0; at = field.parent[at] ?? -1) {
        route.push(at);
      }
      return route.toReversed();
    };
    const canReach = (cell: number) =>
      cell >= 0 &&
      cell !== home &&
      (field.g[cell] ?? Number.POSITIVE_INFINITY) <= front;
    const showRoute = (cell: number) => {
      const visible = canReach(cell) && !moving;
      pathLine.visible = visible;
      costLabel.visible = visible;
      if (visible) {
        pathLine.setPoints(
          routeTo(cell).map((at) => cellCenter(map, at).setY(0.05))
        );
        const cost = Math.round(field.g[cell] ?? 0);
        costLabel.setText(`コスト ${cost}`, String(cost));
        costLabel.position.copy(cellCenter(map, cell)).setY(0.55);
      }
    };
    const moveTo = (cell: number) => {
      unit.setPath(routeTo(cell).map((at) => cellCenter(map, at)));
      home = cell;
      moving = true;
    };
    /** 範囲の中で、自動の行き先にいちばん近いセル。 */
    const autoTarget = () => {
      const pick = () => {
        const [col, row] = TOUR[leg] ?? TOUR[0];
        const { g } = spread(map, [cellOf(col, row)], { diagonal: false });
        const nearest = leastIndex(field.order.map((cell) => g[cell] ?? 0));
        return field.order[nearest] ?? home;
      };
      const target = pick();
      if (target !== home) {
        return target;
      }
      leg = (leg + 1) % TOUR.length;
      return pick();
    };
    let planned = -1;

    context.onPick((point) => {
      const cell = cellAt(map, point.x, point.z);
      if (!walkable(map, cell)) {
        return;
      }
      if (isRange()) {
        if (canReach(cell) && !moving) {
          if (params["auto"] === true) {
            context.setParam("auto", false);
          }
          moveTo(cell);
        }
        return;
      }
      // 近い方の旗を、クリックした所へ移す
      const nearest = leastIndex(
        goals.map((goal) => cellCenter(map, goal).distanceTo(point))
      );
      goals = goals.map((goal, index) => (index === nearest ? cell : goal));
      restart();
    });

    const updateRange = (dt: number) => {
      if (moving) {
        showRoute(-1);
        const { done } = unit.update(dt);
        context.caption(RANGE_NOTES.move);
        if (done) {
          moving = false;
          restart();
        }
        return;
      }
      unit.update(0);
      const point = context.pointerOnPlane();
      const hovered = point ? cellAt(map, point.x, point.z) : -1;
      if (canReach(hovered)) {
        showRoute(hovered);
        context.caption(
          "指したセルまでの最短の経路。確定するときに「どこから来たか」を残してあるので、たどるだけで取り出せる。"
        );
        return;
      }
      const spreading = painted < field.order.length;
      if (spreading || params["auto"] !== true || pointer.inside) {
        aimed = 0;
        showRoute(-1);
        context.caption(
          spreading
            ? RANGE_NOTES.spread
            : `コスト ${Number(params["budget"])} までで行けるセルは ${field.order.length - 1}。林は 2、沼は 4 かかるので、その方向だけ範囲が縮む。`
        );
        return;
      }
      if (aimed === 0) {
        planned = autoTarget();
      }
      aimed += dt;
      showRoute(planned);
      context.caption(
        "範囲の中なら、どのセルへの最短の経路も、もう求まっている。「どこから来たか」をたどって取り出す。"
      );
      if (aimed > AIM) {
        moveTo(planned);
      }
    };
    const updateCrowd = (dt: number) => {
      advance(dt, () => crowd.advance(field, front));
      crowd.draw();
      if (painted < field.order.length) {
        context.caption(
          "ゴールから、距離の小さいセルの順に広げていく。波が届いた所の人から歩き始める。"
        );
      } else if (mode === "field") {
        context.caption(
          `ゴールから 1 回広げただけで、${field.order.length} セルすべての進む向きが決まった。${CROWD} 人は、足元のセルの向きを読んで歩く。`
        );
      } else {
        context.caption(
          "3 つの出口を同時に始点にした。1 回の探索で、どのセルからも、最寄りの出口とそこへの向きが決まる。"
        );
      }
    };
    const showScene = () => {
      man.root.visible = isRange();
      ring.visible = isRange();
      sheet.visible = isRange();
      ring.position.copy(cellCenter(map, home));
      crowd.figures.visible = !isRange();
      arrows.visible = !isRange() && params["arrows"] === true;
      for (const flag of [...flags.field, ...flags.exits]) {
        flag.visible = false;
      }
      for (const [index, flag] of flags[mode].entries()) {
        flag.visible = true;
        flag.position.copy(cellCenter(map, goals[index] ?? 0));
        exitLabels[index]?.position.copy(flag.position).setY(1.15);
      }
      for (const label of exitLabels) {
        label.visible = mode === "exits";
      }
      if (!isRange()) {
        pathLine.visible = false;
        costLabel.visible = false;
      }
    };

    return {
      update({ dt }) {
        const next = `${String(params["mode"])}|${String(params["budget"])}`;
        if (next !== settings) {
          settings = next;
          begin();
        }
        front = Math.min(
          field.farthest + 0.01,
          front + dt * Number(params["speed"])
        );
        paintFront();
        showScene();
        if (isRange()) {
          updateRange(dt);
        } else {
          updateCrowd(dt);
        }
        context.readout(
          "移動できるセル",
          isRange() ? String(field.order.length - 1) : ""
        );
        context.readout("確定したセル", String(painted));
        context.readout("歩いている人", isRange() ? "" : String(CROWD));
      },
      dispose() {
        view.dispose();
      },
    };
  },
};
