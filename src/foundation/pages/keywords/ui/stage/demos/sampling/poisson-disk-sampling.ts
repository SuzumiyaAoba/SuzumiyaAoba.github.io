import {
  BufferAttribute,
  Color,
  InstancedMesh,
  Matrix4,
  Mesh,
  MeshBasicMaterial,
  MeshStandardMaterial,
  PlaneGeometry,
  RingGeometry,
  Vector3,
} from "three";
import { plantField } from "../../flora";
import {
  TAU,
  clamp,
  fbm2,
  floorRect,
  marker,
  palette,
  pointCloud,
  rng,
  segments,
} from "../../kit";
import type { DemoModule } from "../../types";

const WIDTH = 13;
const DEPTH = 8;
const MAX = 2400;
const REJECTED = 300;
const REJECTED_SECONDS = 0.5;
/** 1 秒に試す回数がこれ以下なら、調べている範囲も描く。 */
const SLOW = 32;
/** 残ったすき間の半径が最小距離のこの倍数を超えたら、埋まらずに止まったとみなす。 */
const UNFILLED = 1.7;
/** 木の高さは、最小距離の何倍か。枝の広がりが、最小距離より少し小さくなる。 */
const TREE_HEIGHT = 1.55;

type Mode = "poisson" | "variable" | "random";
type Tree = { x: number; z: number; r: number };
/** 試した候補。from は、候補を置いた輪の中心の木。 */
type Trial = Tree & { isPlanted: boolean; from: Tree | null };

/** 場所ごとの最小距離。variable では、ノイズで 0.55〜1.7 倍に変える。 */
const spacingAt = (mode: Mode, base: number) => (x: number, z: number) => {
  if (mode !== "variable") {
    return base;
  }
  const noise = fbm2(x * 0.26 + 5, z * 0.26 - 2, 3) * 3.4;
  return base * clamp(1.05 - noise, 0.55, 1.7);
};

/** 木の場所と、周りを調べるための格子。1 つのセルに入る木は、多くても 1 本。 */
function forest(smallest: number, largest: number) {
  const cell = smallest / Math.SQRT2;
  const columns = Math.ceil(WIDTH / cell);
  const rows = Math.ceil(DEPTH / cell);
  const reach = Math.ceil(largest / cell);
  const cells = new Map<number, Tree[]>();
  const trees: Tree[] = [];
  const cellOf = (x: number, z: number) => ({
    column: Math.floor((x + WIDTH / 2) / cell),
    row: Math.floor((z + DEPTH / 2) / cell),
  });
  /** 点 (x, z) の周り range セルまでの木。 */
  const near = (x: number, z: number, range = reach) => {
    const { column, row } = cellOf(x, z);
    const found: Tree[] = [];
    for (let j = row - range; j <= row + range; j++) {
      for (let i = column - range; i <= column + range; i++) {
        if (i >= 0 && i < columns && j >= 0 && j < rows) {
          found.push(...(cells.get(j * columns + i) ?? []));
        }
      }
    }
    return found;
  };
  const gapTo = (x: number, z: number, range?: number) =>
    Math.min(
      ...near(x, z, range).map((tree) => Math.hypot(tree.x - x, tree.z - z))
    );
  /** 2 本の最小距離の平均より近い木が、周りにないか。 */
  const fits = ({ x, z, r }: Tree) =>
    Math.abs(x) <= WIDTH / 2 &&
    Math.abs(z) <= DEPTH / 2 &&
    near(x, z).every(
      (tree) => Math.hypot(tree.x - x, tree.z - z) >= (tree.r + r) / 2
    );
  const plant = (tree: Tree) => {
    const { column, row } = cellOf(tree.x, tree.z);
    const key = row * columns + column;
    cells.set(key, [...(cells.get(key) ?? []), tree]);
    trees.push(tree);
  };
  return { trees, cell, reach, cellOf, near, gapTo, fits, plant };
}

/** ブリッドソンの方法。step を呼ぶたびに、候補を 1 つ試す。 */
function bridson(
  mode: Mode,
  base: number,
  attempts: number,
  random: () => number
) {
  const spacing = spacingAt(mode, base);
  const isEven = mode !== "variable";
  const field = forest(base * (isEven ? 1 : 0.55), base * (isEven ? 1 : 1.7));
  const active: Tree[] = [];
  const add = (tree: Tree) => {
    field.plant(tree);
    active.push(tree);
  };
  const x = (random() - 0.5) * WIDTH * 0.5;
  const z = (random() - 0.5) * DEPTH * 0.5;
  add({ x, z, r: spacing(x, z) });
  let slot = 0;
  let tries = 0;
  const pickNext = () => {
    slot = Math.floor(random() * active.length);
    tries = 0;
  };
  const step = (): Trial | null => {
    const origin = active[slot];
    if (!origin || field.trees.length >= MAX) {
      return null;
    }
    const angle = random() * TAU;
    // 距離 r〜2r の輪の中で、面積に対して一様に選ぶ
    const distance = origin.r * Math.sqrt(1 + 3 * random());
    const tx = origin.x + Math.cos(angle) * distance;
    const tz = origin.z + Math.sin(angle) * distance;
    const candidate = { x: tx, z: tz, r: spacing(tx, tz) };
    tries++;
    const isPlanted = field.fits(candidate);
    if (isPlanted) {
      add(candidate);
      pickNext();
    } else if (tries >= attempts) {
      active.splice(slot, 1);
      pickNext();
    }
    return { ...candidate, isPlanted, from: origin };
  };
  return { field, active, step };
}

/** でたらめな場所に total 本を植える。 */
function scattered(base: number, total: number, random: () => number) {
  const field = forest(base, base);
  const step = (): Trial | null => {
    if (field.trees.length >= total) {
      return null;
    }
    const tree = {
      x: (random() - 0.5) * WIDTH,
      z: (random() - 0.5) * DEPTH,
      r: base,
    };
    field.plant(tree);
    return { ...tree, isPlanted: true, from: null };
  };
  return { field, active: [] as Tree[], step };
}
type Planter = ReturnType<typeof bridson>;

/** 木までの距離が最も長い場所での、その距離。 */
function widestGap({ gapTo, cell }: Planter["field"], largest: number) {
  const range = Math.ceil((largest * 4) / cell);
  let widest = 0;
  for (let j = 0; j <= 48; j++) {
    for (let i = 0; i <= 78; i++) {
      const gap = gapTo((i / 78 - 0.5) * WIDTH, (j / 48 - 0.5) * DEPTH, range);
      widest = Math.max(widest, Number.isFinite(gap) ? gap : 0);
    }
  }
  return widest;
}

const OPEN = new Color("#7f8f4e");
const DENSE = new Color("#46632f");

function groundMesh() {
  const geometry = new PlaneGeometry(WIDTH + 0.7, DEPTH + 0.7, 78, 48).rotateX(
    -Math.PI / 2
  );
  const position = geometry.getAttribute("position");
  const colors = new BufferAttribute(new Float32Array(position.count * 3), 3);
  geometry.setAttribute("color", colors);
  const mesh = new Mesh(
    geometry,
    new MeshStandardMaterial({ vertexColors: true, roughness: 1 })
  );
  mesh.receiveShadow = true;
  const tint = new Color();
  /** 最小距離の短い所ほど、濃い緑にする。 */
  const paint = (mode: Mode) => {
    const spacing = spacingAt(mode, 1);
    for (let index = 0; index < position.count; index++) {
      const x = position.getX(index);
      const z = position.getZ(index);
      const shade = 0.94 + fbm2(x * 1.7, z * 1.7, 3) * 0.35;
      const openness =
        mode === "variable" ? (spacing(x, z) - 0.55) / 1.15 : 0.6;
      tint.lerpColors(DENSE, OPEN, openness).multiplyScalar(shade);
      tint.toArray(colors.array, index * 3);
    }
    colors.needsUpdate = true;
  };
  return Object.assign(mesh, { paint });
}

const isMode = (value: unknown): value is Mode =>
  value === "poisson" || value === "variable" || value === "random";

export const demo: DemoModule = {
  alt: "どの 2 本も決めた距離より近づかないように、木を植えていくポアソンディスクサンプリングのデモ。植えた木の周りの輪の中に候補を置き、近すぎる木がなければ植え、近すぎれば捨てる。決めた回数だけ試しても置けない木は、もう調べない。これをくり返すと、重なりも広いすき間もない林になる。でたらめに同じ本数を植えると、重なる木と広い空き地ができる。最小距離を場所ごとに変えると、密な所とまばらな所を作れる。",
  camera: { position: [0, 9.4, 9.8], target: [0, 0, 0.55], fov: 38 },
  controls: [
    {
      type: "select",
      key: "mode",
      label: "植え方",
      value: "poisson",
      options: [
        { value: "poisson", label: "ポアソンディスク" },
        { value: "variable", label: "場所ごとに距離を変える" },
        { value: "random", label: "でたらめ" },
      ],
    },
    {
      type: "range",
      key: "radius",
      label: "最小距離（m）",
      min: 0.4,
      max: 1.2,
      step: 0.05,
      value: 0.6,
    },
    {
      type: "range",
      key: "attempts",
      label: "1 本の周りで試す回数 k",
      min: 1,
      max: 30,
      step: 1,
      value: 20,
      when: { key: "mode", is: ["poisson", "variable"] },
    },
    {
      type: "range",
      key: "speed",
      label: "1 秒に試す回数",
      min: 2,
      max: 12,
      step: 1,
      value: 10,
      format: (value) => String(2 ** value),
    },
    {
      type: "toggle",
      key: "discs",
      label: "近寄れない範囲を表示",
      value: true,
    },
  ],
  legend: [
    {
      color: palette.amber,
      label: "まだ周りを調べる木",
      when: [{ key: "mode", is: ["poisson", "variable"] }],
    },
    {
      color: palette.sky,
      label: "調べ終えた木（円の半径は最小距離の半分）",
      when: [{ key: "discs", is: [true] }],
    },
    {
      color: palette.coral,
      label: "近すぎて捨てた候補",
      when: [{ key: "mode", is: ["poisson", "variable"] }],
    },
  ],
  setup(context) {
    const { scene, params } = context;
    const ground = groundMesh();
    const trees = plantField("conifer", MAX);
    const discs = new InstancedMesh(
      new RingGeometry(0.9, 1, 40).rotateX(-Math.PI / 2),
      new MeshBasicMaterial({
        transparent: true,
        opacity: 0.75,
        depthWrite: false,
        toneMapped: false,
      }),
      MAX
    );
    discs.frustumCulled = false;
    const crosses = pointCloud(REJECTED, { size: 15, color: palette.coral });
    crosses.position.y = 0.05;
    const search = segments([], palette.amber, { width: 2 });
    const cells = segments([], palette.ink, { width: 1.6, opacity: 0.8 });
    const blocked = segments([], palette.coral, { width: 3 });
    const candidate = marker(palette.ink, 0.11);
    scene.add(ground, trees, discs, crosses, search, cells, blocked, candidate);

    let planter: Planter = scattered(1, 0, rng(1));
    let mode: Mode = "poisson";
    let settings = "";
    let drawn = 0;
    let budget = 0;
    let isDone = false;
    const isPlanting = () => !isDone;
    let widest = 0;
    let nearest = Number.POSITIVE_INFINITY;
    let rejected: { x: number; z: number; age: number }[] = [];
    const at = new Vector3();
    const matrix = new Matrix4();
    const tint = new Color();

    const restart = () => {
      const base = Number(params["radius"]);
      const attempts = Number(params["attempts"]);
      if (mode === "random") {
        // 最小距離を守ったときと同じ本数にそろえる
        const same = bridson("poisson", base, 20, rng(4));
        while (same.step()) {
          // 置けなくなるまで進める
        }
        planter = scattered(base, same.field.trees.length, rng(9));
      } else {
        planter = bridson(mode, base, attempts, rng(4));
      }
      ground.paint(mode);
      trees.restart();
      drawn = 0;
      budget = 0;
      isDone = false;
      nearest = Number.POSITIVE_INFINITY;
      rejected = [];
    };

    /** 増えた木だけを足す。 */
    const drawTrees = () => {
      const { trees: planted } = planter.field;
      if (drawn === planted.length) {
        return;
      }
      for (const { x, z, r } of planted.slice(drawn)) {
        const turn = (x * 12.9 + z * 78.2) % TAU;
        trees.plant(
          at.set(x, 0, z),
          r * TREE_HEIGHT,
          turn,
          0.9 + (turn % 0.25)
        );
      }
      drawn = planted.length;
      trees.commit();
    };
    const drawDiscs = () => {
      const { trees: planted } = planter.field;
      const active = new Set(planter.active);
      for (const [index, tree] of planted.entries()) {
        matrix.makeScale(tree.r / 2, 1, tree.r / 2);
        matrix.setPosition(tree.x, 0.02, tree.z);
        discs.setMatrixAt(index, matrix);
        discs.setColorAt(
          index,
          tint.set(active.has(tree) ? palette.amber : palette.sky)
        );
      }
      discs.count = params["discs"] === true ? planted.length : 0;
      discs.instanceMatrix.needsUpdate = true;
      if (discs.instanceColor) {
        discs.instanceColor.needsUpdate = true;
      }
    };
    /** 候補を置く輪と、近さを調べるセルの範囲。近すぎる木があれば、線で結ぶ。 */
    const drawSearch = (trial: Trial | null) => {
      const origin = trial?.from;
      const isShown =
        trial !== null &&
        Boolean(origin) &&
        2 ** Number(params["speed"]) <= SLOW;
      search.visible = isShown;
      cells.visible = isShown;
      candidate.visible = isShown;
      blocked.visible = isShown && !trial.isPlanted;
      if (!(isShown && origin)) {
        return;
      }
      const height = 0.16;
      candidate.position.set(trial.x, height, trial.z);
      candidate.material.color.set(
        trial.isPlanted ? palette.lime : palette.coral
      );
      candidate.material.emissive.copy(candidate.material.color);
      blocked.setPoints(
        planter.field
          .near(trial.x, trial.z)
          .flatMap((tree) =>
            Math.hypot(tree.x - trial.x, tree.z - trial.z) <
            (tree.r + trial.r) / 2
              ? [
                  candidate.position.clone(),
                  new Vector3(tree.x, height, tree.z),
                ]
              : []
          )
      );
      search.setPoints(
        [origin.r, origin.r * 2].flatMap((radius) =>
          Array.from({ length: 64 }, (_, step) => [step, step + 1])
            .flat()
            .map(
              (step) =>
                new Vector3(
                  origin.x + Math.cos((step / 64) * TAU) * radius,
                  0.04,
                  origin.z + Math.sin((step / 64) * TAU) * radius
                )
            )
        )
      );
      const { cell, reach, cellOf } = planter.field;
      const { column, row } = cellOf(trial.x, trial.z);
      cells.setPoints(
        floorRect(
          {
            left: (column - reach) * cell - WIDTH / 2,
            right: (column + reach + 1) * cell - WIDTH / 2,
            back: (row - reach) * cell - DEPTH / 2,
            front: (row + reach + 1) * cell - DEPTH / 2,
          },
          0.045
        )
      );
    };
    const drawRejected = (dt: number) => {
      for (const point of rejected) {
        point.age += dt;
      }
      rejected = rejected
        .filter(({ age }) => age < REJECTED_SECONDS)
        .slice(-REJECTED);
      for (const [index, { x, z }] of rejected.entries()) {
        crosses.positions.set([x, 0, z], index * 3);
      }
      crosses.geometry.setDrawRange(0, rejected.length);
      crosses.commit();
    };

    /** 候補を 1 つ試し、いちばん近い 2 本の距離も更新する。 */
    const advance = () => {
      const trial = planter.step();
      if (!trial) {
        isDone = true;
        widest = widestGap(planter.field, Number(params["radius"]));
        context.readout("最も広いすき間の半径", `${widest.toFixed(2)} m`);
        return null;
      }
      if (!trial.isPlanted) {
        const isInside =
          Math.abs(trial.x) <= WIDTH / 2 && Math.abs(trial.z) <= DEPTH / 2;
        if (isInside) {
          rejected.push({ x: trial.x, z: trial.z, age: 0 });
        }
        return trial;
      }
      for (const tree of planter.field.trees.slice(0, -1)) {
        nearest = Math.min(
          nearest,
          Math.hypot(tree.x - trial.x, tree.z - trial.z)
        );
      }
      return trial;
    };

    const describe = () => {
      if (mode === "random") {
        return "何も調べずに、同じ本数を植えた。重なって生える木と、広い空き地ができる。";
      }
      if (mode === "variable") {
        return "最小距離を場所ごとに変えた。距離の短い所は密な林に、長い所はまばらな林になる。";
      }
      if (!isDone) {
        return "黄色の輪の木から最小距離の 1〜2 倍の所に候補を置き、近すぎる木がなければ植える。";
      }
      return widest > UNFILLED * Number(params["radius"])
        ? "試す回数が少ないので、まだ植えられる場所を見つけられないまま、すき間を残して止まった。"
        : "周りに候補を置ける木がなくなった。最小距離を守ったまま、林が埋まっている。";
    };

    return {
      update({ dt }) {
        const next = params["mode"];
        const now = [next, params["radius"], params["attempts"]].join("|");
        if (now !== settings && isMode(next)) {
          settings = now;
          mode = next;
          restart();
          context.readout("最も広いすき間の半径", "");
        }
        let last: Trial | null = null;
        budget = isDone ? 0 : budget + dt * 2 ** Number(params["speed"]);
        while (budget >= 1 && isPlanting()) {
          budget -= 1;
          last = advance() ?? last;
        }
        drawTrees();
        drawDiscs();
        drawRejected(dt);
        if (last || isDone) {
          drawSearch(last);
        }
        context.readout("木の本数", String(planter.field.trees.length));
        context.readout(
          "最も近い 2 本の距離",
          Number.isFinite(nearest) ? `${nearest.toFixed(2)} m` : "—"
        );
        context.caption(describe());
      },
      dispose() {
        trees.dispose();
        discs.dispose();
      },
    };
  },
};
