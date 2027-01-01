import { BufferAttribute, BufferGeometry, Vector3 } from "three";
import type { Vec3 } from "./types";

/** 凸な立体の 1 枚の面。面の外側は normal·x > d の側。inner は、切ってできた面かどうか。 */
type SolidFace = {
  points: Vector3[];
  normal: Vector3;
  d: number;
  inner: boolean;
};
/** 凸な立体。どの面も、外から見て反時計回りに点が並ぶ。 */
export type Solid = SolidFace[];

/** 同じ点とみなす距離。 */
const SAME_POINT = 1e-5;

/** 軸に沿った箱。 */
export function boxSolid(min: Vector3, max: Vector3): Solid {
  const corner = (x: number, y: number, z: number) =>
    new Vector3(x ? max.x : min.x, y ? max.y : min.y, z ? max.z : min.z);
  const face = (normal: Vec3, points: Vector3[]): SolidFace => {
    const direction = new Vector3(...normal);
    return {
      points,
      normal: direction,
      d: direction.dot(points[0] ?? min),
      inner: false,
    };
  };
  return [
    face(
      [0, 0, 1],
      [corner(0, 0, 1), corner(1, 0, 1), corner(1, 1, 1), corner(0, 1, 1)]
    ),
    face(
      [0, 0, -1],
      [corner(1, 0, 0), corner(0, 0, 0), corner(0, 1, 0), corner(1, 1, 0)]
    ),
    face(
      [1, 0, 0],
      [corner(1, 0, 1), corner(1, 0, 0), corner(1, 1, 0), corner(1, 1, 1)]
    ),
    face(
      [-1, 0, 0],
      [corner(0, 0, 0), corner(0, 0, 1), corner(0, 1, 1), corner(0, 1, 0)]
    ),
    face(
      [0, 1, 0],
      [corner(0, 1, 1), corner(1, 1, 1), corner(1, 1, 0), corner(0, 1, 0)]
    ),
    face(
      [0, -1, 0],
      [corner(0, 0, 0), corner(1, 0, 0), corner(1, 0, 1), corner(0, 0, 1)]
    ),
  ];
}

/** 面を平面 n·x = d で切り、n·x ≦ d の側の点を返す。切り口の点は cut にも足す。 */
function cutFace(
  points: readonly Vector3[],
  normal: Vector3,
  d: number,
  cut: Vector3[]
) {
  const kept: Vector3[] = [];
  for (const [index, current] of points.entries()) {
    const next = points[(index + 1) % points.length] ?? current;
    const here = normal.dot(current) - d;
    const there = normal.dot(next) - d;
    if (here <= 0) {
      kept.push(current);
    }
    if (here * there < 0) {
      const point = current.clone().lerp(next, here / (here - there));
      kept.push(point);
      cut.push(point);
    }
  }
  return kept;
}

const addUnique = (points: Vector3[], point: Vector3) => {
  if (!points.some((other) => other.distanceTo(point) < SAME_POINT)) {
    points.push(point);
  }
};

/** 切り口の点を、外（normal の側）から見て反時計回りに並べる。 */
function windCap(cut: readonly Vector3[], normal: Vector3) {
  const points: Vector3[] = [];
  const center = new Vector3();
  for (const point of cut) {
    addUnique(points, point);
  }
  for (const point of points) {
    center.addScaledVector(point, 1 / points.length);
  }
  const u = new Vector3().subVectors(points[0] ?? center, center).normalize();
  const v = new Vector3().crossVectors(normal, u);
  const angle = (point: Vector3) => {
    const arm = point.clone().sub(center);
    return Math.atan2(arm.dot(v), arm.dot(u));
  };
  return points.toSorted((a, b) => angle(a) - angle(b));
}

/** 立体を平面 n·x = d で切り、n·x ≦ d の側を返す。切り口は新しい面でふさぐ。 */
function cutSolid(solid: Solid, normal: Vector3, d: number): Solid {
  const cut: Vector3[] = [];
  const kept: Solid = [];
  for (const face of solid) {
    const points = cutFace(face.points, normal, d, cut);
    if (points.length >= 3) {
      kept.push({ ...face, points });
    }
  }
  const cap = cut.length >= 3 ? windCap(cut, normal) : [];
  if (cap.length >= 3) {
    kept.push({ points: cap, normal: normal.clone(), d, inner: true });
  }
  return kept;
}

/**
 * 立体を、いちばん近い種点ごとの領域（ボロノイ領域）に切り分ける。
 * weight は、距離の 2 乗を軸ごとに何倍に数えるか。小さくした軸の向きに、領域が長くなる。
 */
export function voronoiSplit(
  solid: Solid,
  seeds: readonly Vector3[],
  weight: Vec3 = [1, 1, 1]
): { seed: Vector3; solid: Solid }[] {
  const [wx, wy, wz] = weight;
  const distance = (a: Vector3, b: Vector3) =>
    Math.sqrt(
      wx * (a.x - b.x) ** 2 + wy * (a.y - b.y) ** 2 + wz * (a.z - b.z) ** 2
    );
  const cell = (seed: Vector3) => {
    let region = solid;
    const others = seeds
      .filter((other) => other !== seed)
      .map((other) => ({ other, far: distance(other, seed) }))
      .toSorted((a, b) => a.far - b.far);
    for (const { other, far } of others) {
      let reach = 0;
      for (const { points } of region) {
        for (const point of points) {
          reach = Math.max(reach, distance(point, seed));
        }
      }
      // 領域が中間の面まで届かないなら、それより遠い種点も関係ない
      if (reach < far / 2) {
        break;
      }
      // 2 つの種点から同じ距離にある点の集まり（中間の面）
      const normal = new Vector3(
        wx * (other.x - seed.x),
        wy * (other.y - seed.y),
        wz * (other.z - seed.z)
      );
      const length = normal.length();
      const middle = other.clone().add(seed).multiplyScalar(0.5);
      region = cutSolid(
        region,
        normal.divideScalar(length),
        normal.dot(middle)
      );
    }
    return region;
  };
  return seeds
    .map((seed) => ({ seed, solid: cell(seed) }))
    .filter((piece) => piece.solid.length >= 4);
}

/** 立体の頂点（重複なし）。 */
export function solidVertices(solid: Solid) {
  const vertices: Vector3[] = [];
  for (const { points } of solid) {
    for (const point of points) {
      addUnique(vertices, point);
    }
  }
  return vertices;
}

/** 立体の体積と重心。面を三角形に分け、内側の 1 点と作る四面体を足し合わせる。 */
export function solidMass(solid: Solid, vertices: readonly Vector3[]) {
  const middle = new Vector3();
  for (const point of vertices) {
    middle.addScaledVector(point, 1 / vertices.length);
  }
  let volume = 0;
  const center = new Vector3();
  const a = new Vector3();
  const b = new Vector3();
  const c = new Vector3();
  for (const { points } of solid) {
    for (let index = 1; index + 1 < points.length; index++) {
      a.subVectors(points[0] ?? middle, middle);
      b.subVectors(points[index] ?? middle, middle);
      c.subVectors(points[index + 1] ?? middle, middle);
      const part =
        (a.x * (b.y * c.z - b.z * c.y) +
          a.y * (b.z * c.x - b.x * c.z) +
          a.z * (b.x * c.y - b.y * c.x)) /
        6;
      volume += part;
      center.addScaledVector(a.add(b).add(c), part / 4);
    }
  }
  return {
    volume,
    center: center.divideScalar(volume || 1).add(middle),
  };
}

/** 点が立体の中にあるか。margin の分だけ外側も含める。 */
export const insideSolid = (solid: Solid, point: Vector3, margin = 0) =>
  solid.every(({ normal, d }) => normal.dot(point) <= d + margin);

/**
 * 2 つの立体が、面でくっついているか。
 * 片方の頂点がもう片方の表面に触れている点を集め、3 点以上あれば面どうしの接触とみなす。
 */
export function solidsTouch(
  a: { solid: Solid; vertices: readonly Vector3[] },
  b: { solid: Solid; vertices: readonly Vector3[] }
) {
  const margin = 1e-3;
  const contacts: Vector3[] = [];
  for (const point of a.vertices) {
    if (insideSolid(b.solid, point, margin)) {
      addUnique(contacts, point);
    }
  }
  for (const point of b.vertices) {
    if (insideSolid(a.solid, point, margin)) {
      addUnique(contacts, point);
    }
  }
  return contacts.length >= 3;
}

/** 描画用の形。外側の面を材質 0、切ってできた面を材質 1 に分ける。位置は center からの差。 */
export function solidGeometry(solid: Solid, center: Vector3) {
  const outer: number[] = [];
  const inner: number[] = [];
  for (const { points, inner: isInner } of solid) {
    const target = isInner ? inner : outer;
    for (let index = 1; index + 1 < points.length; index++) {
      for (const point of [points[0], points[index], points[index + 1]]) {
        if (point) {
          target.push(
            point.x - center.x,
            point.y - center.y,
            point.z - center.z
          );
        }
      }
    }
  }
  const geometry = new BufferGeometry();
  geometry.setAttribute(
    "position",
    new BufferAttribute(new Float32Array([...outer, ...inner]), 3)
  );
  geometry.addGroup(0, outer.length / 3, 0);
  geometry.addGroup(outer.length / 3, inner.length / 3, 1);
  geometry.computeVertexNormals();
  return geometry;
}

/** 立体の外側の面のふち（2 点ずつ）。隣と切り分けた線が、表面に見える。 */
export function surfaceEdges(solid: Solid) {
  const edges: Vector3[] = [];
  for (const { points, inner } of solid) {
    if (inner) {
      continue;
    }
    for (const [index, point] of points.entries()) {
      edges.push(point, points[(index + 1) % points.length] ?? point);
    }
  }
  return edges;
}
