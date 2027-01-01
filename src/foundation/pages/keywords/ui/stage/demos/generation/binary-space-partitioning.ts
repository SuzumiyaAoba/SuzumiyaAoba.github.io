import {
  BoxGeometry,
  Color,
  InstancedMesh,
  Matrix4,
  MeshStandardMaterial,
  Vector3,
} from "three";
import {
  buildDungeon,
  carve,
  countExits,
  roomCell,
  roomsUnder,
  walkDistances,
} from "../../dungeon";
import type { Dungeon, Rect } from "../../dungeon";
import { clamp, hash2, palette, segments, TAU } from "../../kit";
import type { DemoModule, DemoParams } from "../../types";
import { hudCanvas } from "../../widgets";

const COLUMNS = 44;
const ROWS = 24;
const CELLS = COLUMNS * ROWS;
const CELL = 0.28;
/** 岩の高さ。高くすると、横向きの通路が手前の岩に隠れる。 */
const ROCK_HEIGHT = 0.24;
const FLOOR_HEIGHT = 0.05;
/** 部屋を置く段階の長さ（手順の数）。 */
const ROOM_STEPS = 3;
/** 開いた直後に、済ませておく分割の数。 */
const HEAD_START = 4;
/** 部屋から歩いて広がる速さ（マス／秒）と、行き渡ってから次の部屋へ移るまでの秒数。 */
const WALK = { speed: 15, rest: 2.4 };

const colors = {
  rock: new Color("#3b4252"),
  room: new Color("#d9c7a4"),
  corridor: new Color("#a58d66"),
  now: new Color(palette.coral),
  walked: new Color(palette.amber),
};
const ROOM_COLOR = `#${colors.room.getHexString()}`;

const place = (column: number, row: number, y: number) =>
  new Vector3((column - COLUMNS / 2) * CELL, y, (row - ROWS / 2) * CELL);

const outline = ({ x, y, w, h }: Rect, height: number) => {
  const a = place(x, y, height);
  const b = place(x + w, y, height);
  const c = place(x + w, y + h, height);
  const d = place(x, y + h, height);
  return [a, b, b, c, c, d, d, a];
};

/** 分けた位置の線。 */
function cutLine(dungeon: Dungeon, index: number, height: number) {
  const node = dungeon.areas[index];
  const first = dungeon.areas[node?.children?.[0] ?? -1];
  if (!node || !first) {
    return [];
  }
  const { x, y, w, h } = node.rect;
  const column = first.rect.x + first.rect.w;
  const row = first.rect.y + first.rect.h;
  return node.vertical
    ? [place(column, y, height), place(column, y + h, height)]
    : [place(x, row, height), place(x + w, row, height)];
}

/** 進み具合を、1 から始まる個数に直す。 */
const upTo = (value: number, most: number) =>
  clamp(Math.floor(value) + 1, 0, most);

/** progress から、分割・部屋・通路・追加の通路をどこまで見せるかを決める。 */
function stageOf(dungeon: Dungeon, progress: number) {
  const { splits, corridors, extras } = dungeon;
  const rooms = progress - splits.length;
  const links = rooms - ROOM_STEPS;
  const loops = links - corridors.length;
  return {
    splits: upTo(progress, splits.length),
    rooms: clamp(rooms / (ROOM_STEPS - 1)),
    corridors: upTo(links, corridors.length),
    extras: upTo(loops, extras.length),
    splitting: progress < splits.length,
    linking: links >= 0 && links < corridors.length,
    looping: loops >= 0 && loops < extras.length,
    done: loops >= extras.length,
    /** 完成してからの手順の数。 */
    after: loops - extras.length,
  };
}
type Stage = ReturnType<typeof stageOf>;

const lastStep = (dungeon: Dungeon) =>
  dungeon.splits.length +
  ROOM_STEPS +
  dungeon.corridors.length +
  dungeon.extras.length;

/** いま調べている節（分けた区画か、つないだ区画）。なければ -1。 */
function currentArea(dungeon: Dungeon, stage: Stage) {
  if (stage.splitting) {
    return dungeon.splits[stage.splits - 1] ?? -1;
  }
  if (stage.linking) {
    return dungeon.corridors[stage.corridors - 1]?.area ?? -1;
  }
  return -1;
}

function currentCorridor(dungeon: Dungeon, stage: Stage) {
  if (stage.linking) {
    return dungeon.corridors[stage.corridors - 1]?.cells ?? [];
  }
  if (stage.looping) {
    return dungeon.extras[stage.extras - 1]?.cells ?? [];
  }
  return [];
}

/** 図の枝 1 本と、その先の点。部屋を置いた区画の点は大きくする。 */
function drawBranch(
  paint: CanvasRenderingContext2D,
  from: readonly [number, number],
  to: readonly [number, number],
  style: { color: string; width: number; isRoom: boolean }
) {
  paint.strokeStyle = style.color;
  paint.lineWidth = style.width;
  paint.beginPath();
  paint.moveTo(...from);
  paint.lineTo(...to);
  paint.stroke();
  paint.fillStyle = style.isRoom ? ROOM_COLOR : palette.muted;
  paint.beginPath();
  paint.arc(...to, style.isRoom ? 6 : 4, 0, TAU);
  paint.fill();
}

/** 分割の木の図。見えている節だけを並べ、つないだ枝を部屋の色で描く。 */
function treeFigure(paint: CanvasRenderingContext2D | null, height: number) {
  const width = 432;
  return (dungeon: Dungeon, stage: Stage) => {
    if (!paint) {
      return;
    }
    const { areas, splits, corridors } = dungeon;
    const split = new Set(splits.slice(0, stage.splits));
    const linked = new Set(
      corridors.slice(0, stage.corridors).map(({ area }) => area)
    );
    const now = currentArea(dungeon, stage);
    const depth = Math.max(1, ...areas.map((node) => node.depth));
    const total = roomsUnder(areas, 0).length;
    const at = new Map<number, number>();
    let leaves = 0;
    // 葉の並びの中での位置。節は、下にある葉の真ん中に置く
    const settle = (index: number): number => {
      const children = areas[index]?.children;
      const span = children
        ? (settle(children[0]) + settle(children[1])) / 2
        : leaves++;
      at.set(index, span);
      return span;
    };
    settle(0);
    const pointOf = (index: number) =>
      [
        16 + (((at.get(index) ?? 0) + 0.5) / total) * (width - 32),
        14 + ((areas[index]?.depth ?? 0) / depth) * (height - 28),
      ] as const;
    /** 節から下へ伸びる枝の色と太さ。 */
    const lineOf = (index: number) => {
      if (index === now) {
        return { color: palette.coral, width: 5 };
      }
      return linked.has(index)
        ? { color: ROOM_COLOR, width: 4 }
        : { color: palette.muted, width: 2 };
    };
    paint.clearRect(0, 0, width, height);
    for (const index of split) {
      for (const child of areas[index]?.children ?? []) {
        drawBranch(paint, pointOf(index), pointOf(child), {
          ...lineOf(index),
          isRoom: stage.rooms > 0 && !areas[child]?.children,
        });
      }
    }
    paint.fillStyle = now === 0 ? palette.coral : palette.muted;
    paint.beginPath();
    paint.arc(...pointOf(0), 6, 0, TAU);
    paint.fill();
  };
}

function describe(stage: Stage) {
  if (stage.splitting) {
    return "範囲の長い方の辺を、真ん中あたりで 2 つに分ける。分けた区画も同じように分け、小さくなったら止める。";
  }
  if (stage.linking) {
    return "木の深い所から順に、分けた 2 つの区画を通路でつなぐ。根までつなぎ終えると、全部の部屋が 1 つにつながる。";
  }
  if (stage.looping) {
    return "近いのに遠回りになっている部屋どうしを、追加の通路でつなぐ。回り道ができ、行き止まりが減る。";
  }
  if (stage.done) {
    return "1 つの部屋から歩いて行ける所を塗っている。木の順につないだので、どの部屋から始めても、全部の部屋に届く。";
  }
  return "それ以上分けない区画（木の葉）に、部屋を 1 つずつ置く。区画どうしが重ならないので、部屋も重ならない。";
}

const optionsFrom = (params: DemoParams, seed: number) => ({
  columns: COLUMNS,
  rows: ROWS,
  minSize: Number(params["minSize"]),
  maxDepth: Number(params["depth"]),
  spread: Number(params["spread"]),
  fill: Number(params["fill"]),
  extra: Number(params["extra"]),
  seed,
});

export const demo: DemoModule = {
  alt: "四角い範囲を縦か横に 2 つに分けることをくり返し（二分空間分割）、ダンジョンを組み立てるデモ。分け終えた区画に部屋を 1 つずつ置き、分けた相手の区画と通路でつないでいく。分け方は木として覚えておき、図に示す。完成すると、1 つの部屋から歩いて行ける所が塗り広がり、全部の部屋がつながっていることがわかる。",
  camera: { position: [0, 14.6, 8.8], target: [0, 0, 1.15], fov: 32 },
  studio: { floor: false },
  controls: [
    {
      type: "range",
      key: "minSize",
      label: "区画の一辺の最小（マス）",
      min: 4,
      max: 12,
      step: 1,
      value: 6,
    },
    {
      type: "range",
      key: "depth",
      label: "分ける深さの上限",
      min: 1,
      max: 7,
      step: 1,
      value: 5,
      format: (value) => `${value} 段`,
    },
    {
      type: "range",
      key: "spread",
      label: "分ける位置のばらつき",
      min: 0,
      max: 0.4,
      step: 0.05,
      value: 0.2,
      format: (value) => `±${Math.round(value * 100)}%`,
    },
    {
      type: "range",
      key: "fill",
      label: "区画に対する部屋の大きさ",
      min: 0.4,
      max: 1,
      step: 0.05,
      value: 0.75,
      format: (value) => `約 ${Math.round(value * 100)}%`,
    },
    {
      type: "range",
      key: "extra",
      label: "追加の通路",
      min: 0,
      max: 6,
      step: 1,
      value: 2,
      format: (value) => `${value} 本`,
    },
    {
      type: "range",
      key: "speed",
      label: "組み立ての速さ",
      min: 1,
      max: 12,
      step: 1,
      value: 4,
      format: (value) => `${value} 手順/秒`,
    },
    { type: "button", key: "replay", label: "組み立てをもう一度見る" },
    { type: "button", key: "reseed", label: "別のダンジョンを作る" },
  ],
  legend: [
    { color: palette.coral, label: "いま分けた線、いまつないだ通路" },
    { color: "#d9c7a4", label: "部屋" },
    { color: "#a58d66", label: "通路" },
    { color: palette.amber, label: "歩いて行ける所" },
  ],
  setup(context) {
    const { scene, params } = context;
    const tiles = new InstancedMesh(
      new BoxGeometry(CELL, 1, CELL).translate(0, 0.5, 0),
      new MeshStandardMaterial({ roughness: 0.85 }),
      CELLS
    );
    tiles.frustumCulled = false;
    tiles.castShadow = true;
    tiles.receiveShadow = true;
    const cuts = segments([], palette.ink, { width: 2, opacity: 0.6 });
    const nowCut = segments([], palette.coral, { width: 4 });
    scene.add(tiles, cuts, nowCut);
    const { paint } = hudCanvas(context, {
      title: "分割の木（葉が部屋になる）",
      height: 190,
    });
    const drawTree = treeFigure(paint, 190);

    let seed = 6;
    let dungeon = buildDungeon(optionsFrom(params, seed));
    let progress = HEAD_START;
    /** 岩（0）から床（1）まで、どれだけ掘れたか。 */
    const dug = new Float32Array(CELLS);
    /** 区画ごとの明るさの違い。 */
    const shade = new Float32Array(CELLS);
    let walk = { from: 0, time: 0, distances: new Int32Array(0), farthest: 0 };

    const rooms = () =>
      dungeon.areas.flatMap(({ room }) => (room ? [room] : []));
    const startWalk = (kinds: Uint8Array, from: number) => {
      const list = rooms();
      const room = list[from % list.length];
      const distances = room
        ? walkDistances(kinds, COLUMNS, roomCell(room, COLUMNS))
        : new Int32Array(CELLS).fill(-1);
      walk = { from, time: 0, distances, farthest: Math.max(...distances) };
    };
    const finish = () => {
      progress = lastStep(dungeon);
      const kinds = carve(dungeon, COLUMNS, ROWS, {
        rooms: true,
        corridors: dungeon.corridors.length,
        extras: dungeon.extras.length,
      });
      dug.set(kinds.map((kind) => Math.min(1, kind)));
      startWalk(kinds, 0);
    };
    const replay = () => {
      progress = 0;
      dug.fill(0);
      walk = { ...walk, time: 0, farthest: 0 };
    };

    /** いま分かれている区画ごとに、岩の明るさを少し変える。 */
    const paintAreas = (shown: number) => {
      const { areas, splits } = dungeon;
      const split = new Set(splits.slice(0, shown));
      for (const [index, { rect }] of areas.entries()) {
        const parent = splits.find((candidate) =>
          areas[candidate]?.children?.includes(index)
        );
        const visible = parent === undefined || split.has(parent);
        if (!visible || split.has(index)) {
          continue;
        }
        const tone = 0.8 + 0.5 * hash2(index, 7);
        for (let row = rect.y; row < rect.y + rect.h; row++) {
          const start = row * COLUMNS + rect.x;
          shade.fill(tone, start, start + rect.w);
        }
      }
    };

    /** 歩いて広がる波の、このマスでの強さ。 */
    const waveAt = (index: number) => {
      const distance = walk.distances[index] ?? -1;
      const passed = walk.time * WALK.speed - distance;
      if (walk.farthest === 0 || distance < 0 || passed < 0) {
        return 0;
      }
      const ending = walk.farthest / WALK.speed + WALK.rest - walk.time;
      return (0.5 + 0.4 * Math.exp(-passed / 5)) * clamp(ending / 0.6);
    };

    const matrix = new Matrix4();
    const color = new Color();
    const paintTiles = (kinds: Uint8Array, stage: Stage) => {
      const marked = new Set(currentCorridor(dungeon, stage));
      for (let index = 0; index < CELLS; index++) {
        const depth = dug[index] ?? 0;
        const kind = kinds[index] ?? 0;
        color.copy(colors.rock).multiplyScalar(shade[index] ?? 1);
        if (kind > 0) {
          color.lerp(kind === 1 ? colors.room : colors.corridor, depth);
        }
        if (stage.done) {
          color.lerp(colors.walked, waveAt(index));
        } else if (marked.has(index)) {
          color.lerp(colors.now, 0.8);
        }
        const height = ROCK_HEIGHT + (FLOOR_HEIGHT - ROCK_HEIGHT) * depth;
        const at = place(
          (index % COLUMNS) + 0.5,
          Math.floor(index / COLUMNS) + 0.5,
          0
        );
        matrix.makeScale(1, height, 1).setPosition(at);
        tiles.setMatrixAt(index, matrix);
        tiles.setColorAt(index, color);
      }
      tiles.instanceMatrix.needsUpdate = true;
      if (tiles.instanceColor) {
        tiles.instanceColor.needsUpdate = true;
      }
    };

    const paintLines = (stage: Stage) => {
      const top = ROCK_HEIGHT + 0.02;
      const now = currentArea(dungeon, stage);
      const past = dungeon.splits
        .slice(0, stage.splits)
        .filter((index) => index !== now || !stage.splitting);
      cuts.setPoints(past.flatMap((index) => cutLine(dungeon, index, top)));
      // 部屋ができたら、分けた線は目立たないようにする
      cuts.material.opacity = 0.6 - 0.42 * stage.rooms;
      const area = dungeon.areas[now];
      const marked =
        area && stage.linking
          ? outline(area.rect, top + 0.01)
          : cutLine(dungeon, now, top + 0.01);
      nowCut.setPoints(marked);
      nowCut.visible = marked.length > 0;
    };

    const report = (kinds: Uint8Array, stage: Stage) => {
      const list = rooms();
      const links = dungeon.corridors.length + dungeon.extras.length;
      const shown = stage.corridors + stage.extras;
      context.readout(
        "部屋（木の葉）",
        stage.rooms > 0 ? `${list.length}` : "まだ置いていない"
      );
      context.readout("通路", `${shown} / ${links} 本`);
      const deadEnds = list.filter(
        (room) => countExits(room, kinds, COLUMNS) === 1
      ).length;
      context.readout(
        "出入口が 1 つだけの部屋",
        stage.done ? `${deadEnds}` : "—"
      );
      const reached = list.filter((room) => {
        const distance = walk.distances[roomCell(room, COLUMNS)] ?? -1;
        return distance >= 0 && distance <= walk.time * WALK.speed;
      }).length;
      context.readout(
        "歩いて行けた部屋",
        stage.done ? `${reached} / ${list.length}` : "—"
      );
    };

    return {
      action(key) {
        if (key === "reseed") {
          seed++;
          dungeon = buildDungeon(optionsFrom(params, seed));
        }
        replay();
      },
      change(key) {
        if (key !== "speed") {
          dungeon = buildDungeon(optionsFrom(params, seed));
          finish();
        }
      },
      update({ dt }) {
        const before = stageOf(dungeon, progress);
        progress += before.done ? 0 : dt * Number(params["speed"]);
        const stage = stageOf(dungeon, progress);
        const kinds = carve(dungeon, COLUMNS, ROWS, {
          rooms: stage.rooms > 0,
          corridors: stage.corridors,
          extras: stage.extras,
        });
        if (stage.done) {
          walk.time += dt;
          const isOver =
            walk.time > walk.farthest / WALK.speed + WALK.rest ||
            walk.farthest === 0;
          if (isOver) {
            startWalk(kinds, walk.from + 1);
          }
        }
        const ease = 1 - Math.exp(-9 * dt);
        for (const [index, kind] of kinds.entries()) {
          const now = dug[index] ?? 0;
          dug[index] = now + (Math.min(1, kind) - now) * ease;
        }
        paintAreas(stage.splits);
        paintTiles(kinds, stage);
        paintLines(stage);
        drawTree(dungeon, stage);
        report(kinds, stage);
        context.caption(describe(stage));
      },
    };
  },
};
