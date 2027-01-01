import {
  BoxGeometry,
  BufferAttribute,
  BufferGeometry,
  CatmullRomCurve3,
  Color,
  InstancedMesh,
  Matrix4,
  Mesh,
  MeshBasicMaterial,
  MeshStandardMaterial,
  ShapeUtils,
  Vector2,
  Vector3,
} from "three";
import {
  clamp,
  palette,
  polyline,
  segments,
  smoothstep,
  standard,
  TAU,
} from "../../kit";
import type { DemoModule, Vec3 } from "../../types";
import { hudCanvas, HUD_FONT } from "../../widgets";

/** 断面の決まった場所に付ける帯の色。ねじれが見えるようにする。 */
const STRIPE = palette.sky;

type Point = readonly [number, number];
type Edge = {
  from: Point;
  to: Point;
  /** 両端での、外を向く向き。丸い断面では点ごとに変え、角ばった断面では辺ごとにそろえる。 */
  outward: readonly [Point, Point];
  color: string;
  /** 曲線に沿って点線にする（道路の中央線）。 */
  dashed?: boolean;
};
type Profile = readonly Edge[];

/** 断面の形。横が従法線、縦が法線の向き。点は反時計回りに並べる。 */
function profileOf(kind: string): Profile {
  const edges = (
    points: readonly Point[],
    colorAt: (index: number) => string,
    round = false
  ) =>
    points.map((from, index): Edge => {
      const to = points[(index + 1) % points.length] ?? from;
      const dx = to[0] - from[0];
      const dy = to[1] - from[1];
      const length = Math.hypot(dx, dy) || 1;
      const flat: Point = [dy / length, -dx / length];
      return {
        from,
        to,
        outward: round ? [from, to] : [flat, flat],
        color: colorAt(index),
      };
    });
  if (kind === "star") {
    return edges(
      Array.from({ length: 10 }, (_, index): Point => {
        const angle = (index / 10) * TAU + TAU / 4;
        const radius = index % 2 === 0 ? 1 : 0.45;
        return [Math.cos(angle) * radius, Math.sin(angle) * radius];
      }),
      (index) => (index === 0 || index === 9 ? STRIPE : "#c98a6b")
    );
  }
  if (kind === "square") {
    return edges(
      [
        [0.85, 0.5],
        [-0.85, 0.5],
        [-0.85, -0.5],
        [0.85, -0.5],
      ],
      (index) => (index === 0 ? STRIPE : "#c98a6b")
    );
  }
  if (kind === "road") {
    // 路面、両側の縁石、橋桁の側面と底
    const colors = [
      "#c9c5bd",
      "#8d8a85",
      "#4a4c50",
      "#f2ead8",
      "#4a4c50",
      "#8d8a85",
      "#c9c5bd",
      "#77746f",
      "#5f5c58",
      "#77746f",
    ];
    return edges(
      [
        [1.4, 0.15],
        [1.2, 0.15],
        [1.15, 0],
        [0.05, 0],
        [-0.05, 0],
        [-1.15, 0],
        [-1.2, 0.15],
        [-1.4, 0.15],
        [-1.4, -0.25],
        [1.4, -0.25],
      ],
      (index) => colors[index] ?? STRIPE
    ).map((edge, index) => (index === 3 ? { ...edge, dashed: true } : edge));
  }
  return edges(
    Array.from({ length: 32 }, (_, index): Point => {
      const angle = ((index - 2) / 32) * TAU + TAU / 4;
      return [Math.cos(angle), Math.sin(angle)];
    }),
    (index) => (index < 4 ? STRIPE : "#b9c3cc"),
    true
  );
}

const ROAD_COLOR = "#4a4c50";
/** 中央線の、線と隙間を合わせた長さ。 */
const DASH = 0.5;

/** 曲線の上に等間隔に取った点と、そこでの 3 つの向き。 */
type Frames = {
  points: Vector3[];
  tangents: Vector3[];
  normals: Vector3[];
};

/** 向き v を、接線 t に直交する向きへ直す。 */
const squareTo = (v: Vector3, t: Vector3) =>
  v.addScaledVector(t, -v.dot(t)).normalize();

/** 二重反射法：点 p0 での向き r を、p1 へ、軸のまわりに回さずに運ぶ。 */
function transport(
  r: Vector3,
  p0: Vector3,
  p1: Vector3,
  t0: Vector3,
  t1: Vector3
) {
  const v1 = new Vector3().subVectors(p1, p0);
  const c1 = v1.lengthSq();
  if (c1 < 1e-12) {
    return r.clone();
  }
  const reflected = r.clone().addScaledVector(v1, (-2 / c1) * v1.dot(r));
  const turned = t0.clone().addScaledVector(v1, (-2 / c1) * v1.dot(t0));
  const v2 = new Vector3().subVectors(t1, turned);
  const c2 = v2.lengthSq();
  return c2 < 1e-12
    ? reflected
    : reflected.addScaledVector(v2, (-2 / c2) * v2.dot(reflected)).normalize();
}

const UP = new Vector3(0, 1, 0);

/** 最初の断面の「上」。曲線が真上へ向かうときは、手前を上にする。 */
const startNormal = (tangent: Vector3) =>
  squareTo(
    Math.abs(tangent.y) < 0.9 ? UP.clone() : new Vector3(0, 0, 1),
    tangent
  );

/** フレネ標構の法線：接線が変わる向き。まっすぐな所では決まらないので、前の向きを使う。 */
function frenetNormals({ tangents }: Omit<Frames, "normals">) {
  const normals: Vector3[] = [];
  for (const [index, tangent] of tangents.entries()) {
    const before = tangents[index - 1] ?? tangent;
    const after = tangents[index + 1] ?? tangent;
    const change = new Vector3().subVectors(after, before);
    change.addScaledVector(tangent, -change.dot(tangent));
    const last = normals.at(-1) ?? startNormal(tangent);
    normals.push(
      change.length() > 1e-6
        ? change.normalize()
        : squareTo(last.clone(), tangent)
    );
  }
  return normals;
}

function frameNormals(method: string, path: Omit<Frames, "normals">) {
  const { points, tangents } = path;
  if (method === "frenet") {
    return frenetNormals(path);
  }
  if (method === "up") {
    // 真上から、接線の向きの成分を引く
    return tangents.map((tangent) => squareTo(UP.clone(), tangent));
  }
  const [first] = tangents;
  const normals = first ? [startNormal(first)] : [];
  for (const [index, tangent] of tangents.entries()) {
    const point = points[index];
    const next = points[index + 1];
    const nextTangent = tangents[index + 1];
    const last = normals.at(-1);
    if (point && next && nextTangent && last) {
      normals.push(transport(last, point, next, tangent, nextTangent));
    }
  }
  return normals;
}

/** 断面が、曲線の軸のまわりに回った角度の合計（ラジアン）。 */
function totalRoll({ points, tangents, normals }: Frames) {
  let total = 0;
  for (const [index, normal] of normals.entries()) {
    const p0 = points[index];
    const p1 = points[index + 1];
    const t0 = tangents[index];
    const t1 = tangents[index + 1];
    const next = normals[index + 1];
    if (p0 && p1 && t0 && t1 && next) {
      total += transport(normal, p0, p1, t0, t1).angleTo(next);
    }
  }
  return total;
}

/** 曲線の、いちばん急な所の曲がりの半径。 */
function tightestRadius(curve: CatmullRomCurve3) {
  const samples = 200;
  const gap = curve.getLength() / samples;
  let sharpest = 0;
  let last = curve.getTangentAt(0);
  for (let index = 1; index <= samples; index++) {
    const tangent = curve.getTangentAt(index / samples);
    sharpest = Math.max(sharpest, tangent.distanceTo(last) / gap);
    last = tangent;
  }
  return 1 / Math.max(sharpest, 1e-6);
}

type Shape = { size: number; taper: number; twist: number };

/** 曲線の上の位置 t（0〜1）での、断面の大きさとねじり。 */
const sectionAt = ({ size, taper, twist }: Shape, t: number) => ({
  scale: size * (1 - taper * t),
  cos: Math.cos(twist * t),
  sin: Math.sin(twist * t),
});

/** 断面の中を三角形で埋める（両端のふた）。 */
const capCorners = (profile: Profile) =>
  ShapeUtils.triangulateShape(
    profile.map(({ from }) => new Vector2(...from)),
    []
  ).flatMap((triangle) => triangle.flatMap((index) => profile[index] ?? []));

/**
 * 断面を曲線に沿って運び、隣り合う断面を面でつないだ形。
 * 断面の辺ごとに頂点を分けるので、角がとがったまま残り、辺ごとに色を変えられる。
 */
function sweepBuffers(profile: Profile, count: number) {
  const perRing = profile.length * 2;
  const sides = (count + 1) * perRing;
  const cap = capCorners(profile);
  // 色の文字列を頂点ごとに読み直さないよう、先に変換しておく
  const edges = profile.map((edge) => ({ edge, tint: new Color(edge.color) }));
  const gapTint = new Color(ROAD_COLOR);
  const capTint = edges[Math.floor(edges.length / 2)]?.tint ?? gapTint;
  const vertices = sides + cap.length * 2;
  const positions = new Float32Array(vertices * 3);
  const normals = new Float32Array(vertices * 3);
  const colors = new Float32Array(vertices * 3);
  const indices: number[] = [];
  for (let ring = 0; ring < count; ring++) {
    for (let edge = 0; edge < profile.length; edge++) {
      const a = ring * perRing + edge * 2;
      indices.push(a, a + perRing, a + 1);
      indices.push(a + 1, a + perRing, a + perRing + 1);
    }
  }
  // 両端のふた
  for (let vertex = sides; vertex < vertices; vertex++) {
    indices.push(vertex);
  }
  const geometry = new BufferGeometry();
  geometry.setAttribute("position", new BufferAttribute(positions, 3));
  geometry.setAttribute("normal", new BufferAttribute(normals, 3));
  geometry.setAttribute("color", new BufferAttribute(colors, 3));
  geometry.setIndex(indices);
  const point = new Vector3();
  const across = new Vector3();

  /** 断面の座標 (x, y) を、横の向き・縦の向きの足し合わせにする。 */
  const place = (
    [x, y]: Point,
    section: ReturnType<typeof sectionAt>,
    normal: Vector3,
    out: Vector3
  ) =>
    out
      .set(0, 0, 0)
      .addScaledVector(across, x * section.cos - y * section.sin)
      .addScaledVector(normal, x * section.sin + y * section.cos);

  /** last 番目の断面まで作る。その先は、last 番目の断面に重ねてつぶす。 */
  const update = (
    frames: Frames,
    shape: Shape,
    last: number,
    length: number
  ) => {
    let at = 0;
    const write = (normal: Vector3, tint: Color) => {
      point.toArray(positions, at * 3);
      normal.toArray(normals, at * 3);
      tint.toArray(colors, at * 3);
      at++;
    };
    const facing = new Vector3();
    const ringAt = (index: number) => {
      const center = frames.points[index] ?? new Vector3();
      const normal = frames.normals[index] ?? UP;
      across.crossVectors(frames.tangents[index] ?? UP, normal);
      return { center, normal, section: sectionAt(shape, index / count) };
    };
    /** 断面の辺 1 本の、両端の頂点。 */
    const writeEdge = (
      { center, normal, section }: ReturnType<typeof ringAt>,
      edge: Edge,
      tint: Color
    ) => {
      for (const [end, corner] of [edge.from, edge.to].entries()) {
        place(corner, section, normal, point);
        point.multiplyScalar(section.scale).add(center);
        place(edge.outward[end] ?? corner, section, normal, facing);
        write(facing, tint);
      }
    };
    /** 曲線の始まりか終わりを閉じるふた。 */
    const writeCap = (index: number) => {
      const { center, normal, section } = ringAt(index);
      const tangent = frames.tangents[index] ?? UP;
      facing.copy(tangent).multiplyScalar(index === 0 ? -1 : 1);
      for (const { from } of index === 0 ? cap : cap.toReversed()) {
        place(from, section, normal, point);
        point.multiplyScalar(section.scale).add(center);
        write(facing, capTint);
      }
    };
    for (let ring = 0; ring <= count; ring++) {
      const index = Math.min(ring, last);
      const around = ringAt(index);
      const travelled = (index / count) * length;
      for (const { edge, tint } of edges) {
        const inGap = edge.dashed === true && (travelled / DASH) % 1 > 0.6;
        writeEdge(around, edge, inGap ? gapTint : tint);
      }
    }
    writeCap(0);
    writeCap(last);
    for (const name of ["position", "normal", "color"]) {
      geometry.getAttribute(name).needsUpdate = true;
    }
    geometry.computeBoundingSphere();
  };
  return { geometry, update, triangles: indices.length / 3 };
}

const PIPE: readonly Vec3[] = [
  [-3.8, 0.5, 1.2],
  [-2.4, 0.5, 1.2],
  [-1.5, 1.1, 0.6],
  [-1.4, 2.3, 0],
  [-0.3, 3, -0.6],
  [1, 2.6, -0.2],
  [1.8, 1.7, 0.6],
  [2.8, 1.25, 0.6],
  [3.7, 1.3, -0.5],
];

/** 丘を越えながら、左右に曲がる道。 */
const ROAD: readonly Vec3[] = Array.from({ length: 9 }, (_, index): Vec3 => {
  const x = -3.8 + 0.95 * index;
  return [
    x,
    0.35 + 0.6 * (1 - Math.cos(0.83 * (x + 3.8))),
    -1.35 * Math.sin(0.83 * x),
  ];
});

/** 根元を固定し、先へ行くほど大きくうねる触手。 */
const tentacle = (time: number) =>
  Array.from({ length: 9 }, (_, index) => {
    const s = index / 8;
    const sway = s * s;
    return new Vector3(
      Math.sin(time * 1.1 + s * 3) * 1.7 * sway,
      0.05 + s * 2.9 + Math.sin(time * 0.8 + s * 4) * 0.3 * sway,
      Math.cos(time * 0.9 + s * 3.5) * 1.7 * sway - 0.4
    );
  });

type PathStyle = {
  size: number;
  metalness: number;
  roughness: number;
  view: readonly [Vec3, Vec3];
  /** 曲線を切り替えたときに選ぶ、断面・向きの決め方・先細り。 */
  preset: { shape: string; frames: string; taper: number };
};
const PATHS: Record<string, PathStyle> = {
  tentacle: {
    size: 0.5,
    metalness: 0.05,
    roughness: 0.5,
    view: [
      [3.2, 2.6, 5.2],
      [0.3, 1.5, -0.3],
    ],
    preset: { shape: "star", frames: "rmf", taper: 0.85 },
  },
  pipe: {
    size: 0.27,
    metalness: 0.45,
    roughness: 0.35,
    view: [
      [1.6, 3.2, 6.6],
      [0.1, 1.5, 0],
    ],
    preset: { shape: "circle", frames: "rmf", taper: 0 },
  },
  road: {
    size: 0.5,
    metalness: 0,
    roughness: 0.85,
    view: [
      [0.4, 4.6, 6.1],
      [0.1, 0.6, 0.1],
    ],
    preset: { shape: "road", frames: "up", taper: 0 },
  },
};

const CAPTIONS: Record<string, string> = {
  rmf: "1 つ前の断面の向きを、軸のまわりに回さずに次の点へ運ぶ。曲線がどう曲がっても、青い帯はねじれない。",
  frenet:
    "曲線が曲がっていく向きを、断面の上にする。曲がる向きが入れ替わる所で断面が急に回り、青い帯がねじれる。",
  up: "真上の向きを、曲線と直交するように直して断面の上にする。坂を上っても、断面は左右に傾かない。",
};
const ROAD_RMF =
  "軸のまわりに回さずに運ぶと、坂とカーブを通るうちに路面が横へ傾く。道路には「上の向きを保つ」を使う。";
const STEEP_UP =
  "曲線が真上に近い向きへ進む所では、断面の上が決まらず、わずかな揺れで大きく回ってしまう。";

export const demo: DemoModule = {
  alt: "断面の形を曲線に沿って運び、隣り合う断面を面でつないで立体を作るスイープのデモ。星形の断面からうねる触手、円の断面から配管、路面と縁石の断面から坂道ができる。断面の向きの決め方は、回転最小化フレーム、フレネ標構、上の向きを保つ方法から選べる。断面の同じ場所に付けた青い帯で、断面がねじれたかどうかがわかる。",
  camera: { position: [3.2, 2.6, 5.2], target: [0.3, 1.5, -0.3], fov: 42 },
  controls: [
    {
      type: "select",
      key: "path",
      label: "曲線",
      value: "tentacle",
      options: [
        { value: "tentacle", label: "うねる触手" },
        { value: "pipe", label: "配管" },
        { value: "road", label: "坂道" },
      ],
    },
    {
      type: "select",
      key: "shape",
      label: "断面",
      value: "star",
      options: [
        { value: "star", label: "星形" },
        { value: "circle", label: "円" },
        { value: "square", label: "長方形" },
        { value: "road", label: "路面と縁石" },
      ],
    },
    {
      type: "select",
      key: "frames",
      label: "断面の向きの決め方",
      value: "rmf",
      options: [
        { value: "rmf", label: "回転最小化フレーム" },
        { value: "frenet", label: "フレネ標構" },
        { value: "up", label: "上の向きを保つ" },
      ],
    },
    { type: "button", key: "carry", label: "断面を運び直す" },
    {
      type: "range",
      key: "size",
      label: "断面の大きさ",
      min: 0.5,
      max: 3,
      step: 0.1,
      value: 1,
      format: (value) => `${value.toFixed(1)} 倍`,
    },
    {
      type: "range",
      key: "taper",
      label: "先細り",
      min: 0,
      max: 0.95,
      step: 0.05,
      value: 0.85,
    },
    {
      type: "range",
      key: "twist",
      label: "わざと加えるねじり（度）",
      min: -720,
      max: 720,
      step: 15,
      value: 0,
    },
    {
      type: "range",
      key: "segments",
      label: "曲線方向の分割数",
      min: 4,
      max: 200,
      step: 1,
      value: 120,
    },
    {
      type: "toggle",
      key: "frames-visible",
      label: "断面の向きを表示",
      value: true,
    },
    { type: "toggle", key: "wire", label: "三角形の辺を表示", value: false },
  ],
  legend: [
    {
      color: palette.lime,
      label: "断面の上（法線）",
      when: [{ key: "frames-visible", is: [true] }],
    },
    {
      color: palette.coral,
      label: "断面の横（従法線）",
      when: [{ key: "frames-visible", is: [true] }],
    },
    { color: STRIPE, label: "断面の同じ場所に付けた帯" },
  ],
  setup(context) {
    const { scene, params } = context;
    const material = new MeshStandardMaterial({ vertexColors: true });
    const mesh = new Mesh(new BufferGeometry(), material);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    mesh.frustumCulled = false;
    scene.add(mesh);
    const wire = new Mesh(
      mesh.geometry,
      new MeshBasicMaterial({
        color: "#12161d",
        wireframe: true,
        transparent: true,
        opacity: 0.45,
      })
    );
    wire.frustumCulled = false;
    scene.add(wire);
    const path = polyline([], palette.amber, { width: 2, opacity: 0.8 });
    const carried = polyline([], palette.ink, { width: 3 });
    const normalLines = segments([], palette.lime, { width: 2.5 });
    const acrossLines = segments([], palette.coral, { width: 2.5 });
    scene.add(path, carried, normalLines, acrossLines);
    const piers = new InstancedMesh(
      new BoxGeometry(0.16, 1, 0.16),
      standard("#6d6a66", { roughness: 0.9 }),
      16
    );
    piers.castShadow = true;
    scene.add(piers);
    const plan = hudCanvas(context, { title: "運んでいる断面", height: 190 });

    let shownPath = String(params["path"]);
    let built = "";
    let drawn = "";
    let buffers = sweepBuffers(profileOf("star"), 1);
    /** 断面を運んだところ（0〜1）。 */
    let progress = 0.3;

    const style = () => PATHS[String(params["path"])] ?? PATHS["tentacle"];
    const matchView = () => {
      const [position, target] = style()?.view ?? [];
      if (position && target) {
        context.setView(position, target);
      }
    };
    if (shownPath !== "tentacle") {
      matchView();
    }

    /** 曲線を切り替えたら、その曲線に合う断面と向きの決め方を選ぶ。 */
    const followPath = () => {
      const kind = String(params["path"]);
      if (kind === shownPath) {
        return;
      }
      shownPath = kind;
      progress = 0.15;
      const preset = style()?.preset;
      if (preset) {
        context.setParam("shape", preset.shape);
        context.setParam("frames", preset.frames);
        context.setParam("taper", preset.taper);
      }
      context.setParam("size", 1);
      context.setParam("twist", 0);
      matchView();
    };

    const makeCurve = (time: number) => {
      const kind = String(params["path"]);
      const list = kind === "road" ? ROAD : PIPE;
      return new CatmullRomCurve3(
        kind === "tentacle"
          ? tentacle(time)
          : list.map((point) => new Vector3(...point)),
        false,
        "centripetal"
      );
    };

    const makeFrames = (curve: CatmullRomCurve3, count: number): Frames => {
      const points = curve.getSpacedPoints(count);
      const tangents = points.map((_, index) =>
        curve.getTangentAt(index / count)
      );
      const base = { points, tangents };
      return {
        ...base,
        normals: frameNormals(String(params["frames"]), base),
      };
    };

    const makeShape = (): Shape => ({
      size: (style()?.size ?? 0.5) * Number(params["size"]),
      taper: Number(params["taper"]),
      twist: (Number(params["twist"]) * Math.PI) / 180,
    });

    /** 断面と分割数が変わったときだけ、頂点の並びを作り直す。 */
    const rebuild = (count: number) => {
      const key = `${params["shape"]}|${count}`;
      if (key === built) {
        return;
      }
      built = key;
      buffers.geometry.dispose();
      buffers = sweepBuffers(profileOf(String(params["shape"])), count);
      mesh.geometry = buffers.geometry;
      wire.geometry = buffers.geometry;
    };

    /** 断面の向きを、一定の間隔で短い線にする。 */
    const drawFrames = (frames: Frames, shape: Shape, last: number) => {
      const up: Vector3[] = [];
      const side: Vector3[] = [];
      const gap = Math.max(1, Math.round(frames.points.length / 24));
      for (let index = 0; index <= last; index += gap) {
        const point = frames.points[index];
        const normal = frames.normals[index];
        const tangent = frames.tangents[index];
        if (point && normal && tangent) {
          const across = new Vector3().crossVectors(tangent, normal);
          // 先細りの先でも向きが読めるよう、線は断面ほどには短くしない
          const t = index / frames.points.length;
          const length = shape.size * 1.5 * (1 - 0.6 * shape.taper * t);
          up.push(point, point.clone().addScaledVector(normal, length));
          side.push(point, point.clone().addScaledVector(across, length));
        }
      }
      normalLines.setPoints(up);
      acrossLines.setPoints(side);
    };

    /** いま運んでいる断面のふち。 */
    const drawCarried = (
      frames: Frames,
      shape: Shape,
      profile: Profile,
      last: number,
      count: number
    ) => {
      const center = frames.points[last] ?? new Vector3();
      const normal = frames.normals[last] ?? UP;
      const across = new Vector3().crossVectors(
        frames.tangents[last] ?? UP,
        normal
      );
      const { scale, cos, sin } = sectionAt(shape, last / count);
      const outline = profile.map(({ from: [x, y] }) =>
        center
          .clone()
          .addScaledVector(across, (x * cos - y * sin) * scale * 1.03)
          .addScaledVector(normal, (x * sin + y * cos) * scale * 1.03)
      );
      carried.setPoints([...outline, ...outline.slice(0, 1)]);
    };

    const drawPlan = (shape: Shape, profile: Profile, t: number) => {
      const { paint, canvas } = plan;
      if (!paint) {
        return;
      }
      const { width, height } = canvas;
      paint.clearRect(0, 0, width, height);
      const { cos, sin } = sectionAt(shape, t);
      const middle = height / 2 + 16;
      const at = ([x, y]: Point): Point => [
        width / 2 + (x * cos - y * sin) * 56,
        middle - (x * sin + y * cos) * 56,
      ];
      paint.beginPath();
      for (const { from } of profile) {
        paint.lineTo(...at(from));
      }
      paint.closePath();
      paint.fillStyle = "#3b3834";
      paint.fill();
      paint.lineWidth = 6;
      paint.lineCap = "round";
      for (const { from, to, color } of profile) {
        paint.strokeStyle = color;
        paint.beginPath();
        paint.moveTo(...at(from));
        paint.lineTo(...at(to));
        paint.stroke();
      }
      paint.lineWidth = 4;
      paint.font = `20px ${HUD_FONT}`;
      for (const [color, x, y, name] of [
        [palette.lime, 0, -84, "上（法線）"],
        [palette.coral, 104, 0, "横（従法線）"],
      ] as const) {
        paint.strokeStyle = color;
        paint.fillStyle = color;
        paint.beginPath();
        paint.moveTo(width / 2, middle);
        paint.lineTo(width / 2 + x, middle + y);
        paint.stroke();
        paint.fillText(
          name,
          width / 2 + (x > 0 ? x - 18 : 12),
          middle + (x > 0 ? 28 : y + 14)
        );
      }
    };

    const matrix = new Matrix4();
    /** 坂道の橋脚。曲線の長さで等間隔に並べる。 */
    const drawPiers = (curve: CatmullRomCurve3, shape: Shape) => {
      const visible = params["path"] === "road";
      piers.visible = visible;
      if (!visible) {
        return;
      }
      const count = 11;
      const reach = Math.min(count, Math.floor(progress * count + 0.5));
      for (let index = 0; index < reach; index++) {
        const point = curve.getPointAt((index + 0.5) / count);
        const top = Math.max(0.02, point.y - 0.2 * shape.size);
        matrix.makeScale(1, top, 1).setPosition(point.x, top / 2, point.z);
        piers.setMatrixAt(index, matrix);
      }
      piers.count = reach;
      piers.instanceMatrix.needsUpdate = true;
    };

    const explain = (frames: Frames) => {
      const method = String(params["frames"]);
      const steep = frames.tangents.some(
        (tangent) => Math.abs(tangent.y) > 0.97
      );
      if (method === "up" && steep) {
        context.caption(STEEP_UP);
      } else if (method === "rmf" && params["path"] === "road") {
        context.caption(ROAD_RMF);
      } else if (Number(params["twist"]) === 0) {
        context.caption(CAPTIONS[method] ?? "");
      } else {
        context.caption(
          `断面を運びながら、軸のまわりに合計 ${params["twist"]}° 回している。青い帯が、その分だけらせんを描く。`
        );
      }
    };

    return {
      action() {
        progress = 0;
      },
      update({ time, dt }) {
        followPath();
        progress = clamp(progress + dt / 3);
        const look = style();
        material.metalness = look?.metalness ?? 0;
        material.roughness = look?.roughness ?? 0.6;
        // 動かない曲線では、設定か運んだ距離が変わったときだけ作り直す
        const moving = params["path"] === "tentacle";
        const key = JSON.stringify([params, progress, moving ? time : 0]);
        if (key === drawn) {
          return;
        }
        drawn = key;
        const count = Number(params["segments"]);
        rebuild(count);
        const curve = makeCurve(time);
        const frames = makeFrames(curve, count);
        const shape = makeShape();
        const profile = profileOf(String(params["shape"]));
        // 出だしと終わりをゆるめて運ぶ
        const last = Math.max(
          1,
          Math.round(smoothstep(0, 1, progress) * count)
        );
        buffers.update(frames, shape, last, curve.getLength());
        path.setPoints(curve.getSpacedPoints(160));
        const showsFrames = params["frames-visible"] === true;
        normalLines.visible = showsFrames;
        acrossLines.visible = showsFrames;
        if (showsFrames) {
          drawFrames(frames, shape, last);
        }
        wire.visible = params["wire"] === true;
        carried.visible = last < count;
        drawCarried(frames, shape, profile, last, count);
        drawPlan(shape, profile, last / count);
        drawPiers(curve, shape);
        context.readout("三角形", buffers.triangles.toLocaleString());
        context.readout(
          "軸のまわりに回った角度",
          `${Math.round((totalRoll(frames) * 180) / Math.PI).toLocaleString()}°`
        );
        const reach = Math.max(
          ...profile.map(({ from: [x, y] }) => Math.hypot(x, y))
        );
        context.readout(
          "曲がりの最小半径 / 断面の半径",
          `${tightestRadius(curve).toFixed(2)} / ${(reach * shape.size).toFixed(2)} m`
        );
        explain(frames);
      },
    };
  },
};
