import { Color, Vector3 } from "three";
import {
  clamp,
  floorRect,
  palette,
  pointCloud,
  polyline,
  rng,
  segments,
  TAU,
} from "../../kit";
import type { DemoContext, DemoModule } from "../../types";
import { hudCanvas } from "../../widgets";

const COUNT = 1000;
const WIDTH = 11;
const DEPTH = 5.5;
const RADIUS = 0.55;
const SPREAD = Array.from({ length: COUNT }, (_, index) => index);

/** セルの座標を 0 以上にずらす量。負のままだと、(i, j) と (-i, -j) が同じ値になりやすい。 */
const SHIFT = 64;

/** セルの座標を、入れ物の番号へ写す。大きな素数を掛けて混ぜる。 */
const hashCell = (cellX: number, cellY: number, size: number) => {
  const mixed =
    Math.imul(cellX + SHIFT, 73_856_093) ^ Math.imul(cellY + SHIFT, 19_349_663);
  // 32 ビットの計算で負になることがあるので、正の番号に直す
  return ((mixed % size) + size) % size;
};

/** 入れ物ごとに粒子の番号を並べた表。数え上げソートで、毎フレーム作り直す。 */
function hashTable() {
  const cellX = new Int32Array(COUNT);
  const cellY = new Int32Array(COUNT);
  const items = new Int32Array(COUNT);
  let start = new Int32Array(1);
  let size = 0;
  return {
    cellX,
    cellY,
    build(x: Float32Array, y: Float32Array, cell: number, wanted: number) {
      if (wanted !== size) {
        size = wanted;
        start = new Int32Array(size + 1);
      }
      const bucketOf = SPREAD.map((index) => {
        cellX[index] = Math.floor((x[index] ?? 0) / cell);
        cellY[index] = Math.floor((y[index] ?? 0) / cell);
        return hashCell(cellX[index] ?? 0, cellY[index] ?? 0, size);
      });
      // 1. 入れ物ごとに数える
      start.fill(0);
      for (const bucket of bucketOf) {
        start[bucket + 1] = (start[bucket + 1] ?? 0) + 1;
      }
      // 2. 累積和で、入れ物ごとの開始位置を決める
      for (let bucket = 0; bucket < size; bucket++) {
        start[bucket + 1] = (start[bucket + 1] ?? 0) + (start[bucket] ?? 0);
      }
      // 3. 開始位置から順に、粒子の番号を並べる
      const next = start.slice(0, size);
      for (const [index, bucket] of bucketOf.entries()) {
        items[next[bucket] ?? 0] = index;
        next[bucket] = (next[bucket] ?? 0) + 1;
      }
    },
    /** 入れ物の中の、粒子の番号。 */
    inside: (bucket: number) =>
      items.subarray(start[bucket] ?? 0, start[bucket + 1] ?? 0),
  };
}

type Table = ReturnType<typeof hashTable>;

/** 入れ物を 1 マスとして並べた図。粒子が多いほど明るく、別のセルどうしが入ると赤にする。 */
function tableView(context: DemoContext) {
  const { canvas, paint } = hudCanvas(context, {
    title: "ハッシュ表（明るいほど粒子が多い）",
    height: 200,
  });
  const single = [new Color("#244264"), new Color(palette.sky)] as const;
  const shared = [new Color("#66332f"), new Color(palette.coral)] as const;
  const color = new Color();
  return (table: Table, bits: number, visited: ReadonlySet<number>) => {
    if (!paint) {
      return;
    }
    const columns = 2 ** Math.ceil((bits + 1) / 2);
    const rows = 2 ** bits / columns;
    const width = canvas.width / columns;
    const height = canvas.height / rows;
    const gap = width > 5 ? 1 : 0;
    const corner = (bucket: number) =>
      [
        (bucket % columns) * width,
        Math.floor(bucket / columns) * height,
      ] as const;
    paint.fillStyle = "#1a2029";
    paint.fillRect(0, 0, canvas.width, canvas.height);
    for (let bucket = 0; bucket < 2 ** bits; bucket++) {
      const members = table.inside(bucket);
      const [first = 0] = members;
      if (members.length === 0) {
        continue;
      }
      const isShared = members.some(
        (index) =>
          table.cellX[index] !== table.cellX[first] ||
          table.cellY[index] !== table.cellY[first]
      );
      const [dark, light] = isShared ? shared : single;
      color.lerpColors(dark, light, Math.min(1, members.length / 10));
      paint.fillStyle = `#${color.getHexString()}`;
      const [left, top] = corner(bucket);
      paint.fillRect(left, top, width - gap, height - gap);
    }
    paint.strokeStyle = palette.amber;
    paint.lineWidth = 3;
    for (const bucket of visited) {
      const [left, top] = corner(bucket);
      paint.strokeRect(left - 1, top - 1, width + 1, height + 1);
    }
  };
}

const CELL_SCALES: Record<string, number> = { half: 0.5, same: 1, double: 2 };
const CAPTIONS: Record<string, string> = {
  half: "セルを小さくすると、円からはみ出す部分が減り、距離を比べる粒子も減る。代わりに、見る入れ物が 25 個に増える。",
  same: "円に触れる 9 つのセル（黄）の入れ物だけを見て、中の粒子と距離を比べる。ほかの場所の粒子には触れない。",
  double:
    "セルを大きくすると、見る入れ物は 4 個で済む。代わりに、円から遠い粒子まで距離を比べることになる。",
};
const COLLISION_CAPTION =
  "入れ物が足りず、離れたセルの粒子が同じ入れ物に混ざっている（赤）。答えは変わらないが、比べる粒子が増える。";

export const demo: DemoModule = {
  alt: "ある点の近くにいる粒子を、空間ハッシュで探すデモ。平面をセルに分け、1000 個の粒子を、いるセルの座標から計算した番号の入れ物に分けておく。点の周りを探すときは、円に触れるセルの入れ物だけを見て、中の粒子と距離を比べる。入れ物の中身は、ハッシュ表の図に表示する。セルの大きさを変えると、見る入れ物の数と比べる粒子の数が変わる。表を小さくすると、離れたセルの粒子が同じ入れ物に混ざる。",
  camera: {
    position: [0, 9.5, 3.6],
    target: [0, 0, 1.15],
    fov: 40,
    orbit: false,
  },
  controls: [
    {
      type: "select",
      key: "cell",
      label: "セルの一辺",
      value: "same",
      options: [
        { value: "half", label: "探す半径の半分" },
        { value: "same", label: "探す半径と同じ" },
        { value: "double", label: "探す半径の 2 倍" },
      ],
    },
    {
      type: "range",
      key: "table",
      label: "入れ物の数（ハッシュ表の大きさ）",
      min: 4,
      max: 12,
      step: 1,
      value: 11,
      format: (value) => `${(2 ** value).toLocaleString("ja-JP")} 個`,
    },
    {
      type: "range",
      key: "speed",
      label: "粒子の速さ",
      min: 0,
      max: 2,
      step: 0.1,
      value: 0.4,
      format: (value) => `${value.toFixed(1)} m/s`,
    },
    { type: "toggle", key: "grid", label: "セルの線を表示", value: true },
  ],
  legend: [
    { color: palette.amber, label: "見るセルと、その入れ物" },
    { color: palette.lime, label: "半径の中の粒子（答え）" },
    { color: palette.sky, label: "距離を比べたが、半径の外" },
    { color: palette.coral, label: "離れたセルから混ざった粒子" },
  ],
  hint: "カーソルを置いた所の周りを探します。",
  setup(context) {
    const { scene, params } = context;
    const random = rng(2);
    const x = Float32Array.from(SPREAD, () => (random() - 0.5) * WIDTH);
    const y = Float32Array.from(SPREAD, () => (random() - 0.5) * DEPTH);
    const heading = Float32Array.from(SPREAD, () => random() * TAU);
    const dots = pointCloud(COUNT, { size: 17 });
    const grid = segments([], palette.muted, { width: 1, opacity: 0.4 });
    const cells = segments([], palette.amber, { width: 2.5 });
    const circle = polyline([], palette.lime, { width: 3 });
    scene.add(dots, grid, cells, circle);
    const table = hashTable();
    const drawTable = tableView(context);
    const colors = {
      idle: new Color("#5d6b80"),
      found: new Color(palette.lime),
      far: new Color(palette.sky),
      foreign: new Color(palette.coral),
    };
    let query = { x: 0, y: 0 };
    let pointed = false;
    let gridCell = 0;

    /** 粒子をまっすぐ進め、端で跳ね返す。 */
    const advance = (distance: number) => {
      for (const index of SPREAD) {
        const angle = heading[index] ?? 0;
        const nextX = (x[index] ?? 0) + Math.cos(angle) * distance;
        const nextY = (y[index] ?? 0) + Math.sin(angle) * distance;
        if (Math.abs(nextX) > WIDTH / 2) {
          heading[index] = Math.PI - angle;
        } else if (Math.abs(nextY) > DEPTH / 2) {
          heading[index] = -angle;
        }
        x[index] = clamp(nextX, -WIDTH / 2, WIDTH / 2);
        y[index] = clamp(nextY, -DEPTH / 2, DEPTH / 2);
      }
    };

    const moveQuery = (time: number) => {
      const pointer = context.pointerOnPlane();
      const isOnField =
        pointer !== null &&
        Math.abs(pointer.x) < WIDTH / 2 &&
        Math.abs(pointer.z) < DEPTH / 2;
      if (isOnField) {
        pointed = true;
        query = { x: pointer.x, y: pointer.z };
      } else if (!pointed) {
        query = {
          x: 3.9 * Math.sin(time * 0.21 + 0.4),
          y: 1.7 * Math.sin(time * 0.33 + 0.9),
        };
      }
    };

    const drawGrid = (cell: number) => {
      if (cell === gridCell) {
        return;
      }
      gridCell = cell;
      const steps = (length: number) =>
        Array.from(
          { length: Math.round(length / cell) + 1 },
          (_, index) => index * cell - length / 2
        );
      grid.setPoints([
        ...steps(WIDTH).flatMap((at) => [
          new Vector3(at, 0.01, -DEPTH / 2),
          new Vector3(at, 0.01, DEPTH / 2),
        ]),
        ...steps(DEPTH).flatMap((at) => [
          new Vector3(-WIDTH / 2, 0.01, at),
          new Vector3(WIDTH / 2, 0.01, at),
        ]),
      ]);
    };

    /** 円を囲む正方形に触れるセル。 */
    const cellsAround = (cell: number) => {
      const span = (center: number) => {
        const first = Math.floor((center - RADIUS) / cell);
        const last = Math.floor((center + RADIUS) / cell);
        return Array.from(
          { length: last - first + 1 },
          (_, index) => first + index
        );
      };
      const rows = span(query.y);
      return span(query.x).flatMap((cellX) =>
        rows.map((cellY) => ({ cellX, cellY }))
      );
    };

    return {
      update({ dt, time }) {
        advance(dt * Number(params["speed"]));
        moveQuery(time);
        const scale = String(params["cell"]);
        const cell = RADIUS * (CELL_SCALES[scale] ?? 1);
        const bits = Number(params["table"]);
        const size = 2 ** bits;
        table.build(x, y, cell, size);
        drawGrid(cell);
        grid.visible = params["grid"] === true;

        const around = cellsAround(cell);
        const wanted = new Set(
          around.map(({ cellX, cellY }) => `${cellX},${cellY}`)
        );
        // 別々のセルが同じ入れ物になることがあるので、入れ物ごとに 1 回だけ見る
        const visited = new Set(
          around.map(({ cellX, cellY }) => hashCell(cellX, cellY, size))
        );
        const count = { found: 0, far: 0, foreign: 0 };
        const kinds = new Map<number, keyof typeof count>();
        for (const bucket of visited) {
          for (const index of table.inside(bucket)) {
            const distance = Math.hypot(
              (x[index] ?? 0) - query.x,
              (y[index] ?? 0) - query.y
            );
            const isNear = wanted.has(
              `${table.cellX[index]},${table.cellY[index]}`
            );
            const own = distance < RADIUS ? "found" : "far";
            const kind = isNear ? own : "foreign";
            count[kind]++;
            kinds.set(index, kind);
          }
        }
        for (const index of SPREAD) {
          const kind = kinds.get(index);
          dots.positions.set([x[index] ?? 0, 0.05, y[index] ?? 0], index * 3);
          colors[kind ?? "idle"].toArray(dots.colors, index * 3);
          dots.sizes[index] = kind ? 1.35 : 1;
        }
        dots.commit();
        cells.setPoints(
          around.flatMap(({ cellX, cellY }) =>
            floorRect(
              {
                left: cellX * cell,
                right: (cellX + 1) * cell,
                back: cellY * cell,
                front: (cellY + 1) * cell,
              },
              0.02
            )
          )
        );
        circle.setPoints(
          Array.from({ length: 49 }, (_, index) => {
            const angle = (index / 48) * TAU;
            return new Vector3(
              query.x + Math.cos(angle) * RADIUS,
              0.03,
              query.y + Math.sin(angle) * RADIUS
            );
          })
        );
        drawTable(table, bits, visited);

        context.readout("粒子の総数", `${COUNT.toLocaleString("ja-JP")} 個`);
        context.readout(
          "見る入れ物",
          `${visited.size} 個（セル ${around.length} 個分）`
        );
        context.readout(
          "距離を比べた粒子",
          `${count.found + count.far + count.foreign} 個`
        );
        context.readout("うち、離れたセルの粒子", `${count.foreign} 個`);
        context.readout("半径の中の粒子", `${count.found} 個`);
        const isCrowded = size <= 256;
        context.caption(
          isCrowded ? COLLISION_CAPTION : (CAPTIONS[scale] ?? "")
        );
      },
    };
  },
};
