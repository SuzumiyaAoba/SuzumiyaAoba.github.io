import {
  BufferAttribute,
  BufferGeometry,
  DoubleSide,
  Mesh,
  MeshBasicMaterial,
  PerspectiveCamera,
  Vector3,
} from "three";
import type { ColorRepresentation } from "three";
import { palette } from "./kit";

const ASPECT = 16 / 9;

/** 床に敷く、半透明の三角形の集まり。positions を書き換えてから commit を呼ぶ。 */
export function floorArea(
  triangles: number,
  options: { color: ColorRepresentation; opacity: number; height: number }
) {
  const geometry = new BufferGeometry();
  const positions = new Float32Array(triangles * 9);
  const attribute = new BufferAttribute(positions, 3);
  geometry.setAttribute("position", attribute);
  const mesh = new Mesh(
    geometry,
    new MeshBasicMaterial({
      color: options.color,
      transparent: true,
      opacity: options.opacity,
      depthWrite: false,
      side: DoubleSide,
    })
  );
  mesh.frustumCulled = false;
  /** index 番目の三角形を、床の上の 3 点（x, z）で決める。 */
  const setTriangle = (
    index: number,
    corners: readonly (readonly [x: number, z: number])[]
  ) => {
    for (const [corner, [x, z]] of corners.entries()) {
      attribute.setXYZ(index * 3 + corner, x, options.height, z);
    }
  };
  const commit = () => {
    attribute.needsUpdate = true;
  };
  return Object.assign(mesh, { setTriangle, commit });
}

/**
 * 上から見た視錐台。高さは考えず、左右の 2 面と奥の面だけで判定する。
 * fov は横の画角（度）、far は奥の面までの距離。
 */
export function flatFrustum(options: {
  fov: number;
  far: number;
  /** 映像を撮る高さ。 */
  height: number;
}) {
  const { fov, far, height } = options;
  const half = (fov * Math.PI) / 360;
  const slope = Math.tan(half);
  const camera = new PerspectiveCamera(
    (Math.atan(slope / ASPECT) * 360) / Math.PI,
    ASPECT,
    0.05,
    far
  );
  const area = floorArea(1, {
    color: palette.sky,
    opacity: 0.13,
    height: 0.01,
  });
  const eye = new Vector3();
  const forward = { x: 0, z: 1 };

  /** カメラから見た奥行きと、右へのずれ。 */
  const locate = (x: number, z: number) => {
    const dx = x - eye.x;
    const dz = z - eye.z;
    return {
      depth: dx * forward.x + dz * forward.z,
      side: dz * forward.x - dx * forward.z,
    };
  };
  /** 奥行き depth で、画面の横の位置が u（左端 0、右端 1）になる床の上の点。 */
  const pointAt = (u: number, depth: number) => {
    const side = (u * 2 - 1) * slope * depth;
    return [
      eye.x + forward.x * depth - forward.z * side,
      eye.z + forward.z * depth + forward.x * side,
    ] as const;
  };
  /** 画面の横の位置。左端が 0、右端が 1。 */
  const screenX = (depth: number, side: number) =>
    (side / (depth * slope) + 1) / 2;
  /** 半径 radius の球が、どの面の外側にも完全には出ていないか。 */
  const contains = (x: number, z: number, radius: number) => {
    const { depth, side } = locate(x, z);
    const outward = Math.abs(side) * Math.cos(half) - depth * Math.sin(half);
    return depth > -radius && depth < far + radius && outward < radius;
  };
  const place = (x: number, z: number, yaw: number) => {
    eye.set(x, height, z);
    forward.x = Math.sin(yaw);
    forward.z = Math.cos(yaw);
    camera.position.copy(eye);
    camera.lookAt(x + forward.x, height * 0.92, z + forward.z);
    area.setTriangle(0, [[x, z], pointAt(0, far), pointAt(1, far)]);
    area.commit();
  };
  place(0, 0, 0);
  return { camera, area, place, locate, pointAt, screenX, contains };
}
