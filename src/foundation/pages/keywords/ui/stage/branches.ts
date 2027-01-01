import {
  BufferAttribute,
  BufferGeometry,
  DoubleSide,
  InstancedBufferAttribute,
  InstancedBufferGeometry,
  InstancedMesh,
  Matrix4,
  Mesh,
  MeshDepthMaterial,
  MeshStandardMaterial,
  RGBADepthPacking,
  SRGBColorSpace,
  Vector3,
} from "three";
import type { ColorRepresentation, MeshBasicMaterial, Color } from "three";
import { TAU } from "./kit";

/** 枝 1 節分。太さは半径。 */
type Limb = {
  from: Vector3;
  to: Vector3;
  fromRadius: number;
  toRadius: number;
  color: Color;
};

const SIDES = 8;
/** 下の丸み → 側面 → 上の丸み。[軸の上の割合, 面の向きの上下の成分] の輪を重ねる。 */
const RINGS = [
  [0, -1],
  [0, -0.6],
  [0, 0],
  [1, 0],
  [1, 0.6],
  [1, 1],
] as const;

/**
 * 節の元の形。面の向き（normal）を「軸の上の点からの張り出し」としても使うので、
 * 位置（position）は、軸の上の割合（y）だけを持てば足りる。
 */
function limbShape() {
  const positions: number[] = [];
  const normals: number[] = [];
  const index: number[] = [];
  for (const [row, [along, rise]] of RINGS.entries()) {
    const spread = Math.sqrt(1 - rise * rise);
    for (let side = 0; side <= SIDES; side++) {
      const angle = (side / SIDES) * TAU;
      const x = Math.cos(angle) * spread;
      const z = Math.sin(angle) * spread;
      positions.push(x, along, z);
      normals.push(x, rise, z);
      if (row > 0 && side > 0) {
        const here = row * (SIDES + 1) + side;
        const below = here - SIDES - 1;
        index.push(below - 1, here - 1, here, below - 1, here, below);
      }
    }
  }
  const geometry = new InstancedBufferGeometry();
  geometry.setAttribute(
    "position",
    new BufferAttribute(new Float32Array(positions), 3)
  );
  geometry.setAttribute(
    "normal",
    new BufferAttribute(new Float32Array(normals), 3)
  );
  geometry.setIndex(index);
  return geometry;
}

const limbHeader = /* glsl */ `
  attribute vec3 aFrom;
  attribute vec3 aTo;
  attribute vec2 aGirth; // 始まりと終わりの半径
  uniform int uWhole;    // 全部を描く節の数。次の 1 本は uPart の割合まで描く
  uniform float uPart;
  mat3 limbFrame() {
    vec3 axis = aTo - aFrom;
    float reach = length(axis);
    axis = reach > 1e-6 ? axis / reach : vec3(0.0, 1.0, 0.0);
    vec3 side = normalize(cross(abs(axis.y) < 0.9 ? vec3(0.0, 1.0, 0.0) : vec3(1.0, 0.0, 0.0), axis));
    return mat3(side, axis, cross(side, axis));
  }
  vec3 limbPoint(vec3 swell) {
    float along = position.y * (gl_InstanceID < uWhole ? 1.0 : uPart);
    return mix(aFrom, aTo, along) + limbFrame() * swell * mix(aGirth.x, aGirth.y, along);
  }
`;

/**
 * 先へ行くほど細くなる枝を、まとめて 1 回で描く。両端を丸めてあるので、曲がり角にすき間が
 * できない。set で節を 1 本ずつ決めて commit で反映し、show で見せる本数を選ぶ
 * （2.5 なら、3 本目は半分まで）。
 */
export function limbField(
  capacity: number,
  material: MeshStandardMaterial | MeshBasicMaterial
) {
  const geometry = limbShape();
  const vector = (size: number) =>
    new InstancedBufferAttribute(new Float32Array(capacity * size), size);
  const from = vector(3);
  const to = vector(3);
  const girth = vector(2);
  const colors = vector(3);
  geometry.setAttribute("aFrom", from);
  geometry.setAttribute("aTo", to);
  geometry.setAttribute("aGirth", girth);
  geometry.setAttribute("color", colors);
  geometry.instanceCount = 0;

  const uniforms = { uWhole: { value: 0 }, uPart: { value: 1 } };
  const depth = new MeshDepthMaterial({ depthPacking: RGBADepthPacking });
  material.vertexColors = true;
  for (const target of [material, depth]) {
    target.onBeforeCompile = (shader) => {
      Object.assign(shader.uniforms, uniforms);
      shader.vertexShader = shader.vertexShader
        .replace("#include <common>", `#include <common>\n${limbHeader}`)
        .replace(
          "#include <beginnormal_vertex>",
          "vec3 objectNormal = limbFrame() * normal;"
        )
        .replace(
          "#include <begin_vertex>",
          "vec3 transformed = limbPoint(normal);"
        );
    };
    target.customProgramCacheKey = () => `limb-${target.type}`;
  }

  const mesh = new Mesh(geometry, material);
  mesh.customDepthMaterial = depth;
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  // 節の位置はシェーダーで決まるので、元の形の大きさで視野外と判定させない
  mesh.frustumCulled = false;

  return Object.assign(mesh, {
    set(index: number, limb: Limb) {
      from.setXYZ(index, limb.from.x, limb.from.y, limb.from.z);
      to.setXYZ(index, limb.to.x, limb.to.y, limb.to.z);
      girth.setXY(index, limb.fromRadius, limb.toRadius);
      colors.setXYZ(index, limb.color.r, limb.color.g, limb.color.b);
    },
    commit() {
      for (const attribute of [from, to, girth, colors]) {
        attribute.needsUpdate = true;
      }
    },
    show(amount: number) {
      const whole = Math.floor(amount);
      uniforms.uWhole.value = whole;
      uniforms.uPart.value = amount - whole;
      geometry.instanceCount = Math.min(capacity, Math.ceil(amount));
    },
  });
}

/** 葉の中央の筋に沿った割合・幅・垂れ下がり。 */
const LEAF_OUTLINE = [
  [0, 0, 0],
  [0.28, 0.24, 0.02],
  [0.62, 0.21, -0.02],
  [1, 0, -0.14],
] as const;

/** 付け根が原点で、+Y へ長さ 1 だけ伸びる葉。中央の筋で軽く折る。 */
function leafShape() {
  const positions: number[] = [];
  for (const [along, half, droop] of LEAF_OUTLINE) {
    positions.push(-half, along, droop + half * 0.35);
    positions.push(0, along, droop);
    positions.push(half, along, droop + half * 0.35);
  }
  const index: number[] = [];
  for (let row = 1; row < LEAF_OUTLINE.length; row++) {
    for (const side of [0, 1]) {
      const below = (row - 1) * 3 + side;
      const here = row * 3 + side;
      index.push(below, below + 1, here + 1, below, here + 1, here);
    }
  }
  const geometry = new BufferGeometry();
  geometry.setAttribute(
    "position",
    new BufferAttribute(new Float32Array(positions), 3)
  );
  geometry.setIndex(index);
  geometry.computeVertexNormals();
  return geometry;
}

/**
 * 同じ形の葉を、まとめて 1 回で描く。put で 1 枚ずつ、付け根・伸びる向き・表の向き・長さを
 * 決め、commit で反映する。見せる枚数は count で選ぶ。
 */
export function leafField(capacity: number, color: ColorRepresentation) {
  const mesh = new InstancedMesh(
    leafShape(),
    new MeshStandardMaterial({ color, roughness: 0.7, side: DoubleSide }),
    capacity
  );
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  mesh.frustumCulled = false;
  mesh.count = 0;
  const matrix = new Matrix4();
  const along = new Vector3();
  const side = new Vector3();
  const face = new Vector3();
  return Object.assign(mesh, {
    put(
      index: number,
      leaf: {
        at: Vector3;
        along: Vector3;
        face: Vector3;
        length: number;
        color: Color;
      }
    ) {
      along.copy(leaf.along).normalize();
      side.crossVectors(along, leaf.face).normalize();
      face.crossVectors(side, along);
      matrix.makeBasis(
        side.multiplyScalar(leaf.length),
        along.multiplyScalar(leaf.length),
        face.multiplyScalar(leaf.length)
      );
      matrix.setPosition(leaf.at);
      mesh.setMatrixAt(index, matrix);
      mesh.setColorAt(index, leaf.color);
    },
    commit() {
      mesh.instanceMatrix.needsUpdate = true;
      if (mesh.instanceColor) {
        mesh.instanceColor.needsUpdate = true;
      }
    },
  });
}

/** 葉 1 枚ごとに少しずつ違う、黄緑から緑の色。 */
export const leafTint = (random: () => number, out: Color) =>
  out.setHSL(
    0.22 + random() * 0.07,
    0.4 + random() * 0.16,
    0.3 + random() * 0.16,
    SRGBColorSpace
  );
