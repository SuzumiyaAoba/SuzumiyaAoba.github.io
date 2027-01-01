import { BoxGeometry, Mesh, Vector3 } from "three";
import { barChart } from "../../charts";
import {
  clamp,
  marker,
  mix,
  palette,
  rng,
  segments,
  smoothstep,
  standard,
} from "../../kit";
import type { DemoModule } from "../../types";
import { reserveRight } from "../../widgets";

/** 柱を並べる幅と、いちばん高い柱の高さの上限。 */
const SPAN = 8;
const TALLEST = 3.7;
const DEPTH = 0.7;
const FLASH_SECONDS = 0.7;

type Item = { name: string; color: string; weight: number };
type Preset = "five" | "skewed" | "ten";

const five = (weights: readonly [number, number, number, number, number]) => [
  { name: "薬草", color: "#9aa7b8", weight: weights[0] },
  { name: "弓矢", color: palette.lime, weight: weights[1] },
  { name: "鉄剣", color: palette.sky, weight: weights[2] },
  { name: "銀盾", color: palette.violet, weight: weights[3] },
  { name: "竜鱗", color: palette.amber, weight: weights[4] },
];
const PRESETS: Record<Preset, readonly Item[]> = {
  five: five([40, 25, 18, 12, 5]),
  skewed: five([70, 12, 9, 6, 3]),
  ten: [
    { name: "薬草", color: "#9aa7b8", weight: 26 },
    { name: "弓矢", color: palette.lime, weight: 18 },
    { name: "短剣", color: "#5fb39a", weight: 14 },
    { name: "革靴", color: "#c08457", weight: 11 },
    { name: "鉄剣", color: palette.sky, weight: 9 },
    { name: "銀盾", color: palette.violet, weight: 7 },
    { name: "指輪", color: palette.pink, weight: 6 },
    { name: "宝玉", color: palette.coral, weight: 4 },
    { name: "王冠", color: "#e8dc7a", weight: 3 },
    { name: "竜鱗", color: palette.amber, weight: 2 },
  ],
};
const isPreset = (value: unknown): value is Preset =>
  typeof value === "string" && value in PRESETS;

/** 柱を作る 1 切れ。column の列の、高さ bottom から height だけを占める。 */
type Piece = {
  id: number;
  item: number;
  column: number;
  bottom: number;
  height: number;
};
type ColumnState = "小" | "大" | "確定";
type Step = {
  pieces: Piece[];
  states: ColumnState[];
  note: string;
  /** この手順で動く 1 切れの、動く前の場所。 */
  moved?: Piece;
};

/** ボーズの方法で表を作り、途中の様子を 1 手順ずつ記録する。 */
function build(items: readonly Item[]) {
  const total = items.reduce((sum, { weight }) => sum + weight, 0);
  const heights = items.map(({ weight }) => (weight / total) * items.length);
  const probability = items.map(({ weight }) => weight / total);
  const cut = items.map(() => 1);
  const alias = items.map((_, index) => index);
  const states = heights.map((height): ColumnState =>
    height < 1 ? "小" : "大"
  );
  const pieces: Piece[] = heights.map((height, index) => ({
    id: index,
    item: index,
    column: index,
    bottom: 0,
    height,
  }));
  const steps: Step[] = [];
  const record = (note: string, moved?: Piece) => {
    steps.push({
      pieces: pieces.map((piece) => ({ ...piece })),
      states: [...states],
      note,
      ...(moved ? { moved } : {}),
    });
  };
  record(
    "重みを、平均が 1 になるように伸ばす。1 より低い列を「小」、1 以上の列を「大」に分ける。"
  );
  const small = states.flatMap((state, index) =>
    state === "小" ? [index] : []
  );
  const large = states.flatMap((state, index) =>
    state === "大" ? [index] : []
  );
  while (small.length > 0 && large.length > 0) {
    const s = small.pop() ?? 0;
    const l = large.pop() ?? 0;
    const own = heights[s] ?? 0;
    const gap = 1 - own;
    const rest = (heights[l] ?? 0) - gap;
    cut[s] = own;
    alias[s] = l;
    heights[l] = rest;
    const source = pieces[l];
    if (source) {
      source.height = rest;
    }
    const piece = {
      id: pieces.length,
      item: l,
      column: s,
      bottom: own,
      height: gap,
    };
    pieces.push(piece);
    states[s] = "確定";
    states[l] = rest < 1 ? "小" : "大";
    (rest < 1 ? small : large).push(l);
    record(
      `「大」の${items[l]?.name ?? ""}から ${gap.toFixed(2)} を切り取り、「小」の${items[s]?.name ?? ""}の空きに載せる。${items[s]?.name ?? ""}の列は、これで決まり。`,
      { ...piece, column: l, bottom: rest }
    );
  }
  states.fill("確定");
  record(
    "どの列も高さが 1 になり、入っている品物は多くても 2 つ。これで表が完成した。"
  );
  return { steps, cut, alias, probability };
}

export const demo: DemoModule = {
  alt: "重みの違う品物の抽選を、エイリアス法で行うデモ。重みを平均が 1 になるように伸ばした柱から始め、1 より高い列を切り取って、1 より低い列の上に載せ、どの列も高さ 1 にそろえる。1 つの列に入る品物は、多くても 2 つになる。抽選では、列を 1 つ選び、0 から 1 の乱数の高さにある色の品物を出す。図には、出た割合と、もとの重みを並べる。",
  camera: { position: [0, 2.75, 10.6], target: [0, 1.22, 0], fov: 30 },
  controls: [
    {
      type: "select",
      key: "preset",
      label: "品物と重み（%）",
      value: "five",
      options: [
        { value: "five", label: "5 品：40・25・18・12・5" },
        { value: "skewed", label: "5 品：70・12・9・6・3" },
        { value: "ten", label: "10 品：26 から 2 まで" },
      ],
    },
    {
      type: "range",
      key: "rate",
      label: "1 秒の抽選回数",
      min: 1,
      max: 200,
      step: 1,
      value: 4,
    },
  ],
  legend: [
    { color: palette.ink, label: "選んだ列（枠）と、乱数の高さ（点）" },
    { color: palette.muted, label: "高さ 1 の線" },
  ],
  setup(context) {
    const { scene, params } = context;
    reserveRight(context, 30, 262);
    const box = context.track(new BoxGeometry(1, 1, 1));
    const line = segments([], palette.ink, {
      width: 1.5,
      dashed: true,
      opacity: 0.65,
    });
    const frame = segments([], palette.ink, { width: 2.6 });
    const dot = marker(palette.ink, 0.1);
    const result = context.label("", { tone: "strong", size: "md" });
    scene.add(line, frame, dot, result);
    const chart = barChart(context, {
      title: "出た割合（横線がもとの重み）",
      max: 0.5,
    });

    const random = rng(12);
    let items: readonly Item[] = [];
    let table = build(PRESETS.five);
    let preset: Preset | null = null;
    let blocks: Mesh[] = [];
    let tags: { state: ReturnType<typeof context.label> }[] = [];
    let labels: ReturnType<typeof context.label>[] = [];
    let unit = 1;
    let pitch = 1;
    let stepIndex = 0;
    let stepTime = 0;
    let budget = 0;
    let flash = 0;
    let draws = 0;
    let tally: number[] = [];

    const columnX = (column: number) =>
      (column - (items.length - 1) / 2) * pitch;
    /** 品物の名前の下に「大」「小」「確定」を書く高さ。狭い画面では、行の間を広げる。 */
    let stateY = -0.68;
    context.onResize((width) => {
      stateY = width < 520 ? -0.98 : -0.68;
      for (const { state } of tags) {
        state.position.y = stateY;
      }
    });

    const clearBlocks = () => {
      scene.remove(...blocks, ...labels);
      for (const { material } of blocks) {
        if (!Array.isArray(material)) {
          material.dispose();
        }
      }
    };
    const begin = (next: Preset) => {
      clearBlocks();
      preset = next;
      items = PRESETS[next];
      table = build(items);
      pitch = Math.min(1.55, SPAN / items.length);
      const highest = Math.max(...table.probability) * items.length;
      unit = Math.min(1.7, TALLEST / highest);
      blocks = (table.steps.at(-1)?.pieces ?? []).map(({ item }) => {
        const block = new Mesh(
          box,
          standard(items[item]?.color ?? palette.ink, {
            roughness: 0.55,
            emissive: 0.12,
          })
        );
        block.castShadow = true;
        block.receiveShadow = true;
        return block;
      });
      tags = items.map((_, column) => {
        const state = context.label("", { tone: "muted" });
        state.position.set(columnX(column), stateY, DEPTH / 2);
        return { state };
      });
      labels = [
        ...items.map(({ name, color }, column) => {
          const label = context.label(name, {
            color,
            short: items.length > 5 ? name.slice(0, 1) : name,
          });
          label.position.set(columnX(column), -0.3, DEPTH / 2);
          return label;
        }),
        ...tags.map(({ state }) => state),
      ];
      scene.add(...blocks, ...labels);
      const end = columnX(items.length - 1) + pitch * 0.62;
      line.setPoints([
        new Vector3(-end, unit, DEPTH / 2),
        new Vector3(end, unit, DEPTH / 2),
      ]);
      stepIndex = 0;
      stepTime = 0;
      budget = 0;
      flash = 0;
      draws = 0;
      tally = items.map(() => 0);
    };

    /** 手順の途中の柱を描く。progress は、この手順の進み具合。 */
    const drawBlocks = (step: Step, before: Step, progress: number) => {
      for (const [index, block] of blocks.entries()) {
        const piece = step.pieces[index];
        block.visible = piece !== undefined;
        if (!piece) {
          continue;
        }
        const from =
          before.pieces[index] ??
          (step.moved?.id === piece.id ? step.moved : piece);
        const height = Math.max(
          1e-3,
          mix(from.height, piece.height, progress) * unit
        );
        const lift =
          from.column === piece.column
            ? 0
            : Math.sin(Math.PI * progress) * 0.55;
        block.scale.set(pitch * 0.8, height, DEPTH);
        block.position.set(
          mix(columnX(from.column), columnX(piece.column), progress),
          mix(from.bottom, piece.bottom, progress) * unit + height / 2 + lift,
          0
        );
      }
      for (const [column, { state }] of tags.entries()) {
        state.setText(step.states[column] ?? "");
      }
    };

    /** 列を 1 つ選び、0〜1 の乱数で、下の品物か上の品物かを決める。 */
    const draw = () => {
      const column = Math.floor(random() * items.length);
      const height = random();
      const item =
        height < (table.cut[column] ?? 1)
          ? column
          : (table.alias[column] ?? column);
      tally[item] = (tally[item] ?? 0) + 1;
      draws++;
      flash = FLASH_SECONDS;
      const x = columnX(column);
      const half = pitch * 0.44;
      const z = DEPTH / 2 + 0.03;
      const corners = [
        new Vector3(x - half, -0.04, z),
        new Vector3(x + half, -0.04, z),
        new Vector3(x + half, unit + 0.04, z),
        new Vector3(x - half, unit + 0.04, z),
      ];
      frame.setPoints(
        corners.flatMap((corner, index) => [
          corner,
          corners[(index + 1) % 4] ?? corner,
        ])
      );
      dot.position.set(x, height * unit, z + 0.08);
      result.setText(items[item]?.name ?? "");
      result.setColor(items[item]?.color ?? palette.ink);
      result.position.set(x, unit + 0.42, z);
    };

    const showChart = () => {
      chart.draw(
        items.map(({ name, color }, index) => ({
          value: draws > 0 ? (tally[index] ?? 0) / draws : 0,
          color,
          mark: table.probability[index] ?? 0,
          label: name,
        })),
        Math.max(...table.probability) * 1.3
      );
    };

    return {
      update({ dt }) {
        const next = params["preset"];
        if (isPreset(next) && next !== preset) {
          begin(next);
        }
        const last = table.steps.length - 1;
        const seconds = items.length > 5 ? 1.2 : 1.8;
        const isBuilding = stepIndex < last;
        stepTime += dt;
        if (isBuilding && stepTime > seconds) {
          stepTime = 0;
          stepIndex++;
        }
        const step = table.steps[stepIndex];
        const before = table.steps[Math.max(0, stepIndex - 1)];
        if (!(step && before)) {
          return;
        }
        const progress = smoothstep(0, 1, clamp(stepTime / (seconds * 0.6)));
        drawBlocks(step, before, progress);

        const isDrawing = stepIndex === last && stepTime > seconds;
        if (isDrawing) {
          budget += dt * Number(params["rate"]);
          while (budget >= 1) {
            budget -= 1;
            draw();
          }
        }
        flash = Math.max(0, flash - dt);
        const isShown = flash > 0;
        frame.visible = isShown;
        dot.visible = isShown;
        result.visible = isShown;
        showChart();
        context.readout("抽選の回数", String(draws));
        context.readout("1 回の比較（エイリアス法）", "1 回");
        const linear = table.probability.reduce(
          (sum, p, index) => sum + p * (index + 1),
          0
        );
        context.readout(
          "1 回の比較（先頭から順に足す）",
          `平均 ${linear.toFixed(1)} 回`
        );
        context.caption(
          isDrawing
            ? "列を 1 つ選び（白い枠）、0〜1 の乱数の高さ（白い点）にある色の品物を出す。"
            : step.note
        );
      },
      dispose: clearBlocks,
    };
  },
};
