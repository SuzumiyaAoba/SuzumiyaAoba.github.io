import { stagePicture } from "../../flat-stage";
import type { FlatStage } from "../../flat-stage";
import { clamp, mix, palette, rng, smoothstep } from "../../kit";
import {
  blelloch,
  exclusiveScan,
  hillisSteele,
  traceSources,
} from "../../scan";
import type { ScanRow } from "../../scan";
import type { DemoModule } from "../../types";
import { HUD_FONT } from "../../widgets";

const N = 16;
const LAST = N - 1;
/** 新しい段が現れるのにかける時間（秒）。 */
const REVEAL = 0.5;
/** 終わったあと、最初に戻るまで待つ長さ（ステップの時間の倍率）。 */
const HOLD = 4;
/** 粒子を詰める手順の段。 */
const COMPACTION = [
  { name: "粒子（緑が生きている）", short: "粒子" },
  { name: "生きていれば 1", short: "1 か 0" },
  { name: "手前の 1 の数（スキャン）", short: "スキャン" },
  { name: "詰めた配列", short: "詰める" },
] as const;
const DEAD = "#3a3733";
const CELL = "#23201d";

type Mode = "hillis" | "blelloch" | "compact";

const modeOf = (value: unknown): Mode =>
  value === "blelloch" || value === "compact" ? value : "hillis";

/** マスの位置と大きさ（CSS ピクセル）。 */
function gridOf({ width, height, isWide }: FlatStage, rows: number) {
  const left = isWide ? 196 : 48;
  const right = isWide ? 24 : 8;
  const top = isWide ? 22 : 8;
  const bottom = isWide ? 112 : 6;
  const pitch = (width - left - right) / N;
  const step = (height - top - bottom) / rows;
  const cellWidth = Math.min(pitch - 2, 42);
  const cellHeight = Math.min(step * 0.56, 30);
  return {
    x: (column: number) => left + (column + 0.5) * pitch,
    y: (row: number) => top + row * step,
    cellWidth,
    cellHeight,
    nameX: isWide ? 24 : 4,
    fontSize: isWide ? 15 : 10,
    isWide,
  };
}
type Grid = ReturnType<typeof gridOf>;

type Paint = CanvasRenderingContext2D;

function drawLine(
  paint: Paint,
  from: readonly [number, number],
  to: readonly [number, number],
  progress: number
) {
  paint.beginPath();
  paint.moveTo(from[0], from[1]);
  paint.lineTo(mix(from[0], to[0], progress), mix(from[1], to[1], progress));
  paint.stroke();
}

function drawName(
  paint: Paint,
  grid: Grid,
  row: number,
  { name, short }: { name: string; short: string }
) {
  paint.font = `${grid.isWide ? 13 : 10}px ${HUD_FONT}`;
  paint.textAlign = "left";
  paint.fillStyle = palette.muted;
  paint.fillText(
    grid.isWide ? name : short,
    grid.nameX,
    grid.y(row) + grid.cellHeight / 2
  );
}

function drawCell(
  paint: Paint,
  grid: Grid,
  at: { row: number; column: number },
  cell: {
    text: string;
    fill: string;
    border?: string | undefined;
    ink?: string;
  }
) {
  const { cellWidth, cellHeight, fontSize } = grid;
  const left = grid.x(at.column) - cellWidth / 2;
  const top = grid.y(at.row);
  paint.fillStyle = cell.fill;
  paint.fillRect(left, top, cellWidth, cellHeight);
  if (cell.border) {
    paint.strokeStyle = cell.border;
    paint.lineWidth = grid.isWide ? 2 : 1.25;
    paint.strokeRect(left, top, cellWidth, cellHeight);
  }
  paint.font = `${fontSize}px ${HUD_FONT}`;
  paint.textAlign = "center";
  paint.fillStyle = cell.ink ?? palette.ink;
  paint.fillText(cell.text, grid.x(at.column), top + cellHeight / 2 + 0.5);
}

/** まだ計算していない段。場所だけを薄く描いて、あと何段あるかを見せる。 */
function drawPending(
  paint: Paint,
  grid: Grid,
  rows: readonly { name: string; short: string }[],
  from: number
) {
  paint.globalAlpha = 0.4;
  for (const [index, names] of rows.slice(from).entries()) {
    const row = from + index;
    drawName(paint, grid, row, names);
    for (let column = 0; column < N; column++) {
      drawCell(paint, grid, { row, column }, { text: "", fill: CELL });
    }
  }
  paint.globalAlpha = 1;
}

type ScanView = {
  rows: readonly ScanRow[];
  /** 今の段と、その現れ具合（0〜1）。 */
  index: number;
  progress: number;
  /** 緑の枠のマスと、その値の元になったマス（段ごと）。 */
  picked: { row: number; column: number };
  sources: readonly ReadonlySet<number>[];
};

const lineColorOf = (row: ScanRow, column: number) => {
  if (row.added.has(column)) {
    return palette.amber;
  }
  return row.moved.has(column) ? palette.sky : palette.faint;
};

/** 1 つ上の段から、この段のマスへ引く線。緑の枠のマスにつながる線は緑で太く描く。 */
function drawLinks(paint: Paint, grid: Grid, view: ScanView, r: number) {
  const row = view.rows[r];
  if (!row) {
    return;
  }
  const isNewest = r === view.index;
  const progress = isNewest ? smoothstep(0, 0.7, view.progress) : 1;
  const onPath = (column: number, parent: number) =>
    r <= view.picked.row &&
    view.sources[r]?.has(column) === true &&
    view.sources[r - 1]?.has(parent) === true;
  const links = row.parents.flatMap((parents, column) =>
    parents.map((parent) => ({
      parent,
      column,
      isPicked: onPath(column, parent),
    }))
  );
  // 緑の線がほかの線に隠れないように、最後に描く
  const inOrder = links.toSorted(
    (a, b) => Number(a.isPicked) - Number(b.isPicked)
  );
  for (const { parent, column, isPicked } of inOrder) {
    paint.strokeStyle = isPicked ? palette.lime : lineColorOf(row, column);
    paint.lineWidth = isPicked ? 2 : 1.25;
    paint.globalAlpha = isPicked || isNewest ? 0.9 : 0.4;
    drawLine(
      paint,
      [grid.x(parent), grid.y(r - 1) + grid.cellHeight],
      [grid.x(column), grid.y(r)],
      progress
    );
  }
  paint.globalAlpha = 1;
}

const emptyRow: ScanRow = {
  name: "",
  short: "",
  values: [],
  parents: [],
  added: new Set(),
  moved: new Set(),
};

function borderOf(view: ScanView, r: number, column: number) {
  if (r === view.picked.row && column === view.picked.column) {
    return palette.lime;
  }
  const color = lineColorOf(view.rows[r] ?? emptyRow, column);
  return color === palette.faint ? undefined : color;
}

function drawScan(paint: Paint, stage: FlatStage, view: ScanView) {
  const grid = gridOf(stage, view.rows.length);
  drawPending(paint, grid, view.rows, Math.max(1, view.index));
  for (let r = 1; r <= view.index; r++) {
    drawLinks(paint, grid, view, r);
  }
  for (const [r, row] of view.rows.slice(0, view.index + 1).entries()) {
    paint.globalAlpha =
      r === view.index ? smoothstep(0.35, 0.9, view.progress) : 1;
    drawName(paint, grid, r, row);
    for (const [column, value] of row.values.entries()) {
      const isSource = r === 0 && view.sources[0]?.has(column) === true;
      drawCell(
        paint,
        grid,
        { row: r, column },
        {
          text: `${value}`,
          fill: isSource ? palette.lime : CELL,
          ink: isSource ? palette.background : palette.ink,
          border: borderOf(view, r, column),
        }
      );
    }
  }
  paint.globalAlpha = 1;
}

type CompactionView = {
  alive: readonly boolean[];
  index: number;
  progress: number;
};

const letterOf = (index: number) => String.fromCodePoint(65 + index);

function drawParticle(
  paint: Paint,
  grid: Grid,
  at: readonly [number, number],
  { letter, isAlive }: { letter: string; isAlive: boolean }
) {
  const radius = Math.min(grid.cellWidth, grid.cellHeight) / 2;
  paint.fillStyle = isAlive ? palette.lime : DEAD;
  paint.beginPath();
  paint.arc(at[0], at[1], radius, 0, Math.PI * 2);
  paint.fill();
  paint.font = `${grid.fontSize - 1}px ${HUD_FONT}`;
  paint.textAlign = "center";
  paint.fillStyle = isAlive ? palette.background : palette.muted;
  paint.fillText(letter, at[0], at[1] + 0.5);
}

/** 生きている粒子の番号から、詰めた先の番号へ引く線。 */
function drawDestinations(
  paint: Paint,
  grid: Grid,
  view: CompactionView,
  destinations: readonly number[]
) {
  paint.strokeStyle = palette.amber;
  paint.lineWidth = 1.25;
  paint.globalAlpha = 0.8 * smoothstep(0, 0.4, view.progress);
  for (const [i, destination] of destinations.entries()) {
    if (view.alive[i]) {
      drawLine(
        paint,
        [grid.x(i), grid.y(2) + grid.cellHeight],
        [grid.x(destination), grid.y(3)],
        1
      );
    }
  }
  paint.globalAlpha = 1;
}

/** 最初の段に粒子を並べる。置き場所の番号が決まった後は、生きている粒子を詰めた先へ動かす。 */
function drawParticles(
  paint: Paint,
  grid: Grid,
  view: CompactionView,
  destinations: readonly number[]
) {
  const middle = grid.cellHeight / 2;
  const travel = smoothstep(0.2, 1, view.progress);
  for (const [i, isAlive] of view.alive.entries()) {
    const isMoving = isAlive && view.index >= 3;
    const home = [grid.x(i), grid.y(0) + middle] as const;
    const particle = { letter: letterOf(i), isAlive };
    paint.globalAlpha = isMoving ? 0.3 : 1;
    drawParticle(paint, grid, home, particle);
    paint.globalAlpha = 1;
    if (isMoving) {
      const goal = [grid.x(destinations[i] ?? 0), grid.y(3) + middle] as const;
      drawParticle(
        paint,
        grid,
        [mix(home[0], goal[0], travel), mix(home[1], goal[1], travel)],
        particle
      );
    }
  }
}

function drawCompaction(paint: Paint, stage: FlatStage, view: CompactionView) {
  const grid = gridOf(stage, COMPACTION.length);
  const flags = view.alive.map(Number);
  const scan = exclusiveScan(flags);
  drawPending(paint, grid, COMPACTION, Math.max(1, view.index));
  if (view.index >= 3) {
    drawDestinations(paint, grid, view, scan);
  }
  for (const [r, names] of COMPACTION.slice(0, view.index + 1).entries()) {
    const isNewest = r === view.index;
    paint.globalAlpha = isNewest ? smoothstep(0, 0.5, view.progress) : 1;
    drawName(paint, grid, r, names);
    const texts = [null, flags, scan, flags.map(() => "")][r];
    for (const [column, text] of (texts ?? []).entries()) {
      const isAlive = view.alive[column] === true;
      drawCell(
        paint,
        grid,
        { row: r, column },
        {
          text: `${text}`,
          fill: CELL,
          border: r === 2 && isAlive ? palette.amber : undefined,
          ink: isAlive ? palette.ink : palette.faint,
        }
      );
    }
  }
  paint.globalAlpha = 1;
  drawParticles(paint, grid, view, scan);
}

const CAPTIONS: Record<Mode, string> = {
  hillis:
    "全員が同時に、手前の値を足す。足す相手を 1、2、4、8 個前と遠くすると、合計に入る元の値（緑）が 2 倍ずつ増え、16 個でも 4 段で終わる。",
  blelloch:
    "上りで 2 つずつの和を木の形にまとめ、右端を 0 にしてから、下りで配り直す。最後の段は、自分を含まない手前の合計（排他的スキャン）になる。",
  compact:
    "生きている粒子を 1、それ以外を 0 とした列の、手前の合計を求める。その値が、隙間なく詰めたときの置き場所の番号になる。",
};

/** 緑の枠のマスの中身を、元の値の範囲で言い表す。 */
function describe(sources: ReadonlySet<number> | undefined, value: number) {
  const columns = [...(sources ?? [])].toSorted((a, b) => a - b);
  const [first] = columns;
  const last = columns.at(-1);
  if (first === undefined || last === undefined) {
    return "0（足した値はない）";
  }
  return first === last
    ? `${first + 1} 番目の値 = ${value}`
    : `${first + 1}〜${last + 1} 番目の合計 = ${value}`;
}

export const demo: DemoModule = {
  alt: "16 個の数の、先頭からの合計（累積和）を並列に求めるデモ。計算の段ごとに 16 個の値を横に並べ、足し算に使った値を上の段から線で結ぶ。ヒリスとスティールの方法では、1 個前、2 個前、4 個前、8 個前の値を全員が同時に足し、4 段で終わる。ブレロックの方法は、段は増えるが足し算の回数が少ない。使い道の例として、生きている粒子だけを配列の前に詰める手順も見られる。",
  camera: { position: [0, 0, 10], target: [0, 0, 0], fov: 40, orbit: false },
  studio: { floor: false, fog: false, shadows: false },
  controls: [
    {
      type: "select",
      key: "mode",
      label: "見るもの",
      value: "hillis",
      options: [
        { value: "hillis", label: "ヒリスとスティールの方法" },
        { value: "blelloch", label: "ブレロックの方法" },
        { value: "compact", label: "使い道：生きている粒子を詰める" },
      ],
    },
    { type: "toggle", key: "auto", label: "自動で進める", value: true },
    {
      type: "range",
      key: "interval",
      label: "1 段の時間（秒）",
      min: 0.6,
      max: 3,
      step: 0.1,
      value: 1.4,
      when: { key: "auto", is: [true] },
    },
    { type: "button", key: "next", label: "1 段進める" },
    { type: "button", key: "shuffle", label: "値を入れ替える" },
  ],
  legend: [
    {
      color: palette.amber,
      label: "足し算をしたマス",
      when: [{ key: "mode", is: ["hillis", "blelloch"] }],
    },
    {
      color: palette.amber,
      label: "詰めた先への対応",
      when: [{ key: "mode", is: ["compact"] }],
    },
    {
      color: palette.sky,
      label: "値を渡されたマス（足し算なし）",
      when: [{ key: "mode", is: ["hillis", "blelloch"] }],
    },
    {
      color: palette.lime,
      label: "緑の枠の値と、その元になった値",
      when: [{ key: "mode", is: ["hillis", "blelloch"] }],
    },
    {
      color: palette.lime,
      label: "生きている粒子",
      when: [{ key: "mode", is: ["compact"] }],
    },
  ],
  hint: "「使い道：生きている粒子を詰める」以外では、マスを押すと、どの値の合計かが分かります。",
  setup(context) {
    const { params, pointer } = context;
    const random = rng(3);
    const drawInput = () =>
      Array.from({ length: N }, () => 1 + Math.floor(random() * 5));
    const drawAlive = () => Array.from({ length: N }, () => random() < 0.5);
    let input = drawInput();
    let alive = drawAlive();
    let mode = modeOf(params["mode"]);
    let rows: readonly ScanRow[] = [];
    let index = 0;
    let timer = 0;
    let column = LAST;
    /** 押して選んだマスの段。null なら、いちばん新しい段を選ぶ。 */
    let pickedRow: number | null = null;
    let stageSize: FlatStage | null = null;

    const rowCount = () =>
      mode === "compact" ? COMPACTION.length : rows.length;
    const restart = () => {
      rows = mode === "blelloch" ? blelloch(input) : hillisSteele(input);
      index = 0;
      timer = 0;
      pickedRow = null;
    };
    restart();

    const viewOf = (): ScanView => {
      const row = pickedRow ?? index;
      return {
        rows,
        index,
        progress: index === 0 ? 1 : clamp(timer / REVEAL),
        picked: { row, column },
        sources: traceSources(rows, row, column),
      };
    };
    const picture = stagePicture(context, (paint, stage) => {
      stageSize = stage;
      paint.textBaseline = "middle";
      if (mode === "compact") {
        const progress = index === 0 ? 1 : clamp(timer / (REVEAL * 2));
        drawCompaction(paint, stage, { alive, index, progress });
      } else {
        drawScan(paint, stage, viewOf());
      }
    });

    const advance = () => {
      timer = 0;
      pickedRow = null;
      if (index < rowCount() - 1) {
        index++;
        return;
      }
      if (mode === "compact") {
        alive = drawAlive();
      }
      restart();
    };

    // 押した所のマスを選ぶ。図は画面に平行なので、画面の上の位置だけで決まる
    context.onPick(() => {
      if (!stageSize || mode === "compact") {
        return;
      }
      const grid = gridOf(stageSize, rows.length);
      const left = ((pointer.ndc.x + 1) / 2) * stageSize.width;
      const top = ((1 - pointer.ndc.y) / 2) * stageSize.height;
      const nearest = Math.round((left - grid.x(0)) / (grid.x(1) - grid.x(0)));
      const row = Math.floor((top - grid.y(0)) / (grid.y(1) - grid.y(0)));
      if (nearest < 0 || nearest > LAST || row < 0 || row > index) {
        return;
      }
      column = nearest;
      pickedRow = row;
      context.setParam("auto", false);
    });

    const showReadouts = () => {
      if (mode === "compact") {
        const count = alive.filter(Boolean).length;
        context.readout("段", `${index} / ${COMPACTION.length - 1}`);
        context.readout("足し算（ここまで）", "");
        context.readout("緑の枠の値", "");
        context.readout("生きている粒子", `${count} / ${N}`);
        return;
      }
      const { picked, sources } = viewOf();
      const additions = rows
        .slice(0, index + 1)
        .reduce((sum, row) => sum + row.added.size, 0);
      context.readout("段", `${index} / ${rows.length - 1}`);
      context.readout(
        "足し算（ここまで）",
        `${additions} 回（1 つずつなら ${LAST} 回）`
      );
      context.readout(
        "緑の枠の値",
        describe(sources[0], rows[picked.row]?.values[picked.column] ?? 0)
      );
      context.readout("生きている粒子", "");
    };

    return {
      update({ dt }) {
        const nextMode = modeOf(params["mode"]);
        if (nextMode !== mode) {
          mode = nextMode;
          restart();
        }
        timer += dt;
        const isLast = index === rowCount() - 1;
        const wait = Number(params["interval"]) * (isLast ? HOLD : 1);
        if (params["auto"] === true && timer > wait) {
          advance();
        }
        showReadouts();
        context.caption(CAPTIONS[mode]);
        picture.repaint();
      },
      action(key) {
        if (key === "next") {
          context.setParam("auto", false);
          advance();
        } else if (key === "shuffle") {
          input = drawInput();
          alive = drawAlive();
          restart();
        }
      },
    };
  },
};
