import { Vector3 } from "three";
import { landAndWater, paintGround } from "../../land-and-water";
import { clamp, fbm2, mix, palette, polyline, smoothstep } from "../../kit";
import type { DemoModule, DemoParams } from "../../types";
import { hudCanvas } from "../../widgets";

const WIDTH = 10;
const LENGTH = 6.4;
const COLUMNS = 201;
const ROWS = 129;
const COUNT = COLUMNS * ROWS;
/** 海面の標高。ノイズの高さは、およそ 0〜1 に収まる。 */
const SEA = 0.34;
/** 標高 1 を何 m に見せるか。 */
const HEIGHT = 2.7;
const DEPTH = 0.75;
const SNOW = 1.25;
const FIGURE_HEIGHT = 236;
const MIDDLE = Math.floor(ROWS / 2) * COLUMNS;

const uAt = (index: number) => ((index % COLUMNS) / (COLUMNS - 1)) * 2 - 1;
const vAt = (index: number) =>
  (Math.floor(index / COLUMNS) / (ROWS - 1)) * 2 - 1;

/** 中心で 0、マップの端で 1 になる「距離」。 */
function distanceTo(shape: string, u: number, v: number) {
  if (shape === "square") {
    return Math.max(Math.abs(u), Math.abs(v));
  }
  if (shape === "rounded") {
    return (u ** 4 + v ** 4) ** 0.25;
  }
  if (shape === "warped") {
    // 測る前に、座標をノイズでずらす
    return Math.hypot(
      u + 0.6 * fbm2(u * 1.7 + 7, v * 1.7, 3),
      v + 0.6 * fbm2(u * 1.7, v * 1.7 + 3, 3)
    );
  }
  return Math.hypot(u, v);
}

/** 海面より下は浅く見せる。上は標高をそのまま m に直す。 */
const metres = (level: number) =>
  level > SEA
    ? (level - SEA) * HEIGHT
    : -DEPTH * (1 - Math.exp(((level - SEA) * 2.4) / DEPTH));

function describe(params: DemoParams, edge: number) {
  if (Number(params["strength"]) === 0) {
    return "ノイズの高さをそのまま使っている。マップの端に来た陸地は、そこで途切れてしまう。";
  }
  if (edge > 0) {
    return "マスクが弱く、端の陸地がまだ海面より上に残っている。強くすると、端まで海に沈む。";
  }
  return params["way"] === "multiply"
    ? "高さにマスクを掛けている。海に近いほど起伏が小さくなり、海岸は平らで、なめらかな形になる。"
    : "マスクの分だけ高さを引いている。起伏は端まで残るので、海岸に入り江や小島ができる。";
}

/** 標高を並べた図を、真上から見た絵にする。 */
function planPainter(
  paint: CanvasRenderingContext2D | null,
  colorAt: (index: number) => readonly [number, number, number]
) {
  const image = document.createElement("canvas");
  image.width = COLUMNS;
  image.height = ROWS;
  const inner = image.getContext("2d");
  return (x: number, y: number, width: number, height: number) => {
    if (!(paint && inner)) {
      return;
    }
    const pixels = inner.createImageData(COLUMNS, ROWS);
    for (let index = 0; index < COUNT; index++) {
      const [r, g, b] = colorAt(index);
      pixels.data.set([r, g, b, 255], index * 4);
    }
    inner.putImageData(pixels, 0, 0);
    paint.drawImage(image, x, y, width, height);
  };
}

const gray = (value: number) => {
  const level = 24 + 214 * clamp(value);
  return [level, level, level * 0.97] as const;
};

/** 断面の図での、高さの値の縦の位置。 */
const sectionY = (value: number) => 222 - clamp(value, -0.14, 1.12) * 100;

export const demo: DemoModule = {
  alt: "ノイズで作った地形の高さを、中心から離れるほど大きく下げて（減衰マスク）、海に囲まれた島に整えるデモ。マスクがないと、陸地がマップの端で途切れる。マスクを強くするにつれて端が海に沈み、島になる。図は、真上から見たノイズ・マスク・結果と、マップの真ん中を横に切った断面。距離の測り方で島の大まかな形が、マスクの使い方（引く・掛ける）で海岸の様子が変わる。",
  camera: { position: [0, 8.8, 9.9], target: [0, 0, 1.5], fov: 37 },
  studio: { floor: false },
  controls: [
    {
      type: "range",
      key: "strength",
      label: "マスクの強さ",
      min: 0,
      max: 1,
      step: 0.05,
      value: 0.75,
    },
    {
      type: "select",
      key: "way",
      label: "マスクの使い方",
      value: "subtract",
      options: [
        { value: "subtract", label: "高さから引く" },
        { value: "multiply", label: "高さに掛ける" },
      ],
    },
    {
      type: "select",
      key: "shape",
      label: "距離の測り方",
      value: "warped",
      options: [
        { value: "circle", label: "円" },
        { value: "square", label: "四角" },
        { value: "rounded", label: "角の丸い四角" },
        { value: "warped", label: "ノイズでゆがめた円" },
      ],
    },
    {
      type: "range",
      key: "inner",
      label: "下がり始める距離",
      min: 0,
      max: 0.9,
      step: 0.05,
      value: 0.45,
    },
    {
      type: "range",
      key: "seed",
      label: "ノイズの種",
      min: 0,
      max: 20,
      step: 1,
      value: 3,
    },
  ],
  legend: [
    { color: "#b0b8c4", label: "ノイズ" },
    { color: palette.coral, label: "引く量、または掛ける割合" },
    { color: palette.lime, label: "結果の高さ" },
    { color: palette.sky, label: "海面" },
  ],
  setup(context) {
    const { params } = context;
    const view = landAndWater(context, {
      columns: COLUMNS,
      rows: ROWS,
      width: WIDTH,
      length: LENGTH,
      depth: DEPTH,
    });
    const cut = polyline([], palette.lime, { width: 3 });
    view.overlay.add(cut);
    const { paint, setTitle } = hudCanvas(context, {
      title: "ノイズ − 引く量 = 結果",
      height: FIGURE_HEIGHT,
    });

    const noise = new Float32Array(COUNT);
    const mask = new Float32Array(COUNT);
    const result = new Float32Array(COUNT);
    /** いま表示している高さ（m）。目標の高さへ、なめらかに近づける。 */
    const shown = new Float32Array(COUNT);
    let moving = true;

    const roll = () => {
      const seed = Number(params["seed"]);
      for (let index = 0; index < COUNT; index++) {
        const x = uAt(index) * 1.9 + seed * 13.1;
        const y = vAt(index) * 1.25 - seed * 7.7;
        noise[index] = 0.5 + 1.05 * fbm2(x, y, 6);
      }
    };
    const measure = () => {
      const shape = String(params["shape"]);
      const inner = Number(params["inner"]);
      for (let index = 0; index < COUNT; index++) {
        const distance = distanceTo(shape, uAt(index), vAt(index));
        mask[index] = 1 - smoothstep(inner, 1, distance);
      }
    };
    /** 高さから引く量。掛けるときは、掛ける割合。 */
    const effect = (index: number) => {
      const down = Number(params["strength"]) * (1 - (mask[index] ?? 0));
      return params["way"] === "multiply" ? 1 - down : down;
    };
    const combine = () => {
      const isProduct = params["way"] === "multiply";
      for (let index = 0; index < COUNT; index++) {
        const n = noise[index] ?? 0;
        result[index] = isProduct ? n * effect(index) : n - effect(index);
      }
      moving = true;
    };

    const drawNoise = planPainter(paint, (index) => gray(noise[index] ?? 0));
    const drawMask = planPainter(paint, (index) => {
      const amount = effect(index);
      return [30 + 225 * amount, 26 + 88 * amount, 26 + 82 * amount];
    });
    const drawResult = planPainter(paint, (index) => {
      const level = result[index] ?? 0;
      const shade = clamp((level - SEA) * 1.8);
      return level > SEA
        ? [mix(104, 236, shade), mix(132, 238, shade), mix(76, 230, shade)]
        : [38, 88, 116];
    });
    const drawSection = (canvas: CanvasRenderingContext2D) => {
      const line = (
        values: (column: number) => number,
        color: string,
        width: number
      ) => {
        canvas.strokeStyle = color;
        canvas.lineWidth = width;
        canvas.beginPath();
        for (let column = 0; column < COLUMNS; column++) {
          canvas.lineTo(
            (column / (COLUMNS - 1)) * 432,
            sectionY(values(column))
          );
        }
        canvas.stroke();
      };
      canvas.setLineDash([7, 7]);
      line(() => SEA, palette.sky, 2);
      canvas.setLineDash([]);
      line((column) => noise[MIDDLE + column] ?? 0, "#b0b8c4", 2.5);
      line((column) => effect(MIDDLE + column), palette.coral, 2.5);
      line((column) => result[MIDDLE + column] ?? 0, palette.lime, 4);
    };
    const drawFigure = () => {
      if (!paint) {
        return;
      }
      paint.clearRect(0, 0, 432, FIGURE_HEIGHT);
      drawNoise(0, 0, 128, 82);
      drawMask(152, 0, 128, 82);
      drawResult(304, 0, 128, 82);
      paint.fillStyle = palette.ink;
      paint.font = "24px sans-serif";
      paint.textAlign = "center";
      const isProduct = params["way"] === "multiply";
      setTitle(`ノイズ ${isProduct ? "× 掛ける割合" : "− 引く量"} = 結果`);
      paint.fillText(isProduct ? "×" : "−", 140, 49);
      paint.fillText("=", 292, 49);
      paint.strokeStyle = palette.lime;
      paint.lineWidth = 2;
      paint.beginPath();
      paint.moveTo(304, 41);
      paint.lineTo(432, 41);
      paint.stroke();
      drawSection(paint);
    };

    let edgeLand = 0;
    const count = () => {
      let land = 0;
      let edge = 0;
      let rim = 0;
      for (let index = 0; index < COUNT; index++) {
        const column = index % COLUMNS;
        const isEdge =
          column === 0 ||
          column === COLUMNS - 1 ||
          index < COLUMNS ||
          index >= COUNT - COLUMNS;
        const isLand = (result[index] ?? 0) > SEA;
        rim += isEdge ? 1 : 0;
        land += isLand ? 1 : 0;
        edge += isLand && isEdge ? 1 : 0;
      }
      edgeLand = edge / rim;
      context.readout("陸地の割合", `${Math.round((land / COUNT) * 100)}%`);
      context.readout(
        "マップの端のうち、陸地の所",
        `${Math.round(edgeLand * 100)}%`
      );
    };

    const rebuild = () => {
      combine();
      count();
      drawFigure();
    };
    roll();
    measure();
    rebuild();
    // マスクのない地形から始めて、端が沈んでいく所を見せる
    for (let index = 0; index < COUNT; index++) {
      shown[index] = metres(noise[index] ?? 0);
    }

    const settle = (dt: number) => {
      const step = 1 - Math.exp(-3.2 * dt);
      let farthest = 0;
      for (let index = 0; index < COUNT; index++) {
        const now = shown[index] ?? 0;
        const gap = metres(result[index] ?? 0) - now;
        farthest = Math.max(farthest, Math.abs(gap));
        shown[index] = now + gap * step;
      }
      moving = farthest > 0.002;
    };
    const drawCut = () => {
      const points: Vector3[] = [];
      for (let column = 0; column < COLUMNS; column++) {
        const index = MIDDLE + column;
        const height = Math.max(0, shown[index] ?? 0);
        points.push(new Vector3(view.xAt(index), height + 0.02, 0));
      }
      cut.setPoints(points);
    };

    return {
      change(key) {
        if (key === "seed") {
          roll();
        } else if (key === "shape" || key === "inner") {
          measure();
        }
        rebuild();
      },
      update({ dt }) {
        view.advance(dt);
        if (moving) {
          settle(dt);
          view.show(shown, (index, slope, out) =>
            paintGround(shown[index] ?? 0, slope, SNOW, out)
          );
          drawCut();
        }
        context.caption(describe(params, edgeLand));
      },
    };
  },
};
