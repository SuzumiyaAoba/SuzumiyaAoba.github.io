import { palette } from "./kit";
import type { DemoContext } from "./types";
import { setGraphWidth } from "./widgets";
import { length2 } from "./numeric";

const SVG = "http://www.w3.org/2000/svg";

/** SVG の要素を作る。 */
export function svg<K extends keyof SVGElementTagNameMap>(
  name: K,
  attributes: Record<string, string | number>,
  text?: string
) {
  const element = document.createElementNS(SVG, name);
  for (const [key, value] of Object.entries(attributes)) {
    element.setAttribute(key, String(value));
  }
  if (text !== undefined) {
    element.textContent = text;
  }
  return element;
}

/** 画面の右下に置く図の枠。width と height は図の中の座標の大きさ、rem は表示する幅。 */
export function diagramPanel(
  context: DemoContext,
  options: { title: string; width: number; height: number; rem?: number }
) {
  const container = document.createElement("figure");
  container.className = "keyword-stage-graph";
  const caption = document.createElement("figcaption");
  caption.textContent = options.title;
  const root = svg("svg", {
    viewBox: `0 0 ${options.width} ${options.height}`,
  });
  setGraphWidth(container, options.rem ?? 16);
  container.append(caption, root);
  context.hud(container);
  return { root, container, caption };
}

/** 始点、曲がりを決める点、終点。 */
export type Bend = readonly [number, number, number, number, number, number];

const HEAD_LENGTH = 8;
const HEAD_HALF_WIDTH = 4;

/** 曲がった矢印。矢じりは、終点に入る向きに合わせる。 */
export function bentArrow([sx, sy, cx, cy, ex, ey]: Bend, color: string) {
  const length = length2(ex - cx, ey - cy);
  const dx = (ex - cx) / length;
  const dy = (ey - cy) / length;
  const bx = ex - dx * HEAD_LENGTH;
  const by = ey - dy * HEAD_LENGTH;
  const line = svg("path", {
    d: `M${sx} ${sy} Q${cx} ${cy} ${bx} ${by}`,
    fill: "none",
    "stroke-linecap": "round",
  });
  const head = svg("polygon", {
    points: [
      [ex, ey],
      [bx - dy * HEAD_HALF_WIDTH, by + dx * HEAD_HALF_WIDTH],
      [bx + dy * HEAD_HALF_WIDTH, by - dx * HEAD_HALF_WIDTH],
    ]
      .map((point) => point.join(","))
      .join(" "),
  });
  const node = svg("g", {});
  node.append(line, head);
  const paint = (next: string, width = 1.6) => {
    line.setAttribute("stroke", next);
    line.setAttribute("stroke-width", String(width));
    head.setAttribute("fill", next);
  };
  paint(color);
  return { node, paint };
}

type Column = {
  title: string;
  x: number;
  anchor?: "start" | "end";
};
/** 表の 1 行。color は 1 列目の色、glow は書き込まれた直後の明るさ（0〜1）。 */
export type TableRow = {
  cells: readonly string[];
  color?: string;
  glow?: number;
};

const ROW_HEIGHT = 22;

/** 値が書き換わる表。行の数は rows で決め、足りない行は空のままにする。 */
export function tablePanel(
  context: DemoContext,
  options: {
    title: string;
    width: number;
    rem: number;
    rows: number;
    columns: readonly Column[];
  }
) {
  const { width, rows, columns } = options;
  const { root, caption } = diagramPanel(context, {
    title: options.title,
    width,
    height: (rows + 1) * ROW_HEIGHT,
    rem: options.rem,
  });
  const lineOf = (row: number, attributes: Record<string, string | number>) =>
    columns.map(({ x, anchor }) => {
      const cell = svg("text", {
        x,
        y: row * ROW_HEIGHT + 15,
        "text-anchor": anchor ?? "start",
        ...attributes,
      });
      root.append(cell);
      return cell;
    });
  const header = lineOf(0, { fill: palette.muted, "font-size": 11 });
  for (const [index, cell] of header.entries()) {
    cell.textContent = columns[index]?.title ?? "";
  }
  const lines = Array.from({ length: rows }, (_, index) => {
    const top = (index + 1) * ROW_HEIGHT;
    const band = svg("rect", {
      x: 0,
      y: top,
      width,
      height: ROW_HEIGHT - 2,
      rx: 3,
      "fill-opacity": 0,
    });
    root.append(
      svg("line", {
        x1: 0,
        x2: width,
        y1: top - 1,
        y2: top - 1,
        stroke: "#35322e",
      }),
      band
    );
    return { band, cells: lineOf(index + 1, { "font-size": 13 }) };
  });
  const setTitle = (title: string) => {
    caption.textContent = title;
  };
  const paint = (content: readonly TableRow[]) => {
    for (const [index, { band, cells }] of lines.entries()) {
      const row = content[index];
      const color = row?.color ?? palette.ink;
      band.setAttribute("fill", color);
      band.setAttribute("fill-opacity", String((row?.glow ?? 0) * 0.35));
      for (const [column, cell] of cells.entries()) {
        cell.textContent = row?.cells[column] ?? "";
        cell.setAttribute("fill", column === 0 ? palette.ink : color);
      }
    }
  };
  return { paint, setTitle };
}
