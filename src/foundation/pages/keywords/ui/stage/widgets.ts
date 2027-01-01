import { Mesh, MeshBasicMaterial, SphereGeometry } from "three";
import type { ColorRepresentation } from "three";
import { marker } from "./kit";
import type { DemoContext } from "./types";

type GraphSeries = {
  fn: (t: number) => number;
  color: string;
  label?: string;
  dashed?: boolean;
};

const SVG = "http://www.w3.org/2000/svg";
const WIDTH = 200;
const HEIGHT = 112;
const PAD_LEFT = 20;
const PAD_BOTTOM = 12;
const AXIS_COLOR = "#5f5a53";
/** 目盛りの文字の大きさ。 */
const TICK_SIZE = 9;
/** 縦軸の上限がこれ以下なら 1 を基準の線として描き、超えるなら上限の値だけを書く。 */
const UNIT_SCALE_MAX = 3;

const svgElement = <K extends keyof SVGElementTagNameMap>(
  name: K,
  attributes: Record<string, string | number>
) => {
  const element = document.createElementNS(SVG, name);
  for (const [key, value] of Object.entries(attributes)) {
    element.setAttribute(key, String(value));
  }
  return element;
};

const tickText = (value: number) => String(Number(value.toPrecision(2)));

const seriesKey = (series: readonly GraphSeries[]) =>
  series
    .map((item) => `${item.color}|${item.label ?? ""}|${item.dashed ?? false}`)
    .join("\n");

/**
 * HUD に置く小さなグラフ。横軸は t = 0〜1（xMax で変更可）。
 * setSeries で関数を差し替え、setMarker で現在位置の点を動かす。
 */
export function hudGraph(
  context: DemoContext,
  options: {
    title: string;
    min?: number;
    max?: number;
    xMax?: number;
    xLabel?: string;
    /** 横軸の左端に書く文字。 */
    xStart?: string;
    samples?: number;
  }
) {
  const min = options.min ?? 0;
  const max = options.max ?? 1;
  const xMax = options.xMax ?? 1;
  const samples = options.samples ?? 100;
  const plotWidth = WIDTH - PAD_LEFT;
  const plotHeight = HEIGHT - PAD_BOTTOM;
  const overflow = (max - min) * 0.05;
  const sx = (t: number) => PAD_LEFT + (t / xMax) * plotWidth;
  const sy = (value: number) =>
    plotHeight - ((value - min) / (max - min)) * plotHeight;

  const container = document.createElement("figure");
  container.className = "keyword-stage-graph";
  const caption = document.createElement("figcaption");
  caption.textContent = options.title;
  const svg = svgElement("svg", { viewBox: `0 -6 ${WIDTH} ${HEIGHT + 8}` });
  const axis = { stroke: AXIS_COLOR, "stroke-width": 1 };
  // 横軸は 0 の高さに引く。0 が範囲の外なら、範囲の端に引く
  const base = Math.min(max, Math.max(min, 0));
  svg.append(
    svgElement("line", {
      x1: PAD_LEFT,
      x2: WIDTH,
      y1: sy(base),
      y2: sy(base),
      ...axis,
    }),
    svgElement("line", {
      x1: PAD_LEFT,
      x2: PAD_LEFT,
      y1: sy(min),
      y2: sy(max),
      ...axis,
    })
  );
  const showsUnit = min < 1 && max >= 1 && max <= UNIT_SCALE_MAX;
  if (showsUnit) {
    svg.append(
      svgElement("line", {
        x1: PAD_LEFT,
        x2: WIDTH,
        y1: sy(1),
        y2: sy(1),
        ...axis,
        "stroke-dasharray": "3 3",
      })
    );
  }
  const text = (content: string, x: number, y: number, anchor = "end") => {
    const node = svgElement("text", {
      x,
      y,
      "text-anchor": anchor,
      fill: "#a39e96",
      "font-size": TICK_SIZE,
    });
    node.textContent = content;
    return node;
  };
  svg.append(text(tickText(base), PAD_LEFT - 3, sy(base) + 3));
  const topValue = showsUnit ? 1 : max;
  // 横軸とほとんど重なる高さなら、上限の値は書かない
  if (sy(base) - sy(topValue) > TICK_SIZE) {
    svg.append(text(tickText(topValue), PAD_LEFT - 3, sy(topValue) + 3));
  }
  if (options.xLabel) {
    svg.append(text(options.xLabel, WIDTH, HEIGHT + 1));
  }
  if (options.xStart) {
    svg.append(text(options.xStart, PAD_LEFT, HEIGHT + 1, "start"));
  }
  const cursor = svgElement("line", {
    y1: sy(min),
    y2: sy(max),
    stroke: "#e9e5df",
    "stroke-opacity": 0.35,
    "stroke-dasharray": "2 3",
    // setMarker で位置が決まるまで出さない
    visibility: "hidden",
  });
  svg.append(cursor);
  const seriesGroup = svgElement("g", { fill: "none", "stroke-width": 2 });
  const dotGroup = svgElement("g", {});
  svg.append(seriesGroup, dotGroup);
  const legend = document.createElement("div");
  legend.className = "keyword-stage-graph-legend";
  container.append(caption, svg, legend);
  context.hud(container);

  let current: readonly GraphSeries[] = [];
  let shownKey = "";
  const paths: SVGPathElement[] = [];
  const dots: SVGCircleElement[] = [];

  /** 系列の本数・色・名前が変わったときだけ、線と凡例を作り直す。 */
  const rebuild = (series: readonly GraphSeries[]) => {
    seriesGroup.replaceChildren();
    dotGroup.replaceChildren();
    legend.replaceChildren();
    paths.length = 0;
    dots.length = 0;
    for (const item of series) {
      const path = svgElement("path", {
        stroke: item.color,
        "stroke-linejoin": "round",
        ...(item.dashed ? { "stroke-dasharray": "4 3" } : {}),
      });
      paths.push(path);
      seriesGroup.append(path);
      const dot = svgElement("circle", {
        r: 3.2,
        fill: item.color,
        visibility: "hidden",
      });
      dots.push(dot);
      dotGroup.append(dot);
      if (item.label) {
        const entry = document.createElement("span");
        entry.className = "keyword-stage-graph-key";
        entry.style.setProperty("--key-color", item.color);
        entry.textContent = item.label;
        legend.append(entry);
      }
    }
  };

  const setSeries = (series: readonly GraphSeries[]) => {
    current = series;
    const key = seriesKey(series);
    if (key !== shownKey) {
      shownKey = key;
      rebuild(series);
    }
    for (const [index, item] of series.entries()) {
      let d = "";
      for (let sample = 0; sample <= samples; sample++) {
        const t = (sample / samples) * xMax;
        const value = Math.min(
          max + overflow,
          Math.max(min - overflow, item.fn(t))
        );
        d += `${sample === 0 ? "M" : "L"}${sx(t).toFixed(1)} ${sy(value).toFixed(1)}`;
      }
      paths[index]?.setAttribute("d", d);
    }
  };

  const setMarker = (t: number) => {
    const clamped = Math.min(xMax, Math.max(0, t));
    cursor.setAttribute("x1", sx(clamped).toFixed(1));
    cursor.setAttribute("x2", sx(clamped).toFixed(1));
    cursor.setAttribute("visibility", "visible");
    for (const [index, item] of current.entries()) {
      const dot = dots[index];
      if (dot) {
        const value = Math.min(max, Math.max(min, item.fn(clamped)));
        dot.setAttribute("cx", sx(clamped).toFixed(1));
        dot.setAttribute("cy", sy(value).toFixed(1));
        dot.setAttribute("visibility", "visible");
      }
    }
  };

  const setVisible = (visible: boolean) => {
    container.hidden = !visible;
  };

  const setTitle = (title: string) => {
    caption.textContent = title;
  };

  return { setSeries, setMarker, setVisible, setTitle, element: container };
}

/** HUD の図に書く文字の書体。大きさは「22px」のように前に付ける。 */
export const HUD_FONT = '"Hiragino Sans", "Noto Sans JP", sans-serif';
/** HUD の図に書く、コードや記号列の書体。 */
export const HUD_CODE_FONT = "ui-monospace, Menlo, Consolas, monospace";

/** 図の表示の幅（rem）。省くと既定の 13.5rem。 */
export function setGraphWidth(figure: HTMLElement, rem: number) {
  figure.style.setProperty("--graph-width", `${rem}rem`);
}

/**
 * HUD に置く、2D キャンバスに自分で描く図の枠。キャンバスの画素数は表示の 2 倍で、
 * 幅は rem を省くと 432（13.5rem）、height は画素数での高さ。
 */
export function hudCanvas(
  context: DemoContext,
  options: { title: string; height: number; rem?: number }
) {
  const figure = document.createElement("figure");
  figure.className = "keyword-stage-graph";
  const caption = document.createElement("figcaption");
  caption.textContent = options.title;
  const canvas = document.createElement("canvas");
  const rem = options.rem ?? 13.5;
  canvas.width = rem * 32;
  canvas.height = options.height;
  setGraphWidth(figure, rem);
  figure.append(caption, canvas);
  context.hud(figure);
  const setTitle = (title: string) => {
    caption.textContent = title;
  };
  const setVisible = (visible: boolean) => {
    figure.hidden = !visible;
  };
  return { canvas, paint: canvas.getContext("2d"), setTitle, setVisible };
}

/** HUD の図や数値欄が、描画面に重なる広い画面か。境目は globals.css の keyword-stage-data に合わせる。 */
export const isHudOverStage = () =>
  window.matchMedia("(width >= 48rem)").matches;
/** 構図を決めるときの縦横比（runtime.ts と同じ）。 */
const DESIGN_ASPECT = 16 / 9;

/**
 * 広い画面で、右側に図のための場所（幅 width px）を空け、場面を左へ寄せる。
 * 図が描画面の下に並ぶ狭い画面では、場面を幅いっぱいに描く。fov はデモの camera.fov。
 */
export function reserveRight(
  { camera, onResize }: DemoContext,
  fov: number,
  width: number
) {
  onResize((stageWidth, stageHeight) => {
    if (!isHudOverStage()) {
      camera.clearViewOffset();
      return;
    }
    const free = Math.max(1, stageWidth - width);
    const wider = Math.max(1, (DESIGN_ASPECT * stageHeight) / free);
    const half = Math.tan((fov * Math.PI) / 360) * wider;
    camera.fov = (Math.atan(half) * 360) / Math.PI;
    camera.setViewOffset(
      stageWidth,
      stageHeight,
      width / 2,
      0,
      stageWidth,
      stageHeight
    );
  });
}

/**
 * 場面全体を、描画面の幅と高さに対する割合 (right, down) だけずらし、zoom 倍で描く。
 * 小窓や図に重ならない所へ寄せるときに使う。広い画面と狭い画面で別の値を渡す。
 */
export function shiftScene(
  { camera, onResize }: DemoContext,
  shifts: Record<
    "wide" | "narrow",
    { right: number; down: number; zoom?: number }
  >
) {
  onResize((width, height) => {
    const { right, down, zoom } = shifts[isHudOverStage() ? "wide" : "narrow"];
    camera.zoom = zoom ?? 1;
    camera.setViewOffset(
      width,
      height,
      -right * width,
      -down * height,
      width,
      height
    );
  });
}

/** ドラッグできる制御点。見た目は光る球と、当たり判定用の少し大きい透明球。 */
export function handle(color: ColorRepresentation, radius = 0.11) {
  const visual = marker(color, radius);
  const hit = new Mesh(
    new SphereGeometry(radius * 2.4, 12, 8),
    new MeshBasicMaterial({ visible: false })
  );
  visual.add(hit);
  return visual;
}

/**
 * 時間とともに値を流していくグラフ。push(values) で各系列の最新値を足す。
 * seconds を指定したときは push(values, dt) と呼ぶ。画面の更新頻度によらず、
 * 横幅がその秒数になるように間引く。
 */
export function historyGraph(
  context: DemoContext,
  options: {
    title: string;
    min: number;
    max: number;
    length?: number;
    seconds?: number;
    series: readonly { color: string; label?: string; dashed?: boolean }[];
  }
) {
  const length = options.length ?? 240;
  const interval =
    options.seconds === undefined ? 0 : options.seconds / (length - 1);
  let elapsed = 0;
  const graph = hudGraph(context, {
    title: options.title,
    min: options.min,
    max: options.max,
    samples: length - 1,
  });
  const buffers = options.series.map(() => Array.from({ length }, () => 0));
  let started = false;
  const valueAt = (buffer: readonly number[], t: number) =>
    buffer[Math.min(length - 1, Math.round(t * (length - 1)))] ?? 0;
  const append = (values: readonly number[]) => {
    for (const [index, buffer] of buffers.entries()) {
      const value = Math.min(
        options.max,
        Math.max(options.min, values[index] ?? 0)
      );
      // 最初の値で埋めておき、空の区間が 0 に張り付いて見えないようにする
      if (!started) {
        buffer.fill(value);
      }
      buffer.shift();
      buffer.push(value);
    }
    started = true;
  };
  const push = (values: readonly number[], dt = 0) => {
    if (interval === 0) {
      append(values);
    } else {
      elapsed += dt;
      while (elapsed >= interval) {
        elapsed -= interval;
        append(values);
      }
    }
    graph.setSeries(
      options.series.map((item, index) => ({
        ...item,
        fn: (t: number) => valueAt(buffers[index] ?? [], t),
      }))
    );
    graph.setMarker(1);
  };
  const clear = () => {
    started = false;
  };
  return {
    push,
    clear,
    setVisible: graph.setVisible,
    setTitle: graph.setTitle,
  };
}
