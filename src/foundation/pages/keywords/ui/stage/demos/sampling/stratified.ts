import { Vector3 } from "three";
import { convergenceChart } from "../../charts";
import type { Curve } from "../../charts";
import { canvasPicture, flatStage, pixelPicture } from "../../flat-stage";
import { TAU, clamp, fixedStep, mix, palette, rng, segments } from "../../kit";
import type { DemoModule } from "../../types";

type Point = readonly [x: number, y: number];
type Method = "random" | "stratified" | "grid";

/** 絵の画素数と、1 画素を描く大きさ。 */
const COLUMNS = 24;
const ROWS = 17;
const CELL_WIDE = 26;
const CELL_NARROW = 8;
/** 1 画素を拡大した絵を描くキャンバスの大きさ。 */
const ZOOM = 640;
const TURN_SPEED = 0.09;
/** 1 秒に標本点を選び直す回数。 */
const REDRAWS = 10;
const MOST_SIDE = 8;

/** 1 画素の中の標本点。画素を side × side の区画に分ける。 */
function samplesFor(method: Method, side: number, random: () => number) {
  return Array.from({ length: side * side }, (_, index): Point => {
    const column = index % side;
    const row = Math.floor(index / side);
    if (method === "random") {
      return [random(), random()];
    }
    if (method === "stratified") {
      return [(column + random()) / side, (row + random()) / side];
    }
    return [(column + 0.5) / side, (row + 0.5) / side];
  });
}

/** 絵の中心で回る星形の頂点。 */
const starAt = (angle: number): Point[] =>
  Array.from({ length: 10 }, (_, index) => {
    const radius = index % 2 === 0 ? 8.1 : 3.7;
    const turn = angle + (index / 10) * TAU;
    return [
      COLUMNS / 2 + Math.cos(turn) * radius,
      ROWS / 2 + Math.sin(turn) * radius,
    ];
  });

/** 点が多角形の内側にあるか。右へ伸ばした線が、辺を奇数回横切れば内側。 */
function isInside(polygon: readonly Point[], x: number, y: number) {
  let inside = false;
  let [bx, by] = polygon.at(-1) ?? [0, 0];
  for (const [ax, ay] of polygon) {
    const crosses = ay > y !== by > y;
    if (crosses && x < ((bx - ax) * (y - ay)) / (by - ay) + ax) {
      inside = !inside;
    }
    bx = ax;
    by = ay;
  }
  return inside;
}

/** 多角形を、a·x + b·y ≤ c の側だけに切り取る。 */
function cutBy(
  polygon: readonly Point[],
  [a, b, c]: readonly [number, number, number]
) {
  const result: Point[] = [];
  let before = polygon.at(-1) ?? [0, 0];
  let beforeSide = a * before[0] + b * before[1] - c;
  for (const point of polygon) {
    const side = a * point[0] + b * point[1] - c;
    if (side <= 0 !== beforeSide <= 0) {
      const t = beforeSide / (beforeSide - side);
      result.push([mix(before[0], point[0], t), mix(before[1], point[1], t)]);
    }
    if (side <= 0) {
      result.push(point);
    }
    before = point;
    beforeSide = side;
  }
  return result;
}

const areaOf = (polygon: readonly Point[]) => {
  let sum = 0;
  let before = polygon.at(-1) ?? [0, 0];
  for (const point of polygon) {
    sum += before[0] * point[1] - point[0] * before[1];
    before = point;
  }
  return Math.abs(sum) / 2;
};

/** 画素 (column, row) のうち、多角形が覆う割合。切り取った形の面積から正確に求める。 */
function coverageOf(polygon: readonly Point[], column: number, row: number) {
  const sides = [
    [-1, 0, -column],
    [1, 0, column + 1],
    [0, -1, -row],
    [0, 1, row + 1],
  ] as const;
  let rest = polygon;
  for (const side of sides) {
    rest = cutBy(rest, side);
  }
  return areaOf(rest);
}

/** 標本の数ごとの誤差。いろいろな向きの直線で切った 1 画素で、正しい面積と比べる。 */
function measureErrors(method: Method): [number, number][] {
  const random = rng(21);
  const square: Point[] = [
    [0, 0],
    [1, 0],
    [1, 1],
    [0, 1],
  ];
  return Array.from({ length: MOST_SIDE }, (_, index) => {
    const side = index + 1;
    const trials = 1500;
    let squares = 0;
    let count = 0;
    while (count < trials) {
      const angle = random() * TAU;
      const [a, b] = [Math.cos(angle), Math.sin(angle)];
      const c = (random() - 0.5) * Math.SQRT2 + (a + b) / 2;
      const correct = areaOf(cutBy(square, [a, b, c]));
      if (correct > 0 && correct < 1) {
        const hits = samplesFor(method, side, random).filter(
          ([x, y]) => a * x + b * y <= c
        ).length;
        squares += (hits / side ** 2 - correct) ** 2;
        count++;
      }
    }
    return [side ** 2, Math.sqrt(squares / trials)];
  });
}

const METHODS: readonly { method: Method; name: string; color: string }[] = [
  { method: "random", name: "でたらめ", color: palette.coral },
  { method: "stratified", name: "層化", color: palette.lime },
  { method: "grid", name: "格子", color: palette.sky },
];
const isMethod = (value: unknown): value is Method =>
  METHODS.some(({ method }) => method === value);

const NOTES: Record<Method, string> = {
  random:
    "でたらめに置くと、点が片側に寄る画素がある。覆われた割合の見積もりが外れ、ふちがざらつく。",
  stratified:
    "画素を区画に分け、どの区画にも 1 点ずつ置く。点が画素の全体に広がり、見積もりの外れが小さい。",
  grid: "どの画素も同じ位置を調べるので、ざらつかない。水平や垂直に近いふちには、段が見える。",
};

export const demo: DemoModule = {
  alt: "回る星形を粗い画素で描き、画素の中に置いた何個かの点から、星形が画素を覆う割合を見積もるデモ。点の置き方を、でたらめ、層化、規則正しい格子から選べる。でたらめに置くと、点が片側に寄る画素があり、星のふちがざらつく。画素を小さな区画に分けて 1 点ずつ置く層化では、同じ点の数でも見積もりの外れが小さい。格子では、ふちに段が見える。右は 1 画素の拡大で、図は点の数と誤差の関係。",
  camera: { position: [0, 0, 10], target: [0, 0, 0], orbit: false, fov: 40 },
  studio: { floor: false, fog: false, shadows: false },
  controls: [
    {
      type: "select",
      key: "method",
      label: "標本点の置き方",
      value: "stratified",
      options: [
        { value: "random", label: "でたらめ" },
        { value: "stratified", label: "層化（区画ごとに 1 点）" },
        { value: "grid", label: "規則正しい格子" },
      ],
    },
    {
      type: "range",
      key: "side",
      label: "1 画素の標本数",
      min: 1,
      max: MOST_SIDE,
      step: 1,
      value: 4,
      format: (value) => `${value * value} 点`,
    },
    { type: "toggle", key: "spin", label: "星形を回す", value: true },
    {
      type: "toggle",
      key: "redraw",
      label: "標本点を選び直し続ける",
      value: true,
      when: { key: "method", is: ["random", "stratified"] },
    },
    { type: "toggle", key: "error", label: "誤差を色で表示", value: false },
  ],
  legend: METHODS.map(({ name, color }) => ({ color, label: `${name}の誤差` })),
  setup(context) {
    const { scene, params } = context;
    const picture = pixelPicture(context, COLUMNS, ROWS);
    const zoom = canvasPicture(context, ZOOM);
    const frame = segments([], palette.ink, { width: 2.4 });
    frame.position.z = 0.02;
    picture.mesh.add(frame);
    const pictureLabel = context.label(`${COLUMNS} × ${ROWS} 画素の絵`, {
      tone: "muted",
    });
    const zoomLabel = context.label("");
    scene.add(picture.mesh, zoom.mesh, pictureLabel, zoomLabel);
    flatStage(context, ({ width, height, isWide, at, put }) => {
      const gap = isWide ? 16 : 12;
      const text = isWide ? 28 : 24;
      const cell = isWide ? CELL_WIDE : CELL_NARROW;
      const pictureWidth = COLUMNS * cell;
      const pictureHeight = ROWS * cell;
      const room = width - pictureWidth - gap * 3;
      // 広い画面では、拡大した画素の下に図を置く場所を残す
      const side = Math.min(room, isWide ? 330 : pictureHeight);
      const top = isWide ? gap : (height - pictureHeight - text) / 2;
      const left = (width - pictureWidth - gap - side) / 2;
      const zoomLeft = isWide ? width - gap - side : left + pictureWidth + gap;
      put(picture.mesh, {
        left: isWide ? gap : left,
        top,
        width: pictureWidth,
        height: pictureHeight,
      });
      put(zoom.mesh, { left: zoomLeft, top, width: side });
      pictureLabel.position.copy(
        at(
          (isWide ? gap : left) + pictureWidth / 2,
          top + pictureHeight + text * 0.6
        )
      );
      zoomLabel.position.copy(at(zoomLeft + side / 2, top + side + text * 0.6));
    });

    const curves = METHODS.map(({ method, color }): Curve => ({
      color,
      points: measureErrors(method),
    }));
    const chart = convergenceChart(context, {
      title: "標本の数と、覆う割合の誤差",
      xMax: MOST_SIDE ** 2,
      yMin: 0.008,
      yMax: 0.5,
      height: 210,
    });

    let angle = 0.36;
    let draws = 0;
    const tick = fixedStep(1 / REDRAWS, 1);

    /** 画素ごとに決まった乱数。標本点を選び直すたびに変わる。 */
    const pointsOf = (
      method: Method,
      side: number,
      column: number,
      row: number
    ) =>
      samplesFor(
        method,
        side,
        rng((draws * ROWS + row) * COLUMNS + column + 1)
      );
    const estimate = (
      star: readonly Point[],
      points: readonly Point[],
      column: number,
      row: number
    ) =>
      points.filter(([x, y]) => isInside(star, column + x, row + y)).length /
      points.length;

    /** 覆う割合を、地の色と星の色の混ぜ具合にする。 */
    const paintShape = (column: number, row: number, share: number) => {
      const tone = (from: number, to: number) =>
        255 * mix(from, to, share) ** (1 / 2.2);
      picture.setPixel(
        column,
        row,
        tone(0.012, 0.82),
        tone(0.018, 0.52),
        tone(0.03, 0.12)
      );
    };
    /** 覆う割合を多く見積もった画素を橙、少なく見積もった画素を青で塗る。 */
    const paintError = (column: number, row: number, error: number) => {
      const strength = clamp(Math.abs(error) * 3.2);
      const [red, green, blue] = error > 0 ? [255, 150, 60] : [70, 150, 255];
      picture.setPixel(
        column,
        row,
        mix(30, red, strength),
        mix(29, green, strength),
        mix(28, blue, strength)
      );
    };

    const paintPicture = (
      star: readonly Point[],
      method: Method,
      side: number,
      showsError: boolean
    ) => {
      for (let row = 0; row < ROWS; row++) {
        for (let column = 0; column < COLUMNS; column++) {
          const correct = coverageOf(star, column, row);
          const isEdge = correct > 1e-6 && correct < 1 - 1e-6;
          const share = isEdge
            ? estimate(star, pointsOf(method, side, column, row), column, row)
            : correct;
          if (showsError) {
            paintError(column, row, share - correct);
          } else {
            paintShape(column, row, share);
          }
        }
      }
      picture.commit();
    };

    const paintZoom = (
      star: readonly Point[],
      method: Method,
      side: number,
      [column, row]: Point
    ) => {
      const { paint } = zoom;
      if (!paint) {
        return;
      }
      paint.fillStyle = "#24211e";
      paint.fillRect(0, 0, ZOOM, ZOOM);
      paint.fillStyle = "#8a6a34";
      paint.beginPath();
      for (const [x, y] of star) {
        paint.lineTo((x - column) * ZOOM, (y - row) * ZOOM);
      }
      paint.fill();
      if (method !== "random") {
        paint.strokeStyle = "rgba(233, 229, 223, 0.38)";
        paint.lineWidth = 2;
        paint.beginPath();
        for (let line = 1; line < side; line++) {
          const at = (line / side) * ZOOM;
          paint.moveTo(at, 0);
          paint.lineTo(at, ZOOM);
          paint.moveTo(0, at);
          paint.lineTo(ZOOM, at);
        }
        paint.stroke();
      }
      const radius = mix(17, 9, (side - 1) / (MOST_SIDE - 1));
      const points = pointsOf(method, side, column, row);
      for (const [x, y] of points) {
        const isHit = isInside(star, column + x, row + y);
        paint.beginPath();
        paint.arc(x * ZOOM, y * ZOOM, radius, 0, TAU);
        paint.fillStyle = isHit ? palette.amber : "#24211e";
        paint.fill();
        paint.lineWidth = 4;
        paint.strokeStyle = isHit ? "#fff3d6" : "#a39e96";
        paint.stroke();
      }
      paint.strokeStyle = palette.ink;
      paint.lineWidth = 6;
      paint.strokeRect(3, 3, ZOOM - 6, ZOOM - 6);
      zoom.commit();

      const guess = Math.round(estimate(star, points, column, row) * 100);
      const correct = Math.round(coverageOf(star, column, row) * 100);
      zoomLabel.setText(
        `1 画素の拡大：見積もり ${guess}%、正解 ${correct}%`,
        `${guess}%（正解 ${correct}%）`
      );
      const corners = [
        [column, row],
        [column + 1, row],
        [column + 1, row + 1],
        [column, row + 1],
      ].map(([x = 0, y = 0]) => new Vector3(x / COLUMNS, 1 - y / ROWS, 0));
      frame.setPoints(
        corners.flatMap((corner, index) => [
          corner,
          corners[(index + 1) % 4] ?? corner,
        ])
      );
    };

    /** 拡大する画素。星の 1 辺に沿って、半分ほど覆われた画素を追いかける。 */
    let watched: Point = [0, 0];
    const watch = (star: readonly Point[]) => {
      const shareOf = ([column, row]: Point) => coverageOf(star, column, row);
      if (Math.abs(shareOf(watched) - 0.5) < 0.25) {
        return watched;
      }
      const [ax, ay] = star[0] ?? [0, 0];
      const [bx, by] = star[1] ?? [0, 0];
      const [x, y] = watched;
      let least = Number.POSITIVE_INFINITY;
      for (let t = 0.2; t <= 0.8; t += 0.05) {
        const next: Point = [
          Math.floor(mix(ax, bx, t)),
          Math.floor(mix(ay, by, t)),
        ];
        // 同じくらいなら、今の画素に近い方を選ぶ
        const cost =
          Math.abs(shareOf(next) - 0.5) +
          0.02 * Math.min(8, Math.abs(next[0] - x) + Math.abs(next[1] - y));
        if (cost < least) {
          least = cost;
          watched = next;
        }
      }
      return watched;
    };

    const describe = (method: Method, side: number, showsError: boolean) => {
      if (showsError) {
        return "橙は、星が覆う割合を多く見積もった画素。青は、少なく見積もった画素。濃いほど外れが大きい。";
      }
      return side === 1 && method === "stratified"
        ? "1 点だけなら、区画も 1 つ。層化しても、でたらめに 1 点を置くのと同じになる。"
        : NOTES[method];
    };

    return {
      update({ dt }) {
        const { method } = params;
        if (!isMethod(method)) {
          return;
        }
        const side = Number(params["side"]);
        const showsError = params["error"] === true;
        if (params["spin"] === true) {
          angle += dt * TURN_SPEED;
        }
        tick(dt, () => {
          if (params["redraw"] === true) {
            draws++;
          }
        });
        const star = starAt(angle);
        paintPicture(star, method, side, showsError);
        paintZoom(star, method, side, watch(star));
        chart.draw(curves, side ** 2);
        context.readout(
          "ふちの画素の誤差（でたらめ / 層化 / 格子）",
          curves
            .map(
              (curve) =>
                `${(chart.valueAt(curve, side ** 2) * 100).toFixed(1)}%`
            )
            .join(" / ")
        );
        context.caption(describe(method, side, showsError));
      },
    };
  },
};
