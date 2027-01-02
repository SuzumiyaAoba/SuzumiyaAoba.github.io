import { Vector3 } from "three";
import type { BufferGeometry } from "three";
import { reshapeGeometry } from "./curve-detail";

/** 頂点の位置と法線を書き換える関数。法線の長さは問わない。 */
type Deform = (position: Vector3, normal: Vector3) => void;

/** 平板を曲げる加工。面が曲がるのは y が from から to までの間だけで、その外では平らなまま傾く。 */
export type Bend = { from: number; to: number; deform: Deform };

/** 頂点ごとに位置と法線を書き換える。作り直すときにも同じように曲げる。 */
export function bendGeometry<T extends BufferGeometry>(
  geometry: T,
  deform: Deform
) {
  return reshapeGeometry(geometry, (target) => {
    const positions = target.getAttribute("position");
    const normals = target.getAttribute("normal");
    const position = new Vector3();
    const normal = new Vector3();
    for (let index = 0; index < positions.count; index += 1) {
      position.fromBufferAttribute(positions, index);
      normal.fromBufferAttribute(normals, index);
      deform(position, normal);
      normal.normalize();
      positions.setXYZ(index, position.x, position.y, position.z);
      normals.setXYZ(index, normal.x, normal.y, normal.z);
    }
    target.computeBoundingBox();
    target.computeBoundingSphere();
  });
}
