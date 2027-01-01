import {
  BufferAttribute,
  Color,
  ConeGeometry,
  CylinderGeometry,
  IcosahedronGeometry,
  InstancedMesh,
  Matrix4,
  Mesh,
  MeshStandardMaterial,
  Quaternion,
  Vector3,
} from "three";
import type { BufferGeometry, ColorRepresentation } from "three";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
import { hash3 } from "./kit";

/** 遠くから見る低ポリゴンの植物と岩。どれも根元が原点で、高さは約 1。 */
export type PlantKind =
  | "conifer"
  | "broadleaf"
  | "jungle"
  | "acacia"
  | "cactus"
  | "shrub"
  | "rock"
  | "peak";

const BARK = "#6b5140";

/** 三角形ごとに平らに塗った部品。色を頂点に持たせるので、違う色の部品を 1 つにまとめられる。 */
export function part(source: BufferGeometry, color: ColorRepresentation) {
  const geometry = source.index ? source.toNonIndexed() : source;
  geometry.deleteAttribute("uv");
  geometry.computeVertexNormals();
  const { count } = geometry.getAttribute("position");
  const tint = new Color(color);
  const colors = new Float32Array(count * 3);
  for (let index = 0; index < count; index++) {
    tint.toArray(colors, index * 3);
  }
  geometry.setAttribute("color", new BufferAttribute(colors, 3));
  return geometry;
}

/** 上へ向かって細くなる柱。lean は先端を横へずらす量。 */
function trunk(
  height: number,
  radius: number,
  lean: readonly [number, number] = [0, 0],
  from: readonly [number, number, number] = [0, 0, 0]
) {
  const geometry = new CylinderGeometry(radius * 0.6, radius, height, 5, 1);
  geometry.translate(0, height / 2, 0);
  const position = geometry.getAttribute("position");
  for (let index = 0; index < position.count; index++) {
    const up = position.getY(index) / height;
    position.setX(index, position.getX(index) + lean[0] * up);
    position.setZ(index, position.getZ(index) + lean[1] * up);
  }
  return geometry.translate(...from);
}

/** 表面を不ぞろいにした丸いかたまり。detail が大きいほど丸い。 */
export function lump(
  center: readonly [number, number, number],
  size: readonly [number, number, number],
  detail: number,
  rough = 0.16
) {
  const geometry = new IcosahedronGeometry(1, detail);
  const position = geometry.getAttribute("position");
  for (let index = 0; index < position.count; index++) {
    // 同じ位置の頂点は同じだけ動かし、すき間をあけない
    const x = Math.round(position.getX(index) * 1000);
    const y = Math.round(position.getY(index) * 1000);
    const z = Math.round(position.getZ(index) * 1000);
    const swell = 1 + (hash3(x, y + center[0] * 97, z) - 0.5) * 2 * rough;
    position.setXYZ(
      index,
      position.getX(index) * swell,
      position.getY(index) * swell,
      position.getZ(index) * swell
    );
  }
  return geometry.scale(...size).translate(...center);
}

const cone = (radius: number, from: number, to: number) =>
  new ConeGeometry(radius, to - from, 7).translate(0, (from + to) / 2, 0);

const SHAPES: Record<PlantKind, () => BufferGeometry[]> = {
  conifer: () => [
    part(trunk(0.24, 0.045), BARK),
    part(cone(0.27, 0.14, 0.58), "#2e5538"),
    part(cone(0.21, 0.4, 0.8), "#37623f"),
    part(cone(0.14, 0.64, 1), "#427048"),
  ],
  broadleaf: () => [
    part(trunk(0.42, 0.05), BARK),
    part(lump([0.02, 0.66, 0], [0.32, 0.31, 0.32], 1), "#5d8a3d"),
    part(lump([-0.17, 0.52, 0.1], [0.2, 0.18, 0.2], 0), "#527d37"),
    part(lump([0.18, 0.54, -0.09], [0.19, 0.17, 0.19], 0), "#689745"),
  ],
  jungle: () => [
    part(trunk(0.72, 0.045), "#7a6450"),
    part(lump([0, 0.85, 0], [0.36, 0.15, 0.36], 1), "#24683a"),
    part(lump([0.12, 0.62, 0.08], [0.24, 0.11, 0.24], 0), "#1c5a31"),
    part(lump([-0.15, 0.7, -0.08], [0.23, 0.1, 0.23], 0), "#2f7a42"),
  ],
  acacia: () => [
    part(trunk(0.5, 0.045, [0.05, 0]), "#7d6246"),
    part(trunk(0.36, 0.028, [-0.2, 0.05], [0.04, 0.42, 0]), "#7d6246"),
    part(trunk(0.34, 0.028, [0.2, -0.05], [0.04, 0.42, 0]), "#7d6246"),
    part(lump([-0.17, 0.82, 0.05], [0.36, 0.1, 0.33], 1), "#8a9243"),
    part(lump([0.25, 0.8, -0.05], [0.27, 0.08, 0.25], 1), "#7c863b"),
  ],
  cactus: () => [
    part(trunk(1, 0.12), "#5c8456"),
    part(trunk(0.1, 0.07, [0.2, 0], [0.06, 0.42, 0]), "#5c8456"),
    part(trunk(0.36, 0.075, [0, 0], [0.26, 0.5, 0]), "#668f5e"),
    part(trunk(0.1, 0.065, [-0.2, 0], [-0.06, 0.3, 0]), "#5c8456"),
    part(trunk(0.3, 0.07, [0, 0], [-0.26, 0.38, 0]), "#668f5e"),
  ],
  shrub: () => [
    part(lump([0, 0.42, 0], [0.55, 0.5, 0.5], 0, 0.2), "#8d9163"),
    part(lump([0.4, 0.28, 0.2], [0.36, 0.32, 0.34], 0, 0.2), "#7d8257"),
  ],
  rock: () => [part(lump([0, 0.38, 0], [0.62, 0.55, 0.5], 1, 0.22), "#8b8479")],
  peak: () => [
    part(cone(0.62, 0, 0.86), "#857d72"),
    part(cone(0.3, 0.44, 1), "#e6ebee"),
    part(lump([0.34, 0.12, 0.26], [0.28, 0.26, 0.26], 0, 0.2), "#7a7268"),
  ],
};

const upward = new Vector3(0, 1, 0);

const mergeParts = (pieces: BufferGeometry[]) => {
  const geometry = mergeGeometries(pieces);
  for (const piece of pieces) {
    piece.dispose();
  }
  return geometry;
};

const partsMaterial = () =>
  new MeshStandardMaterial({ vertexColors: true, roughness: 0.9 });

/** 塗った部品を 1 つの形にまとめる。同じ形を 1 つだけ置くときに使う。 */
export function solidProp(pieces: BufferGeometry[]) {
  const mesh = new Mesh(mergeParts(pieces), partsMaterial());
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  return mesh;
}

/** 同じ形の植物を、まとめて 1 回で描く。使い方は propField と同じ。 */
export const plantField = (kind: PlantKind, capacity: number) =>
  propField(SHAPES[kind](), capacity);

/**
 * 塗った部品を 1 つの形にまとめ、同じ形をいくつも 1 回で描く。
 * restart で数を 0 に戻し、plant で 1 つずつ置き、commit で反映する。
 */
export function propField(pieces: BufferGeometry[], capacity: number) {
  const mesh = new InstancedMesh(mergeParts(pieces), partsMaterial(), capacity);
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  mesh.frustumCulled = false;
  mesh.count = 0;
  const matrix = new Matrix4();
  const quaternion = new Quaternion();
  const position = new Vector3();
  const scale = new Vector3();
  const tint = new Color();
  const restart = () => {
    mesh.count = 0;
  };
  /** at を根元にして、高さ height（m）の 1 本を植える。tone は明るさの倍率。 */
  const plant = (at: Vector3, height: number, turn: number, tone = 1) => {
    if (mesh.count >= capacity) {
      return;
    }
    matrix.compose(
      position.copy(at),
      quaternion.setFromAxisAngle(upward, turn),
      scale.setScalar(height)
    );
    mesh.setMatrixAt(mesh.count, matrix);
    mesh.setColorAt(mesh.count, tint.setScalar(tone));
    mesh.count++;
  };
  const commit = () => {
    mesh.instanceMatrix.needsUpdate = true;
    if (mesh.instanceColor) {
      mesh.instanceColor.needsUpdate = true;
    }
  };
  return Object.assign(mesh, { restart, plant, commit });
}
