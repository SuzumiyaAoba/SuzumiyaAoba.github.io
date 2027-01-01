import { barChart } from "../../charts";
import { stagePicture } from "../../flat-stage";
import type { FlatStage } from "../../flat-stage";
import { palette } from "../../kit";
import {
  PARTICLE_FIELDS,
  TASK_FIELDS,
  particleLayouts,
} from "../../particle-layouts";
import type { ParticleLayout, ParticleTask } from "../../particle-layouts";
import type { DemoModule } from "../../types";
import { HUD_FONT } from "../../widgets";

/** 1 行は 64 バイト。4 バイトの値が 16 個並ぶ。 */
const LINE = 16;
const LINE_BYTES = 64;
/** 図に描く粒子の数。 */
const SHOWN = 16;
/** 図で 1 秒に処理する粒子の数と、終わったあとに待つ秒数。 */
const PACE = 3;
const HOLD = 3;
/** 実測で平均を取る回数。 */
const SAMPLES = 40;

/** 値でないマス。オブジェクトの置き場所を指す参照と、オブジェクトの管理情報。 */
const REFERENCE = -1;
const HEADER = -2;
type Cell = { particle: number; field: number } | null;
type MemoryMap = {
  key: ParticleLayout;
  name: string;
  short: string;
  rows: readonly (readonly Cell[])[];
};

/** オブジェクトは作られた順に並ぶとは限らないので、混ぜた順に置く。 */
const SCATTER = [3, 9, 0, 12, 6, 15, 1, 10, 4, 13, 7, 2, 11, 5, 14, 8];

const range = (length: number) => Array.from({ length }, (_, i) => i);

const objectRows = (): Cell[][] => [
  range(LINE).map((particle) => ({ particle, field: REFERENCE })),
  ...SCATTER.map((particle) => [
    ...range(3).map(() => ({ particle, field: HEADER })),
    ...PARTICLE_FIELDS.map((_, field) => ({ particle, field })),
    null,
  ]),
];

const packedRows = (): Cell[][] => {
  const stride = PARTICLE_FIELDS.length;
  return range((SHOWN * stride) / LINE).map((row) =>
    range(LINE).map((column) => {
      const at = row * LINE + column;
      return { particle: Math.floor(at / stride), field: at % stride };
    })
  );
};

const arrayRows = (): Cell[][] =>
  PARTICLE_FIELDS.map((_, field) =>
    range(LINE).map((particle) => ({ particle, field }))
  );

const MAPS: readonly MemoryMap[] = [
  {
    key: "object",
    name: "AoS（オブジェクトの配列）",
    short: "オブジェクト",
    rows: objectRows(),
  },
  {
    key: "packed",
    name: "AoS（1 本の配列に詰める）",
    short: "詰めた AoS",
    rows: packedRows(),
  },
  { key: "soa", name: "SoA（値ごとの配列）", short: "SoA", rows: arrayRows() },
];

const isUsed = (cell: Cell, task: ParticleTask) =>
  cell !== null &&
  (cell.field === REFERENCE || TASK_FIELDS[task].has(cell.field));

/** 粒子 current まで処理したとき、もう読み込んでいる行か。 */
const isLoaded = (row: readonly Cell[], task: ParticleTask, current: number) =>
  row.some(
    (cell) => cell !== null && cell.particle <= current && isUsed(cell, task)
  );

/** 図の位置と大きさ（CSS ピクセル）。 */
function layoutOf({ width, height, isWide }: FlatStage) {
  const gap = isWide ? 56 : 12;
  const margin = isWide ? 36 : 7;
  const top = isWide ? 56 : 28;
  const pitch = (width - margin * 2 - gap * 2) / (MAPS.length * LINE);
  const cellWidth = isWide ? Math.floor(pitch) : pitch;
  const cellHeight = isWide
    ? cellWidth
    : Math.floor((height - top - 22) / (SHOWN + 1));
  const mapWidth = cellWidth * LINE;
  const left = (width - mapWidth * MAPS.length - gap * 2) / 2;
  return {
    isWide,
    top,
    cellWidth,
    cellHeight,
    mapWidth,
    lefts: MAPS.map((_, index) => left + index * (mapWidth + gap)),
  };
}
type Layout = ReturnType<typeof layoutOf>;
type Paint = CanvasRenderingContext2D;
type View = { task: ParticleTask; current: number };

/** マスの色と濃さ。読み込んだ行だけに色を付ける。 */
function styleOf(cell: Cell, view: View, loaded: boolean) {
  if (!loaded || cell === null) {
    return { color: "#2b2825", alpha: 1 };
  }
  if (!isUsed(cell, view.task)) {
    return { color: palette.amber, alpha: 0.42 };
  }
  const color = cell.field === REFERENCE ? palette.sky : palette.lime;
  if (cell.particle === view.current) {
    return { color, alpha: 1 };
  }
  return { color, alpha: cell.particle < view.current ? 0.55 : 0.3 };
}

const labelOf = (cell: Cell) => {
  const name = PARTICLE_FIELDS[cell?.field ?? REFERENCE] ?? "";
  return name === "life" ? "寿命" : name;
};

function drawRow(
  paint: Paint,
  layout: Layout,
  at: { left: number; top: number },
  row: readonly Cell[],
  view: View
) {
  const { cellWidth, cellHeight } = layout;
  const loaded = isLoaded(row, view.task, view.current);
  for (const [column, cell] of row.entries()) {
    const { color, alpha } = styleOf(cell, view, loaded);
    const left = at.left + column * cellWidth;
    paint.globalAlpha = alpha;
    paint.fillStyle = color;
    paint.fillRect(left, at.top, cellWidth - 1, cellHeight - 3);
    const isCurrent = cell?.particle === view.current;
    if (layout.isWide && loaded && isCurrent && isUsed(cell, view.task)) {
      paint.globalAlpha = 1;
      paint.fillStyle = palette.background;
      paint.font = `${labelOf(cell) === "寿命" ? 8 : 10}px ${HUD_FONT}`;
      paint.textAlign = "center";
      paint.fillText(
        labelOf(cell),
        left + (cellWidth - 1) / 2,
        at.top + (cellHeight - 3) / 2 + 0.5
      );
    }
  }
  paint.globalAlpha = 1;
}

/** 参照から、オブジェクトの置き場所へ引く線。マスを横切らないよう、左の外側を通す。 */
function drawReference(
  paint: Paint,
  { cellWidth, cellHeight, isWide, top }: Layout,
  left: number,
  { rows }: MemoryMap,
  current: number
) {
  const row = rows.findIndex(
    (cells, index) => index > 0 && cells[0]?.particle === current
  );
  const x = left + (current + 0.5) * cellWidth;
  const y = top + (row + 0.5) * cellHeight - 1.5;
  const margin = isWide ? 9 : 4;
  paint.strokeStyle = palette.sky;
  paint.lineWidth = 1.5;
  paint.beginPath();
  paint.moveTo(x, top);
  paint.lineTo(x, top - margin * 0.6);
  paint.lineTo(left - margin, top - margin * 0.6);
  paint.lineTo(left - margin, y);
  paint.lineTo(left, y);
  paint.stroke();
}

function drawMap(paint: Paint, layout: Layout, index: number, view: View) {
  const map = MAPS[index];
  const left = layout.lefts[index];
  if (!map || left === undefined) {
    return;
  }
  const { isWide, top, cellHeight } = layout;
  paint.textAlign = "left";
  paint.fillStyle = palette.ink;
  paint.font = `${isWide ? 14 : 10}px ${HUD_FONT}`;
  paint.fillText(isWide ? map.name : map.short, left, top - (isWide ? 20 : 13));
  for (const [row, cells] of map.rows.entries()) {
    drawRow(paint, layout, { left, top: top + row * cellHeight }, cells, view);
  }
  if (map.key === "object") {
    drawReference(paint, layout, left, map, view.current);
  }
  const lines = map.rows.filter((row) =>
    isLoaded(row, view.task, view.current)
  ).length;
  const bottom = top + map.rows.length * cellHeight + (isWide ? 16 : 8);
  paint.textAlign = "left";
  paint.fillStyle = palette.muted;
  paint.font = `${isWide ? 13 : 9}px ${HUD_FONT}`;
  const bytes = (lines * LINE_BYTES).toLocaleString();
  paint.fillText(
    isWide ? `読み込んだ量：${lines} 行（${bytes} バイト）` : `${bytes} バイト`,
    left,
    bottom
  );
}

const CAPTIONS: Record<ParticleTask, string> = {
  move: "1 行は、CPU がまとめて読む 64 バイト。粒子の順に並べた AoS では、使わない色や寿命も一緒に読む。SoA は、使う 6 行だけを読む。",
  age: "使う値が 1 つだけなら、差は広がる。AoS は 16 個の寿命のためにすべての行を読むが、SoA は寿命の 1 行を読めば済む。",
};

export const demo: DemoModule = {
  alt: "粒子のデータのメモリ上での並べ方を、3 通り並べて比べるデモ。粒子ごとのオブジェクトの配列、1 本の配列に粒子の順に詰めた形、値の種類ごとの配列（SoA）について、CPU がまとめて読む 64 バイトを 1 行として描く。処理が進むと読み込んだ行に色が付き、使う値は緑、一緒に読み込まれるだけの値は黄色になる。同じ処理を実際に実行して測った時間も表示する。",
  camera: { position: [0, 0, 10], target: [0, 0, 0], fov: 40, orbit: false },
  studio: { floor: false, fog: false, shadows: false },
  controls: [
    {
      type: "select",
      key: "task",
      label: "行う処理",
      value: "move",
      options: [
        { value: "move", label: "位置の更新（12 個の値のうち 6 個を使う）" },
        { value: "age", label: "寿命を減らす（1 個だけ使う）" },
      ],
    },
    {
      type: "select",
      key: "count",
      label: "時間を測る粒子の数",
      value: "200000",
      options: [
        { value: "50000", label: "5 万" },
        { value: "200000", label: "20 万" },
        { value: "500000", label: "50 万" },
      ],
    },
  ],
  legend: [
    { color: palette.lime, label: "使う値" },
    { color: palette.amber, label: "一緒に読み込まれるだけの値" },
    { color: palette.sky, label: "参照（オブジェクトの置き場所）" },
  ],
  setup(context) {
    const { params } = context;
    let task: ParticleTask = "move";
    let count = 0;
    let run = particleLayouts(0);
    let clock = 0;
    let current = 0;
    let turn = 0;
    let samples: Record<ParticleLayout, number[]> = {
      object: [],
      packed: [],
      soa: [],
    };
    const picture = stagePicture(context, (paint, stage) => {
      const layout = layoutOf(stage);
      paint.textBaseline = "middle";
      for (const index of MAPS.keys()) {
        drawMap(paint, layout, index, { task, current });
      }
    });
    const chart = barChart(context, {
      title: "1 回の処理の時間（実測）",
      max: 1,
      height: 190,
    });

    /** 1 フレームに 1 つの並べ方だけを測る。平均は最近の SAMPLES 回で取る。 */
    const measure = (dt: number) => {
      const map = MAPS[turn % MAPS.length];
      turn++;
      if (!map) {
        return;
      }
      const start = performance.now();
      run(task, map.key, dt);
      const list = samples[map.key];
      list.push(performance.now() - start);
      if (list.length > SAMPLES) {
        list.shift();
      }
    };
    const averageOf = (key: ParticleLayout) => {
      const list = samples[key];
      return list.reduce((sum, value) => sum + value, 0) / (list.length || 1);
    };

    const restart = () => {
      clock = 0;
      samples = { object: [], packed: [], soa: [] };
    };

    return {
      update({ dt }) {
        const nextTask: ParticleTask =
          params["task"] === "age" ? "age" : "move";
        const nextCount = Number(params["count"]);
        const isChanged = nextTask !== task || nextCount !== count;
        if (nextCount !== count) {
          count = nextCount;
          run = particleLayouts(count);
        }
        if (isChanged) {
          task = nextTask;
          restart();
        }
        clock += dt;
        if (clock > SHOWN / PACE + HOLD) {
          clock = 0;
        }
        const next = Math.min(SHOWN - 1, Math.floor(clock * PACE));
        if (next !== current || isChanged) {
          current = next;
          picture.repaint();
        }
        if (dt > 0) {
          measure(1 / 60);
        }
        const averages = MAPS.map(({ key }) => averageOf(key));
        chart.draw(
          MAPS.map(({ key, short }, index) => ({
            value: averages[index] ?? 0,
            color: key === "soa" ? palette.lime : palette.muted,
            label: short,
          })),
          Math.max(0.1, ...averages) * 1.1
        );
        for (const [index, { name }] of MAPS.entries()) {
          context.readout(name, `${(averages[index] ?? 0).toFixed(2)} ms`);
        }
        context.caption(CAPTIONS[task]);
      },
    };
  },
};
