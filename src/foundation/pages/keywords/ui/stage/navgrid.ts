import {
  BoxGeometry,
  BufferGeometry,
  Color,
  ConeGeometry,
  CylinderGeometry,
  DoubleSide,
  Group,
  InstancedMesh,
  Matrix4,
  Mesh,
  MeshBasicMaterial,
  RingGeometry,
  SphereGeometry,
  Vector3,
} from "three";
import type { ColorRepresentation } from "three";
import { part, plantField, propField } from "./flora";
import { hash2, palette, standard, TAU } from "./kit";
import { locomotion } from "./mannequin";
import type { Mannequin } from "./mannequin";
import { length2 } from "./numeric";

/** 格子の地図。セル番号は row * cols + col。x は列、z は行の向き。 */
export type GridMap = {
  cols: number;
  rows: number;
  cell: number;
  /** 0 = 通れる、1 = 壁。 */
  blocked: Uint8Array;
  /** 1 マス進むコスト（通れるセルのみ意味を持つ）。 */
  cost: Float32Array;
  /** 地形の種類（文字）。 */
  kind: string[];
};

/** 地図の文字。 */
export const WALL = "#";
export const PLAIN = ".";
export const WOODS = ",";
export const SWAMP = "~";

/** 地形ごとの、1 マス進むコストと色。 */
export const TERRAIN: Record<string, { cost: number; color: string }> = {
  [PLAIN]: { cost: 1, color: "#3b3833" },
  [WOODS]: { cost: 2, color: "#35563a" },
  [SWAMP]: { cost: 4, color: "#54492f" },
};

const WALL_COLOR = "#8c857a";

/** セルの地形を変える。 */
export function setKind(map: GridMap, index: number, kind: string) {
  map.kind[index] = kind;
  map.blocked[index] = kind === WALL ? 1 : 0;
  map.cost[index] = TERRAIN[kind]?.cost ?? 1;
}

/** 文字列の地図を読む。「#」は壁、それ以外は TERRAIN の地形。 */
export function parseMap(lines: readonly string[], cell = 0.5): GridMap {
  const rows = lines.length;
  const cols = Math.max(...lines.map((line) => line.length));
  const map: GridMap = {
    cols,
    rows,
    cell,
    blocked: new Uint8Array(cols * rows),
    cost: new Float32Array(cols * rows),
    kind: [],
  };
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      setKind(map, r * cols + c, lines[r]?.charAt(c) || PLAIN);
    }
  }
  return map;
}

const colOf = (map: GridMap, index: number) => index % map.cols;
const rowOf = (map: GridMap, index: number) => Math.floor(index / map.cols);

/** セルの中心（地図の中心が原点、y = 0）。 */
export function cellCenter(map: GridMap, index: number, out = new Vector3()) {
  return out.set(
    (colOf(map, index) - (map.cols - 1) / 2) * map.cell,
    0,
    (rowOf(map, index) - (map.rows - 1) / 2) * map.cell
  );
}

/** 位置を含むセル（地図の外なら -1）。 */
export function cellAt(map: GridMap, x: number, z: number) {
  const c = Math.round(x / map.cell + (map.cols - 1) / 2);
  const r = Math.round(z / map.cell + (map.rows - 1) / 2);
  if (c < 0 || r < 0 || c >= map.cols || r >= map.rows) {
    return -1;
  }
  return r * map.cols + c;
}

export const walkable = (map: GridMap, index: number) =>
  index >= 0 && index < map.blocked.length && map.blocked[index] === 0;

/**
 * 向き（dx, dz。長さ 1）へ進んで、壁に当たるまでの距離。max まで当たらなければ max を返す。
 * 格子の境目を 1 本ずつたどるので、細い壁も飛び越えない。
 */
export function castRay(
  map: GridMap,
  from: Vector3,
  dx: number,
  dz: number,
  max: number
) {
  // セルの左上の角が整数になる座標
  const x = from.x / map.cell + map.cols / 2;
  const z = from.z / map.cell + map.rows / 2;
  let col = Math.floor(x);
  let row = Math.floor(z);
  const strideX = map.cell / Math.max(1e-9, Math.abs(dx));
  const strideZ = map.cell / Math.max(1e-9, Math.abs(dz));
  let nextX = (dx > 0 ? col + 1 - x : x - col) * strideX;
  let nextZ = (dz > 0 ? row + 1 - z : z - row) * strideZ;
  for (;;) {
    const travelled = Math.min(nextX, nextZ);
    if (travelled >= max) {
      return max;
    }
    if (nextX < nextZ) {
      nextX += strideX;
      col += Math.sign(dx);
    } else {
      nextZ += strideZ;
      row += Math.sign(dz);
    }
    const outside = col < 0 || row < 0 || col >= map.cols || row >= map.rows;
    if (outside || !walkable(map, row * map.cols + col)) {
      return travelled;
    }
  }
}

/** 2 点の間に壁がないか。 */
export function lineOfSight(map: GridMap, a: Vector3, b: Vector3) {
  const dx = b.x - a.x;
  const dz = b.z - a.z;
  const distance = length2(dx, dz);
  return (
    distance < 1e-6 ||
    castRay(map, a, dx / distance, dz / distance, distance) >= distance
  );
}

const STEPS = [
  [1, 0],
  [-1, 0],
  [0, 1],
  [0, -1],
  [1, 1],
  [1, -1],
  [-1, 1],
  [-1, -1],
] as const;

/** 隣のセルと、そこまでの長さ（縦横 1、斜め √2）。斜めは角をすり抜けない。 */
function neighbors(map: GridMap, index: number, diagonal: boolean) {
  const c = colOf(map, index);
  const r = rowOf(map, index);
  const result: [number, number][] = [];
  for (const [dc, dr] of STEPS) {
    const isDiagonal = dc !== 0 && dr !== 0;
    if (isDiagonal && !diagonal) {
      continue;
    }
    const nc = c + dc;
    const nr = r + dr;
    if (nc < 0 || nr < 0 || nc >= map.cols || nr >= map.rows) {
      continue;
    }
    const next = nr * map.cols + nc;
    if (!walkable(map, next)) {
      continue;
    }
    if (
      isDiagonal &&
      (!walkable(map, r * map.cols + nc) || !walkable(map, nr * map.cols + c))
    ) {
      continue;
    }
    result.push([next, isDiagonal ? Math.SQRT2 : 1]);
  }
  return result;
}

/** 優先度付きキュー（二分ヒープ）。同じ要素を何度入れてもよい（古いものは取り出し側で捨てる）。 */
export class MinHeap {
  private readonly items: number[] = [];
  private readonly keys: number[] = [];
  get size() {
    return this.items.length;
  }
  push(item: number, key: number) {
    this.items.push(item);
    this.keys.push(key);
    let i = this.items.length - 1;
    while (i > 0) {
      const parent = (i - 1) >> 1;
      if ((this.keys[parent] ?? 0) <= key) {
        break;
      }
      this.swap(i, parent);
      i = parent;
    }
  }
  pop() {
    const [top] = this.items;
    const lastItem = this.items.pop();
    const lastKey = this.keys.pop();
    if (
      this.items.length > 0 &&
      lastItem !== undefined &&
      lastKey !== undefined
    ) {
      this.items[0] = lastItem;
      this.keys[0] = lastKey;
      let i = 0;
      for (;;) {
        const left = i * 2 + 1;
        const right = left + 1;
        let smallest = i;
        if (
          left < this.items.length &&
          (this.keys[left] ?? 0) < (this.keys[smallest] ?? 0)
        ) {
          smallest = left;
        }
        if (
          right < this.items.length &&
          (this.keys[right] ?? 0) < (this.keys[smallest] ?? 0)
        ) {
          smallest = right;
        }
        if (smallest === i) {
          break;
        }
        this.swap(i, smallest);
        i = smallest;
      }
    }
    return top;
  }
  private swap(a: number, b: number) {
    const item = this.items[a] ?? 0;
    const key = this.keys[a] ?? 0;
    this.items[a] = this.items[b] ?? 0;
    this.keys[a] = this.keys[b] ?? 0;
    this.items[b] = item;
    this.keys[b] = key;
  }
}

/**
 * 2 つのセルの間の、残りのコストの見積もり。地形のコストは 1 以上なので、実際のコストを超えない。
 * 斜めに進めるならオクタイル距離、進めないなら縦横の差の和。
 */
export function estimate(
  map: GridMap,
  a: number,
  b: number,
  diagonal: boolean
) {
  const dx = Math.abs(colOf(map, a) - colOf(map, b));
  const dy = Math.abs(rowOf(map, a) - rowOf(map, b));
  return diagonal ? dx + dy + (Math.SQRT2 - 2) * Math.min(dx, dy) : dx + dy;
}

export type SearchMode = "dijkstra" | "astar" | "greedy";

/**
 * 格子の上で経路を探す。1 歩のコストは、入る先のセルの地形のコスト × 長さ。
 * アニメーション用に、各セルが開いた（候補に入った）順番と、閉じた（確定した）順番を記録する。
 * goal が -1 なら全体を調べる（ダイクストラ法の距離の場）。
 * reversed を付けると、各セルから始点へ向かって歩くときのコストで数える。
 */
export function gridSearch(
  map: GridMap,
  sources: readonly number[],
  goal: number,
  options: {
    mode: SearchMode;
    diagonal: boolean;
    weight?: number;
    limit?: number;
    reversed?: boolean;
  }
) {
  const n = map.cols * map.rows;
  const g = new Float32Array(n).fill(Number.POSITIVE_INFINITY);
  const parent = new Int32Array(n).fill(-1);
  const openedAt = new Int32Array(n).fill(-1);
  const closedAt = new Int32Array(n).fill(-1);
  const heap = new MinHeap();
  const weight = options.weight ?? 1;
  const limit = options.limit ?? Number.POSITIVE_INFINITY;
  const h = (index: number) =>
    goal < 0 ? 0 : estimate(map, index, goal, options.diagonal);
  const priority = (index: number) => {
    switch (options.mode) {
      case "dijkstra": {
        return g[index] ?? 0;
      }
      case "greedy": {
        return h(index);
      }
      case "astar": {
        return (g[index] ?? 0) + weight * h(index);
      }
      default: {
        return g[index] ?? 0;
      }
    }
  };
  let step = 0;
  for (const source of sources) {
    g[source] = 0;
    openedAt[source] = 0;
    heap.push(source, priority(source));
  }
  const order: number[] = [];
  while (heap.size > 0) {
    const current = heap.pop();
    if (current === undefined || (closedAt[current] ?? -1) >= 0) {
      continue;
    }
    step++;
    closedAt[current] = step;
    order.push(current);
    if (current === goal) {
      break;
    }
    relaxNeighborEdges(
      map,
      current,
      options,
      closedAt,
      g,
      limit,
      parent,
      openedAt,
      step,
      heap,
      priority
    );
  }
  const path: number[] = [];
  if (goal >= 0 && (closedAt[goal] ?? -1) >= 0) {
    for (let at = goal; at >= 0; at = parent[at] ?? -1) {
      path.push(at);
    }
    path.reverse();
  }
  return { g, parent, openedAt, closedAt, order, path, steps: step };
}

function relaxNeighborEdges(
  map: GridMap,
  current: number,
  options: {
    mode: SearchMode;
    diagonal: boolean;
    weight?: number;
    limit?: number;
    reversed?: boolean;
  },
  closedAt: Int32Array<ArrayBuffer>,
  g: Float32Array<ArrayBuffer>,
  limit: number,
  parent: Int32Array<ArrayBuffer>,
  openedAt: Int32Array<ArrayBuffer>,
  step: number,
  heap: MinHeap,
  priority: (index: number) => number
) {
  for (const [next, length] of neighbors(map, current, options.diagonal)) {
    if ((closedAt[next] ?? -1) >= 0) {
      continue;
    }
    const entered = options.reversed === true ? current : next;
    const candidate = (g[current] ?? 0) + (map.cost[entered] ?? 1) * length;
    if (candidate < (g[next] ?? 0) && candidate <= limit) {
      g[next] = candidate;
      parent[next] = current;
      if ((openedAt[next] ?? -1) < 0) {
        openedAt[next] = step;
      }
      heap.push(next, priority(next));
    }
  }
}

/** 沼に生える草。細い円錐を数本、根元をそろえて束ねる。 */
const reedParts = () =>
  [0, 1, 2, 3].map((blade) => {
    const height = 0.75 + (blade % 2) * 0.25;
    const turn = (blade / 4) * TAU + 0.4;
    return part(
      new ConeGeometry(0.06, height, 4)
        .translate(0, height / 2, 0)
        .rotateX(0.18)
        .rotateY(turn)
        .translate(Math.sin(turn) * 0.24, 0, Math.cos(turn) * 0.24),
      blade % 2 === 0 ? "#8d8a4a" : "#6f7440"
    );
  });

/**
 * 格子の床と壁、林の木、沼の草を描く。tint でセルの色を上書きできる（null で地形の色に戻す）。
 * 地図の地形を変えたときは refresh を呼ぶ。色を変えたあとは commit で反映する。
 */
export function gridView(map: GridMap, options: { wallHeight?: number } = {}) {
  const group = new Group();
  const n = map.cols * map.rows;
  const wallHeight = options.wallHeight ?? 0.5;
  const tiles = new InstancedMesh(
    new BoxGeometry(map.cell * 0.95, 0.06, map.cell * 0.95),
    standard("#ffffff", { roughness: 0.9 }),
    n
  );
  tiles.receiveShadow = true;
  const walls = new InstancedMesh(
    new BoxGeometry(map.cell, wallHeight, map.cell),
    standard(WALL_COLOR, { roughness: 0.85 }),
    n
  );
  walls.castShadow = true;
  walls.receiveShadow = true;
  const trees = plantField("conifer", n);
  const reeds = propField(reedParts(), n);
  for (const mesh of [tiles, walls]) {
    mesh.frustumCulled = false;
  }
  group.add(tiles, walls, trees, reeds);

  const base = Array.from({ length: n }, () => new Color());
  const matrix = new Matrix4();
  const center = new Vector3();
  const shade = new Color();
  const over = new Color();

  const tint = (
    index: number,
    value: ColorRepresentation | null,
    amount = 1
  ) => {
    const own = base[index];
    if (own) {
      shade.copy(own);
      tiles.setColorAt(
        index,
        value === null ? shade : shade.lerp(over.set(value), amount)
      );
    }
  };
  const commit = () => {
    if (tiles.instanceColor) {
      tiles.instanceColor.needsUpdate = true;
    }
  };
  const placePlant = (index: number, kind: string) => {
    const turn = hash2(index, 1) * TAU;
    const size = 0.85 + hash2(index, 2) * 0.3;
    if (kind === WOODS) {
      trees.plant(center, map.cell * size, turn);
    } else if (kind === SWAMP) {
      reeds.plant(center, map.cell * 0.5 * size, turn);
    }
  };
  const refresh = () => {
    trees.restart();
    reeds.restart();
    let wall = 0;
    for (const [index, own] of base.entries()) {
      const kind = map.kind[index] ?? PLAIN;
      cellCenter(map, index, center);
      own
        .set(TERRAIN[kind]?.color ?? WALL_COLOR)
        .multiplyScalar(0.94 + hash2(index, 3) * 0.12);
      if (kind === WALL) {
        matrix.makeTranslation(center.x, wallHeight / 2, center.z);
        walls.setMatrixAt(wall++, matrix);
        matrix.makeScale(0, 0, 0);
      } else {
        matrix.makeTranslation(center.x, -0.03, center.z);
        placePlant(index, kind);
      }
      tiles.setMatrixAt(index, matrix);
      tint(index, null);
    }
    walls.count = wall;
    walls.instanceMatrix.needsUpdate = true;
    tiles.instanceMatrix.needsUpdate = true;
    trees.commit();
    reeds.commit();
    commit();
  };
  refresh();
  const dispose = () => {
    for (const mesh of [tiles, walls, trees, reeds]) {
      mesh.dispose();
    }
  };
  return Object.assign(group, { tint, refresh, commit, dispose });
}

/** つかみやすいように重ねる、見えない球。 */
const grip = (radius: number, height: number) => {
  const mesh = new Mesh(
    new SphereGeometry(radius, 12, 8),
    new MeshBasicMaterial({ visible: false })
  );
  mesh.position.y = height;
  return mesh;
};

/** 行き先に立てる旗。 */
export function goalFlag(color: ColorRepresentation = palette.coral) {
  const pole = new Mesh(
    new CylinderGeometry(0.02, 0.02, 0.85, 8),
    standard(palette.base, { roughness: 0.5 })
  );
  pole.position.y = 0.425;
  pole.castShadow = true;
  const cloth = new BufferGeometry().setFromPoints([
    new Vector3(0, 0.85, 0),
    new Vector3(0, 0.51, 0),
    new Vector3(0.4, 0.68, 0),
  ]);
  cloth.computeVertexNormals();
  const material = standard(color, { emissive: 0.45 });
  material.side = DoubleSide;
  const pennant = new Mesh(cloth, material);
  pennant.castShadow = true;
  return new Group().add(pole, pennant, grip(0.5, 0.45));
}

/** 床に置く輪。出発点や、つかんで動かせる人物の足元に置く。 */
export function floorRing(
  color: ColorRepresentation = palette.lime,
  radius = 0.2
) {
  const ring = new Mesh(
    new RingGeometry(radius * 0.78, radius, 40).rotateX(-Math.PI / 2),
    new MeshBasicMaterial({ color, toneMapped: false })
  );
  ring.position.y = 0.012;
  return new Group().add(ring, grip(radius * 2, 0.1));
}

/**
 * マネキンを折れ線に沿って歩かせる。setPath で道を差し替え、update で進める。
 * 返り値の done は終点に着いたかどうか。
 */
export function walker(
  man: Mannequin,
  options: { speed?: number; scale?: number } = {}
) {
  let points: Vector3[] = [];
  let segment = 0;
  let heading = 0;
  let animate = locomotion(man);
  const direction = new Vector3();
  /** 体の大きさを変える。 */
  const resize = (scale: number) => {
    man.root.scale.setScalar(scale);
    animate = locomotion(man, scale);
  };
  resize(options.scale ?? 0.55);
  const setPath = (next: readonly Vector3[]) => {
    points = next.map((point) => point.clone());
    segment = 0;
    const [first] = points;
    if (first) {
      man.root.position.copy(first);
    }
  };
  /** 今の区間を最大 remaining だけ進み、進んだ距離を返す。 */
  const advance = (target: Vector3, remaining: number, dt: number) => {
    direction.subVectors(target, man.root.position).setY(0);
    const distance = direction.length();
    if (distance > 1e-4) {
      const delta = Math.atan2(direction.x, direction.z) - heading;
      heading +=
        Math.atan2(Math.sin(delta), Math.cos(delta)) * (1 - Math.exp(-dt * 12));
    }
    if (distance <= remaining) {
      man.root.position.copy(target);
      segment++;
      return distance;
    }
    man.root.position.addScaledVector(direction, remaining / distance);
    return remaining;
  };
  const update = (dt: number, speed = options.speed ?? 1.2) => {
    let moved = 0;
    while (moved < speed * dt - 1e-9) {
      const target = points[segment + 1];
      if (!target) {
        break;
      }
      moved += advance(target, speed * dt - moved, dt);
    }
    man.root.rotation.y = heading;
    animate(moved, dt > 0 ? moved / dt : 0, dt);
    return { done: segment >= points.length - 1 };
  };
  const face = (target: Vector3) => {
    heading = Math.atan2(
      target.x - man.root.position.x,
      target.z - man.root.position.z
    );
    man.root.rotation.y = heading;
  };
  return {
    setPath,
    update,
    face,
    resize,
    get position() {
      return man.root.position;
    },
  };
}
