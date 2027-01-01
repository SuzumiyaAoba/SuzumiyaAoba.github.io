import { clamp, rng } from "./kit";

/** マス目の上の長方形。左上のマスと、縦横のマスの数で表す。 */
export type Rect = { x: number; y: number; w: number; h: number };

/** 分割の木の節。 */
export type Area = {
  rect: Rect;
  depth: number;
  /** 分けた 2 つの区画の番号。分けていなければ null。 */
  children: readonly [number, number] | null;
  /** 縦の線で左右に分けたか。 */
  vertical: boolean;
  /** 葉の区画に置いた部屋。 */
  room: Rect | null;
};

/** 部屋どうしをつなぐ通路。cells は通るマスの番号。 */
export type Corridor = {
  /** この通路でつないだ、分割の木の節。追加の通路は -1。 */
  area: number;
  rooms: readonly [number, number];
  cells: readonly number[];
};

export type Dungeon = {
  areas: Area[];
  /** 分けた順の、節の番号。 */
  splits: number[];
  corridors: Corridor[];
  extras: Corridor[];
};

export type DungeonOptions = {
  columns: number;
  rows: number;
  /** 区画の一辺の最小のマスの数。 */
  minSize: number;
  maxDepth: number;
  /** 分ける位置を、真ん中からずらす割合の上限。 */
  spread: number;
  /** 区画に対する部屋の大きさの目安（0〜1）。 */
  fill: number;
  /** 木とは別に追加する通路の数。 */
  extra: number;
  seed: number;
};

const area = (rect: Rect, depth: number): Area => ({
  rect,
  depth,
  children: null,
  vertical: false,
  room: null,
});

/** 長い方の辺を分ける。同じ長さなら、どちらかを選ぶ。 */
function splitsVertically({ w, h }: Rect, random: () => number) {
  return w === h ? random() < 0.5 : w > h;
}

function cutRect(
  { x, y, w, h }: Rect,
  vertical: boolean,
  at: number
): [Rect, Rect] {
  return vertical
    ? [
        { x, y, w: at, h },
        { x: x + at, y, w: w - at, h },
      ]
    : [
        { x, y, w, h: at },
        { x, y: y + at, w, h: h - at },
      ];
}

/** 全体を、浅い段から順に 2 つずつに分けていく。 */
function partition(options: DungeonOptions, random: () => number) {
  const { columns, rows, minSize, maxDepth, spread } = options;
  const areas = [area({ x: 0, y: 0, w: columns, h: rows }, 0)];
  const splits: number[] = [];
  // areas は後ろに伸びていくので、先頭から見れば浅い段の順になる
  for (let index = 0; index < areas.length; index++) {
    const node = areas[index];
    if (!node || node.depth >= maxDepth) {
      continue;
    }
    const vertical = splitsVertically(node.rect, random);
    const length = vertical ? node.rect.w : node.rect.h;
    if (length < minSize * 2) {
      continue;
    }
    const middle = length * (0.5 + (random() * 2 - 1) * spread);
    const at = clamp(Math.round(middle), minSize, length - minSize);
    const [first, second] = cutRect(node.rect, vertical, at);
    node.vertical = vertical;
    node.children = [areas.length, areas.length + 1];
    areas.push(area(first, node.depth + 1), area(second, node.depth + 1));
    splits.push(index);
  }
  return { areas, splits };
}

/** 区画の中に、まわりを 1 マス以上あけて部屋を置く。 */
function placeRoom({ x, y, w, h }: Rect, fill: number, random: () => number) {
  const side = (length: number) => {
    const share = clamp(fill + (random() - 0.5) * 0.24, 0.2, 1);
    return clamp(Math.round((length - 2) * share), 2, length - 2);
  };
  const width = side(w);
  const height = side(h);
  return {
    x: x + 1 + Math.floor(random() * (w - 1 - width)),
    y: y + 1 + Math.floor(random() * (h - 1 - height)),
    w: width,
    h: height,
  };
}

const centerOf = ({ x, y, w, h }: Rect) =>
  [Math.floor(x + w / 2), Math.floor(y + h / 2)] as const;

const contains = ({ x, y, w, h }: Rect, column: number, row: number) =>
  column >= x && column < x + w && row >= y && row < y + h;

/** ある節の下にある、部屋を持つ区画の番号。 */
export function roomsUnder(areas: readonly Area[], index: number): number[] {
  const node = areas[index];
  if (!node?.children) {
    return node ? [index] : [];
  }
  return node.children.flatMap((child) => roomsUnder(areas, child));
}

/** 部屋の中心から中心へ、角を 1 つ曲がって進む道。 */
function bentPath(
  from: readonly [number, number],
  to: readonly [number, number],
  columnFirst: boolean,
  columns: number
) {
  const cells: number[] = [];
  let [column, row] = from;
  const push = () => cells.push(row * columns + column);
  const slide = (alongColumns: boolean) => {
    while (alongColumns ? column !== to[0] : row !== to[1]) {
      if (alongColumns) {
        column += Math.sign(to[0] - column);
      } else {
        row += Math.sign(to[1] - row);
      }
      push();
    }
  };
  push();
  slide(columnFirst);
  slide(!columnFirst);
  return cells;
}

/** 2 つの部屋をつなぐ道。2 通りの曲がり方のうち、ほかの部屋を横切るマスが少ないほうを選ぶ。 */
export function connectRooms(
  rooms: readonly (Rect | null)[],
  pair: readonly [number, number],
  columns: number
) {
  const [from, to] = pair.map((index) => rooms[index]);
  if (!from || !to) {
    return [];
  }
  const others = rooms.filter(
    (room, index): room is Rect => room !== null && !pair.includes(index)
  );
  const crossing = (cells: readonly number[]) =>
    cells.filter((cell) =>
      others.some((room) =>
        contains(room, cell % columns, Math.floor(cell / columns))
      )
    ).length;
  const first = bentPath(centerOf(from), centerOf(to), true, columns);
  const second = bentPath(centerOf(from), centerOf(to), false, columns);
  return crossing(second) < crossing(first) ? second : first;
}

const gapBetween = (a: Rect, b: Rect) => {
  const [ax, ay] = centerOf(a);
  const [bx, by] = centerOf(b);
  return Math.abs(ax - bx) + Math.abs(ay - by);
};

/** 分けた 2 つの区画から、いちばん近い部屋の組を選ぶ。 */
function nearestRooms(
  areas: readonly Area[],
  [a, b]: readonly [number, number]
) {
  let best: readonly [number, number] = [a, b];
  let bestGap = Number.POSITIVE_INFINITY;
  for (const from of roomsUnder(areas, a)) {
    for (const to of roomsUnder(areas, b)) {
      const roomA = areas[from]?.room;
      const roomB = areas[to]?.room;
      const gap = roomA && roomB ? gapBetween(roomA, roomB) : bestGap;
      if (gap < bestGap) {
        bestGap = gap;
        best = [from, to];
      }
    }
  }
  return best;
}

/** 部屋と通路のマスに印を付ける（0：岩、1：部屋、2：通路）。 */
export function carve(
  dungeon: Dungeon,
  columns: number,
  rows: number,
  shown: { rooms: boolean; corridors: number; extras: number }
) {
  const kinds = new Uint8Array(columns * rows);
  if (shown.rooms) {
    for (const { room } of dungeon.areas) {
      if (!room) {
        continue;
      }
      for (let row = room.y; row < room.y + room.h; row++) {
        const start = row * columns + room.x;
        kinds.fill(1, start, start + room.w);
      }
    }
  }
  const dug = [
    ...dungeon.corridors.slice(0, shown.corridors),
    ...dungeon.extras.slice(0, shown.extras),
  ];
  for (const { cells } of dug) {
    for (const cell of cells) {
      if (kinds[cell] === 0) {
        kinds[cell] = 2;
      }
    }
  }
  return kinds;
}

/** start のマスから、通れるマスをたどった歩数。行けないマスは -1。 */
export function walkDistances(
  kinds: Uint8Array,
  columns: number,
  start: number
) {
  const distances = new Int32Array(kinds.length).fill(-1);
  const queue = [start];
  distances[start] = 0;
  for (const cell of queue) {
    const column = cell % columns;
    const next = [
      column > 0 ? cell - 1 : -1,
      column < columns - 1 ? cell + 1 : -1,
      cell - columns,
      cell + columns,
    ];
    for (const to of next) {
      if ((kinds[to] ?? 0) > 0 && distances[to] === -1) {
        distances[to] = (distances[cell] ?? 0) + 1;
        queue.push(to);
      }
    }
  }
  return distances;
}

export const roomCell = (room: Rect, columns: number) => {
  const [column, row] = centerOf(room);
  return row * columns + column;
};

/**
 * 近くにあるのに、いちばん遠回りになっている部屋の組。歩く距離とまっすぐの距離の比で選び、
 * どの組もあまり遠回りでなければ null を返す。
 */
function longestDetour(
  rooms: readonly { index: number; room: Rect }[],
  kinds: Uint8Array,
  columns: number
) {
  let best: readonly [number, number] | null = null;
  let bestDetour = 1.6;
  for (const from of rooms) {
    const distances = walkDistances(
      kinds,
      columns,
      roomCell(from.room, columns)
    );
    for (const to of rooms) {
      const gap = gapBetween(from.room, to.room);
      const walk = distances[roomCell(to.room, columns)] ?? 0;
      const detour = gap > 0 && gap < columns * 0.4 ? walk / gap : 0;
      if (detour > bestDetour) {
        bestDetour = detour;
        best = [from.index, to.index];
      }
    }
  }
  return best;
}

/** 遠回りになっている部屋の組へ、通路を足す。1 本足すたびに、歩く距離を測り直す。 */
function addLoops(dungeon: Dungeon, { columns, rows, extra }: DungeonOptions) {
  const placed = dungeon.areas.map(({ room }) => room);
  const rooms = dungeon.areas.flatMap(({ room }, index) =>
    room ? [{ index, room }] : []
  );
  for (let count = 0; count < extra; count++) {
    const kinds = carve(dungeon, columns, rows, {
      rooms: true,
      corridors: dungeon.corridors.length,
      extras: count,
    });
    const best = longestDetour(rooms, kinds, columns);
    if (!best) {
      return;
    }
    dungeon.extras.push({
      area: -1,
      rooms: best,
      cells: connectRooms(placed, best, columns),
    });
  }
}

/** 二分空間分割で、部屋と通路を作る。 */
export function buildDungeon(options: DungeonOptions): Dungeon {
  const random = rng(options.seed);
  const { areas, splits } = partition(options, random);
  for (const node of areas) {
    if (!node.children) {
      node.room = placeRoom(node.rect, options.fill, random);
    }
  }
  const placed = areas.map(({ room }) => room);
  // 木の深い所から順に、分けた 2 つの区画をつなぐ
  const corridors = splits.toReversed().map((index): Corridor => {
    const rooms = nearestRooms(areas, areas[index]?.children ?? [0, 0]);
    return {
      area: index,
      rooms,
      cells: connectRooms(placed, rooms, options.columns),
    };
  });
  const dungeon: Dungeon = { areas, splits, corridors, extras: [] };
  addLoops(dungeon, options);
  return dungeon;
}

/** 部屋のまわりで、通路とつながっている場所の数（隣り合うマスは 1 か所と数える）。 */
export function countExits(
  { x, y, w, h }: Rect,
  kinds: Uint8Array,
  columns: number
) {
  const ring: boolean[] = [];
  const look = (column: number, row: number) =>
    ring.push((kinds[row * columns + column] ?? 0) > 0);
  for (let column = x; column < x + w; column++) {
    look(column, y - 1);
  }
  for (let row = y; row < y + h; row++) {
    look(x + w, row);
  }
  for (let column = x + w - 1; column >= x; column--) {
    look(column, y + h);
  }
  for (let row = y + h - 1; row >= y; row--) {
    look(x - 1, row);
  }
  return ring.filter((open, at) => open && !ring.at(at - 1)).length;
}
