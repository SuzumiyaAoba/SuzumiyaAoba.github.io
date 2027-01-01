import { Mesh, MeshBasicMaterial, PlaneGeometry } from "three";
import { flatStage, pixelPicture, stagePicture } from "../../flat-stage";
import type { FlatStage } from "../../flat-stage";
import { palette } from "../../kit";
import type { DemoContext, DemoModule } from "../../types";
import { HUD_FONT, hudCanvas } from "../../widgets";

const COLUMNS = 80;
const ROWS = 48;
const TOTAL = COLUMNS * ROWS;
const GAP = 64;
/** これより速いと、読み書きの役割が切り替わる様子は目で追えない（世代/秒）。 */
const READABLE_RATE = 6;
const ALIVE = [166, 224, 82] as const;
const EMPTY = [30, 28, 26] as const;
const NAMES = ["A", "B"] as const;

/** 右下へ進むグライダー。 */
const GLIDER = [
  [1, 0],
  [2, 1],
  [0, 2],
  [1, 2],
  [2, 2],
] as const;

type Cells = Uint8Array<ArrayBuffer>;

/** 8 つの隣のマスを数えて、次の世代の値を決める。端は反対側へつながる。 */
function nextState(cells: Cells, column: number, row: number) {
  let alive = 0;
  for (let dy = -1; dy <= 1; dy++) {
    for (let dx = -1; dx <= 1; dx++) {
      if (dx !== 0 || dy !== 0) {
        const x = (column + dx + COLUMNS) % COLUMNS;
        const y = (row + dy + ROWS) % ROWS;
        alive += cells[y * COLUMNS + x] ?? 0;
      }
    }
  }
  const survives = alive === 2 && cells[row * COLUMNS + column] === 1;
  return alive === 3 || survives ? 1 : 0;
}

function advance(source: Cells, target: Cells, from: number, to: number) {
  for (let i = from; i < to; i++) {
    target[i] = nextState(source, i % COLUMNS, Math.floor(i / COLUMNS));
  }
}

function gliders() {
  const cells: Cells = new Uint8Array(TOTAL);
  for (let gy = 0; gy < 3; gy++) {
    for (let gx = 0; gx < 6; gx++) {
      for (const [dx, dy] of GLIDER) {
        cells[(4 + gy * 16 + dy) * COLUMNS + 4 + gx * 13 + dx] = 1;
      }
    }
  }
  return cells;
}

/** 2 枚のバッファの置き場所。広い画面では横に、狭い画面では縦に並べる。 */
function layoutOf({ width, height, isWide, crisp }: FlatStage) {
  const ratio = ROWS / COLUMNS;
  if (isWide) {
    const size = crisp((width - GAP * 2) / 2, COLUMNS);
    const left = (width - size * 2 - GAP) / 2;
    const places = [left, left + size + GAP].map((x) => ({ left: x, top: 46 }));
    return { size, tall: size * ratio, places };
  }
  const size = crisp((height / 2 - 8) / ratio, COLUMNS);
  const tall = size * ratio;
  const spare = (height - tall * 2) / 3;
  const places = [spare, spare * 2 + tall].map((y) => ({
    left: width - size - 10,
    top: y,
  }));
  return { size, tall, places };
}
type Layout = ReturnType<typeof layoutOf>;

type Role = { text: string; short: string; color: string };

/** 2 枚の、今の役割。 */
function rolesOf(inPlace: boolean, read: number, isFast: boolean): Role[] {
  if (inPlace) {
    return [
      { text: "読みながら書く", short: "読み書き", color: palette.coral },
      { text: "使わない", short: "使わない", color: palette.faint },
    ];
  }
  if (isFast) {
    const both = {
      text: "読む・書くを交代",
      short: "交代",
      color: palette.muted,
    };
    return [both, both];
  }
  const reading = { text: "読む", short: "読む", color: palette.sky };
  const writing = { text: "書く", short: "書く", color: palette.amber };
  return read === 0 ? [reading, writing] : [writing, reading];
}

/** 読む側から書く側への矢印。2 枚のすき間に描く。 */
function drawArrow(
  paint: CanvasRenderingContext2D,
  { size, tall, places }: Layout,
  toRight: boolean
) {
  const [first] = places;
  if (!first) {
    return;
  }
  const center = first.left + size + GAP / 2;
  const y = first.top + tall / 2;
  const sign = toRight ? 1 : -1;
  paint.strokeStyle = palette.ink;
  paint.fillStyle = palette.ink;
  paint.lineWidth = 2;
  paint.beginPath();
  paint.moveTo(center - sign * 20, y);
  paint.lineTo(center + sign * 12, y);
  paint.stroke();
  paint.beginPath();
  paint.moveTo(center + sign * 22, y);
  paint.lineTo(center + sign * 11, y - 6);
  paint.lineTo(center + sign * 11, y + 6);
  paint.fill();
}

function drawFrames(
  paint: CanvasRenderingContext2D,
  stage: FlatStage,
  roles: readonly Role[]
) {
  const layout = layoutOf(stage);
  paint.textBaseline = "alphabetic";
  for (const [index, { left, top }] of layout.places.entries()) {
    const role = roles[index];
    if (!role) {
      continue;
    }
    paint.strokeStyle = role.color;
    paint.lineWidth = 3;
    paint.strokeRect(left - 3, top - 3, layout.size + 6, layout.tall + 6);
    if (stage.isWide) {
      paint.font = `15px ${HUD_FONT}`;
      paint.textAlign = "left";
      paint.fillStyle = palette.ink;
      const name = `バッファ ${NAMES[index]}`;
      paint.fillText(name, left - 3, top - 14);
      paint.fillStyle = role.color;
      const offset = paint.measureText(name).width + 12;
      paint.fillText(role.text, left - 3 + offset, top - 14);
    } else {
      paint.font = `12px ${HUD_FONT}`;
      paint.textAlign = "right";
      paint.fillStyle = palette.ink;
      paint.fillText(`バッファ ${NAMES[index]}`, left - 14, top + 14);
      paint.fillStyle = role.color;
      paint.fillText(role.short, left - 14, top + 32);
    }
  }
}

/** 1 マスを計算するときに読む 8 マスが、どの世代の値かを示す図。 */
function neighborPanel(context: DemoContext) {
  const { canvas, paint } = hudCanvas(context, {
    title: "計算中のマスが読む、周りの 8 マス",
    height: 200,
  });
  const cell = 58;
  return (inPlace: boolean) => {
    if (!paint) {
      return;
    }
    paint.clearRect(0, 0, canvas.width, canvas.height);
    for (let i = 0; i < 9; i++) {
      const isCenter = i === 4;
      const isStale = inPlace && i < 4;
      const x = 6 + (i % 3) * (cell + 4);
      const y = 8 + Math.floor(i / 3) * (cell + 4);
      paint.globalAlpha = isCenter ? 1 : 0.85;
      paint.fillStyle = isStale ? palette.coral : palette.sky;
      if (isCenter) {
        paint.strokeStyle = palette.amber;
        paint.lineWidth = 4;
        paint.strokeRect(x + 2, y + 2, cell - 4, cell - 4);
      } else {
        paint.fillRect(x, y, cell, cell);
      }
    }
    paint.globalAlpha = 1;
    paint.textBaseline = "middle";
    paint.textAlign = "left";
    paint.font = `21px ${HUD_FONT}`;
    const lines = inPlace
      ? [
          { text: "今の世代の値", color: palette.sky, count: 4 },
          { text: "次の世代の値", color: palette.coral, count: 4 },
        ]
      : [{ text: "今の世代の値", color: palette.sky, count: 8 }];
    for (const [row, line] of lines.entries()) {
      const y = 40 + row * 64;
      paint.fillStyle = line.color;
      paint.fillText(line.text, 214, y);
      paint.fillStyle = palette.ink;
      paint.fillText(`${line.count} マス`, 214, y + 28);
    }
  };
}

export const demo: DemoModule = {
  alt: "前の状態を読みながら次の状態を書く計算で、2 枚のバッファを交互に使うピンポンバッファのデモ。バッファ A と B を並べ、ライフゲームの世代ごとに、読む側と書く側を入れ替える。どのマスも同じ世代の値を読むので、グライダーという形が崩れずに斜めへ進む。1 枚をその場で書き換えると、上と左の隣がもう次の世代の値になっていて、グライダーが崩れる。",
  camera: { position: [0, 0, 10], target: [0, 0, 0], fov: 40, orbit: false },
  studio: { floor: false, fog: false, shadows: false },
  controls: [
    {
      type: "select",
      key: "mode",
      label: "バッファの使い方",
      value: "pingpong",
      options: [
        { value: "pingpong", label: "2 枚を交互に（ピンポン）" },
        { value: "inplace", label: "1 枚をその場で書き換える" },
      ],
    },
    {
      type: "range",
      key: "rate",
      label: "1 秒の世代数",
      min: 1,
      max: 30,
      step: 1,
      value: 3,
    },
  ],
  legend: [
    { color: palette.lime, label: "生きているマス" },
    { color: palette.sky, label: "読むバッファ" },
    { color: palette.amber, label: "書くバッファと、計算中の行" },
  ],
  setup(context) {
    const { scene, params } = context;
    const pictures = NAMES.map(() => pixelPicture(context, COLUMNS, ROWS));
    // 計算中の行に重ねる帯
    const sweep = new Mesh(
      new PlaneGeometry(1, 1).translate(0.5, 0.5, 0),
      new MeshBasicMaterial({
        color: palette.amber,
        transparent: true,
        opacity: 0.75,
        depthTest: false,
        toneMapped: false,
      })
    );
    sweep.renderOrder = 1;
    scene.add(...pictures.map(({ mesh }) => mesh), sweep);
    const showNeighbors = neighborPanel(context);

    let inPlace = params["mode"] === "inplace";
    let buffers: [Cells, Cells] = [gliders(), gliders()];
    let truth = gliders();
    let read = 0;
    let generation = 0;
    let wrong = 0;
    /** この世代を、どこまで計算したか（0〜1）と、計算し終えたマスの数。 */
    let progress = 0;
    let done = 0;
    let stage: FlatStage | null = null;
    let drawnRoles = "";

    const isFast = () => Number(params["rate"]) > READABLE_RATE;
    const frames = stagePicture(context, (paint, size) => {
      drawFrames(paint, size, rolesOf(inPlace, read, isFast()));
      if (size.isWide && !inPlace && !isFast()) {
        drawArrow(paint, layoutOf(size), read === 0);
      }
    });
    flatStage(context, (next) => {
      stage = next;
      const { size, tall, places } = layoutOf(next);
      for (const [index, { mesh }] of pictures.entries()) {
        const place = places[index];
        if (place) {
          next.put(mesh, { ...place, width: size, height: tall });
        }
      }
    });

    const restart = () => {
      buffers = [gliders(), gliders()];
      truth = gliders();
      read = 0;
      generation = 0;
      wrong = 0;
      progress = 0;
      done = 0;
      showNeighbors(inPlace);
    };
    restart();

    const target = () => (inPlace ? read : 1 - read);
    const compute = (goal: number) => {
      const source = buffers[read];
      const destination = buffers[target()];
      if (source && destination) {
        advance(source, destination, done, goal);
      }
      done = goal;
    };
    const finish = () => {
      compute(TOTAL);
      done = 0;
      read = target();
      generation++;
      const next: Cells = new Uint8Array(TOTAL);
      advance(truth, next, 0, TOTAL);
      truth = next;
      wrong = truth.reduce(
        (count, value, i) => count + (value === buffers[read]?.[i] ? 0 : 1),
        0
      );
    };

    const paintBuffers = () => {
      for (const [index, { mesh, setPixel, commit }] of pictures.entries()) {
        const cells = buffers[index];
        for (let i = 0; i < TOTAL; i++) {
          const [r, g, b] = cells?.[i] === 1 ? ALIVE : EMPTY;
          setPixel(i % COLUMNS, Math.floor(i / COLUMNS), r, g, b);
        }
        commit();
        // その場で書き換えるときは、2 枚目を使わない
        mesh.visible = !(inPlace && index === 1);
      }
    };
    const placeSweep = () => {
      const place = stage && layoutOf(stage).places[target()];
      sweep.visible = !isFast() && done > 0;
      if (!(stage && place)) {
        return;
      }
      const { size, tall } = layoutOf(stage);
      const row = Math.floor(done / COLUMNS);
      stage.put(sweep, {
        left: place.left,
        top: place.top + (row / ROWS) * tall,
        width: size,
        height: tall / ROWS,
      });
    };

    return {
      update({ dt }) {
        const nextInPlace = params["mode"] === "inplace";
        if (nextInPlace !== inPlace) {
          inPlace = nextInPlace;
          restart();
        }
        progress += dt * Number(params["rate"]);
        while (progress >= 1) {
          progress -= 1;
          finish();
        }
        compute(Math.max(done, Math.floor(progress * TOTAL)));
        paintBuffers();
        placeSweep();
        const roles = `${inPlace}|${read}|${isFast()}`;
        if (roles !== drawnRoles) {
          drawnRoles = roles;
          frames.repaint();
        }
        context.readout("世代", `${generation}`);
        context.readout(
          "読む → 書く",
          inPlace ? "A → A" : `${NAMES[read]} → ${NAMES[1 - read]}`
        );
        context.readout("正しい結果と違うマス", `${wrong} / ${TOTAL}`);
        context.caption(
          inPlace
            ? "左上のマスから順に書き換えるので、上と左の隣は、もう次の世代の値になっている。2 つの世代が混ざり、グライダーが崩れる。"
            : "読む側の値から次の世代を計算し、もう 1 枚に書く。書き終えたら役割を入れ替える。どのマスも同じ世代を読むので、形が崩れない。"
        );
      },
    };
  },
};
