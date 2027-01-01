import { Color, Vector3 } from "three";
import { createDroplets } from "../../erosion";
import {
  clamp,
  fbm2,
  palette,
  pointCloud,
  rng,
  segments,
  smoothstep,
} from "../../kit";
import { terrainBlock } from "../../terrain-block";
import type { DemoModule, DemoParams } from "../../types";

const WIDTH = 12;
const LENGTH = 8;
/** 点の間隔（m）と数。 */
const CELL = 1 / 20;
const COLUMNS = WIDTH / CELL + 1;
const ROWS = LENGTH / CELL + 1;
const COUNT = COLUMNS * ROWS;
/** 計算では高さを 0〜1 で扱い、表示のときに m に直す。 */
const HEIGHT = 4.6;
const CELL_AREA = CELL * CELL;
/** これだけ流すごとに、雨を止める。 */
const BATCH = 80_000;
/** 動く様子を見せる雨粒の数と、1 秒に進む歩数、尾の長さ（歩）。 */
const SHOWN = 80;
const PACE = 34;
const TAIL = 7;

type Step = { x: number; z: number; height: number };

const xAt = (index: number) => (index % COLUMNS) * CELL - WIDTH / 2;
const zAt = (index: number) => Math.floor(index / COLUMNS) * CELL - LENGTH / 2;

/** 平地に囲まれた、ノイズの山（0〜1）。 */
const roughHeight = (index: number) => {
  const x = xAt(index);
  const z = zAt(index);
  const mountain = smoothstep(1, 0, Math.hypot(x / 6.6, (z + 0.5) / 4.3));
  const bumps = fbm2(x * 0.34 + 7.3, z * 0.34 + 2.1, 6);
  return clamp(
    0.07 + 0.42 * mountain + bumps * (0.06 + 0.87 * mountain),
    0.03,
    1
  );
};

const describe = (params: DemoParams, total: number) => {
  if (total === 0) {
    return "ノイズで作った、削る前の地形。「雨を降らせる」をオンにすると、雨粒が土を削り始める。";
  }
  if (Number(params["inertia"]) > 0.12) {
    return "慣性が大きいと、雨粒は低い方へ曲がりにくい。水が谷に集まらず、浅い筋が並ぶだけになる。";
  }
  if (params["run"] !== true) {
    return "削れた土は、傾きのゆるむふもとに扇の形にたまる。川がさらに運んだ分は、地図の外へ流れ出た。";
  }
  return total < 20_000
    ? "雨粒は低い方へ転がり、速く流れるほど多くの土を運べる。通り道が少しずつ削れ、溝ができていく。"
    : "溝には雨粒がさらに集まり、もっと深く削れる。溝どうしがつながって、枝分かれした谷に育つ。";
};

export const demo: DemoModule = {
  alt: "ノイズで作った山の地形に何万粒もの雨粒を流し、水侵食で谷が刻まれる様子を見せるデモ。青い雨粒が尾を引いて斜面を下り、通り道の土を削って運ぶ。山肌には枝分かれした谷が刻まれ、傾きのゆるむ手前のふもとには、運ばれた土が扇の形にたまる。切り口には地層と、たまった土の厚さが見える。",
  camera: { position: [2.2, 6.8, 13], target: [-0.15, 0.75, 0.3], fov: 35 },
  controls: [
    { type: "toggle", key: "run", label: "雨を降らせる", value: true },
    { type: "button", key: "reset", label: "元の地形に戻す" },
    {
      type: "range",
      key: "rate",
      label: "1 秒に流す雨粒",
      min: 1000,
      max: 20_000,
      step: 1000,
      value: 6000,
      format: (value) => `${value.toLocaleString("ja-JP")} 粒`,
    },
    {
      type: "range",
      key: "erode",
      label: "削る強さ",
      min: 0.05,
      max: 0.9,
      step: 0.05,
      value: 0.3,
      hint: "あとどれだけ土を運べるかに対して、1 歩で削り取る割合。",
    },
    {
      type: "range",
      key: "inertia",
      label: "慣性",
      min: 0,
      max: 0.5,
      step: 0.01,
      value: 0.02,
      hint: "雨粒が、前に進んでいた向きを残す割合。",
    },
    {
      type: "select",
      key: "view",
      label: "色",
      value: "terrain",
      options: [
        { value: "terrain", label: "地形" },
        { value: "flow", label: "水の通り道" },
        { value: "change", label: "削れた所 / たまった所" },
      ],
    },
    { type: "toggle", key: "drops", label: "雨粒を表示", value: true },
  ],
  legend: [
    { color: palette.sky, label: "雨粒", when: [{ key: "drops", is: [true] }] },
    {
      color: palette.sky,
      label: "水の通り道",
      when: [{ key: "view", is: ["flow"] }],
    },
    {
      color: palette.sky,
      label: "たまった所",
      when: [{ key: "view", is: ["change"] }],
    },
    {
      color: palette.coral,
      label: "削れた所",
      when: [{ key: "view", is: ["change"] }],
    },
  ],
  setup(context) {
    const { scene, params } = context;
    const erosion = createDroplets({
      columns: COLUMNS,
      rows: ROWS,
      random: rng(3),
    });
    const { heights, firm } = erosion;
    const original = Float32Array.from({ length: COUNT }, (_, index) =>
      roughHeight(index)
    );
    const block = terrainBlock({
      columns: COLUMNS,
      rows: ROWS,
      width: WIDTH,
      length: LENGTH,
      bottom: 0,
      loose: "#cdb98f",
    });
    scene.add(block);
    const drops = pointCloud(SHOWN, { size: 11, color: palette.sky });
    const tails = segments([], palette.sky, { width: 2, opacity: 0.75 });
    scene.add(drops, tails);

    /** 表示する雨粒ごとの通り道と、そこを何歩進んだか。 */
    const shown = Array.from({ length: SHOWN }, () => ({
      path: [] as Step[],
      progress: 0,
    }));
    const stagger = rng(21);
    let total = 0;
    let owed = 0;
    let limit = BATCH;
    /** 地形の見た目を作り直す必要があるか。 */
    let isStale = true;
    const reset = () => {
      erosion.reset(original);
      isStale = true;
      total = 0;
      owed = 0;
      limit = BATCH;
      for (const drop of shown) {
        drop.path = [];
        drop.progress = 0;
      }
    };

    /** 雨粒を amount 粒流す。流し終えた表示用の雨粒があれば、新しい通り道を記録する。 */
    const rain = (amount: number) => {
      if (amount === 0) {
        return;
      }
      isStale = true;
      const erode = Number(params["erode"]);
      const inertia = Number(params["inertia"]);
      const idle = shown.filter(
        ({ path, progress }) => progress >= path.length
      );
      for (let n = 0; n < amount; n++) {
        const drop = idle.pop();
        if (drop) {
          drop.path = [];
          // 一斉に動き出さないよう、出発をずらす
          drop.progress = -stagger() * 20;
        }
        erosion.run(erode, inertia, drop?.path);
      }
      total += amount;
      erosion.settle(amount);
    };

    const place = (path: Step[], at: number, out: Vector3) => {
      const step = clamp(at, 0, path.length - 1);
      const from = path[Math.floor(step)] ?? { x: 0, z: 0, height: 0 };
      const to = path[Math.ceil(step)] ?? from;
      const part = step - Math.floor(step);
      return out.set(
        (from.x + (to.x - from.x) * part) * CELL - WIDTH / 2,
        (from.height + (to.height - from.height) * part) * HEIGHT + 0.035,
        (from.z + (to.z - from.z) * part) * CELL - LENGTH / 2
      );
    };
    const point = new Vector3();
    const drawDrops = (dt: number) => {
      const lines: Vector3[] = [];
      const isShown = params["drops"] === true;
      for (const [index, drop] of shown.entries()) {
        drop.progress += dt * PACE;
        const { path, progress } = drop;
        const active = isShown && progress >= 0 && progress < path.length;
        drops.sizes[index] = active ? 1 : 0;
        if (!active) {
          continue;
        }
        place(path, progress, point).toArray(drops.positions, index * 3);
        for (let back = 0; back < TAIL && progress - back > 0; back++) {
          lines.push(
            place(path, progress - back, new Vector3()),
            place(path, progress - back - 1, new Vector3())
          );
        }
      }
      drops.commit();
      tails.setPoints(lines);
    };

    const grass = new Color("#66744a");
    const debris = new Color("#c4ae84");
    const stream = new Color("#3f7f94");
    const red = new Color(palette.coral);
    const blue = new Color(palette.sky);
    const neutral = new Color("#a39c90");
    const speckle = rng(12);
    const shades = Float32Array.from(
      { length: COUNT },
      () => 0.92 + speckle() * 0.16
    );
    /** 平均の何倍の水が通ったかで決める、川らしさ（0〜1）。 */
    const channel = (index: number) => smoothstep(2.6, 7, erosion.crowd(index));
    /** 周りより低い谷を暗く、高い尾根を明るくする倍率。 */
    const relief = (index: number) => {
      let around = 0;
      for (const step of [2, 4]) {
        around +=
          (heights[index - step] ?? 0) +
          (heights[index + step] ?? 0) +
          (heights[index - step * COLUMNS] ?? 0) +
          (heights[index + step * COLUMNS] ?? 0);
      }
      const row = Math.floor(index / COLUMNS);
      const column = index % COLUMNS;
      const isEdge =
        Math.min(row, ROWS - 1 - row, column, COLUMNS - 1 - column) < 4;
      const sunk = isEdge ? 0 : around / 8 - (heights[index] ?? 0);
      return 1 - clamp(sunk * 14, -0.35, 0.5);
    };
    const paintChange = (index: number, out: Color) => {
      const change = (heights[index] ?? 0) - (original[index] ?? 0);
      out
        .copy(neutral)
        .lerp(change < 0 ? red : blue, clamp(Math.abs(change) * 16))
        .multiplyScalar(relief(index));
      return 0;
    };
    const paintFlow = (index: number, out: Color) => {
      out
        .copy(neutral)
        .multiplyScalar(0.7 * relief(index))
        .lerp(blue, channel(index));
      return 0;
    };
    const paintGround = (index: number, slope: number, out: Color) => {
      const loose = (heights[index] ?? 0) - (firm[index] ?? 0);
      const buried = smoothstep(0.004, 0.02, loose);
      const wet = channel(index);
      out
        .copy(grass)
        .lerp(debris, buried)
        .multiplyScalar((shades[index] ?? 1) * relief(index))
        .lerp(stream, wet * 0.8);
      return (1 - buried) * (1 - wet) * smoothstep(0.75, 1.25, slope);
    };
    const paint = (index: number, slope: number, out: Color) => {
      if (params["view"] === "change") {
        return paintChange(index, out);
      }
      return params["view"] === "flow"
        ? paintFlow(index, out)
        : paintGround(index, slope, out);
    };
    const metres = new Float32Array(COUNT);
    const metresFirm = new Float32Array(COUNT);
    const draw = () => {
      for (let index = 0; index < COUNT; index++) {
        metres[index] = (heights[index] ?? 0) * HEIGHT;
        metresFirm[index] = (firm[index] ?? 0) * HEIGHT;
      }
      block.update(metres, paint, metresFirm);
      let cut = 0;
      let filled = 0;
      for (let index = 0; index < COUNT; index++) {
        const change = (heights[index] ?? 0) - (original[index] ?? 0);
        cut -= Math.min(0, change);
        filled += Math.max(0, change);
      }
      const cubic = (sum: number) =>
        `${(sum * HEIGHT * CELL_AREA).toFixed(2)} m³`;
      context.readout("流した雨粒", total.toLocaleString("ja-JP"));
      context.readout("削れた土", cubic(cut));
      context.readout("たまった土", cubic(filled));
      context.readout("地図の外へ出た土", cubic(Math.max(0, cut - filled)));
      isStale = false;
    };

    reset();
    // 開いたときに、溝ができ始めた所から見せる
    rain(5000);

    return {
      action(key) {
        if (key === "reset") {
          reset();
        }
      },
      change(key) {
        if (key === "run" && params["run"] === true && total >= limit) {
          limit = total + BATCH;
        }
        isStale = true;
      },
      update({ dt }) {
        if (params["run"] === true) {
          owed += dt * Number(params["rate"]);
          const amount = Math.floor(owed);
          owed -= amount;
          rain(amount);
          if (total >= limit) {
            context.setParam("run", false);
          }
        }
        if (isStale) {
          draw();
        }
        drawDrops(dt);
        context.caption(describe(params, total));
      },
    };
  },
};
