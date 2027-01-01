import {
  BufferAttribute,
  Color,
  ConeGeometry,
  CylinderGeometry,
  InstancedBufferAttribute,
  InstancedMesh,
  Matrix4,
  MeshStandardMaterial,
  Quaternion,
  SphereGeometry,
  Vector3,
} from "three";
import type { BufferGeometry, ColorRepresentation } from "three";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
import { part } from "./flora";
import { clamp } from "./kit";

/** 尾へ行くほど大きく、体を左右にくねらせる。gait は (位相, 振れ幅)。 */
const SWIM = /* glsl */ `
  float tail = clamp((0.1 - transformed.z) / 0.34, 0.0, 1.0);
  transformed.x += sin(gait.x + transformed.z * 9.0) * (0.12 + tail) * gait.y;
`;

/** 脚を付け根から前後に振る。limb は脚ごとの向き（1 か -1、脚でなければ 0）。 */
const WALK = /* glsl */ `
  transformed.z += sin(gait.x) * limb * gait.y * max(0.0, LEG - transformed.y);
`;

type Pose = {
  scale?: number;
  /** 泳ぎや歩きの位相（ラジアン）。 */
  phase?: number;
  /** 体のくねりや脚の振れ幅。 */
  swing?: number;
};

/**
 * 泳いだり歩いたりする生き物の群れ。+Z を向いた形を、進む向きへ回して置く。
 * set の後に commit で反映する。体の色は paint で掛け合わせる。
 */
function herd(geometry: BufferGeometry, count: number, motion: string) {
  const gait = new InstancedBufferAttribute(new Float32Array(count * 2), 2);
  geometry.setAttribute("gait", gait);
  const material = new MeshStandardMaterial({
    vertexColors: true,
    roughness: 0.75,
  });
  material.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace(
        "#include <common>",
        "#include <common>\nattribute vec2 gait;\nattribute float limb;"
      )
      .replace("#include <begin_vertex>", `#include <begin_vertex>\n${motion}`);
  };
  material.customProgramCacheKey = () => motion;
  const mesh = new InstancedMesh(geometry, material, count);
  mesh.castShadow = true;
  mesh.frustumCulled = false;
  const matrix = new Matrix4();
  // 止まったときに、最後に進んだ向きのままでいられるように、1 匹ずつ覚えておく
  const rotations = Array.from({ length: count }, () => new Quaternion());
  const yaw = new Quaternion();
  const pitch = new Quaternion();
  const up = new Vector3(0, 1, 0);
  const side = new Vector3(1, 0, 0);
  const unit = new Vector3(1, 1, 1);
  const tint = new Color();
  const set = (
    index: number,
    position: Vector3,
    velocity: Vector3,
    { scale = 1, phase = 0, swing = 0 }: Pose = {}
  ) => {
    const rotation = rotations[index];
    if (!rotation) {
      return;
    }
    if (velocity.lengthSq() > 1e-8) {
      const level = Math.hypot(velocity.x, velocity.z);
      yaw.setFromAxisAngle(up, Math.atan2(velocity.x, velocity.z));
      pitch.setFromAxisAngle(side, -Math.atan2(velocity.y, level));
      rotation.multiplyQuaternions(yaw, pitch);
    }
    matrix.compose(position, rotation, unit.setScalar(scale));
    mesh.setMatrixAt(index, matrix);
    gait.setXY(index, phase, swing);
  };
  const paint = (index: number, value: ColorRepresentation) => {
    mesh.setColorAt(index, tint.set(value));
  };
  const commit = () => {
    mesh.instanceMatrix.needsUpdate = true;
    gait.needsUpdate = true;
    if (mesh.instanceColor) {
      mesh.instanceColor.needsUpdate = true;
    }
  };
  for (let index = 0; index < count; index++) {
    paint(index, "#ffffff");
  }
  return Object.assign(mesh, { set, paint, commit });
}

/** 部品に、脚の向き（1 か -1）を書き込む。脚でない部品は 0。 */
function limbed(geometry: BufferGeometry, value = 0) {
  const { count } = geometry.getAttribute("position");
  const limb = new Float32Array(count).fill(value);
  geometry.setAttribute("limb", new BufferAttribute(limb, 1));
  return geometry;
}

/** 高さで背と腹の色を塗り分ける。 */
function backAndBelly(
  geometry: BufferGeometry,
  back: ColorRepresentation,
  belly: ColorRepresentation,
  half: number
) {
  const position = geometry.getAttribute("position");
  const color = geometry.getAttribute("color");
  const upper = new Color(back);
  const lower = new Color(belly);
  const tint = new Color();
  for (let index = 0; index < position.count; index++) {
    tint.lerpColors(
      lower,
      upper,
      clamp(position.getY(index) / (half * 1.2) + 0.5)
    );
    color.setXYZ(index, tint.r, tint.g, tint.b);
  }
  return geometry;
}

const merge = (pieces: BufferGeometry[]) => {
  const geometry = mergeGeometries(pieces);
  for (const piece of pieces) {
    piece.dispose();
  }
  return geometry;
};

/** 左右に薄いひれ。先が上を向いた形で、root に置く。 */
const fin = (
  width: number,
  height: number,
  lean: number,
  root: readonly [number, number, number]
) =>
  new ConeGeometry(width, height, 4)
    .scale(0.14, 1, 1)
    .translate(0, height / 2, 0)
    .rotateX(lean)
    .translate(...root);

/** 魚の群れ。体長は約 0.36 m。 */
export function fishSchool(count: number) {
  const body = part(
    new SphereGeometry(1, 9, 7).scale(0.045, 0.078, 0.155),
    "#ffffff"
  );
  const shade = "#93a3ad";
  const tail = new ConeGeometry(0.085, 0.12, 4)
    .rotateX(Math.PI / 2)
    .scale(0.12, 1, 1)
    .translate(0, 0, -0.185);
  const geometry = merge([
    limbed(backAndBelly(body, "#8fa1ad", "#ffffff", 0.078)),
    limbed(part(tail, shade)),
    limbed(part(fin(0.055, 0.075, -0.7, [0, 0.055, 0.01]), shade)),
    ...[-0.034, 0.034].map((x) =>
      limbed(
        part(
          new SphereGeometry(0.013, 6, 5).translate(x, 0.016, 0.105),
          "#161616"
        )
      )
    ),
  ]);
  return herd(geometry, count, SWIM);
}

/** 群れを追うサメ。体長は約 1.6 m。 */
export function shark() {
  const back = "#46586a";
  const body = part(new SphereGeometry(1, 12, 9).scale(0.16, 0.18, 0.66), back);
  const side = (direction: number) =>
    fin(0.13, 0.36, 0, [0, 0, 0])
      .rotateX(-0.5)
      .rotateZ(-direction * 1.9)
      .translate(direction * 0.11, -0.05, 0.16);
  const geometry = merge([
    limbed(backAndBelly(body, back, "#dbe3e7", 0.18)),
    limbed(part(fin(0.2, 0.3, -0.55, [0, 0.12, 0]), back)),
    limbed(part(fin(0.15, 0.36, -0.75, [0, 0, -0.6]), back)),
    limbed(part(fin(0.11, 0.22, -2.3, [0, 0, -0.6]), back)),
    limbed(part(side(1), back)),
    limbed(part(side(-1), back)),
    ...[-0.115, 0.115].map((x) =>
      limbed(
        part(
          new SphereGeometry(0.022, 6, 5).translate(x, 0.045, 0.44),
          "#161616"
        )
      )
    ),
  ]);
  return herd(geometry, 1, SWIM);
}

/** 羊の脚の長さ（m）。 */
const SHEEP_LEG = 0.24;

/** 羊の群れ。背の高さは約 0.6 m、足元が原点。 */
export function sheepFlock(count: number) {
  const wool = "#ffffff";
  const dark = "#3a3532";
  const puff = ([x, y, z]: readonly [number, number, number], radius: number) =>
    limbed(part(new SphereGeometry(radius, 8, 6).translate(x, y, z), wool));
  const legs = [
    [-0.09, 0.14, 1],
    [0.09, 0.14, -1],
    [-0.09, -0.14, -1],
    [0.09, -0.14, 1],
  ].map(([x = 0, z = 0, limb = 0]) =>
    limbed(
      part(
        new CylinderGeometry(0.028, 0.026, SHEEP_LEG + 0.06, 5).translate(
          x,
          (SHEEP_LEG + 0.06) / 2,
          z
        ),
        dark
      ),
      limb
    )
  );
  const geometry = merge([
    puff([0, 0.41, 0], 0.18),
    puff([0, 0.42, 0.14], 0.155),
    puff([0, 0.41, -0.15], 0.165),
    puff([0, 0.36, 0], 0.17),
    puff([0, 0.55, 0.23], 0.075),
    limbed(
      part(
        new SphereGeometry(1, 8, 6)
          .scale(0.07, 0.085, 0.12)
          .rotateX(0.35)
          .translate(0, 0.46, 0.31),
        dark
      )
    ),
    ...[-0.085, 0.085].map((x) =>
      limbed(
        part(
          new SphereGeometry(1, 6, 5)
            .scale(0.05, 0.018, 0.03)
            .translate(x, 0.5, 0.26),
          dark
        )
      )
    ),
    ...legs,
  ]);
  return herd(geometry, count, WALK.replace("LEG", SHEEP_LEG.toFixed(2)));
}
