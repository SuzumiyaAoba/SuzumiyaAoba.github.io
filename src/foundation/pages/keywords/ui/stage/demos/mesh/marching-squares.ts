import {
  BufferAttribute,
  BufferGeometry,
  Color,
  DoubleSide,
  Group,
  IcosahedronGeometry,
  InstancedMesh,
  Matrix4,
  Mesh,
  MeshBasicMaterial,
  MeshStandardMaterial,
  Quaternion,
  RingGeometry,
  Vector2,
  Vector3,
} from "three";
import type { Object3D } from "three";
import {
  clamp,
  fbm2,
  fixedStep,
  palette,
  pointCloud,
  segments,
  smoothstep,
  standard,
} from "../../kit";
import { marchSquares, SQUARE_CORNERS, SQUARE_SEGMENTS } from "../../marching";
import type { DemoModule } from "../../types";
import { HUD_CODE_FONT, HUD_FONT, hudCanvas } from "../../widgets";

const WIDTH = 17;
const HEIGHT = 9;
const LEFT = -WIDTH / 2;
const BOTTOM = -4.3;
/** 地形を見る高さ。上から見下ろして、草の生えた面が見えるようにする。 */
const VIEW_HEIGHT = 3;
/** 地形の奥行き。 */
const DEPTH = 2.2;
/** 掘っても残る、底の岩盤の厚さ。 */
const BEDROCK = 0.45;
/** 掘った結果を覚えておく、細かい格子の横のマスの数。 */
const FINE = 192;
const MAX_CELLS = 96;
const MAX_POINTS = (MAX_CELLS + 1) * 60;

const BALLS = 26;
const RADIUS = 0.22;
const BALL_DEPTH = -0.55;
const GRAVITY = 12;
const STEP = 1 / 120;
/** これだけの間ほとんど動かなければ、上から落とし直す。 */
const IDLE = 5;

/** 最初に掘っておく穴（位置と半径）。 */
const CRATERS = [
  [-3.1, 1.3, 1.25],
  [2.3, -0.6, 1.1],
  [3.4, -1.3, 0.9],
] as const;

/** 等間隔の格子に並べた値。 */
type Field = {
  nx: number;
  ny: number;
  spacing: number;
  values: Float32Array;
};

function makeField(cells: number): Field {
  const spacing = WIDTH / cells;
  const nx = cells + 1;
  const ny = Math.floor(HEIGHT / spacing) + 1;
  return { nx, ny, spacing, values: new Float32Array(nx * ny) };
}

/** 格子の間の値を、まわりの 4 点から読む。 */
function sampleField({ nx, ny, spacing, values }: Field, x: number, y: number) {
  const fx = clamp((x - LEFT) / spacing, 0, nx - 1.001);
  const fy = clamp((y - BOTTOM) / spacing, 0, ny - 1.001);
  const i = Math.floor(fx);
  const j = Math.floor(fy);
  const tx = fx - i;
  const ty = fy - j;
  const at = (column: number, row: number) => values[column + nx * row] ?? 0;
  return (
    (at(i, j) * (1 - tx) + at(i + 1, j) * tx) * (1 - ty) +
    (at(i, j + 1) * (1 - tx) + at(i + 1, j + 1) * tx) * ty
  );
}

/** 値が減っていく向き（土から外へ向かう向き）。長さは、値の変わり方の急さ。 */
function outward(field: Field, x: number, y: number, out: Vector2) {
  const e = field.spacing * 0.5;
  return out
    .set(
      sampleField(field, x - e, y) - sampleField(field, x + e, y),
      sampleField(field, x, y - e) - sampleField(field, x, y + e)
    )
    .divideScalar(2 * e);
}

/** 各格子点に、fn の値を入れる。 */
function fillField(field: Field, fn: (x: number, y: number) => number) {
  const { nx, ny, spacing, values } = field;
  for (let j = 0; j < ny; j++) {
    for (let i = 0; i < nx; i++) {
      values[i + nx * j] = fn(LEFT + i * spacing, BOTTOM + j * spacing);
    }
  }
}

/** 地形の値。地面より下ほど大きく、ノイズで洞窟や張り出しを作る。 */
function terrain(x: number, y: number) {
  const ground = 0.9 + Math.sin(x * 0.35) * 1.1 + Math.sin(x * 0.9 + 1) * 0.35;
  const caves = fbm2(x * 0.24 + 4, y * 0.26 + 9, 4) * 2.4;
  const bedrock = (BOTTOM + 1.6 - y) * 1.5;
  return Math.max((ground - y) * 0.7 + caves, bedrock);
}

/** 円の形に掘る（sign が負）か、盛る。円までの距離を値にするので、ふちがなめらかになる。 */
function brush(
  field: Field,
  x: number,
  y: number,
  radius: number,
  sign: number
) {
  const { nx, ny, spacing, values } = field;
  const reach = radius * 1.6;
  const from = (at: number, start: number) =>
    Math.max(0, Math.floor((at - reach - start) / spacing));
  const to = (at: number, start: number, count: number) =>
    Math.min(count - 1, Math.ceil((at + reach - start) / spacing));
  for (let j = from(y, BOTTOM); j <= to(y, BOTTOM, ny); j++) {
    const py = BOTTOM + j * spacing;
    if (py < BOTTOM + BEDROCK) {
      continue;
    }
    for (let i = from(x, LEFT); i <= to(x, LEFT, nx); i++) {
      const gap = Math.hypot(LEFT + i * spacing - x, py - y);
      const inside = (radius - gap) * 1.2;
      const index = i + nx * j;
      const value = values[index] ?? 0;
      values[index] =
        sign < 0 ? Math.min(value, -inside) : Math.max(value, inside);
    }
  }
}

type Line = { a: Vector2; b: Vector2 };

const GRASS = new Color("#7da457");
const SOIL = new Color("#94704f");
const DEEP = new Color("#49372b");

/** 輪郭と塗りから、奥行きのある土の塊を作る。 */
function soilBlock() {
  const face = new Mesh(
    new BufferGeometry(),
    new MeshBasicMaterial({ vertexColors: true })
  );
  const walls = new Mesh(
    new BufferGeometry(),
    new MeshStandardMaterial({
      vertexColors: true,
      roughness: 0.9,
      side: DoubleSide,
    })
  );
  walls.receiveShadow = true;
  const color = new Color();
  const normal = new Vector2();

  /** 手前の切り口。深い所ほど暗くする。 */
  const drawFace = (field: Field, fill: readonly number[]) => {
    const count = fill.length / 2;
    const positions = new Float32Array(count * 3);
    const colors = new Float32Array(count * 3);
    for (let index = 0; index < count; index++) {
      const x = fill[index * 2] ?? 0;
      const y = fill[index * 2 + 1] ?? 0;
      positions.set([x, y, 0], index * 3);
      const depth = smoothstep(0, 1.6, sampleField(field, x, y));
      color.lerpColors(SOIL, DEEP, depth).toArray(colors, index * 3);
    }
    face.geometry.dispose();
    face.geometry = new BufferGeometry();
    face.geometry.setAttribute("position", new BufferAttribute(positions, 3));
    face.geometry.setAttribute("color", new BufferAttribute(colors, 3));
  };

  /** 輪郭の線分を奥へ伸ばした面。上を向いた所を草の色にする。 */
  const drawWalls = (field: Field, lines: readonly Line[]) => {
    const positions = new Float32Array(lines.length * 18);
    const normals = new Float32Array(lines.length * 18);
    const colors = new Float32Array(lines.length * 18);
    let at = 0;
    const write = ({ x, y }: Vector2, z: number) => {
      outward(field, x, y, normal).normalize();
      positions.set([x, y, z], at);
      normals.set([normal.x, normal.y, 0], at);
      color
        .lerpColors(SOIL, GRASS, smoothstep(0.35, 0.7, normal.y))
        .toArray(colors, at);
      at += 3;
    };
    for (const { a, b } of lines) {
      write(a, 0);
      write(b, 0);
      write(a, -DEPTH);
      write(b, 0);
      write(b, -DEPTH);
      write(a, -DEPTH);
    }
    walls.geometry.dispose();
    walls.geometry = new BufferGeometry();
    for (const [name, data] of [
      ["position", positions],
      ["normal", normals],
      ["color", colors],
    ] as const) {
      walls.geometry.setAttribute(name, new BufferAttribute(data, 3));
    }
  };
  return { face, walls, drawFace, drawWalls };
}

type Ball = {
  position: Vector2;
  velocity: Vector2;
  /** 転がった角度。 */
  angle: number;
  /** ほとんど動かずにいた時間。 */
  idle: number;
};

const push = new Vector2();
const nearest = new Vector2();

/** ボールの中心から、線分のいちばん近い点。 */
function closestOn({ a, b }: Line, point: Vector2, out: Vector2) {
  out.subVectors(b, a);
  const length = out.lengthSq() || 1;
  const t = clamp(((point.x - a.x) * out.x + (point.y - a.y) * out.y) / length);
  return out.multiplyScalar(t).add(a);
}

/** めり込んだ分だけ押し戻し、ぶつかる向きの速さを減らす。 */
function bounce(ball: Ball, normal: Vector2, depth: number) {
  ball.position.addScaledVector(normal, depth);
  const into = ball.velocity.dot(normal);
  if (into < 0) {
    ball.velocity.addScaledVector(normal, into < -1 ? -into * 1.25 : -into);
  }
  // 面に沿って進んだ分だけ転がす
  const along = ball.velocity.x * normal.y - ball.velocity.y * normal.x;
  ball.angle -= (along / RADIUS) * STEP;
  ball.velocity.multiplyScalar(0.997);
}

/** 輪郭の線分と当てる。土の中に埋まったときは、値が減る向きへ押し出す。 */
function hitGround(ball: Ball, field: Field, lines: readonly Line[]) {
  const { position } = ball;
  const value = sampleField(field, position.x, position.y);
  if (value > 0) {
    outward(field, position.x, position.y, push);
    const slope = Math.max(push.length(), 0.2);
    bounce(ball, push.divideScalar(slope), value / slope + RADIUS * 0.5);
    return;
  }
  for (const line of lines) {
    // 遠い線分は調べない
    if (
      Math.abs(line.a.x - position.x) > 2.4 ||
      Math.abs(line.a.y - position.y) > 2.4
    ) {
      continue;
    }
    push.subVectors(position, closestOn(line, position, nearest));
    const gap = push.length();
    if (gap < RADIUS && gap > 1e-5) {
      bounce(ball, push.divideScalar(gap), RADIUS - gap);
    }
  }
}

/** ボールどうしを引き離す。 */
function separate(balls: readonly Ball[]) {
  for (const [index, ball] of balls.entries()) {
    for (const other of balls.slice(index + 1)) {
      push.subVectors(ball.position, other.position);
      const gap = push.length();
      if (gap >= RADIUS * 2 || gap < 1e-5) {
        continue;
      }
      push.divideScalar(gap);
      const share = (RADIUS * 2 - gap) / 2;
      ball.position.addScaledVector(push, share);
      other.position.addScaledVector(push, -share);
      const closing = ball.velocity.dot(push) - other.velocity.dot(push);
      if (closing < 0) {
        ball.velocity.addScaledVector(push, -closing * 0.55);
        other.velocity.addScaledVector(push, closing * 0.55);
      }
    }
  }
}

/** 図の面より少し手前の点。 */
const flatPoint = (x: number, y: number) => new Vector3(x, y, 0.02);

/**
 * あいまいなケースで、4 本の辺の中点を、実線とは違う組み合わせで結ぶ線分。
 * ほかのケースなら空。
 */
function otherPairing(
  index: number,
  [x, y]: readonly [number, number],
  tile: number
) {
  if ((SQUARE_SEGMENTS[index]?.length ?? 0) < 2) {
    return [];
  }
  const middles = [
    flatPoint(x + tile / 2, y),
    flatPoint(x + tile, y + tile / 2),
    flatPoint(x + tile / 2, y + tile),
    flatPoint(x, y + tile / 2),
  ];
  const order = index === 5 ? [3, 0, 1, 2] : [0, 1, 2, 3];
  return order.flatMap((slot) => middles[slot] ?? []);
}

/** 16 通りのケースの一覧。 */
function caseTable(addLabel: (text: string, x: number, y: number) => void) {
  const group = new Group();
  const tile = 1.5;
  const gapX = 0.72;
  const gapY = 1.5;
  const lines: Vector3[] = [];
  const others: Vector3[] = [];
  const frame: Vector3[] = [];
  const fill: number[] = [];
  const dots = pointCloud(16 * 4, { size: 30 });
  const inside = new Color(palette.amber);
  const outside = new Color("#6a655e");
  for (let index = 0; index < 16; index++) {
    const x0 = ((index % 8) - 3.5) * (tile + gapX) - tile / 2;
    const y0 = (0.5 - Math.floor(index / 8)) * (tile + gapY) - tile / 2 + 0.2;
    const cell = new Float32Array(4);
    for (const [corner, [dx, dy]] of SQUARE_CORNERS.entries()) {
      const isInside = (index & (1 << corner)) !== 0;
      cell[dx + 2 * dy] = isInside ? 1 : -1;
      const slot = index * 4 + corner;
      flatPoint(x0 + dx * tile, y0 + dy * tile).toArray(
        dots.positions,
        slot * 3
      );
      (isInside ? inside : outside).toArray(dots.colors, slot * 3);
      const [nx, ny] = SQUARE_CORNERS[(corner + 1) % 4] ?? [0, 0];
      frame.push(
        flatPoint(x0 + dx * tile, y0 + dy * tile),
        flatPoint(x0 + nx * tile, y0 + ny * tile)
      );
    }
    const contour = marchSquares(cell, 2, 2, [x0, y0], tile, 0, true);
    fill.push(...contour.fill);
    for (const { a, b } of toLines(contour.lines)) {
      lines.push(flatPoint(a.x, a.y), flatPoint(b.x, b.y));
    }
    const other = otherPairing(index, [x0, y0], tile);
    others.push(...other);
    addLabel(
      other.length > 0 ? `${index}（あいまい）` : String(index),
      x0 + tile / 2,
      y0 - 0.42
    );
  }
  dots.commit();
  const positions = new Float32Array((fill.length / 2) * 3);
  for (let index = 0; index < fill.length / 2; index++) {
    positions.set([fill[index * 2] ?? 0, fill[index * 2 + 1] ?? 0], index * 3);
  }
  const geometry = new BufferGeometry();
  geometry.setAttribute("position", new BufferAttribute(positions, 3));
  group.add(
    new Mesh(geometry, new MeshBasicMaterial({ color: "#7a5a40" })),
    segments(frame, palette.muted, { width: 1.5, opacity: 0.6 }),
    segments(others, palette.ink, {
      width: 2,
      dashed: true,
      dashSize: 0.1,
      gapSize: 0.08,
    }),
    segments(lines, palette.lime, { width: 3.5 }),
    dots
  );
  return group;
}

/** marchSquares の線分（x0, y0, x1, y1 の並び）を、端点の組にする。 */
function toLines(list: readonly number[]) {
  const lines: Line[] = [];
  for (let at = 0; at < list.length; at += 4) {
    lines.push({
      a: new Vector2(list[at], list[at + 1]),
      b: new Vector2(list[at + 2], list[at + 3]),
    });
  }
  return lines;
}

export const demo: DemoModule = {
  alt: "格子の各点に数値を持たせ、数値がしきい値をまたぐ所を線でつないで輪郭を取り出すマーチングスクエアのデモ。土の断面をドラッグすると掘れて、緑の輪郭がすぐに引き直される。ボールは輪郭の線分と当たり、掘った穴へ転がり込む。指しているマスの 4 つの角が内側か外側かで決まるケース番号と、線の引き方を図で示す。16 通りのケースの一覧も見られる。",
  camera: {
    position: [0, VIEW_HEIGHT, 15.4],
    target: [0, 0.05, 0],
    orbit: false,
    fov: 40,
  },
  studio: { floor: false, fog: false, shadows: true },
  controls: [
    {
      type: "select",
      key: "mode",
      label: "表示",
      value: "terrain",
      options: [
        { value: "terrain", label: "壊せる地形" },
        { value: "cases", label: "16 通りのケース" },
      ],
    },
    {
      type: "select",
      key: "brush",
      label: "ドラッグしたとき",
      value: "dig",
      options: [
        { value: "dig", label: "掘る" },
        { value: "add", label: "盛る" },
      ],
      when: { key: "mode", is: ["terrain"] },
    },
    {
      type: "range",
      key: "radius",
      label: "掘る円の半径",
      min: 0.3,
      max: 2,
      step: 0.05,
      value: 0.8,
      when: { key: "mode", is: ["terrain"] },
    },
    {
      type: "range",
      key: "cells",
      label: "格子の細かさ（横のマスの数）",
      min: 8,
      max: MAX_CELLS,
      step: 1,
      value: 40,
      when: { key: "mode", is: ["terrain"] },
    },
    {
      type: "toggle",
      key: "interpolate",
      label: "辺の上の位置を補間する",
      value: true,
      when: { key: "mode", is: ["terrain"] },
    },
    {
      type: "toggle",
      key: "grid",
      label: "格子点を表示",
      value: true,
      when: { key: "mode", is: ["terrain"] },
    },
    {
      type: "button",
      key: "drop",
      label: "ボールを落とす",
      when: { key: "mode", is: ["terrain"] },
    },
    {
      type: "button",
      key: "restore",
      label: "地形を元に戻す",
      when: { key: "mode", is: ["terrain"] },
    },
  ],
  legend: [
    {
      color: palette.amber,
      label: "しきい値より大きい格子点（内側）",
      when: [
        { key: "grid", is: [true] },
        { key: "mode", is: ["cases"] },
      ],
    },
    { color: palette.lime, label: "取り出した輪郭" },
  ],
  hint: "「壊せる地形」では、土をドラッグして掘ったり盛ったりできます。",
  setup(context) {
    const { scene, params, pointer } = context;
    const ground = new Group();
    scene.add(ground);
    const block = soilBlock();
    const contour = segments([], palette.lime, { width: 3 });
    const gridLines = segments([], palette.ink, { width: 1, opacity: 0.13 });
    const samples = pointCloud(MAX_POINTS, { size: 20 });
    const cursor = new Mesh(
      new RingGeometry(0.96, 1, 56),
      new MeshBasicMaterial({ color: palette.ink, transparent: true })
    );
    const cellFrame = segments([], palette.ink, { width: 2.5 });
    const rocks = new InstancedMesh(
      new IcosahedronGeometry(RADIUS, 1),
      standard(palette.sky, { roughness: 0.6 }),
      BALLS
    );
    rocks.material.flatShading = true;
    rocks.castShadow = true;
    rocks.frustumCulled = false;
    for (const [layer, object] of [
      contour,
      gridLines,
      samples,
      cursor,
      cellFrame,
    ].entries()) {
      object.position.z = 0.02 * (layer + 1);
    }
    ground.add(
      block.face,
      block.walls,
      contour,
      gridLines,
      samples,
      cursor,
      cellFrame,
      rocks
    );
    const tableLabels: Object3D[] = [];
    const table = caseTable((text, x, y) => {
      const label = context.label(text, {
        size: "sm",
        short: text.replace("（あいまい）", ""),
      });
      label.position.set(x, y, 0);
      tableLabels.push(label);
    });
    table.add(...tableLabels);
    scene.add(table);
    const plan = hudCanvas(context, { title: "指しているマス", height: 210 });

    /** 掘った結果を覚えておく細かい場と、輪郭を取り出すための格子。 */
    const fine = makeField(FINE);
    let field = makeField(Number(params["cells"]));
    let lines: Line[] = [];
    let cases: Uint8Array = new Uint8Array(0);
    let drawn = "";
    let edits = 0;
    /** 指した場所。最初は、輪郭の上のマスを選んでおく。 */
    let pointed = new Vector2(-1.5, 1);

    const restore = () => {
      fillField(fine, terrain);
      for (const [x, y, radius] of CRATERS) {
        brush(fine, x, y, radius, -1);
      }
      edits++;
    };
    restore();

    /** 格子点と格子線。点が細かすぎる所では小さくする。 */
    const drawGrid = () => {
      const { nx, ny, spacing, values } = field;
      const inside = new Color(palette.amber);
      const outside = new Color("#6a655e");
      const grid: Vector3[] = [];
      const right = LEFT + (nx - 1) * spacing;
      const top = BOTTOM + (ny - 1) * spacing;
      for (let i = 0; i < nx; i++) {
        const x = LEFT + i * spacing;
        grid.push(new Vector3(x, BOTTOM, 0), new Vector3(x, top, 0));
      }
      for (let j = 0; j < ny; j++) {
        const y = BOTTOM + j * spacing;
        grid.push(new Vector3(LEFT, y, 0), new Vector3(right, y, 0));
      }
      gridLines.setPoints(grid);
      const count = Math.min(MAX_POINTS, nx * ny);
      const size = Math.min(1, 11 / nx + 0.24);
      for (let index = 0; index < count; index++) {
        samples.positions.set(
          [
            LEFT + (index % nx) * spacing,
            BOTTOM + Math.floor(index / nx) * spacing,
            0,
          ],
          index * 3
        );
        const color = (values[index] ?? 0) > 0 ? inside : outside;
        color.toArray(samples.colors, index * 3);
        samples.sizes[index] = size;
      }
      samples.geometry.setDrawRange(0, count);
      samples.commit();
    };

    /** 細かい場から格子の値を取り直し、輪郭と塗りを作る。 */
    const rebuild = () => {
      const key = [params["cells"], params["interpolate"], edits].join("|");
      if (key === drawn) {
        return;
      }
      drawn = key;
      field = makeField(Number(params["cells"]));
      fillField(field, (x, y) => sampleField(fine, x, y));
      const result = marchSquares(
        field.values,
        field.nx,
        field.ny,
        [LEFT, BOTTOM],
        field.spacing,
        0,
        params["interpolate"] === true
      );
      lines = toLines(result.lines);
      ({ cases } = result);
      block.drawFace(field, result.fill);
      block.drawWalls(field, lines);
      contour.setPoints(
        lines.flatMap(({ a, b }) => [
          new Vector3(a.x, a.y, 0),
          new Vector3(b.x, b.y, 0),
        ])
      );
      drawGrid();
      context.readout("格子点", `${field.nx} × ${field.ny}`);
      context.readout("輪郭の線分", `${lines.length} 本`);
    };

    /** 指しているマスの角の値と、線の引き方を図にする。 */
    const drawCell = () => {
      const { nx, ny, spacing, values } = field;
      const i = clamp(Math.floor((pointed.x - LEFT) / spacing), 0, nx - 2);
      const j = clamp(Math.floor((pointed.y - BOTTOM) / spacing), 0, ny - 2);
      const x0 = LEFT + i * spacing;
      const y0 = BOTTOM + j * spacing;
      const corners = SQUARE_CORNERS.map(
        ([dx, dy]) => new Vector3(x0 + dx * spacing, y0 + dy * spacing, 0)
      );
      cellFrame.setPoints(
        corners.flatMap((corner, n) => [corner, corners[(n + 1) % 4] ?? corner])
      );
      const { paint, canvas } = plan;
      if (!paint) {
        return;
      }
      const side = 120;
      const place = (dx: number, dy: number): [number, number] => [
        84 + dx * side,
        168 - dy * side,
      ];
      const index = cases[i + (nx - 1) * j] ?? 0;
      const corner = SQUARE_CORNERS.map(
        ([dx, dy]) => values[i + dx + nx * (j + dy)] ?? 0
      );
      paint.clearRect(0, 0, canvas.width, canvas.height);
      paint.strokeStyle = "#6a655e";
      paint.lineWidth = 2;
      paint.strokeRect(...place(0, 1), side, side);
      paint.strokeStyle = palette.lime;
      paint.lineWidth = 6;
      for (const pair of SQUARE_SEGMENTS[index] ?? []) {
        paint.beginPath();
        for (const edge of pair) {
          const [ax, ay] = SQUARE_CORNERS[edge] ?? [0, 0];
          const [bx, by] = SQUARE_CORNERS[(edge + 1) % 4] ?? [0, 0];
          const va = corner[edge] ?? 0;
          const vb = corner[(edge + 1) % 4] ?? 0;
          const t = params["interpolate"] === true ? va / (va - vb) : 0.5;
          paint.lineTo(...place(ax + (bx - ax) * t, ay + (by - ay) * t));
        }
        paint.stroke();
      }
      paint.font = `20px ${HUD_CODE_FONT}`;
      for (const [n, [dx, dy]] of SQUARE_CORNERS.entries()) {
        const value = corner[n] ?? 0;
        const [x, y] = place(dx, dy);
        paint.fillStyle = value > 0 ? palette.amber : "#8b857c";
        paint.beginPath();
        paint.arc(x, y, 9, 0, Math.PI * 2);
        paint.fill();
        paint.textAlign = dx === 0 ? "right" : "left";
        paint.fillText(value.toFixed(2), x + (dx === 0 ? -14 : 14), y + 7);
      }
      paint.textAlign = "left";
      paint.fillStyle = palette.ink;
      paint.font = `24px ${HUD_FONT}`;
      paint.fillText(`ケース ${index}`, 296, 86);
      paint.fillStyle = palette.muted;
      paint.font = `20px ${HUD_CODE_FONT}`;
      paint.fillText(`2 進 ${index.toString(2).padStart(4, "0")}`, 296, 122);
    };

    const balls: Ball[] = Array.from({ length: BALLS }, () => ({
      position: new Vector2(),
      velocity: new Vector2(),
      angle: 0,
      idle: 0,
    }));
    let dropped = 0;
    const drop = (ball: Ball, height: number) => {
      dropped++;
      ball.position.set(
        LEFT + 1 + ((dropped * 0.618) % 1) * (WIDTH - 2),
        BOTTOM + HEIGHT + height
      );
      ball.velocity.set(0, 0);
      ball.idle = 0;
    };
    const dropAll = () => {
      for (const [index, ball] of balls.entries()) {
        drop(ball, (index % 7) * 0.9);
      }
    };

    const advance = () => {
      for (const ball of balls) {
        ball.velocity.y -= GRAVITY * STEP;
        ball.position.addScaledVector(ball.velocity, STEP);
        hitGround(ball, field, lines);
        // 左右の端では跳ね返す
        const side = WIDTH / 2 - RADIUS;
        if (Math.abs(ball.position.x) > side) {
          ball.position.x = clamp(ball.position.x, -side, side);
          ball.velocity.x *= -0.4;
        }
        ball.idle = ball.velocity.lengthSq() < 0.12 ? ball.idle + STEP : 0;
        if (ball.idle > IDLE) {
          drop(ball, 0.5);
        }
      }
      separate(balls);
    };

    const matrix = new Matrix4();
    const turn = new Quaternion();
    const axis = new Vector3(0, 0, 1);
    const place = new Vector3();
    const one = new Vector3(1, 1, 1);
    const drawBalls = () => {
      for (const [index, ball] of balls.entries()) {
        place.set(ball.position.x, ball.position.y, BALL_DEPTH);
        turn.setFromAxisAngle(axis, ball.angle);
        rocks.setMatrixAt(index, matrix.compose(place, turn, one));
      }
      rocks.instanceMatrix.needsUpdate = true;
    };

    const hit = new Vector3();
    /** 指した場所を覚え、押している間はそこを掘る（または盛る）。 */
    const applyBrush = () => {
      const radius = Number(params["radius"]);
      const point = context.pointerOnPlane({ normal: [0, 0, 1] }, hit);
      cursor.visible = point !== null;
      if (!point) {
        return;
      }
      cursor.position.set(point.x, point.y, cursor.position.z);
      cursor.scale.setScalar(radius);
      pointed = new Vector2(point.x, point.y);
      if (pointer.down) {
        brush(
          fine,
          point.x,
          point.y,
          radius,
          params["brush"] === "dig" ? -1 : 1
        );
        edits++;
      }
    };

    const step = fixedStep(STEP, 8);
    rebuild();
    const [closest] = lines
      .map(({ a, b }) => a.clone().add(b).multiplyScalar(0.5))
      .toSorted((a, b) => a.distanceTo(pointed) - b.distanceTo(pointed));
    pointed = closest ?? pointed;
    dropAll();
    // 開いた直後に、ボールが転がっているところから始める
    for (let count = 0; count < 1.1 / STEP; count++) {
      advance();
    }

    const describe = () => {
      if (params["interpolate"] !== true) {
        return "辺の真ん中に点を置くと、輪郭は縦・横・45° の線だけでできた、角ばった形になる。";
      }
      if (Number(params["cells"]) < 20) {
        return "格子が粗いと、マスより細い洞窟や出っ張りは、角の値に表れず、輪郭から消える。";
      }
      return "4 つの角がしきい値より大きいかでケース番号を決め、表のとおりに辺と辺を結ぶと、緑の輪郭になる。";
    };

    let shownMode = "terrain";
    /** 地形は少し上から、ケースの一覧は正面から見る。 */
    const matchView = () => {
      const mode = String(params["mode"]);
      if (mode === shownMode) {
        return;
      }
      shownMode = mode;
      const height = mode === "terrain" ? VIEW_HEIGHT : 0;
      context.setView(
        [0, height, mode === "terrain" ? 15.4 : 14],
        [0, 0.05, 0]
      );
    };

    const showCases = () => {
      for (const name of ["格子点", "輪郭の線分"]) {
        context.readout(name, "");
      }
      drawn = "";
      context.caption(
        "4 つの角が内側（黄）か外側（灰）かで 16 通りに分かれる。5 と 10 は、白い点線のようにも結べる。"
      );
    };

    return {
      action(key) {
        if (key === "restore") {
          restore();
        }
        dropAll();
      },
      update({ dt }) {
        matchView();
        const showsTerrain = params["mode"] === "terrain";
        ground.visible = showsTerrain;
        table.visible = !showsTerrain;
        plan.setVisible(showsTerrain);
        if (!showsTerrain) {
          showCases();
          return;
        }
        applyBrush();
        rebuild();
        gridLines.visible = params["grid"] === true;
        samples.visible = params["grid"] === true;
        drawCell();
        step(dt, advance);
        drawBalls();
        context.caption(describe());
      },
    };
  },
};
