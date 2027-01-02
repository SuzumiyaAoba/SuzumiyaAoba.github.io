import { BoxGeometry, Vector3 } from "three";
import { RoundedBoxGeometry } from "three/addons/geometries/RoundedBoxGeometry.js";
import { adaptiveGeometry, currentTolerance, isResolved } from "./curve-detail";
import { createGeometryBuilder } from "./geometry-builder";

// 4 分円を 4 つに分けると、RoundedBoxGeometry の 2 分割と同じ細かさになる。
const finestSegments = 4;
// 4 分円を 1・2・3 個に分けたとき、隅の球面から面が離れる量。半径に対する比で、稜線の丸みより大きい。
const cornerGaps = [0.423, 0.184, 0.09];

type Vertex = { index: number; position: Vector3; normal: Vector3 };

/** 隅の丸みが許容誤差に収まる、4 分円の分割数。 */
function cornerSegmentsOf(radius: number, limit: number) {
  const fitting = cornerGaps.findIndex(
    (gap) => radius * gap <= currentTolerance()
  );
  return fitting === -1 ? limit : Math.min(fitting + 1, limit);
}

/** 球の 8 分の 1。y の極から始め、各段を z 軸側から x 軸側へ並べる。3 辺はどれも等間隔になる。 */
function octant(segments: number) {
  return Array.from({ length: segments + 1 }, (_, row) =>
    Array.from({ length: row + 1 }, (__, step) => {
      const polar = ((row / segments) * Math.PI) / 2;
      const around = row ? ((step / row) * Math.PI) / 2 : 0;
      return new Vector3().setFromSphericalCoords(1, polar, around);
    })
  );
}

/** 三角形を足す。法線の側から見て反時計回りに並べ、つぶれたものは捨てる。 */
function pushTriangle(
  indices: number[],
  corners: readonly (Vertex | undefined)[]
) {
  const [a, b, c] = corners;
  if (!a || !b || !c) {
    return;
  }
  const facing = b.position
    .clone()
    .sub(a.position)
    .cross(c.position.clone().sub(a.position))
    .dot(a.normal.clone().add(b.normal).add(c.normal));
  if (Math.abs(facing) > 1e-12) {
    const [second, third] = facing > 0 ? [b, c] : [c, b];
    indices.push(a.index, second.index, third.index);
  }
}

/**
 * 稜線と隅だけに丸みの頂点を置く箱。平らな面はそれぞれ 2 枚の三角形で済む。
 * UV を持たないので、画像や異方性のある材質には texturedBoxGeometry を使う。
 */
export function roundedBoxGeometry(
  width: number,
  height: number,
  depth: number,
  rounding: number,
  cornerSegments = finestSegments
) {
  const radius = Math.min(rounding, width / 2, height / 2, depth / 2);
  return adaptiveGeometry(() => {
    if (!isResolved(radius)) {
      return new BoxGeometry(width, height, depth).deleteAttribute("uv");
    }
    const segments = cornerSegmentsOf(radius, cornerSegments);
    const { addVertex, indices, build } = createGeometryBuilder();
    const inner = new Vector3(width, height, depth)
      .multiplyScalar(0.5)
      .subScalar(radius);
    const directions = octant(segments);
    const cornerOf = (sign: Vector3) =>
      directions.map((row) =>
        row.map((direction): Vertex => {
          const normal = direction.clone().multiply(sign);
          const position = inner
            .clone()
            .multiply(sign)
            .addScaledVector(normal, radius);
          return { index: addVertex(position, normal), position, normal };
        })
      );
    const corners = [-1, 1].map((x) =>
      [-1, 1].map((y) => [-1, 1].map((z) => cornerOf(new Vector3(x, y, z))))
    );
    const at = (x: number, y: number, z: number, row: number, step: number) =>
      corners[x]?.[y]?.[z]?.[row]?.[step];
    const ends = [0, 1] as const;
    /** 2 つの隅で向かい合う点どうしを、次の点との間の四角形で結ぶ。 */
    const addStrip = (
      pick: (end: number, step: number) => Vertex | undefined,
      length: number
    ) => {
      for (let step = 0; step < length; step += 1) {
        const [near, far] = [pick(0, step + 1), pick(1, step)];
        pushTriangle(indices, [pick(0, step), far, near]);
        pushTriangle(indices, [far, pick(1, step + 1), near]);
      }
    };
    /** 隅の球面を、段ごとの三角形で張る。 */
    const addCorner = (u: number, v: number, w: number) => {
      for (let row = 0; row < segments; row += 1) {
        for (let step = 0; step <= row; step += 1) {
          const a = at(u, v, w, row, step);
          const c = at(u, v, w, row + 1, step + 1);
          pushTriangle(indices, [a, at(u, v, w, row + 1, step), c]);
          pushTriangle(indices, [a, c, at(u, v, w, row, step + 1)]);
        }
      }
    };
    for (const u of ends) {
      for (const v of ends) {
        addStrip((end, step) => at(end, u, v, step, 0), segments);
        addStrip((end, step) => at(u, end, v, segments, step), segments);
        addStrip((end, step) => at(u, v, end, step, step), segments);
        for (const w of ends) {
          addCorner(u, v, w);
        }
      }
      addStrip((end, step) => at(u, end, step, segments, segments), 1);
      addStrip((end, step) => at(end, u, step, 0, 0), 1);
      addStrip((end, step) => at(end, step, u, segments, 0), 1);
    }
    return build();
  });
}

/** 面ごとに UV を持つ箱。 */
export function texturedBoxGeometry(
  width: number,
  height: number,
  depth: number,
  rounding: number
) {
  return adaptiveGeometry(() => {
    if (!isResolved(rounding)) {
      return new BoxGeometry(width, height, depth);
    }
    // RoundedBoxGeometry は、丸みを面の両側へ半分ずつ分ける。
    const segments = Math.ceil(cornerSegmentsOf(rounding, finestSegments) / 2);
    return new RoundedBoxGeometry(width, height, depth, segments, rounding);
  });
}
