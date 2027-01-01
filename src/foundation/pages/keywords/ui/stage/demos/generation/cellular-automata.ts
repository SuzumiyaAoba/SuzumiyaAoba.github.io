import {
  BoxGeometry,
  Color,
  InstancedMesh,
  Matrix4,
  MeshStandardMaterial,
  Vector3,
} from "three";
import {
  countAround,
  digBetween,
  evolve,
  flamesAround,
  forest,
  isBurning,
  labelRegions,
  nextState,
  spreadFire,
} from "../../cell-automata";
import type { Rule } from "../../cell-automata";
import { clamp, hash2, palette, rng, segments } from "../../kit";
import type { DemoModule, DemoParams } from "../../types";
import { hudCanvas } from "../../widgets";

const BOARD = { columns: 72, rows: 40 };
const { columns: COLUMNS, rows: ROWS } = BOARD;
const COUNT = COLUMNS * ROWS;
const CELL = 0.172;
/** 洞窟を何回先まで計算しておくか。 */
const MOST_STEPS = 10;
/** 図に出すマスを、自動で選び直す間隔（秒）。 */
const TOUR = 1.4;
/** ポインターを離してから、自動の選び直しに戻るまでの時間（秒）。 */
const LINGER = 6;
const ROCK_HEIGHT = 0.21;
/** 1 回ごとの間隔（秒）。 */
const PACE = { cave: 1, fire: 0.09, life: 0.14 };
/** 火が消えてから、元の森に戻すまでの秒数。 */
const REGROW = 3;
const FIGURE_HEIGHT = 170;

const life: Rule = {
  birth: (count) => count === 3,
  survive: (count) => count === 2 || count === 3,
  outside: 0,
};

const colors = {
  rock: new Color("#7d7568"),
  sand: new Color("#cdb185"),
  lonely: new Color(palette.coral),
  tunnel: new Color(palette.amber).multiplyScalar(1.7),
  soil: new Color("#5b4d3b"),
  tree: new Color("#4d7a45"),
  ash: new Color("#2c2825"),
  // 1 を超える値で、火を光って見せる
  flame: new Color("#ff8a2a").multiplyScalar(2.6),
  alive: new Color(palette.lime),
  dead: new Color("#242b2e"),
};

const xAt = (index: number) => ((index % COLUMNS) + 0.5 - COLUMNS / 2) * CELL;
const zAt = (index: number) =>
  (Math.floor(index / COLUMNS) + 0.5 - ROWS / 2) * CELL;

const caveRule = (params: DemoParams): Rule => {
  const birth = Number(params["birth"]);
  const survive = Number(params["survive"]);
  return {
    birth: (count) => count >= birth,
    survive: (count) => count >= survive,
    outside: 1,
  };
};

/** でたらめに並べた盤。share は 1 にするマスの割合。 */
const scatter = (share: number, seed: number) => {
  const random = rng(seed);
  return Uint8Array.from({ length: COUNT }, () => (random() < share ? 1 : 0));
};

const isRim = (index: number) => {
  const column = index % COLUMNS;
  const row = Math.floor(index / COLUMNS);
  return (
    column === 0 || row === 0 || column === COLUMNS - 1 || row === ROWS - 1
  );
};

type Look = { height: number; color: Color };

/** 洞窟。はじめの盤から先の盤を全部計算しておき、順に見せる。 */
function createCave(params: DemoParams) {
  let history: Uint8Array[] = [];
  let step = 0;
  let cells: Uint8Array = new Uint8Array(COUNT);
  /** 色を変えて見せるマス。 */
  let marks = new Map<number, Color>();
  let lonely = 0;
  let dug = 0;
  let regions = 0;
  const goal = () => Number(params["steps"]);

  /** できあがった洞窟の、離れた空洞を調べ、選んだ方法で始末する。 */
  const finish = () => {
    const { regionOf, sizes, largest } = labelRegions(BOARD, cells);
    regions = sizes.length;
    const way = params["pockets"];
    const pockets = [...regionOf.keys()].filter(
      (index) => (regionOf[index] ?? -1) >= 0 && regionOf[index] !== largest
    );
    lonely = pockets.length;
    cells = new Uint8Array(cells);
    if (way === "tunnel") {
      const path = [...sizes.keys()]
        .filter((region) => region !== largest)
        .flatMap((region) => digBetween(BOARD, regionOf, region, largest))
        .filter((cell) => cells[cell] === 1);
      for (const cell of path) {
        cells[cell] = 0;
        marks.set(cell, colors.tunnel);
      }
      dug = marks.size;
      return;
    }
    for (const cell of pockets) {
      if (way === "fill") {
        cells[cell] = 1;
      } else {
        marks.set(cell, colors.lonely);
      }
    }
  };
  const build = (seed: number) => {
    const rule = caveRule(params);
    // いちばん外側を壁にしておくと、くり返しても壁のまま残り、外周が閉じる
    const first = scatter(Number(params["fill"]), seed).map((value, index) =>
      isRim(index) ? 1 : value
    );
    history = [first];
    for (let index = 0; index < MOST_STEPS; index++) {
      history.push(evolve(BOARD, history[index] ?? new Uint8Array(), rule));
    }
  };
  const isDone = () => step >= goal();
  const seek = (next: number) => {
    step = Math.min(next, goal());
    cells = history[step] ?? new Uint8Array(COUNT);
    marks = new Map();
    if (isDone()) {
      finish();
    }
  };
  return {
    build,
    seek,
    isDone,
    advance: () => seek(step + 1),
    look: (index: number): Look => {
      const isWall = cells[index] === 1;
      return {
        height: isWall ? ROCK_HEIGHT : 0.05,
        color: marks.get(index) ?? (isWall ? colors.rock : colors.sand),
      };
    },
    /** 次の 1 回で変わるマスか。 */
    isChanging: (index: number) =>
      !isDone() && history[step + 1]?.[index] !== cells[index],
    report: (): [string, string][] => {
      const walls = cells.reduce((sum, value) => sum + value, 0);
      const mended = {
        keep: `${lonely} マス`,
        fill: `0（${lonely} マスを埋めた）`,
        tunnel: `0（${dug} マスを掘った）`,
      }[String(params["pockets"])];
      return [
        ["くり返した回数", `${step} / ${goal()}`],
        ["壁の割合", `${Math.round((walls / COUNT) * 100)}%`],
        ["つながった床のまとまり", isDone() ? `${regions}` : "—"],
        ["行けない床", isDone() ? (mended ?? "") : "—"],
      ];
    },
    describe: () => {
      if (step === 0) {
        return "壁をでたらめに並べた所から始める。周りの 8 マスに壁が多ければ壁に、少なければ床にする。";
      }
      if (!isDone()) {
        return "同じルールを、全部のマスに同時に当てはめる。孤立した点が消え、壁のふちがなめらかになっていく。";
      }
      if (lonely === 0) {
        return "できあがり。この並びでは、床がすべて 1 つにつながっている。";
      }
      const endings: Record<string, string> = {
        keep: "できあがり。赤い床は、一番大きな洞窟とつながっていない。このままでは、ほかの場所から行けない。",
        fill: "一番大きな洞窟につながっていない床を、壁で埋めた。",
        tunnel:
          "離れた空洞のそれぞれから、一番大きな洞窟まで最短の通路（黄）を掘った。",
      };
      return endings[String(params["pockets"])] ?? "";
    },
    /** 指しているマスの説明。 */
    explain: (index: number) => {
      const now = cells[index] ?? 0;
      const count = countAround(BOARD, cells, index, 1);
      const next = nextState(caveRule(params), now, count);
      const after = isDone() ? "" : ` → 次は${next === 1 ? "壁" : "床"}`;
      return [
        `周りの壁は ${count} マス`,
        `いま ${now === 1 ? "壁" : "床"}${after}`,
      ];
    },
  };
}

function createFire(params: DemoParams) {
  let cells = new Uint8Array(COUNT);
  let random = rng(1);
  let rested = 0;
  let seeded = 1;
  const count = (test: (state: number) => boolean) =>
    cells.reduce((sum, state) => sum + (test(state) ? 1 : 0), 0);
  /** 指した所にいちばん近い木に火をつける。 */
  const ignite = (at: number) => {
    let nearest = -1;
    let best = 9;
    for (const [index, state] of cells.entries()) {
      const away = Math.hypot(
        (index % COLUMNS) - (at % COLUMNS),
        Math.floor(index / COLUMNS) - Math.floor(at / COLUMNS)
      );
      if (state === forest.tree && away < best) {
        best = away;
        nearest = index;
      }
    }
    if (nearest >= 0) {
      cells[nearest] = forest.burning;
    }
  };
  const build = (seed: number) => {
    seeded = seed;
    random = rng(seed + 900);
    cells = scatter(Number(params["trees"]), seed + 20);
    rested = 0;
    ignite(Math.floor(ROWS / 2) * COLUMNS + 14);
  };
  const isOut = () => !cells.some((state) => isBurning(state));
  return {
    build,
    ignite,
    isChanging: (index: number) =>
      cells[index] === forest.tree && flamesAround(BOARD, cells, index) > 0,
    advance: () => {
      if (isOut()) {
        rested += PACE.fire;
        if (rested > REGROW) {
          build(seeded);
        }
        return;
      }
      cells = spreadFire(BOARD, cells, Number(params["chance"]), random);
    },
    look: (index: number): Look => {
      const state = cells[index] ?? 0;
      if (isBurning(state)) {
        return { height: 0.22, color: colors.flame };
      }
      if (state === forest.tree) {
        return { height: 0.25, color: colors.tree };
      }
      return state === forest.burnt
        ? { height: 0.09, color: colors.ash }
        : { height: 0.05, color: colors.soil };
    },
    report: (): [string, string][] => {
      const burnt = count(
        (state) => state === forest.burnt || isBurning(state)
      );
      const trees = count((state) => state !== forest.ground);
      return [
        ["燃えている木", `${count(isBurning)}`],
        ["燃えた木", `${Math.round((burnt / Math.max(1, trees)) * 100)}%`],
      ];
    },
    describe: () =>
      isOut()
        ? "火が消えた。木と木のあいだに隙間が多いと、火は途中で止まる。"
        : "燃えている木の上下左右にある木は、決めた確率で燃え始める。木は 5 回燃えると、燃え尽きる。",
    explain: (index: number) => {
      const state = cells[index] ?? 0;
      const flames = flamesAround(BOARD, cells, index);
      const safe = 1 - Number(params["chance"]);
      const risk = Math.round((1 - safe ** flames) * 100);
      const names = new Map<number, string>([
        [forest.ground, "いま 地面 → 次も地面"],
        [forest.tree, `いま 木 → 次に燃える確率 ${risk}%`],
        [forest.burnt, "燃え尽きた木"],
      ]);
      return [
        `上下左右の火は ${flames} マス`,
        names.get(state) ?? "いま 燃えている",
      ];
    },
  };
}

function createLife() {
  let cells = new Uint8Array(COUNT);
  let generation = 0;
  return {
    build: (seed: number) => {
      cells = scatter(0.28, seed + 40);
      generation = 0;
    },
    isChanging: (index: number) => {
      const now = cells[index] ?? 0;
      const count = countAround(BOARD, cells, index, 0);
      return nextState(life, now, count) !== now;
    },
    advance: () => {
      cells = evolve(BOARD, cells, life);
      generation++;
    },
    look: (index: number): Look =>
      cells[index] === 1
        ? { height: 0.2, color: colors.alive }
        : { height: 0.04, color: colors.dead },
    report: (): [string, string][] => [
      ["世代", `${generation}`],
      ["生きているマス", `${cells.reduce((sum, value) => sum + value, 0)}`],
    ],
    describe: () =>
      "生きているマスは、周りに 2 つか 3 つあれば残る。死んだマスは、ちょうど 3 つあれば生まれる。",
    explain: (index: number) => {
      const now = cells[index] ?? 0;
      const count = countAround(BOARD, cells, index, 0);
      const next = nextState(life, now, count);
      return [
        `周りの生きたマスは ${count} マス`,
        `いま ${now === 1 ? "生" : "死"} → 次は${next === 1 ? "生" : "死"}`,
      ];
    },
  };
}

export const demo: DemoModule = {
  alt: "マス目の各マスの次の状態を、周りのマスの状態だけから決めるセルオートマトンのデモ。でたらめに壁を並べた盤に「周りに壁が多ければ壁、少なければ床」というルールを数回当てはめると、なめらかな壁の洞窟になる。できた洞窟では、ほかから行けない空洞を見つけて、埋めたり通路でつないだりする。同じ仕組みで、森の火の燃え広がりと、ライフゲームも動かせる。図は、指しているマスの周り 8 マスを拡大したもの。",
  camera: { position: [0, 14.6, 8.8], target: [0, 0, 1.15], fov: 32 },
  studio: { floor: false },
  controls: [
    {
      type: "select",
      key: "rule",
      label: "ルール",
      value: "cave",
      options: [
        { value: "cave", label: "洞窟（4-5 ルール）" },
        { value: "fire", label: "火の燃え広がり" },
        { value: "life", label: "ライフゲーム（B3/S23）" },
      ],
    },
    {
      type: "range",
      key: "steps",
      label: "くり返す回数",
      min: 0,
      max: MOST_STEPS,
      step: 1,
      value: 5,
      when: { key: "rule", is: ["cave"] },
    },
    {
      type: "range",
      key: "fill",
      label: "最初に壁にする割合",
      min: 0.3,
      max: 0.6,
      step: 0.01,
      value: 0.46,
      format: (value) => `${Math.round(value * 100)}%`,
      when: { key: "rule", is: ["cave"] },
    },
    {
      type: "range",
      key: "birth",
      label: "床が壁になる、周りの壁の数（以上）",
      min: 3,
      max: 8,
      step: 1,
      value: 5,
      when: { key: "rule", is: ["cave"] },
    },
    {
      type: "range",
      key: "survive",
      label: "壁が残る、周りの壁の数（以上）",
      min: 2,
      max: 8,
      step: 1,
      value: 4,
      when: { key: "rule", is: ["cave"] },
    },
    {
      type: "select",
      key: "pockets",
      label: "行けない空洞",
      value: "keep",
      options: [
        { value: "keep", label: "赤く示す" },
        { value: "fill", label: "埋める" },
        { value: "tunnel", label: "通路でつなぐ" },
      ],
      when: { key: "rule", is: ["cave"] },
    },
    {
      type: "range",
      key: "trees",
      label: "木の割合",
      min: 0.3,
      max: 0.95,
      step: 0.01,
      value: 0.66,
      format: (value) => `${Math.round(value * 100)}%`,
      when: { key: "rule", is: ["fire"] },
    },
    {
      type: "range",
      key: "chance",
      label: "1 回に燃え移る確率",
      min: 0.05,
      max: 1,
      step: 0.05,
      value: 0.5,
      format: (value) => `${Math.round(value * 100)}%`,
      when: { key: "rule", is: ["fire"] },
    },
    { type: "button", key: "reseed", label: "別の並びで始める" },
  ],
  legend: [{ color: palette.sky, label: "指しているマスと、その周り" }],
  hint: "マスにポインターを重ねると、その周りを図に出します。「火の燃え広がり」では、クリックした木に火が付きます。",
  setup(context) {
    const { scene, params } = context;
    const tiles = new InstancedMesh(
      new BoxGeometry(CELL, 1, CELL).translate(0, 0.5, 0),
      new MeshStandardMaterial({ roughness: 0.9 }),
      COUNT
    );
    tiles.castShadow = true;
    tiles.receiveShadow = true;
    tiles.frustumCulled = false;
    const frame = segments([], palette.sky, { width: 2.5 });
    scene.add(tiles, frame);
    const { paint } = hudCanvas(context, {
      title: "指しているマスと、周りの 8 マス",
      height: FIGURE_HEIGHT,
    });

    const cave = createCave(params);
    const fire = createFire(params);
    const worlds = { cave, fire, life: createLife() };
    type Kind = keyof typeof worlds;
    const kindOf = (): Kind => {
      const { rule } = params;
      return rule === "fire" || rule === "life" ? rule : "cave";
    };
    let seed = 11;
    let clock = 0;
    const middle = Math.floor(ROWS / 2) * COLUMNS + Math.floor(COLUMNS / 2);
    let probe = middle;
    /** 自動で選んだマスを見せている時間。 */
    let toured = TOUR;
    /** ポインターで指したマスを、見せ続ける残り時間。 */
    let lingering = 0;
    /** 真ん中に近い、次に状態が変わりそうなマスを選ぶ。 */
    const tour = () => {
      const { isChanging } = worlds[kindOf()];
      let nearest = 1e9;
      for (let index = 0; index < COUNT; index++) {
        const away = Math.hypot(
          (index % COLUMNS) - COLUMNS / 2,
          (Math.floor(index / COLUMNS) - ROWS / 2) * 1.4
        );
        if (away < nearest && isChanging(index)) {
          nearest = away;
          probe = index;
        }
      }
    };
    /** いま表示している高さと色。目標へなめらかに近づける。 */
    const heights = new Float32Array(COUNT).fill(0.05);
    const tints = Array.from({ length: COUNT }, () => new Color());

    /** いま出している読み値の名前。 */
    let labels: string[] = [];
    const restart = () => {
      clock = 0;
      worlds[kindOf()].build(seed);
      cave.seek(0);
      for (const label of labels) {
        context.readout(label, "");
      }
      labels = [];
    };
    restart();

    const matrix = new Matrix4();
    const shaded = new Color();
    const paintTiles = (ease: number) => {
      const world = worlds[kindOf()];
      for (let index = 0; index < COUNT; index++) {
        const { height, color } = world.look(index);
        const now = heights[index] ?? 0;
        const next = now + (height - now) * ease;
        heights[index] = next;
        const tint = tints[index] ?? shaded;
        shaded.copy(color).multiplyScalar(0.92 + 0.16 * hash2(index, 3));
        tint.lerp(shaded, ease);
        matrix.makeScale(1, next, 1).setPosition(xAt(index), 0, zAt(index));
        tiles.setMatrixAt(index, matrix);
        tiles.setColorAt(index, tint);
      }
      tiles.instanceMatrix.needsUpdate = true;
      if (tiles.instanceColor) {
        tiles.instanceColor.needsUpdate = true;
      }
    };

    const drawFrame = () => {
      const x = xAt(probe);
      const z = zAt(probe);
      const points: Vector3[] = [];
      const square = (half: number, y: number) => {
        const corners = [
          [-half, -half],
          [half, -half],
          [half, half],
          [-half, half],
        ] as const;
        for (const [index, [dx, dz]] of corners.entries()) {
          const [nx, nz] = corners[(index + 1) % 4] ?? [0, 0];
          points.push(
            new Vector3(x + dx, y, z + dz),
            new Vector3(x + nx, y, z + nz)
          );
        }
      };
      square(CELL * 1.5, 0.29);
      square(CELL * 0.5, 0.29);
      frame.setPoints(points);
    };
    const drawFigure = () => {
      if (!paint) {
        return;
      }
      const world = worlds[kindOf()];
      const size = 50;
      paint.clearRect(0, 0, 432, FIGURE_HEIGHT);
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          const column = (probe % COLUMNS) + dx;
          const row = Math.floor(probe / COLUMNS) + dy;
          const isInside =
            column >= 0 && row >= 0 && column < COLUMNS && row < ROWS;
          const { color } = isInside
            ? world.look(row * COLUMNS + column)
            : { color: colors.dead };
          const [r, g, b] = color
            .clone()
            .convertLinearToSRGB()
            .toArray()
            .map((value) => Math.round(clamp(value) * 255));
          paint.fillStyle = `rgb(${r}, ${g}, ${b})`;
          paint.fillRect((dx + 1) * size + 6, (dy + 1) * size + 8, 48, 48);
        }
      }
      paint.strokeStyle = palette.sky;
      paint.lineWidth = 5;
      paint.strokeRect(size + 6, size + 8, 48, 48);
      paint.fillStyle = palette.ink;
      paint.font = "22px sans-serif";
      for (const [line, text] of world.explain(probe).entries()) {
        paint.fillText(text, 178, 74 + line * 38, 250);
      }
    };

    const over = new Vector3();
    const cellUnder = (point: Vector3 | null) => {
      const column = point ? Math.floor(point.x / CELL + COLUMNS / 2) : -1;
      const row = point ? Math.floor(point.z / CELL + ROWS / 2) : -1;
      const isInside =
        column >= 0 && row >= 0 && column < COLUMNS && row < ROWS;
      return isInside ? row * COLUMNS + column : -1;
    };
    context.onPick(
      (point) => {
        const cell = cellUnder(point);
        if (cell >= 0 && kindOf() === "fire") {
          fire.ignite(cell);
        }
      },
      { origin: [0, 0.2, 0] }
    );
    paintTiles(1);

    return {
      action() {
        seed++;
        restart();
      },
      change(key) {
        if (key === "rule") {
          restart();
        } else if (key === "steps" || key === "pockets") {
          cave.seek(MOST_STEPS);
        } else if (key === "trees") {
          fire.build(seed);
        } else if (key !== "chance") {
          // しきい値や割合を変えたら、できあがりをすぐに見せる
          cave.build(seed);
          cave.seek(MOST_STEPS);
        }
      },
      update({ dt }) {
        const kind = kindOf();
        const world = worlds[kind];
        clock += dt;
        const isWaiting = kind === "cave" && cave.isDone();
        if (clock >= PACE[kind] && !isWaiting) {
          clock = Math.min(clock - PACE[kind], PACE[kind]);
          world.advance();
          // 洞窟は進みが遅いので、1 回ごとに「次に変わるマス」を選び直す
          toured += kind === "cave" ? TOUR : 0;
        }
        const cell = cellUnder(
          context.pointerOnPlane({ origin: [0, 0.2, 0] }, over)
        );
        lingering = cell >= 0 ? LINGER : Math.max(0, lingering - dt);
        toured += dt;
        if (toured >= TOUR && lingering === 0) {
          toured = 0;
          tour();
        }
        probe = cell >= 0 ? cell : probe;
        paintTiles(1 - Math.exp(-(kind === "life" ? 16 : 9) * dt));
        drawFrame();
        drawFigure();
        const report = world.report();
        labels = report.map(([label]) => label);
        for (const [label, value] of report) {
          context.readout(label, value);
        }
        context.caption(world.describe());
      },
    };
  },
};
