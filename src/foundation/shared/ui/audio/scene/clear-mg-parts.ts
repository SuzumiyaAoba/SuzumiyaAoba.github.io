import {
  BufferGeometry,
  CanvasTexture,
  CatmullRomCurve3,
  DoubleSide,
  MeshPhysicalMaterial,
  MeshStandardMaterial,
  MeshBasicMaterial,
  Object3D,
  Vector2,
  Path,
  RepeatWrapping,
  RGBAFormat,
  RGFormat,
  Shape,
  SRGBColorSpace,
  Vector3,
} from "three";
import type { Material } from "three";
import {
  createClearMgFabricTextures,
  createClearMgPile,
} from "./clear-mg-fabric";
import {
  clearMgBandPerforations,
  clearMgPadPerforations,
  padPoint,
} from "./clear-mg-geometry";
import { createLeatherGrain } from "./leather-grain";
import { createDetailLevels } from "./detail-levels";
import { applySurfaceFinish } from "./surface-finish";
import { createModelParts } from "./parts";
import type { Position } from "./parts";
import { bendGeometry } from "./bend-geometry";
import type { Bend } from "./bend-geometry";
import { extrudeGeometry } from "./extrude-geometry";
import { latheGeometry } from "./round-geometry";
import { tubeGeometry } from "./tube-geometry";
import { fitUv } from "./surface-uv";
import { adaptiveGeometry, isResolved, reshapeGeometry } from "./curve-detail";
import { gridGeometry } from "./grid-geometry";

export function clearOval(width: number, height: number) {
  const shape = new Shape();
  shape.absellipse(0, 0, width / 2, height / 2, 0, Math.PI * 2, false, 0);
  return shape;
}

function plateGeometry(
  outline: Shape,
  depth: number,
  bevel: number,
  bend?: Bend
) {
  return fitUv(
    extrudeGeometry(outline, {
      depth,
      bevelEnabled: bevel > 0,
      bevelSize: bevel,
      bevelThickness: bevel,
      bevelSegments: 5,
      curveSegments: 64,
      ...(bend && { bend }),
    })
  );
}

function flatPlateGeometry(outline: Shape, depth: number, bevel: number) {
  return plateGeometry(outline, depth, bevel);
}

/** 縦横に走る糸の 1 目分。 */
function acousticMeshTexture() {
  const pitch = 4;
  const canvas = document.createElement("canvas");
  canvas.width = pitch;
  canvas.height = pitch;
  const context = canvas.getContext("2d");
  if (!context) {
    throw new Error("Cannot create the Clear Mg Professional acoustic mesh.");
  }
  context.fillStyle = "#000000";
  context.fillRect(0, 0, pitch, pitch);
  context.fillStyle = "#ffffff";
  context.fillRect(0, 0, 2.15, pitch);
  context.fillRect(0, 0, pitch, 2.15);
  const texture = new CanvasTexture(canvas);
  // 透過の強さは G だけを読む。
  texture.format = RGFormat;
  texture.wrapS = RepeatWrapping;
  texture.wrapT = RepeatWrapping;
  texture.repeat.set(384, 384);
  texture.center.set(0.5, 0.5);
  texture.offset.set(0.5, 0.5);
  texture.rotation = Math.PI / 4;
  texture.anisotropy = 8;
  return texture;
}

function createPerforationMask(
  perforations: ReturnType<typeof clearMgPadPerforations>
) {
  const canvas = document.createElement("canvas");
  canvas.width = 2048;
  canvas.height = 512;
  const context = canvas.getContext("2d");
  if (!context) {
    throw new Error("Cannot create the microfiber perforation mask.");
  }
  context.fillStyle = "#ffffff";
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.fillStyle = "#000000";
  for (const hole of perforations) {
    for (const wrap of [-1, 0, 1]) {
      context.beginPath();
      context.ellipse(
        (hole.u / (Math.PI * 2) + wrap) * canvas.width,
        (1 - hole.v / (Math.PI * 2)) * canvas.height,
        (hole.radiusU / (Math.PI * 2)) * canvas.width,
        (hole.radiusV / (Math.PI * 2)) * canvas.height,
        0,
        0,
        Math.PI * 2
      );
      context.fill();
    }
  }
  const texture = new CanvasTexture(canvas);
  texture.format = RGFormat;
  texture.anisotropy = 8;
  return texture;
}

export function createClearMgParts() {
  const parts = createModelParts();
  const detail = createDetailLevels();
  const fabric = createClearMgFabricTextures();
  const padPerforations = clearMgPadPerforations();
  const perforationMask = createPerforationMask(padPerforations);
  const bandMask = createPerforationMask(clearMgBandPerforations());
  const grain = createLeatherGrain(512, 512, 8);
  grain.repeat.set(8, 2);
  const leatherColor = grain.clone();
  leatherColor.format = RGBAFormat;
  leatherColor.colorSpace = SRGBColorSpace;
  const meshTexture = acousticMeshTexture();
  const coated = applySurfaceFinish(
    new MeshPhysicalMaterial({
      color: 0x35_38_3a,
      metalness: 0.55,
      roughness: 0.48,
      specularIntensity: 0.6,
      envMapIntensity: 0.85,
    }),
    { scale: [12, 12, 12], relief: 0.006, roughness: 0.08 }
  );
  const leather = new MeshPhysicalMaterial({
    color: 0x40_42_44,
    map: leatherColor,
    roughness: 0.68,
    specularIntensity: 0.42,
    envMapIntensity: 0.6,
    bumpMap: grain,
    bumpScale: 0.11,
  });
  const microfiber = new MeshPhysicalMaterial({
    color: 0x9e_2f_45,
    roughness: 0.97,
    specularIntensity: 0.15,
    sheen: 0.85,
    sheenColor: 0xb5_57_65,
    sheenRoughness: 0.95,
    map: fabric.color,
    roughnessMap: fabric.roughness,
    bumpMap: fabric.height,
    bumpScale: 0.16,
  });
  const perforatedFabric = microfiber.clone();
  perforatedFabric.alphaMap = perforationMask;
  perforatedFabric.alphaTest = 0.45;
  perforatedFabric.alphaToCoverage = true;
  const bandFabric = perforatedFabric.clone();
  bandFabric.alphaMap = bandMask;
  const pile = new MeshPhysicalMaterial({
    color: 0x97_31_48,
    roughness: 1,
    sheen: 0.8,
    sheenColor: 0xc2_63_74,
    sheenRoughness: 0.95,
    specularIntensity: 0.08,
    side: DoubleSide,
  });
  let pileGeometry: BufferGeometry | undefined;
  const lining = new MeshStandardMaterial({
    color: 0x35_0b_1d,
    roughness: 0.97,
    bumpMap: fabric.height,
    bumpScale: 0.06,
  });
  const perforation = new MeshBasicMaterial({ color: 0x28_08_14 });
  const perforationWall = new MeshStandardMaterial({
    color: 0x41_10_1a,
    roughness: 1,
  });
  const grille = new MeshStandardMaterial({
    color: 0x5c_5f_61,
    metalness: 0.85,
    roughness: 0.38,
    envMapIntensity: 0.85,
    side: DoubleSide,
  });
  // 耳側の保護グリルは外側の金属グリルより暗い仕上げ。
  const innerGrille = new MeshStandardMaterial({
    color: 0x47_49_4b,
    metalness: 0.35,
    roughness: 0.65,
    side: DoubleSide,
  });
  const polished = new MeshStandardMaterial({
    color: 0xe8_e8_e7,
    metalness: 0.58,
    roughness: 0.26,
  });
  const engravedMetal = new MeshStandardMaterial({
    color: 0xaa_ab_aa,
    metalness: 0.58,
    roughness: 0.38,
  });
  const woven = new MeshStandardMaterial({
    color: 0x2c_2f_31,
    metalness: 0.55,
    roughness: 0.57,
    alphaMap: meshTexture,
    transparent: true,
    depthWrite: false,
    forceSinglePass: true,
    side: DoubleSide,
  });
  const magnesium = new MeshStandardMaterial({
    color: 0x28_2b_2e,
    metalness: 0.5,
    roughness: 0.72,
    envMapIntensity: 0.4,
    side: DoubleSide,
  });

  const plate = (
    outline: Shape,
    depth: number,
    position: Position,
    material: Material,
    name: string,
    bevel = 0.4,
    bend?: Bend
  ) =>
    parts.mesh(
      bend
        ? bendGeometry(plateGeometry(outline, depth, bevel, bend), bend.deform)
        : parts.shared(flatPlateGeometry, outline, depth, bevel),
      material,
      position,
      name
    );
  const ovalRing = (
    outer: readonly [number, number],
    inner: readonly [number, number],
    depth: number,
    position: Position,
    material: Material,
    name: string,
    bevel = 0.4
  ) => {
    const shape = clearOval(...outer);
    const hole = new Path();
    hole.absellipse(0, 0, inner[0] / 2, inner[1] / 2, 0, Math.PI * 2, true, 0);
    shape.holes.push(hole);
    return plate(shape, depth, position, material, name, bevel);
  };

  return {
    ...parts,
    detail,
    coated,
    leather,
    microfiber,
    perforatedFabric,
    padPerforations,
    bandFabric,
    pile: () =>
      detail.add(
        parts.mesh(
          new BufferGeometry(),
          pile,
          [0, 0, 0],
          "Short individual red microfiber fibers"
        ),
        {
          radius: 61,
          center: new Vector3(0, 0, -18),
          pixels: 320,
          hideLow: true,
          build: () =>
            (pileGeometry ??= createClearMgPile(padPoint, padPerforations)),
        }
      ),
    lining,
    perforation,
    perforationWall,
    grille,
    innerGrille,
    polished,
    engravedMetal,
    woven,
    magnesium,
    plate,
    ovalRing,
    dispose() {
      detail.dispose();
      parts.dispose();
      for (const texture of Object.values(fabric)) {
        texture.dispose();
      }
      perforationMask.dispose();
      bandMask.dispose();
      grain.dispose();
      leatherColor.dispose();
      meshTexture.dispose();
    },
  };
}

export type ClearMgParts = ReturnType<typeof createClearMgParts>;

/** 布と同じ曲面を 1.2 mm 内側へずらし、布の穴の奥に見えるフォームにする。 */
export function foamCoreGeometry(surface: BufferGeometry) {
  return reshapeGeometry(surface, (geometry) => {
    const positions = geometry.getAttribute("position");
    const normals = geometry.getAttribute("normal");
    for (let index = 0; index < positions.count; index += 1) {
      positions.setXYZ(
        index,
        positions.getX(index) - normals.getX(index) * 1.2,
        positions.getY(index) - normals.getY(index) * 1.2,
        positions.getZ(index) - normals.getZ(index) * 1.2
      );
    }
  });
}

function fabricBoreGeometry() {
  return adaptiveGeometry(() =>
    latheGeometry(
      // 壁のわずかな折れは、見える精度でだけ作る。
      isResolved(0.04)
        ? [
            new Vector2(0.57, -0.035),
            new Vector2(0.43, -0.08),
            new Vector2(0.33, -0.55),
            new Vector2(0.27, -1.1),
            new Vector2(0, -1.1),
          ]
        : [
            new Vector2(0.46, -0.05),
            new Vector2(0.27, -1.1),
            new Vector2(0, -1.1),
          ],
      16
    ).rotateX(Math.PI / 2)
  );
}

export function createClearFabricBores(
  parts: ClearMgParts,
  perforations: ReturnType<typeof clearMgPadPerforations>,
  name: string
) {
  const holes = parts.instanced(
    parts.shared(fabricBoreGeometry),
    parts.perforationWall,
    perforations.length,
    name
  );
  const placement = new Object3D();
  const normalAxis = new Vector3(0, 0, 1);
  for (const [index, hole] of perforations.entries()) {
    placement.position.copy(hole.position);
    placement.quaternion.setFromUnitVectors(normalAxis, hole.normal);
    placement.updateMatrix();
    holes.setMatrixAt(index, placement.matrix);
  }
  holes.computeBoundingSphere();
  if (holes.boundingSphere) {
    const { center, radius } = holes.boundingSphere;
    // 0.86 mm の穴が 2 画素に届くまで、表布の開口と奥の暗いフォームで表現する。
    parts.detail.add(holes, {
      center,
      radius,
      pixels: ((2 * radius) / 0.86) * 2,
      hideLow: true,
    });
  }
  return holes;
}

function clearPadGeometry(columns: number, rows: number) {
  return gridGeometry((u, v) => padPoint(u * Math.PI * 2, v * Math.PI * 2), {
    columns,
    rows,
    uv: (u, v) => [u, v],
  });
}

// 布の穴の奥に暗い色だけが見える面なので、布より粗い格子で足りる。
function padFoamGeometry() {
  return foamCoreGeometry(clearPadGeometry(48, 20));
}

function padBindingGeometry() {
  const points = Array.from({ length: 129 }, (_, segment) =>
    padPoint((segment / 128) * Math.PI * 2, 0.44)
  );
  return tubeGeometry(new CatmullRomCurve3(points, true), 192, 0.12, 6, true);
}

export function createClearPad(parts: ClearMgParts) {
  const cushion = parts.mesh(
    parts.shared(clearPadGeometry, 256, 96),
    parts.perforatedFabric,
    [0, 0, 0],
    "20 mm perforated red microfiber cushion"
  );

  const holes = createClearFabricBores(
    parts,
    parts.padPerforations,
    "Recessed perforation walls and floors beneath the fabric openings"
  );
  const seam = parts.mesh(
    parts.shared(padBindingGeometry),
    parts.lining,
    [0, 0, 0],
    "Fine sewn binding around the removable cushion"
  );
  const core = parts.mesh(
    parts.shared(padFoamGeometry),
    parts.perforation,
    [0, 0, 0],
    "Dark memory foam inside the removable ear cushion"
  );
  return { cushion, holes, seam, core };
}
