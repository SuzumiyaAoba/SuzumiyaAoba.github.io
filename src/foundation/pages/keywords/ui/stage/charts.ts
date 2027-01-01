import { clamp, palette } from "./kit";
import type { DemoContext } from "./types";
import { HUD_FONT, hudCanvas, isHudOverStage } from "./widgets";

const AXIS = "#5f5a53";
const TEXT = "#a39e96";

/** 棒グラフの 1 本。mark は比べる値で、棒に重ねた横線で示す。 */
export type Bar = {
  value: number;
  color: string;
  mark?: number;
  label?: string;
};

/**
 * 棒グラフ。縦軸は 0〜max で、超えた分は切る。max は描くたびに変えてもよい。
 * reference の高さに破線を引き、その値を縦軸に書く。
 */
export function barChart(
  context: DemoContext,
  options: {
    title: string;
    max: number;
    height?: number;
    reference?: { value: number; text: string };
    /** 横軸の左端と右端に書く文字。 */
    ends?: readonly [string, string];
  }
) {
  const { canvas, paint, setTitle, setVisible } = hudCanvas(context, {
    title: options.title,
    height: options.height ?? 224,
  });
  const left = options.reference ? 44 : 4;
  const right = canvas.width - 4;
  const top = 12;
  const bottom = canvas.height - 34;

  const draw = (bars: readonly Bar[], max = options.max) => {
    if (!paint) {
      return;
    }
    const yOf = (value: number) => bottom - clamp(value / max) * (bottom - top);
    paint.clearRect(0, 0, canvas.width, canvas.height);
    const pitch = (right - left) / Math.max(1, bars.length);
    const width = pitch * 0.76;
    paint.font = `19px ${HUD_FONT}`;
    for (const [index, bar] of bars.entries()) {
      const x = left + (index + 0.5) * pitch;
      paint.fillStyle = bar.color;
      paint.fillRect(
        x - width / 2,
        yOf(bar.value),
        width,
        bottom - yOf(bar.value)
      );
      if (bar.mark !== undefined) {
        paint.fillStyle = palette.ink;
        paint.fillRect(x - pitch * 0.46, yOf(bar.mark) - 1.5, pitch * 0.92, 3);
      }
      if (bar.label) {
        paint.fillStyle = TEXT;
        paint.textAlign = "center";
        paint.fillText(bar.label, x, bottom + 25);
      }
    }
    paint.fillStyle = AXIS;
    paint.fillRect(left, bottom, right - left, 2);
    if (options.reference) {
      const y = yOf(options.reference.value);
      paint.strokeStyle = palette.ink;
      paint.lineWidth = 2;
      paint.setLineDash([6, 5]);
      paint.beginPath();
      paint.moveTo(left, y);
      paint.lineTo(right, y);
      paint.stroke();
      paint.setLineDash([]);
      paint.fillStyle = TEXT;
      paint.textAlign = "right";
      paint.fillText(options.reference.text, left - 8, y + 7);
      paint.fillText("0", left - 8, bottom + 7);
    }
    if (options.ends) {
      paint.fillStyle = TEXT;
      paint.textAlign = "left";
      paint.fillText(options.ends[0], left, bottom + 25);
      paint.textAlign = "right";
      paint.fillText(options.ends[1], right, bottom + 25);
    }
  };
  return { draw, setTitle, setVisible };
}

export type Curve = {
  color: string;
  /** 折れ線の点。x は標本の数、y は誤差（0〜1）。 */
  points: readonly (readonly [x: number, y: number])[];
};

const percentText = (value: number) =>
  `${Number((value * 100).toPrecision(2))}%`;

/** from から to までにある、10 倍ごとの目盛り。 */
const tens = (from: number, to: number) => {
  const first = Math.ceil(Math.log10(from) - 1e-9);
  const last = Math.floor(Math.log10(to) + 1e-9);
  return Array.from(
    { length: Math.max(0, last - first + 1) },
    (_, index) => 10 ** (first + index)
  );
};

/** 折れ線の上の、x での値。両対数の目盛りで補う。 */
const valueAt = ({ points }: Curve, x: number) => {
  const next = points.findIndex(([px]) => px >= x);
  const b = points[next === -1 ? points.length - 1 : next];
  const a = points[Math.max(0, next - 1)];
  if (!(a && b) || a[0] >= b[0] || next === -1) {
    return b?.[1] ?? 0;
  }
  const t = Math.log(x / a[0]) / Math.log(b[0] / a[0]);
  return a[1] * (b[1] / a[1]) ** t;
};

/** 標本の数と誤差の関係を、両対数の折れ線で描く図。目盛りは 10 倍ごとに付ける。 */
export function convergenceChart(
  context: DemoContext,
  options: {
    title: string;
    xMax: number;
    yMin: number;
    yMax: number;
    height?: number;
    /** 広い画面で、描画面に重ねるときの幅。 */
    rem?: number;
  }
) {
  const { canvas, paint, setTitle, setVisible } = hudCanvas(context, {
    title: options.title,
    height: options.height ?? 268,
    ...(options.rem !== undefined && isHudOverStage()
      ? { rem: options.rem }
      : {}),
  });
  // 縦の目盛りの、最も長い文字が入る幅を左に空ける
  const left =
    16 +
    12 *
      Math.max(
        3,
        ...tens(options.yMin, options.yMax).map((y) => percentText(y).length)
      );
  const right = canvas.width - 26;
  const top = 10;
  const bottom = canvas.height - 34;
  const xOf = (x: number) =>
    left + clamp(Math.log(x) / Math.log(options.xMax)) * (right - left);
  const yOf = (y: number) =>
    bottom -
    clamp(
      Math.log(Math.max(y, 1e-9) / options.yMin) /
        Math.log(options.yMax / options.yMin)
    ) *
      (bottom - top);

  /** marker は、今の標本の数。 */
  const draw = (curves: readonly Curve[], marker: number) => {
    if (!paint) {
      return;
    }
    paint.clearRect(0, 0, canvas.width, canvas.height);
    paint.font = `19px ${HUD_FONT}`;
    paint.lineWidth = 1.5;
    paint.strokeStyle = palette.faint;
    paint.fillStyle = TEXT;
    paint.beginPath();
    paint.textAlign = "center";
    for (const x of tens(1, options.xMax)) {
      paint.moveTo(xOf(x), top);
      paint.lineTo(xOf(x), bottom);
      paint.fillText(String(x), xOf(x), bottom + 25);
    }
    paint.textAlign = "right";
    for (const y of tens(options.yMin, options.yMax)) {
      paint.moveTo(left, yOf(y));
      paint.lineTo(right, yOf(y));
      paint.fillText(percentText(y), left - 8, yOf(y) + 7);
    }
    paint.stroke();
    paint.fillStyle = AXIS;
    paint.fillRect(xOf(marker) - 1, top, 2, bottom - top);
    for (const curve of curves) {
      paint.strokeStyle = curve.color;
      paint.lineWidth = 4;
      paint.lineJoin = "round";
      paint.beginPath();
      for (const [x, y] of curve.points) {
        paint.lineTo(xOf(x), yOf(y));
      }
      paint.stroke();
      paint.fillStyle = curve.color;
      paint.beginPath();
      paint.arc(xOf(marker), yOf(valueAt(curve, marker)), 7, 0, Math.PI * 2);
      paint.fill();
    }
  };
  return { draw, valueAt, setTitle, setVisible };
}
