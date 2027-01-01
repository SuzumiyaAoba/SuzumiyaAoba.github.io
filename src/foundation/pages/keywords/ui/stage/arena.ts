import {
  BufferAttribute,
  BufferGeometry,
  Color,
  DoubleSide,
  Mesh,
  MeshBasicMaterial,
  Vector3,
} from "three";
import { palette } from "./kit";
import { mannequin } from "./mannequin";
import {
  castRay,
  cellAt,
  cellCenter,
  floorRing,
  gridSearch,
  lineOfSight,
  parseMap,
  walkable,
  walker,
} from "./navgrid";
import type { GridMap } from "./navgrid";
import type { DemoContext, DemoModule } from "./types";
import { length2 } from "./numeric";

/** 判断（AI）のデモで共通に使う、2 つの部屋と、柱のある広間。3 つはひと回りできる。 */
const ARENA = [
  "####################",
  "#.......#..........#",
  "#.......#..........#",
  "#..##.......###....#",
  "#..##.......###....#",
  "#.......#..........#",
  "#.......#......#...#",
  "###..#######..######",
  "#..................#",
  "#..................#",
  "#...###......##....#",
  "#...###......##....#",
  "#.........##.......#",
  "#.........##.......#",
  "#..................#",
  "####################",
];

export const arenaMap = () => parseMap(ARENA, 0.5);

/** 格子の座標（列, 行）から位置を作る。 */
export const at = (map: GridMap, col: number, row: number) =>
  cellCenter(map, row * map.cols + col);

/** 位置に最も近い、歩けるセル。 */
function nearestWalkable(map: GridMap, point: Vector3) {
  const center = cellAt(map, point.x, point.z);
  if (walkable(map, center)) {
    return center;
  }
  let best = -1;
  let bestDistance = Number.POSITIVE_INFINITY;
  const probe = new Vector3();
  for (const index of map.blocked.keys()) {
    if (walkable(map, index)) {
      const distance = cellCenter(map, index, probe).distanceToSquared(point);
      if (distance < bestDistance) {
        bestDistance = distance;
        best = index;
      }
    }
  }
  return best;
}

/** 体の半径（m）。まっすぐ歩けるかを、この幅の余裕をもって調べる。 */
const BODY_RADIUS = 0.17;

function canWalkStraight(map: GridMap, a: Vector3, b: Vector3) {
  const side = new Vector3(a.z - b.z, 0, b.x - a.x).setLength(BODY_RADIUS);
  return [1, -1].every((sign) =>
    lineOfSight(
      map,
      a.clone().addScaledVector(side, sign),
      b.clone().addScaledVector(side, sign)
    )
  );
}

/** 格子の A* で経路を求め、まっすぐ歩ける間の点を省く。 */
function routeTo(map: GridMap, from: Vector3, to: Vector3) {
  const start = nearestWalkable(map, from);
  const goal = nearestWalkable(map, to);
  const { path } = gridSearch(map, [start], goal, {
    mode: "astar",
    diagonal: true,
  });
  const reached = walkable(map, cellAt(map, to.x, to.z));
  const end = reached ? to.clone().setY(0) : cellCenter(map, goal);
  const points = [
    from.clone(),
    ...path.slice(1, -1).map((index) => cellCenter(map, index)),
    end,
  ];
  const result = [from.clone()];
  let anchor = 0;
  while (anchor < points.length - 1) {
    let next = points.length - 1;
    const origin = points[anchor] ?? from;
    while (
      next > anchor + 1 &&
      !canWalkStraight(map, origin, points[next] ?? origin)
    ) {
      next--;
    }
    result.push(points[next] ?? end);
    anchor = next;
  }
  return result;
}

/** 地図の中の、歩ける点を 1 つ選ぶ。 */
export function randomWalkable(map: GridMap, random: () => number) {
  for (;;) {
    const index = Math.floor(random() * map.blocked.length);
    if (walkable(map, index)) {
      return cellCenter(map, index);
    }
  }
}

const RAYS = 180;

/**
 * 見えている範囲の扇形。壁にさえぎられた先は塗らない。
 * 中心は濃く、縁に向けて薄くなる。
 */
export function sightFan(map: GridMap, opacity = 0.34) {
  const positions = new BufferAttribute(new Float32Array((RAYS + 2) * 3), 3);
  const colors = new BufferAttribute(new Float32Array((RAYS + 2) * 4), 4);
  const geometry = new BufferGeometry();
  geometry.setAttribute("position", positions);
  geometry.setAttribute("color", colors);
  geometry.setIndex(
    Array.from({ length: RAYS }, (_, ray) => [0, ray + 1, ray + 2]).flat()
  );
  const fan = new Mesh(
    geometry,
    new MeshBasicMaterial({
      vertexColors: true,
      transparent: true,
      side: DoubleSide,
      depthWrite: false,
      toneMapped: false,
    })
  );
  fan.frustumCulled = false;
  const tint = new Color();
  const point = (index: number, x: number, z: number, alpha: number) => {
    positions.setXYZ(index, x, 0.02, z);
    colors.setXYZW(index, tint.r, tint.g, tint.b, alpha);
  };
  /** 位置、体の向き（ラジアン）、視野の角度、届く距離から描き直す。 */
  const draw = (
    from: Vector3,
    sight: { heading: number; angle: number; range: number; color: string }
  ) => {
    tint.set(sight.color);
    point(0, from.x, from.z, opacity);
    for (let ray = 0; ray <= RAYS; ray++) {
      const angle = sight.heading + sight.angle * (ray / RAYS - 0.5);
      const dx = Math.sin(angle);
      const dz = Math.cos(angle);
      const reach = castRay(map, from, dx, dz, sight.range);
      const faded = 1 - 0.7 * (reach / sight.range);
      point(ray + 1, from.x + dx * reach, from.z + dz * reach, opacity * faded);
    }
    positions.needsUpdate = true;
    colors.needsUpdate = true;
  };
  return Object.assign(fan, { draw });
}

/** 判断のデモに共通の視点。図を置く右側は、reserveRight で空ける。 */
export const ARENA_CAMERA = {
  position: [0, 9.6, 5.6],
  target: [0, 0, 0.4],
  fov: 39,
} as const satisfies DemoModule["camera"];

/** 頭の上の札の高さ（m）。 */
const TAG_HEIGHT = 1.2;
/** これより行き先が近ければ、経路を引き直さない（m）。 */
const SAME_GOAL = 0.2;

export type Actor = ReturnType<typeof actor>;

/** 地図の上を歩く人。goTo で経路を引き、update で進める。 */
export function actor(
  context: DemoContext,
  map: GridMap,
  options: { accent: string; start: Vector3 }
) {
  const man = mannequin({ accent: options.accent });
  const move = walker(man);
  const tag = context.label("", { color: options.accent });
  const ring = floorRing(options.accent, 0.26);
  context.scene.add(man.root, tag, ring);
  const { position } = man.root;
  let destination: Vector3 | null = null;
  move.setPath([options.start]);

  const goTo = (target: Vector3) => {
    if (destination && destination.distanceTo(target) < SAME_GOAL) {
      return;
    }
    destination = target.clone();
    move.setPath(routeTo(map, position, target));
  };
  const stop = () => {
    destination = null;
    move.setPath([position.clone()]);
  };
  /** その場から、別の場所へ移す。 */
  const place = (point: Vector3) => {
    destination = null;
    move.setPath([point]);
  };
  const update = (dt: number, speed = 1.2) => {
    if (move.update(dt, speed).done) {
      destination = null;
    }
    tag.position.copy(position).setY(TAG_HEIGHT);
    ring.position.copy(position);
  };
  /** 相手が視野の角度と距離の中にいて、壁にさえぎられていないか。 */
  const sees = (target: Vector3, sight: { angle: number; range: number }) => {
    const dx = target.x - position.x;
    const dz = target.z - position.z;
    const distance = length2(dx, dz);
    if (distance > sight.range) {
      return false;
    }
    const { y: heading } = man.root.rotation;
    const facing =
      (dx * Math.sin(heading) + dz * Math.cos(heading)) /
      Math.max(1e-6, distance);
    return (
      facing >= Math.cos(Math.min(Math.PI, sight.angle / 2)) &&
      lineOfSight(map, position, target)
    );
  };
  return {
    man,
    tag,
    ring,
    position,
    goTo,
    stop,
    place,
    update,
    sees,
    face: move.face,
    /** その場で向きだけを変える。 */
    turn(angle: number) {
      const heading = man.root.rotation.y + angle;
      move.face(
        new Vector3(
          position.x + Math.sin(heading),
          0,
          position.z + Math.cos(heading)
        )
      );
    },
    get heading() {
      return man.root.rotation.y;
    },
    get arrived() {
      return destination === null;
    },
  };
}

/** その場で左右を見回す。seconds は、見回し始めてからの時間。 */
export function lookAround(body: Actor) {
  let seconds = 0;
  return {
    get seconds() {
      return seconds;
    },
    reset() {
      seconds = 0;
    },
    update(dt: number) {
      seconds += dt;
      body.stop();
      body.turn(dt * 2.2 * Math.sign(Math.sin(seconds * 1.6 + 0.6)));
      body.update(dt);
    },
  };
}

/** 相手の方を向いて、腕を振る。 */
export function strike(body: Actor, target: Vector3, dt: number, time: number) {
  body.stop();
  body.face(target);
  body.update(dt);
  body.man.upperArm.R.rotation.x = -1.5 + Math.sin(time * 13) * 0.7;
}

/** 決めた道を順に回る。first は、最初に向かう点の番号。着いたときに true を返す。 */
export function patrolOf(points: readonly Vector3[], first = 0) {
  let index = first;
  return (walking: Actor) => {
    const reached =
      walking.position.distanceTo(points[index] ?? walking.position) < 0.2;
    if (reached) {
      index = (index + 1) % points.length;
    }
    const next = points[index];
    if (next) {
      walking.goTo(next);
    }
    return reached;
  };
}

/** 逃げる先の点数で、見えない所に足す分と、先に着けない所から引く分。 */
const HIDDEN_BONUS = 3;
const CUT_OFF_PENALTY = 40;

/** 追う人たちより先に着けて、できればそのだれからも見えない所。 */
function hideout(map: GridMap, runner: Vector3, hunters: readonly Vector3[]) {
  const fieldFrom = (points: readonly Vector3[]) =>
    gridSearch(
      map,
      points.map((point) => nearestWalkable(map, point)),
      -1,
      { mode: "dijkstra", diagonal: true }
    ).g;
  const mine = fieldFrom([runner]);
  const theirs = fieldFrom(hunters);
  const spot = new Vector3();
  let best = nearestWalkable(map, runner);
  let bestScore = Number.NEGATIVE_INFINITY;
  for (const cell of map.blocked.keys()) {
    if (!walkable(map, cell)) {
      continue;
    }
    cellCenter(map, cell, spot);
    const reach = theirs[cell] ?? 0;
    const lead = reach - (mine[cell] ?? 0);
    const seen = hunters.some((hunter) => lineOfSight(map, hunter, spot));
    const score =
      lead +
      reach * 0.3 +
      (seen ? 0 : HIDDEN_BONUS) -
      (lead > 0 ? 0 : CUT_OFF_PENALTY);
    if (score > bestScore) {
      best = cell;
      bestScore = score;
    }
  }
  return cellCenter(map, best);
}

/** 逃げる先を選び直す間隔と、逃げたあとで隠れている時間（秒）。 */
const FLEE_INTERVAL = 0.8;
const HIDE_TIME = 3;

/**
 * プレイヤー。params の auto が true の間は、決めた道を回り、追われると隠れる所へ逃げる。
 * 床をクリックすると、自動をやめてそこへ歩く（walkTo を呼ぶ）。
 */
export function playerActor(
  context: DemoContext,
  map: GridMap,
  loop: readonly Vector3[],
  options: { accent?: string; name?: string } = {}
) {
  const { accent = palette.lime, name = "プレイヤー" } = options;
  const start = loop[0] ?? new Vector3();
  const body = actor(context, map, { accent, start });
  const { goTo, place, update: walk } = body;
  let patrol = patrolOf(loop);
  /** その場で待つ残り時間（秒）。 */
  let waiting = 0;
  const walkTo = (point: Vector3) => {
    if (!walkable(map, cellAt(map, point.x, point.z))) {
      return;
    }
    if (context.params["auto"] === true) {
      context.setParam("auto", false);
    }
    goTo(point.clone().setY(0));
  };
  let rethink = 0;
  /** hunters は、追ってきている人の位置。 */
  const update = (
    dt: number,
    speed = 1.2,
    hunters: readonly Vector3[] = []
  ) => {
    waiting = Math.max(0, waiting - dt);
    rethink = Math.max(0, rethink - dt);
    const auto = context.params["auto"] === true;
    if (auto && hunters.length > 0) {
      waiting = HIDE_TIME;
      if (rethink === 0) {
        rethink = FLEE_INTERVAL;
        goTo(hideout(map, body.position, hunters));
      }
    } else if (auto && waiting === 0) {
      patrol(body);
    }
    walk(dt, speed);
    // 札は足元に出し、相手の頭の上の札と重ならないようにする
    body.tag.position.setY(0).setZ(body.position.z + 0.5);
  };
  /** 道の上の、相手のだれからも遠い点へ戻す。wait 秒待ってから、続きを回る。 */
  const respawn = (away: readonly Vector3[], wait: number) => {
    const distances = loop.map((point) =>
      Math.min(
        ...away.map(
          (other) =>
            point.distanceTo(other) * (lineOfSight(map, point, other) ? 0.4 : 1)
        )
      )
    );
    const farthest = distances.indexOf(Math.max(...distances));
    patrol = patrolOf(loop, farthest);
    waiting = wait;
    place(loop[farthest] ?? start);
  };
  body.tag.setText(name);
  return Object.assign(body, { walkTo, update, respawn });
}
