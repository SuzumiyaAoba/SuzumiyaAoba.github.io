import {
  Group,
  Mesh,
  MeshPhysicalMaterial,
  MeshStandardMaterial,
  MathUtils,
  Shape,
} from "three";
import type { Vector3 } from "three";
import { createPreparedTexture } from "./prepared-textures";
import { applySurfaceFinish } from "./surface-finish";
import { turnedProfileGeometry } from "./turned-profile";
import { extrudeGeometry } from "./extrude-geometry";
import { bendGeometry } from "./bend-geometry";
import { projectUv } from "./surface-uv";

export const kantofStandPosition = [390, 0, 25] as const;
export const kantofCradleName = "Curved walnut headphone cradle";
// 木部の下側から上面まで、鞍形の沈みを少しずつ強める高さの範囲。
const liftStart = 272;
const liftEnd = 286;

function cradleGeometry() {
  const outline = new Shape();
  outline.moveTo(-49, 269);
  outline.bezierCurveTo(-43, 276, -24, 289, 0, 289);
  outline.bezierCurveTo(24, 289, 43, 276, 49, 269);
  outline.quadraticCurveTo(50, 266, 47, 266);
  outline.lineTo(32, 266);
  outline.bezierCurveTo(20, 266, 17, 274, 0, 274);
  outline.bezierCurveTo(-17, 274, -20, 266, -32, 266);
  outline.lineTo(-47, 266);
  outline.quadraticCurveTo(-50, 266, -49, 269);
  const geometry = extrudeGeometry(outline, {
    depth: 63,
    steps: 10,
    bevelEnabled: true,
    bevelSize: 1,
    bevelThickness: 1,
    bevelSegments: 3,
    curveSegments: 32,
    bend: { from: liftStart, to: liftEnd, deform: bendCradle },
  });
  // 表面と面取りで投影を連続させ、木目の継ぎ目を目立たせない。
  projectUv(geometry, (x, y, z) => [
    (x + 50) / 100,
    (z + (y - 265) * 1.5 + 1) / 103,
  ]);
  return bendGeometry(geometry, bendCradle);
}

/** 幅方向のアーチに、前後の縁が残る浅い鞍形を重ねる。 */
function bendCradle(position: Vector3, normal: Vector3) {
  const fromMiddle = (position.z - 31.5) / 32.5;
  const saddle = 3.5 * (1 - fromMiddle ** 2);
  const height = liftEnd - liftStart;
  const lift = MathUtils.clamp((position.y - liftStart) / height, 0, 1);
  const weight = lift * lift * (3 - 2 * lift);
  position.y -= saddle * weight;
  // 鞍形に沿って法線も傾け、木部の曲面から面取りへ反射をつなぐ。
  const stretch = 1 - (saddle * 6 * lift * (1 - lift)) / height;
  normal.y /= stretch;
  normal.z -= (normal.y * 7 * fromMiddle * weight) / 32.5;
}

/** 公表寸法は mm。木部の曲率と支柱径は製品写真から推定。 */
export function createKantofHeadphoneStand() {
  const group = new Group();
  group.name = "kantof headphone stand — millimetres";
  group.userData["audioStaticRoot"] = true;
  const woodTexture = createPreparedTexture("kantof-wood", true);
  const pores = createPreparedTexture("wood-surface");
  const wood = new MeshPhysicalMaterial({
    map: woodTexture,
    bumpMap: pores,
    bumpScale: 0.12,
    roughnessMap: pores,
    color: 0xdf_c9_b2,
    roughness: 0.97,
    clearcoat: 0.3,
    clearcoatRoughness: 0.5,
  });
  const metal = applySurfaceFinish(
    new MeshStandardMaterial({
      color: 0x22_23_25,
      metalness: 0.78,
      roughness: 0.42,
    }),
    { scale: [10, 0.4, 10], relief: 0.002, roughness: 0.045 }
  );
  const baseGeometry = turnedProfileGeometry([
    [0, 0],
    [58.5, 0],
    [60, 1.2],
    [60, 6.8],
    [58.5, 8],
    [0, 8],
  ]);
  const base = new Mesh(baseGeometry, metal);
  base.name = "Black aluminium circular base";
  const postGeometry = turnedProfileGeometry([
    [6.7, 8],
    [6, 8.25],
    [4.85, 9.2],
    [4.2, 10.8],
    [4, 12.2],
    [4, 275],
    [0, 275],
  ]);
  const post = new Mesh(postGeometry, metal);
  post.name = "Black aluminium support post";
  const woodGeometry = cradleGeometry();
  const cradle = new Mesh(woodGeometry, wood);
  cradle.name = kantofCradleName;
  cradle.position.z = -31.5;
  group.add(base, post, cradle);
  return {
    group,
    dispose() {
      baseGeometry.dispose();
      postGeometry.dispose();
      woodGeometry.dispose();
      metal.dispose();
      wood.dispose();
      woodTexture.dispose();
      pores.dispose();
    },
  };
}
