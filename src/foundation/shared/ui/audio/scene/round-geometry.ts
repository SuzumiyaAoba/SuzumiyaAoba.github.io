import {
  CylinderGeometry,
  RingGeometry,
  SphereGeometry,
  TorusGeometry,
  Vector3,
} from "three";
import type { Vector2 } from "three";
import { adaptiveGeometry, arcSegments, thinLines } from "./curve-detail";
import { createGeometryBuilder } from "./geometry-builder";
import { cornerAt, isLandmark } from "./outline";

const fullTurn = Math.PI * 2;
// 断面の向きがこれより急に変わる点は、間引きの区切りにする。
const bendCosine = Math.cos(Math.PI / 6);

// 以下の関数は three.js の同名の形状と同じ引数を取り、分割数を必要な数に抑える。

export function cylinderGeometry(
  radiusTop: number,
  radiusBottom: number,
  height: number,
  radialSegments = 32,
  heightSegments = 1,
  openEnded = false
) {
  const radius = Math.max(radiusTop, radiusBottom);
  return adaptiveGeometry(
    () =>
      new CylinderGeometry(
        radiusTop,
        radiusBottom,
        height,
        arcSegments(radius, radialSegments),
        heightSegments,
        openEnded
      )
  );
}

export function circleGeometry(
  radius: number,
  segments = 32,
  segmentsFor = arcSegments
) {
  return adaptiveGeometry(() => {
    const count = segmentsFor(radius, segments);
    const { addVertex, indices, build } = createGeometryBuilder();
    const normal = new Vector3(0, 0, 1);
    for (let segment = 0; segment < count; segment += 1) {
      const angle = (segment / count) * fullTurn;
      const x = Math.cos(angle);
      const y = Math.sin(angle);
      const position = { x: x * radius, y: y * radius, z: 0 };
      addVertex(position, normal, (x + 1) / 2, (y + 1) / 2);
      // 平らな面なので、中心に頂点を置かなくても見た目は変わらない。
      if (segment > 1) {
        indices.push(0, segment - 1, segment);
      }
    }
    return build();
  });
}

export function ringGeometry(
  innerRadius: number,
  outerRadius: number,
  segments = 32
) {
  return adaptiveGeometry(
    () =>
      new RingGeometry(
        innerRadius,
        outerRadius,
        arcSegments(outerRadius, segments)
      )
  );
}

export function torusGeometry(
  radius: number,
  tube: number,
  radialSegments = 12,
  tubularSegments = 48,
  arc = fullTurn
) {
  return adaptiveGeometry(
    () =>
      new TorusGeometry(
        radius,
        tube,
        arcSegments(tube, radialSegments),
        arcSegments(radius + tube, tubularSegments, arc),
        arc
      )
  );
}

export function sphereGeometry(
  radius: number,
  widthSegments = 32,
  heightSegments = 16
) {
  return adaptiveGeometry(
    () =>
      new SphereGeometry(
        radius,
        arcSegments(radius, widthSegments),
        arcSegments(radius, heightSegments, Math.PI)
      )
  );
}

/** 断面の法線を LatheGeometry と同じ規則で決め、形の変わらない点を省く。 */
function thinMeridian(points: readonly Vector2[]) {
  const landmarks: number[] = [];
  const meridian = points.map((point, index) => {
    const previous = points[index - 1] ?? point;
    const next = points[index + 1] ?? point;
    const isEnd = previous === point || next === point;
    if (isEnd || isLandmark(cornerAt(previous, point, next), bendCosine)) {
      landmarks.push(index);
    }
    // 前後の辺を長さに応じてならすと、前後の点を結ぶ線に垂直な向きになる。
    const normal = new Vector3(next.y - previous.y, previous.x - next.x, 0);
    normal.normalize();
    return {
      position: new Vector3(point.x, point.y, 0),
      before: normal,
      after: normal,
      v: index / (points.length - 1),
    };
  });
  return thinLines([meridian], landmarks).flatMap(
    (index) => meridian[index] ?? []
  );
}

/** 断面の上の点や向きを、y 軸のまわりに回す。 */
function turned({ x, y }: Vector3, sin: number, cos: number) {
  return { x: x * sin, y, z: x * cos };
}

/** LatheGeometry と同じく、断面ごとに点を続けて並べる。 */
export function latheGeometry(
  points: readonly Vector2[],
  segments = 12,
  phiStart = 0,
  phiLength = fullTurn
) {
  return adaptiveGeometry(() => {
    const meridian = thinMeridian(points);
    const radius = Math.max(...points.map(({ x }) => x));
    const columns = arcSegments(radius, segments, phiLength);
    const { addVertex, indices, build } = createGeometryBuilder();
    for (let column = 0; column <= columns; column += 1) {
      const phi = phiStart + (column / columns) * phiLength;
      const sin = Math.sin(phi);
      const cos = Math.cos(phi);
      for (const [row, { position, before, v }] of meridian.entries()) {
        const d = addVertex(
          turned(position, sin, cos),
          turned(before, sin, cos),
          column / columns,
          v
        );
        if (column > 0 && row > 0) {
          const c = d - 1;
          const b = d - meridian.length;
          const a = c - meridian.length;
          // 回転軸の上では四角形の 1 辺がつぶれ、三角形 1 枚になる。
          if (meridian[row - 1]?.position.x !== 0) {
            indices.push(a, c, b);
          }
          if (position.x !== 0) {
            indices.push(d, b, c);
          }
        }
      }
    }
    return build();
  });
}
