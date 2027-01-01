import {
  BoxGeometry,
  CanvasTexture,
  Group,
  Mesh,
  MeshBasicMaterial,
  PlaneGeometry,
  RepeatWrapping,
  SRGBColorSpace,
  Vector2,
} from "three";
import { palette, rng, standard } from "../../kit";
import type { Block } from "../../platformer";
import { GAME_VIEW, KEYBOARD_HINT, sideScroller } from "../../platformer-scene";
import { cameraFrame } from "../../platformer-view";
import type { DemoContext, DemoModule } from "../../types";
import { historyGraph } from "../../widgets";

type Rect = { minX: number; minY: number; maxX: number; maxY: number };

/** ステージ全体を囲む枠。 */
const LEVEL: Rect = { minX: -8, minY: -2, maxX: 66, maxY: 14 };
/** 2 つの部屋の境目。 */
const DOOR = 31;
/** 天井の低い部屋と、高い部屋。 */
const ROOMS: readonly Rect[] = [
  { minX: LEVEL.minX, minY: LEVEL.minY, maxX: DOOR, maxY: 8.5 },
  { minX: DOOR, minY: LEVEL.minY, maxX: LEVEL.maxX, maxY: LEVEL.maxY },
];
const ROOM_COLORS = ["#4b5868", "#6a5d50"] as const;

/** 床と段差（草の生えた足場）。 */
const FLOORS: readonly Block[] = [
  { x: -8, y: -2, w: 14, h: 2 },
  { x: 6, y: -2, w: 5, h: 3.6 },
  { x: 11, y: -2, w: 7, h: 5.2 },
  { x: 18, y: -2, w: 5, h: 3.6 },
  { x: 23, y: -2, w: 19, h: 2 },
  { x: 42, y: -2, w: 5, h: 3.7 },
  { x: 47, y: -2, w: 5, h: 5.4 },
  { x: 52, y: -2, w: 14, h: 7.1 },
];
/** 外壁・天井・部屋を仕切る壁。 */
const WALLS: readonly Block[] = [
  { x: -8, y: 0, w: 1, h: 8.5 },
  { x: -8, y: 7.9, w: 39, h: 0.6 },
  { x: 30.6, y: 5, w: 0.8, h: 9 },
  { x: DOOR, y: 13.4, w: 35, h: 0.6 },
  { x: 65, y: 5.1, w: 1, h: 8.9 },
];

/** 1 軸ぶん：幅が足りなければ中央、足りれば [min + half, max - half] に収める。 */
const clampAxis = (value: number, min: number, max: number, half: number) =>
  max - min < half * 2
    ? (min + max) / 2
    : Math.min(max - half, Math.max(min + half, value));

/** 画面（中心 ± 半分の幅・高さ）が rect の中に収まるよう、中心を押し戻す。 */
const confine = (center: Vector2, rect: Rect) =>
  center.set(
    clampAxis(center.x, rect.minX, rect.maxX, GAME_VIEW.halfWidth),
    clampAxis(center.y, rect.minY, rect.maxY, GAME_VIEW.halfHeight)
  );

/** 画面のうち、部屋の外（何も作っていない場所）が映っている割合。 */
const outsideRatio = (center: Vector2) => {
  const { halfWidth, halfHeight } = GAME_VIEW;
  let inside = 0;
  for (const room of ROOMS) {
    const width =
      Math.min(center.x + halfWidth, room.maxX) -
      Math.max(center.x - halfWidth, room.minX);
    const height =
      Math.min(center.y + halfHeight, room.maxY) -
      Math.max(center.y - halfHeight, room.minY);
    inside += Math.max(0, width) * Math.max(0, height);
  }
  return Math.max(0, 1 - inside / (4 * halfWidth * halfHeight));
};

/** 模様を描いたテクスチャ。1 枚が tile メートル四方を覆う。 */
function pattern(
  context: DemoContext,
  tile: number,
  width: number,
  height: number,
  draw: (paint: CanvasRenderingContext2D, size: number) => void
) {
  const canvas = document.createElement("canvas");
  canvas.width = 256;
  canvas.height = 256;
  const paint = canvas.getContext("2d");
  if (paint) {
    draw(paint, canvas.width);
  }
  const texture = context.track(new CanvasTexture(canvas));
  texture.colorSpace = SRGBColorSpace;
  texture.wrapS = RepeatWrapping;
  texture.wrapT = RepeatWrapping;
  texture.repeat.set(width / tile, height / tile);
  texture.anisotropy = 4;
  return texture;
}

/** 石積みの壁。段ごとに半分ずらす。 */
const drawStones = (paint: CanvasRenderingContext2D, size: number) => {
  const random = rng(21);
  const row = size / 4;
  const column = size / 2;
  paint.fillStyle = "#c9c9c9";
  paint.fillRect(0, 0, size, size);
  for (let y = 0; y < 4; y++) {
    for (let x = -1; x < 2; x++) {
      const shade = 226 + Math.round(random() * 29);
      paint.fillStyle = `rgb(${shade} ${shade} ${shade})`;
      const left = x * column + (y % 2) * (column / 2);
      paint.fillRect(left + 2, y * row + 2, column - 4, row - 4);
    }
  }
};

/** 何も作っていない場所の斜線。 */
const drawHatch = (paint: CanvasRenderingContext2D, size: number) => {
  paint.fillStyle = "#0d0d0e";
  paint.fillRect(0, 0, size, size);
  paint.strokeStyle = "#232326";
  paint.lineWidth = size / 14;
  for (let offset = -size; offset <= size * 2; offset += size / 4) {
    paint.beginPath();
    paint.moveTo(offset, size);
    paint.lineTo(offset + size, 0);
    paint.stroke();
  }
};

const captions: Record<string, string> = {
  none: "プレイヤーを追うだけなので、床の下や、ステージの端の外側（斜線の部分）まで画面に映ってしまう。",
  level:
    "ゲームの画面（白い枠）が緑の枠からはみ出さないように、中心を押し戻す。低い天井の上は枠の中なので、段の上では映ってしまう。",
  rooms:
    "部屋ごとの枠で押し戻すので、低い天井の上も映らない。部屋を移ると、カメラは新しい枠の中へなめらかに動く。",
};

/** 矩形の範囲に枠を合わせる。inner は内側へ寄せる幅。 */
const outline = (
  frame: ReturnType<typeof cameraFrame>,
  rect: Rect,
  inner = 0
) =>
  frame.set(
    new Vector2((rect.minX + rect.maxX) / 2, (rect.minY + rect.maxY) / 2),
    (rect.maxX - rect.minX) / 2 - inner,
    (rect.maxY - rect.minY) / 2 - inner
  );

export const demo: DemoModule = {
  alt: "カメラが動ける範囲を決めて、ステージの外が画面に映らないようにするカメラ制限領域のデモ。プレイヤーを追うだけのカメラは、ステージの端や床の下に来ると、何も作っていない場所まで映す。制限領域があると、画面がその枠からはみ出さないようにカメラを押し戻すので、端ではプレイヤーだけが画面の端へ寄る。部屋ごとに枠を分けると、天井の低い部屋では天井の上も映らない。小窓は、遊ぶ人が実際に見る画面。",
  camera: { position: [0, 4.2, 34], target: [0, 4.2, 0], orbit: false },
  studio: { floor: false, fog: false, shadows: false },
  controls: [
    {
      type: "select",
      key: "mode",
      label: "カメラの制限",
      value: "rooms",
      options: [
        { value: "none", label: "制限なし（追いかけるだけ）" },
        { value: "level", label: "ステージ全体の枠" },
        { value: "rooms", label: "部屋ごとの枠" },
      ],
    },
    {
      type: "range",
      key: "smooth",
      label: "カメラの動きの速さ",
      min: 1,
      max: 20,
      step: 0.5,
      value: 4,
    },
  ],
  legend: [
    { color: palette.ink, label: "ゲームカメラに映る範囲" },
    { color: palette.lime, label: "いま使っている制限領域" },
    { color: palette.muted, label: "ほかの部屋の制限領域" },
  ],
  hint: KEYBOARD_HINT,
  setup(context) {
    const { params } = context;
    const frames = new Group();
    const roomFrames = ROOMS.map(() => cameraFrame(frames, palette.muted));
    const active = cameraFrame(frames, palette.lime, { width: 3 });
    let roomIndex = 0;
    const scene = sideScroller(context, {
      blocks: [...FLOORS, ...WALLS],
      visible: FLOORS,
      outdoor: false,
      beforeInset: (inset) => {
        const mode = String(params["mode"]);
        active.visible = !inset && mode !== "none";
        for (const [index, frame] of roomFrames.entries()) {
          frame.visible = !inset && mode === "rooms" && index !== roomIndex;
        }
      },
    });
    const { world } = scene;
    world.add(frames);

    // 何も作っていない場所は斜線、部屋の奥は石積みの壁
    const outside = new Mesh(
      new PlaneGeometry(200, 80),
      new MeshBasicMaterial({
        map: pattern(context, 4, 200, 80, drawHatch),
        toneMapped: false,
      })
    );
    outside.position.set(29, 4, -1.6);
    world.add(outside);
    for (const [index, room] of ROOMS.entries()) {
      const width = room.maxX - room.minX;
      const height = room.maxY - room.minY;
      const wall = new Mesh(
        new PlaneGeometry(width, height),
        new MeshBasicMaterial({
          color: ROOM_COLORS[index] ?? ROOM_COLORS[0],
          map: pattern(context, 5, width, height, drawStones),
          toneMapped: false,
        })
      );
      wall.position.set(
        (room.minX + room.maxX) / 2,
        (room.minY + room.maxY) / 2,
        -1.2
      );
      world.add(wall);
    }
    const stone = standard("#5a564f", { roughness: 0.95 });
    for (const block of WALLS) {
      const wall = new Mesh(new BoxGeometry(block.w, block.h, 2), stone);
      wall.position.set(block.x + block.w / 2, block.y + block.h / 2, 0);
      world.add(wall);
    }

    for (const [index, room] of ROOMS.entries()) {
      const frame = roomFrames[index];
      if (frame) {
        outline(frame, room, 0.12);
      }
    }
    const graph = historyGraph(context, {
      title: "ステージの外が映っている割合（%）",
      min: 0,
      max: 60,
      seconds: 10,
      series: [{ color: palette.coral }],
    });

    /** 最初のフレームで目標の位置に置く。 */
    let center: Vector2 | undefined;
    const target = new Vector2();
    return {
      dispose: scene.dispose,
      update({ dt }) {
        const position = scene.step(dt);
        const mode = String(params["mode"]);
        roomIndex = position.x < DOOR ? 0 : 1;
        const room = ROOMS[roomIndex] ?? LEVEL;
        const limit = mode === "rooms" ? room : LEVEL;
        target.set(position.x, position.y + 1.5);
        if (mode !== "none") {
          confine(target, limit);
        }
        center ??= target.clone();
        center.lerp(target, 1 - Math.exp(-Number(params["smooth"]) * dt));
        scene.look(center, dt);
        outline(active, limit);

        const ratio = outsideRatio(center) * 100;
        if (dt > 0) {
          graph.push([ratio], dt);
        }
        context.readout("ステージの外が映る割合", `${Math.round(ratio)}%`);
        context.readout(
          "いまの部屋",
          roomIndex === 0 ? "天井の低い部屋" : "天井の高い部屋"
        );
        context.readout("操作", scene.isManual() ? "キーボード" : "自動");
        context.caption(captions[mode] ?? "");
      },
    };
  },
};
