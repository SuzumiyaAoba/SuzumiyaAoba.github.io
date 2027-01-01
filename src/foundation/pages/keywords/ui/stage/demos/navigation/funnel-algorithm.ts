import {
  BufferAttribute,
  BufferGeometry,
  Color,
  DoubleSide,
  Mesh,
  MeshBasicMaterial,
} from "three";
import { marker, palette, pointCloud, polyline, segments } from "../../kit";
import { navTrip } from "../../nav-scene";
import {
  buildNavMesh,
  findCorridor,
  funnel,
  NAV_BOUNDS,
  NAV_OBSTACLES,
  navMeshView,
  nearestPoint,
  pathLength,
  portalsOf,
  toVector,
} from "../../navmesh";
import type { FunnelStep, Portal } from "../../navmesh";
import type { Point2 } from "../../delaunay";
import type { DemoModule } from "../../types";

const RADIUS = 0.3;
/** 線と点を置く高さ。 */
const LINE_Y = 0.05;
const MAX_POINTS = 64;

/** 漏斗の中を薄く塗る三角形。 */
function funnelFan() {
  const positions = new BufferAttribute(new Float32Array(9), 3);
  const geometry = new BufferGeometry();
  geometry.setAttribute("position", positions);
  const fan = new Mesh(
    geometry,
    new MeshBasicMaterial({
      color: palette.ink,
      transparent: true,
      opacity: 0.22,
      side: DoubleSide,
      depthWrite: false,
      toneMapped: false,
    })
  );
  fan.frustumCulled = false;
  const set = (...corners: Point2[]) => {
    for (const [index, { x, y }] of corners.entries()) {
      positions.setXYZ(index, x, LINE_Y - 0.01, y);
    }
    positions.needsUpdate = true;
  };
  return Object.assign(fan, { set });
}

/** この手順で起きたこと。 */
function describeStep({ corner, moved, portal }: FunnelStep, last: number) {
  if (corner) {
    const [crossed, other] = corner === "left" ? ["左", "右"] : ["右", "左"];
    return `${other}の線が${crossed}の線を越えた。${crossed}の線の端は、回り込むしかない曲がり角になる。そこを新しい頂点にして、張り直す。`;
  }
  if (portal === last) {
    return "ゴールまで進んだ。頂点からゴールへの線が最後の区間になり、経路が決まる。";
  }
  if (moved.left && moved.right) {
    return "次のポータルの両端が漏斗の内側にある。左右の線を、どちらもその端まで狭める。";
  }
  if (moved.left || moved.right) {
    const [inner, outer] = moved.left ? ["左", "右"] : ["右", "左"];
    return `${inner}の端だけが漏斗の内側にある。${inner}の線を狭め、${outer}の線はそのまま残す。`;
  }
  return "次のポータルの両端が、どちらも漏斗の外側にある。線は動かさず、次のポータルへ進む。";
}

export const demo: DemoModule = {
  alt: "ナビメッシュの探索で選ばれた面の列（回廊）の中で、角をかすめる最短の折れ線を引くファネル法のデモ。頂点から、面の境目の辺（ポータル）の左端と右端へ線を張って漏斗を作り、ポータルを 1 つずつ進めながら狭めていく。片側の線が反対側の線を越えると、越えられた側の端が曲がり角になり、そこから漏斗を張り直す。ポータルの中点を結んだ経路と、長さを比べられる。",
  camera: { position: [0, 12.6, 6.4], target: [0, 0, 0.5], fov: 40 },
  controls: [
    {
      type: "range",
      key: "interval",
      label: "1 手順の時間（秒）",
      min: 0.1,
      max: 3,
      step: 0.1,
      value: 0.8,
      when: { key: "stepping", is: [true] },
    },
    {
      type: "toggle",
      key: "stepping",
      label: "手順を自動で進める",
      value: true,
    },
    { type: "button", key: "step", label: "1 手順進める" },
    {
      type: "toggle",
      key: "middles",
      label: "中点を結んだ経路と比べる",
      value: true,
    },
    {
      type: "toggle",
      key: "auto",
      label: "着いたら次の目的地へ進む",
      value: true,
    },
  ],
  legend: [
    { color: palette.ink, label: "ポータル（面の境目の辺）と頂点" },
    { color: palette.sky, label: "左の端と、漏斗の左の線" },
    { color: palette.amber, label: "右の端と、漏斗の右の線" },
    { color: palette.coral, label: "決まった経路" },
    {
      color: palette.violet,
      label: "中点を結んだ経路",
      when: [{ key: "middles", is: [true] }],
    },
  ],
  hint: "床のクリックか、旗のドラッグで目的地を変えられます。",
  setup(context) {
    const { scene, params } = context;
    const mesh = buildNavMesh(NAV_BOUNDS, NAV_OBSTACLES, RADIUS, false);
    const view = navMeshView(mesh);
    const doors = segments([], palette.ink, { width: 2, opacity: 0.6 });
    const door = segments([], palette.ink, { width: 5 });
    const ends = pointCloud(MAX_POINTS, { size: 34 });
    const fan = funnelFan();
    const leftLine = polyline([], palette.sky, { width: 3.5 });
    const rightLine = polyline([], palette.amber, { width: 3.5 });
    const pathLine = polyline([], palette.coral, { width: 5 });
    const middleLine = polyline([], palette.violet, {
      width: 2.5,
      dashed: true,
      dashSize: 0.16,
      gapSize: 0.12,
    });
    const apex = marker(palette.ink, 0.11);
    const funnelParts = [door, fan, leftLine, rightLine, apex];
    scene.add(view, doors, ends, middleLine, pathLine, ...funnelParts);

    let portals: Portal[] = [];
    let steps: FunnelStep[] = [];
    let path: Point2[] = [];
    let middles: Point2[] = [];
    let index = 0;
    let waited = 0;
    let walking = false;

    /** 左の端を青、右の端を黄色の点で示す。 */
    const markEnds = () => {
      const colors = [new Color(palette.sky), new Color(palette.amber)];
      ends.sizes.fill(0);
      for (const [k, { left, right }] of portals.slice(1, -1).entries()) {
        for (const [side, point] of [left, right].entries()) {
          const slot = k * 2 + side;
          if (slot < MAX_POINTS) {
            toVector(point, LINE_Y).toArray(ends.positions, slot * 3);
            colors[side]?.toArray(ends.colors, slot * 3);
            ends.sizes[slot] = 1;
          }
        }
      }
      ends.commit();
    };
    const plan: Parameters<typeof navTrip>[1] = (trip, traveler) => {
      trip.start = nearestPoint(mesh, trip.start);
      trip.goal = nearestPoint(mesh, trip.goal);
      const { start, goal } = trip;
      const { corridor } = findCorridor(mesh, start, goal);
      const inside = new Set(corridor);
      for (const face of mesh.polygons.keys()) {
        const shade = face % 2 === 0 ? "#2b3f55" : "#314860";
        view.tint(face, inside.has(face) ? "#5a5648" : shade);
      }
      view.commit();
      portals = portalsOf(mesh, corridor, start, goal);
      ({ steps, path } = funnel(portals));
      middles = portals.map(({ left, right }) => ({
        x: (left.x + right.x) / 2,
        y: (left.y + right.y) / 2,
      }));
      doors.setPoints(
        portals
          .slice(1, -1)
          .flatMap(({ left, right }) => [
            toVector(left, LINE_Y - 0.02),
            toVector(right, LINE_Y - 0.02),
          ])
      );
      middleLine.setPoints(middles.map((point) => toVector(point, LINE_Y)));
      markEnds();
      index = 0;
      waited = 0;
      walking = false;
      traveler.setPath([toVector(start)]);
    };
    const { agent, leave, rest } = navTrip(context, plan);
    agent.resize(0.6);
    leave();

    const advance = () => {
      waited = 0;
      if (walking) {
        return;
      }
      if (index < steps.length - 1) {
        index++;
        return;
      }
      walking = true;
      agent.setPath(path.map((point) => toVector(point)));
    };
    const lineTo = (from: Point2, to: Point2) => [
      toVector(from, LINE_Y + 0.01),
      toVector(to, LINE_Y + 0.01),
    ];
    const drawFunnel = (step: FunnelStep) => {
      const portal = portals[step.portal];
      leftLine.setPoints(lineTo(step.apex, step.left));
      rightLine.setPoints(lineTo(step.apex, step.right));
      door.setPoints(portal ? lineTo(portal.left, portal.right) : []);
      fan.set(step.apex, step.left, step.right);
      apex.position.copy(toVector(step.apex, LINE_Y));
    };

    return {
      update({ dt }) {
        if (params["stepping"] === true && !walking) {
          waited += dt;
          if (waited >= Number(params["interval"])) {
            advance();
          }
        }
        const step = steps[index];
        for (const part of funnelParts) {
          part.visible = !walking;
        }
        middleLine.visible = params["middles"] === true;
        const decided = walking ? path : (step?.path ?? []);
        // 経路の両端（始点とゴール）は、曲がり角に数えない
        const reached = walking || index === steps.length - 1;
        const corners = Math.max(0, decided.length - (reached ? 2 : 1));
        pathLine.setPoints(
          decided.map((point) => toVector(point, LINE_Y + 0.02))
        );
        if (step && !walking) {
          drawFunnel(step);
          context.caption(describeStep(step, portals.length - 1));
        } else {
          const saved = pathLength(middles) - pathLength(path);
          context.caption(
            `角をかすめて進む、この回廊の中で最短の折れ線。中点を結んだ経路より ${saved.toFixed(1)} m 短く、曲がる所も少ない。`
          );
        }
        const { done } = agent.update(walking ? dt : 0);
        rest(walking && done, dt);
        context.readout(
          "調べたポータル",
          `${step?.portal ?? 0} / ${portals.length - 1}`
        );
        context.readout("曲がり角", String(corners));
        context.readout(
          "長さ（中点を結ぶ / ファネル法）",
          `${pathLength(middles).toFixed(1)} / ${pathLength(path).toFixed(1)} m`
        );
      },
      action(key) {
        if (key === "step") {
          if (params["stepping"] === true) {
            context.setParam("stepping", false);
          }
          advance();
        }
      },
    };
  },
};
