import { Color, Vector3 } from "three";
import { floorRing, gridSearch, setKind, WALL } from "../../navgrid";
import type { GridMap } from "../../navgrid";
import { disposeObject, palette, polyline, segments } from "../../kit";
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
import type { NavMesh } from "../../navmesh";
import type { Point2 } from "../../delaunay";
import type { DemoModule } from "../../types";

/** 比べる格子の 1 マス（m）。 */
const CELL = 0.25;
/** 中央の壁にある通り道の幅（m）。狭い順。 */
const GAPS = [0.7, 1.1, 1.8] as const;

/** 隣どうしの面を見分けられるよう、明るさを少しずつ変える。 */
const FACE_COLORS = ["#33506b", "#3f6183", "#2c4660", "#4a6f93"] as const;
const faceColor = (index: number) =>
  new Color(FACE_COLORS[(index * 7) % FACE_COLORS.length]);

/** 同じ床を格子で表した地図。中心が歩ける面に入るマスを、歩けるマスにする。 */
function gridOf({ bounds, obstacles }: NavMesh): GridMap {
  const cols = Math.round((NAV_BOUNDS.x1 - NAV_BOUNDS.x0) / CELL);
  const rows = Math.round((NAV_BOUNDS.y1 - NAV_BOUNDS.y0) / CELL);
  const map: GridMap = {
    cols,
    rows,
    cell: CELL,
    blocked: new Uint8Array(cols * rows),
    cost: new Float32Array(cols * rows).fill(1),
    kind: [],
  };
  for (let index = 0; index < cols * rows; index++) {
    const x = NAV_BOUNDS.x0 + ((index % cols) + 0.5) * CELL;
    const y = NAV_BOUNDS.y0 + (Math.floor(index / cols) + 0.5) * CELL;
    const outside =
      x < bounds.x0 || x > bounds.x1 || y < bounds.y0 || y > bounds.y1;
    const blocked = obstacles.some(
      (rect) => x > rect.x0 && x < rect.x1 && y > rect.y0 && y < rect.y1
    );
    if (outside || blocked) {
      setKind(map, index, WALL);
    }
  }
  return map;
}

/** 点にいちばん近い、歩けるマス。 */
function nearestCell(map: GridMap, point: Point2) {
  let best = -1;
  let bestDistance = Number.POSITIVE_INFINITY;
  for (const [index, blocked] of map.blocked.entries()) {
    const x = ((index % map.cols) + 0.5) * CELL + NAV_BOUNDS.x0;
    const y = (Math.floor(index / map.cols) + 0.5) * CELL + NAV_BOUNDS.y0;
    const distance = (x - point.x) ** 2 + (y - point.y) ** 2;
    if (blocked === 0 && distance < bestDistance) {
      bestDistance = distance;
      best = index;
    }
  }
  return best;
}

/** 歩けるマスの線。 */
function gridLines(map: GridMap) {
  const lines: Vector3[] = [];
  for (const [index, blocked] of map.blocked.entries()) {
    if (blocked === 0) {
      const x = (index % map.cols) * CELL + NAV_BOUNDS.x0;
      const z = Math.floor(index / map.cols) * CELL + NAV_BOUNDS.y0;
      const corner = new Vector3(x, 0.03, z);
      lines.push(
        corner,
        new Vector3(x + CELL, 0.03, z),
        corner,
        new Vector3(x, 0.03, z + CELL)
      );
    }
  }
  return lines;
}

export const demo: DemoModule = {
  alt: "歩ける床を凸多角形の集まり（ナビゲーションメッシュ）で表し、その上で経路を探すデモ。壁や箱の周りは、キャラクターの半径の分だけ床が削られている。探索は多角形をノードとして行い、選ばれた多角形の列を黄色で、その中を角をかすめて進む最短の折れ線を赤で示す。半径を大きくすると狭い通り道がふさがり、遠回りの道に変わる。同じ床を 0.25 m の格子で表した場合と、ノードの数を比べられる。",
  camera: { position: [0, 12.6, 6.4], target: [0, 0, 0.5], fov: 40 },
  controls: [
    {
      type: "range",
      key: "radius",
      label: "キャラクターの半径（m）",
      min: 0.1,
      max: 0.7,
      step: 0.05,
      value: 0.3,
    },
    {
      type: "select",
      key: "faces",
      label: "床の分け方",
      value: "convex",
      options: [
        { value: "convex", label: "凸多角形にまとめる" },
        { value: "triangles", label: "三角形のまま" },
      ],
    },
    {
      type: "select",
      key: "path",
      label: "面の列の中の経路",
      value: "funnel",
      options: [
        { value: "funnel", label: "ファネル法で引き締める" },
        { value: "middles", label: "境目の中点を結ぶ" },
      ],
    },
    {
      type: "toggle",
      key: "grid",
      label: "0.25 m の格子を重ねる",
      value: false,
    },
    {
      type: "toggle",
      key: "auto",
      label: "着いたら次の目的地へ進む",
      value: true,
    },
  ],
  legend: [
    { color: FACE_COLORS[1], label: "歩ける面（ナビメッシュ）" },
    { color: palette.amber, label: "通る面の列（回廊）" },
    { color: palette.coral, label: "経路" },
    { color: palette.lime, label: "キャラクターの半径" },
  ],
  hint: "床のクリックか、旗のドラッグで目的地を変えられます。",
  setup(context) {
    const { scene, params } = context;
    const pathLine = polyline([], palette.coral, { width: 5 });
    const lines = segments([], palette.ink, { width: 1, opacity: 0.3 });
    const ring = floorRing(palette.lime, 1);
    scene.add(pathLine, lines, ring);

    let mesh = buildNavMesh(NAV_BOUNDS, NAV_OBSTACLES, 0.3);
    let view = navMeshView(mesh);
    let grid = gridOf(mesh);
    let gridCells = 0;
    let shape = "";
    let route = "";
    /** 三角形のままのときと、まとめたときの面の数。 */
    let counts = { triangles: 0, convex: 0 };
    const found = { faces: 0, cells: 0, length: 0, middles: 0, ok: false };

    const plan: Parameters<typeof navTrip>[1] = (trip, traveler) => {
      trip.start = nearestPoint(mesh, trip.start);
      trip.goal = nearestPoint(mesh, trip.goal);
      const { start, goal } = trip;
      const { corridor, expanded } = findCorridor(mesh, start, goal);
      const portals = portalsOf(mesh, corridor, start, goal);
      const middles = portals.map(({ left, right }) => ({
        x: (left.x + right.x) / 2,
        y: (left.y + right.y) / 2,
      }));
      const tight = funnel(portals).path;
      found.ok = corridor.length > 0;
      found.faces = expanded;
      found.cells = gridSearch(
        grid,
        [nearestCell(grid, start)],
        nearestCell(grid, goal),
        { mode: "astar", diagonal: true }
      ).steps;
      found.length = pathLength(tight);
      found.middles = pathLength(middles);
      const chosen = params["path"] === "middles" ? middles : tight;
      const path = found.ok ? chosen : [start];
      pathLine.setPoints(path.map((point) => toVector(point, 0.05)));
      traveler.setPath(path.map((point) => toVector(point)));
      const inside = new Set(corridor);
      for (const index of mesh.polygons.keys()) {
        const color = faceColor(index);
        view.tint(
          index,
          inside.has(index) ? color.lerp(new Color(palette.amber), 0.6) : color
        );
      }
      view.commit();
    };
    const { agent, leave, rest } = navTrip(context, plan);

    const rebuild = () => {
      const radius = Number(params["radius"]);
      const convex = buildNavMesh(NAV_BOUNDS, NAV_OBSTACLES, radius);
      const triangles = buildNavMesh(NAV_BOUNDS, NAV_OBSTACLES, radius, false);
      counts = {
        triangles: triangles.polygons.length,
        convex: convex.polygons.length,
      };
      mesh = params["faces"] === "triangles" ? triangles : convex;
      scene.remove(view);
      disposeObject(view);
      view = navMeshView(mesh);
      scene.add(view);
      grid = gridOf(mesh);
      gridCells = grid.blocked.reduce((sum, value) => sum + 1 - value, 0);
      lines.setPoints(gridLines(grid));
      agent.resize(0.34 + radius * 0.85);
      ring.scale.set(radius, 1, radius);
    };

    const describe = () => {
      const radius = Number(params["radius"]);
      const closed = GAPS.filter((gap) => gap <= radius * 2 + 1e-6);
      if (!found.ok) {
        return "この大きさでは、目的地まで歩ける面がつながっていない。";
      }
      if (params["grid"] === true) {
        return `同じ床を格子で表すと ${gridCells} マスになる。A* が調べるノードは、面なら ${found.faces} 個、格子なら ${found.cells} 個。`;
      }
      if (params["path"] === "middles") {
        return `境目の中点を結ぶと、面の形につられて折れ曲がる。ファネル法の経路より ${(found.middles - found.length).toFixed(1)} m 長い。`;
      }
      if (params["faces"] === "triangles") {
        return `三角形のままだと ${counts.triangles} 面。凸の形を保ったまま隣どうしをつなぐと、${counts.convex} 面で済む。`;
      }
      if (closed.length > 0) {
        return `直径 ${(radius * 2).toFixed(1)} m の体では、幅 ${closed.join(" m と ")} m の通り道を通れない。歩ける面が途切れるので、別の道を選ぶ。`;
      }
      return `床を ${counts.convex} 個の凸多角形で表した。A* が選んだ面の列（黄色）の中で、角をかすめる最短の折れ線を引く。`;
    };

    return {
      update({ dt }) {
        const nextShape = `${String(params["radius"])}|${String(params["faces"])}`;
        const nextRoute = String(params["path"]);
        if (nextShape !== shape) {
          shape = nextShape;
          route = nextRoute;
          rebuild();
          leave();
        } else if (nextRoute !== route) {
          route = nextRoute;
          leave();
        }
        const { done } = agent.update(dt);
        ring.position.copy(agent.position);
        lines.visible = params["grid"] === true;
        rest(done, dt);
        context.readout(
          "ノードの数（面 / 格子）",
          `${mesh.polygons.length} / ${gridCells}`
        );
        context.readout(
          "調べたノード（面 / 格子）",
          found.ok ? `${found.faces} / ${found.cells}` : "—"
        );
        context.caption(describe());
      },
    };
  },
};
