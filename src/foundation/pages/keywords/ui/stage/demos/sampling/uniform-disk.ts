import {
  BufferAttribute,
  BufferGeometry,
  CanvasTexture,
  Color,
  Mesh,
  MeshBasicMaterial,
  SRGBColorSpace,
  Vector3,
} from "three";
import { barChart } from "../../charts";
import {
  TAU,
  clamp,
  mix,
  palette,
  pointCloud,
  rng,
  segments,
  smoothstep,
} from "../../kit";
import type { DemoModule } from "../../types";
import { reserveRight } from "../../widgets";

const RADIUS = 2.25;
/** 左右の図の中心の、中央からの距離。 */
const SIDE = 2.75;
const CELLS = 8;
const MESH = 64;
const RINGS = 8;
const MAX = 32 * 32;
const MORPH_SECONDS = 1.6;

type Method = "naive" | "sqrt" | "concentric" | "rejection";
const isMethod = (value: unknown): value is Method =>
  value === "naive" ||
  value === "sqrt" ||
  value === "concentric" ||
  value === "rejection";

type Pair = readonly [number, number];

const polar = (radius: number, turn: number): Pair => [
  radius * Math.cos(TAU * turn),
  radius * Math.sin(TAU * turn),
];

/** 正方形の同心の枠を、円盤の同心の輪へ写す（シャーリーとチウの同心写像）。 */
function concentric(u: number, v: number): Pair {
  const a = 2 * u - 1;
  const b = 2 * v - 1;
  if (a === 0 && b === 0) {
    return [0, 0];
  }
  const [r, phi] =
    Math.abs(a) > Math.abs(b)
      ? [a, (Math.PI / 4) * (b / a)]
      : [b, Math.PI / 2 - (Math.PI / 4) * (a / b)];
  return [r * Math.cos(phi), r * Math.sin(phi)];
}

/** 正方形 [0, 1]² の点 (u, v) を、半径 1 の円盤へ写す。棄却法は動かさない。 */
const TO_DISK: Record<Method, (u: number, v: number) => Pair> = {
  naive: (u, v) => polar(u, v),
  sqrt: (u, v) => polar(Math.sqrt(u), v),
  concentric,
  rejection: (u, v) => [2 * u - 1, 2 * v - 1],
};

/** 区画がどこへ写ったかをたどれるように、左から右へ色を変えた市松模様。 */
function checkerTexture() {
  const size = CELLS * 32;
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const paint = canvas.getContext("2d");
  const from = new Color("#2c6187");
  const to = new Color("#8a4a3c");
  const color = new Color();
  if (paint) {
    for (let j = 0; j < CELLS; j++) {
      for (let i = 0; i < CELLS; i++) {
        color.lerpColors(from, to, i / (CELLS - 1));
        color.multiplyScalar((i + j) % 2 === 0 ? 1 : 0.55);
        paint.fillStyle = `#${color.getHexString()}`;
        paint.fillRect(i * 32, j * 32, 32, 32);
      }
    }
  }
  const texture = new CanvasTexture(canvas);
  texture.colorSpace = SRGBColorSpace;
  texture.anisotropy = 4;
  return texture;
}

/** 模様を貼る格子。頂点の位置は写像で書き換える。 */
function gridGeometry() {
  const row = MESH + 1;
  const geometry = new BufferGeometry();
  const uvs = new Float32Array(row * row * 2);
  const indices: number[] = [];
  for (let j = 0; j <= MESH; j++) {
    for (let i = 0; i <= MESH; i++) {
      const a = j * row + i;
      uvs.set([i / MESH, j / MESH], a * 2);
      if (i < MESH && j < MESH) {
        indices.push(a, a + 1, a + row + 1, a, a + row + 1, a + row);
      }
    }
  }
  geometry.setAttribute(
    "position",
    new BufferAttribute(new Float32Array(row * row * 3), 3)
  );
  geometry.setAttribute("uv", new BufferAttribute(uvs, 2));
  geometry.setIndex(indices);
  return geometry;
}

/** 中心 x、半径 radius の輪を、segments に渡す線分にする。 */
const circle = (x: number, radius: number) =>
  Array.from({ length: 96 }, (_, index) => [index, index + 1])
    .flat()
    .map((step) => {
      const angle = (step / 96) * TAU;
      return new Vector3(
        x + Math.cos(angle) * radius,
        Math.sin(angle) * radius,
        0.02
      );
    });

const CAPTIONS: Record<Method, string> = {
  naive:
    "半径を一様に選ぶと、面積が 4 分の 1 しかない内側の円に、点の半分が入る。中心の区画が小さくつぶれる。",
  sqrt: "半径を乱数の平方根にすると、どの輪にも同じ数の点が入る。ただし、中心の区画は細い扇形になる。",
  concentric:
    "正方形の同心の枠を、円盤の同心の輪へ写す。面積の割合を保ったまま、区画の形の崩れも小さい。",
  rejection:
    "正方形に点を打ち、円の外に出た点（赤）を捨てる。残った点は一様だが、平均で約 21.5% が無駄になる。",
};

export const demo: DemoModule = {
  alt: "正方形の上に均等に置いた点を、円盤の中へ写す方法を比べるデモ。左が正方形、右が写した先の円盤で、市松模様の区画も一緒に写す。半径を一様に選ぶと、中心の区画が小さくつぶれて点が集まる。半径を平方根にすると、面積に対して一様になるが、中心の区画は細い扇形になる。同心写像では、区画の形があまり崩れない。棄却法は、円の外に出た点を捨てる。図は、面積の等しい 8 本の輪ごとの点の数。",
  camera: {
    position: [0, -0.4, 11.2],
    target: [0, -0.4, 0],
    orbit: false,
    fov: 30,
  },
  studio: { floor: false, fog: false, shadows: false },
  controls: [
    {
      type: "select",
      key: "method",
      label: "円盤への写し方",
      value: "naive",
      options: [
        { value: "naive", label: "半径を一様に（偏る）" },
        { value: "sqrt", label: "半径を平方根に" },
        { value: "concentric", label: "同心写像" },
        { value: "rejection", label: "棄却法" },
      ],
    },
    {
      type: "range",
      key: "side",
      label: "正方形の区画の数",
      min: 4,
      max: 32,
      step: 4,
      value: 16,
      format: (value) => `${value} × ${value}`,
    },
    { type: "toggle", key: "cells", label: "区画の模様", value: true },
    {
      type: "button",
      key: "morph",
      label: "正方形から変形し直す",
      when: { key: "method", is: ["naive", "sqrt", "concentric"] },
    },
  ],
  legend: [
    { color: palette.ink, label: "区画ごとに 1 つずつ置いた点" },
    {
      color: palette.coral,
      label: "棄却法で捨てた点",
      when: [{ key: "method", is: ["rejection"] }],
    },
    { color: palette.amber, label: "面積が 4 分の 1 の円" },
  ],
  setup(context) {
    const { scene, params } = context;
    reserveRight(context, 30, 262);
    const texture = context.track(checkerTexture());
    const [square, disk] = [-SIDE, SIDE].map((x) => {
      const mesh = new Mesh(
        gridGeometry(),
        new MeshBasicMaterial({ map: texture, toneMapped: false })
      );
      const dots = pointCloud(MAX, { size: 8 });
      mesh.position.x = x;
      dots.position.set(x, 0, 0.04);
      scene.add(mesh, dots);
      return { mesh, dots };
    });
    if (!(square && disk)) {
      throw new Error("図の片方を作れません");
    }
    const corner = (sx: number, sy: number) =>
      new Vector3(-SIDE + sx * RADIUS, sy * RADIUS, 0.02);
    const frame = [
      [-1, -1],
      [1, -1],
      [1, 1],
      [-1, 1],
    ].flatMap(([sx = 0, sy = 0]) => [corner(sx, sy), corner(-sy, sx)]);
    const rings = Array.from({ length: RINGS - 1 }, (_, index) =>
      circle(SIDE, RADIUS * Math.sqrt((index + 1) / RINGS))
    ).flat();
    const inner = segments(circle(SIDE, RADIUS / 2), palette.amber, {
      width: 2.4,
    });
    const cut = segments(circle(-SIDE, RADIUS), palette.coral, { width: 2 });
    scene.add(
      segments([...frame, ...circle(SIDE, RADIUS)], palette.ink, {
        width: 1.6,
        opacity: 0.75,
      }),
      segments(rings, palette.ink, { width: 1, opacity: 0.3 }),
      inner,
      cut
    );
    for (const [text, x] of [
      ["正方形（区画ごとに 1 点）", -SIDE],
      ["円盤へ写した点", SIDE],
    ] as const) {
      const label = context.label(text, { tone: "strong" });
      label.position.set(x, -RADIUS - 0.4, 0);
      scene.add(label);
    }
    const chart = barChart(context, {
      title: "面積の等しい輪ごとの点の数",
      max: 3,
      reference: { value: 1, text: "均等" },
      ends: ["中心", "外周"],
    });

    const ink = new Color(palette.ink);
    const coral = new Color(palette.coral);
    let samples: Pair[] = [];
    let settings = "";
    let morph = 0;
    let drawn = -1;

    /** 写した先の点。morph が 0 なら正方形のまま、1 なら円盤の上。 */
    const place = (method: Method, u: number, v: number): Pair => {
      const [x, y] = TO_DISK[method](u, v);
      const t = smoothstep(0, 1, morph);
      return [mix(2 * u - 1, x, t) * RADIUS, mix(2 * v - 1, y, t) * RADIUS];
    };
    const drawMesh = (
      { mesh }: typeof square,
      at: (u: number, v: number) => Pair
    ) => {
      const position = mesh.geometry.getAttribute("position");
      for (let index = 0; index < position.count; index++) {
        const [x, y] = at(
          (index % (MESH + 1)) / MESH,
          Math.floor(index / (MESH + 1)) / MESH
        );
        position.setXYZ(index, x, y, 0);
      }
      position.needsUpdate = true;
    };
    const onSquare = (u: number, v: number): Pair => [
      (2 * u - 1) * RADIUS,
      (2 * v - 1) * RADIUS,
    ];

    /** 点を置き直し、輪ごとの数を数える。 */
    const rebuild = (method: Method, side: number) => {
      const random = rng(5);
      samples = Array.from({ length: side * side }, (_, index) => [
        ((index % side) + random()) / side,
        (Math.floor(index / side) + random()) / side,
      ]);
      const counts = new Float32Array(RINGS);
      let kept = 0;
      let inside = 0;
      for (const [index, [u, v]] of samples.entries()) {
        const [x, y] = TO_DISK[method](u, v);
        const area = x * x + y * y;
        const isKept = area <= 1;
        const [sx, sy] = onSquare(u, v);
        square.dots.positions.set([sx, sy, 0], index * 3);
        (isKept ? ink : coral).toArray(square.dots.colors, index * 3);
        if (isKept) {
          kept++;
          inside += area < 0.25 ? 1 : 0;
          const ring = Math.min(RINGS - 1, Math.floor(area * RINGS));
          counts[ring] = (counts[ring] ?? 0) + 1;
        }
      }
      square.dots.geometry.setDrawRange(0, samples.length);
      square.dots.commit();
      chart.draw(
        [...counts].map((value, index) => ({
          value: (value / kept) * RINGS,
          color: index < RINGS / 4 ? palette.amber : palette.muted,
        }))
      );
      context.readout(
        "内側の円に入った点（面積は 25%）",
        `${((inside / kept) * 100).toFixed(0)}%`
      );
      const rejected = samples.length - kept;
      context.readout(
        "捨てた点",
        method === "rejection"
          ? `${rejected} / ${samples.length}（${((rejected / samples.length) * 100).toFixed(1)}%）`
          : ""
      );
    };
    const drawDisk = (method: Method) => {
      drawMesh(disk, (u, v) => place(method, u, v));
      let count = 0;
      for (const [u, v] of samples) {
        const [x, y] = TO_DISK[method](u, v);
        if (x * x + y * y <= 1) {
          const [px, py] = place(method, u, v);
          disk.dots.positions.set([px, py, 0], count * 3);
          count++;
        }
      }
      disk.dots.geometry.setDrawRange(0, count);
      disk.dots.commit();
    };

    drawMesh(square, onSquare);
    return {
      update({ dt }) {
        const { method } = params;
        if (!isMethod(method)) {
          return;
        }
        const now = `${method}|${String(params["side"])}`;
        if (now !== settings) {
          if (!settings.startsWith(`${method}|`)) {
            morph = 0;
          }
          settings = now;
          drawn = -1;
          rebuild(method, Number(params["side"]));
          context.caption(CAPTIONS[method]);
        }
        morph = method === "rejection" ? 1 : clamp(morph + dt / MORPH_SECONDS);
        if (morph !== drawn) {
          drawn = morph;
          drawDisk(method);
        }
        const hasCells = params["cells"] === true;
        square.mesh.visible = hasCells;
        disk.mesh.visible = hasCells && method !== "rejection";
        cut.visible = method === "rejection";
      },
      action(key) {
        if (key === "morph") {
          morph = 0;
        }
      },
    };
  },
};
