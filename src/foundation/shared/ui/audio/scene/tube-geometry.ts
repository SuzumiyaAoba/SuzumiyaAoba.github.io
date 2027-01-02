import { Vector3 } from "three";
import type { Curve } from "three";
import { adaptiveGeometry, arcSegments, thinLines } from "./curve-detail";
import { createGeometryBuilder } from "./geometry-builder";

type Ring = { center: Vector3; normal: Vector3; binormal: Vector3; u: number };

/** 管の側面を通る 4 本の線を比べ、曲がりの緩い区間の輪切りを省く。 */
function thinRings(rings: readonly Ring[], radius: number) {
  const lines = [1, -1].flatMap((side) =>
    (["normal", "binormal"] as const).map((direction) =>
      rings.map((ring) => {
        const outward = ring[direction].clone().multiplyScalar(side);
        const position = ring.center.clone().addScaledVector(outward, radius);
        return { position, before: outward, after: outward };
      })
    )
  );
  return thinLines(lines, [0, rings.length - 1]).flatMap(
    (index) => rings[index] ?? []
  );
}

/** TubeGeometry と同じ引数を取り、曲がりに合わせて輪切りの間隔を変える。 */
export function tubeGeometry(
  path: Curve<Vector3>,
  tubularSegments = 64,
  radius = 1,
  radialSegments = 8,
  closed = false
) {
  return adaptiveGeometry(() => {
    const frames = path.computeFrenetFrames(tubularSegments, closed);
    const dense = frames.normals.map((normal, index): Ring => {
      const u = index / tubularSegments;
      const binormal = frames.binormals[index] ?? normal;
      return { center: path.getPointAt(u), normal, binormal, u };
    });
    const [first] = dense;
    const last = dense.at(-1);
    if (closed && first && last) {
      // 閉じた管では、始点と同じ向きで終え、継ぎ目の頂点を一致させる。
      last.center = first.center;
      last.normal = first.normal;
      last.binormal = first.binormal;
    }
    const sides = arcSegments(radius, radialSegments);
    const { addVertex, indices, build } = createGeometryBuilder();
    const outward = new Vector3();
    const position = new Vector3();
    for (const [row, ring] of thinRings(dense, radius).entries()) {
      for (let side = 0; side <= sides; side += 1) {
        const angle = (side / sides) * Math.PI * 2;
        outward
          .copy(ring.normal)
          .multiplyScalar(-Math.cos(angle))
          .addScaledVector(ring.binormal, Math.sin(angle));
        position.copy(ring.center).addScaledVector(outward, radius);
        const c = addVertex(position, outward, ring.u, side / sides);
        if (row > 0 && side > 0) {
          const b = c - 1;
          const d = c - sides - 1;
          indices.push(d - 1, b, d, b, c, d);
        }
      }
    }
    return build();
  });
}
