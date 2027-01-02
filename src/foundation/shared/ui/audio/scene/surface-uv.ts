import { MeshPhysicalMaterial, Texture } from "three";
import type { BufferGeometry, Material } from "three";
import { reshapeGeometry } from "./curve-detail";

/** 画像か異方性の反射があり、UV を必要とする材質か。 */
export function usesUv(material: Material) {
  const isAnisotropic =
    material instanceof MeshPhysicalMaterial && material.anisotropy > 0;
  return (
    isAnisotropic ||
    Object.values(material).some((value) => value instanceof Texture)
  );
}

/** 画像や異方性の向きを、部品の座標から決める。 */
export function projectUv<T extends BufferGeometry>(
  geometry: T,
  project: (x: number, y: number, z: number) => readonly [number, number]
) {
  return reshapeGeometry(geometry, (target) => {
    const positions = target.getAttribute("position");
    const uvs = target.getAttribute("uv");
    for (let index = 0; index < positions.count; index += 1) {
      const [u, v] = project(
        positions.getX(index),
        positions.getY(index),
        positions.getZ(index)
      );
      uvs.setXY(index, u, v);
    }
  });
}

/** 外形の端から端までを、画像の端から端までに合わせる。 */
export function fitUv<T extends BufferGeometry>(geometry: T) {
  geometry.computeBoundingBox();
  const { boundingBox } = geometry;
  if (!boundingBox) {
    return geometry;
  }
  const { min, max } = boundingBox;
  return projectUv(geometry, (x, y) => [
    (x - min.x) / (max.x - min.x),
    (y - min.y) / (max.y - min.y),
  ]);
}
