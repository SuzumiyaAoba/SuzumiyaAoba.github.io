import { Color, Vector3 } from "three";
import { createTalus } from "../../erosion";
import {
  clamp,
  fbm2,
  fixedStep,
  palette,
  polyline,
  rng,
  smoothstep,
} from "../../kit";
import { terrainBlock } from "../../terrain-block";
import type { DemoModule, DemoParams } from "../../types";

const WIDTH = 12;
const LENGTH = 8;
/** 点の間隔（m）と数。 */
const CELL = 1 / 12;
const COLUMNS = WIDTH / CELL + 1;
const ROWS = LENGTH / CELL + 1;
const COUNT = COLUMNS * ROWS;
const FRONT = (ROWS - 1) * COLUMNS;
/** 低い順に、ふもとの高さと 2 段の崖の高さ（m）。 */
const PLAIN = 0.55;
const LOWER_CLIFF = 1.2;
const UPPER_CLIFF = 1.4;
/** クリックで積む土の柱の半径と高さ（m）。 */
const COLUMN_RADIUS = 0.42;
const COLUMN_HEIGHT = 1.5;

const xAt = (index: number) => (index % COLUMNS) * CELL - WIDTH / 2;
const zAt = (index: number) => Math.floor(index / COLUMNS) * CELL - LENGTH / 2;

/** 崖の線の位置（x）。奥行きに沿って曲がる。 */
const lowerEdge = (z: number) =>
  1.4 + 0.8 * Math.sin(0.7 * z + 2) + 0.5 * fbm2(z * 0.9, 4, 3);
const upperEdge = (z: number) =>
  -2.2 + 0.9 * Math.sin(0.9 * z + 0.3) + 0.5 * fbm2(z * 0.9, 9, 3);

/** 右のふもとから左へ、2 段の崖で上がる台地。 */
const cliffHeight = (index: number) => {
  const x = xAt(index);
  const z = zAt(index);
  const terrace = (edge: number) => 1 - smoothstep(edge - 0.07, edge + 0.07, x);
  return (
    PLAIN +
    LOWER_CLIFF * terrace(lowerEdge(z)) +
    UPPER_CLIFF * terrace(upperEdge(z)) +
    0.12 * fbm2(x * 0.8 + 5, z * 0.8, 3)
  );
};

const describe = (params: DemoParams, isSteep: boolean) => {
  if (!isSteep) {
    return "どの斜面も安息角以下になり、崩れが止まった。ふもとの土砂は、同じ角度の斜面にそろっている。";
  }
  const mark = params["view"] === "steep" ? "（赤）" : "";
  if (params["run"] !== true) {
    return `崩れを止めている。「崩落を進める」をオンにすると、安息角を超えた所${mark}から崩れ始める。`;
  }
  if (Number(params["rate"]) > 0.9) {
    return "超えた分を一度に全部動かすと、崩れは速いが、削りすぎた所へ土が戻る。切り口の土砂の厚さで分かる。";
  }
  if (params["view"] === "change") {
    return "崖の上が削れ（赤）、ふもとに土がたまる（青）。土は低い隣へ移るだけなので、削れた量とたまった量は等しい。";
  }
  return `安息角を超えた所${mark}から、超えた分の土を低い隣へ移す。崖の上が崩れ、ふもとに斜面が伸びていく。`;
};

export const demo: DemoModule = {
  alt: "段になった台地を切り取って断面を見せ、急すぎる崖が崩れる様子を計算するデモ。安息角より急な所の土が低い隣へ移り、崖の上端は後退し、ふもとには一定の傾きの土砂の斜面が伸びる。切り口には、もとの地層と崩れてたまった土砂が色を分けて描かれ、もとの崖の線と安息角の目安も重なっている。地形をクリックすると土の柱が立ち、円すいの山に崩れる。",
  camera: { position: [3, 7.6, 13.4], target: [-0.35, 1, 0.5], fov: 35 },
  controls: [
    { type: "toggle", key: "run", label: "崩落を進める", value: true },
    { type: "button", key: "reset", label: "元の地形に戻す" },
    {
      type: "range",
      key: "angle",
      label: "安息角",
      min: 15,
      max: 60,
      step: 1,
      value: 34,
      format: (value) => `${value}°`,
      hint: "これより急な斜面は崩れます。乾いた砂はおよそ 30〜35°。",
    },
    {
      type: "range",
      key: "rate",
      label: "1 回に動かす割合",
      min: 0.05,
      max: 1,
      step: 0.05,
      value: 0.25,
      format: (value) => `${Math.round(value * 100)}%`,
      hint: "いちばん大きな超過のうち、1 回の計算で低い側へ移す割合。",
    },
    {
      type: "select",
      key: "view",
      label: "色",
      value: "steep",
      options: [
        { value: "steep", label: "崩れる斜面を赤く" },
        { value: "terrain", label: "地形" },
        { value: "change", label: "削れた所 / たまった所" },
      ],
    },
  ],
  legend: [
    {
      color: palette.coral,
      label: "安息角より急な斜面",
      when: [{ key: "view", is: ["steep"] }],
    },
    {
      color: palette.coral,
      label: "削れた所",
      when: [{ key: "view", is: ["change"] }],
    },
    {
      color: palette.sky,
      label: "たまった所",
      when: [{ key: "view", is: ["change"] }],
    },
    { color: palette.ink, label: "もとの崖の線" },
  ],
  hint: "地形をクリックすると、その場所に土の柱を立てます。",
  setup(context) {
    const { scene, camera, params } = context;
    const talus = createTalus({ columns: COLUMNS, rows: ROWS, cell: CELL });
    const { heights, firm, steep } = talus;
    const original = Float32Array.from({ length: COUNT }, (_, index) =>
      cliffHeight(index)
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

    const outline = polyline(
      Array.from(
        { length: COLUMNS },
        (_, column) =>
          new Vector3(
            xAt(FRONT + column),
            original[FRONT + column] ?? 0,
            LENGTH / 2 + 0.015
          )
      ),
      palette.ink,
      { width: 1.6, opacity: 0.85 }
    );
    const guide = polyline([], palette.amber, { width: 2.4 });
    const angleLabel = context.label("", { color: palette.amber });
    scene.add(outline, guide, angleLabel);
    /** 崩れ終わったときに斜面の下端が来る位置に、安息角の目安を描く。 */
    const drawGuide = () => {
      const degrees = Number(params["angle"]);
      const angle = (degrees * Math.PI) / 180;
      const z = LENGTH / 2 + 0.03;
      const toe = new Vector3(
        lowerEdge(LENGTH / 2) + LOWER_CLIFF / (2 * Math.tan(angle)),
        PLAIN,
        z
      );
      const at = (turn: number, length: number) =>
        new Vector3(
          toe.x - Math.cos(turn) * length,
          toe.y + Math.sin(turn) * length,
          z
        );
      const arc = Array.from({ length: 13 }, (_, i) =>
        at((angle * i) / 12, 0.62)
      );
      guide.setPoints([at(0, 1.5), toe, at(angle, 1.5), toe, ...arc]);
      angleLabel.setText(`安息角 ${degrees}°`);
      angleLabel.position.set(toe.x + 0.55, toe.y + 0.28, z);
    };

    let rounds = 0;
    const reset = () => {
      heights.set(original);
      firm.set(original);
      rounds = 0;
    };
    const pile = (center: number) => {
      for (let index = 0; index < COUNT; index++) {
        const away = Math.hypot(
          xAt(index) - xAt(center),
          zAt(index) - zAt(center)
        );
        if (away < COLUMN_RADIUS) {
          heights[index] = (heights[index] ?? 0) + COLUMN_HEIGHT;
        }
      }
    };
    context.onPick(
      (point) => {
        const node = block.nodeAlong(heights, camera.position, point);
        if (node >= 0) {
          pile(node);
        }
      },
      { origin: [0, 1.5, 0] }
    );

    const grass = new Color("#66744a");
    const debris = new Color("#c4ae84");
    const red = new Color(palette.coral);
    const blue = new Color(palette.sky);
    const neutral = new Color("#a39c90");
    const speckle = rng(12);
    const shades = Float32Array.from(
      { length: COUNT },
      () => 0.92 + speckle() * 0.16
    );
    const paintChange = (index: number, out: Color) => {
      const change = (heights[index] ?? 0) - (original[index] ?? 0);
      out
        .copy(neutral)
        .lerp(change < 0 ? red : blue, clamp(Math.abs(change) * 3));
      return 0;
    };
    const paintGround = (index: number, slope: number, out: Color) => {
      const loose = (heights[index] ?? 0) - (firm[index] ?? 0);
      const buried = smoothstep(0.01, 0.06, loose);
      out.copy(grass).lerp(debris, buried);
      out.multiplyScalar(shades[index] ?? 1);
      // 土に埋まっていない急な所には、地層を見せる
      const bare = (1 - buried) * smoothstep(0.35, 0.6, slope);
      if (params["view"] === "steep" && steep[index] === 1) {
        out.lerp(red, 0.9);
        return 0;
      }
      return bare;
    };
    const paint = (index: number, slope: number, out: Color) =>
      params["view"] === "change"
        ? paintChange(index, out)
        : paintGround(index, slope, out);

    const run = fixedStep(1 / 60, 4);
    reset();

    return {
      action(key) {
        if (key === "reset") {
          reset();
        }
      },
      update({ dt }) {
        const limit = Math.tan((Number(params["angle"]) * Math.PI) / 180);
        if (params["run"] === true) {
          run(dt, () => {
            const { steepCount } = talus.relax(limit, Number(params["rate"]));
            rounds += steepCount > 0 ? 1 : 0;
          });
        }
        // 動かさずに調べ直し、いまの高さでどこが急すぎるかを色に使う
        const { steepCount, steepest } = talus.relax(limit, 0);
        block.update(heights, paint, firm);
        drawGuide();
        const share = (steepCount / COUNT) * 100;
        const steepestAngle = (Math.atan(steepest) * 180) / Math.PI;
        context.readout("計算した回数", rounds.toLocaleString("ja-JP"));
        context.readout("崩れる斜面", `${share.toFixed(1)}%`);
        context.readout("いちばん急な所", `${steepestAngle.toFixed(0)}°`);
        context.caption(describe(params, steepCount > 0));
      },
    };
  },
};
