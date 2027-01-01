import { Vector3 } from "three";
import { pawns } from "../../agents";
import {
  arrowSegments,
  clamp,
  palette,
  perlin2,
  rng,
  segments,
  TAU,
} from "../../kit";
import {
  cellAt,
  cellCenter,
  floorRing,
  goalFlag,
  gridView,
  parseMap,
  walkable,
} from "../../navgrid";
import type { DemoModule } from "../../types";

const CELL = 0.46;
/** 「#」が壁。 */
const LAYOUT = [
  "..................#.......",
  "..................#.......",
  "......#...........#.......",
  "......#...........#.......",
  "......#...........#.......",
  "......#.....#.....#.......",
  "......#.....#.....#.......",
  "......#.....#.....#.......",
  "......#.....#.....#.......",
  "......#.....#.....#.......",
  "......#.....#.............",
  "......#.....#.########....",
  "............#.............",
  "............#.............",
  "............#.............",
  "............#.............",
];
const COLS = 26;
const ROWS = 16;
/** 開いたときの目的地（列、行）。 */
const FIRST_GOAL = 13 * COLS + 23;
const AGENTS = 420;
const SPEED = 1.7;
const PAWN_SCALE = 0.52;
/** 新しく置いた人が、もとの大きさになるまでの時間（秒）。 */
const GROW = 0.35;
/** 風のときに、壁ぎわに溜まらないように置き直すまでの時間（秒）。人ごとに少し変える。 */
const WIND_SECONDS = 4;
const AGENT_COLORS = [palette.cyan, palette.sky, palette.violet] as const;

const STEPS_4 = [
  [1, 0],
  [-1, 0],
  [0, 1],
  [0, -1],
] as const;
const STEPS_8 = [...STEPS_4, [1, 1], [1, -1], [-1, 1], [-1, -1]] as const;

/** index のマスから (dx, dz) だけ離れたマス。地図の外なら -1。 */
const shifted = (index: number, dx: number, dz: number) => {
  const x = (index % COLS) + dx;
  const z = Math.floor(index / COLS) + dz;
  return x < 0 || z < 0 || x >= COLS || z >= ROWS ? -1 : z * COLS + x;
};

/** 端（±half）を越えたら反対側の端へ回す。越えていなければ、元の位置のまま。 */
const wrapAround = (next: number, now: number, half: number) => {
  if (Math.abs(next) <= half) {
    return now;
  }
  return next > 0 ? -half : half;
};

export const demo: DemoModule = {
  alt: "石の壁で仕切られた広場を、数百人の人の駒が一斉に進むデモ。床の各マスには進む向きの矢印が書き込まれている。目的地モードでは、全員が同じ矢印を参照するだけで壁を回り込み、旗の立つ目的地へ集まる。",
  camera: { position: [0, 9.4, 6.7], target: [0, 0, 0.3] },
  studio: { floor: false },
  controls: [
    {
      type: "select",
      key: "field",
      label: "流れ場",
      value: "goal",
      options: [
        { value: "goal", label: "目的地への流れ" },
        { value: "wind", label: "ノイズの風" },
      ],
    },
    { type: "toggle", key: "arrows", label: "場の矢印を表示", value: true },
    { type: "button", key: "scatter", label: "エージェントをばらまく" },
  ],
  legend: [
    {
      color: palette.coral,
      label: "目的地",
      when: [{ key: "field", is: ["goal"] }],
    },
    {
      color: palette.ink,
      label: "各マスの進む向き",
      when: [{ key: "arrows", is: [true] }],
    },
  ],
  hint: "「目的地への流れ」では、床をクリックすると目的地が移り、流れ場をその場で作り直します。",
  setup(context) {
    const { scene, params } = context;
    const random = rng(9);
    const map = parseMap(LAYOUT, CELL);
    const flag = goalFlag();
    const ring = floorRing(palette.coral, 0.26);
    const arrows = segments([], palette.ink, { width: 1.2, opacity: 0.45 });
    const crowd = pawns(AGENTS, palette.cyan);
    scene.add(gridView(map), flag, ring, arrows, crowd);

    let goal = FIRST_GOAL;
    let isFieldNew = true;
    const flow = Array.from({ length: COLS * ROWS }, () => new Vector3());
    const distances = new Float32Array(COLS * ROWS);

    /** 4 近傍の幅優先探索で、目的地からの歩数を求める。 */
    const measureDistances = () => {
      distances.fill(Number.POSITIVE_INFINITY);
      distances[goal] = 0;
      // for...of は走査中に push された要素も順に取り出す（キューとして使える）
      const queue = [goal];
      for (const current of queue) {
        const steps = (distances[current] ?? 0) + 1;
        for (const [dx, dz] of STEPS_4) {
          const next = shifted(current, dx, dz);
          if (walkable(map, next) && (distances[next] ?? 0) > steps) {
            distances[next] = steps;
            queue.push(next);
          }
        }
      }
    };
    /** 8 近傍のうち、最も目的地に近いマスの向き。 */
    const pointDownhill = (index: number, out: Vector3) => {
      out.set(0, 0, 0);
      let best = distances[index] ?? 0;
      for (const [dx, dz] of STEPS_8) {
        const next = shifted(index, dx, dz);
        // 斜め移動は角をかすめないよう、両隣が通れるときだけ（縦横の移動では自分のマスになる）
        const isOpen =
          walkable(map, next) &&
          walkable(map, shifted(index, dx, 0)) &&
          walkable(map, shifted(index, 0, dz));
        const value = distances[next] ?? Number.POSITIVE_INFINITY;
        if (isOpen && value < best) {
          best = value;
          out.set(dx, 0, dz).normalize();
        }
      }
    };
    const buildGoalField = () => {
      measureDistances();
      for (const [index, direction] of flow.entries()) {
        pointDownhill(index, direction);
      }
      isFieldNew = true;
    };
    const buildWindField = (time: number) => {
      for (const [index, direction] of flow.entries()) {
        const x = index % COLS;
        const z = Math.floor(index / COLS);
        const angle =
          perlin2(x * 0.12 + time * 0.05, z * 0.12) * TAU * 1.2 + 0.4;
        direction.set(Math.cos(angle), 0, Math.sin(angle));
      }
      isFieldNew = true;
    };
    buildGoalField();

    const floorNormal = new Vector3(0, 1, 0);
    const center = new Vector3();
    const drawArrows = () => {
      const points: Vector3[] = [];
      for (const [index, direction] of flow.entries()) {
        if (walkable(map, index) && direction.lengthSq() > 0) {
          points.push(
            ...arrowSegments(
              cellCenter(map, index, center).setY(0.015),
              direction.clone().multiplyScalar(CELL * 0.66),
              floorNormal
            )
          );
        }
      }
      arrows.setPoints(points);
      isFieldNew = false;
    };

    const people = Array.from({ length: AGENTS }, (_, index) => ({
      position: new Vector3(),
      velocity: new Vector3(),
      pace: SPEED * (0.85 + (index % 5) * 0.06),
      age: GROW + random() * WIND_SECONDS,
      patience: WIND_SECONDS * (0.8 + random() * 0.8),
    }));
    type Person = (typeof people)[number];
    const scatter = (person: Person) => {
      for (let attempt = 0; attempt < 200; attempt++) {
        const index = Math.floor(random() * COLS * ROWS);
        if (walkable(map, index)) {
          cellCenter(map, index, person.position);
          person.position.x += (random() - 0.5) * CELL;
          person.position.z += (random() - 0.5) * CELL;
          return;
        }
      }
    };
    for (const [index, person] of people.entries()) {
      scatter(person);
      crowd.paint(
        index,
        AGENT_COLORS[index % AGENT_COLORS.length] ?? palette.cyan
      );
    }
    context.onPick((point) => {
      const index = cellAt(map, point.x, point.z);
      if (walkable(map, index)) {
        goal = index;
        buildGoalField();
      }
    });

    const next = new Vector3();
    /** 壁の手前で止める。風のときは、地図の端を越えたら反対側から出す。 */
    const move = (person: Person, dt: number, isWind: boolean) => {
      const { position, velocity } = person;
      next.copy(position).addScaledVector(velocity, dt);
      if (walkable(map, cellAt(map, next.x, next.z))) {
        position.copy(next);
      } else if (isWind) {
        const { x, z } = position;
        position.x = wrapAround(next.x, x, (COLS * CELL) / 2 - 1e-3);
        position.z = wrapAround(next.z, z, (ROWS * CELL) / 2 - 1e-3);
        if (position.x !== x || position.z !== z) {
          person.age = 0;
        }
        velocity.multiplyScalar(0.5);
      } else {
        velocity.multiplyScalar(-0.3);
      }
    };

    let windClock = 0;
    let wasWind = false;
    let arrived = 0;
    return {
      action(key) {
        if (key === "scatter") {
          for (const person of people) {
            scatter(person);
          }
        }
      },
      update({ dt }) {
        const isWind = params["field"] === "wind";
        if (isWind) {
          windClock += dt;
          buildWindField(windClock);
        } else if (wasWind) {
          buildGoalField();
        }
        wasWind = isWind;
        flag.visible = !isWind;
        ring.visible = !isWind;
        cellCenter(map, goal, flag.position);
        ring.position.copy(flag.position);

        for (const [index, person] of people.entries()) {
          const cell = cellAt(map, person.position.x, person.position.z);
          const direction = flow[cell];
          if (direction) {
            next.copy(direction).multiplyScalar(person.pace);
            person.velocity.lerp(next, Math.min(1, dt * 4));
          }
          move(person, dt, isWind);
          person.age += dt;
          const hasArrived = !isWind && cell === goal;
          if (hasArrived) {
            arrived++;
          }
          if (hasArrived || (isWind && person.age > person.patience)) {
            scatter(person);
            person.age = 0;
          }
          crowd.set(
            index,
            person.position,
            person.velocity,
            PAWN_SCALE * clamp(person.age / GROW)
          );
        }
        crowd.commit();

        arrows.visible = params["arrows"] === true;
        if (arrows.visible && isFieldNew) {
          drawArrows();
        }
        context.readout("エージェント", `${AGENTS} 体`);
        context.readout("流れ場のマス", `${COLS} × ${ROWS}`);
        context.readout("到着した数", isWind ? "" : `${arrived}`);
        context.caption(
          isWind
            ? "矢印はノイズで決めた風向き。全員が同じ場を読み、自分のいるマスの矢印に従って流される。"
            : "目的地からの歩数を 1 回だけ広げ、各マスに「近づく向き」を書き込む。何百体いても、経路探索は 1 回で済む。"
        );
      },
    };
  },
};
