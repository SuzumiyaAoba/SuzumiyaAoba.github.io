import {
  Color,
  ConeGeometry,
  CylinderGeometry,
  InstancedMesh,
  Matrix4,
  Quaternion,
  SphereGeometry,
  Vector3,
} from "three";
import type { BufferGeometry, ColorRepresentation } from "three";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
import { part } from "./flora";
import { palette, standard } from "./kit";

const forward = new Vector3(0, 0, 1);

/** 進行方向（+Z）へ尖った、群れや敵を表す小さな矢じり形。 */
export function arrowheadGeometry(length = 0.36, width = 0.14): BufferGeometry {
  const geometry = new ConeGeometry(width, length, 4);
  geometry.rotateX(Math.PI / 2);
  geometry.scale(1, 0.45, 1);
  return geometry;
}

/**
 * 多数のエージェントをまとめて描く。
 * set(index, position, velocity) で位置と向きを更新し、commit() で反映する。
 */
export function crowd(
  count: number,
  color: ColorRepresentation,
  options: { geometry?: BufferGeometry; emissive?: number } = {}
) {
  const mesh = new InstancedMesh(
    options.geometry ?? arrowheadGeometry(),
    standard(color, { roughness: 0.45, emissive: options.emissive ?? 0.15 }),
    count
  );
  mesh.castShadow = true;
  mesh.frustumCulled = false;
  const matrix = new Matrix4();
  // 止まったときに、最後に進んだ向きのままでいられるように、1 体ずつ覚えておく
  const rotations = Array.from({ length: count }, () => new Quaternion());
  const direction = new Vector3();
  const unit = new Vector3(1, 1, 1);
  const tint = new Color();
  const set = (
    index: number,
    position: Vector3,
    velocity: Vector3,
    scale = 1
  ) => {
    const rotation = rotations[index];
    if (!rotation) {
      return;
    }
    if (velocity.lengthSq() > 1e-8) {
      direction.copy(velocity).normalize();
      rotation.setFromUnitVectors(forward, direction);
    }
    matrix.compose(position, rotation, unit.setScalar(scale));
    mesh.setMatrixAt(index, matrix);
  };
  const paint = (index: number, value: ColorRepresentation) => {
    mesh.setColorAt(index, tint.set(value));
  };
  const commit = () => {
    mesh.instanceMatrix.needsUpdate = true;
    if (mesh.instanceColor) {
      mesh.instanceColor.needsUpdate = true;
    }
  };
  return Object.assign(mesh, { set, paint, commit });
}

/**
 * ボードゲームの駒のような形の人の群れ。足元が原点で、高さは約 0.46。
 * set の向きは進む方向（水平成分だけを使う）で、体の色は paint で変えられる。
 */
export function pawns(count: number, color: ColorRepresentation) {
  const pieces = [
    part(
      new CylinderGeometry(0.075, 0.13, 0.3, 14).translate(0, 0.15, 0),
      "#fff"
    ),
    part(new SphereGeometry(0.095, 14, 10).translate(0, 0.365, 0), "#fff"),
    // 向きを示すつば
    part(
      new ConeGeometry(0.06, 0.13, 4)
        .rotateX(Math.PI / 2)
        .scale(1, 0.45, 1)
        .translate(0, 0.38, 0.12),
      palette.background
    ),
  ];
  const geometry = mergeGeometries(pieces);
  for (const piece of pieces) {
    piece.dispose();
  }
  const mesh = crowd(count, "#ffffff", { geometry, emissive: 0 });
  mesh.material.vertexColors = true;
  const level = new Vector3();
  const place = mesh.set;
  const set = (
    index: number,
    position: Vector3,
    velocity: Vector3,
    scale = 1
  ) => place(index, position, level.copy(velocity).setY(0), scale);
  for (let index = 0; index < count; index++) {
    mesh.paint(index, color);
  }
  return Object.assign(mesh, { set });
}

/** 2 次元（xz 平面）の操舵で使う、長さの上限を付ける処理。 */
export function limit(vector: Vector3, max: number) {
  const length = vector.length();
  if (length > max) {
    vector.multiplyScalar(max / length);
  }
  return vector;
}
