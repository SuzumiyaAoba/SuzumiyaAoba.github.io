import { Color, Vector3 } from "three";
import { plantField } from "../../flora";
import type { PlantKind } from "../../flora";
import { landAndWater } from "../../land-and-water";
import {
  clamp,
  fbm2,
  marker,
  mix,
  palette,
  rng,
  segments,
  smoothstep,
  TAU,
} from "../../kit";
import type { DemoModule, DemoParams } from "../../types";
import { hudCanvas } from "../../widgets";

const WIDTH = 10;
const LENGTH = 6.4;
const COLUMNS = 201;
const ROWS = 129;
const COUNT = COLUMNS * ROWS;
/** 標高は海面を 0 とし、1 を何 m に見せるかで高さに直す。 */
const HEIGHT = 2.5;
const DEPTH = 0.75;
const PLANTS = 1400;
const CANDIDATES = 5200;
const CHART = { width: 432, height: 216 };

type Biome = {
  name: string;
  color: Color;
  /** 植物と、候補の点に植える確率、高さ（m）。 */
  plants: readonly (readonly [PlantKind, number, number])[];
};

const biome = (
  name: string,
  color: string,
  plants: Biome["plants"] = []
): Biome => ({ name, color: new Color(color), plants });

const snow = biome("雪原", "#eef2f5");
const tundra = biome("ツンドラ", "#99957a", [
  ["shrub", 0.1, 0.05],
  ["rock", 0.08, 0.07],
]);
const taiga = biome("針葉樹林", "#56745a", [["conifer", 0.85, 0.25]]);
const grassland = biome("草原", "#a3b35c", [
  ["broadleaf", 0.03, 0.17],
  ["shrub", 0.05, 0.05],
]);
const forest = biome("落葉樹林", "#6b8f48", [["broadleaf", 0.7, 0.22]]);
const swamp = biome("湿地", "#5a7159", [
  ["shrub", 0.3, 0.08],
  ["broadleaf", 0.12, 0.18],
]);
const desert = biome("砂漠", "#dcbc7a", [
  ["cactus", 0.05, 0.16],
  ["rock", 0.05, 0.07],
]);
const savanna = biome("サバンナ", "#bfa650", [
  ["acacia", 0.13, 0.22],
  ["shrub", 0.05, 0.05],
]);
const rainforest = biome("熱帯雨林", "#3a7a42", [["jungle", 0.95, 0.27]]);
const beach = biome("砂浜", "#d8c897");

/** 気温の低い順に、湿度の低い順に並べた表。limit は、その行や列の上限。 */
const TABLE: readonly {
  limit: number;
  cells: readonly { limit: number; biome: Biome }[];
}[] = [
  { limit: 0.16, cells: [{ limit: 1, biome: snow }] },
  {
    limit: 0.38,
    cells: [
      { limit: 0.36, biome: tundra },
      { limit: 1, biome: taiga },
    ],
  },
  {
    limit: 0.66,
    cells: [
      { limit: 0.34, biome: grassland },
      { limit: 0.7, biome: forest },
      { limit: 1, biome: swamp },
    ],
  },
  {
    limit: 1,
    cells: [
      { limit: 0.32, biome: desert },
      { limit: 0.6, biome: savanna },
      { limit: 1, biome: rainforest },
    ],
  },
];

const pick = <Item extends { limit: number }>(
  items: readonly Item[],
  value: number
) => items.find((item) => value < item.limit) ?? items.at(-1);

const lookup = (temperature: number, moisture: number): Biome =>
  pick(pick(TABLE, temperature)?.cells ?? [], moisture)?.biome ?? snow;

/** 比べるための、標高だけの決め方。 */
const byHeight = (level: number): Biome => {
  if (level < 0.24) {
    return forest;
  }
  return level < 0.4 ? taiga : snow;
};

/** 境目を混ぜるときに、気温と湿度をずらして調べる幅。 */
const BLUR = [
  [0, 0],
  [0.025, 0.012],
  [-0.012, 0.03],
  [-0.025, -0.012],
  [0.012, -0.03],
] as const;

const uAt = (index: number) => ((index % COLUMNS) / (COLUMNS - 1)) * 2 - 1;
const vAt = (index: number) =>
  (Math.floor(index / COLUMNS) / (ROWS - 1)) * 2 - 1;

/** 標高（海面が 0）。端を海に沈めた、南北に広い島。 */
function elevationAt(u: number, v: number, seed: number) {
  const n = 0.5 + 1.05 * fbm2(u * 1.7 + seed * 11.3, v * 1.15 - seed * 3.1, 6);
  const away = Math.hypot(
    u + 0.35 * fbm2(u * 1.6 + 3, v * 1.6 + seed, 3),
    (v + 0.35 * fbm2(u * 1.6, v * 1.6 + 8 + seed, 3)) * 0.96
  );
  return n - 0.72 * smoothstep(0.62, 1.02, away) - 0.32;
}

const metres = (level: number) =>
  level > 0 ? level * HEIGHT : -DEPTH * (1 - Math.exp((level * 2.4) / DEPTH));

const cold = new Color("#3d6cc0");
const mild = new Color("#a89a6c");
const hot = new Color("#d04a2a");
const dry = new Color("#d9b56a");
const damp = new Color("#2f6fae");

/** 塗り分け方ごとの説明。 */
const MODE_NOTES: Readonly<Record<string, string>> = {
  height: "標高だけで決めている。同じ高さの所は、北でも南でも同じ景色になる。",
  temperature: "気温。奥（北）ほど低く、同じ緯度でも、標高が高い所ほど低い。",
  moisture:
    "湿度。標高とは別のノイズで決めているので、同じ高さにも乾いた所と湿った所ができる。",
};

const describe = (params: DemoParams) =>
  MODE_NOTES[String(params["mode"])] ??
  "場所ごとの気温と湿度で表を引いて決めている。同じ高さでも、北と南、乾いた所と湿った所で景色が変わる。";

export const demo: DemoModule = {
  alt: "標高・気温・湿度の 3 つを場所ごとに求め、気温と湿度で表を引いて、森林・砂漠・雪原などの生物群系（バイオーム）を塗り分けるデモ。気温は南北の位置と標高から、湿度は標高とは別のノイズから決める。図は表そのもので、赤い点が指している場所、小さな白い点が陸地のあちこちの気温と湿度。標高だけで決めた場合や、気温と湿度の地図とも見比べられる。",
  camera: { position: [0, 8.8, 9.9], target: [0, 0, 1.5], fov: 37 },
  studio: { floor: false },
  controls: [
    {
      type: "select",
      key: "mode",
      label: "地面の色",
      value: "biome",
      options: [
        { value: "biome", label: "気温と湿度の表で決める" },
        { value: "height", label: "標高だけで決める" },
        { value: "temperature", label: "気温の地図" },
        { value: "moisture", label: "湿度の地図" },
      ],
    },
    {
      type: "range",
      key: "warm",
      label: "全体の気温",
      min: -0.4,
      max: 0.4,
      step: 0.02,
      value: 0,
      format: (value) => `${value > 0 ? "+" : ""}${value.toFixed(2)}`,
    },
    {
      type: "range",
      key: "wet",
      label: "全体の湿度",
      min: -0.4,
      max: 0.4,
      step: 0.02,
      value: 0,
      format: (value) => `${value > 0 ? "+" : ""}${value.toFixed(2)}`,
    },
    {
      type: "range",
      key: "lapse",
      label: "標高で気温が下がる強さ",
      min: 0,
      max: 1.5,
      step: 0.05,
      value: 0.8,
    },
    {
      type: "toggle",
      key: "blend",
      label: "境目の色を混ぜる",
      value: true,
    },
    {
      type: "range",
      key: "seed",
      label: "ノイズの種",
      min: 0,
      max: 20,
      step: 1,
      value: 11,
    },
  ],
  legend: [
    { color: palette.coral, label: "指している場所" },
    { color: "#fffaf0", label: "陸地のあちこち（表の中の小さな点）" },
  ],
  hint: "地形にポインターを重ねると、その場所を表で示します。",
  setup(context) {
    const { scene, params } = context;
    const view = landAndWater(context, {
      columns: COLUMNS,
      rows: ROWS,
      width: WIDTH,
      length: LENGTH,
      depth: DEPTH,
    });
    const fields = new Map<PlantKind, ReturnType<typeof plantField>>(
      (
        [
          "conifer",
          "broadleaf",
          "jungle",
          "acacia",
          "cactus",
          "shrub",
          "rock",
        ] as const
      ).map((kind) => [kind, plantField(kind, PLANTS)])
    );
    scene.add(...fields.values());
    const { paint } = hudCanvas(context, {
      title: "気温（上ほど寒い）と湿度（右ほど湿る）の表",
      height: CHART.height,
    });

    const level = new Float32Array(COUNT);
    const heights = new Float32Array(COUNT);
    const temperature = new Float32Array(COUNT);
    const moisture = new Float32Array(COUNT);
    const sprinkle = rng(5);
    /** 植物を植える候補の点。割合や種を変えても、位置は変えない。 */
    const candidates = Array.from({ length: CANDIDATES }, () => ({
      u: sprinkle() * 2 - 1,
      v: sprinkle() * 2 - 1,
      chance: sprinkle(),
      turn: sprinkle() * TAU,
      size: 0.75 + sprinkle() * 0.5,
      tone: 0.85 + sprinkle() * 0.3,
    }));

    const raise = () => {
      const seed = Number(params["seed"]);
      for (let index = 0; index < COUNT; index++) {
        level[index] = elevationAt(uAt(index), vAt(index), seed);
        heights[index] = metres(level[index] ?? 0);
      }
    };
    const weather = () => {
      const seed = Number(params["seed"]);
      const warm = Number(params["warm"]);
      const wet = Number(params["wet"]);
      const lapse = Number(params["lapse"]);
      for (let index = 0; index < COUNT; index++) {
        const u = uAt(index);
        const v = vAt(index);
        const latitude = 0.5 + 0.5 * v;
        temperature[index] =
          0.08 +
          1.02 * latitude +
          0.16 * fbm2(u * 2 + 50, v * 1.6 + seed, 3) +
          warm -
          lapse * Math.max(0, level[index] ?? 0);
        moisture[index] =
          0.5 + 1.5 * fbm2(u * 1.15 - 40 + seed * 5, v * 0.8 + 9, 4) + wet;
      }
    };

    /** 点 index のバイオーム。dt と dm だけ、気温と湿度をずらして調べる。 */
    const biomeAt = (index: number, dt = 0, dm = 0) => {
      const high = level[index] ?? 0;
      if (high < 0.014) {
        return beach;
      }
      return params["mode"] === "height"
        ? byHeight(high + dt * 0.4)
        : lookup((temperature[index] ?? 0) + dt, (moisture[index] ?? 0) + dm);
    };
    const paintBiome = (index: number, out: Color) => {
      if (params["blend"] !== true) {
        out.copy(biomeAt(index).color);
        return;
      }
      out.setRGB(0, 0, 0);
      for (const [dt, dm] of BLUR) {
        const { color } = biomeAt(index, dt, dm);
        out.r += color.r / BLUR.length;
        out.g += color.g / BLUR.length;
        out.b += color.b / BLUR.length;
      }
    };
    const paintLand = (index: number, slope: number, out: Color) => {
      const high = heights[index] ?? 0;
      if (high < 0) {
        out.copy(beach.color).multiplyScalar(mix(0.95, 0.7, clamp(-high * 4)));
        return 0;
      }
      if (params["mode"] === "temperature") {
        const t = clamp(temperature[index] ?? 0);
        out
          .copy(t < 0.5 ? cold : mild)
          .lerp(t < 0.5 ? mild : hot, (t < 0.5 ? t : t - 0.5) * 2);
        return 0;
      }
      if (params["mode"] === "moisture") {
        out.copy(dry).lerp(damp, clamp(moisture[index] ?? 0));
        return 0;
      }
      paintBiome(index, out);
      return 0.85 * smoothstep(1.15, 1.8, slope) * smoothstep(0.05, 0.14, high);
    };

    const root = new Vector3();
    const plantAll = () => {
      for (const field of fields.values()) {
        field.restart();
      }
      const isMap =
        params["mode"] === "temperature" || params["mode"] === "moisture";
      for (const { u, v, chance, turn, size, tone } of candidates) {
        const column = Math.round((u * 0.5 + 0.5) * (COLUMNS - 1));
        const row = Math.round((v * 0.5 + 0.5) * (ROWS - 1));
        const index = row * COLUMNS + column;
        const height = heights[index] ?? 0;
        if (isMap || height < 0.05) {
          continue;
        }
        let threshold = 0;
        for (const [kind, share, tall] of biomeAt(index).plants) {
          threshold += share;
          if (chance < threshold) {
            root.set(view.xAt(index), height - 0.01, view.zAt(index));
            fields.get(kind)?.plant(root, tall * size, turn, tone);
            break;
          }
        }
      }
      for (const field of fields.values()) {
        field.commit();
      }
    };

    /** 指している地形の点。 */
    let probe = 0;
    const pin = marker(palette.coral, 0.07);
    const stem = segments([], palette.coral, { width: 2 });
    const label = context.label("", { color: palette.ink });
    view.overlay.add(pin, stem);
    scene.add(label);
    const drawPin = () => {
      const x = view.xAt(probe);
      const z = view.zAt(probe);
      const ground = Math.max(0, heights[probe] ?? 0);
      pin.position.set(x, ground + 0.75, z);
      stem.setPoints([new Vector3(x, ground, z), pin.position.clone()]);
      label.position.set(x, ground + 1.05, z);
      const isSea = (level[probe] ?? 0) < 0;
      label.setText(isSea ? "海" : biomeAt(probe).name);
      context.readout(
        "指している場所の標高",
        isSea ? "海面より下" : (level[probe] ?? 0).toFixed(2)
      );
      context.readout("気温", (temperature[probe] ?? 0).toFixed(2));
      context.readout("湿度", (moisture[probe] ?? 0).toFixed(2));
    };

    const chartX = (value: number) => clamp(value, 0.01, 0.99) * CHART.width;
    const chartY = (value: number) => clamp(value, 0.02, 0.98) * CHART.height;
    const drawTable = (canvas: CanvasRenderingContext2D) => {
      const names: [string, number, number][] = [];
      let top = 0;
      for (const { limit, cells } of TABLE) {
        const y = top * CHART.height;
        const h = (limit - top) * CHART.height;
        let left = 0;
        for (const cell of cells) {
          const x = left * CHART.width;
          const w = (cell.limit - left) * CHART.width;
          canvas.fillStyle = `#${cell.biome.color.getHexString()}`;
          canvas.fillRect(x, y, w - 2, h - 2);
          names.push([cell.biome.name, x + w / 2, y + h / 2]);
          left = cell.limit;
        }
        top = limit;
      }
      return names;
    };
    /** 陸地から等間隔に選んだ点の、気温と湿度。 */
    const drawSamples = (canvas: CanvasRenderingContext2D) => {
      canvas.fillStyle = "#fffaf0";
      canvas.strokeStyle = "rgba(20, 18, 15, 0.7)";
      canvas.lineWidth = 1.5;
      for (let index = 7; index < COUNT; index += 83) {
        if ((level[index] ?? 0) < 0.014) {
          continue;
        }
        canvas.beginPath();
        canvas.arc(
          chartX(moisture[index] ?? 0),
          chartY(temperature[index] ?? 0),
          2.8,
          0,
          TAU
        );
        canvas.fill();
        canvas.stroke();
      }
    };
    const drawChart = () => {
      if (!paint) {
        return;
      }
      paint.clearRect(0, 0, CHART.width, CHART.height);
      paint.globalAlpha = params["mode"] === "height" ? 0.3 : 1;
      const names = drawTable(paint);
      drawSamples(paint);
      paint.font = "bold 20px sans-serif";
      paint.textAlign = "center";
      paint.textBaseline = "middle";
      paint.fillStyle = "#14120f";
      for (const [name, x, y] of names) {
        paint.fillText(name, x, y);
      }
      paint.globalAlpha = 1;
      paint.beginPath();
      paint.arc(
        chartX(moisture[probe] ?? 0),
        chartY(temperature[probe] ?? 0),
        9,
        0,
        TAU
      );
      paint.fillStyle = palette.coral;
      paint.strokeStyle = "#14120f";
      paint.lineWidth = 3;
      paint.fill();
      paint.stroke();
    };

    const draw = () => {
      view.show(heights, paintLand);
      plantAll();
      drawPin();
      drawChart();
    };
    /** 最初に指しておく、北寄りの低い陸地。 */
    const settleProbe = () => {
      const start = Math.floor(ROWS * 0.3) * COLUMNS + Math.floor(COLUMNS / 2);
      probe = start;
      while (probe < COUNT && (level[probe] ?? 0) < 0.03) {
        probe += COLUMNS;
      }
      probe = probe < COUNT ? probe : start;
    };
    raise();
    weather();
    settleProbe();
    draw();

    const over = new Vector3();
    return {
      change(key) {
        if (key === "seed") {
          raise();
          settleProbe();
        }
        weather();
        draw();
      },
      update({ dt }) {
        view.advance(dt);
        const isOver = context.pointerOnPlane({ origin: [0, 0, 0] }, over);
        const node = isOver ? view.nodeUnder(heights, over) : -1;
        if (node >= 0 && node !== probe) {
          probe = node;
          drawPin();
          drawChart();
        }
        context.caption(describe(params));
      },
    };
  },
};
