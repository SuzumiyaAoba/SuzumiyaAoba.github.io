/** 2 次元の点（x, y）。 */
export type Point2 = { x: number; y: number };
export type Triangle = [number, number, number];
export type Circle = { x: number; y: number; r: number };

/** 3 点を通る円（外接円）。3 点が一直線に近いときは半径が非常に大きくなる。 */
export function circumcircle(a: Point2, b: Point2, c: Point2): Circle {
  const d = 2 * (a.x * (b.y - c.y) + b.x * (c.y - a.y) + c.x * (a.y - b.y));
  if (Math.abs(d) < 1e-12) {
    return { x: (a.x + b.x + c.x) / 3, y: (a.y + b.y + c.y) / 3, r: 1e9 };
  }
  const a2 = a.x * a.x + a.y * a.y;
  const b2 = b.x * b.x + b.y * b.y;
  const c2 = c.x * c.x + c.y * c.y;
  const x = (a2 * (b.y - c.y) + b2 * (c.y - a.y) + c2 * (a.y - b.y)) / d;
  const y = (a2 * (c.x - b.x) + b2 * (a.x - c.x) + c2 * (b.x - a.x)) / d;
  return { x, y, r: Math.hypot(a.x - x, a.y - y) };
}

/**
 * 全体を囲む三角形の大きさ（点の広がりの何倍か）。
 * 小さいと、その頂点が外周の近くの外接円に入り、外周の三角形が欠ける。
 */
const SUPER_SCALE = 1000;

/** 1 点を追加したときの様子（アニメーション用）。 */
export type InsertStep = {
  point: number;
  /** 外接円の中に新しい点が入ってしまった三角形（取り除く）。 */
  bad: Triangle[];
  /** 取り除いた穴のふち（新しい点とつなぐ辺）。 */
  boundary: [number, number][];
  /** 追加後の三角形（外側の大きな三角形を含む）。 */
  after: Triangle[];
};

/**
 * ボウヤー・ワトソン法：点を 1 つずつ追加し、外接円に新しい点を含む三角形を取り除いて、
 * できた穴のふちと新しい点をつなぎ直す。最初は全部の点を囲む大きな三角形から始める。
 * 返す三角形の頂点番号は points の番号（大きな三角形の頂点は points.length 以降）。
 */
export function delaunaySteps(points: readonly Point2[]) {
  let minX = Number.POSITIVE_INFINITY;
  let minY = Number.POSITIVE_INFINITY;
  let maxX = Number.NEGATIVE_INFINITY;
  let maxY = Number.NEGATIVE_INFINITY;
  for (const point of points) {
    minX = Math.min(minX, point.x);
    minY = Math.min(minY, point.y);
    maxX = Math.max(maxX, point.x);
    maxY = Math.max(maxY, point.y);
  }
  const size = Math.max(maxX - minX, maxY - minY, 1) * SUPER_SCALE;
  const cx = (minX + maxX) / 2;
  const cy = (minY + maxY) / 2;
  const all: Point2[] = [
    ...points,
    { x: cx - size, y: cy - size },
    { x: cx + size, y: cy - size },
    { x: cx, y: cy + size },
  ];
  const n = points.length;
  let triangles: { t: Triangle; circle: Circle }[] = [];
  const at = (index: number): Point2 => all[index] ?? { x: 0, y: 0 };
  const make = (t: Triangle) => ({
    t,
    circle: circumcircle(at(t[0]), at(t[1]), at(t[2])),
  });
  triangles.push(make([n, n + 1, n + 2]));
  const steps: InsertStep[] = [];
  for (let index = 0; index < n; index++) {
    const p = all[index];
    if (!p) {
      continue;
    }
    const bad: typeof triangles = [];
    const keep: typeof triangles = [];
    findCavityTriangles(triangles, p, bad, keep);
    // 取り除いた三角形の辺のうち、ほかの取り除いた三角形と共有していない辺が穴のふち
    const edgeCount = new Map<string, [number, number]>();
    const counts = new Map<string, number>();
    countCavityEdges(bad, counts, edgeCount);
    const boundary: [number, number][] = [];
    for (const [key, edge] of edgeCount) {
      if (counts.get(key) === 1) {
        boundary.push(edge);
      }
    }
    for (const [a, b] of boundary) {
      keep.push(make([a, b, index]));
    }
    triangles = keep;
    steps.push({
      point: index,
      bad: bad.map(({ t }) => t),
      boundary,
      after: triangles.map(({ t }) => t),
    });
  }
  const final = triangles
    .map(({ t }) => t)
    .filter((t) => t[0] < n && t[1] < n && t[2] < n);
  return { steps, triangles: final, all };
}

function findCavityTriangles(
  triangles: { t: Triangle; circle: Circle }[],
  p: Point2,
  bad: { t: Triangle; circle: Circle }[],
  keep: { t: Triangle; circle: Circle }[]
) {
  for (const triangle of triangles) {
    const { circle } = triangle;
    if (
      (p.x - circle.x) ** 2 + (p.y - circle.y) ** 2 <
      circle.r * circle.r * (1 - 1e-9)
    ) {
      bad.push(triangle);
    } else {
      keep.push(triangle);
    }
  }
}

function countCavityEdges(
  bad: { t: Triangle; circle: Circle }[],
  counts: Map<string, number>,
  edgeCount: Map<string, [number, number]>
) {
  for (const { t } of bad) {
    for (const [a, b] of [
      [t[0], t[1]],
      [t[1], t[2]],
      [t[2], t[0]],
    ] as const) {
      const key = a < b ? `${a},${b}` : `${b},${a}`;
      counts.set(key, (counts.get(key) ?? 0) + 1);
      edgeCount.set(key, [a, b]);
    }
  }
}

/** 三角形の辺（重複なし）。 */
export function uniqueEdges(triangles: readonly Triangle[]) {
  const edges = new Map<string, [number, number]>();
  for (const t of triangles) {
    for (const [a, b] of [
      [t[0], t[1]],
      [t[1], t[2]],
      [t[2], t[0]],
    ] as const) {
      const key = a < b ? `${a},${b}` : `${b},${a}`;
      edges.set(key, a < b ? [a, b] : [b, a]);
    }
  }
  return [...edges.values()];
}

/** クラスカル法の最小全域木（辺の長さが短い順に、輪ができない辺だけ採用する）。 */
export function minimumSpanningTree(
  points: readonly Point2[],
  edges: readonly [number, number][]
) {
  const parent = points.map((_, index) => index);
  const find = (value: number): number => {
    let root = value;
    while (parent[root] !== root) {
      root = parent[root] ?? root;
    }
    parent[value] = root;
    return root;
  };
  const length = ([a, b]: [number, number]) => {
    const pa = points[a];
    const pb = points[b];
    return pa && pb ? Math.hypot(pa.x - pb.x, pa.y - pb.y) : 0;
  };
  const sorted = edges.toSorted((e1, e2) => length(e1) - length(e2));
  const tree: [number, number][] = [];
  const rest: [number, number][] = [];
  for (const edge of sorted) {
    const ra = find(edge[0]);
    const rb = find(edge[1]);
    if (ra === rb) {
      rest.push(edge);
    } else {
      parent[ra] = rb;
      tree.push(edge);
    }
  }
  return { tree, rest };
}

/** 三角形の最小の内角（度）。 */
export function minimumAngle(
  points: readonly Point2[],
  triangles: readonly Triangle[]
) {
  let smallest = 180;
  for (const t of triangles) {
    for (let corner = 0; corner < 3; corner++) {
      const p = points[t[corner] ?? 0];
      const q = points[t[(corner + 1) % 3] ?? 0];
      const r = points[t[(corner + 2) % 3] ?? 0];
      if (!p || !q || !r) {
        continue;
      }
      const ux = q.x - p.x;
      const uy = q.y - p.y;
      const vx = r.x - p.x;
      const vy = r.y - p.y;
      const angle = Math.acos(
        Math.max(
          -1,
          Math.min(
            1,
            (ux * vx + uy * vy) / (Math.hypot(ux, uy) * Math.hypot(vx, vy) || 1)
          )
        )
      );
      smallest = Math.min(smallest, (angle * 180) / Math.PI);
    }
  }
  return smallest;
}

/** 三角形 pqr の面積の 2 倍。p → q → r が反時計回りなら正。 */
const turn = (p: Point2, q: Point2, r: Point2) =>
  (q.x - p.x) * (r.y - p.y) - (q.y - p.y) * (r.x - p.x);

/**
 * 折れ線の右の端から、新しい点 index に見える辺を順に外して三角形にし、最後に点をつなぐ。
 * side は、外周の下側の折れ線なら 1、上側なら -1。
 */
function joinToChain(
  at: (index: number) => Point2,
  chain: number[],
  side: number,
  index: number
): Triangle[] {
  const made: Triangle[] = [];
  for (;;) {
    const a = chain.at(-2);
    const b = chain.at(-1);
    if (a === undefined || b === undefined) {
      break;
    }
    // side が 1 の下側の折れ線は、右へ曲がる角の辺が、新しい点から見える
    if (turn(at(a), at(b), at(index)) * side >= 0) {
      break;
    }
    made.push(side > 0 ? [a, index, b] : [a, b, index]);
    chain.pop();
  }
  chain.push(index);
  return made;
}

/**
 * 点を左から順に加え、そこから見える外周の辺とつなぐだけの三角形分割（比較用）。
 * 外周を上側と下側の折れ線で持ち、新しい点から見える辺を、右の端から順に三角形にして外す。
 */
export function sweepTriangulation(points: readonly Point2[]): Triangle[] {
  const at = (index: number): Point2 => points[index] ?? { x: 0, y: 0 };
  const order = [...points.keys()].toSorted(
    (a, b) => at(a).x - at(b).x || at(a).y - at(b).y
  );
  const triangles: Triangle[] = [];
  const chains = [
    { side: 1, chain: [] as number[] },
    { side: -1, chain: [] as number[] },
  ];
  for (const index of order) {
    for (const { side, chain } of chains) {
      triangles.push(...joinToChain(at, chain, side, index));
    }
  }
  return triangles;
}

/** 反時計回りの三角形 abc の外接円に、p が入っているほど大きな正の値。 */
function insideCircle(a: Point2, b: Point2, c: Point2, p: Point2) {
  const ax = a.x - p.x;
  const ay = a.y - p.y;
  const bx = b.x - p.x;
  const by = b.y - p.y;
  const cx = c.x - p.x;
  const cy = c.y - p.y;
  return (
    (ax * ax + ay * ay) * (bx * cy - cx * by) -
    (bx * bx + by * by) * (ax * cy - cx * ay) +
    (cx * cx + cy * cy) * (ax * by - bx * ay)
  );
}

/**
 * 隣り合う 2 つの三角形の一方の外接円に、もう一方の頂点が入っている辺を 1 本探し、
 * 四角形のもう一方の対角線へつなぎ替える。条件を破っている度合いがいちばん大きい辺を選ぶ。
 * なければ null（ドロネー分割になっている）。三角形はすべて反時計回りで渡す。
 */
export function flipWorstEdge(
  points: readonly Point2[],
  triangles: readonly Triangle[]
): { triangles: Triangle[]; edge: [number, number] } | null {
  const at = (index: number): Point2 => points[index] ?? { x: 0, y: 0 };
  // 向きつきの辺から、その辺を持つ三角形の番号と、向かいの頂点を引く
  const owners = new Map<string, { index: number; apex: number }>();
  for (const [index, [a, b, c]] of triangles.entries()) {
    owners.set(`${a},${b}`, { index, apex: c });
    owners.set(`${b},${c}`, { index, apex: a });
    owners.set(`${c},${a}`, { index, apex: b });
  }
  let worst = 1e-7;
  let found: { a: number; b: number; near: number; far: number } | null = null;
  for (const [key, { apex }] of owners) {
    const [a = 0, b = 0] = key.split(",").map(Number);
    const other = owners.get(`${b},${a}`);
    if (other && a < b) {
      const amount = insideCircle(at(a), at(b), at(apex), at(other.apex));
      if (amount > worst) {
        worst = amount;
        found = { a, b, near: apex, far: other.apex };
      }
    }
  }
  if (!found) {
    return null;
  }
  const { a, b, near, far } = found;
  const removed = new Set([
    owners.get(`${a},${b}`)?.index,
    owners.get(`${b},${a}`)?.index,
  ]);
  return {
    triangles: [
      ...triangles.filter((_, index) => !removed.has(index)),
      [near, a, far],
      [far, b, near],
    ],
    edge: [near, far],
  };
}

/** 三角形ごとの、外接円の中に入っているほかの点の番号。 */
export function crowdOf(points: readonly Point2[], triangle: Triangle) {
  const [a, b, c] = triangle.map((index) => points[index] ?? { x: 0, y: 0 });
  if (!a || !b || !c) {
    return [];
  }
  const { x, y, r } = circumcircle(a, b, c);
  return [...points.keys()].filter((index) => {
    const point = points[index];
    return (
      point !== undefined &&
      !triangle.includes(index) &&
      Math.hypot(point.x - x, point.y - y) < r - 1e-6
    );
  });
}
