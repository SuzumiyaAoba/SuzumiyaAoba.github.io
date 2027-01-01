import { BoxGeometry, Mesh, MeshBasicMaterial, Vector3 } from "three";
import { clamp, palette, polyline, ramp } from "../../kit";
import { mannequin } from "../../mannequin";
import {
  cellAt,
  cellCenter,
  estimate,
  floorRing,
  goalFlag,
  gridSearch,
  gridView,
  parseMap,
  PLAIN,
  setKind,
  SWAMP,
  TERRAIN,
  walkable,
  walker,
  WALL,
  WOODS,
} from "../../navgrid";
import type { SearchMode } from "../../navgrid";
import type { DemoContext, DemoModule } from "../../types";
import { HUD_FONT, hudCanvas, reserveRight } from "../../widgets";

const FOV = 38.5;
const PANEL_WIDTH = 262;

/** 真ん中に、西へ口を開いた「コの字」の壁を置いた地図。 */
const LEVEL = [
  "..........................",
  "...,,,..............,,,,..",
  "...,,,,....######...,,,,..",
  "....,,,.........#....,,,..",
  "................#.........",
  "....#...........#.........",
  "....#....~~~....#....#....",
  "....#...~~~~~...#....#....",
  "....#...~~~~~...#....#....",
  "....#....~~~....#....#....",
  "................#.........",
  "................#...,,....",
  "...........######...,,,...",
  "......,,,............,,...",
  ".....,,,,,................",
  "..........................",
];

/** スタートと、着くたびに選ぶゴール（列, 行）。探し方の差が出る並びにしてある。 */
const START = [2, 13] as const;
const TOUR = [
  [23, 13],
  [13, 5],
  [14, 1],
  [1, 2],
  [18, 7],
  [2, 13],
] as const;
/** 着いてから次のゴールを選ぶまでの時間（秒）。 */
const REST = 1.6;

const MODES: readonly { mode: SearchMode; name: string }[] = [
  { mode: "dijkstra", name: "ダイクストラ法" },
  { mode: "astar", name: "A*" },
  { mode: "greedy", name: "最良優先" },
];

/** 塗る地形。none は塗らない。 */
const BRUSHES: Record<string, string> = {
  wall: WALL,
  swamp: SWAMP,
  plain: PLAIN,
};

const modeOf = (value: unknown): SearchMode =>
  value === "dijkstra" || value === "greedy" ? value : "astar";

const SEARCHING: Record<SearchMode, string> = {
  dijkstra:
    "スタートからのコスト g が小さい順に調べる。ゴールの方向を使わないので、どの向きへも同じように広がる。",
  astar:
    "g に、ゴールまでの見積もり h を足した f が小さい順に調べる。ゴールから遠ざかるセルは後回しになる。",
  greedy:
    "h だけを見て、ゴールに近そうなセルから調べる。そこまでにかかったコストは考えない。",
};

/** 同じスタートとゴールで、3 つの探し方が調べたセルの数と、経路のコストの比。 */
type Tally = Record<SearchMode, { cells: number; percent: number }>;

/** 見つかったあとの説明。 */
function foundCaption(mode: SearchMode, weight: number, tally: Tally) {
  const { cells, percent } = tally[mode];
  if (mode === "dijkstra") {
    return `${cells} セルを調べて、最短の経路を見つけた。同じコストの経路を、A* は ${tally.astar.cells} セルで見つける。`;
  }
  if (mode === "greedy") {
    return percent > 100
      ? `${cells} セルで見つけたが、コストは最短の ${percent}%。早く見つけた経路が、最短とは限らない。`
      : `${cells} セルで見つけ、今回は最短と同じコストになった。いつも最短になるわけではない。`;
  }
  return weight > 1
    ? `h を ${weight} 倍したので、${cells} セルで見つかった。コストは最短の ${percent}% で、${weight} 倍までに収まる。`
    : `${cells} セルを調べて、最短の経路を見つけた。ダイクストラ法が同じ答えを出すには、${tally.dijkstra.cells} セルかかる。`;
}

/** 3 つの探し方を並べて比べる図。 */
function tallyBoard(context: DemoContext) {
  const { canvas, paint } = hudCanvas(context, {
    title: "同じスタートとゴールで比べる",
    height: 214,
  });
  const text = (
    content: string,
    x: number,
    y: number,
    color: string,
    align: CanvasTextAlign = "left"
  ) => {
    if (paint) {
      paint.fillStyle = color;
      paint.textAlign = align;
      paint.fillText(content, x, y);
    }
  };
  const draw = (tally: Tally, current: SearchMode) => {
    if (!paint) {
      return;
    }
    paint.clearRect(0, 0, canvas.width, canvas.height);
    paint.font = `18px ${HUD_FONT}`;
    text("調べたセル", 318, 20, palette.muted, "right");
    text("コスト", canvas.width, 20, palette.muted, "right");
    paint.font = `21px ${HUD_FONT}`;
    const most = Math.max(...MODES.map(({ mode }) => tally[mode].cells), 1);
    for (const [row, { mode, name }] of MODES.entries()) {
      const { cells, percent } = tally[mode];
      const y = 54 + row * 60;
      const active = mode === current;
      const color = active ? palette.ink : palette.muted;
      text(name, 0, y, color);
      text(String(cells), 318, y, color, "right");
      text(percent > 0 ? `${percent}%` : "—", canvas.width, y, color, "right");
      paint.fillStyle = palette.faint;
      paint.fillRect(0, y + 12, canvas.width, 8);
      paint.fillStyle = active ? palette.sky : "#476a8f";
      paint.fillRect(0, y + 12, (canvas.width * cells) / most, 8);
    }
  };
  return { draw };
}

export const demo: DemoModule = {
  alt: "格子の地図の上で、スタートからゴールまでの経路を探すデモ。青いセルが調べ終えた所、黄色が次に調べる候補。ダイクストラ法はどの向きへも同じように広がり、A* はゴールの方向へ伸びるので、同じ最短の経路をずっと少ないセルで見つける。残りの見積もりだけを使う最良優先は、調べるセルがさらに少ないかわりに、遠回りの経路を返すことがある。3 つの探し方が調べたセルの数とコストを、棒で並べて示す。壁や沼を描き足すこともできる。",
  camera: { position: [0, 12, 5.1], target: [0, 0, 0.75], fov: FOV },
  controls: [
    {
      type: "select",
      key: "mode",
      label: "探し方",
      value: "astar",
      options: [
        { value: "dijkstra", label: "ダイクストラ法（g だけ）" },
        { value: "astar", label: "A*（g + h）" },
        { value: "greedy", label: "最良優先（h だけ）" },
      ],
    },
    {
      type: "range",
      key: "weight",
      label: "見積もり h の重み",
      min: 1,
      max: 5,
      step: 0.5,
      value: 1,
      when: { key: "mode", is: ["astar"] },
    },
    {
      type: "range",
      key: "speed",
      label: "1 秒に調べるセルの数",
      min: 10,
      max: 400,
      step: 10,
      value: 40,
    },
    { type: "toggle", key: "diagonal", label: "斜めに進める", value: true },
    {
      type: "toggle",
      key: "auto",
      label: "着いたら次のゴールへ進む",
      value: true,
    },
    {
      type: "select",
      key: "brush",
      label: "ドラッグで塗る地形",
      value: "none",
      options: [
        { value: "none", label: "塗らない" },
        { value: "wall", label: "壁" },
        { value: "swamp", label: "沼" },
        { value: "plain", label: "平地" },
      ],
    },
  ],
  legend: [
    { color: palette.sky, label: "調べ終えたセル（明るいほど後）" },
    { color: palette.amber, label: "次に調べる候補" },
    { color: palette.coral, label: "見つかった経路" },
    { color: TERRAIN[WOODS]?.color ?? "", label: "林（コスト 2）" },
    { color: TERRAIN[SWAMP]?.color ?? "", label: "沼（コスト 4）" },
  ],
  hint: "床のクリックでゴールを置きます。旗と足元の輪はドラッグもできます。",
  setup(context) {
    const { scene, params, pointer } = context;
    reserveRight(context, FOV, PANEL_WIDTH);
    const map = parseMap(LEVEL);
    const view = gridView(map);
    const man = mannequin({ accent: palette.lime });
    const agent = walker(man, { speed: 1.7 });
    const flag = goalFlag();
    const ring = floorRing();
    const pathLine = polyline([], palette.coral, { width: 5 });
    const cellLabel = context.label("");
    const cursor = polyline([], palette.ink, { width: 2 });
    // 地形を塗るときだけ置く、見えない板
    const sheet = new Mesh(
      new BoxGeometry(map.cols * map.cell, 0.02, map.rows * map.cell),
      new MeshBasicMaterial({ visible: false })
    );
    scene.add(view, man.root, flag, ring, pathLine, cellLabel, cursor, sheet);
    const board = tallyBoard(context);

    const cellOf = (col: number, row: number) => row * map.cols + col;
    let start = cellOf(...START);
    let goal = cellOf(...TOUR[0]);
    let leg = 0;
    let mode: SearchMode = "astar";
    let weight = 1;
    let result = gridSearch(map, [start], goal, { mode, diagonal: true });
    let tally: Tally;
    /** 画面に出している、調べ終えたセルの数（端数つき）。 */
    let shown = 0;
    let painted = -1;
    let settings = "";
    let walking = false;
    let rested = 0;
    /** 今つかんでいる物。 */
    let held: "start" | "goal" | "sheet" | null = null;
    const last = new Vector3();

    const compare = (diagonal: boolean): Tally => {
      const best = gridSearch(map, [start], goal, {
        mode: "dijkstra",
        diagonal,
      }).g[goal];
      const measure = (target: SearchMode) => {
        const found = gridSearch(map, [start], goal, {
          mode: target,
          diagonal,
          weight,
        });
        const cost = found.g[goal] ?? Number.POSITIVE_INFINITY;
        const percent =
          Number.isFinite(cost) && best !== undefined && best > 0
            ? Math.round((cost / best) * 100)
            : 0;
        return { cells: found.steps, percent };
      };
      return {
        dijkstra: measure("dijkstra"),
        astar: measure("astar"),
        greedy: measure("greedy"),
      };
    };

    /** 今のスタートとゴールで探し直す。instant なら、途中を見せずに結果を出す。 */
    const search = (instant: boolean) => {
      const diagonal = params["diagonal"] === true;
      mode = modeOf(params["mode"]);
      weight = mode === "astar" ? Number(params["weight"]) : 1;
      result = gridSearch(map, [start], goal, { mode, diagonal, weight });
      tally = compare(diagonal);
      board.draw(tally, mode);
      shown = instant ? result.steps : 0;
      painted = -1;
      walking = false;
      rested = 0;
      agent.setPath([cellCenter(map, start)]);
      const [, second] = result.path;
      agent.face(cellCenter(map, second ?? goal));
    };
    search(false);

    /** 人が立っている所から、次のゴールへ。 */
    const headFor = (next: number) => {
      const here = cellAt(map, agent.position.x, agent.position.z);
      start = walkable(map, here) ? here : start;
      goal = next;
      search(false);
    };
    /** 手で動かしたら、ゴールの自動の選び直しを止める。 */
    const takeOver = () => {
      if (params["auto"] === true) {
        context.setParam("auto", false);
      }
    };
    context.onPick((point) => {
      const cell = cellAt(map, point.x, point.z);
      if (walkable(map, cell) && cell !== start) {
        takeOver();
        headFor(cell);
      }
    });

    const keepInside = (position: Vector3) => {
      const width = ((map.cols - 1) / 2) * map.cell;
      const depth = ((map.rows - 1) / 2) * map.cell;
      position.set(
        clamp(position.x, -width, width),
        0,
        clamp(position.z, -depth, depth)
      );
    };
    const grab = (what: "start" | "goal", position: Vector3) => {
      held = what;
      const cell = cellAt(map, position.x, position.z);
      const other = what === "start" ? goal : start;
      const current = what === "start" ? start : goal;
      if (cell === current || cell === other || !walkable(map, cell)) {
        return;
      }
      takeOver();
      if (what === "start") {
        start = cell;
      } else {
        goal = cell;
      }
      search(true);
    };
    context.draggable(ring, {
      origin: [0, 0, 0],
      clamp: keepInside,
      onDrag: (position) => grab("start", position),
    });
    context.draggable(flag, {
      origin: [0, 0, 0],
      clamp: keepInside,
      onDrag: (position) => grab("goal", position),
    });

    /** 1 つのセルの地形を変える。スタートとゴールは壁にしない。 */
    const paintCell = (position: Vector3, kind: string) => {
      const cell = cellAt(map, position.x, position.z);
      const fixed = cell === start || cell === goal;
      if (cell < 0 || fixed || map.kind[cell] === kind) {
        return false;
      }
      setKind(map, cell, kind);
      return true;
    };
    /** 前の位置から今の位置まで、間のセルも塗る。 */
    const paintStroke = (position: Vector3, kind: string) => {
      const from = held === "sheet" ? last : position;
      const steps = Math.ceil(from.distanceTo(position) / (map.cell / 2)) + 1;
      let changed = false;
      for (let k = 0; k < steps; k++) {
        const point = position.clone().lerp(from, k / steps);
        changed = paintCell(point, kind) || changed;
      }
      held = "sheet";
      last.copy(position);
      if (changed) {
        takeOver();
        view.refresh();
        search(true);
      }
    };
    context.draggable(sheet, {
      origin: [0, 0, 0],
      clamp: (position) => position.set(0, 0, 0),
    });
    const updateBrush = () => {
      const kind = BRUSHES[String(params["brush"])];
      sheet.visible = kind !== undefined;
      if (!pointer.down) {
        held = null;
        return;
      }
      const point = context.pointerOnPlane();
      if (kind && point && (held === null || held === "sheet")) {
        paintStroke(point, kind);
      }
    };

    const tintCell = (cell: number, step: number) => {
      const closed = result.closedAt[cell] ?? -1;
      const opened = result.openedAt[cell] ?? -1;
      if (closed >= 0 && closed <= step) {
        const order = closed / Math.max(1, result.steps);
        view.tint(cell, ramp(order, ["#2b5c90", palette.sky]), 0.8);
      } else if (opened >= 0 && opened <= step) {
        view.tint(cell, palette.amber, 0.75);
      } else {
        view.tint(cell, null);
      }
    };
    const paintSearch = (step: number, finished: boolean) => {
      if (step === painted) {
        return;
      }
      painted = step;
      for (let cell = 0; cell < map.blocked.length; cell++) {
        if (walkable(map, cell)) {
          tintCell(cell, step);
        }
      }
      const path = finished ? result.path : [];
      for (const cell of path) {
        view.tint(cell, palette.coral, 0.5);
      }
      pathLine.setPoints(path.map((cell) => cellCenter(map, cell).setY(0.06)));
      pathLine.visible = path.length > 1;
      view.commit();
    };

    /** 指しているセルの g・h・f を出す。 */
    const inspectCell = (step: number) => {
      const point = held ? null : context.pointerOnPlane();
      const cell = point ? cellAt(map, point.x, point.z) : -1;
      const opened = result.openedAt[cell] ?? -1;
      const known = cell >= 0 && opened >= 0 && opened <= step;
      cellLabel.visible = known;
      cursor.visible = known;
      if (!known) {
        return;
      }
      const g = result.g[cell] ?? 0;
      const h = estimate(map, cell, goal, params["diagonal"] === true);
      const f = g + weight * h;
      const scaled = `${weight > 1 ? `${weight} × ` : ""}h ${h.toFixed(1)}`;
      const texts: Record<SearchMode, string> = {
        dijkstra: `g ${g.toFixed(1)}`,
        astar: `g ${g.toFixed(1)} + ${scaled} = f ${f.toFixed(1)}`,
        greedy: `h ${h.toFixed(1)}`,
      };
      cellLabel.setText(texts[mode]);
      const center = cellCenter(map, cell);
      // 旗や人のいるセルでは、それが隠れない高さに出す
      const raised = cell === goal || cell === start;
      cellLabel.position.copy(center).setY(raised ? 1.35 : 0.75);
      const half = map.cell / 2;
      cursor.setPoints(
        [
          [-half, -half],
          [half, -half],
          [half, half],
          [-half, half],
          [-half, -half],
        ].map(([x = 0, z = 0]) => new Vector3(center.x + x, 0.03, center.z + z))
      );
    };

    const walk = (dt: number) => {
      if (!walking) {
        walking = true;
        agent.setPath(result.path.map((cell) => cellCenter(map, cell)));
      }
      const { done } = agent.update(dt);
      rested = done ? rested + dt : 0;
      if (rested > REST && params["auto"] === true) {
        leg = (leg + 1) % TOUR.length;
        const [col, row] = TOUR[leg] ?? TOUR[0];
        headFor(cellOf(col, row));
      }
    };

    return {
      update({ dt }) {
        updateBrush();
        const next = `${String(params["mode"])}|${String(params["weight"])}|${String(params["diagonal"])}`;
        if (next !== settings) {
          settings = next;
          search(false);
        }
        shown = Math.min(result.steps, shown + dt * Number(params["speed"]));
        const step = Math.floor(shown);
        const finished = step >= result.steps;
        const reached = result.path.length > 0;
        paintSearch(step, finished);
        inspectCell(step);
        if (held !== "start") {
          ring.position.copy(cellCenter(map, start));
        }
        if (held !== "goal") {
          flag.position.copy(cellCenter(map, goal));
        }
        if (finished && reached && held === null) {
          walk(dt);
        } else {
          agent.update(0);
        }

        context.readout("調べたセル", String(step));
        const cost = result.g[goal] ?? 0;
        context.readout(
          "経路のコスト（最短との比）",
          finished && reached
            ? `${cost.toFixed(1)}（${tally[mode].percent}%）`
            : "—"
        );
        if (!finished) {
          context.caption(SEARCHING[mode]);
        } else if (reached) {
          context.caption(foundCaption(mode, weight, tally));
        } else {
          context.caption(
            `ゴールに届く道がない。行ける所を ${step} セルすべて調べ終えて、はじめてそれが分かる。`
          );
        }
      },
      dispose() {
        view.dispose();
      },
    };
  },
};
