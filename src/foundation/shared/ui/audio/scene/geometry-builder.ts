import { BufferGeometry, Float32BufferAttribute, Vector3 } from "three";

type Point = { x: number; y: number; z: number };

/** 頂点と三角形を順に足して、索引付きの形状を作る。 */
export function createGeometryBuilder() {
  const positions: number[] = [];
  const normals: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];
  /** 頂点を足し、その番号を返す。 */
  const addVertex = (
    position: Point,
    normal: Point,
    u?: number,
    v?: number
  ) => {
    positions.push(position.x, position.y, position.z);
    normals.push(normal.x, normal.y, normal.z);
    if (u !== undefined && v !== undefined) {
      uvs.push(u, v);
    }
    return positions.length / 3 - 1;
  };
  const build = () => {
    const geometry = new BufferGeometry();
    geometry.setIndex(indices);
    geometry.setAttribute("position", new Float32BufferAttribute(positions, 3));
    geometry.setAttribute("normal", new Float32BufferAttribute(normals, 3));
    if (uvs.length > 0) {
      geometry.setAttribute("uv", new Float32BufferAttribute(uvs, 2));
    }
    return geometry;
  };
  return { indices, addVertex, build };
}

export type GeometryBuilder = ReturnType<typeof createGeometryBuilder>;

/** 鏡像にした形状の表裏を元へ戻す。 */
export function flipWinding(geometry: BufferGeometry) {
  const { index } = geometry;
  if (!index) {
    return geometry;
  }
  for (let first = 0; first < index.count; first += 3) {
    const second = index.getX(first + 1);
    index.setX(first + 1, index.getX(first + 2));
    index.setX(first + 2, second);
  }
  return geometry;
}

/** 重心が条件に当てはまる三角形を取り除き、穴を開ける。 */
export function cutTriangles(
  geometry: BufferGeometry,
  isInside: (center: Vector3) => boolean
) {
  const { index } = geometry;
  if (!index) {
    return geometry;
  }
  const positions = geometry.getAttribute("position");
  const center = new Vector3();
  const corner = new Vector3();
  const kept: number[] = [];
  for (let first = 0; first < index.count; first += 3) {
    const triangle = [0, 1, 2].map((offset) => index.getX(first + offset));
    center.setScalar(0);
    for (const vertex of triangle) {
      center.add(corner.fromBufferAttribute(positions, vertex));
    }
    if (!isInside(center.divideScalar(3))) {
      kept.push(...triangle);
    }
  }
  geometry.setIndex(kept);
  return geometry;
}
