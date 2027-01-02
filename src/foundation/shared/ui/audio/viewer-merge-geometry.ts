import {
  BufferAttribute,
  BufferGeometry,
  InterleavedBuffer,
  InterleavedBufferAttribute,
  Matrix3,
  Vector3,
} from "three";
import type { Matrix4 } from "three";

/** 結合する形の 1 つ。 */
export type MergedShape = {
  geometry: BufferGeometry;
  /** 結合後の座標への変換。 */
  transform: Matrix4;
  /** 同じ形を並べるときの置き場所。質感の基準になる座標にも反映する。 */
  placement?: Matrix4;
  /** 材質の表の行番号。 */
  row: number;
};

// 符号付き 16 ビットで表せる最大の値。法線の向きの誤差は 0.002° に収まる。
const normalRange = 32_767;
const point = new Vector3();

function vertexCount({ geometry }: MergedShape) {
  return geometry.getAttribute("position").count;
}

/** 位置を変換しながら、1 つの配列へ書き込む。 */
function mergePositions(
  shapes: readonly MergedShape[],
  vertices: number,
  name: string,
  transformOf: (shape: MergedShape) => Matrix4 | undefined
) {
  const merged = new Float32Array(vertices * 3);
  let start = 0;
  for (const shape of shapes) {
    const { array } = shape.geometry.getAttribute(name);
    const transform = transformOf(shape);
    if (transform) {
      for (let index = 0; index < array.length; index += 3) {
        point
          .fromArray(array, index)
          .applyMatrix4(transform)
          .toArray(merged, start + index);
      }
    } else {
      merged.set(array, start);
    }
    start += array.length;
  }
  return new BufferAttribute(merged, 3);
}

/** 法線 3 つと材質の行番号を、1 頂点あたり 8 バイトに詰める。 */
function mergeNormals(shapes: readonly MergedShape[], vertices: number) {
  const merged = new Int16Array(vertices * 4);
  const normalMatrix = new Matrix3();
  let start = 0;
  for (const { geometry, transform, row } of shapes) {
    const { array } = geometry.getAttribute("normal");
    normalMatrix.getNormalMatrix(transform);
    for (let index = 0; index < array.length; index += 3) {
      point
        .fromArray(array, index)
        .applyNormalMatrix(normalMatrix)
        .multiplyScalar(normalRange)
        .round();
      merged[start] = point.x;
      merged[start + 1] = point.y;
      merged[start + 2] = point.z;
      merged[start + 3] = row;
      start += 4;
    }
  }
  const buffer = new InterleavedBuffer(merged, 4);
  return {
    normal: new InterleavedBufferAttribute(buffer, 3, 0, true),
    audioMaterial: new InterleavedBufferAttribute(buffer, 1, 3),
  };
}

function mergeValues(
  shapes: readonly MergedShape[],
  vertices: number,
  name: string
) {
  const itemSize = shapes[0]?.geometry.getAttribute(name).itemSize ?? 1;
  const merged = new Float32Array(vertices * itemSize);
  let start = 0;
  for (const { geometry } of shapes) {
    const { array } = geometry.getAttribute(name);
    merged.set(array, start);
    start += array.length;
  }
  return new BufferAttribute(merged, itemSize);
}

/** 索引のない部品には順番どおりの番号を振り、索引のある部品と一緒に描く。 */
function mergeIndex(shapes: readonly MergedShape[], vertices: number) {
  const length = shapes.reduce(
    (sum, shape) => sum + (shape.geometry.index?.count ?? vertexCount(shape)),
    0
  );
  // WebGL の固定プリミティブリスタート値 0xffff は頂点番号に使わない。
  const merged =
    vertices <= 65_535 ? new Uint16Array(length) : new Uint32Array(length);
  let start = 0;
  let firstVertex = 0;
  for (const shape of shapes) {
    const source = shape.geometry.index?.array;
    const count = vertexCount(shape);
    const size = source?.length ?? count;
    for (let offset = 0; offset < size; offset += 1) {
      merged[start + offset] = firstVertex + (source?.[offset] ?? offset);
    }
    start += size;
    firstVertex += count;
  }
  return new BufferAttribute(merged, 1);
}

/** 部品の形を 1 つにまとめ、位置と法線には部品の変換を焼き込む。 */
export function mergeShapes(
  shapes: readonly MergedShape[],
  attributes: readonly string[]
) {
  const vertices = shapes.reduce((sum, shape) => sum + vertexCount(shape), 0);
  const merged = new BufferGeometry();
  for (const name of attributes) {
    if (name === "position") {
      merged.setAttribute(
        name,
        mergePositions(shapes, vertices, name, ({ transform }) => transform)
      );
    } else if (name === "audioOriginalPosition") {
      merged.setAttribute(
        name,
        mergePositions(shapes, vertices, name, ({ placement }) => placement)
      );
    } else if (name === "normal") {
      const { normal, audioMaterial } = mergeNormals(shapes, vertices);
      merged.setAttribute(name, normal);
      merged.setAttribute("audioMaterial", audioMaterial);
    } else {
      merged.setAttribute(name, mergeValues(shapes, vertices, name));
    }
  }
  merged.setIndex(mergeIndex(shapes, vertices));
  merged.computeBoundingBox();
  merged.computeBoundingSphere();
  return merged;
}
