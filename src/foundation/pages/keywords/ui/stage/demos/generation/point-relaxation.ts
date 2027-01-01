import {
  BoxGeometry,
  BufferAttribute,
  BufferGeometry,
  Color,
  DynamicDrawUsage,
  InstancedMesh,
  Matrix4,
  Mesh,
  MeshBasicMaterial,
  MeshStandardMaterial,
  SphereGeometry,
  Vector3,
} from "three";
import { limbField } from "../../branches";
import { plantField } from "../../flora";
import {
  clamp,
  fbm2,
  hash2,
  mix,
  palette,
  rng,
  smoothstep,
  standard,
  TAU,
} from "../../kit";
import type { DemoModule } from "../../types";
import { massOf, voronoiCells } from "../../voronoi2d";
import type { Cell, Site } from "../../voronoi2d";
import { hudGraph } from "../../widgets";

const WIDTH = 13;
const DEPTH = 6.2;
const MOST_POINTS = 260;
const MOST_ROUNDS = 30;
/** 板の厚みと、板どうしのすき間（m）。 */
const THICKNESS = 0.12;
const GAP = 0.035;

const evenly = () => 1;
/** まん中ほど大きい重み。 */
const towardMiddle = (x: number, z: number) =>
  1 + 12 * Math.exp(-((x / 2.2) ** 2) - (z / 1.4) ** 2);
const HEAVIEST = 13;

/** 1 回ごとの記録。点の位置・重心と、そろい具合。 */
type Round = {
  sites: Site[];
  centers: Site[];
  /** いちばん近い 2 点の距離。同じ数の点を蜂の巣状に並べたときの間隔を 1 とする。 */
  spacing: number;
  /** なわばりの広さの標準偏差 ÷ 平均。 */
  spread: number;
};

function measure(
  sites: Site[],
  density: (x: number, z: number) => number
): Round {
  const masses = voronoiCells(sites, WIDTH, DEPTH).map((cell) =>
    massOf(cell, density)
  );
  const mean = (WIDTH * DEPTH) / sites.length;
  const variance =
    masses.reduce((sum, { area }) => sum + (area - mean) ** 2, 0) /
    sites.length;
  let nearest = Number.POSITIVE_INFINITY;
  for (const [index, a] of sites.entries()) {
    for (const b of sites.slice(index + 1)) {
      nearest = Math.min(nearest, (a.x - b.x) ** 2 + (a.z - b.z) ** 2);
    }
  }
  const honeycomb = Math.sqrt((2 * mean) / Math.sqrt(3));
  return {
    sites,
    centers: masses.map(({ center }) => center),
    spacing: Math.sqrt(nearest) / honeycomb,
    spread: Math.sqrt(variance) / mean,
  };
}

/** 格子に並べたときの、index 番目の点の位置（0〜1）。行ごとの数の差を 1 個までにする。 */
function gridSpot(index: number, count: number) {
  const rows = Math.round(Math.sqrt((count * DEPTH) / WIDTH));
  const row = Math.floor(((index + 0.5) / count) * rows);
  const first = Math.ceil((row * count) / rows - 0.5);
  const next = Math.ceil(((row + 1) * count) / rows - 0.5);
  return {
    x: (index - first + 0.5) / (next - first),
    z: (row + 0.5) / rows,
  };
}

/** 重みに比例した確率で選んだ 1 点。 */
function weightedSpot(
  density: (x: number, z: number) => number,
  random: () => number
): Site {
  for (;;) {
    const x = (random() - 0.5) * WIDTH;
    const z = (random() - 0.5) * DEPTH;
    if (density === evenly || random() * HEAVIEST < density(x, z)) {
      return { x, z };
    }
  }
}

/** 最初の並び。集める所があるときは、その重みに比例した確率で点を採る。 */
function scatter(
  start: string,
  count: number,
  density: (x: number, z: number) => number,
  random: () => number
): Site[] {
  return Array.from({ length: count }, (_, index) => {
    if (start === "cluster") {
      const angle = random() * TAU;
      const radius = random() ** 0.8 * 1.5;
      return {
        x: -3 + Math.cos(angle) * radius,
        z: -0.3 + Math.sin(angle) * radius * 0.8,
      };
    }
    if (start === "grid") {
      const { x, z } = gridSpot(index, count);
      return {
        x: (x - 0.5) * WIDTH + (random() - 0.5) * 0.35,
        z: (z - 0.5) * DEPTH + (random() - 0.5) * 0.35,
      };
    }
    return weightedSpot(density, random);
  });
}

/** なわばりを 1 枚ずつの板にして、まとめて描く。 */
function plates() {
  // 角の数は平均で 6 に届かない。外周の角の分も入れて、余裕を持たせる
  const capacity = (MOST_POINTS * 6 + 80) * 9;
  const geometry = new BufferGeometry();
  const attribute = () =>
    new BufferAttribute(new Float32Array(capacity * 3), 3).setUsage(
      DynamicDrawUsage
    );
  const position = attribute();
  const normal = attribute();
  const color = attribute();
  geometry.setAttribute("position", position);
  geometry.setAttribute("normal", normal);
  geometry.setAttribute("color", color);
  const mesh = new Mesh(
    geometry,
    new MeshStandardMaterial({ vertexColors: true, roughness: 0.8 })
  );
  mesh.receiveShadow = true;
  mesh.castShadow = true;
  mesh.frustumCulled = false;

  const narrow = new Color(palette.sky);
  const middle = new Color("#7d766b");
  const broad = new Color(palette.amber);
  const top = new Color();
  const side = new Color();
  let count = 0;
  const corner = (
    x: number,
    y: number,
    z: number,
    facing: readonly [number, number, number],
    tint: Color
  ) => {
    if (count >= capacity) {
      return;
    }
    position.setXYZ(count, x, y, z);
    normal.setXYZ(count, ...facing);
    color.setXYZ(count, tint.r, tint.g, tint.b);
    count++;
  };

  const lay = (cell: Cell, site: Site) => {
    // 広さが平均の 1/2 倍なら水色、2 倍なら黄色に近づける
    const { area } = massOf(cell, evenly);
    const size = Math.log2((area * mesh.userData["count"]) / (WIDTH * DEPTH));
    const shade = clamp(size, -1, 1);
    top.copy(middle).lerp(shade < 0 ? narrow : broad, Math.abs(shade) * 0.85);
    side.copy(top).multiplyScalar(0.45);
    const inset = (at: number): [number, number] => {
      const x = cell[at % cell.length] ?? 0;
      const z = cell[(at + 1) % cell.length] ?? 0;
      const reach = Math.hypot(x - site.x, z - site.z) || 1;
      const keep = Math.max(0, 1 - GAP / reach);
      return [site.x + (x - site.x) * keep, site.z + (z - site.z) * keep];
    };
    for (let at = 0; at < cell.length; at += 2) {
      const [ax, az] = inset(at);
      const [bx, bz] = inset(at + 2);
      const upward = [0, 1, 0] as const;
      corner(site.x, THICKNESS, site.z, upward, top);
      corner(bx, THICKNESS, bz, upward, top);
      corner(ax, THICKNESS, az, upward, top);
      const length = Math.hypot(bx - ax, bz - az) || 1;
      const out = [(bz - az) / length, 0, (ax - bx) / length] as const;
      corner(ax, THICKNESS, az, out, side);
      corner(bx, THICKNESS, bz, out, side);
      corner(bx, 0, bz, out, side);
      corner(ax, THICKNESS, az, out, side);
      corner(bx, 0, bz, out, side);
      corner(ax, 0, az, out, side);
    }
  };

  return Object.assign(mesh, {
    show(sites: readonly Site[]) {
      count = 0;
      mesh.userData["count"] = sites.length;
      for (const [index, cell] of voronoiCells(sites, WIDTH, DEPTH).entries()) {
        lay(cell, sites[index] ?? { x: 0, z: 0 });
      }
      for (const buffer of [position, normal, color]) {
        buffer.needsUpdate = true;
      }
      geometry.setDrawRange(0, count);
    },
  });
}

/** 森を見せるときの地面。草の濃さにむらを付ける。 */
function meadow() {
  const geometry = new BoxGeometry(WIDTH, THICKNESS, DEPTH, 78, 1, 38);
  geometry.translate(0, THICKNESS / 2, 0);
  const position = geometry.getAttribute("position");
  const colors = new Float32Array(position.count * 3);
  const grass = new Color("#51683a");
  const dry = new Color("#8b8a52");
  const tint = new Color();
  for (let index = 0; index < position.count; index++) {
    const x = position.getX(index);
    const z = position.getZ(index);
    const patch = fbm2(x * 0.55 + 7, z * 0.55, 4) * 0.5 + 0.5;
    tint.copy(grass).lerp(dry, smoothstep(0.35, 0.8, patch));
    tint.multiplyScalar(0.85 + hash2(index, 3) * 0.2);
    tint.toArray(colors, index * 3);
  }
  geometry.setAttribute("color", new BufferAttribute(colors, 3));
  const mesh = new Mesh(
    geometry,
    new MeshStandardMaterial({ vertexColors: true, roughness: 1 })
  );
  mesh.receiveShadow = true;
  return mesh;
}

export const demo: DemoModule = {
  alt: "長方形の土地に散らばった点を、なわばり（いちばん近い点の範囲）の重心へ動かすことをくり返して、間隔をそろえるデモ。なわばりは 1 枚ずつの板で、平均より狭いものは水色、広いものは黄色になる。くり返すと色の差が消え、同じ点に木を植えた森でも、重なりとすき間が減る。",
  camera: { position: [0, 11.8, 8.6], target: [0, 0, 1.9], fov: 35 },
  controls: [
    {
      type: "range",
      key: "rounds",
      label: "くり返す回数",
      min: 0,
      max: MOST_ROUNDS,
      step: 1,
      value: 5,
    },
    {
      type: "select",
      key: "look",
      label: "見せ方",
      value: "cells",
      options: [
        { value: "cells", label: "なわばり（色は広さ）" },
        { value: "forest", label: "森（点に木を植える）" },
      ],
    },
    {
      type: "select",
      key: "start",
      label: "最初の並び",
      value: "random",
      options: [
        { value: "random", label: "でたらめ" },
        { value: "cluster", label: "かたまり" },
        { value: "grid", label: "格子（少しずらす）" },
      ],
    },
    {
      type: "select",
      key: "focus",
      label: "点を集める所",
      value: "none",
      when: { key: "start", is: ["random"] },
      options: [
        { value: "none", label: "なし" },
        { value: "middle", label: "まん中" },
      ],
    },
    {
      type: "range",
      key: "count",
      label: "点の数",
      min: 20,
      max: 240,
      step: 10,
      value: 90,
    },
    {
      type: "range",
      key: "rate",
      label: "重心へ動かす割合",
      min: 0.2,
      max: 1.8,
      step: 0.1,
      value: 1,
    },
    { type: "button", key: "reseed", label: "別の並びで始める" },
  ],
  legend: [
    { color: palette.sky, label: "なわばりが狭い" },
    { color: palette.amber, label: "なわばりが広い" },
    { color: palette.coral, label: "なわばりの重心までの移動" },
  ],
  hint: "クリックした所に、点を 1 つ足します。",
  setup(context) {
    const { scene, params } = context;
    const board = plates();
    const ground = meadow();
    const dots = new InstancedMesh(
      new SphereGeometry(1, 16, 12),
      standard(palette.ink, { roughness: 0.5 }),
      MOST_POINTS
    );
    dots.frustumCulled = false;
    dots.castShadow = true;
    const moves = limbField(MOST_POINTS, new MeshBasicMaterial());
    moves.castShadow = false;
    const trees = [
      plantField("broadleaf", MOST_POINTS),
      plantField("conifer", MOST_POINTS),
    ];
    scene.add(board, ground, dots, moves, ...trees);
    const graph = hudGraph(context, {
      title: "くり返した回数と、そろい具合",
      max: 1.2,
      xMax: MOST_ROUNDS,
      xLabel: "回数",
      samples: MOST_ROUNDS,
    });

    let seed = 1;
    let rounds: Round[] = [];
    /** いま見せている回数。小数は、次の回への途中。 */
    let shown = 0;
    let isStale = true;

    const isFocused = () =>
      params["focus"] === "middle" && params["start"] === "random";
    const density = () => (isFocused() ? towardMiddle : evenly);

    const begin = (sites: Site[]) => {
      rounds = [measure(sites, density())];
      shown = 0;
      isStale = true;
    };
    const restart = () => {
      const count = Number(params["count"]);
      const start = String(params["start"]);
      begin(scatter(start, count, density(), rng(seed)));
    };

    /** 最後の回の点を重心へ動かして、次の回の記録を足す。 */
    const extend = () => {
      const last = rounds.at(-1);
      if (!last || rounds.length > MOST_ROUNDS) {
        return;
      }
      const rate = Number(params["rate"]);
      const sites = last.sites.map((site, index) => {
        const center = last.centers[index] ?? site;
        return {
          x: clamp(mix(site.x, center.x, rate), -WIDTH / 2, WIDTH / 2),
          z: clamp(mix(site.z, center.z, rate), -DEPTH / 2, DEPTH / 2),
        };
      });
      rounds.push(measure(sites, density()));
    };

    const drawGraph = () => {
      const at = (t: number) =>
        rounds[Math.min(Math.round(t), rounds.length - 1)];
      graph.setSeries([
        {
          color: palette.cyan,
          label: "最短の間隔（蜂の巣 = 1）",
          fn: (t) => at(t)?.spacing ?? 0,
        },
        {
          color: palette.coral,
          label: "広さのばらつき",
          fn: (t) => at(t)?.spread ?? 0,
        },
      ]);
    };

    const matrix = new Matrix4();
    const color = new Color(palette.coral);
    const from = new Vector3();
    const to = new Vector3();
    const drawDots = (sites: readonly Site[], centers: readonly Site[]) => {
      const radius = 0.075;
      for (const [index, { x, z }] of sites.entries()) {
        matrix.makeScale(radius, radius, radius);
        matrix.setPosition(x, THICKNESS + radius * 0.6, z);
        dots.setMatrixAt(index, matrix);
        const center = centers[index] ?? { x, z };
        const isClose = Math.hypot(center.x - x, center.z - z) < 0.03;
        moves.set(index, {
          from: from.set(x, THICKNESS + 0.03, z),
          to: to.set(center.x, THICKNESS + 0.03, center.z),
          fromRadius: isClose ? 0 : 0.014,
          toRadius: isClose ? 0 : 0.045,
          color,
        });
      }
      dots.count = sites.length;
      dots.instanceMatrix.needsUpdate = true;
      moves.commit();
      moves.show(sites.length);
    };

    const plantTrees = (sites: readonly Site[]) => {
      const usual = Math.min(1, Math.sqrt((WIDTH * DEPTH) / sites.length));
      for (const field of trees) {
        field.restart();
      }
      for (const [index, { x, z }] of sites.entries()) {
        const field = trees[hash2(index, 5) < 0.6 ? 0 : 1];
        field?.plant(
          from.set(x, THICKNESS, z),
          usual * (1 + hash2(index, 8) * 0.35),
          hash2(index, 2) * TAU,
          0.8 + hash2(index, 9) * 0.35
        );
      }
      for (const field of trees) {
        field.commit();
      }
    };

    /** 回と回の間は、矢印を見せてから、点を次の位置へ動かす。 */
    const draw = () => {
      const index = Math.min(Math.floor(shown), rounds.length - 1);
      const now = rounds[index];
      const next = rounds[index + 1] ?? now;
      if (!now || !next) {
        return;
      }
      const part = smoothstep(0.35, 1, shown - index);
      const sites = now.sites.map((site, at) => ({
        x: mix(site.x, next.sites[at]?.x ?? site.x, part),
        z: mix(site.z, next.sites[at]?.z ?? site.z, part),
      }));
      const isForest = params["look"] === "forest";
      board.visible = !isForest;
      dots.visible = !isForest;
      moves.visible = !isForest;
      ground.visible = isForest;
      for (const field of trees) {
        field.visible = isForest;
      }
      if (isForest) {
        plantTrees(sites);
      } else {
        board.show(sites);
        drawDots(sites, now.centers);
      }
    };

    const describe = (index: number) => {
      const isEarly = index === 0;
      if (params["look"] === "forest") {
        return isEarly
          ? "でたらめに選んだ点へ木を植えると、幹がくっつく所と、木のない大きなすき間が同時にできる。"
          : `点を ${index} 回動かしてから植えた森。木どうしの重なりとすき間が減り、並び方の不規則さは残る。`;
      }
      if (isFocused()) {
        return "まん中ほど重くした重心へ動かす。まん中のなわばりは狭く、端は広いまま、近くの点どうしの間隔がそろっていく。";
      }
      if (!isEarly) {
        return `${index} 回くり返した。混んだ所の点は外へ、すき間のそばの点はすき間へ動き、なわばりの広さの差が縮まる。`;
      }
      if (params["start"] === "cluster") {
        return "点が 1 か所に固まっている。外側の点はなわばりが外へ大きく広がるので、重心も外側にある。";
      }
      return params["start"] === "grid"
        ? "格子に並べて、少しずつずらした点。なわばりの広さは、はじめからおおよそそろっている。"
        : "でたらめに置いた点。近すぎる所と大きなすき間ができ、なわばり（いちばん近い点の範囲）の広さもばらばらになる。";
    };

    context.onPick(
      ({ x, z }) => {
        const index = Math.min(Math.round(shown), rounds.length - 1);
        const sites = rounds[index]?.sites ?? [];
        const isInside = Math.abs(x) < WIDTH / 2 && Math.abs(z) < DEPTH / 2;
        if (isInside && sites.length < MOST_POINTS) {
          begin([...sites, { x, z }]);
        }
      },
      { origin: [0, THICKNESS, 0] }
    );
    restart();

    return {
      action() {
        seed++;
        restart();
      },
      change(key) {
        isStale = true;
        if (key !== "rounds" && key !== "look") {
          restart();
        }
      },
      update({ dt }) {
        const target = Number(params["rounds"]);
        if (rounds.length <= MOST_ROUNDS) {
          extend();
          extend();
          drawGraph();
        }
        const reachable = Math.min(target, rounds.length - 1);
        if (shown !== reachable) {
          // 1 回を約 0.8 秒で見せる。残りが多いときは速める
          const pace = Math.max(1.25, Math.abs(target - shown) / 1.6);
          const step = pace * dt;
          shown =
            shown < reachable
              ? Math.min(reachable, shown + step)
              : Math.max(reachable, shown - step);
          isStale = true;
        }
        if (isStale) {
          isStale = false;
          draw();
        }
        const index = Math.round(shown);
        const round = rounds[index];
        graph.setMarker(shown);
        context.readout("くり返した回数", `${index} 回`);
        context.readout(
          "いちばん近い 2 点の間隔",
          `蜂の巣の ${Math.round((round?.spacing ?? 0) * 100)}%`
        );
        context.readout(
          "なわばりの広さのばらつき",
          `${Math.round((round?.spread ?? 0) * 100)}%`
        );
        context.caption(describe(index));
      },
    };
  },
};
