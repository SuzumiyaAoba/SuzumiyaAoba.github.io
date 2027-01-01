import type { Vector3 } from "three";
import type { Point2 } from "./delaunay";
import { clamp, palette } from "./kit";
import { mannequin } from "./mannequin";
import { goalFlag, walker } from "./navgrid";
import { NAV_BOUNDS, NAV_OBSTACLES, obstacleBoxes, toVector } from "./navmesh";
import type { DemoContext } from "./types";

/** 自動で回る目的地。中央の壁を行き来する順に並べてある。 */
const TOUR: readonly Point2[] = [
  { x: 6, y: -3.5 },
  { x: -2.6, y: 1.3 },
  { x: 4.3, y: 3.8 },
  { x: -6, y: -3.7 },
  { x: 4.2, y: 0.2 },
  { x: -6, y: 3.5 },
];
const START: Point2 = { x: -6, y: 3.5 };
/** 着いてから次の目的地を選ぶまでの時間（秒）。 */
const REST = 1.4;

type Trip = { start: Point2; goal: Point2 };

/**
 * ナビメッシュのデモに共通の、歩く人と目的地の旗。
 * 目的地は、床のクリックか旗のドラッグで変えられる。変わるたびに、出発点と目的地、
 * 歩く人を渡して onDepart を呼ぶ。
 * 返り値の leave は、今の道のりを出発点から歩き直す。条件を変えたときに使う。
 * params の auto が true の間は、着くたびに次の目的地を自動で選ぶ。
 */
export function navTrip(
  context: DemoContext,
  onDepart: (trip: Trip, agent: ReturnType<typeof walker>) => void
) {
  const { scene, params } = context;
  const man = mannequin({ accent: palette.lime });
  const agent = walker(man, { speed: 1.9 });
  const flag = goalFlag();
  scene.add(obstacleBoxes(NAV_OBSTACLES), man.root, flag);
  const trip: Trip = { start: START, goal: TOUR[0] ?? START };
  /** 今の道のりの出発点。 */
  let origin = START;
  let leg = 0;
  let rested = 0;
  agent.setPath([toVector(START)]);

  const leave = () => {
    trip.start = origin;
    rested = 0;
    onDepart(trip, agent);
    flag.position.copy(toVector(trip.goal));
  };
  /** 人が立っている所から、目的地へ向かう。 */
  const depart = (goal: Point2) => {
    origin = { x: agent.position.x, y: agent.position.z };
    trip.goal = goal;
    leave();
  };
  const steer = (point: Vector3) => {
    if (params["auto"] === true) {
      context.setParam("auto", false);
    }
    depart({ x: point.x, y: point.z });
  };
  context.onPick(steer);
  context.draggable(flag, {
    origin: [0, 0, 0],
    clamp: (position) =>
      position.set(
        clamp(position.x, NAV_BOUNDS.x0, NAV_BOUNDS.x1),
        0,
        clamp(position.z, NAV_BOUNDS.y0, NAV_BOUNDS.y1)
      ),
    onDrag: steer,
  });

  /** 着いてから少し待ち、自動なら次の目的地へ向かう。 */
  const rest = (arrived: boolean, dt: number) => {
    rested = arrived ? rested + dt : 0;
    if (rested > REST && params["auto"] === true) {
      leg = (leg + 1) % TOUR.length;
      depart(TOUR[leg] ?? START);
    }
  };
  return { agent, leave, rest };
}
