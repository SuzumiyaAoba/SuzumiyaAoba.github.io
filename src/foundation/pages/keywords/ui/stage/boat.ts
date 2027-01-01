import {
  AdditiveBlending,
  BoxGeometry,
  CircleGeometry,
  Color,
  CylinderGeometry,
  ExtrudeGeometry,
  InstancedMesh,
  Matrix4,
  MeshBasicMaterial,
  Shape,
  Vector3,
} from "three";
import { part, solidProp } from "./flora";
import { clamp, rng } from "./kit";

/** 上から見た船の輪郭。+Y が船首。scale は輪郭の大きさの倍率。 */
function outline(scale: number) {
  const shape = new Shape();
  const at = (x: number, y: number) => [x * scale, y * scale] as const;
  shape.moveTo(...at(-0.24, -0.56));
  shape.lineTo(...at(0.24, -0.56));
  shape.lineTo(...at(0.29, 0.1));
  shape.quadraticCurveTo(...at(0.27, 0.46), ...at(0, 0.72));
  shape.quadraticCurveTo(...at(-0.27, 0.46), ...at(-0.29, 0.1));
  shape.closePath();
  return shape;
}

/** 輪郭を、高さ bottom から top までの板にする。+Z が船首になる。 */
const slab = (scale: number, bottom: number, top: number) =>
  new ExtrudeGeometry(outline(scale), {
    depth: top - bottom,
    bevelEnabled: false,
    curveSegments: 8,
  })
    .rotateX(Math.PI / 2)
    .translate(0, top, 0);

/** 小さな引き船。長さは約 1.3 m で、+Z を向く。喫水線が y = 0。 */
export function tugboat(color: string) {
  const white = "#ece8de";
  const wood = "#a5825a";
  const dark = "#34363b";
  return solidProp([
    part(slab(0.93, -0.12, 0.1), color),
    part(slab(1, 0.1, 0.24), color),
    part(slab(1.05, 0.21, 0.25), white),
    part(slab(0.9, 0.24, 0.262), wood),
    part(new BoxGeometry(0.3, 0.24, 0.34).translate(0, 0.38, -0.02), white),
    part(new BoxGeometry(0.31, 0.09, 0.35).translate(0, 0.42, -0.02), dark),
    part(new BoxGeometry(0.36, 0.045, 0.42).translate(0, 0.52, -0.01), color),
    part(
      new CylinderGeometry(0.05, 0.06, 0.24, 10).translate(0, 0.4, -0.33),
      dark
    ),
  ]);
}

const PUFFS = 90;
/** 泡が消えるまでの時間（秒）と、泡を出す間隔（進んだ距離、m）。 */
const PUFF_SECONDS = 1.9;
const PUFF_SPACING = 0.11;

/** 船の後ろに残る白い泡。毎フレーム advance に、船の位置と向き（長さ 1）を渡す。 */
export function wake() {
  const foam = new InstancedMesh(
    new CircleGeometry(1, 18).rotateX(-Math.PI / 2),
    new MeshBasicMaterial({
      transparent: true,
      blending: AdditiveBlending,
      depthWrite: false,
    }),
    PUFFS
  );
  foam.frustumCulled = false;
  const random = rng(12);
  const puffs = Array.from({ length: PUFFS }, () => ({
    at: new Vector3(),
    age: PUFF_SECONDS,
    strength: 0,
  }));
  const matrix = new Matrix4();
  const tint = new Color();
  const last = new Vector3();
  let cursor = 0;
  let travelled = 0;
  const release = (at: Vector3, heading: Vector3, strength: number) => {
    const puff = puffs[cursor];
    cursor = (cursor + 1) % PUFFS;
    if (puff) {
      const side = (random() - 0.5) * 0.3;
      puff.at.copy(at).addScaledVector(heading, -0.55).setY(0.012);
      puff.at.x -= heading.z * side;
      puff.at.z += heading.x * side;
      puff.age = 0;
      puff.strength = strength;
    }
  };
  const advance = (dt: number, at: Vector3, heading: Vector3) => {
    const moved = last.distanceTo(at);
    last.copy(at);
    travelled += moved;
    const speed = dt > 0 ? moved / dt : 0;
    while (travelled > PUFF_SPACING) {
      travelled -= PUFF_SPACING;
      release(at, heading, clamp(speed / 2.4));
    }
    for (const [index, puff] of puffs.entries()) {
      puff.age += dt;
      const share = clamp(puff.age / PUFF_SECONDS);
      const size = 0.07 + 0.27 * Math.sqrt(share);
      foam.setMatrixAt(
        index,
        matrix.makeScale(size, 1, size).setPosition(puff.at)
      );
      foam.setColorAt(
        index,
        tint
          .setRGB(0.62, 0.8, 0.82)
          .multiplyScalar((1 - share) ** 2 * puff.strength * 0.2)
      );
    }
    foam.instanceMatrix.needsUpdate = true;
    if (foam.instanceColor) {
      foam.instanceColor.needsUpdate = true;
    }
  };
  return Object.assign(foam, { advance });
}
