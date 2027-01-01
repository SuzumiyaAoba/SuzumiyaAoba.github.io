import {
  BoxGeometry,
  BufferAttribute,
  BufferGeometry,
  Color,
  Group,
  Mesh,
  MeshStandardMaterial,
  Raycaster,
  Vector3,
} from "three";
import {
  circumcircle,
  crowdOf,
  delaunaySteps,
  flipWorstEdge,
  minimumAngle,
  sweepTriangulation,
  uniqueEdges,
} from "../../delaunay";
import type { InsertStep, Point2, Triangle } from "../../delaunay";
import {
  clamp,
  hash2,
  marker,
  palette,
  polyline,
  rng,
  segments,
  smoothstep,
  TAU,
} from "../../kit";
import { linkedRoomsView, linkRooms } from "../../linked-rooms";
import type { DemoModule } from "../../types";
import { voronoiCells } from "../../voronoi2d";
import { handle } from "../../widgets";

/** 点を置く板の大きさ。Point2 の x は横、y は奥行き（z）に使う。 */
const WIDTH = 8;
const DEPTH = 5;
const MAX_POINTS = 60;
/** 縁にこれより近い点は、縁の上に載せる。縁のすぐ内側に点があると、つぶれた三角形ができる。 */
const EDGE_SNAP = 0.45;
const CORNERS: readonly Point2[] = [
  { x: -WIDTH / 2, y: -DEPTH / 2 },
  { x: WIDTH / 2, y: -DEPTH / 2 },
  { x: WIDTH / 2, y: DEPTH / 2 },
  { x: -WIDTH / 2, y: DEPTH / 2 },
];
/** 辺を 1 本つなぎ替える間隔（秒）。 */
const FLIP_INTERVAL = 0.09;
/** 点を 1 つ加える様子の、段階が終わる時刻（秒）。 */
const INSERT = { drop: 0.45, check: 1.2, hole: 1.7, fill: 2.4 };
/** 真上に近い視点と、地形の起伏が見える低い視点。 */
const VIEWS = {
  plan: { position: [0, 9.1, 6], target: [0, 0, 0.62] },
  ground: { position: [0, 6.1, 8.6], target: [0, 0, 1] },
} as const;

const snapToEdge = (value: number, edge: number, margin: number) =>
  Math.abs(value) > edge - margin ? Math.sign(value) * edge : value;

/** 四隅と、ばらばらの点。候補をいくつか作り、ほかの点からいちばん遠いものを選んで、固まりすぎを防ぐ。 */
function scatterPoints(seed: number) {
  const random = rng(seed);
  const points: Point2[] = [...CORNERS];
  while (points.length < MAX_POINTS) {
    let best: Point2 = { x: 0, y: 0 };
    let widest = -1;
    for (let n = 0; n < 4; n++) {
      const point = {
        x: snapToEdge((random() - 0.5) * WIDTH, WIDTH / 2, EDGE_SNAP),
        y: snapToEdge((random() - 0.5) * DEPTH, DEPTH / 2, EDGE_SNAP),
      };
      const gap = Math.min(
        ...points.map((other) =>
          Math.hypot(point.x - other.x, point.y - other.y)
        )
      );
      if (gap > widest) {
        widest = gap;
        best = point;
      }
    }
    points.push(best);
  }
  return points;
}

/** なだらかな丘。 */
const hill = (dx: number, dz: number, top: number, radius: number) =>
  top * Math.exp(-(dx * dx + dz * dz) / (radius * radius));

/** 点に持たせる、元の地形の高さ。 */
const groundHeight = (x: number, z: number) =>
  0.2 +
  hill(x + 1.7, z + 0.5, 1.25, 1.25) +
  hill(x - 1.9, z - 0.7, 0.85, 1.05) +
  hill(x - 2.9, z + 1.7, 0.55, 1.1);

/** 三角形の中での (x, y) の位置を、3 頂点の重みで表す。外なら null。 */
function weightsIn(
  [a, b, c]: readonly [Point2, Point2, Point2],
  x: number,
  y: number
) {
  const area = (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x);
  if (Math.abs(area) < 1e-9) {
    return null;
  }
  const v = ((x - a.x) * (c.y - a.y) - (y - a.y) * (c.x - a.x)) / area;
  const w = ((b.x - a.x) * (y - a.y) - (b.y - a.y) * (x - a.x)) / area;
  const isInside = v >= -1e-6 && w >= -1e-6 && v + w <= 1 + 1e-6;
  return isInside ? ([1 - v - w, v, w] as const) : null;
}

const cornersOf = (points: readonly Point2[], [a, b, c]: Triangle) => {
  const pointAt = (index: number) => points[index] ?? { x: 0, y: 0 };
  return [pointAt(a), pointAt(b), pointAt(c)] as const;
};

/** 元の地形と、三角形を張った地形との、高さの差の平均。 */
function groundError(
  points: readonly Point2[],
  triangles: readonly Triangle[]
) {
  let sum = 0;
  let count = 0;
  for (let i = 0; i < 40; i++) {
    for (let j = 0; j < 25; j++) {
      const x = ((i + 0.5) / 40 - 0.5) * WIDTH;
      const y = ((j + 0.5) / 25 - 0.5) * DEPTH;
      for (const triangle of triangles) {
        const corners = cornersOf(points, triangle);
        const weights = weightsIn(corners, x, y);
        if (weights) {
          const [a, b, c] = corners.map(({ x: px, y: py }) =>
            groundHeight(px, py)
          );
          const flat =
            weights[0] * (a ?? 0) +
            weights[1] * (b ?? 0) +
            weights[2] * (c ?? 0);
          sum += Math.abs(flat - groundHeight(x, y));
          count++;
          break;
        }
      }
    }
  }
  return sum / Math.max(1, count);
}

const GRASS = new Color("#7d9b62");
const ROCK = new Color("#b39a7c");
const PAPER = new Color("#8f887b");
const CROWDED = new Color(palette.coral);
const FRESH = new Color(palette.lime);

type Tone = "plain" | "crowded" | "fresh";

/** 三角形を張った板。lift が 1 なら、点の高さだけ持ち上げて地形にする。 */
function triangleBoard() {
  const group = new Group();
  const slab = new Mesh(
    new BoxGeometry(WIDTH + 0.5, 0.12, DEPTH + 0.5).translate(0, -0.08, 0),
    new MeshStandardMaterial({ color: "#26231f", roughness: 0.9 })
  );
  slab.receiveShadow = true;
  const surface = new Mesh(
    new BufferGeometry(),
    new MeshStandardMaterial({
      vertexColors: true,
      flatShading: true,
      roughness: 0.85,
      polygonOffset: true,
      polygonOffsetFactor: 1,
      polygonOffsetUnits: 1,
    })
  );
  surface.castShadow = true;
  surface.receiveShadow = true;
  const edges = segments([], palette.ink, { width: 2, opacity: 0.85 });
  group.add(slab, surface, edges);

  const color = new Color();
  const show = (
    points: readonly Point2[],
    triangles: readonly Triangle[],
    lift: number,
    toneOf: (triangle: Triangle) => Tone
  ) => {
    const place = (index: number, down = 1) => {
      const { x, y } = points[index] ?? { x: 0, y: 0 };
      return new Vector3(x, groundHeight(x, y) * lift * down + 0.01, y);
    };
    const positions: number[] = [];
    const colors: number[] = [];
    const push = (corners: readonly Vector3[], tint: Color) => {
      for (const corner of corners) {
        positions.push(...corner.toArray());
        colors.push(...tint.toArray());
      }
    };
    const sides = new Map<string, [number, number]>();
    for (const triangle of triangles) {
      const [a, b, c] = triangle;
      // 上から見て表になるように、奥行きの向きに合わせて並べ替える
      const corners = [place(a), place(c), place(b)];
      const height = corners.reduce((sum, { y }) => sum + y, 0) / 3;
      const tone = toneOf(triangle);
      color
        .lerpColors(GRASS, ROCK, smoothstep(0.45, 1, height))
        .lerp(PAPER, 1 - lift)
        .multiplyScalar(0.9 + 0.2 * hash2(a * 7 + b, c * 3 + 1));
      // 地形にしたときは、陰影で形が見えるように、色付けをやめる
      if (tone !== "plain") {
        color.lerp(tone === "crowded" ? CROWDED : FRESH, 0.6 * (1 - lift));
      }
      push(corners, color);
      for (const [from, to] of [
        [a, b],
        [b, c],
        [c, a],
      ] as const) {
        if (!sides.delete(`${to},${from}`)) {
          sides.set(`${from},${to}`, [from, to]);
        }
      }
    }
    if (lift > 0.01) {
      // 隣のない辺は外周。床まで壁を下ろして、地形の塊に見せる
      color.set("#6b5a48");
      for (const [from, to] of sides.values()) {
        push([place(from), place(to), place(to, 0)], color);
        push([place(from), place(to, 0), place(from, 0)], color);
      }
    }
    const geometry = new BufferGeometry();
    geometry.setAttribute(
      "position",
      new BufferAttribute(new Float32Array(positions), 3)
    );
    geometry.setAttribute(
      "color",
      new BufferAttribute(new Float32Array(colors), 3)
    );
    geometry.computeVertexNormals();
    surface.geometry.dispose();
    surface.geometry = geometry;
    edges.setPoints(
      uniqueEdges(triangles).flatMap(([a, b]) => [place(a), place(b)])
    );
  };
  return { group, surface, show };
}

/** 外接円。地形の上では、地面に沿わせる。 */
function circlePoints(
  { x, y, r }: ReturnType<typeof circumcircle>,
  lift: number
) {
  return Array.from({ length: 73 }, (_, index) => {
    const angle = (index / 72) * TAU;
    const px = x + Math.cos(angle) * r;
    const pz = y + Math.sin(angle) * r;
    const isOnBoard = Math.abs(px) <= WIDTH / 2 && Math.abs(pz) <= DEPTH / 2;
    const ground = isOnBoard ? groundHeight(px, pz) * lift : 0;
    return new Vector3(px, ground + 0.05, pz);
  });
}

const pairsOf = (points: readonly Vector3[]) =>
  points.slice(1).flatMap((point, index) => [points[index] ?? point, point]);

/** 点を加える様子のうち、いま見せる段階。 */
function insertPhase(clock: number) {
  if (clock < INSERT.drop) {
    return "drop";
  }
  if (clock < INSERT.check) {
    return "check";
  }
  return clock < INSERT.hole ? "hole" : "fill";
}

const INSERT_CAPTIONS = {
  drop: "新しい点を 1 つ加える。いまの三角形のうち、どれかの外接円に入るはず。",
  check:
    "新しい点が外接円に入った三角形（赤）を、すべて見つける。条件を満たさなくなったので取り除く。",
  hole: "取り除いたあとの穴のふち（黄）は、どこも新しい点から見えている。",
  fill: "穴のふちの辺と新しい点を結ぶ。できた三角形（緑）の外接円にも、ほかの点は入っていない。",
};

const STAGE_CAPTIONS = [
  "部屋の中心をドロネー分割でつなぐ。それぞれの部屋からいちばん近い部屋への辺は、必ずこの中にある。",
  "候補の辺を短い順に調べ、輪にならない辺だけを残す（最小全域木）。全部の部屋が、いちばん短くつながる。",
  "使わなかった候補を少しだけ戻して、輪を作る（黄）。回り道ができ、行き止まりの部屋が減る。",
  "残した辺に沿って、部屋から部屋へ通路を掘る。全部の部屋へ歩いて行ける。",
];

function describeLinks(state: {
  isFlipping: boolean;
  flips: number;
  isSweep: boolean;
  isLifted: boolean;
  hasVoronoi: boolean;
}) {
  if (state.isFlipping) {
    return "外接円に隣の三角形の頂点が入っている辺を選び、四角形のもう一方の対角線へつなぎ替えている。";
  }
  if (state.hasVoronoi) {
    return state.isSweep
      ? "青い線はボロノイ図。この分け方では、三角形の辺と、ボロノイ図で隣り合う区画とが対応しない。"
      : "青い線はボロノイ図。隣り合う区画の点どうしをつなぐと、ドロネー分割になる。";
  }
  if (state.isSweep) {
    return state.isLifted
      ? "離れた点どうしを結ぶ細長い三角形が、丘を横切っている。元の地形にない折れ目やくぼみができる。"
      : "左の点から順に、見える辺とつないだだけの分け方。赤い三角形の外接円には、ほかの点が入っている。";
  }
  if (state.isLifted) {
    return "点に高さを持たせて地形にした。近い点どうしがつながるので、丘の形が崩れにくい。";
  }
  return state.flips > 0
    ? "つなぎ替える辺がなくなり、ドロネー分割になった。細長い三角形が減っている。"
    : "どの三角形の外接円（黄）にも、ほかの点が入っていない。点をドラッグすると、つなぎ方が変わる。";
}

export const demo: DemoModule = {
  alt: "板の上にばらばらに置いた点を三角形でつなぐ、ドロネー分割のデモ。どの三角形も、3 つの頂点を通る外接円の中に、ほかの点を含まない。左から順につないだだけの分け方では、細長い三角形が多く、外接円にほかの点が入る三角形が赤く塗られる。ドロネー分割へ切り替えると、辺が 1 本ずつつなぎ替えられて赤い三角形が消える。点を 1 つずつ加える手順と、部屋どうしを通路で結ぶダンジョンの表示もある。",
  camera: { ...VIEWS.plan, fov: 34 },
  studio: { floor: false },
  controls: [
    {
      type: "select",
      key: "mode",
      label: "表示",
      value: "triangulate",
      options: [
        { value: "triangulate", label: "点を三角形でつなぐ" },
        { value: "steps", label: "点を 1 つずつ加える" },
        { value: "dungeon", label: "ダンジョンの通路" },
      ],
    },
    {
      type: "select",
      key: "link",
      label: "つなぎ方",
      value: "delaunay",
      options: [
        { value: "delaunay", label: "ドロネー分割" },
        { value: "sweep", label: "左から順につなぐ（比較用）" },
      ],
      when: { key: "mode", is: ["triangulate"] },
    },
    {
      type: "toggle",
      key: "lift",
      label: "点に高さを付けて地形にする",
      value: false,
      when: { key: "mode", is: ["triangulate"] },
    },
    {
      type: "toggle",
      key: "circles",
      label: "すべての外接円を表示",
      value: false,
      when: { key: "mode", is: ["triangulate"] },
    },
    {
      type: "toggle",
      key: "voronoi",
      label: "ボロノイ図を重ねる",
      value: false,
      when: { key: "mode", is: ["triangulate"] },
    },
    {
      type: "range",
      key: "count",
      label: "点の数",
      min: 5,
      max: MAX_POINTS,
      step: 1,
      value: 32,
      when: { key: "mode", is: ["triangulate", "steps"] },
    },
    {
      type: "toggle",
      key: "auto",
      label: "自動で点を加えていく",
      value: true,
      when: { key: "mode", is: ["steps"] },
    },
    {
      type: "button",
      key: "insert",
      label: "次の点を加える",
      when: { key: "mode", is: ["steps"] },
    },
    {
      type: "select",
      key: "stage",
      label: "通路を作る手順",
      value: "4",
      options: [
        { value: "1", label: "1. 近い部屋どうしを結ぶ" },
        { value: "2", label: "2. 最小全域木だけを残す" },
        { value: "3", label: "3. 辺を少し戻す" },
        { value: "4", label: "4. 通路を掘る" },
      ],
      when: { key: "mode", is: ["dungeon"] },
    },
    {
      type: "range",
      key: "loops",
      label: "戻す辺の割合",
      min: 0,
      max: 0.6,
      step: 0.05,
      value: 0.2,
      format: (value) => `${Math.round(value * 100)}%`,
      when: { key: "mode", is: ["dungeon"] },
    },
    { type: "button", key: "shuffle", label: "点や部屋を並べ直す" },
  ],
  legend: [
    {
      color: palette.amber,
      label: "外接円（中にほかの点がない）",
      when: [{ key: "mode", is: ["triangulate", "steps"] }],
    },
    {
      color: palette.coral,
      label: "ほかの点が入る外接円と三角形",
      when: [{ key: "mode", is: ["triangulate", "steps"] }],
    },
    {
      color: palette.sky,
      label: "ボロノイ図",
      when: [{ key: "voronoi", is: [true] }],
    },
    {
      color: palette.lime,
      label: "最小全域木",
      when: [{ key: "stage", is: ["2", "3", "4"] }],
    },
    {
      color: palette.amber,
      label: "戻した辺",
      when: [{ key: "stage", is: ["3", "4"] }],
    },
  ],
  hint: "「ダンジョンの通路」以外では、点をドラッグして動かせます。",
  setup(context) {
    const { scene, params, camera, pointer } = context;
    const board = triangleBoard();
    const allCircles = segments([], palette.amber, {
      width: 1.2,
      opacity: 0.4,
    });
    const badCircles = segments([], palette.coral, {
      width: 1.4,
      opacity: 0.6,
    });
    const voronoiLines = segments([], palette.sky, { width: 3 });
    const focusCircle = polyline([], palette.amber, { width: 3.5 });
    const focusTriangle = polyline([], palette.amber, { width: 4 });
    const flash = segments([], palette.amber, { width: 6 });
    const rim = segments([], palette.amber, { width: 5 });
    const overlays = [
      allCircles,
      badCircles,
      voronoiLines,
      focusCircle,
      focusTriangle,
      flash,
      rim,
    ];
    for (const line of overlays) {
      // すべての外接円は細かく重なるので、点の球より下に描く
      line.material.depthTest = line === allCircles;
      line.material.transparent = true;
      line.renderOrder = 2;
    }
    const drop = marker(palette.coral, 0.13);
    board.group.add(...overlays, drop);
    const roomsView = linkedRoomsView();
    scene.add(board.group, roomsView.group);

    let seed = 5;
    let layout = scatterPoints(seed);
    const pins = Array.from({ length: MAX_POINTS }, (_, index) => {
      const isCorner = index < CORNERS.length;
      const pin = isCorner
        ? marker(palette.faint, 0.06)
        : handle(palette.ink, 0.075);
      board.group.add(pin);
      if (!isCorner) {
        context.draggable(pin, {
          clamp: (position) => {
            position.x = snapToEdge(position.x, WIDTH / 2, 0.2);
            position.z = snapToEdge(position.z, DEPTH / 2, 0.2);
          },
          onDrag: ({ x, z }) => {
            layout[index] = { x, y: z };
          },
        });
      }
      return pin;
    });

    let points: Point2[] = [];
    let triangles: Triangle[] = [];
    let pointsKey = "";
    let boardKey = "";
    let lift = params["lift"] === true ? 1 : 0;
    /** つなぎ替えの途中か、これまでにつなぎ替えた辺の数、次につなぎ替えるまでの時間。 */
    const flip = { active: false, count: 0, wait: 0 };
    /** 外接円を見せる三角形を選ぶための、板の上の場所。最後に指した所を覚えておく。 */
    const focusAt: Point2 = { x: 0.55, y: 0.3 };
    let insertion = { index: 0, clock: 0 };
    let run: ReturnType<typeof delaunaySteps> = delaunaySteps([]);
    let stageAge = Number.POSITIVE_INFINITY;
    let roomsKey = "";
    let map = linkRooms({ count: 14, loops: 0, seed });
    const raycaster = new Raycaster();

    const isReal = (vertices: readonly number[]) =>
      vertices.every((vertex) => vertex < points.length);
    const isMode = (mode: string) => params["mode"] === mode;
    const isSweep = () => params["link"] === "sweep";
    const pinHeight = ({ x, y }: Point2) => groundHeight(x, y) * lift + 0.03;

    /** 点の数か位置が変わったら、つなぎ直す。 */
    const syncPoints = () => {
      points = layout.slice(0, Number(params["count"]));
      const key = points
        .map(({ x, y }) => `${x.toFixed(3)},${y.toFixed(3)}`)
        .join(";");
      if (key === pointsKey) {
        return;
      }
      pointsKey = key;
      boardKey = "";
      flip.active = false;
      flip.count = 0;
      run = delaunaySteps(points);
      triangles = isSweep() ? sweepTriangulation(points) : run.triangles;
      if (insertion.index === 0) {
        // 点が少し入った所で、三角形をいくつも取り除く例から始める
        const first = run.steps.findIndex(
          ({ bad }, index) => index > 9 && bad.filter(isReal).length > 3
        );
        insertion.index = first === -1 ? points.length - 1 : first;
      }
    };

    /** 条件を破っている辺を、1 本ずつつなぎ替える。 */
    const advanceFlips = (dt: number) => {
      flash.visible = flip.active;
      if (!flip.active) {
        return;
      }
      flip.wait -= dt;
      if (flip.wait > 0) {
        return;
      }
      flip.wait = FLIP_INTERVAL;
      const next = flipWorstEdge(points, triangles);
      if (!next) {
        flip.active = false;
        return;
      }
      ({ triangles } = next);
      flip.count++;
      boardKey = "";
      flash.setPoints(
        next.edge.map((index) => {
          const point = points[index] ?? { x: 0, y: 0 };
          return new Vector3(point.x, pinHeight(point) + 0.02, point.y);
        })
      );
    };

    /** ポインターの下にある板の上の場所。 */
    const updateFocus = () => {
      if (!pointer.inside) {
        return;
      }
      raycaster.setFromCamera(pointer.ndc, camera);
      const [hit] = raycaster.intersectObject(board.surface);
      if (hit) {
        focusAt.x = hit.point.x;
        focusAt.y = hit.point.z;
      }
    };

    const showFocus = () => {
      const triangle = triangles.find((candidate) =>
        weightsIn(cornersOf(points, candidate), focusAt.x, focusAt.y)
      );
      const isShown = triangle !== undefined && !flip.active;
      focusCircle.visible = isShown;
      focusTriangle.visible = isShown;
      const crowd = new Set(isShown ? crowdOf(points, triangle) : []);
      if (isShown) {
        const [a, b, c] = cornersOf(points, triangle);
        focusCircle.setPoints(circlePoints(circumcircle(a, b, c), lift));
        focusCircle.material.color.set(
          crowd.size > 0 ? palette.coral : palette.amber
        );
        focusTriangle.setPoints(
          [a, b, c, a].map(
            (point) => new Vector3(point.x, pinHeight(point), point.y)
          )
        );
      }
      for (const [index, pin] of pins.entries()) {
        const isCrowd = crowd.has(index);
        pin.scale.setScalar(isCrowd ? 1.7 : 1);
        const calm = index < CORNERS.length ? palette.faint : palette.ink;
        pin.material.color.set(isCrowd ? palette.coral : calm);
        pin.material.emissive.set(isCrowd ? palette.coral : calm);
      }
    };

    const voronoiEdges = () => {
      const sites = points.map(({ x, y }) => ({ x, z: y }));
      return voronoiCells(sites, WIDTH, DEPTH).flatMap((cell) => {
        const ring: Vector3[] = [];
        for (let at = 0; at < cell.length; at += 2) {
          const x = cell[at] ?? 0;
          const z = cell[at + 1] ?? 0;
          ring.push(new Vector3(x, groundHeight(x, z) * lift + 0.04, z));
        }
        const [first] = ring;
        return first ? pairsOf([...ring, first]) : [];
      });
    };

    const showBoard = () => {
      const key = [
        lift.toFixed(3),
        params["circles"],
        params["voronoi"],
        flip.count,
      ].join("|");
      if (key === boardKey) {
        return;
      }
      boardKey = key;
      const crowded = new Set(
        triangles.filter((triangle) => crowdOf(points, triangle).length > 0)
      );
      board.show(points, triangles, lift, (triangle) =>
        crowded.has(triangle) ? "crowded" : "plain"
      );
      allCircles.setPoints(
        params["circles"] === true
          ? triangles.flatMap((triangle) => {
              const circle = circumcircle(...cornersOf(points, triangle));
              return pairsOf(circlePoints(circle, lift));
            })
          : []
      );
      voronoiLines.setPoints(params["voronoi"] === true ? voronoiEdges() : []);
      const angles = triangles.map((one) => minimumAngle(points, [one]));
      const mean =
        angles.reduce((sum, angle) => sum + angle, 0) / angles.length;
      context.readout("三角形", `${triangles.length}`);
      context.readout(
        "最小の角（全体 / 三角形ごとの平均）",
        `${Math.min(...angles).toFixed(1)}° / ${mean.toFixed(1)}°`
      );
      context.readout("外接円にほかの点が入る三角形", `${crowded.size}`);
      context.readout(
        "元の地形との差（平均）",
        lift > 0.5
          ? `${(groundError(points, triangles) * 100).toFixed(1)} cm`
          : ""
      );
      context.readout(
        "つなぎ替えた辺",
        flip.count > 0 ? `${flip.count} 本` : ""
      );
    };

    const updateTriangulation = (dt: number) => {
      const goal = params["lift"] === true ? 1 : 0;
      lift += (goal - lift) * (1 - Math.exp(-6 * dt));
      lift = Math.abs(goal - lift) < 0.002 ? goal : lift;
      advanceFlips(dt);
      updateFocus();
      showBoard();
      for (const [index, pin] of pins.entries()) {
        const point = points[index];
        pin.visible = point !== undefined;
        if (point) {
          pin.position.set(point.x, pinHeight(point), point.y);
        }
      }
      showFocus();
      context.caption(
        describeLinks({
          isFlipping: flip.active,
          flips: flip.count,
          isSweep: isSweep(),
          isLifted: params["lift"] === true,
          hasVoronoi: params["voronoi"] === true,
        })
      );
    };

    /** 点を加える様子の、いまの段階の三角形と印。 */
    const showInsertion = (step: InsertStep) => {
      const phase = insertPhase(insertion.clock);
      const before = (run.steps[insertion.index - 1]?.after ?? []).filter(
        isReal
      );
      const bad = new Set(step.bad.filter(isReal).map(String));
      const shown = {
        drop: before,
        check: before,
        hole: before.filter((triangle) => !bad.has(String(triangle))),
        fill: step.after.filter(isReal),
      }[phase];
      board.show(points, shown, 0, (triangle) => {
        if (phase === "check" && bad.has(String(triangle))) {
          return "crowded";
        }
        const isFresh = phase === "fill" && triangle.includes(step.point);
        return isFresh && insertion.clock < INSERT.fill ? "fresh" : "plain";
      });
      badCircles.visible = phase === "check";
      badCircles.setPoints(
        step.bad.filter(isReal).flatMap((triangle) => {
          const circle = circumcircle(...cornersOf(points, triangle));
          return pairsOf(circlePoints(circle, 0));
        })
      );
      rim.visible = phase === "hole";
      rim.setPoints(
        step.boundary.filter(isReal).flatMap((edge) =>
          edge.map((index) => {
            const { x, y } = points[index] ?? { x: 0, y: 0 };
            return new Vector3(x, 0.03, y);
          })
        )
      );
      const { x, y } = points[step.point] ?? { x: 0, y: 0 };
      const fall = 1 - clamp(insertion.clock / INSERT.drop);
      drop.visible = insertion.clock < INSERT.fill;
      drop.position.set(x, 0.05 + fall * fall * 1.6, y);
      const made = step.after.filter(
        (triangle) => isReal(triangle) && triangle.includes(step.point)
      );
      context.readout("加えた点", `${step.point + 1} / ${points.length}`);
      context.readout("取り除く三角形", `${bad.size}`);
      context.readout("新しく作る三角形", `${made.length}`);
      context.caption(
        insertion.index === points.length - 1 && insertion.clock > INSERT.fill
          ? "すべての点を加え終えた。どの三角形の外接円にも、ほかの点は入っていない。"
          : INSERT_CAPTIONS[phase]
      );
    };

    const updateInsertion = (dt: number) => {
      const last = points.length - 1;
      insertion.index = Math.min(insertion.index, last);
      insertion.clock += dt;
      if (params["auto"] === true) {
        const isLast = insertion.index === last;
        if (insertion.clock > INSERT.fill + (isLast ? 2.5 : 0.3)) {
          insertion = {
            index: isLast ? CORNERS.length : insertion.index + 1,
            clock: 0,
          };
        }
      }
      const step = run.steps[insertion.index];
      if (step) {
        showInsertion(step);
      }
      for (const [index, pin] of pins.entries()) {
        const point = points[index];
        pin.visible =
          point !== undefined &&
          (index < insertion.index ||
            (index === insertion.index && insertion.clock > INSERT.fill));
        pin.scale.setScalar(1);
        if (point) {
          pin.position.set(point.x, 0.03, point.y);
        }
      }
    };

    const updateDungeon = (dt: number) => {
      const key = `${seed}|${params["loops"]}`;
      if (key !== roomsKey) {
        roomsKey = key;
        map = linkRooms({
          count: 14,
          loops: Number(params["loops"]),
          seed: seed * 7 + 1,
        });
        roomsView.setMap(map);
        const all = (map.rooms.length * (map.rooms.length - 1)) / 2;
        context.readout("部屋", `${map.rooms.length}`);
        context.readout(
          "候補の辺（全部の組 / ドロネー）",
          `${all} / ${map.candidates.length} 本`
        );
        context.readout(
          "通路（木 + 戻した辺）",
          `${map.tree.length} + ${map.loops.length} 本`
        );
        context.readout("出入口が 1 つだけの部屋", `${map.deadEnds()}`);
      }
      // 開いたときと並べ直したときは、手順を順に見せる
      stageAge += dt;
      if (stageAge < 6) {
        context.setParam("stage", String(1 + Math.floor(stageAge / 1.6)));
        stageAge = params["stage"] === "4" ? 6 : stageAge;
      }
      const stage = Number(params["stage"]);
      roomsView.setStage(stage);
      roomsView.paint(map.kinds(stage === 4), 1 - Math.exp(-7 * dt));
      context.caption(STAGE_CAPTIONS[stage - 1] ?? "");
    };

    /** 表示を切り替えたら、ほかの表示の物と読み値を片づける。 */
    let shownMode = "";
    let shownView = "plan";
    const matchMode = () => {
      const mode = String(params["mode"]);
      const isGround = mode === "triangulate" && params["lift"] === true;
      const view = isGround ? "ground" : "plan";
      if (view !== shownView) {
        shownView = view;
        context.setView(VIEWS[view].position, VIEWS[view].target);
      }
      if (mode === shownMode) {
        return;
      }
      shownMode = mode;
      boardKey = "";
      roomsKey = "";
      board.group.visible = mode !== "dungeon";
      roomsView.group.visible = mode === "dungeon";
      for (const line of overlays) {
        line.visible =
          mode === "triangulate" &&
          (line === allCircles || line === voronoiLines);
      }
      drop.visible = false;
      for (const label of [
        "三角形",
        "最小の角（全体 / 三角形ごとの平均）",
        "外接円にほかの点が入る三角形",
        "元の地形との差（平均）",
        "つなぎ替えた辺",
        "加えた点",
        "取り除く三角形",
        "新しく作る三角形",
        "部屋",
        "候補の辺（全部の組 / ドロネー）",
        "通路（木 + 戻した辺）",
        "出入口が 1 つだけの部屋",
      ]) {
        context.readout(label, "");
      }
    };

    return {
      action(key) {
        if (key === "insert") {
          context.setParam("auto", false);
          insertion = {
            index:
              insertion.index >= points.length - 1
                ? CORNERS.length
                : insertion.index + 1,
            clock: 0,
          };
          return;
        }
        seed++;
        layout = scatterPoints(seed);
        insertion = { index: 0, clock: 0 };
        stageAge = 0;
      },
      change(key, value) {
        if (key === "link") {
          flip.active = value === "delaunay";
          flip.count = 0;
          flip.wait = 0.4;
          triangles = sweepTriangulation(points);
          boardKey = "";
        }
        if (key === "mode") {
          stageAge = value === "dungeon" ? 0 : Number.POSITIVE_INFINITY;
        }
        if (key === "stage") {
          stageAge = Number.POSITIVE_INFINITY;
        }
      },
      update({ dt }) {
        matchMode();
        if (isMode("dungeon")) {
          updateDungeon(dt);
          return;
        }
        syncPoints();
        if (isMode("steps")) {
          updateInsertion(dt);
        } else {
          updateTriangulation(dt);
        }
      },
    };
  },
};
