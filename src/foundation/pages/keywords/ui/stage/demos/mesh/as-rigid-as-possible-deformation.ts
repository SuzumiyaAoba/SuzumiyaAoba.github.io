import {
  BufferAttribute,
  BufferGeometry,
  CanvasTexture,
  Color,
  Group,
  LineBasicMaterial,
  LineSegments,
  Mesh,
  MeshBasicMaterial,
  SRGBColorSpace,
  Vector3,
} from "three";
import type { Texture } from "three";
import {
  createSheetSolver,
  createStrainGauge,
  restPose,
  traceOutline,
  triangulateShape,
} from "../../arap2d";
import type { Pose, Sheet } from "../../arap2d";
import { palette, polyline, rng, segments, smoothstep, TAU } from "../../kit";
import type { DemoContext, DemoModule } from "../../types";
import { handle } from "../../widgets";

/** 点の間隔（m）。 */
const SPACING = 0.24;
/** 頭のてっぺん。輪郭をたどり始める所。 */
const CROWN = { x: 0, y: 3.1 };
/** 絵を貼る範囲の一辺（m）と、その中心の高さ。 */
const SHEET_SIZE = 7;
const SHEET_MIDDLE = -0.23;
/** 絵の一辺の画素数。 */
const PICTURE = 1024;
/** 左右の人形を置く位置。数値の欄を避けて、少し右へ寄せる。 */
const PLACES = { naive: -2.65, rigid: 3.75 } as const;
/** 回転を表す線を描く間隔（m）。 */
const MARK_GAP = 0.42;
/** 足せるピンの数。 */
const SPARE_PINS = 8;

/** なめらかな和集合（形のつなぎ目を丸める）。 */
function smoothMin(a: number, b: number, k: number) {
  const h = Math.max(0, Math.min(1, 0.5 + (0.5 * (b - a)) / k));
  return b + (a - b) * h - k * h * (1 - h);
}

/** 両端が丸い棒の表面までの距離。 */
function capsule(
  point: readonly [number, number],
  from: readonly [number, number],
  to: readonly [number, number],
  radius: number
) {
  const dx = to[0] - from[0];
  const dy = to[1] - from[1];
  const px = point[0] - from[0];
  const py = point[1] - from[1];
  const t = Math.max(0, Math.min(1, (px * dx + py * dy) / (dx * dx + dy * dy)));
  return Math.hypot(px - dx * t, py - dy * t) - radius;
}

/** 人の形をしたクッキー（距離の関数。中が負）。 */
function cookie(x: number, y: number) {
  const side = Math.abs(x);
  const head = Math.hypot(x, y - 2.25) - 0.85;
  const body = capsule([x, y], [0, 1.1], [0, -0.9], 1);
  const arm = capsule([side, y], [0.8, 0.95], [2.6, 0.95], 0.4);
  const leg = capsule([side, y], [0.5, -1.2], [0.95, -3.1], 0.46);
  return smoothMin(smoothMin(smoothMin(head, body, 0.35), arm, 0.3), leg, 0.3);
}

const JOINTS = [
  { x: -2.6, y: 0.95 },
  { x: 2.6, y: 0.95 },
  { x: 0, y: 2.55 },
  { x: -0.95, y: -3.1 },
  { x: 0.95, y: -3.1 },
] as const;

/** 自動で動かすピン。軸のまわりに回すので、腕の長さは変わらない（角度はラジアン）。 */
const SWINGS = [
  {
    pin: 0,
    x: -0.8,
    y: 0.95,
    middle: -0.09,
    reach: 1.13,
    speed: 0.8,
    start: 4.5,
  },
  {
    pin: 1,
    x: 0.8,
    y: 0.95,
    middle: 0.09,
    reach: 1.13,
    speed: 0.8,
    start: 4.5,
  },
  { pin: 2, x: 0, y: 1.3, middle: 0, reach: 0.32, speed: 0.5, start: 0.6 },
] as const;

/** ピン。vertex は付いている頂点、dx・dy は元の位置からのずれ。 */
type Pin = { vertex: number; dx: number; dy: number };

/** クッキーの絵を描く。座標はメートルのまま使う。 */
function paintCookie(paint: CanvasRenderingContext2D) {
  const scale = PICTURE / SHEET_SIZE;
  const random = rng(5);
  const circle = (x: number, y: number, radius: number, color: string) => {
    paint.fillStyle = color;
    paint.beginPath();
    paint.arc(x, y, radius, 0, TAU);
    paint.fill();
  };
  const stroke = (
    points: readonly { x: number; y: number }[],
    width: number,
    color: string,
    closed = false
  ) => {
    paint.lineWidth = width;
    paint.strokeStyle = color;
    paint.beginPath();
    for (const { x, y } of points) {
      paint.lineTo(x, y);
    }
    if (closed) {
      paint.closePath();
    }
    paint.stroke();
  };
  paint.fillStyle = "#c08549";
  paint.fillRect(0, 0, PICTURE, PICTURE);
  paint.setTransform(
    scale,
    0,
    0,
    -scale,
    PICTURE / 2,
    PICTURE / 2 + SHEET_MIDDLE * scale
  );
  paint.lineJoin = "round";
  paint.lineCap = "round";
  for (let index = 0; index < 900; index++) {
    circle(
      (random() - 0.5) * SHEET_SIZE,
      (random() - 0.5) * SHEET_SIZE + SHEET_MIDDLE,
      0.01 + random() * 0.022,
      random() < 0.6 ? "rgb(96 52 22 / 0.35)" : "rgb(232 184 126 / 0.35)"
    );
  }
  // 焼けて色の濃い縁
  const rim = traceOutline(cookie, CROWN, 0.05);
  for (const width of [0.5, 0.36, 0.22, 0.1]) {
    stroke(rim, width, "rgb(94 48 18 / 0.24)", true);
  }
  // 砂糖の線
  const icing = "#fdf1df";
  stroke(
    traceOutline(cookie, { x: 0, y: 2.88 }, 0.05, -0.22),
    0.065,
    icing,
    true
  );
  const wave = (
    from: readonly [number, number],
    along: readonly [number, number]
  ) => {
    const length = Math.hypot(...along);
    const points = Array.from({ length: 25 }, (_, step) => {
      const t = step / 24;
      const swell = Math.sin(t * TAU * 2.5) * 0.07;
      return {
        x: from[0] + along[0] * t - (along[1] / length) * swell,
        y: from[1] + along[1] * t + (along[0] / length) * swell,
      };
    });
    stroke(points, 0.055, icing);
  };
  for (const side of [-1, 1]) {
    wave([side * 2.02, 0.72], [0, 0.46]);
    wave([side * 1.62, 0.72], [0, 0.46]);
    wave([side * 0.62, -2.5], [side * 0.42, 0.1]);
    wave([side * 0.52, -2.1], [side * 0.42, 0.1]);
    circle(side * 0.3, 2.42, 0.1, "#2b170c");
    circle(side * 0.3 + 0.03, 2.46, 0.032, "#fdf1df");
    circle(side * 0.5, 2.1, 0.12, "rgb(214 92 74 / 0.55)");
    // 蝶ネクタイ
    paint.fillStyle = "#b9382b";
    paint.beginPath();
    paint.moveTo(0, 1.32);
    paint.lineTo(side * 0.44, 1.52);
    paint.lineTo(side * 0.44, 1.1);
    paint.fill();
  }
  circle(0, 1.31, 0.11, "#8f2a20");
  const smile = Array.from({ length: 13 }, (_, step) => {
    const angle = Math.PI * (1.18 + (0.64 * step) / 12);
    return { x: Math.cos(angle) * 0.3, y: 2.26 + Math.sin(angle) * 0.3 };
  });
  stroke(smile, 0.06, "#2b170c");
  for (const [y, color] of [
    [0.55, "#c8402f"],
    [-0.02, "#5f8f4e"],
    [-0.59, "#c8402f"],
  ] as const) {
    circle(0, y, 0.16, "rgb(70 34 12 / 0.5)");
    circle(0, y + 0.02, 0.14, color);
    circle(-0.04, y + 0.07, 0.035, "rgb(255 255 255 / 0.6)");
  }
}

function cookiePicture(context: DemoContext): Texture | null {
  const canvas = document.createElement("canvas");
  canvas.width = PICTURE;
  canvas.height = PICTURE;
  const paint = canvas.getContext("2d");
  if (!paint) {
    return null;
  }
  paintCookie(paint);
  const texture = context.track(new CanvasTexture(canvas));
  texture.colorSpace = SRGBColorSpace;
  texture.anisotropy = 4;
  return texture;
}

/** 左右に並べる人形の片方。 */
function createFigure(sheet: Sheet, picture: Texture | null) {
  const { points, triangles, edges, rim } = sheet;
  const pose = restPose(sheet);
  const marked = markedVertices(sheet);
  const gauge = createStrainGauge(sheet);
  const place = new BufferAttribute(new Float32Array(points.length * 3), 3);
  const tint = new BufferAttribute(new Float32Array(points.length * 4), 4);
  const geometry = new BufferGeometry();
  geometry.setAttribute("position", place);
  geometry.setAttribute("color", tint);
  geometry.setAttribute(
    "uv",
    new BufferAttribute(
      Float32Array.from(
        points.flatMap(({ x, y }) => [
          x / SHEET_SIZE + 0.5,
          (y - SHEET_MIDDLE) / SHEET_SIZE + 0.5,
        ])
      ),
      2
    )
  );
  geometry.setIndex(triangles.flat());
  const group = new Group();
  const picturePart = new Mesh(
    geometry,
    new MeshBasicMaterial({ map: picture, toneMapped: false })
  );
  const strainPart = new Mesh(
    geometry,
    new MeshBasicMaterial({
      vertexColors: true,
      transparent: true,
      depthWrite: false,
      toneMapped: false,
    })
  );
  strainPart.position.z = 0.01;
  const wireGeometry = new BufferGeometry();
  wireGeometry.setAttribute("position", place);
  wireGeometry.setIndex(edges.flat());
  const wire = new LineSegments(
    wireGeometry,
    new LineBasicMaterial({
      color: "#2b170c",
      transparent: true,
      opacity: 0.6,
      toneMapped: false,
    })
  );
  wire.position.z = 0.02;
  const turns = segments([], palette.lime, { width: 2 });
  turns.position.z = 0.03;
  const outline = points
    .slice(0, rim)
    .map(({ x, y }) => new Vector3(x, y, -0.02));
  const ghost = polyline([...outline, ...outline.slice(0, 1)], palette.muted, {
    width: 1.4,
    opacity: 0.7,
    dashed: true,
    dashSize: 0.12,
    gapSize: 0.1,
  });
  for (const part of [picturePart, strainPart, wire]) {
    part.frustumCulled = false;
  }
  group.add(ghost, picturePart, strainPart, wire, turns);
  const stretched = new Color(palette.coral);
  const squashed = new Color(palette.sky);
  const mixed = new Color();
  return {
    group,
    pose,
    strainPart,
    wire,
    turns,
    /** 計算した位置を画面へ反映し、伸び縮みを測る。 */
    show() {
      // 回転の線を見せている間は、絵を暗くして線を見やすくする
      picturePart.material.color.setScalar(turns.visible ? 0.45 : 1);
      for (let index = 0; index < points.length; index++) {
        place.setXYZ(index, pose.x[index] ?? 0, pose.y[index] ?? 0, 0);
      }
      place.needsUpdate = true;
      const result = gauge.measure(pose);
      if (strainPart.visible) {
        for (let index = 0; index < points.length; index++) {
          const longer = gauge.stretch[index] ?? 0;
          const shorter = gauge.squash[index] ?? 0;
          // 大きい方の色にする。境目だけをなめらかにつなぐ
          mixed.lerpColors(
            squashed,
            stretched,
            smoothstep(0.4, 0.6, longer / Math.max(1e-6, longer + shorter))
          );
          tint.setXYZW(
            index,
            mixed.r,
            mixed.g,
            mixed.b,
            smoothstep(0.12, 0.6, Math.max(longer, shorter)) * 0.9
          );
        }
        tint.needsUpdate = true;
      }
      if (turns.visible) {
        turns.setPoints(turnMarks(marked, pose));
      }
      return result;
    },
  };
}

/** 回転を表す線を描く頂点。込み合わないように、間を空けて選ぶ。 */
function markedVertices({ points, rim }: Sheet) {
  const chosen: number[] = [];
  for (const [index, { x, y }] of points.entries()) {
    const isClear = chosen.every((other) => {
      const point = points[other];
      return !point || Math.hypot(point.x - x, point.y - y) >= MARK_GAP;
    });
    if (index >= rim && isClear) {
      chosen.push(index);
    }
  }
  return chosen;
}

/** 頂点ごとの回転を、元は真上を向く短い線で表す。 */
function turnMarks(vertices: readonly number[], { x, y, cos, sin }: Pose) {
  const half = 0.15;
  return vertices.flatMap((index) => {
    const dx = -(sin[index] ?? 0) * half;
    const dy = (cos[index] ?? 1) * half;
    const px = x[index] ?? 0;
    const py = y[index] ?? 0;
    return [new Vector3(px - dx, py - dy, 0), new Vector3(px + dx, py + dy, 0)];
  });
}

/** いちばん近い点の番号。 */
function nearest(
  count: number,
  distanceTo: (index: number) => number
): { index: number; distance: number } {
  let index = 0;
  let distance = Number.POSITIVE_INFINITY;
  for (let candidate = 0; candidate < count; candidate++) {
    const gap = distanceTo(candidate);
    if (gap < distance) {
      distance = gap;
      index = candidate;
    }
  }
  return { index, distance };
}

type State = {
  warm: boolean;
  rounds: number;
  turns: boolean;
  grip: number;
  added: number;
};

function describe({ warm, rounds, turns, grip, added }: State) {
  if (turns) {
    return "緑の線は、頂点ごとに決めた回転（元は真上を向く）。左はどこも回さず、右は肩から手へ少しずつ回っている。";
  }
  if (!warm) {
    return rounds < 5
      ? `毎フレーム、元の形から ${rounds} 回だけ解き直している。回数が足りず、右の腕も細いまま残っている。`
      : `毎フレーム、元の形から ${rounds} 回解き直している。くり返すほど、右の腕の太さが元へ近づく。`;
  }
  if (grip >= 0.35) {
    return "ピンのまわりの広い範囲を、同じだけずらしている。範囲の中は回らないので、右の人形も手首で折れ曲がる。";
  }
  if (added > 0) {
    return `ピンを ${added} 本足した。ピンの位置は守り、ピンの間を、なるべく形を崩さずに曲げている。`;
  }
  return "左は辺の向きを保とうとするので、腕を回すと薄くつぶれる。右は場所ごとに回転を決めるので、太さが残る。";
}

export const demo: DemoModule = {
  alt: "人の形をしたクッキーの絵を三角形に分け、手や頭に付けたピンで動かすデモ。左は元の辺の向きを保とうとする方法で、腕を回すと薄くつぶれる。右の ARAP は、場所ごとに回転を決めてから位置を決めるので、腕の太さと模様が保たれたまま曲がる。色は伸びた所と縮んだ所を表す。",
  camera: {
    position: [0, -0.26, 12.3],
    target: [0, -0.26, 0],
    orbit: false,
    fov: 40,
  },
  studio: { floor: false, fog: false, background: "#1f1d1b" },
  controls: [
    {
      type: "toggle",
      key: "auto",
      label: "手と頭を自動で動かす",
      value: true,
    },
    { type: "button", key: "unpin", label: "足したピンを外す" },
    {
      type: "range",
      key: "rounds",
      label: "くり返しの回数（1 フレームあたり）",
      min: 1,
      max: 20,
      step: 1,
      value: 6,
    },
    {
      type: "toggle",
      key: "warm",
      label: "前のフレームの結果から始める",
      value: true,
    },
    {
      type: "range",
      key: "grip",
      label: "ピンと一緒に動く範囲",
      min: 0,
      max: 0.6,
      step: 0.05,
      value: 0.15,
      format: (value) => `${value.toFixed(2)} m`,
    },
    {
      type: "toggle",
      key: "strain",
      label: "伸び縮みを色で表示",
      value: true,
    },
    { type: "toggle", key: "wire", label: "三角形の辺を表示", value: false },
    {
      type: "toggle",
      key: "turns",
      label: "頂点ごとの回転を表示",
      value: false,
    },
  ],
  legend: [
    { color: palette.amber, label: "ピン" },
    {
      color: palette.coral,
      label: "伸びた所",
      when: [{ key: "strain", is: [true] }],
    },
    {
      color: palette.sky,
      label: "縮んだ所",
      when: [{ key: "strain", is: [true] }],
    },
  ],
  hint: "ピンはドラッグで動きます。体をクリックすると、ピンを足せます。",
  setup(context) {
    const { scene, params } = context;
    const sheet = triangulateShape(cookie, CROWN, SPACING);
    const { points } = sheet;
    const solver = createSheetSolver(sheet);
    const picture = cookiePicture(context);
    const naive = createFigure(sheet, picture);
    const rigid = createFigure(sheet, picture);
    const figures = [naive, rigid];
    naive.group.position.x = PLACES.naive;
    rigid.group.position.x = PLACES.rigid;
    scene.add(naive.group, rigid.group);
    const titles = [
      context.label("回転を考えない", { tone: "strong" }),
      context.label("ARAP（場所ごとに回転を決める）", {
        tone: "strong",
        short: "ARAP",
      }),
    ];
    for (const [index, title] of titles.entries()) {
      title.position.set(index === 0 ? PLACES.naive : PLACES.rigid, 3.62, 0);
      scene.add(title);
    }

    const vertexNear = (x: number, y: number) =>
      nearest(points.length, (index) => {
        const point = points[index];
        return point ? Math.hypot(point.x - x, point.y - y) : 99;
      }).index;
    const pins: Pin[] = JOINTS.map(({ x, y }) => ({
      vertex: vertexNear(x, y),
      dx: 0,
      dy: 0,
    }));
    /** 頂点ごとの、一緒に動くピンの番号（どれとも動かなければ -1）。 */
    const owner = new Int32Array(points.length);
    /** ピンの組か範囲が変わったときだけ、行列を分解し直す。 */
    const attach = () => {
      const grip = Number(params["grip"]);
      for (const [vertex, point] of points.entries()) {
        const close = nearest(pins.length, (index) => {
          const base = points[pins[index]?.vertex ?? 0];
          return base ? Math.hypot(base.x - point.x, base.y - point.y) : 99;
        });
        owner[vertex] = close.distance <= grip ? close.index : -1;
      }
      solver.fix((vertex) => (owner[vertex] ?? -1) >= 0);
    };
    attach();

    const markers = figures.map(({ group }) =>
      Array.from({ length: JOINTS.length + SPARE_PINS }, (_, index) => {
        const ball = handle(palette.amber, 0.12);
        ball.position.z = 0.12;
        group.add(ball);
        context.draggable(ball, {
          normal: [0, 0, 1],
          clamp: (position) => {
            position.x = Math.max(-3.4, Math.min(3.4, position.x));
            position.y = Math.max(-3.7, Math.min(3.3, position.y));
            position.z = 0.12;
          },
          onDrag: (position) => {
            const pin = pins[index];
            const base = points[pin?.vertex ?? 0];
            if (!pin || !base) {
              return;
            }
            pin.dx = position.x - base.x;
            pin.dy = position.y - base.y;
            if (SWINGS.some((swing) => swing.pin === index)) {
              context.setParam("auto", false);
            }
          },
        });
        return ball;
      })
    );

    context.onPick(
      (point) => {
        const middle = (PLACES.naive + PLACES.rigid) / 2;
        const figure = point.x < middle ? naive : rigid;
        const x = point.x - figure.group.position.x;
        const { pose } = figure;
        const found = nearest(points.length, (index) =>
          Math.hypot((pose.x[index] ?? 0) - x, (pose.y[index] ?? 0) - point.y)
        );
        const base = points[found.index];
        const isTaken = pins.some((pin) => pin.vertex === found.index);
        const isFull = pins.length >= JOINTS.length + SPARE_PINS;
        if (!base || isTaken || isFull || found.distance > SPACING) {
          return;
        }
        pins.push({
          vertex: found.index,
          dx: (pose.x[found.index] ?? 0) - base.x,
          dy: (pose.y[found.index] ?? 0) - base.y,
        });
        attach();
      },
      { normal: [0, 0, 1], origin: [0, 0, 0] }
    );

    /** ピンのまわりの頂点を、ピンと同じだけ動かす。 */
    const pull = ({ x, y }: Pose) => {
      for (const [vertex, index] of owner.entries()) {
        const pin = pins[index];
        const point = points[vertex];
        if (pin && point) {
          x[vertex] = point.x + pin.dx;
          y[vertex] = point.y + pin.dy;
        }
      }
    };

    /** 自動の動き。ease が 1 なら、すぐにその位置へ移す。 */
    const swing = (clock: number, ease: number) => {
      for (const { pin: index, x, y, middle, reach, speed, start } of SWINGS) {
        const pin = pins[index];
        const base = points[pin?.vertex ?? 0];
        if (!pin || !base) {
          continue;
        }
        // 両端で少し止まるように、正弦波を平たくする
        const wave = Math.sin(start + clock * speed);
        const angle = middle + reach * wave * (1.5 - 0.5 * wave * wave);
        const px = base.x - x;
        const py = base.y - y;
        const toX = x + px * Math.cos(angle) - py * Math.sin(angle) - base.x;
        const toY = y + px * Math.sin(angle) + py * Math.cos(angle) - base.y;
        pin.dx += (toX - pin.dx) * ease;
        pin.dy += (toY - pin.dy) * ease;
      }
    };

    const solve = (rounds: number) => {
      pull(naive.pose);
      solver.place(naive.pose);
      if (params["warm"] !== true) {
        const { x, y } = rigid.pose;
        for (const [vertex, point] of points.entries()) {
          x[vertex] = point.x;
          y[vertex] = point.y;
        }
      }
      pull(rigid.pose);
      for (let round = 0; round < rounds; round++) {
        solver.rotate(rigid.pose);
        solver.place(rigid.pose);
      }
    };

    let clock = 0;
    if (params["auto"] === true) {
      swing(0, 1);
    }
    solve(60);
    return {
      action(key) {
        if (key === "unpin" && pins.length > JOINTS.length) {
          pins.length = JOINTS.length;
          attach();
        }
      },
      change(key) {
        if (key === "grip") {
          attach();
        }
      },
      update({ dt }) {
        if (params["auto"] === true) {
          clock += dt;
          swing(clock, 1 - Math.exp(-7 * dt));
        }
        const rounds = Number(params["rounds"]);
        solve(rounds);

        const added = pins.length - JOINTS.length;
        const results = figures.map((figure, side) => {
          figure.strainPart.visible = params["strain"] === true;
          figure.wire.visible = params["wire"] === true;
          figure.turns.visible = params["turns"] === true;
          for (const [index, ball] of (markers[side] ?? []).entries()) {
            const pin = pins[index];
            const base = points[pin?.vertex ?? 0];
            ball.visible = pin !== undefined;
            if (pin && base) {
              ball.position.set(base.x + pin.dx, base.y + pin.dy, 0.12);
            }
          }
          return figure.show();
        });
        const both = (
          read: (result: { strain: number; area: number }) => number
        ) =>
          `${results.map((result) => Math.round(read(result) * 100)).join(" / ")}%`;
        context.readout(
          "頂点 / 三角形",
          `${points.length} / ${sheet.triangles.length}`
        );
        context.readout(
          "伸び縮みの平均（左 / 右）",
          both((result) => result.strain)
        );
        context.readout(
          "元に対する面積（左 / 右）",
          both((result) => result.area)
        );
        context.caption(
          describe({
            warm: params["warm"] === true,
            rounds,
            turns: params["turns"] === true,
            grip: Number(params["grip"]),
            added,
          })
        );
      },
    };
  },
};
