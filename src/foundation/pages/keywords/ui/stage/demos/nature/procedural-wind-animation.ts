import { Color, Vector3 } from "three";
import { arrow, fbm2, palette } from "../../kit";
import { terrainBlock } from "../../terrain-block";
import type { DemoModule, DemoParams } from "../../types";
import { createWind, windyGrass, windyTrees } from "../../windy-plants";

const WIDTH = 12;
const LENGTH = 8;
const COLUMNS = 61;
const ROWS = 41;
const GRASS_COUNT = 24_000;

/** ゆるく起伏する草原の高さ（m）。 */
const meadow = (x: number, z: number) =>
  0.62 + 0.55 * fbm2(x * 0.22 + 4, z * 0.22 + 1, 3);

const describe = (params: DemoParams) => {
  if (Number(params["strength"]) === 0) {
    return "風の強さが 0 なので、頂点はまったくずれない。木も草も、もとの形のまま止まっている。";
  }
  const main = params["main"] === true;
  const branch = params["branch"] === true;
  const leaf = params["leaf"] === true;
  if (!(main || branch || leaf)) {
    return "3 つの層をどれも使わないので、風が吹いていても、木も草も動かない。";
  }
  if (main && !branch && !leaf) {
    return "幹のしなりだけの状態。木が 1 つの硬いかたまりのように倒れ、枝や葉はばらばらに動かない。";
  }
  if (params["gust"] !== true) {
    return "どこでも同じ強さの風が吹いている。草は一様に倒れ、草原を渡る明るい帯は現れない。";
  }
  if (params["color"] === "layers") {
    return "橙は幹、青は枝、緑は葉。頂点ごとに持たせた値で、どの層の揺れをどれだけ加えるかを決めている。";
  }
  return "幹はゆっくり大きく、枝はそれぞれの周期で、葉は細かく速く動く。草原を渡る明るい帯が突風。";
};

export const demo: DemoModule = {
  alt: "起伏のある草原に立つ 3 本の木と 2 万本あまりの草を、骨組みを使わず、頂点シェーダーだけで風に揺らすデモ。幹は高い所ほど大きく風下へしなり、枝は付け根を支点に別々の周期で振れ、葉は細かくはためく。突風が来た所の草は深く倒れて明るく見え、その帯が風下へ渡っていく。揺れの層は 1 つずつ切り替えられる。",
  camera: { position: [2.4, 5.4, 14.8], target: [0, 1.8, 0], fov: 35 },
  controls: [
    {
      type: "range",
      key: "strength",
      label: "風の強さ",
      min: 0,
      max: 2,
      step: 0.05,
      value: 1,
    },
    {
      type: "range",
      key: "direction",
      label: "風向き",
      min: 0,
      max: 360,
      step: 5,
      value: 20,
      format: (value) => `${value}°`,
    },
    { type: "toggle", key: "main", label: "幹のしなり", value: true },
    { type: "toggle", key: "branch", label: "枝の揺れ", value: true },
    { type: "toggle", key: "leaf", label: "葉のはためき", value: true },
    { type: "toggle", key: "gust", label: "突風の波", value: true },
    {
      type: "select",
      key: "color",
      label: "色",
      value: "natural",
      options: [
        { value: "natural", label: "自然な色" },
        { value: "layers", label: "層で色分け" },
      ],
    },
  ],
  legend: [
    {
      color: palette.amber,
      label: "幹",
      when: [{ key: "color", is: ["layers"] }],
    },
    {
      color: palette.sky,
      label: "枝",
      when: [{ key: "color", is: ["layers"] }],
    },
    {
      color: palette.lime,
      label: "葉",
      when: [{ key: "color", is: ["layers"] }],
    },
  ],
  hint: "草にポインターを重ねると、まわりの草がよけます。",
  setup(context) {
    const { scene, params } = context;
    const block = terrainBlock({
      columns: COLUMNS,
      rows: ROWS,
      width: WIDTH,
      length: LENGTH,
      bottom: 0,
    });
    const heights = Float32Array.from({ length: COLUMNS * ROWS }, (_, index) =>
      meadow(
        ((index % COLUMNS) / (COLUMNS - 1) - 0.5) * WIDTH,
        (Math.floor(index / COLUMNS) / (ROWS - 1) - 0.5) * LENGTH
      )
    );
    const soil = new Color("#3a4a26");
    block.update(heights, (_index, _slope, out) => {
      out.copy(soil);
      return 0;
    });
    scene.add(block);

    const wind = createWind();
    windyGrass(context, wind, {
      count: GRASS_COUNT,
      rootAt: (random) => {
        const x = (random() - 0.5) * (WIDTH - 0.06);
        const z = (random() - 0.5) * (LENGTH - 0.06);
        return new Vector3(x, meadow(x, z) - 0.01, z);
      },
    });
    const trees = windyTrees(context, wind);
    for (const { seed, x, z, scale } of [
      { seed: 3, x: -1.9, z: -0.7, scale: 1 },
      { seed: 8, x: 2.6, z: -2.2, scale: 0.78 },
      { seed: 15, x: 4.3, z: 1.1, scale: 0.52 },
    ]) {
      trees.plant(seed, new Vector3(x, meadow(x, z) - 0.05, z), scale);
    }

    const pointer = arrow(palette.ink, { radius: 0.03, headLength: 0.26 });
    const label = context.label("風", { color: palette.ink });
    label.position.set(-4.6, 4.3, 0);
    scene.add(pointer, label);

    const pushed = new Vector3();
    let pushRadius = 0;
    let byLayer = false;
    return {
      update({ time, dt }) {
        const strength = Number(params["strength"]);
        const angle = (Number(params["direction"]) * Math.PI) / 180;
        wind.uTime.value = time;
        // 風が強いほど、突風の帯も速く進む
        wind.uTravel.value += dt * (1.2 + 2.6 * strength);
        wind.uStrength.value = strength;
        wind.uWind.value.set(Math.cos(angle), Math.sin(angle));
        wind.uLayers.value.set(
          params["main"] === true ? 1 : 0,
          params["branch"] === true ? 1 : 0,
          params["leaf"] === true ? 1 : 0,
          params["gust"] === true ? 1 : 0
        );
        const isOver = context.pointerOnPlane({ origin: [0, 0.8, 0] }, pushed);
        pushRadius += ((isOver ? 1.4 : 0) - pushRadius) * Math.min(1, dt * 8);
        wind.uPush.value.set(pushed.x, pushed.z, pushRadius);
        const reach = 0.35 + 0.6 * strength;
        pointer.set(
          new Vector3(
            -4.6 - Math.cos(angle) * reach * 0.5,
            3.5,
            -Math.sin(angle) * reach * 0.5
          ),
          new Vector3(Math.cos(angle) * reach, 0, Math.sin(angle) * reach)
        );
        const isCalm = strength === 0;
        pointer.visible = !isCalm;
        label.setText(isCalm ? "風なし" : "風");
        const wantsLayers = params["color"] === "layers";
        if (wantsLayers !== byLayer) {
          byLayer = wantsLayers;
          trees.paint(byLayer);
        }
        context.readout("草", `${GRASS_COUNT.toLocaleString("ja-JP")} 本`);
        context.readout(
          "木の頂点",
          `${trees.vertexCount().toLocaleString("ja-JP")} 個`
        );
        context.caption(describe(params));
      },
    };
  },
};
