import {
  BoxGeometry,
  Color,
  InstancedMesh,
  Matrix4,
  MeshStandardMaterial,
  Vector3,
} from "three";
import { plantField } from "../../flora";
import {
  clamp,
  hash2,
  mix,
  palette,
  perlin2,
  polyline,
  rng,
  TAU,
} from "../../kit";
import {
  houseField,
  LAWN,
  ROAD_KINDS,
  roadField,
  roadsAt,
} from "../../road-tiles";
import type { DemoModule } from "../../types";
import { createWave, isSingle, tilesIn, WAYS } from "../../wfc";
import type { TileRules, Wave } from "../../wfc";
import { HUD_FONT, hudCanvas } from "../../widgets";
import { leastIndex } from "../../numeric";

const COLUMNS = 22;
const ROWS = 13;
const CELL = 0.56;
const COUNT = COLUMNS * ROWS;
/** 開いたときに、先に決めておくマスの数。 */
const HEAD_START = 80;

/** 地形。隣り合えるのは、並びで 1 つ違いまで。高さは m。 */
const LANDS = [
  { name: "深い海", color: "#1f5488", height: 0.1, weight: 3 },
  { name: "浅い海", color: "#3d8dbd", height: 0.13, weight: 2 },
  { name: "砂浜", color: "#dcca92", height: 0.18, weight: 1 },
  { name: "草原", color: "#8ab25c", height: 0.23, weight: 2.4 },
  { name: "森", color: "#4c7f45", height: 0.27, weight: 2.4 },
  { name: "丘", color: "#93845f", height: 0.38, weight: 1.6 },
  { name: "山", color: "#80786d", height: 0.5, weight: 1.6 },
] as const;
const FOREST = 4;
const HILL = 5;
const MOUNTAIN = 6;

/** 条件に合うタイルの番号を、ビットの並びにまとめる。 */
function tilesWhere<T>(
  tiles: readonly T[],
  test: (tile: T, index: number) => boolean
) {
  let found = 0;
  for (const [index, tile] of tiles.entries()) {
    if (test(tile, index)) {
      found |= 1 << index;
    }
  }
  return found;
}

const landRules: TileRules = {
  weights: LANDS.map(({ weight }) => weight),
  beside: LANDS.map((_, tile) => {
    const near = tilesWhere(LANDS, (__, other) => Math.abs(other - tile) <= 1);
    return WAYS.map(() => near);
  }),
};

/** 辺の道のつながりを合わせる決まり。使う道のタイルは masks で選ぶ。 */
const roadRules = (masks: readonly number[]): TileRules => ({
  // 道が通る辺の数ごとの、選ばれやすさ。空き地を多く、行き止まりを少なくする
  weights: masks.map(
    (mask) => [6, 0.15, 1.4, 0.5, 0.2][roadsAt(mask).length] ?? 1
  ),
  beside: masks.map((mask) =>
    WAYS.map((_, way) =>
      tilesWhere(
        masks,
        (other) => ((mask >> way) & 1) === ((other >> ((way + 2) % 4)) & 1)
      )
    )
  ),
});

const ALL_ROADS = Array.from({ length: ROAD_KINDS }, (_, mask) => mask);
/** 空き地・まっすぐ・曲がり角だけ。行き止まりと分かれ道がない。 */
const LOOP_ROADS = ALL_ROADS.filter((mask) =>
  [0, 2].includes(roadsAt(mask).length)
);

/** 道が、外周の外へ出ないタイルだけを残す。 */
const inBounds =
  (masks: readonly number[]) => (column: number, row: number) => {
    const outside =
      Number(row === 0) +
      Number(column === COLUMNS - 1) * 2 +
      Number(row === ROWS - 1) * 4 +
      Number(column === 0) * 8;
    return tilesWhere(masks, (mask) => (mask & outside) === 0);
  };

type Kind = "land" | "roads" | "loops";
const MASKS: Record<Kind, readonly number[]> = {
  land: [],
  roads: ALL_ROADS,
  loops: LOOP_ROADS,
};
const isKind = (value: unknown): value is Kind =>
  typeof value === "string" && value in MASKS;

const middleOf = (cell: number) => ({
  x: ((cell % COLUMNS) - (COLUMNS - 1) / 2) * CELL,
  z: (Math.floor(cell / COLUMNS) - (ROWS - 1) / 2) * CELL,
});

/** 図の道のタイル。通る辺から中心へ線を引く。 */
const drawRoad = (
  paint: CanvasRenderingContext2D,
  mask: number,
  x: number,
  y: number,
  size: number
) => {
  paint.fillStyle = "#6f9150";
  paint.fillRect(x, y, size, size);
  paint.strokeStyle = "#3b3d42";
  paint.lineWidth = size * 0.32;
  const [cx, cy] = [x + size / 2, y + size / 2];
  for (const way of roadsAt(mask)) {
    const [dx, dy] = WAYS[way] ?? [0, 0];
    paint.beginPath();
    paint.moveTo(cx + dx * (size / 2), cy + dy * (size / 2));
    paint.lineTo(cx - dx * size * 0.16, cy - dy * size * 0.16);
    paint.stroke();
  }
};

export const demo: DemoModule = {
  alt: "マス目の各マスに置けるタイルの候補を持たせ、候補のいちばん絞られたマスから 1 つずつ決めていくデモ。決めるたびに、隣り合えないタイルが周りの候補から外れていく。海と山の間に砂浜や森がはさまる地形や、つなぎ目の合った道路ができる。紫のマスはまだ決まっておらず、明るいほど候補が少ない。",
  camera: { position: [0, 11.6, 9.2], target: [0, 0, 1.2], fov: 35 },
  studio: { floor: false },
  controls: [
    {
      type: "select",
      key: "kind",
      label: "タイルと決まり",
      value: "land",
      options: [
        { value: "land", label: "地形（1 段違いまで隣り合う）" },
        { value: "roads", label: "道路（16 枚すべて）" },
        { value: "loops", label: "道路（行き止まりも分かれ道もなし）" },
      ],
    },
    {
      type: "select",
      key: "guide",
      label: "地形の大まかな形",
      value: "noise",
      when: { key: "kind", is: ["land"] },
      options: [
        { value: "noise", label: "ノイズで先に決める" },
        { value: "none", label: "決めない（隣の決まりだけ）" },
      ],
    },
    {
      type: "select",
      key: "order",
      label: "決めるマスの選び方",
      value: "least",
      options: [
        { value: "least", label: "候補の少ないマスから" },
        { value: "random", label: "でたらめな順" },
      ],
    },
    {
      type: "select",
      key: "stuck",
      label: "行き詰まったとき",
      value: "retreat",
      when: { key: "kind", is: ["loops"] },
      options: [
        { value: "retreat", label: "1 つ前の選択に戻る" },
        { value: "restart", label: "最初からやり直す" },
      ],
    },
    {
      type: "range",
      key: "speed",
      label: "1 秒に決めるマスの数",
      min: 2,
      max: 200,
      step: 2,
      value: 30,
    },
    { type: "toggle", key: "auto", label: "続けて決める", value: true },
    { type: "button", key: "step", label: "1 マスだけ決める" },
    { type: "button", key: "reseed", label: "別の結果を作る" },
  ],
  legend: [
    { color: "#a99fe0", label: "まだ決まっていない（明るいほど候補が少ない）" },
    { color: palette.amber, label: "いま候補が減ったマス" },
    { color: palette.coral, label: "行き詰まって戻ったマス" },
  ],
  hint: "紫のマスをクリックすると、置ける中でいちばん高い地形か、いちばん多くつながる道を置きます。",
  setup(context) {
    const { scene, params } = context;
    const blocks = new InstancedMesh(
      new BoxGeometry(1, 1, 1).translate(0, 0.5, 0),
      new MeshStandardMaterial({ roughness: 0.85 }),
      COUNT
    );
    blocks.castShadow = true;
    blocks.receiveShadow = true;
    const props = {
      conifer: plantField("conifer", COUNT * 3),
      broadleaf: plantField("broadleaf", COUNT * 3),
      rock: plantField("rock", COUNT),
      peak: plantField("peak", COUNT),
      redHouse: houseField("#a2553d", COUNT),
      grayHouse: houseField("#5c6470", COUNT),
    };
    const roads = ALL_ROADS.map((mask) => roadField(mask, COUNT));
    const fields = [...Object.values(props), ...roads];
    const frame = polyline([], palette.ink, { width: 3 });
    scene.add(blocks, ...fields, frame);
    const figure = hudCanvas(context, {
      title: "次に決めるマスの候補",
      height: 132,
    });

    let kind: Kind = isKind(params["kind"]) ? params["kind"] : "land";
    let seed = 4;
    let random = rng(seed);
    let wave: Wave;
    let budget = 0;
    let clock = 0;
    let isDone = false;
    const isRunning = () => !isDone;
    /** 図に出すマス。 */
    let focus = -1;
    /** マスごとの、決まった時刻と、候補が減った時刻。行き詰まりなら isBad。 */
    const settled = new Float32Array(COUNT);
    const lit = new Float32Array(COUNT);
    const isBad = new Uint8Array(COUNT);
    let drawnFigure = "";

    const kinds = () => (kind === "land" ? LANDS.length : MASKS[kind].length);
    const isLand = () => kind === "land";

    /** 大まかな形をノイズで決めるときは、その高さに近い地形ほど選ばれやすくする。 */
    const weightAt = (cell: number, tile: number) => {
      if (!isLand() || params["guide"] !== "noise") {
        return 1;
      }
      const { x, z } = middleOf(cell);
      const swell = perlin2(x * 0.28 + seed * 7.3, z * 0.28 + seed * 3.1);
      const aim = clamp(3 + swell * 13, 0, LANDS.length - 1);
      return Math.exp(-((tile - aim) ** 2)) + 1e-4;
    };

    /** 1 マス決めて、変わったマスに印を付ける。 */
    const advance = (cell?: number, tile?: number) => {
      const before = [...wave.cells()];
      const onStuck = params["stuck"] === "restart" ? "restart" : "retreat";
      const result = wave.decide(onStuck, cell, tile);
      for (const [index, options] of wave.cells().entries()) {
        if (options === before[index]) {
          continue;
        }
        lit[index] = clock;
        isBad[index] = Number(result === "stuck");
        if (isSingle(options)) {
          settled[index] = clock;
        }
      }
    };

    /** 次に決めるマス。「でたらめな順」では、決まっていないマスから乱数で選ぶ。 */
    const choose = () => {
      if (params["order"] !== "random") {
        return wave.nextCell();
      }
      const open = [...wave.cells().keys()].filter(
        (cell) => !isSingle(wave.cells()[cell] ?? 0)
      );
      return open[Math.floor(random() * open.length)] ?? -1;
    };

    /** 次のマスへ枠を移す。どのマスも決まっていれば完成。 */
    const seek = () => {
      focus = choose();
      isDone = focus < 0;
    };

    const start = () => {
      random = rng(seed);
      const masks = MASKS[kind];
      wave = createWave({
        columns: COLUMNS,
        rows: ROWS,
        rules: isLand() ? landRules : roadRules(masks),
        random,
        initial: isLand() ? () => (1 << LANDS.length) - 1 : inBounds(masks),
        weightAt,
      });
      budget = 0;
      settled.fill(Number.NEGATIVE_INFINITY);
      lit.fill(Number.NEGATIVE_INFINITY);
      seek();
    };

    const at = new Vector3();
    /** 決まった地形に、木や岩を置く。 */
    const dress = (
      cell: number,
      tile: number,
      x: number,
      z: number,
      y: number
    ) => {
      const spin = hash2(cell, 3) * TAU;
      const size = 0.85 + hash2(cell, 5) * 0.35;
      if (tile === MOUNTAIN) {
        props.peak.plant(at.set(x, y, z), 0.62 * size, spin);
      } else if (tile === HILL && hash2(cell, 9) < 0.45) {
        props.rock.plant(at.set(x, y, z), 0.24 * size, spin);
      }
      for (let n = 0; n < (tile === FOREST ? 3 : 0); n++) {
        const angle = spin + (n / 3) * TAU;
        const field = hash2(cell, n) < 0.7 ? props.conifer : props.broadleaf;
        at.set(x + Math.cos(angle) * 0.15, y, z + Math.sin(angle) * 0.15);
        field.plant(at, 0.34 * (0.8 + hash2(cell, n + 7) * 0.5), spin);
      }
    };

    /** 道に面した空き地には家を、ほかの空き地には木を置く。 */
    const furnish = (cell: number, x: number, z: number, y: number) => {
      const column = cell % COLUMNS;
      const facing = WAYS.findIndex(([dx, dy]) => {
        const next = wave.cells()[cell + dx + dy * COLUMNS] ?? 0;
        const isInside = column + dx >= 0 && column + dx < COLUMNS;
        const mask = MASKS[kind][Math.log2(next)] ?? 0;
        return isInside && isSingle(next) && mask !== 0;
      });
      if (facing !== -1 && hash2(cell, 21) < 0.8) {
        const field = hash2(cell, 4) < 0.55 ? props.redHouse : props.grayHouse;
        const turn = [Math.PI, Math.PI / 2, 0, -Math.PI / 2][facing] ?? 0;
        field.plant(at.set(x, y, z), 0.3, turn, 0.85 + hash2(cell, 6) * 0.25);
        return;
      }
      for (let n = 0; n < 2; n++) {
        const angle = hash2(cell, n + 11) * TAU;
        const field = n === 0 ? props.broadleaf : props.conifer;
        at.set(x + Math.cos(angle) * 0.13, y, z + Math.sin(angle) * 0.13);
        field.plant(at, 0.3 + hash2(cell, n + 13) * 0.16, angle);
      }
    };

    const matrix = new Matrix4();
    const color = new Color();
    const dim = new Color("#2d2a40");
    const bright = new Color("#a99fe0");
    const amber = new Color(palette.amber);
    const coral = new Color(palette.coral);
    const drawCell = (cell: number, options: number) => {
      const { x, z } = middleOf(cell);
      const flash = Math.exp(-(clock - (lit[cell] ?? 0)) * 3.5);
      let height = 0.07;
      if (isSingle(options)) {
        const tile = Math.log2(options);
        const rise = clamp((clock - (settled[cell] ?? 0)) / 0.25);
        const land = LANDS[tile] ?? LANDS[0];
        const full = isLand() ? land.height : LAWN * CELL;
        height = mix(height, full, rise);
        color.set(isLand() ? land.color : "#6f9150");
        color.offsetHSL(0, 0, (hash2(cell, 17) - 0.5) * 0.03);
        if (isLand() && rise >= 1) {
          dress(cell, tile, x, z, height);
        } else if (!isLand()) {
          const mask = MASKS[kind][tile] ?? 0;
          at.set(x, height - LAWN * CELL, z);
          roads[mask]?.plant(at, CELL, 0);
          if (mask === 0) {
            furnish(cell, x, z, height);
          }
          // 道のタイルは芝まで描くので、下の板は少し低くして重ならないようにする
          height -= 0.02;
        }
      } else {
        const left = tilesIn(options, kinds()).length;
        color.copy(dim).lerp(bright, 1 - (left - 1) / (kinds() - 1));
      }
      color.lerp(isBad[cell] === 1 ? coral : amber, clamp(flash) * 0.75);
      matrix.makeScale(CELL * 0.97, height, CELL * 0.97);
      matrix.setPosition(x, 0, z);
      blocks.setMatrixAt(cell, matrix);
      blocks.setColorAt(cell, color);
    };

    const draw = () => {
      for (const field of fields) {
        field.restart();
      }
      for (const [cell, options] of wave.cells().entries()) {
        drawCell(cell, options);
      }
      for (const field of fields) {
        field.commit();
      }
      blocks.instanceMatrix.needsUpdate = true;
      if (blocks.instanceColor) {
        blocks.instanceColor.needsUpdate = true;
      }
      frame.visible = focus >= 0 && !isDone;
      if (frame.visible) {
        const { x, z } = middleOf(focus);
        const half = CELL / 2;
        frame.setPoints(
          [
            [-half, -half],
            [half, -half],
            [half, half],
            [-half, half],
            [-half, -half],
          ].map(([dx = 0, dz = 0]) => new Vector3(x + dx, 0.12, z + dz))
        );
      }
    };

    /** 図のタイル 1 枚と、その下の名前。 */
    const drawTile = (
      paint: CanvasRenderingContext2D,
      tile: number,
      { x, y, size }: { x: number; y: number; size: number }
    ) => {
      if (!isLand()) {
        drawRoad(paint, MASKS[kind][tile] ?? 0, x - size / 2, y, size);
        return;
      }
      const land = LANDS[tile] ?? LANDS[0];
      paint.fillStyle = land.color;
      paint.fillRect(x - size / 2, y, size, size);
      paint.fillStyle = palette.ink;
      paint.fillText(land.name, x, y + size + 22);
    };

    /** 指しているマスか次に決めるマスの候補を示す。決め終わったら、使った数を示す。 */
    const drawFigure = (isPointed: boolean) => {
      const { paint, canvas } = figure;
      const isTally = isDone && !isPointed;
      const options = isTally ? -1 : (wave.cells()[focus] ?? 0);
      const key = [kind, seed, focus, options, isPointed, isTally].join(",");
      if (!paint || key === drawnFigure) {
        return;
      }
      drawnFigure = key;
      const pending = isPointed
        ? "指しているマスの候補"
        : "次に決めるマスの候補";
      figure.setTitle(isTally ? "タイルごとの、使った数" : pending);
      paint.clearRect(0, 0, canvas.width, canvas.height);
      paint.textAlign = "center";
      paint.font = `18px ${HUD_FONT}`;
      const total = kinds();
      const across = Math.min(8, total);
      const pitch = canvas.width / across;
      const isTwoRows = total > across;
      const size = isTwoRows ? 42 : 48;
      const under = size + (isLand() ? 44 : 19);
      for (let tile = 0; tile < total; tile++) {
        const isOpen = ((options >> tile) & 1) === 1;
        const x = (tile % across) * pitch + pitch / 2;
        const y = isTwoRows ? Math.floor(tile / across) * 68 + 2 : 22;
        paint.globalAlpha = isOpen ? 1 : 0.16;
        drawTile(paint, tile, { x, y, size });
        if (isTally) {
          const used = wave.cells().filter((cell) => cell === 1 << tile).length;
          paint.fillStyle = palette.ink;
          paint.fillText(`${used}`, x, y + under);
        }
      }
      paint.globalAlpha = 1;
    };

    const describe = () => {
      const isScattered = params["order"] === "random";
      if (isLand() && isScattered && !isDone) {
        return "でたらめな順に 1 マスずつ決める。離れた所から埋まっていき、その間は、両方に合う地形だけが候補に残る。";
      }
      if (isLand() && isDone && params["guide"] === "none") {
        return "隣の決まりは守られているが、どの地形がどこに集まるかは決まっていない。全体が似た高さに偏ることも多い。";
      }
      if (isLand()) {
        return isDone
          ? "隣り合うマスの地形は、どこも 1 段違いまで。海から山へ行くには、砂浜・草原・森・丘を順に通る。"
          : "候補のいちばん絞られたマスを 1 つ決め、隣り合えない地形を周りの候補から外す。明るい紫ほど候補が少ない。";
      }
      if (kind === "loops" && !isDone) {
        return isScattered
          ? "離れたマスをばらばらに決めると、間をつなぐタイルがなくなりやすい。赤い所で、行き詰まっては戻っている。"
          : "使えるタイルが 7 枚しかないので、合うものがなくなることがある。候補の少ないマスから決めると、起きにくい。";
      }
      if (!isDone && isScattered) {
        return "でたらめな順に 1 マスずつ決める。16 枚そろっていれば、周りの辺がどう決まっていても、合うタイルがある。";
      }
      if (!isDone) {
        return "道が通る辺と通らない辺を、隣どうしで合わせる。1 マス決めるたびに、合わないタイルが周りの候補から外れる。";
      }
      return kind === "loops"
        ? "行き止まりと分かれ道のタイルがないので、どの道も、たどると元の場所に戻る輪になった。"
        : "どの境目でも道がつながった。16 枚そろっていれば、どんな辺の組にも合うタイルがあるので、行き詰まらない。";
    };

    /** 指した点の下のマス。 */
    const cellAt = (point: Vector3 | null) => {
      const column = Math.floor((point?.x ?? 99) / CELL + COLUMNS / 2);
      const row = Math.floor((point?.z ?? 99) / CELL + ROWS / 2);
      const isInside =
        column >= 0 && row >= 0 && column < COLUMNS && row < ROWS;
      return isInside ? row * COLUMNS + column : -1;
    };

    context.onPick(
      (point) => {
        const cell = cellAt(point);
        const options = wave.cells()[cell] ?? 0;
        if (cell < 0 || isSingle(options)) {
          return;
        }
        // 地形ではいちばん高いもの、道路では辺がいちばん多くつながるものを置く
        const rank = (tile: number) =>
          isLand() ? tile : roadsAt(MASKS[kind][tile] ?? 0).length;
        const tiles = tilesIn(options, kinds());
        advance(cell, tiles[leastIndex(tiles.map((tile) => -rank(tile)))]);
        seek();
      },
      { origin: [0, 0.1, 0] }
    );

    start();
    for (let n = 0; n < HEAD_START; n++) {
      advance(focus);
      seek();
    }
    settled.fill(Number.NEGATIVE_INFINITY);
    lit.fill(Number.NEGATIVE_INFINITY);

    const over = new Vector3();
    return {
      action(key) {
        if (key === "reseed") {
          seed++;
          start();
          return;
        }
        context.setParam("auto", false);
        if (isDone) {
          start();
        }
        advance(focus);
        seek();
      },
      change(key) {
        const chosen = params["kind"];
        if (key === "kind" && isKind(chosen)) {
          kind = chosen;
        }
        if (key !== "speed" && key !== "auto") {
          start();
        }
      },
      update({ dt }) {
        clock += dt;
        if (params["auto"] === true && !isDone) {
          budget += dt * Number(params["speed"]);
          for (; budget >= 1 && isRunning(); budget--) {
            advance(focus);
            seek();
          }
        }
        const pointed = cellAt(
          context.pointerOnPlane({ origin: [0, 0.1, 0] }, over)
        );
        const next = focus;
        focus = pointed >= 0 ? pointed : focus;
        draw();
        drawFigure(pointed >= 0);
        focus = next;
        const decided = wave.cells().filter(isSingle).length;
        context.readout("決まったマス", `${decided} / ${COUNT}`);
        context.readout("行き詰まった回数", `${wave.retreats()} 回`);
        context.caption(describe());
      },
    };
  },
};
