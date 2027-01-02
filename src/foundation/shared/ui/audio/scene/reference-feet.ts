import { Path, Shape } from "three";
import type { ModelParts } from "./parts";
import { extrudeGeometry, shapeGeometry } from "./extrude-geometry";
import { reshapeGeometry } from "./curve-detail";
import { projectUv } from "./surface-uv";

function footOutline() {
  const shape = new Shape();
  shape.absarc(0, 0, 20.15, 0, Math.PI * 2, false);
  const access = new Path();
  access.absarc(-9.5, 0, 3.5, 0, Math.PI * 2, true);
  shape.holes.push(access);
  return shape;
}

// 受け皿の底面の高さ。
const undersideZ = -0.35;

function lowerCupGeometry() {
  const cup = extrudeGeometry(footOutline(), {
    depth: 2.7,
    bevelEnabled: true,
    bevelSize: 0.35,
    bevelThickness: 0.35,
    bevelSegments: 5,
    curveSegments: 64,
  });
  // 旋盤面は別メッシュで張るため、同じ位置の底面を残さない。
  return reshapeGeometry(cup, (geometry) => {
    const positions = geometry.getAttribute("position");
    const corners = [...(geometry.getIndex()?.array ?? [])];
    const isUnderside = (corner: number | undefined) =>
      corner !== undefined && positions.getZ(corner) < undersideZ + 1e-4;
    geometry.setIndex(
      corners.filter((_, index) => {
        const first = index - (index % 3);
        return !corners.slice(first, first + 3).every(isUnderside);
      })
    );
  });
}

/** 底面写真の工具穴と、分離した受け皿・一点支持ピンを再現する。 */
export function createReferenceFeet(parts: ModelParts) {
  const endFace = parts.turnedFace().clone();
  endFace.color.setHex(0xb9_b7_ae);
  endFace.roughness = 0.26;
  const lowerGeometry = lowerCupGeometry();
  const faceGeometry = projectUv(shapeGeometry(footOutline(), 64), (x, y) => [
    x / 41 + 0.5,
    y / 41 + 0.5,
  ]);
  for (const [x, z] of [
    [-104, 88],
    [104, 88],
    [0, -83],
  ] as const) {
    const upper = parts.lathe(
      [
        [0, 5],
        [19.8, 5],
        [20.5, 5.5],
        [20.5, 11.8],
        [19.8, 12.3],
        [0, 12.3],
      ],
      [x, 0, z],
      parts.footMetal,
      "Pin-point foot upper cup"
    );
    upper.rotation.x = 0;
    const lower = parts.mesh(
      lowerGeometry,
      parts.footMetal,
      [x, 0.35, z],
      "Pin-point foot lower cup with an offset tool-access bore"
    );
    lower.rotation.x = -Math.PI / 2;
    const face = parts.mesh(
      faceGeometry,
      endFace,
      [x, 0, z],
      "Concentric machined underside of the pin-point foot"
    );
    face.rotation.x = Math.PI / 2;
    const flange = parts.lathe(
      [
        [0, 3.4],
        [7.8, 3.4],
        [7.8, 4.5],
        [9, 4.5],
        [9, 4.8],
        [0, 4.8],
      ],
      [x, 0, z],
      parts.footMetal,
      "Pin-point support flange"
    );
    flange.rotation.x = 0;
    const spike = parts.lathe(
      [
        [0, 4.8],
        [2.3, 5.6],
        [2.3, 6],
        [0, 6],
      ],
      [x, 0, z],
      parts.turned,
      "Pin-point support spike"
    );
    spike.rotation.x = 0;
  }
}
