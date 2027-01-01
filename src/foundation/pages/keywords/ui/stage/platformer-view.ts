import {
  BoxGeometry,
  BufferAttribute,
  BufferGeometry,
  CanvasTexture,
  CapsuleGeometry,
  CircleGeometry,
  Color,
  DoubleSide,
  Float32BufferAttribute,
  Group,
  Mesh,
  MeshBasicMaterial,
  MeshStandardMaterial,
  RepeatWrapping,
  Shape,
  ShapeGeometry,
  SphereGeometry,
  SRGBColorSpace,
  Vector2,
  Vector3,
} from "three";
import type { Material, Object3D } from "three";
import { clamp, fbm2, palette, polyline, rng, standard, TAU } from "./kit";
import { PLAYER } from "./platformer";
import type { Block, Player } from "./platformer";
import type { DemoContext } from "./types";
import { HUD_FONT, hudCanvas } from "./widgets";

// ---- 地形 ----

/** 土の模様 1 枚が覆う長さ（m）。 */
const DIRT_TILE = 4;
const DIRT_SIZE = 512;
/** 足場の奥行き（m）。 */
const BLOCK_DEPTH = 2;
const GRASS_THICKNESS = 0.16;
/** これより厚い足場は地面とみなし、画面の外まで続く崖として描く。 */
const GROUND_HEIGHT = 1.9;
const CLIFF_BOTTOM = -14;
/** プレイヤーを置く奥行き。足場の前の面に寄せて、枠や線とのずれを小さくする。 */
const PLAYER_Z = 0.62;
/** 枠や線を置く奥行き（足場の前の面より手前）。 */
export const FRONT_Z = 1.05;

/**
 * 当たり判定や道すじを読み取るデモの視点。
 * 望遠にして遠くから見ると、奥行きによる位置のずれが小さくなる。
 */
export function sideView(
  target: readonly [number, number],
  halfHeight: number
) {
  const fov = 14;
  const distance = halfHeight / Math.tan((fov * Math.PI) / 360);
  return {
    position: [target[0], target[1] + 3, distance] as const,
    target: [target[0], target[1], 0] as const,
    fov,
    orbit: false,
  };
}

/** 上下左右がつながる土の模様（色のむらと小石）。 */
function dirtTexture(context: DemoContext) {
  const canvas = document.createElement("canvas");
  canvas.width = DIRT_SIZE;
  canvas.height = DIRT_SIZE;
  const paint = canvas.getContext("2d");
  if (paint) {
    const random = rng(5);
    paint.fillStyle = "#8a6a53";
    paint.fillRect(0, 0, DIRT_SIZE, DIRT_SIZE);
    /** 端をまたぐ模様が反対側にも出るように、隣の 8 枚分も描く。 */
    const blob = (color: string, radius: number, flat: number) => {
      const x = random() * DIRT_SIZE;
      const y = random() * DIRT_SIZE;
      const tilt = (random() - 0.5) * 0.8;
      paint.fillStyle = color;
      for (const dx of [-DIRT_SIZE, 0, DIRT_SIZE]) {
        for (const dy of [-DIRT_SIZE, 0, DIRT_SIZE]) {
          paint.beginPath();
          paint.ellipse(x + dx, y + dy, radius, radius * flat, tilt, 0, TAU);
          paint.fill();
        }
      }
    };
    for (let index = 0; index < 70; index++) {
      const dark = random() < 0.55;
      blob(
        dark ? "rgb(84 60 44 / 0.2)" : "rgb(172 136 108 / 0.14)",
        18 + random() * 40,
        0.55
      );
    }
    for (let index = 0; index < 44; index++) {
      blob(random() < 0.5 ? "#a58a72" : "#755844", 3 + random() * 8, 0.7);
    }
  }
  const texture = context.track(new CanvasTexture(canvas));
  texture.colorSpace = SRGBColorSpace;
  texture.wrapS = RepeatWrapping;
  texture.wrapT = RepeatWrapping;
  texture.anisotropy = 4;
  return texture;
}

/** 土の塊。模様は場面の座標にそろえ、深いところほど暗くする。上の面は草に隠れる高さで止める。 */
function dirtGeometry(block: Block, cliffs: boolean) {
  const top = block.y + block.h;
  const bottom = cliffs && block.h > GROUND_HEIGHT ? CLIFF_BOTTOM : block.y;
  const height = top - bottom - 0.03;
  const geometry = new BoxGeometry(
    block.w,
    height,
    BLOCK_DEPTH,
    1,
    Math.ceil(height / 2)
  );
  geometry.translate(block.x + block.w / 2, bottom + height / 2, 0);
  const position = geometry.getAttribute("position");
  const normal = geometry.getAttribute("normal");
  const uv = new Float32Array(position.count * 2);
  const color = new Float32Array(position.count * 3);
  for (let index = 0; index < position.count; index++) {
    const x = position.getX(index);
    const y = position.getY(index);
    const z = position.getZ(index);
    const side = Math.abs(normal.getX(index)) > 0.5;
    const lid = Math.abs(normal.getY(index)) > 0.5;
    uv[index * 2] = (side ? z : x) / DIRT_TILE;
    uv[index * 2 + 1] = (lid ? z : y) / DIRT_TILE;
    const light = 1 - 0.8 * clamp((top - y) / 9) ** 0.7;
    color.fill(light, index * 3, index * 3 + 3);
  }
  geometry.setAttribute("uv", new BufferAttribute(uv, 2));
  geometry.setAttribute("color", new BufferAttribute(color, 3));
  return geometry;
}

/** 前の面に垂れ下がる草のふち。 */
function fringeGeometry(width: number, random: () => number) {
  const shape = new Shape();
  shape.moveTo(0, 0);
  shape.lineTo(width, 0);
  shape.lineTo(width, -GRASS_THICKNESS);
  let x = width;
  while (x > 0) {
    const next = Math.max(0, x - 0.16 - random() * 0.2);
    const depth = 0.08 + random() * 0.24;
    shape.quadraticCurveTo(
      (x + next) / 2,
      -GRASS_THICKNESS - depth,
      next,
      -GRASS_THICKNESS
    );
    x = next;
  }
  shape.closePath();
  return new ShapeGeometry(shape, 5);
}

/** 上の面に生えた草（1 株あたり葉 3 枚の三角形）。 */
function tuftGeometry(width: number, random: () => number) {
  const positions: number[] = [];
  const count = Math.round(width * 1.3);
  for (let index = 0; index < count; index++) {
    const x = 0.1 + random() * (width - 0.2);
    const z = random() < 0.5 ? BLOCK_DEPTH * 0.46 : BLOCK_DEPTH * -0.42;
    for (const lean of [-0.09, 0, 0.09]) {
      const height = 0.09 + random() * 0.13;
      const root = x + lean * 0.5;
      positions.push(root - 0.025, 0, z, root + 0.025, 0, z);
      positions.push(root + lean, height, z);
    }
  }
  const geometry = new BufferGeometry();
  geometry.setAttribute("position", new Float32BufferAttribute(positions, 3));
  geometry.computeVertexNormals();
  return geometry;
}

/**
 * コースを、草の生えた土の足場として描く。
 * cliffs を false にすると、地面を画面の下まで伸ばさず、当たり判定と同じ大きさで描く。
 */
export function courseView(
  context: DemoContext,
  blocks: readonly Block[],
  parent: Object3D,
  cliffs = true
) {
  const random = rng(17);
  const dirt = new MeshStandardMaterial({
    map: dirtTexture(context),
    vertexColors: true,
    roughness: 0.95,
  });
  const lawn = standard("#86b25d", { roughness: 0.9 });
  const fringe = standard("#6f9d4c", { roughness: 0.9 });
  const blade = standard("#7dab56", { roughness: 0.9 });
  blade.side = DoubleSide;
  for (const block of blocks) {
    const top = block.y + block.h;
    const body = new Mesh(dirtGeometry(block, cliffs), dirt);
    body.castShadow = true;
    body.receiveShadow = true;
    const slab = new Mesh(
      new BoxGeometry(block.w, GRASS_THICKNESS, BLOCK_DEPTH + 0.04),
      lawn
    );
    slab.position.set(block.x + block.w / 2, top - GRASS_THICKNESS / 2, 0);
    slab.receiveShadow = true;
    const edge = new Mesh(fringeGeometry(block.w, random), fringe);
    edge.position.set(block.x, top, BLOCK_DEPTH / 2 + 0.03);
    edge.receiveShadow = true;
    const tufts = new Mesh(tuftGeometry(block.w, random), blade);
    tufts.position.set(block.x, top, 0);
    parent.add(body, slab, edge, tufts);
  }
}

// ---- 夕景 ----

/** 空の階調（上から下へ）。 */
const SKY_STOPS = [
  [0, "#0e1520"],
  [0.3, "#1a2738"],
  [0.5, "#33414f"],
  [0.57, "#5b5452"],
  [0.63, "#38424d"],
  [1, "#141b24"],
] as const;

type Ridge = {
  z: number;
  base: number;
  amplitude: number;
  frequency: number;
  color: string;
  mist: string;
  trees?: boolean;
};

/** 奥から手前へ。本当に奥へ置くので、カメラが動くと自然に視差が付く。 */
const RIDGES: readonly Ridge[] = [
  {
    z: -46,
    base: 3,
    amplitude: 11,
    frequency: 0.035,
    color: "#3b4a5a",
    mist: "#4a5562",
  },
  {
    z: -28,
    base: 0.6,
    amplitude: 6,
    frequency: 0.06,
    color: "#2b3947",
    mist: "#374452",
  },
  {
    z: -15,
    base: -1.6,
    amplitude: 3,
    frequency: 0.09,
    color: "#1d2833",
    mist: "#283440",
    trees: true,
  },
];

const RIDGE_FROM = -70;
const RIDGE_TO = 135;
const RIDGE_FLOOR = -40;

/** 山の稜線の帯。上は濃く、下へ行くほど霧の色に近づける。 */
function ridgeGeometry(ridge: Ridge, seed: number) {
  const height = (x: number) =>
    ridge.base +
    fbm2(x * ridge.frequency + seed * 9.7, seed, 4) * ridge.amplitude;
  const top = new Color(ridge.color);
  const mist = new Color(ridge.mist);
  const positions: number[] = [];
  const colors: number[] = [];
  const indices: number[] = [];
  const steps = 260;
  for (let index = 0; index <= steps; index++) {
    const x = RIDGE_FROM + ((RIDGE_TO - RIDGE_FROM) * index) / steps;
    const foot = ridge.base - ridge.amplitude * 0.75;
    positions.push(x, height(x), 0, x, foot, 0, x, RIDGE_FLOOR, 0);
    for (const color of [top, mist, mist]) {
      colors.push(color.r, color.g, color.b);
    }
    if (index < steps) {
      const at = index * 3;
      indices.push(at, at + 1, at + 3, at + 3, at + 1, at + 4);
      indices.push(at + 1, at + 2, at + 4, at + 4, at + 2, at + 5);
    }
  }
  if (ridge.trees) {
    // 針葉樹：三角形を 3 段に重ねる
    const random = rng(seed + 3);
    for (let x = RIDGE_FROM; x < RIDGE_TO; x += 0.5 + random() * 1.5) {
      const tall = 1.1 + random() * 1.7;
      const foot = height(x) - 0.25;
      for (const [from, to, half] of [
        [0, 0.6, 0.27],
        [0.3, 0.82, 0.2],
        [0.55, 1, 0.13],
      ] as const) {
        const at = positions.length / 3;
        positions.push(x - half * tall, foot + from * tall, 0);
        positions.push(x + half * tall, foot + from * tall, 0);
        positions.push(x, foot + to * tall, 0);
        indices.push(at, at + 1, at + 2);
        for (let corner = 0; corner < 3; corner++) {
          colors.push(top.r, top.g, top.b);
        }
      }
    }
  }
  const geometry = new BufferGeometry();
  geometry.setAttribute("position", new Float32BufferAttribute(positions, 3));
  geometry.setAttribute("color", new Float32BufferAttribute(colors, 3));
  geometry.setIndex(indices);
  return geometry;
}

/** 光の当たり方によらない、背景の素材。色を省くと頂点の色を使う。 */
const flat = (color?: string): Material =>
  new MeshBasicMaterial({
    ...(color ? { color } : { vertexColors: true }),
    toneMapped: false,
    fog: false,
    side: DoubleSide,
  });

/** 日が落ちたあとの空と山並み。parent（動く世界）の奥に置く。 */
export function duskBackdrop(context: DemoContext, parent: Object3D) {
  const canvas = document.createElement("canvas");
  canvas.width = 4;
  canvas.height = 512;
  const paint = canvas.getContext("2d");
  if (paint) {
    const gradient = paint.createLinearGradient(0, 0, 0, canvas.height);
    for (const [stop, color] of SKY_STOPS) {
      gradient.addColorStop(stop, color);
    }
    paint.fillStyle = gradient;
    paint.fillRect(0, 0, canvas.width, canvas.height);
  }
  const sky = context.track(new CanvasTexture(canvas));
  sky.colorSpace = SRGBColorSpace;
  context.scene.background = sky;

  for (const [index, ridge] of RIDGES.entries()) {
    const mesh = new Mesh(ridgeGeometry(ridge, index + 1), flat());
    mesh.position.z = ridge.z;
    parent.add(mesh);
  }
  const moon = new Mesh(new CircleGeometry(2.1, 48), flat("#d9d0bd"));
  moon.position.set(38, 30, -90);
  context.scene.add(moon);
}

// ---- プレイヤー ----

/** 画面の右を向いたときに、顔が見えるように体を開いておく角度。 */
const YAW = (58 * Math.PI) / 180;
/** 1 周期（左右 1 歩ずつ）で進む距離（m）。 */
const STRIDE = 1.7;
/** 着地してから、つぶれた体が戻るまでの秒数。 */
const SQUASH_TIME = 0.16;

/** 描画に要る状態だけを取り出したもの。 */
type PlayerPose = Pick<
  Player,
  "at" | "velocity" | "onGround" | "facing" | "time" | "landedAt"
>;

/** 丸い体に短い手足の付いたプレイヤー。足元が原点で、当たり判定（0.6 × 1 m）に収まる。 */
export function playerView(color: string = palette.amber) {
  const root = new Group();
  const turn = new Group();
  const upper = new Group();
  root.position.z = PLAYER_Z;
  root.add(turn);
  const skin = standard(color, { roughness: 0.6 });
  const cream = standard("#f7efe0", { roughness: 0.75 });
  const dark = standard("#2a2521", { roughness: 0.6 });

  const torso = new Mesh(new CapsuleGeometry(0.27, 0.31, 8, 24), skin);
  torso.position.y = 0.575;
  const face = new Mesh(new SphereGeometry(1, 24, 16), cream);
  face.scale.set(0.205, 0.16, 0.1);
  face.position.set(0, 0.69, 0.2);
  upper.add(torso, face);
  const ball = new SphereGeometry(1, 16, 12);
  for (const side of [-1, 1]) {
    const eye = new Mesh(ball, dark);
    eye.scale.set(0.036, 0.07, 0.02);
    eye.position.set(side * 0.08, 0.7, 0.295);
    upper.add(eye);
  }
  turn.add(upper);
  const limbs = [-1, 1].map((side) => {
    const foot = new Mesh(ball, dark);
    foot.scale.set(0.105, 0.075, 0.155);
    foot.castShadow = true;
    const hand = new Mesh(ball, skin);
    hand.scale.setScalar(0.075);
    turn.add(foot);
    upper.add(hand);
    return { side, foot, hand };
  });
  torso.castShadow = true;

  const shown = new Vector2();
  let yaw = YAW;
  let phase = 0;

  /** 走る・跳ぶ・着地の姿勢を付ける。 */
  const pose = (state: PlayerPose, dt: number) => {
    const speed = Math.abs(state.velocity.x);
    const run = clamp(speed / PLAYER.run);
    phase += (speed * dt * TAU) / STRIDE;
    const sinceLand = state.time - state.landedAt;
    const landing =
      state.onGround && state.landedAt >= 0
        ? clamp(1 - sinceLand / SQUASH_TIME)
        : 0;
    const height = 1 - 0.2 * landing;
    turn.scale.set(1 / Math.sqrt(height), height, 1 / Math.sqrt(height));
    const rising = state.onGround ? 0 : clamp(state.velocity.y / 10, -1, 1);
    upper.rotation.x = state.onGround ? 0.14 * run : -0.08 * rising;
    upper.position.y = state.onGround
      ? -0.02 * run * (1 - Math.abs(Math.sin(phase)))
      : 0;
    for (const { side, foot, hand } of limbs) {
      const swing = phase + (side > 0 ? 0 : Math.PI);
      if (state.onGround) {
        foot.position.set(
          side * 0.13,
          0.075 + Math.max(0, Math.cos(swing)) * 0.13 * run,
          Math.sin(swing) * 0.2 * run
        );
        hand.position.set(
          side * 0.28,
          0.46 + 0.05 * run,
          -Math.sin(swing) * 0.2 * run
        );
      } else {
        foot.position.set(side * 0.13, 0.1 + side * 0.03, side * 0.13 - 0.03);
        hand.position.set(side * 0.28, 0.5 + 0.12 * rising, 0.05);
      }
    }
  };

  const update = (state: PlayerPose, dt: number, alpha = 1) => {
    state.at(alpha, shown);
    root.position.set(shown.x, shown.y, PLAYER_Z);
    yaw += (state.facing * YAW - yaw) * (1 - Math.exp(-16 * dt));
    turn.rotation.y = yaw;
    pose(state, dt);
  };
  return Object.assign(root, { update });
}

// ---- 枠と図 ----

/** 画面の枠など、プレイヤーのいる面に置く長方形の線。 */
export function cameraFrame(
  parent: Object3D,
  color: string = palette.ink,
  options: { width?: number; opacity?: number; dashed?: boolean } = {}
) {
  const { dashed, ...rest } = options;
  const frame = polyline([], color, {
    width: 2.5,
    ...rest,
    ...(dashed ? { dashed, dashSize: 0.3, gapSize: 0.2 } : {}),
  });
  parent.add(frame);
  const corners = Array.from({ length: 5 }, () => new Vector3());
  const set = (
    center: Vector2,
    halfWidth: number,
    halfHeight: number,
    roll = 0
  ) => {
    const cos = Math.cos(roll);
    const sin = Math.sin(roll);
    for (const [index, corner] of corners.entries()) {
      const x = index === 1 || index === 2 ? halfWidth : -halfWidth;
      const y = index === 2 || index === 3 ? halfHeight : -halfHeight;
      corner.set(
        center.x + x * cos - y * sin,
        center.y + x * sin + y * cos,
        FRONT_Z
      );
    }
    frame.setPoints(corners);
  };
  return Object.assign(frame, { set });
}

/** 当たり判定の箱を示す線。 */
export function hitboxFrame(parent: Object3D, color: string = palette.ink) {
  const frame = cameraFrame(parent, color, { width: 2 });
  const center = new Vector2();
  const follow = (position: Vector2) => {
    center.set(position.x, position.y + PLAYER.height / 2);
    frame.set(center, PLAYER.width / 2, PLAYER.height / 2);
  };
  return Object.assign(frame, { follow });
}

type TimelineMark = {
  /** 基準の出来事からの時間（ミリ秒）。 */
  at: number;
  color: string;
  label: string;
  /** 文字を線のどちら側に書くか。 */
  side: "left" | "right";
};

/**
 * HUD に置く、2 つの出来事の間隔を横に並べた小さな図。
 * 基準の出来事を 0 ミリ秒として、猶予の範囲を帯で、出来事を縦線で描く。
 */
export function timelineHud(
  context: DemoContext,
  options: { title: string; from: number; to: number; bandColor: string }
) {
  const { title, from, to, bandColor } = options;
  const { canvas, paint } = hudCanvas(context, { title, height: 150 });
  const toX = (time: number) =>
    8 + ((time - from) / (to - from)) * (canvas.width - 16);
  const draw = (band: number, marks: readonly TimelineMark[]) => {
    if (!paint) {
      return;
    }
    paint.clearRect(0, 0, canvas.width, canvas.height);
    paint.font = `22px ${HUD_FONT}`;
    if (band > 0) {
      paint.fillStyle = bandColor;
      paint.globalAlpha = 0.38;
      paint.fillRect(toX(0), 40, toX(band) - toX(0), 66);
      paint.globalAlpha = 1;
    }
    paint.fillStyle = "#5f5a53";
    paint.fillRect(8, 106, canvas.width - 16, 2);
    paint.fillStyle = "#a39e96";
    paint.textAlign = "center";
    for (let tick = 0; tick <= to; tick += 100) {
      paint.fillRect(toX(tick) - 1, 106, 2, 9);
      paint.fillText(tick === 0 ? "0" : `${tick} ms`, toX(tick), 140);
    }
    for (const mark of marks) {
      const x = toX(mark.at);
      paint.fillStyle = mark.color;
      paint.fillRect(x - 2.5, 30, 5, 76);
      paint.textAlign = mark.side === "left" ? "right" : "left";
      paint.fillText(mark.label, x + (mark.side === "left" ? 2 : -2), 22);
    }
  };
  return { draw };
}
