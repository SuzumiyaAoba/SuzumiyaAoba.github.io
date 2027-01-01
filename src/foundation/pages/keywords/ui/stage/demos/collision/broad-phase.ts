import {
  Box3,
  BufferAttribute,
  BufferGeometry,
  CircleGeometry,
  Color,
  InstancedMesh,
  LineBasicMaterial,
  LineSegments,
  Matrix4,
  MeshBasicMaterial,
  PlaneGeometry,
  Quaternion,
  Vector3,
} from "three";
import { buildBvh, queryBvh } from "../../bvh";
import { clamp, floorRect, palette, rng, segments, TAU } from "../../kit";
import type { DemoContext, DemoModule } from "../../types";
import { hudGraph } from "../../widgets";

const MAX = 600;
const COUNT_STEP = 50;
const HALF_WIDTH = 6;
const HALF_DEPTH = 2.4;
const SPEED = 0.45;
/** 格子の一辺。いちばん大きい物体の直径より少し大きくする。 */
const CELL = 0.5;
/** 全部の組を結ぶ線は、この数の物体までに限る。これ以上は画面が埋まって見分けがつかない。 */
const WEB_BODIES = 300;
/** 木のうち、線で見せる段。 */
const SHOWN_LEVEL = 5;
const LANES = 7;

type Body = {
  circle: boolean;
  x: number;
  z: number;
  vx: number;
  vz: number;
  angle: number;
  spin: number;
  /** 円なら a が半径、箱なら半分の幅と奥行き。 */
  a: number;
  b: number;
  cos: number;
  sin: number;
  box: Box3;
};

type Method = "none" | "grid" | "sweep" | "tree";
type Broad = {
  /** AABB を比べた回数。 */
  compared: number;
  /** AABB が重なった組。 */
  pairs: [number, number][];
  /** 絞り込みに使った区切りを描く線。 */
  lines: Vector3[];
};

/** 軸に投影した影の長さの半分。 */
const reach = (body: Body, x: number, z: number) =>
  body.a * Math.abs(body.cos * x + body.sin * z) +
  body.b * Math.abs(body.cos * z - body.sin * x);

const separates = (p: Body, q: Body, x: number, z: number) =>
  Math.abs((q.x - p.x) * x + (q.z - p.z) * z) > reach(p, x, z) + reach(q, x, z);

/** 円の中心から箱のいちばん近い点までの距離を、半径と比べる。 */
function circleTouchesBox(circle: Body, box: Body) {
  const dx = circle.x - box.x;
  const dz = circle.z - box.z;
  const u = dx * box.cos + dz * box.sin;
  const v = dz * box.cos - dx * box.sin;
  const outX = u - clamp(u, -box.a, box.a);
  const outZ = v - clamp(v, -box.b, box.b);
  return Math.hypot(outX, outZ) < circle.a;
}

/** 詳細判定。形の組み合わせごとに、専用の計算を使う。 */
function touches(p: Body, q: Body) {
  if (p.circle && q.circle) {
    return Math.hypot(q.x - p.x, q.z - p.z) < p.a + q.a;
  }
  if (p.circle) {
    return circleTouchesBox(p, q);
  }
  if (q.circle) {
    return circleTouchesBox(q, p);
  }
  return !(
    separates(p, q, p.cos, p.sin) ||
    separates(p, q, -p.sin, p.cos) ||
    separates(p, q, q.cos, q.sin) ||
    separates(p, q, -q.sin, q.cos)
  );
}

function createBodies(): Body[] {
  const random = rng(17);
  return Array.from({ length: MAX }, () => {
    const heading = random() * TAU;
    const circle = random() < 0.5;
    const body: Body = {
      circle,
      x: (random() * 2 - 1) * HALF_WIDTH,
      z: (random() * 2 - 1) * HALF_DEPTH,
      vx: Math.cos(heading) * SPEED,
      vz: Math.sin(heading) * SPEED,
      angle: random() * TAU,
      spin: (random() * 2 - 1) * 1.2,
      a: 0.09 + random() * (circle ? 0.07 : 0.11),
      b: 0.05 + random() * 0.05,
      cos: 1,
      sin: 0,
      box: new Box3(),
    };
    fitBox(body);
    return body;
  });
}

function fitBox(body: Body) {
  body.cos = Math.cos(body.angle);
  body.sin = Math.sin(body.angle);
  const halfX = body.circle ? body.a : reach(body, 1, 0);
  const halfZ = body.circle ? body.a : reach(body, 0, 1);
  body.box.min.set(body.x - halfX, 0, body.z - halfZ);
  body.box.max.set(body.x + halfX, 0.1, body.z + halfZ);
}

function moveBody(body: Body, dt: number) {
  body.x += body.vx * dt;
  body.z += body.vz * dt;
  body.angle += body.spin * dt;
  if (Math.abs(body.x) > HALF_WIDTH) {
    body.vx = -Math.sign(body.x) * Math.abs(body.vx);
  }
  if (Math.abs(body.z) > HALF_DEPTH) {
    body.vz = -Math.sign(body.z) * Math.abs(body.vz);
  }
  fitBox(body);
}

/** 物体の番号を、AABB がまたぐマスのすべてに登録した表。 */
function cellsOf(bodies: readonly Body[]) {
  const cells = new Map<number, number[]>();
  for (const [index, { box }] of bodies.entries()) {
    for (let i = Math.floor(box.min.x / CELL); i * CELL <= box.max.x; i++) {
      for (let j = Math.floor(box.min.z / CELL); j * CELL <= box.max.z; j++) {
        const key = i * 1000 + j;
        const list = cells.get(key);
        if (list) {
          list.push(index);
        } else {
          cells.set(key, [index]);
        }
      }
    }
  }
  return cells;
}

/** 一様な格子：AABB がまたぐマスに登録し、同じマスの物体どうしだけを比べる。 */
function byGrid(bodies: readonly Body[]): Broad {
  const result: Broad = { compared: 0, pairs: [], lines: [] };
  const seen = new Set<number>();
  const compare = (i: number, j: number) => {
    const p = bodies[i];
    const q = bodies[j];
    result.compared++;
    // 2 つのマスにまたがる組は、2 回目からは数えない
    if (p && q && p.box.intersectsBox(q.box) && !seen.has(i * MAX + j)) {
      seen.add(i * MAX + j);
      result.pairs.push([i, j]);
    }
  };
  for (const list of cellsOf(bodies).values()) {
    for (const [at, i] of list.entries()) {
      for (const j of list.slice(at + 1)) {
        compare(i, j);
      }
    }
  }
  for (let x = -HALF_WIDTH; x <= HALF_WIDTH; x += CELL) {
    result.lines.push(
      new Vector3(x, 0, -HALF_DEPTH - 0.1),
      new Vector3(x, 0, HALF_DEPTH + 0.1)
    );
  }
  for (let z = -HALF_DEPTH - 0.1; z <= HALF_DEPTH + 0.2; z += CELL) {
    result.lines.push(
      new Vector3(-HALF_WIDTH, 0, z),
      new Vector3(HALF_WIDTH, 0, z)
    );
  }
  return result;
}

/** スイープ・アンド・プルーン：x の範囲が始まる順に並べ、範囲の重なる相手とだけ比べる。 */
function bySweep(bodies: readonly Body[]): Broad {
  const order = [...bodies.keys()].toSorted(
    (i, j) => (bodies[i]?.box.min.x ?? 0) - (bodies[j]?.box.min.x ?? 0)
  );
  const result: Broad = { compared: 0, pairs: [], lines: [] };
  for (const [at, i] of order.entries()) {
    const box = bodies[i]?.box;
    if (!box) {
      continue;
    }
    for (let next = at + 1; next < order.length; next++) {
      const j = order[next] ?? 0;
      const other = bodies[j]?.box;
      if (!other || other.min.x > box.max.x) {
        break;
      }
      result.compared++;
      if (box.intersectsBox(other)) {
        result.pairs.push([i, j]);
      }
    }
    const z = -HALF_DEPTH - 0.28 - (at % LANES) * 0.07;
    result.lines.push(
      new Vector3(box.min.x, 0, z),
      new Vector3(box.max.x, 0, z)
    );
  }
  return result;
}

/** AABB の木：物体ごとに、根からたどって重なる相手を探す。 */
function byTree(bodies: readonly Body[]): Broad {
  const tree = buildBvh(bodies.map((body) => body.box));
  const result: Broad = { compared: 0, pairs: [], lines: [] };
  for (const [i, { box }] of bodies.entries()) {
    // 途中の箱との比較に、葉に入っていた物体との比較を足して数える
    result.compared += queryBvh(tree, box, (j) => {
      if (j <= i) {
        return;
      }
      result.compared++;
      if (bodies[j]?.box.intersectsBox(box)) {
        result.pairs.push([i, j]);
      }
    });
  }
  for (const node of tree.nodes) {
    if (node.depth === SHOWN_LEVEL) {
      const { min, max } = node.box;
      result.lines.push(
        ...floorRect(
          { left: min.x, right: max.x, back: min.z, front: max.z },
          0
        )
      );
    }
  }
  return result;
}

const BROAD_PHASES = {
  grid: byGrid,
  sweep: bySweep,
  tree: byTree,
} as const satisfies Record<
  Exclude<Method, "none">,
  (bodies: readonly Body[]) => Broad
>;

const pairCount = (count: number) => (count * (count - 1)) / 2;

/** すべての組を結ぶ線。頂点は物体の位置だけなので、数万本でも毎フレーム動かせる。 */
function pairWeb(context: DemoContext) {
  const positions = new Float32Array(WEB_BODIES * 3);
  const index: number[] = [];
  for (let j = 1; j < WEB_BODIES; j++) {
    for (let i = 0; i < j; i++) {
      index.push(i, j);
    }
  }
  const geometry = new BufferGeometry();
  const attribute = new BufferAttribute(positions, 3);
  geometry.setAttribute("position", attribute);
  geometry.setIndex(index);
  const material = new LineBasicMaterial({
    color: palette.sky,
    transparent: true,
    depthWrite: false,
  });
  const lines = new LineSegments(geometry, material);
  lines.frustumCulled = false;
  context.scene.add(lines);
  return (bodies: readonly Body[]) => {
    const count = Math.min(WEB_BODIES, bodies.length);
    for (const [at, body] of bodies.slice(0, count).entries()) {
      positions.set([body.x, 0.005, body.z], at * 3);
    }
    attribute.needsUpdate = true;
    geometry.setDrawRange(0, pairCount(count) * 2);
    material.opacity = clamp(9 / count, 0.03, 0.2);
    return lines;
  };
}

const CAPTIONS: Record<Method, string> = {
  none: "どの組にも、円や回転した箱の正確な判定をかける。物体が 2 倍になると、組の数はおよそ 4 倍になる。",
  grid: "平面をマス目に区切り、同じマスに入った物体どうしだけ AABB を比べる。重なった組だけを、正確な判定に回す。",
  sweep:
    "物体の左右の範囲（奥に並ぶ線）を端から順に見て、範囲の重なる相手とだけ AABB を比べる。",
  tree: "物体の AABB を箱の木に入れ、物体ごとに根からたどって、重なる相手を探す。紫の枠は、木の途中の段の箱。",
};

export const demo: DemoModule = {
  alt: "たくさんの円と回転する箱の衝突判定を、大まかに絞る広域判定（ブロードフェーズ）と、残った組だけを正確に調べる詳細判定（ナローフェーズ）に分けるデモ。広域判定なしでは、すべての組を結ぶ線が画面を埋める。格子、スイープ・アンド・プルーン、AABB の木のどれかで絞ると、AABB の重なった組（水色の枠）だけが残り、その中から本当に接触した物体（赤）が見つかる。添えたグラフは、物体の数と、詳細判定にかける組の数の関係。",
  camera: {
    position: [0, 12.2, 4.6],
    target: [0, 0, 0.95],
    fov: 36,
    orbit: false,
  },
  controls: [
    {
      type: "select",
      key: "method",
      label: "広域判定",
      value: "grid",
      options: [
        { value: "none", label: "なし（全部の組）" },
        { value: "grid", label: "一様な格子" },
        { value: "sweep", label: "スイープ・アンド・プルーン" },
        { value: "tree", label: "AABB の木" },
      ],
    },
    {
      type: "range",
      key: "count",
      label: "物体の数",
      min: COUNT_STEP,
      max: MAX,
      step: COUNT_STEP,
      value: 200,
      format: (value) => `${value} 個`,
    },
    {
      type: "toggle",
      key: "structure",
      label: "絞り込みに使う区切りを表示",
      value: true,
      when: { key: "method", is: ["grid", "sweep", "tree"] },
    },
  ],
  legend: [
    { color: palette.coral, label: "接触していた物体" },
    { color: palette.sky, label: "AABB の重なった組（詳細判定にかける）" },
    {
      color: palette.violet,
      label: "絞り込みに使う区切り",
      when: [{ key: "structure", is: [true] }],
    },
  ],
  setup(context) {
    const { scene, params } = context;
    const all = createBodies();
    const circles = new InstancedMesh(
      new CircleGeometry(1, 24).rotateX(-Math.PI / 2),
      new MeshBasicMaterial(),
      MAX
    );
    const boxes = new InstancedMesh(
      new PlaneGeometry(2, 2).rotateX(-Math.PI / 2),
      new MeshBasicMaterial(),
      MAX
    );
    for (const mesh of [circles, boxes]) {
      mesh.frustumCulled = false;
    }
    const outlines = segments([], palette.sky, { width: 1.6 });
    const structure = segments([], palette.violet, {
      width: 1.2,
      opacity: 0.5,
    });
    scene.add(circles, boxes, outlines, structure);
    const drawWeb = pairWeb(context);

    // 広域判定のあとに残る組の数を、物体の数ごとに数えておく
    const remaining = Array.from({ length: MAX / COUNT_STEP + 1 }, (_, step) =>
      step === 0 ? 0 : byGrid(all.slice(0, step * COUNT_STEP)).pairs.length
    );
    const graph = hudGraph(context, {
      title: "詳細判定にかける組（縦：万組、横：物体の数）",
      max: pairCount(MAX) / 10_000,
      xMax: MAX,
      xLabel: `${MAX} 個`,
    });
    graph.setSeries([
      {
        fn: (count) => pairCount(count) / 10_000,
        color: palette.ink,
        label: "広域判定なし",
      },
      {
        fn: (count) =>
          (remaining[Math.round(count / COUNT_STEP)] ?? 0) / 10_000,
        color: palette.sky,
        label: "広域判定あり",
      },
    ]);

    const matrix = new Matrix4();
    const turn = new Quaternion();
    const position = new Vector3();
    const scale = new Vector3();
    const up = new Vector3(0, 1, 0);
    const colors = {
      idle: new Color("#7d899c"),
      candidate: new Color("#a9c4e6"),
      touching: new Color(palette.coral),
    };
    let milliseconds = 0;

    /** 2 段階の判定を行い、結果と、かかった時間を返す。 */
    const detect = (bodies: readonly Body[], method: Method) => {
      const start = performance.now();
      const touching = new Set<number>();
      let contacts = 0;
      const check = (i: number, j: number) => {
        const p = bodies[i];
        const q = bodies[j];
        if (p && q && touches(p, q)) {
          contacts++;
          touching.add(i).add(j);
        }
      };
      let broad: Broad | undefined;
      if (method === "none") {
        for (let i = 0; i < bodies.length; i++) {
          for (let j = i + 1; j < bodies.length; j++) {
            check(i, j);
          }
        }
      } else {
        broad = BROAD_PHASES[method](bodies);
        for (const [i, j] of broad.pairs) {
          check(i, j);
        }
      }
      return { broad, contacts, touching, time: performance.now() - start };
    };

    const drawBodies = (
      bodies: readonly Body[],
      colorOf: (index: number) => Color
    ) => {
      circles.count = 0;
      boxes.count = 0;
      for (const [index, body] of bodies.entries()) {
        const mesh = body.circle ? circles : boxes;
        position.set(body.x, 0.02, body.z);
        turn.setFromAxisAngle(up, body.circle ? 0 : -body.angle);
        scale.set(body.a, 1, body.circle ? body.a : body.b);
        mesh.setMatrixAt(mesh.count, matrix.compose(position, turn, scale));
        mesh.setColorAt(mesh.count, colorOf(index));
        mesh.count++;
      }
      for (const mesh of [circles, boxes]) {
        mesh.instanceMatrix.needsUpdate = true;
        if (mesh.instanceColor) {
          mesh.instanceColor.needsUpdate = true;
        }
      }
    };

    return {
      update({ dt }) {
        const { method: chosen } = params;
        const method: Method =
          chosen === "none" || chosen === "sweep" || chosen === "tree"
            ? chosen
            : "grid";
        const bodies = all.slice(0, Number(params["count"]));
        for (const body of bodies) {
          moveBody(body, dt);
        }
        const { broad, contacts, touching, time } = detect(bodies, method);
        milliseconds += (time - milliseconds) * (milliseconds === 0 ? 1 : 0.08);

        const candidates = new Set(broad?.pairs.flat());
        drawBodies(bodies, (index) => {
          if (touching.has(index)) {
            return colors.touching;
          }
          return candidates.has(index) ? colors.candidate : colors.idle;
        });
        outlines.setPoints(
          [...candidates].flatMap((index) => {
            const { min, max } = bodies[index]?.box ?? new Box3();
            return floorRect(
              { left: min.x, right: max.x, back: min.z, front: max.z },
              0.03
            );
          })
        );
        structure.visible = params["structure"] === true && Boolean(broad);
        structure.setPoints(broad?.lines ?? []);
        drawWeb(bodies).visible = method === "none";
        graph.setMarker(bodies.length);

        const total = pairCount(bodies.length);
        const checked = broad ? broad.pairs.length : total;
        context.readout("全部の組", `${total.toLocaleString("ja-JP")} 組`);
        context.readout(
          "AABB を比べた回数",
          broad ? `${broad.compared.toLocaleString("ja-JP")} 回` : "なし"
        );
        context.readout(
          "詳細判定にかけた組",
          `${checked.toLocaleString("ja-JP")} 組`
        );
        context.readout("接触していた組", `${contacts} 組`);
        context.readout(
          "判定の時間（この端末）",
          `${milliseconds.toFixed(2)} ms`
        );
        context.caption(CAPTIONS[method]);
      },
      change(key) {
        if (key !== "structure") {
          milliseconds = 0;
        }
      },
      dispose() {
        circles.dispose();
        boxes.dispose();
      },
    };
  },
};
