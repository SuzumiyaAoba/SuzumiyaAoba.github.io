import {
  BoxGeometry,
  Color,
  Group,
  InstancedMesh,
  Matrix4,
  MeshStandardMaterial,
  Vector3,
} from "three";
import { delaunaySteps, minimumSpanningTree, uniqueEdges } from "./delaunay";
import type { Point2 } from "./delaunay";
import { carve, connectRooms, countExits } from "./dungeon";
import type { Corridor, Dungeon, Rect } from "./dungeon";
import { palette, rng, segments } from "./kit";

type Link = [number, number];

const COLUMNS = 40;
const ROWS = 24;
const CELLS = COLUMNS * ROWS;
const CELL = 0.2;
const ROCK_HEIGHT = 0.22;
const FLOOR_HEIGHT = 0.05;

const colors = {
  rock: new Color("#3b4252"),
  room: new Color("#d9c7a4"),
  corridor: new Color("#a58d66"),
};

/** 部屋を、2 マス以上あけてばらばらに置く。置ける場所がなくなったら、そこでやめる。 */
function scatterRooms(count: number, seed: number) {
  const random = rng(seed);
  const between = (least: number, most: number) =>
    least + Math.floor(random() * (most - least + 1));
  const rooms: Rect[] = [];
  for (let attempt = 0; attempt < 800 && rooms.length < count; attempt++) {
    const w = between(4, 7);
    const h = between(3, 5);
    const x = between(1, COLUMNS - 1 - w);
    const y = between(1, ROWS - 1 - h);
    const isFree = rooms.every(
      (other) =>
        x >= other.x + other.w + 2 ||
        other.x >= x + w + 2 ||
        y >= other.y + other.h + 2 ||
        other.y >= y + h + 2
    );
    if (isFree) {
      rooms.push({ x, y, w, h });
    }
  }
  return rooms;
}

const centerOf = ({ x, y, w, h }: Rect): Point2 => ({
  x: x + w / 2,
  y: y + h / 2,
});

/** 部屋の中心をドロネー分割でつなぎ、最小全域木と、少しの輪だけを通路として残す。 */
export function linkRooms(options: {
  count: number;
  /** 木に使わなかった辺のうち、通路に戻す割合。 */
  loops: number;
  seed: number;
}) {
  const rooms = scatterRooms(options.count, options.seed);
  const centers = rooms.map(centerOf);
  const candidates = uniqueEdges(delaunaySteps(centers).triangles);
  const { tree, rest } = minimumSpanningTree(centers, candidates);
  // 短い辺から戻すと、近いのに遠回りになっている部屋どうしがつながりやすい
  const loops = rest.slice(0, Math.round(rest.length * options.loops));
  const dig = (links: readonly Link[]): Corridor[] =>
    links.map((pair) => ({
      area: -1,
      rooms: pair,
      cells: connectRooms(rooms, pair, COLUMNS),
    }));
  const dungeon: Dungeon = {
    areas: rooms.map((room) => ({
      rect: room,
      depth: 0,
      children: null,
      vertical: false,
      room,
    })),
    splits: [],
    corridors: dig(tree),
    extras: dig(loops),
  };
  const kinds = (dug: boolean) =>
    carve(dungeon, COLUMNS, ROWS, {
      rooms: true,
      corridors: dug ? tree.length : 0,
      extras: dug ? loops.length : 0,
    });
  /** 出入口が 1 つしかない部屋の数。 */
  const deadEnds = () => {
    const dug = kinds(true);
    return rooms.filter((room) => countExits(room, dug, COLUMNS) === 1).length;
  };
  return { rooms, centers, candidates, tree, loops, kinds, deadEnds };
}
export type LinkedRooms = ReturnType<typeof linkRooms>;

/** 岩の板から部屋と通路を掘り出した地図と、その上に引く線。 */
export function linkedRoomsView() {
  const group = new Group();
  const tiles = new InstancedMesh(
    new BoxGeometry(CELL, 1, CELL).translate(0, 0.5, 0),
    new MeshStandardMaterial({ roughness: 0.85 }),
    CELLS
  );
  tiles.frustumCulled = false;
  tiles.castShadow = true;
  tiles.receiveShadow = true;
  const candidateLines = segments([], palette.ink, { width: 2, opacity: 0.8 });
  const treeLines = segments([], palette.lime, { width: 5 });
  const loopLines = segments([], palette.amber, { width: 5 });
  group.add(tiles, candidateLines, treeLines, loopLines);
  /** 岩（0）から床（1）まで、どれだけ掘れたか。 */
  const dug = new Float32Array(CELLS);
  const matrix = new Matrix4();
  const color = new Color();

  const lineOf = ({ centers }: LinkedRooms, links: readonly Link[]) =>
    links.flatMap((link) =>
      link.map((room) => {
        const { x = 0, y = 0 } = centers[room] ?? {};
        return new Vector3(
          (x - COLUMNS / 2) * CELL,
          ROCK_HEIGHT + 0.06,
          (y - ROWS / 2) * CELL
        );
      })
    );
  const setMap = (map: LinkedRooms) => {
    candidateLines.setPoints(lineOf(map, map.candidates));
    treeLines.setPoints(lineOf(map, map.tree));
    loopLines.setPoints(lineOf(map, map.loops));
  };

  /** 掘り終えた形へ近づける。share は 1 回で近づく割合。 */
  const paint = (kinds: Uint8Array, share: number) => {
    for (const [index, kind] of kinds.entries()) {
      const before = dug[index] ?? 0;
      const depth = before + (Math.min(1, kind) - before) * share;
      dug[index] = depth;
      color
        .copy(colors.rock)
        .lerp(kind === 2 ? colors.corridor : colors.room, depth);
      const height = ROCK_HEIGHT + (FLOOR_HEIGHT - ROCK_HEIGHT) * depth;
      matrix
        .makeScale(1, height, 1)
        .setPosition(
          ((index % COLUMNS) + 0.5 - COLUMNS / 2) * CELL,
          0,
          (Math.floor(index / COLUMNS) + 0.5 - ROWS / 2) * CELL
        );
      tiles.setMatrixAt(index, matrix);
      tiles.setColorAt(index, color);
    }
    tiles.instanceMatrix.needsUpdate = true;
    if (tiles.instanceColor) {
      tiles.instanceColor.needsUpdate = true;
    }
  };

  /** 手順（1：候補の辺、2：最小全域木、3：輪、4：通路）に合わせて、線の濃さを変える。 */
  const setStage = (stage: number) => {
    candidateLines.material.transparent = true;
    candidateLines.material.opacity = [0.85, 0.22, 0.22, 0][stage - 1] ?? 0;
    treeLines.visible = stage >= 2;
    loopLines.visible = stage >= 3;
    for (const line of [treeLines, loopLines]) {
      line.material.transparent = true;
      line.material.opacity = stage === 4 ? 0.55 : 1;
    }
  };
  return { group, setMap, paint, setStage };
}
