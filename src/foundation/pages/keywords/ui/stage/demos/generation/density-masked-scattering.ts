import { Color, Mesh, MeshBasicMaterial, PlaneGeometry, Vector3 } from "three";
import { plantField } from "../../flora";
import {
  clamp,
  fbm2,
  hash2,
  mix,
  palette,
  polyline,
  rng,
  smoothstep,
  TAU,
} from "../../kit";
import { landAndWater } from "../../land-and-water";
import type { DemoModule, DemoParams } from "../../types";
import { createWind, windyGrass } from "../../windy-plants";

const WIDTH = 10;
const LENGTH = 6.4;
const COLUMNS = 201;
const ROWS = 129;
const COUNT = COLUMNS * ROWS;
const DEPTH = 0.5;
const GRASS = 26_000;
/** 木と岩の候補は、マス目に 1 つずつ、少しずらして置く。 */
const TREE_CELL = 0.19;
const ROCK_CELL = 0.24;
const BRUSH = 0.6;

type Point = { x: number; z: number };
type Layer = "grass" | "tree" | "rock";
type Spot = {
  x: number;
  y: number;
  z: number;
  slope: number;
  /** むらを作るノイズ。 */
  patch: number;
  /** 地形の格子の、いちばん近い点の番号。 */
  node: number;
  /** 候補ごとに決めておく乱数。 */
  chance: number;
};

/** 奥の山と、手前の丘のあいだを流れる川。川底は水面（0）より低い。 */
function landAt(x: number, z: number) {
  const bend = Math.sin(x * 0.55 + 0.6) * 0.8 + 0.75;
  const river = Math.exp(-(((z - bend) / 0.62) ** 2));
  const hills = 0.34 + 0.95 * fbm2(x * 0.42 + 3, z * 0.42 + 1, 5);
  const mountain =
    smoothstep(-0.5, -3, z) * (0.75 + 2.1 * fbm2(x * 0.5 + 9, z * 0.45, 5));
  return mix(Math.max(0.1, hills + mountain), -0.3, river);
}

/** むらの濃い所。層ごとに、別の場所に集まるようにする。 */
const patchAt = (layer: Layer, x: number, z: number) => {
  if (layer === "grass") {
    return smoothstep(-0.26, 0.02, fbm2(x * 0.6 + 20, z * 0.6 - 4, 4));
  }
  return layer === "tree"
    ? smoothstep(-0.06, 0.1, fbm2(x * 0.4 - 7, z * 0.4 + 11, 4))
    : smoothstep(-0.2, 0.15, fbm2(x * 0.9 + 31, z * 0.9 + 5, 3));
};

/** 標高の条件。水の中と、高い山の上を避ける。 */
const heightFactor = (layer: Layer, y: number) => {
  if (layer === "grass") {
    return smoothstep(0.02, 0.08, y) * (1 - smoothstep(0.85, 1.25, y));
  }
  return layer === "tree"
    ? smoothstep(0.08, 0.16, y) * (1 - smoothstep(1.1, 1.5, y))
    : smoothstep(-0.12, 0.02, y);
};

/** 斜面の条件。草と木は急な所を避け、岩は急な所に集まる。 */
const slopeFactor = (layer: Layer, slope: number) =>
  layer === "rock"
    ? 0.03 + 0.97 * smoothstep(0.65, 1.15, slope)
    : 1 - smoothstep(0.55, 0.95, slope);

/** 地面にマスクを塗ったときの説明。 */
const MASK_NOTES: Readonly<Record<string, string>> = {
  grass:
    "草のマスク。明るい所ほど、置く確率が高い。低くてなだらかな所が、ノイズのむらで分かれている。",
  tree: "木のマスク。明るい所ほど、置く確率が高い。ノイズの濃い所にまとまるので、林になる。",
  rock: "岩のマスク。明るい所ほど、置く確率が高い。草や木とは逆に、急な斜面に集まる。",
};

function describe(params: DemoParams) {
  if (params["mode"] === "uniform") {
    return "どこにも同じ確率で置いている。川の中にも崖にも、草や木が生えてしまう。";
  }
  return MASK_NOTES[String(params["view"])] ?? describeConditions(params);
}

function describeConditions(params: DemoParams) {
  if (params["height"] !== true) {
    return "標高の条件を外している。川の中や高い山の上にも、草や木が生える。";
  }
  if (params["slope"] !== true) {
    return "斜面の条件を外している。急な崖にも草や木が生え、岩は斜面と関係なく散らばる。";
  }
  if (params["patch"] !== true) {
    return "ノイズのむらを外している。生えられる所が一面に埋まり、草地や林のまとまりがなくなる。";
  }
  return "標高・斜面・ノイズから作ったマスクの値を、その場所に置く確率として使っている。";
}

/** 候補ごとの、いまの伸び具合と、向かう先（0 か 1）。 */
const growth = (spots: Spot[]) => ({
  spots,
  now: new Float32Array(spots.length),
  goal: new Uint8Array(spots.length),
});

export const demo: DemoModule = {
  alt: "地面の場所ごとの「置く確率」（密度マスク）に合わせて、草・木・岩を散らすデモ。川の流れる丘と山があり、マスクは標高・斜面・ノイズのむらを掛け合わせて作る。草は低くてなだらかな所に、木はノイズの濃い所にまとまって、岩は急な斜面に置かれる。条件は 1 つずつ切れる。地面をドラッグすると、草や木のマスクを手で塗り足したり、消して道を作ったりできる。",
  camera: { position: [0, 8.4, 9.9], target: [0, 0, 1.35], fov: 37 },
  studio: { floor: false },
  controls: [
    {
      type: "select",
      key: "mode",
      label: "置き方",
      value: "mask",
      options: [
        { value: "mask", label: "密度マスクに従う" },
        { value: "uniform", label: "一様に散らす" },
      ],
    },
    { type: "toggle", key: "height", label: "標高の条件", value: true },
    { type: "toggle", key: "slope", label: "斜面の条件", value: true },
    { type: "toggle", key: "patch", label: "ノイズのむら", value: true },
    {
      type: "range",
      key: "density",
      label: "全体の密度",
      min: 0,
      max: 1,
      step: 0.05,
      value: 0.85,
    },
    {
      type: "select",
      key: "view",
      label: "地面に表示",
      value: "ground",
      options: [
        { value: "ground", label: "土と草の色" },
        { value: "grass", label: "草のマスク" },
        { value: "tree", label: "木のマスク" },
        { value: "rock", label: "岩のマスク" },
      ],
    },
    {
      type: "select",
      key: "brush",
      label: "ドラッグで塗る",
      value: "erase",
      options: [
        { value: "grass", label: "草を増やす" },
        { value: "tree", label: "木を増やす" },
        { value: "erase", label: "草も木も消す" },
      ],
    },
    { type: "button", key: "clear", label: "塗ったものを消す" },
  ],
  legend: [
    {
      color: palette.lime,
      label: "マスクの値が大きい所",
      when: [{ key: "view", is: ["grass", "tree", "rock"] }],
    },
  ],
  hint: "地面をドラッグすると、マスクを塗れます。",
  setup(context) {
    const { scene, params, pointer } = context;
    const view = landAndWater(context, {
      columns: COLUMNS,
      rows: ROWS,
      width: WIDTH,
      length: LENGTH,
      depth: DEPTH,
      surf: 0.3,
    });
    const heights = Float32Array.from({ length: COUNT }, (_, index) =>
      landAt(view.xAt(index), view.zAt(index))
    );
    /** 手で塗った分。1 で必ず置き、-1 で必ず置かない。 */
    const painted = {
      grass: new Float32Array(COUNT),
      tree: new Float32Array(COUNT),
    };

    /** 格子の点ごとの傾き。隣の点との高低差から求めておく。 */
    const slopes = Float32Array.from({ length: COUNT }, (_, index) => {
      const column = index % COLUMNS;
      const left = index - (column > 0 ? 1 : 0);
      const right = index + (column < COLUMNS - 1 ? 1 : 0);
      const back = index - (index >= COLUMNS ? COLUMNS : 0);
      const front = index + (index < COUNT - COLUMNS ? COLUMNS : 0);
      const drop = (from: number, to: number) =>
        (heights[to] ?? 0) - (heights[from] ?? 0);
      return Math.hypot(
        drop(left, right) / (view.xAt(right) - view.xAt(left)),
        drop(back, front) / (view.zAt(front) - view.zAt(back))
      );
    });
    const spot = (layer: Layer, x: number, z: number, chance: number): Spot => {
      const column = Math.round((x / WIDTH + 0.5) * (COLUMNS - 1));
      const row = Math.round((z / LENGTH + 0.5) * (ROWS - 1));
      const node =
        clamp(row, 0, ROWS - 1) * COLUMNS + clamp(column, 0, COLUMNS - 1);
      return {
        x,
        z,
        chance,
        node,
        y: landAt(x, z),
        slope: slopes[node] ?? 0,
        patch: patchAt(layer, x, z),
      };
    };
    /** 置く確率（0〜1）。使う条件を掛け合わせ、手で塗った分を足す。 */
    const maskOf = (layer: Layer, at: Spot) => {
      if (params["mode"] === "uniform") {
        return layer === "grass" ? 0.6 : 0.3;
      }
      const auto =
        (params["height"] === true ? heightFactor(layer, at.y) : 1) *
        (params["slope"] === true ? slopeFactor(layer, at.slope) : 1) *
        (params["patch"] === true ? at.patch : 1);
      const byHand = layer === "rock" ? 0 : (painted[layer][at.node] ?? 0);
      return clamp(auto + byHand);
    };

    const wind = createWind();
    wind.uStrength.value = 0.45;
    const grassSpots: Spot[] = [];
    const grass = windyGrass(context, wind, {
      count: GRASS,
      length: [0.07, 0.15],
      width: [0.006, 0.011],
      rootAt: (random) => {
        const at = spot(
          "grass",
          (random() - 0.5) * (WIDTH - 0.06),
          (random() - 0.5) * (LENGTH - 0.06),
          random()
        );
        grassSpots.push(at);
        return new Vector3(at.x, at.y - 0.005, at.z);
      },
    });
    /** マス目に 1 つずつ、少しずらして並べた候補。 */
    const lattice = (layer: Layer, cell: number, seed: number) => {
      const random = rng(seed);
      const spots: Spot[] = [];
      for (
        let z = cell / 2 - LENGTH / 2;
        z < LENGTH / 2 - cell * 0.4;
        z += cell
      ) {
        for (
          let x = cell / 2 - WIDTH / 2;
          x < WIDTH / 2 - cell * 0.4;
          x += cell
        ) {
          const shift = () => (random() - 0.5) * cell * 0.8;
          spots.push(spot(layer, x + shift(), z + shift(), random()));
        }
      }
      return spots;
    };
    const treeSpots = lattice("tree", TREE_CELL, 41);
    const rockSpots = lattice("rock", ROCK_CELL, 57);
    const conifers = plantField("conifer", treeSpots.length);
    const broadleaves = plantField("broadleaf", treeSpots.length);
    const rocks = plantField("rock", rockSpots.length);
    scene.add(conifers, broadleaves, rocks);

    const layers = {
      grass: growth(grassSpots),
      tree: growth(treeSpots),
      rock: growth(rockSpots),
    };
    let growing = true;

    /** 候補の乱数がマスクの値より小さければ置く。 */
    const choose = (layer: Layer) => {
      const { spots, goal } = layers[layer];
      const density = Number(params["density"]);
      let placed = 0;
      let misplaced = 0;
      for (const [index, at] of spots.entries()) {
        const isPlaced = at.chance < maskOf(layer, at) * density;
        goal[index] = isPlaced ? 1 : 0;
        placed += isPlaced ? 1 : 0;
        misplaced += isPlaced && (at.y < 0 || at.slope > 1) ? 1 : 0;
      }
      return { placed, misplaced };
    };

    const soil = new Color("#8d7650");
    const lush = new Color("#5c7a3b");
    const shade = new Color("#23211e");
    const lit = new Color(palette.lime);
    const nodes: Record<Layer, Spot[]> = { grass: [], tree: [], rock: [] };
    for (const layer of ["grass", "tree", "rock"] as const) {
      for (let index = 0; index < COUNT; index++) {
        nodes[layer].push(spot(layer, view.xAt(index), view.zAt(index), 0));
      }
    }
    const paintLand = (index: number, slope: number, out: Color) => {
      const shown = params["view"];
      if (shown === "grass" || shown === "tree" || shown === "rock") {
        const at = nodes[shown][index];
        out.copy(shade).lerp(lit, at ? maskOf(shown, at) : 0);
        return 0;
      }
      const at = nodes.grass[index];
      out.copy(soil).lerp(lush, at ? maskOf("grass", at) : 0);
      const high = heights[index] ?? 0;
      return smoothstep(0.75, 1.2, slope) * smoothstep(0.03, 0.12, high);
    };

    const refresh = () => {
      const counts = {
        grass: choose("grass"),
        tree: choose("tree"),
        rock: choose("rock"),
      };
      growing = true;
      view.show(heights, paintLand);
      const plants = counts.grass.placed + counts.tree.placed;
      const wrong = counts.grass.misplaced + counts.tree.misplaced;
      context.readout("草", counts.grass.placed.toLocaleString("ja-JP"));
      context.readout("木", counts.tree.placed.toLocaleString("ja-JP"));
      context.readout("岩", counts.rock.placed.toLocaleString("ja-JP"));
      context.readout(
        "水の中か崖にある草木",
        plants === 0 ? "—" : `${((wrong / plants) * 100).toFixed(1)}%`
      );
    };

    /** 候補の伸び具合を、向かう先へ step の割合だけ近づける。残った差の最大を返す。 */
    const stretch = (step: number) => {
      let farthest = 0;
      for (const { now, goal } of Object.values(layers)) {
        for (const [index, target] of goal.entries()) {
          const gap = target - (now[index] ?? 0);
          farthest = Math.max(farthest, Math.abs(gap));
          now[index] = (now[index] ?? 0) + gap * step;
        }
      }
      return farthest;
    };
    const root = new Vector3();
    /** 木か岩を 1 つ置く。size は伸び具合。 */
    const plantAt = (
      isRock: boolean,
      at: Spot,
      index: number,
      size: number
    ) => {
      const wild = hash2(index, 3);
      // 高い所ほど針葉樹にする
      const isConifer = at.y + wild * 0.5 > 0.75;
      const field = isConifer ? conifers : broadleaves;
      const tall = isRock ? 0.07 + 0.12 * wild ** 2 : 0.24 + 0.14 * wild;
      (isRock ? rocks : field).plant(
        root.set(at.x, at.y - 0.012, at.z),
        tall * size,
        wild * TAU * 7,
        0.85 + 0.3 * hash2(index, 8)
      );
    };
    const advance = (dt: number) => {
      growing = stretch(1 - Math.exp(-6 * dt)) > 0.01;
      grass.grow((index) => layers.grass.now[index] ?? 0);
      for (const field of [conifers, broadleaves, rocks]) {
        field.restart();
      }
      for (const layer of ["tree", "rock"] as const) {
        const { spots, now } = layers[layer];
        for (const [index, at] of spots.entries()) {
          const size = now[index] ?? 0;
          if (size >= 0.03) {
            plantAt(layer === "rock", at, index, size);
          }
        }
      }
      for (const field of [conifers, broadleaves, rocks]) {
        field.commit();
      }
    };

    // 地形の上から始めたドラッグは、視点を回さずに塗る
    const pad = new Mesh(
      new PlaneGeometry(WIDTH, LENGTH).rotateX(-Math.PI / 2),
      new MeshBasicMaterial({ visible: false })
    );
    pad.position.y = 0.3;
    scene.add(pad);
    const home = pad.position.clone();
    context.draggable(pad, { clamp: (position) => position.copy(home) });
    const ring = polyline([], palette.ink, { width: 2 });
    view.overlay.add(ring);
    const over = new Vector3();
    /** ブラシの中心。地形の外なら null。 */
    const brushAt = (): Point | null => {
      const hit = context.pointerOnPlane({ origin: [0, 0.3, 0] }, over);
      const node = hit ? view.nodeUnder(heights, hit) : -1;
      return node < 0 ? null : { x: view.xAt(node), z: view.zAt(node) };
    };
    const drawRing = (center: Point | null) => {
      ring.visible = center !== null;
      if (!center) {
        return;
      }
      ring.setPoints(
        Array.from({ length: 49 }, (_, step) => {
          const angle = (step / 48) * TAU;
          const x = clamp(
            center.x + Math.cos(angle) * BRUSH,
            -WIDTH / 2,
            WIDTH / 2
          );
          const z = clamp(
            center.z + Math.sin(angle) * BRUSH,
            -LENGTH / 2,
            LENGTH / 2
          );
          return new Vector3(x, Math.max(0, landAt(x, z)) + 0.03, z);
        })
      );
    };
    /** 線分 from〜to に沿って塗る。速く動かしても、塗り残しができない。 */
    const paintAlong = (from: Point, to: Point, dt: number) => {
      const { brush } = params;
      const targets =
        brush === "erase"
          ? [painted.grass, painted.tree]
          : [brush === "tree" ? painted.tree : painted.grass];
      const amount = (brush === "erase" ? -9 : 9) * dt;
      const stepX = to.x - from.x;
      const stepZ = to.z - from.z;
      const span = stepX * stepX + stepZ * stepZ;
      for (let index = 0; index < COUNT; index++) {
        const x = view.xAt(index) - from.x;
        const z = view.zAt(index) - from.z;
        const along = span > 0 ? clamp((x * stepX + z * stepZ) / span) : 0;
        const away = Math.hypot(x - stepX * along, z - stepZ * along);
        if (away >= BRUSH) {
          continue;
        }
        const soft = 1 - smoothstep(0.5, 1, away / BRUSH);
        for (const target of targets) {
          target[index] = clamp((target[index] ?? 0) + amount * soft, -1, 1);
        }
      }
      refresh();
    };
    /** 塗っているあいだの、直前のブラシの中心。 */
    let last: Point | null = null;

    refresh();
    // 開いたときは、伸びきった所から見せる
    for (const { now, goal } of Object.values(layers)) {
      now.set(goal);
    }
    advance(0);

    return {
      action(key) {
        if (key === "clear") {
          painted.grass.fill(0);
          painted.tree.fill(0);
          refresh();
        }
      },
      change(key) {
        if (key !== "brush") {
          refresh();
        }
      },
      update({ time, dt }) {
        view.advance(dt);
        wind.uTime.value = time;
        wind.uTravel.value += dt * 1.6;
        const center = params["mode"] === "mask" ? brushAt() : null;
        drawRing(center);
        if (center && pointer.down && dt > 0) {
          paintAlong(last ?? center, center, dt);
          last = center;
        } else if (!pointer.down) {
          last = null;
        }
        if (growing) {
          advance(dt);
        }
        context.caption(describe(params));
      },
    };
  },
};
