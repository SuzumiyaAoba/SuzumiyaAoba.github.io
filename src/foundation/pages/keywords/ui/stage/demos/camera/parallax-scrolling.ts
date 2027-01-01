import {
  BufferGeometry,
  CanvasTexture,
  CircleGeometry,
  Color,
  DoubleSide,
  Float32BufferAttribute,
  Group,
  Mesh,
  MeshBasicMaterial,
  SRGBColorSpace,
  Vector2,
} from "three";
import { clamp, fbm2, fixedStep, palette, rng, TAU } from "../../kit";
import { PLAYER, Player } from "../../platformer";
import { courseView, playerView } from "../../platformer-view";
import type { DemoContext, DemoModule, DemoParams } from "../../types";
import { HUD_FONT, hudCanvas } from "../../widgets";

const STEP = 1 / 120;
/** 背景 1 枚の横幅。この幅でくり返し並べる。 */
const TILE = 40;
const CAMERA_DISTANCE = 16;
const CAMERA_HEIGHT = 3;
/** 一番奥の層（約 184 m 先）まで映す。 */
const FAR = 400;
/** 層の下の端。画面の外まで塗っておく。 */
const BOTTOM = -14;
/** プレイヤーが走る地面（当たり判定だけに使う）。 */
const GROUND = [{ x: -20, y: -3, w: 1e6, h: 3 }];

/** 頂点ごとに色を付けた平らな絵。 */
class Picture {
  readonly positions: number[] = [];
  readonly colors: number[] = [];

  triangle(
    points: readonly (readonly [number, number])[],
    colors: readonly Color[]
  ) {
    for (const [index, [x, y]] of points.entries()) {
      const color = colors[index] ?? colors[0];
      this.positions.push(x, y, 0);
      this.colors.push(color?.r ?? 0, color?.g ?? 0, color?.b ?? 0);
    }
  }

  /** 上の線 top から下の線 foot まで、色を変えながら塗る。横幅 TILE ぶん。 */
  strip(
    top: (x: number) => number,
    foot: (x: number) => number,
    upper: Color,
    lower: Color,
    steps = 320
  ) {
    for (let index = 0; index < steps; index++) {
      const a = (index / steps) * TILE;
      const b = ((index + 1) / steps) * TILE;
      this.triangle(
        [
          [a, top(a)],
          [a, foot(a)],
          [b, top(b)],
        ],
        [upper, lower, upper]
      );
      this.triangle(
        [
          [b, top(b)],
          [a, foot(a)],
          [b, foot(b)],
        ],
        [upper, lower, lower]
      );
    }
  }

  build() {
    const geometry = new BufferGeometry();
    geometry.setAttribute(
      "position",
      new Float32BufferAttribute(this.positions, 3)
    );
    geometry.setAttribute("color", new Float32BufferAttribute(this.colors, 3));
    return new Mesh(
      geometry,
      new MeshBasicMaterial({
        vertexColors: true,
        side: DoubleSide,
        toneMapped: false,
        fog: false,
      })
    );
  }
}

/** 横幅 TILE で左右の端がつながるノイズ。円周の上でノイズを読む。 */
const periodicNoise = (x: number, seed: number, roughness: number) => {
  const angle = (x / TILE) * TAU;
  return fbm2(
    Math.cos(angle) * roughness + seed * 7.1,
    Math.sin(angle) * roughness + seed * 3.3,
    4
  );
};

const color = (value: string) => new Color(value);

/** 遠くの山：稜線と、高いところに残る雪。 */
function mountains() {
  const picture = new Picture();
  const ridge = (x: number) =>
    2.4 + 7.4 * (0.42 - Math.abs(periodicNoise(x, 1, 1.15))) ** 1;
  const snow = (x: number) =>
    Math.min(ridge(x), 4 + periodicNoise(x, 5, 9) * 1.6);
  picture.strip(ridge, () => 0.2, color("#8ba6bf"), color("#cddbe2"));
  picture.strip(
    () => 0.2,
    () => BOTTOM,
    color("#cddbe2"),
    color("#cddbe2"),
    1
  );
  picture.strip(ridge, snow, color("#f4f7f7"), color("#dfe8ec"));
  return picture.build();
}

/** 丘：なだらかな起伏。 */
function hills() {
  const picture = new Picture();
  const ridge = (x: number) => 1.5 + periodicNoise(x, 2, 0.9) * 3.4;
  picture.strip(ridge, () => -0.6, color("#6fa08d"), color("#a9c7b8"));
  picture.strip(
    () => -0.6,
    () => BOTTOM,
    color("#a9c7b8"),
    color("#a9c7b8"),
    1
  );
  return picture.build();
}

/** 森：三角形を 3 段重ねた針葉樹の並び。 */
function forest() {
  const picture = new Picture();
  const random = rng(12);
  const ground = (x: number) => 0.15 + periodicNoise(x, 3, 1.6) * 0.8;
  const dark = color("#2c5a50");
  const light = color("#4a7c6c");
  picture.strip(ground, () => BOTTOM, light, light, 80);
  for (let x = 0.3; x < TILE - 0.6; x += 0.45 + random() * 0.75) {
    const tall = 1.5 + random() * 1.5;
    const foot = ground(x) - 0.1;
    for (const [from, to, half] of [
      [0.08, 0.6, 0.24],
      [0.32, 0.82, 0.18],
      [0.56, 1, 0.12],
    ] as const) {
      picture.triangle(
        [
          [x - half * tall, foot + from * tall],
          [x + half * tall, foot + from * tall],
          [x, foot + to * tall],
        ],
        [light, light, dark]
      );
    }
  }
  return picture.build();
}

/** 手前の草：画面の下の端から伸びる葉。 */
function reeds() {
  const picture = new Picture();
  const random = rng(4);
  const root = color("#1c3326");
  const tip = color("#4d7a45");
  picture.strip(
    () => -2.3,
    () => -5,
    root,
    color("#0d1812"),
    1
  );
  for (let x = 0.2; x < TILE - 0.2; x += 0.05 + random() * 0.16) {
    const clump = clamp(0.55 + periodicNoise(x, 6, 3) * 1.6);
    const tall = (0.35 + random() * 0.9) * (0.35 + clump);
    const lean = (random() - 0.5) * 0.5;
    picture.triangle(
      [
        [x - 0.045, -2.35],
        [x + 0.045, -2.35],
        [x + lean, -2.35 + tall],
      ],
      [root, root, tip]
    );
  }
  return picture.build();
}

type Layer = {
  name: string;
  /** 地面を 1 としたときに、カメラに対して流れる割合。 */
  factor: number;
  /** 凡例と棒グラフの色。 */
  color: string;
};

/** 奥から手前へ。 */
const LAYERS: readonly Layer[] = [
  { name: "遠くの山", factor: 0.08, color: "#a9c4dc" },
  { name: "丘", factor: 0.25, color: "#8fc3ae" },
  { name: "森", factor: 0.55, color: "#4f9c86" },
  { name: "地面", factor: 1, color: "#b58d6c" },
  { name: "手前の草", factor: 1.5, color: "#8fbf55" },
];

/** 光の当たり方によらず、決めた色で塗る素材。 */
const flat = (value: string) =>
  new MeshBasicMaterial({
    color: value,
    depthWrite: false,
    toneMapped: false,
    fog: false,
  });

/** 空の階調・太陽・雲。どれだけ走っても動かない（割合 0）。 */
function sky(context: DemoContext) {
  const canvas = document.createElement("canvas");
  canvas.width = 4;
  canvas.height = 512;
  const paint = canvas.getContext("2d");
  if (paint) {
    const gradient = paint.createLinearGradient(0, 0, 0, canvas.height);
    gradient.addColorStop(0, "#6fa3cb");
    gradient.addColorStop(0.45, "#b9d6e6");
    gradient.addColorStop(0.75, "#e9e9df");
    paint.fillStyle = gradient;
    paint.fillRect(0, 0, canvas.width, canvas.height);
  }
  const texture = context.track(new CanvasTexture(canvas));
  texture.colorSpace = SRGBColorSpace;
  context.scene.background = texture;

  const group = new Group();
  const sun = new Mesh(new CircleGeometry(0.6, 48), flat("#fff6dc"));
  sun.position.set(5.6, 7.3, 0);
  group.add(sun);
  const random = rng(31);
  const cloud = flat("#dfecf3");
  for (const [x, y, size] of [
    [-7.4, 7.2, 1],
    [-1.2, 6.2, 0.75],
    [9.6, 6, 0.9],
  ] as const) {
    for (let index = 0; index < 5; index++) {
      const puff = new Mesh(new CircleGeometry(1, 32), cloud);
      puff.scale.set(
        size * (0.9 + random() * 0.7),
        size * (0.24 + random() * 0.12),
        1
      );
      puff.position.set(
        x + (index - 2) * size * 0.62,
        y + (random() - 0.5) * 0.3 * size,
        0.01 * index
      );
      group.add(puff);
    }
  }
  // どの層よりも奥に置き、見かけの大きさが変わらないように拡大する
  const depth = 360;
  const scale = (CAMERA_DISTANCE + depth) / CAMERA_DISTANCE;
  group.scale.set(scale, scale, 1);
  group.position.set(0, CAMERA_HEIGHT * (1 - scale), -depth);
  context.scene.add(group);
}

/** 層ごとの流れる速さを棒で示す図。 */
function speedBars(context: DemoContext) {
  const { canvas, paint } = hudCanvas(context, {
    title: "画面の上を流れる速さ（地面を 1 とする）と奥行き",
    height: 190,
  });
  const longest = Math.max(...LAYERS.map((layer) => layer.factor));
  return (rows: readonly { speed: number; note: string }[]) => {
    if (!paint) {
      return;
    }
    paint.clearRect(0, 0, canvas.width, canvas.height);
    paint.font = `21px ${HUD_FONT}`;
    for (const [index, row] of rows.entries()) {
      const layer = LAYERS[index];
      const y = 6 + index * 37;
      const length = Math.max(2, (row.speed / longest) * 190);
      paint.fillStyle = "#a39e96";
      paint.fillText(layer?.name ?? "", 0, y + 20);
      paint.fillStyle = layer?.color ?? palette.ink;
      paint.fillRect(98, y, length, 24);
      paint.fillStyle = "#e9e5df";
      paint.fillText(row.note, 98 + length + 8, y + 20);
    }
  };
}

const describe = (params: DemoParams) => {
  if (Number(params["speed"]) === 0) {
    return "カメラが止まっているあいだは、層の奥行きの違いが分からない。走り出すと、流れる速さの差から奥行きが見えてくる。";
  }
  if (params["mode"] === "none" || Number(params["strength"]) === 0) {
    return "すべての層が地面と同じ速さで流れる。背景が 1 枚の絵に見え、遠くの山もプレイヤーのすぐ後ろにあるように感じる。";
  }
  if (params["mode"] === "depth") {
    return "層を本当に奥へ置き、同じ大きさに見えるように拡大してある。割合を計算しなくても、遠近法で遠い層ほどゆっくり流れる。";
  }
  return "遠くの山ほどゆっくり、手前の草ほど速く流れる。流れる速さの違いから、平らな絵の重なりに奥行きを感じる。";
};

export const demo: DemoModule = {
  alt: "背景を何枚かの層に分け、奥の層ほどゆっくり、手前の層ほど速く流して奥行きを感じさせるパララックス背景のデモ。プレイヤーが右へ走ると、遠くの山はほとんど動かず、丘、森、地面、手前の草の順に速く流れる。すべての層を同じ速さで動かすと、背景は 1 枚の平たい絵に見える。層ごとに動く割合を決める 2D の方法と、本当に奥へ置いて遠近法で映す 3D の方法を切り替えられる。",
  camera: {
    position: [0, CAMERA_HEIGHT, CAMERA_DISTANCE],
    target: [0, CAMERA_HEIGHT, 0],
    orbit: false,
  },
  studio: { floor: false, fog: false },
  controls: [
    {
      type: "select",
      key: "mode",
      label: "奥行きの出し方",
      value: "factor",
      options: [
        { value: "none", label: "視差なし（全部同じ速さ）" },
        { value: "factor", label: "層ごとに動く割合を決める（2D）" },
        { value: "depth", label: "本当に奥へ置く（3D）" },
      ],
    },
    {
      type: "range",
      key: "strength",
      label: "視差の強さ",
      min: 0,
      max: 1,
      step: 0.05,
      value: 1,
      format: (value) => `${Math.round(value * 100)}%`,
      hint: "0% にすると、すべての層が地面と同じ速さで流れます。",
    },
    {
      type: "range",
      key: "speed",
      label: "走る速さ",
      min: 0,
      max: 1.5,
      step: 0.05,
      value: 1,
      format: (value) => `${(value * PLAYER.run).toFixed(1)} m/s`,
    },
  ],
  legend: LAYERS.map((layer) => ({ color: layer.color, label: layer.name })),
  setup(context) {
    const { scene, params, camera } = context;
    camera.far = FAR;
    camera.updateProjectionMatrix();
    sky(context);

    // 地面だけは、プレイヤーの足場と同じ立体の土と草で描く
    const ground = new Group();
    courseView(context, [{ x: 0, y: -3, w: TILE, h: 3 }], ground);
    const pictures = [mountains(), hills(), forest(), ground, reeds()];
    const layers = LAYERS.map((layer, index) => {
      const group = new Group();
      const picture = pictures[index] ?? new Group();
      for (const copy of [-1, 0, 1]) {
        const tile = picture.clone();
        tile.position.x = copy * TILE;
        group.add(tile);
      }
      scene.add(group);
      return { ...layer, group };
    });

    const player = new Player(GROUND, new Vector2(0, 0));
    const avatar = playerView(palette.amber);
    const lane = new Group();
    lane.add(avatar);
    scene.add(lane);
    const drawBars = speedBars(context);
    const run = fixedStep(STEP);
    const shown = new Vector2();
    let cameraX = 0;
    let untilJump = 1;

    const advance = () => {
      untilJump -= STEP;
      const jumpPressed = untilJump <= 0 && player.onGround;
      if (jumpPressed) {
        untilJump = 1.6 + ((player.time * 7.3) % 1.2);
      }
      player.update(STEP, {
        move: Number(params["speed"]),
        jumpPressed,
        jumpHeld: true,
      });
    };

    return {
      update({ dt }) {
        const alpha = run(dt, advance);
        player.at(alpha, shown);
        avatar.update(player, dt, alpha);
        cameraX += (shown.x + 2.5 - cameraX) * (1 - Math.exp(-4 * dt));
        // カメラは動かさず、世界の方を逆向きに動かす
        lane.position.x = -cameraX;

        const mode = String(params["mode"]);
        const strength = mode === "none" ? 0 : Number(params["strength"]);
        const rows = layers.map(({ group, factor: full }, index) => {
          // 強さ 0 ならどの層も地面と同じ 1、強さ 1 なら決めた割合どおり
          const factor = 1 + (full - 1) * strength;
          if (mode === "depth") {
            // 割合が factor に見える奥行きへ置き、同じ大きさに見えるように拡大する
            const scale = 1 / factor;
            const depth = CAMERA_DISTANCE * (scale - 1);
            const span = TILE * scale;
            group.scale.set(scale, scale, 1);
            group.position.set(
              -(cameraX % span),
              CAMERA_HEIGHT * (1 - scale),
              -depth - (LAYERS.length - index) * 0.01
            );
            const side = depth < 0 ? " 手前" : " 奥";
            const note = `${Math.abs(depth).toFixed(0)} m${factor === 1 ? "" : side}`;
            return { speed: factor, note };
          }
          // どの層も同じ奥行きのまま、カメラが動いた距離の factor 倍だけ流す
          group.scale.set(1, 1, 1);
          group.position.set(
            -((cameraX * factor) % TILE),
            0,
            layerDepth(index)
          );
          return { speed: factor, note: factor.toFixed(2) };
        });
        drawBars(rows);
        context.readout("カメラが動いた距離", `${Math.round(cameraX)} m`);
        context.caption(describe(params));
      },
    };
  },
};

/** 2D の方法で、描く順番を決めるための奥行き。地面より奥は足場の後ろ、草は足場の手前。 */
function layerDepth(index: number) {
  const ground = 3;
  if (index === ground) {
    return 0;
  }
  return index < ground ? -1.2 - (ground - index) * 0.1 : 1.2;
}
