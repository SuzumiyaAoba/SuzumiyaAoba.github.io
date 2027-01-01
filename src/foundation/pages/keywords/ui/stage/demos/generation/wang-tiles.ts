import { Vector3 } from "three";
import { palette, polyline, rng, smoothstep, TAU } from "../../kit";
import {
  EAST,
  NORTH,
  riversOf,
  riverTiles,
  SIDES,
  sidesOf,
  SOUTH,
  TILE_KINDS,
  WEST,
} from "../../river-tiles";
import type { DemoModule } from "../../types";
import { HUD_FONT, hudCanvas } from "../../widgets";

const COLUMNS = 16;
const ROWS = 9;
const TILE = 0.78;
const TILES = COLUMNS * ROWS;
/** 「1 枚をくり返す」で使うタイル。 */
const REPEATED = NORTH + SOUTH;
/** 置いたタイルが、上から降りてくる時間（秒）と高さ（m）。 */
const LANDING = 0.35;
const DROP = 0.7;

const ALL_TILES = Array.from({ length: TILE_KINDS }, (_, mask) => mask);
/** 川の通る辺が偶数本のタイル。川がタイルの中で終わらない。 */
const THROUGH_TILES = ALL_TILES.filter(
  (mask) => sidesOf(mask).length % 2 === 0
);

type Plan = {
  tiles: number[];
  /** 置くときに合っていた候補。 */
  choices: (readonly number[])[];
};

/** 重みに比例した確率で 1 つを選ぶ。重みは、川の通る右と手前の辺の数で決める。 */
function pick(
  choices: readonly number[],
  chance: number,
  random: () => number
): number {
  const weight = (mask: number) =>
    ((mask & EAST) === 0 ? 1 - chance : chance) *
    ((mask & SOUTH) === 0 ? 1 - chance : chance);
  const total = choices.reduce((sum, mask) => sum + weight(mask), 0);
  let rest = random() * total;
  for (const mask of choices) {
    rest -= weight(mask);
    if (rest <= 0) {
      return mask;
    }
  }
  return choices.at(-1) ?? 0;
}

/**
 * 左奥から 1 枚ずつ、左と奥の辺の色が合うタイルを候補にして選ぶ。
 * isClosed なら、地図の外周の辺には川を通さない。
 */
function lay(
  set: readonly number[],
  chance: number,
  isClosed: boolean,
  random: () => number
): Plan {
  const plan: Plan = { tiles: [], choices: [] };
  const edge = () => !isClosed && random() < chance;
  for (let index = 0; index < TILES; index++) {
    const column = index % COLUMNS;
    const left = plan.tiles[index - 1] ?? 0;
    const above = plan.tiles[index - COLUMNS] ?? 0;
    const west = column > 0 ? (left & EAST) !== 0 : edge();
    const north = index >= COLUMNS ? (above & SOUTH) !== 0 : edge();
    const isLastColumn = isClosed && column === COLUMNS - 1;
    const isLastRow = isClosed && index >= TILES - COLUMNS;
    const choices = set.filter(
      (mask) =>
        ((mask & WEST) !== 0) === west &&
        ((mask & NORTH) !== 0) === north &&
        !(isLastColumn && (mask & EAST) !== 0) &&
        !(isLastRow && (mask & SOUTH) !== 0)
    );
    plan.choices.push(choices);
    plan.tiles.push(pick(choices, chance, random));
  }
  return plan;
}

/** 隣り合う辺の片方だけに川が通る所を数える。 */
function countBreaks(tiles: readonly number[], placed: number) {
  let breaks = 0;
  for (const [index, mask] of tiles.slice(0, placed).entries()) {
    const right = (index + 1) % COLUMNS === 0 ? undefined : tiles[index + 1];
    const below = tiles[index + COLUMNS];
    if (right !== undefined && index + 1 < placed) {
      breaks += Number(((mask & EAST) !== 0) !== ((right & WEST) !== 0));
    }
    if (below !== undefined && index + COLUMNS < placed) {
      breaks += Number(((mask & SOUTH) !== 0) !== ((below & NORTH) !== 0));
    }
  }
  return breaks;
}

const middleOf = (index: number) => ({
  x: ((index % COLUMNS) - (COLUMNS - 1) / 2) * TILE,
  z: (Math.floor(index / COLUMNS) - (ROWS - 1) / 2) * TILE,
});

/** 図のタイル 1 枚。辺の色を外周に、川を内側に描く。 */
const drawMini = (
  paint: CanvasRenderingContext2D,
  mask: number,
  x: number,
  y: number,
  size: number
) => {
  paint.save();
  paint.translate(x + size / 2, y + size / 2);
  paint.fillStyle = "#5f8a41";
  paint.fillRect(-size / 2, -size / 2, size, size);
  paint.strokeStyle = "#4b9ccb";
  paint.fillStyle = "#4b9ccb";
  paint.lineWidth = size * 0.17;
  const { paths, hasPond } = riversOf(mask);
  for (const path of paths) {
    paint.beginPath();
    for (const [px, pz] of path) {
      paint.lineTo(px * size, pz * size);
    }
    paint.stroke();
  }
  if (hasPond) {
    paint.beginPath();
    paint.arc(0, 0, size * 0.19, 0, TAU);
    paint.fill();
  }
  paint.lineWidth = 4;
  for (const [turn, side] of SIDES.entries()) {
    paint.save();
    paint.rotate((turn * Math.PI) / 2);
    paint.strokeStyle = (mask & side) === 0 ? palette.sky : palette.coral;
    paint.beginPath();
    paint.moveTo(-size / 2 + 2, -size / 2 + 2);
    paint.lineTo(size / 2 - 2, -size / 2 + 2);
    paint.stroke();
    paint.restore();
  }
  paint.restore();
};

export const demo: DemoModule = {
  alt: "4 辺に「川が通る・通らない」を表す色を付けた四角いタイルを、隣り合う辺の色がそろうように並べるデモ。左奥から 1 枚ずつ、左と奥の辺に合うタイルを選んで置くと、川が途切れない地面ができる。辺を見ずに並べると川が途中で断ち切られ、1 枚だけをくり返すと同じ模様が等間隔に並ぶ。",
  camera: { position: [0, 11.4, 9.2], target: [0, 0, 1.15], fov: 35 },
  studio: { floor: false },
  controls: [
    {
      type: "select",
      key: "mode",
      label: "並べ方",
      value: "wang",
      options: [
        { value: "wang", label: "辺の色をそろえる" },
        { value: "random", label: "辺を見ずに並べる" },
        { value: "repeat", label: "1 枚をくり返す" },
      ],
    },
    {
      type: "select",
      key: "set",
      label: "使うタイル",
      value: "all",
      when: { key: "mode", is: ["wang"] },
      options: [
        { value: "all", label: "16 枚（すべての組み合わせ）" },
        { value: "through", label: "8 枚（川が途中で終わらない）" },
      ],
    },
    {
      type: "range",
      key: "chance",
      label: "川が通る辺の割合",
      min: 0.05,
      max: 0.95,
      step: 0.05,
      value: 0.35,
      when: { key: "mode", is: ["wang", "random"] },
      format: (value) => `${Math.round(value * 100)}%`,
    },
    {
      type: "toggle",
      key: "apart",
      label: "タイルを離して、辺の色を見る",
      value: false,
    },
    { type: "button", key: "replay", label: "並べる様子をもう一度見る" },
    { type: "button", key: "reseed", label: "別の並びにする" },
  ],
  legend: [
    {
      color: palette.coral,
      label: "川が通る辺",
      when: [{ key: "apart", is: [true] }],
    },
    {
      color: palette.sky,
      label: "川が通らない辺",
      when: [{ key: "apart", is: [true] }],
    },
  ],
  setup(context) {
    const { scene, params } = context;
    const board = riverTiles(TILES);
    const frame = polyline([], palette.amber, { width: 3 });
    scene.add(board, frame);
    const figure = hudCanvas(context, {
      title: "タイルの組と、置ける候補",
      height: 142,
    });

    let seed = 2;
    let plan: Plan = { tiles: [], choices: [] };
    /** 置いた枚数。小数は、次の 1 枚までの待ち時間。 */
    let placed = 0;
    /** 最後の 1 枚が降りきるまでの時間を含めた、描き直しの残り。 */
    let settling = 0;
    let drawnFigure = "";

    const modeOf = () => String(params["mode"]);
    const setOf = () =>
      params["set"] === "through" ? THROUGH_TILES : ALL_TILES;
    /** 1 秒に置く枚数。はじめはゆっくり、後は速く並べる。 */
    const pace = () => 4 + 18 * smoothstep(5, 50, placed);

    const arrange = () => {
      const random = rng(seed);
      const mode = modeOf();
      const chance = Number(params["chance"]);
      if (mode === "wang") {
        const set = setOf();
        plan = lay(set, chance, set === ALL_TILES, random);
      } else {
        const tiles = Array.from({ length: TILES }, () =>
          mode === "repeat"
            ? REPEATED
            : SIDES.reduce(
                (mask, side) => mask + (random() < chance ? side : 0),
                0
              )
        );
        const choices = mode === "repeat" ? [REPEATED] : ALL_TILES;
        plan = { tiles, choices: tiles.map(() => choices) };
      }
    };

    const at = new Vector3();
    const draw = () => {
      const showsEdges = params["apart"] === true;
      const size = TILE * (showsEdges ? 0.84 : 1);
      board.restart();
      for (const [index, mask] of plan.tiles.entries()) {
        const age = (placed - index) / pace();
        if (age <= 0) {
          break;
        }
        const { x, z } = middleOf(index);
        const fall = 1 - smoothstep(0, LANDING, age);
        at.set(x, fall * DROP, z);
        board.place(mask, at, size, showsEdges);
      }
      board.commit();
    };

    const drawFrame = (index: number) => {
      const isPlacing = index < TILES;
      frame.visible = isPlacing;
      if (!isPlacing) {
        return;
      }
      const { x, z } = middleOf(index);
      const half = TILE / 2;
      const corners = [
        [-half, -half],
        [half, -half],
        [half, half],
        [-half, half],
        [-half, -half],
      ] as const;
      frame.setPoints(
        corners.map(([dx, dz]) => new Vector3(x + dx, TILE * 0.22, z + dz))
      );
    };

    const drawFigure = (index: number) => {
      const { paint, canvas } = figure;
      const key = [
        index,
        seed,
        params["mode"],
        params["set"],
        params["chance"],
      ];
      if (!paint || key.join(",") === drawnFigure) {
        return;
      }
      drawnFigure = key.join(",");
      paint.clearRect(0, 0, canvas.width, canvas.height);
      const isDone = index >= TILES;
      const used = modeOf() === "wang" ? setOf() : ALL_TILES;
      const choices = plan.choices[index] ?? used;
      const counts = ALL_TILES.map(
        (mask) => plan.tiles.filter((tile) => tile === mask).length
      );
      const size = 40;
      const pitch = canvas.width / 8;
      paint.textAlign = "center";
      paint.font = `18px ${HUD_FONT}`;
      for (const mask of ALL_TILES) {
        const x = (mask % 8) * pitch + (pitch - size) / 2;
        const y = Math.floor(mask / 8) * 70 + 5;
        const isOpen = isDone
          ? (counts[mask] ?? 0) > 0
          : choices.includes(mask);
        paint.globalAlpha = isOpen ? 1 : 0.2;
        drawMini(paint, mask, x, y, size);
        paint.globalAlpha = 1;
        if (isDone) {
          paint.fillStyle = isOpen ? palette.ink : palette.faint;
          paint.fillText(
            String(counts[mask] ?? 0),
            x + size / 2,
            y + size + 19
          );
        } else if (isOpen) {
          paint.strokeStyle = palette.amber;
          paint.lineWidth = 3;
          paint.strokeRect(x - 4, y - 4, size + 8, size + 8);
        }
      }
      figure.setTitle(
        isDone ? "タイルの組と、使った枚数" : "タイルの組と、置ける候補"
      );
    };

    const describe = (isDone: boolean, breaks: number) => {
      const mode = modeOf();
      if (mode === "repeat") {
        return "同じ 1 枚をくり返した。つなぎ目はそろうが、同じ川と同じ木が等間隔に並び、くり返しが目につく。";
      }
      if (mode === "random") {
        return `辺の色を見ずに選んだ。川が ${breaks} か所の境目で断ち切られ、土の切り口が見えている。`;
      }
      if (!isDone) {
        return "左と奥の辺の色は、もう置いたタイルで決まっている。それに合うタイル（図の黄色い枠）から、1 枚を乱数で選ぶ。";
      }
      return params["set"] === "through"
        ? "川の通る辺が 0・2・4 本のタイルだけを使った。川は途中で終わらず、地図の端まで続くか、輪になって閉じる。"
        : "隣り合う辺の色がどこでもそろうので、川は途切れない。外周の辺はどれも「川が通らない」に決めてある。";
    };

    /** 並べ終わった形を、すぐに見せる。 */
    const finish = () => {
      arrange();
      placed = TILES + 20;
      settling = LANDING;
    };

    arrange();
    placed = TILES * 0.4;

    return {
      action(key) {
        if (key === "replay") {
          placed = 0;
          settling = LANDING;
          return;
        }
        seed++;
        finish();
      },
      change(key) {
        if (key === "apart") {
          settling = LANDING;
        } else {
          finish();
        }
      },
      update({ dt }) {
        const isDone = placed >= TILES;
        if (!isDone || settling >= 0) {
          placed += pace() * dt;
          settling = isDone ? settling - dt : LANDING;
          draw();
        }
        const index = Math.min(TILES, Math.floor(placed) + 1);
        const breaks = countBreaks(plan.tiles, index);
        drawFrame(index);
        drawFigure(index);
        const used = new Set(plan.tiles.slice(0, index)).size;
        context.readout("置いたタイル", `${index} / ${TILES} 枚`);
        context.readout("使った種類", `${used} 種類`);
        context.readout("川が途切れた境目", `${breaks} か所`);
        context.caption(describe(index >= TILES, breaks));
      },
    };
  },
};
