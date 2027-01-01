import {
  InstancedMesh,
  Matrix4,
  MeshBasicMaterial,
  PlaneGeometry,
  Vector3,
} from "three";
import {
  clamp,
  floorRect,
  marker,
  palette,
  polyline,
  ramp,
  segments,
} from "../../kit";
import type { DemoContext, DemoModule } from "../../types";
import { HUD_FONT, hudCanvas } from "../../widgets";

const N = 16;
const BITS = 4;
const COUNT = N * N;
const CELL = 0.31;
const GRID_Z = 0.12;
/** 一列に並べた帯の左右の端と、奥と手前の端。 */
const STRIP = { left: -4.2, right: 4.2, back: -3.12, front: -2.82 };
const STEP = (STRIP.right - STRIP.left) / COUNT;
const X_COLOR = palette.cyan;
const Y_COLOR = palette.pink;
const INK = "#e9e5df";

type Order = "morton" | "row";
type Cell = { x: number; y: number };

/** x のビットを偶数桁、y のビットを奇数桁に置く。 */
function morton(x: number, y: number) {
  let code = 0;
  for (let bit = 0; bit < BITS; bit++) {
    code += ((x >> bit) & 1) << (2 * bit);
    code += ((y >> bit) & 1) << (2 * bit + 1);
  }
  return code;
}

const numberOf = (order: Order, { x, y }: Cell) =>
  order === "morton" ? morton(x, y) : y * N + x;

const ALL_CELLS: readonly Cell[] = Array.from(
  { length: COUNT },
  (_, index) => ({
    x: index % N,
    y: Math.floor(index / N),
  })
);

const center = ({ x, y }: Cell, height: number) =>
  new Vector3(
    (x - (N - 1) / 2) * CELL,
    height,
    (y - (N - 1) / 2) * CELL + GRID_Z
  );

const stripX = (index: number) => STRIP.left + index * STEP;

/** 番号の順に見て、とぎれずに続く区間の数。 */
const countRuns = (numbers: ReadonlySet<number>) =>
  [...numbers].filter((value) => !numbers.has(value - 1)).length;

/** 番号を size 個ずつ区切ったとき、隣どうしで区切りの変わる所に引く線。 */
function pieceBorders(order: Order, size: number) {
  const pieceOf = (cell: Cell) => Math.floor(numberOf(order, cell) / size);
  const half = CELL / 2;
  return ALL_CELLS.flatMap((cell) => {
    const { x, z } = center(cell, 0);
    const lines: Vector3[] = [];
    const right = { x: cell.x + 1, y: cell.y };
    const below = { x: cell.x, y: cell.y + 1 };
    if (right.x < N && pieceOf(right) !== pieceOf(cell)) {
      lines.push(
        new Vector3(x + half, 0.03, z - half),
        new Vector3(x + half, 0.03, z + half)
      );
    }
    if (below.y < N && pieceOf(below) !== pieceOf(cell)) {
      lines.push(
        new Vector3(x - half, 0.03, z + half),
        new Vector3(x + half, 0.03, z + half)
      );
    }
    return lines;
  });
}

/** x と y のビットが、番号のどの桁へ行くかを示す図。 */
function bitTable(context: DemoContext) {
  const { canvas, paint } = hudCanvas(context, {
    title: "点を付けたセルの番号の作り方（2 進数）",
    height: 168,
  });
  const boxes = { left: 116, pitch: 39, size: 33 };
  return (order: Order, cell: Cell, size: number) => {
    if (!paint) {
      return;
    }
    paint.clearRect(0, 0, canvas.width, canvas.height);
    const digit = (bit: number, column: number, y: number, color: string) => {
      const x = boxes.left + column * boxes.pitch;
      paint.strokeStyle = color;
      paint.lineWidth = 2;
      paint.strokeRect(x, y, boxes.size, boxes.size);
      paint.fillStyle = color;
      paint.textAlign = "center";
      paint.fillText(String(bit), x + boxes.size / 2, y + 25);
    };
    paint.font = `24px ${HUD_FONT}`;
    const code = numberOf(order, cell);
    const rows = [
      { text: `x = ${cell.x}`, value: cell.x, color: X_COLOR, y: 2, shift: 1 },
      { text: `y = ${cell.y}`, value: cell.y, color: Y_COLOR, y: 42, shift: 0 },
    ];
    for (const { text, value, color, y, shift } of rows) {
      paint.textAlign = "left";
      paint.fillStyle = color;
      paint.fillText(text, 2, y + 25);
      for (let index = 0; index < BITS; index++) {
        const bit = (value >> (BITS - 1 - index)) & 1;
        const column =
          order === "morton" ? 2 * index + shift : index + shift * BITS;
        digit(bit, column, y, color);
        digit(bit, column, 92, color);
      }
    }
    paint.textAlign = "left";
    paint.fillStyle = INK;
    paint.fillText(`番号 ${code}`, 2, 117);
    if (size > 0) {
      const topBits = 2 * BITS - Math.log2(size);
      paint.fillRect(boxes.left, 133, topBits * boxes.pitch - 6, 3);
      paint.font = `19px ${HUD_FONT}`;
      paint.fillText(
        `上位 ${topBits} ビット → 区切り ${Math.floor(code / size)}`,
        boxes.left,
        158
      );
    }
  };
}

const CAPTIONS: Record<Order, { plain: string; pieces: string }> = {
  morton: {
    plain:
      "番号の順にたどると、Z の字が大きさを変えながらくり返す。番号の近いセルは、縦にも横にも固まっている。",
    pieces:
      "番号を同じ数ずつ区切ると、どの区切りも正方形になる。範囲のセルを読むには、触れた区切り（明るい所）だけを読めばよい。",
  },
  row: {
    plain:
      "横に隣り合うセルは番号も隣だが、縦に隣り合うセルの番号は 16 離れる。",
    pieces:
      "番号を同じ数ずつ区切ると、どの区切りも横に細長くなる。範囲が縦に長いほど、触れる区切り（明るい所）が増える。",
  },
};

export const demo: DemoModule = {
  alt: "2 次元の格子のセルに、一列の番号を付けるモートン符号（Z 順序）のデモ。セルの x と y を 2 進数で書き、そのビットを交互に並べた数が番号になる。番号の順にたどると Z の字がくり返し、番号を 16 個ずつ区切ると、どの区切りも 4 × 4 の正方形になる。行ごとに番号を付ける場合と、ある範囲のセルを読むときに触れる区切りの数を比べる。",
  camera: {
    position: [0, 8.5, 2.3],
    target: [0, 0, -0.2],
    fov: 40,
    orbit: false,
  },
  controls: [
    {
      type: "select",
      key: "order",
      label: "並べ方",
      value: "morton",
      options: [
        { value: "morton", label: "モートン符号（Z 順序）" },
        { value: "row", label: "行ごと（行優先）" },
      ],
    },
    {
      type: "select",
      key: "piece",
      label: "番号の区切り",
      value: "16",
      options: [
        { value: "0", label: "なし" },
        { value: "64", label: "64 個ずつ" },
        { value: "16", label: "16 個ずつ" },
        { value: "4", label: "4 個ずつ" },
      ],
    },
    {
      type: "range",
      key: "w",
      label: "範囲の幅",
      min: 1,
      max: 8,
      step: 1,
      value: 4,
      format: (value) => `${value} セル`,
    },
    {
      type: "range",
      key: "h",
      label: "範囲の高さ",
      min: 1,
      max: 8,
      step: 1,
      value: 4,
      format: (value) => `${value} セル`,
    },
    { type: "toggle", key: "curve", label: "たどる順の線を表示", value: true },
  ],
  legend: [
    { color: palette.violet, label: "番号が小さい" },
    { color: palette.amber, label: "番号が大きい" },
    { color: palette.ink, label: "調べる範囲と、触れた区切り" },
  ],
  hint: "セルを指すと、調べる範囲がそこへ動きます。",
  setup(context) {
    const { scene, params } = context;
    const matrix = new Matrix4();
    const tiles = new InstancedMesh(
      new PlaneGeometry(CELL * 0.92, CELL * 0.92).rotateX(-Math.PI / 2),
      new MeshBasicMaterial(),
      COUNT
    );
    const strip = new InstancedMesh(
      new PlaneGeometry(STEP, STRIP.front - STRIP.back).rotateX(-Math.PI / 2),
      new MeshBasicMaterial(),
      COUNT
    );
    for (const [index, cell] of ALL_CELLS.entries()) {
      const { x, y, z } = center(cell, 0);
      tiles.setMatrixAt(index, matrix.makeTranslation(x, y, z));
      matrix.makeTranslation(
        stripX(index + 0.5),
        0,
        (STRIP.back + STRIP.front) / 2
      );
      strip.setMatrixAt(index, matrix);
    }
    tiles.frustumCulled = false;
    strip.frustumCulled = false;
    const curve = polyline([], palette.ink, { width: 1.5, opacity: 0.55 });
    const borders = segments([], palette.background, { width: 4 });
    const range = segments([], palette.ink, { width: 4 });
    const touched = segments([], palette.ink, { width: 2.5 });
    const focusDot = marker(palette.ink, 0.06);
    const focusTick = segments([], palette.ink, { width: 3 });
    const stripLabel = context.label("番号の順に一列に並べた 256 個のセル", {
      tone: "muted",
      short: "番号の順に並べた 256 個",
    });
    stripLabel.position.set(0, 0, STRIP.back - 0.36);
    scene.add(tiles, strip, borders, curve, touched, range);
    scene.add(focusDot, focusTick, stripLabel);
    const drawBits = bitTable(context);

    let focus: Cell = { x: 5, y: 6 };
    let pointed = false;
    let signature = "";

    const moveFocus = (time: number) => {
      const pointer = context.pointerOnPlane();
      if (pointer) {
        const x = Math.round(pointer.x / CELL + (N - 1) / 2);
        const y = Math.round((pointer.z - GRID_Z) / CELL + (N - 1) / 2);
        if (x >= 0 && y >= 0 && x < N && y < N) {
          pointed = true;
          focus = { x, y };
        }
      }
      if (!pointed) {
        focus = {
          x: Math.round(6.5 + 5 * Math.sin(time * 0.23 - 0.3)),
          y: Math.round(7.5 + 5 * Math.sin(time * 0.31 - 0.3)),
        };
      }
    };

    const draw = (order: Order, size: number, w: number, h: number) => {
      const left = clamp(focus.x - Math.floor((w - 1) / 2), 0, N - w);
      const top = clamp(focus.y - Math.floor((h - 1) / 2), 0, N - h);
      const inside = ({ x, y }: Cell) =>
        x >= left && x < left + w && y >= top && y < top + h;
      const chosen = ALL_CELLS.filter(inside);
      const numbersIn = (kind: Order) =>
        new Set(chosen.map((cell) => numberOf(kind, cell)));
      const piecesIn = (kind: Order) =>
        new Set([...numbersIn(kind)].map((value) => Math.floor(value / size)));
      const numbers = numbersIn(order);
      const pieces = piecesIn(order);
      for (const [index, cell] of ALL_CELLS.entries()) {
        const number = numberOf(order, cell);
        const color = ramp(number / (COUNT - 1), [
          palette.violet,
          palette.sky,
          palette.lime,
          palette.amber,
        ]);
        const isTouched = size > 0 && pieces.has(Math.floor(number / size));
        const others = isTouched ? 0.42 : 0.16;
        color.multiplyScalar(numbers.has(number) ? 1 : others);
        tiles.setColorAt(index, color);
        strip.setColorAt(number, color);
      }
      for (const mesh of [tiles, strip]) {
        if (mesh.instanceColor) {
          mesh.instanceColor.needsUpdate = true;
        }
      }

      const first = center({ x: left, y: top }, 0);
      const last = center({ x: left + w - 1, y: top + h - 1 }, 0);
      range.setPoints(
        floorRect(
          {
            left: first.x - CELL / 2,
            right: last.x + CELL / 2,
            back: first.z - CELL / 2,
            front: last.z + CELL / 2,
          },
          0.05
        )
      );
      touched.visible = size > 0;
      touched.setPoints(
        [...pieces].flatMap((piece) =>
          floorRect(
            {
              left: stripX(piece * size),
              right: stripX((piece + 1) * size),
              back: STRIP.back,
              front: STRIP.front,
            },
            0.03
          )
        )
      );
      focusDot.position.copy(center(focus, 0.06));
      const at = stripX(numberOf(order, focus) + 0.5);
      focusTick.setPoints([
        new Vector3(at, 0.04, STRIP.front + 0.03),
        new Vector3(at, 0.04, STRIP.front + 0.14),
      ]);
      drawBits(order, focus, size);

      context.readout("範囲のセル", `${w} × ${h} = ${w * h} 個`);
      context.readout("ひと続きの区間", `${countRuns(numbers)} 本`);
      const showPieces = size > 0;
      context.readout(
        "触れる区切り（モートン符号）",
        showPieces ? `${piecesIn("morton").size} 個` : ""
      );
      context.readout(
        "触れる区切り（行ごと）",
        showPieces ? `${piecesIn("row").size} 個` : ""
      );
    };

    return {
      update({ time }) {
        moveFocus(time);
        const order: Order = params["order"] === "row" ? "row" : "morton";
        const size = Number(params["piece"]);
        const w = Number(params["w"]);
        const h = Number(params["h"]);
        curve.visible = params["curve"] === true;
        const key = [order, size, w, h, focus.x, focus.y].join("|");
        if (key === signature) {
          return;
        }
        signature = key;
        const path = ALL_CELLS.toSorted(
          (a, b) => numberOf(order, a) - numberOf(order, b)
        );
        curve.setPoints(path.map((cell) => center(cell, 0.02)));
        borders.visible = size > 0;
        if (size > 0) {
          borders.setPoints([
            ...pieceBorders(order, size),
            ...Array.from({ length: COUNT / size - 1 }, (_, index) =>
              [STRIP.back, STRIP.front].map(
                (z) => new Vector3(stripX((index + 1) * size), 0.02, z)
              )
            ).flat(),
          ]);
        }
        draw(order, size, w, h);
        context.caption(CAPTIONS[order][size > 0 ? "pieces" : "plain"]);
      },
      dispose() {
        tiles.dispose();
        strip.dispose();
      },
    };
  },
};
