import { length3 } from "./numeric";

/** 面の並び（頂点番号の輪。外から見て反時計回り）と、とがった辺。 */
export type PolyMesh = {
  count: number;
  faces: readonly (readonly number[])[];
  /** とがらせる辺の、両端の頂点番号。 */
  creases: readonly (readonly [number, number])[];
};

/** 新しい頂点ごとの、元の頂点に掛ける重みの表。頂点 i の分は starts[i] から starts[i + 1] の手前まで。 */
export type Stencil = {
  starts: Uint32Array;
  sources: Uint32Array;
  weights: Float32Array;
};

/** 1 回の細分割の結果。 */
export type Refined = { mesh: PolyMesh; stencil: Stencil };

type Row = Map<number, number>;
const addTo = (row: Row, source: number, weight: number) =>
  row.set(source, (row.get(source) ?? 0) + weight);

function pack(rows: readonly Row[]): Stencil {
  const starts = new Uint32Array(rows.length + 1);
  const sources: number[] = [];
  const weights: number[] = [];
  for (const [index, row] of rows.entries()) {
    for (const [source, weight] of row) {
      sources.push(source);
      weights.push(weight);
    }
    starts[index + 1] = sources.length;
  }
  return {
    starts,
    sources: new Uint32Array(sources),
    weights: new Float32Array(weights),
  };
}

type Edge = { a: number; b: number; faces: number[]; sharp: boolean };

/** 辺ごとに、両端の頂点、両側の面、とがっているかをまとめる。片側にしか面がない縁も、とがった辺として扱う。 */
function collectEdges(
  { count, faces, creases }: PolyMesh,
  useCreases: boolean
) {
  const keyOf = (a: number, b: number) =>
    Math.min(a, b) * count + Math.max(a, b);
  const edges = new Map<number, Edge>();
  for (const [index, face] of faces.entries()) {
    for (const [corner, a] of face.entries()) {
      const b = face[(corner + 1) % face.length] ?? a;
      const known = edges.get(keyOf(a, b));
      if (known) {
        known.faces.push(index);
      } else {
        edges.set(keyOf(a, b), { a, b, faces: [index], sharp: false });
      }
    }
  }
  const marked = new Set(
    useCreases ? creases.map(([a, b]) => keyOf(a, b)) : []
  );
  for (const [key, edge] of edges) {
    edge.sharp = marked.has(key) || edge.faces.length < 2;
  }
  return { edges, keyOf };
}

/** 面の頂点の平均を、重みの表に share の割合で足す。 */
function addFacePoint(row: Row, face: readonly number[], share: number) {
  for (const vertex of face) {
    addTo(row, vertex, share / face.length);
  }
}

/** 辺の上に置く点。とがった辺では中点、ほかでは両端と両側の面点の平均。 */
function edgeRow({ faces }: PolyMesh, edge: Edge, smooth: boolean) {
  const row: Row = new Map();
  const isPlain = !smooth || edge.sharp;
  const share = isPlain ? 0.5 : 0.25;
  addTo(row, edge.a, share);
  addTo(row, edge.b, share);
  if (!isPlain) {
    for (const face of edge.faces) {
      addFacePoint(row, faces[face] ?? [], 0.25);
    }
  }
  return row;
}

/** 元の頂点の、新しい位置。 */
function vertexRow(
  { faces }: PolyMesh,
  vertex: number,
  around: { faces: readonly number[]; edges: readonly Edge[] },
  smooth: boolean
) {
  const row: Row = new Map();
  const sharp = around.edges.filter((edge) => edge.sharp);
  const other = ({ a, b }: Edge) => (a === vertex ? b : a);
  if (!smooth || sharp.length > 2) {
    addTo(row, vertex, 1);
    return row;
  }
  if (sharp.length === 2) {
    // とがった辺の途中では、辺に沿った隣とだけ混ぜる
    addTo(row, vertex, 6 / 8);
    for (const edge of sharp) {
      addTo(row, other(edge), 1 / 8);
    }
    return row;
  }
  // (Q + 2R + (n − 3)P) / n。Q は周りの面点の平均、R は周りの辺の中点の平均
  const n = around.edges.length;
  addTo(row, vertex, (n - 3) / n);
  for (const face of around.faces) {
    addFacePoint(row, faces[face] ?? [], 1 / (n * n));
  }
  for (const edge of around.edges) {
    addTo(row, vertex, 1 / (n * n));
    addTo(row, other(edge), 1 / (n * n));
  }
  return row;
}

/**
 * カトマル・クラーク細分割を 1 回行う。
 * 新しい頂点は、面点、辺点、元の頂点の順に並べる。位置ではなく重みの表を返すので、
 * 制御点を動かしたときは、表を使って位置だけを計算し直せばよい。
 */
export function refine(
  mesh: PolyMesh,
  options: { smooth: boolean; useCreases: boolean }
): Refined {
  const { count, faces, creases } = mesh;
  const { edges, keyOf } = collectEdges(mesh, options.useCreases);
  const rows: Row[] = faces.map((face) => {
    const row: Row = new Map();
    addFacePoint(row, face, 1);
    return row;
  });
  const edgePoint = new Map<number, number>();
  const around = Array.from({ length: count }, () => ({
    faces: [] as number[],
    edges: [] as Edge[],
  }));
  for (const [key, edge] of edges) {
    edgePoint.set(key, rows.length);
    rows.push(edgeRow(mesh, edge, options.smooth));
    around[edge.a]?.edges.push(edge);
    around[edge.b]?.edges.push(edge);
  }
  for (const [index, face] of faces.entries()) {
    for (const vertex of face) {
      around[vertex]?.faces.push(index);
    }
  }
  const first = rows.length;
  for (const [vertex, near] of around.entries()) {
    rows.push(vertexRow(mesh, vertex, near, options.smooth));
  }
  const middle = (a: number, b: number) => edgePoint.get(keyOf(a, b)) ?? 0;
  return {
    stencil: pack(rows),
    mesh: {
      count: rows.length,
      // 角ごとに、元の頂点、次の辺の点、面点、前の辺の点で四角形を作る
      faces: faces.flatMap((face, index) =>
        face.map((vertex, corner) => {
          const next = face[(corner + 1) % face.length] ?? vertex;
          const previous = face.at(corner - 1) ?? vertex;
          return [
            first + vertex,
            middle(vertex, next),
            index,
            middle(previous, vertex),
          ];
        })
      ),
      creases: creases.flatMap(([a, b]): [number, number][] => [
        [first + a, middle(a, b)],
        [middle(a, b), first + b],
      ]),
    },
  };
}

/** 重みの表を使って、細分割後の頂点の位置を求める。 */
export function applyStencil(
  { starts, sources, weights }: Stencil,
  positions: Float32Array
) {
  const out = new Float32Array((starts.length - 1) * 3);
  for (let vertex = 0; vertex + 1 < starts.length; vertex++) {
    let x = 0;
    let y = 0;
    let z = 0;
    const end = starts[vertex + 1] ?? 0;
    for (let n = starts[vertex] ?? 0; n < end; n++) {
      const weight = weights[n] ?? 0;
      const at = (sources[n] ?? 0) * 3;
      x += (positions[at] ?? 0) * weight;
      y += (positions[at + 1] ?? 0) * weight;
      z += (positions[at + 2] ?? 0) * weight;
    }
    out[vertex * 3] = x;
    out[vertex * 3 + 1] = y;
    out[vertex * 3 + 2] = z;
  }
  return out;
}

/**
 * 頂点の法線を normals に書く。
 * 面ごとに、対角線どうしの外積（長さは面積に比例する）を、すべての角に足してから長さをそろえる。
 * 角が 5 つ以上ある面は、最初の 4 つの角で向きを決める。
 */
export function smoothNormals(
  { faces }: PolyMesh,
  positions: Float32Array,
  normals: Float32Array
) {
  normals.fill(0);
  const between = (from: number, to: number, axis: number) =>
    (positions[to * 3 + axis] ?? 0) - (positions[from * 3 + axis] ?? 0);
  for (const face of faces) {
    const [a = 0, b = 0, c = 0, d = a] = face;
    const [px, py, pz] = [between(a, c, 0), between(a, c, 1), between(a, c, 2)];
    const [qx, qy, qz] = [between(b, d, 0), between(b, d, 1), between(b, d, 2)];
    for (const vertex of face) {
      const at = vertex * 3;
      normals[at] = (normals[at] ?? 0) + py * qz - pz * qy;
      normals[at + 1] = (normals[at + 1] ?? 0) + pz * qx - px * qz;
      normals[at + 2] = (normals[at + 2] ?? 0) + px * qy - py * qx;
    }
  }
  for (let at = 0; at < normals.length; at += 3) {
    const [x = 0, y = 0, z = 0] = [
      normals[at],
      normals[at + 1],
      normals[at + 2],
    ];
    const length = length3(x, y, z) || 1;
    normals[at] = x / length;
    normals[at + 1] = y / length;
    normals[at + 2] = z / length;
  }
}

/**
 * 無限にくり返したときの曲面までの、頂点の距離の最大。
 * 四角形だけのメッシュで、とがった辺を使わないときに限る。つながる辺が n 本の頂点の行き先は
 * (n²P + 4ΣE + ΣF) / (n(n + 5))。E は隣の頂点、F は面の向かいの頂点。
 */
export function gapToLimit(
  { count, faces }: PolyMesh,
  positions: Float32Array
) {
  const degree = new Uint32Array(count);
  const sums = new Float32Array(count * 3);
  for (const face of faces) {
    for (let corner = 0; corner < 4; corner++) {
      const vertex = face[corner] ?? 0;
      const next = face[(corner + 1) % 4] ?? 0;
      const across = face[(corner + 2) % 4] ?? 0;
      const previous = face[(corner + 3) % 4] ?? 0;
      degree[vertex] = (degree[vertex] ?? 0) + 1;
      for (let axis = 0; axis < 3; axis++) {
        // 隣の頂点は両側の面から 2 度数えるので、4 ではなく 2 を掛ける
        sums[vertex * 3 + axis] =
          (sums[vertex * 3 + axis] ?? 0) +
          2 * (positions[next * 3 + axis] ?? 0) +
          2 * (positions[previous * 3 + axis] ?? 0) +
          (positions[across * 3 + axis] ?? 0);
      }
    }
  }
  let largest = 0;
  for (const [vertex, n] of degree.entries()) {
    let gap = 0;
    for (let axis = 0; axis < 3; axis++) {
      const here = positions[vertex * 3 + axis] ?? 0;
      const goal =
        (n * n * here + (sums[vertex * 3 + axis] ?? 0)) / (n * (n + 5));
      gap += (goal - here) ** 2;
    }
    largest = Math.max(largest, Math.sqrt(gap));
  }
  return largest;
}
