import {
  Group,
  InstancedMesh,
  Mesh,
  MeshBasicMaterial,
  MeshPhysicalMaterial,
  MeshStandardMaterial,
  Shape,
} from "three";
import type { BufferGeometry, Material, Texture } from "three";
import { screwHeadGeometry } from "./hardware-geometry";
import { applySurfaceFinish } from "./surface-finish";
import { createTurnedFace } from "./turned-metal";
import { turnedProfileGeometry } from "./turned-profile";
import {
  roundedBoxGeometry,
  texturedBoxGeometry,
} from "./rounded-box-geometry";
import { projectUv, usesUv } from "./surface-uv";
import { extrudeGeometry } from "./extrude-geometry";
import { createSharedGeometries } from "./shared-geometry";
import { createPrintSheet, createPrintTexture } from "./print-image";
import type { Print } from "./print-image";
import {
  circleGeometry,
  cylinderGeometry,
  torusGeometry,
} from "./round-geometry";

export type Position = readonly [number, number, number];

function faceBevel(depth: number) {
  return Math.min(0.15, depth / 4);
}

/** 稜線を落とした、四隅の丸い板。UV は板の全体で 0 から 1 になる。 */
function facePlateGeometry(
  width: number,
  height: number,
  depth: number,
  radius: number
) {
  const x = -width / 2;
  const y = -height / 2;
  const shape = new Shape();
  shape.moveTo(x + radius, y);
  shape.lineTo(x + width - radius, y);
  shape.quadraticCurveTo(x + width, y, x + width, y + radius);
  shape.lineTo(x + width, y + height - radius);
  shape.quadraticCurveTo(x + width, y + height, x + width - radius, y + height);
  shape.lineTo(x + radius, y + height);
  shape.quadraticCurveTo(x, y + height, x, y + height - radius);
  shape.lineTo(x, y + radius);
  shape.quadraticCurveTo(x, y, x + radius, y);
  const bevel = faceBevel(depth);
  const geometry = extrudeGeometry(shape, {
    depth: depth - bevel * 2,
    bevelEnabled: true,
    bevelThickness: bevel,
    bevelSize: bevel,
    bevelSegments: 3,
    curveSegments: 16,
  });
  return projectUv(geometry, (px, py) => [(px - x) / width, (py - y) / height]);
}

export function createModelParts({
  brushed = true,
}: { brushed?: boolean } = {}) {
  const root = new Group();
  root.name = "TEAC UD-505 Silver — millimetres";
  // 内部の部品は静的。機器単位で結合しても外側の移動・表示切替を保てる。
  root.userData["audioStaticRoot"] = true;
  const geometries = new Set<BufferGeometry>();
  const textures = new Set<Texture>();
  const materials = new Set<Material>();
  const instances = new Set<InstancedMesh>();
  const shared = createSharedGeometries();
  let dialFace: ReturnType<typeof createTurnedFace> | undefined;

  const silver = new MeshPhysicalMaterial({
    color: 0xc9_cb_ce,
    metalness: 0.92,
    roughness: 0.32,
    anisotropy: 0.45,
    envMapIntensity: 1.1,
  });
  if (brushed) {
    applySurfaceFinish(silver, {
      scale: [0.08, 7, 7],
      relief: 0.028,
      roughness: 0.16,
    });
  }
  const turned = applySurfaceFinish(
    new MeshPhysicalMaterial({
      color: 0xd1_d3_d6,
      metalness: 1,
      roughness: 0.25,
      envMapIntensity: 1.15,
    }),
    { relief: 0.003, roughness: 0.035 }
  );
  const steel = new MeshStandardMaterial({
    color: 0x70_74_7a,
    metalness: 0.9,
    roughness: 0.3,
  });
  const gold = new MeshStandardMaterial({
    color: 0xcd_a6_53,
    metalness: 0.85,
    roughness: 0.28,
  });
  const footMetal = new MeshStandardMaterial({
    color: 0xc8_cc_d0,
    metalness: 0.75,
    roughness: 0.4,
    envMapIntensity: 1.2,
  });
  const black = applySurfaceFinish(
    new MeshStandardMaterial({ color: 0x10_12_16, roughness: 0.7 })
  );
  const rubber = applySurfaceFinish(
    new MeshStandardMaterial({
      color: 0x08_09_0b,
      roughness: 0.95,
    }),
    { scale: [5, 5, 5], relief: 0.007, roughness: 0.04 }
  );
  const cavity = new MeshBasicMaterial({ color: 0x03_04_05 });
  const rear = new MeshStandardMaterial({
    color: 0x1d_20_24,
    metalness: 0.3,
    roughness: 0.5,
  });
  const glass = new MeshPhysicalMaterial({
    color: 0x03_06_09,
    metalness: 0.15,
    roughness: 0.19,
    clearcoat: 1,
    clearcoatRoughness: 0.08,
  });
  const blue = new MeshBasicMaterial({
    color: 0x52_ad_ff,
    toneMapped: false,
  });
  for (const material of [
    silver,
    turned,
    steel,
    footMetal,
    gold,
    black,
    rubber,
    cavity,
    rear,
    glass,
    blue,
  ]) {
    materials.add(material);
  }

  const mesh = (
    geometry: BufferGeometry,
    material: Material,
    position: Position,
    name: string
  ) => {
    geometries.add(geometry);
    materials.add(material);
    const part = new Mesh(geometry, material);
    part.name = name;
    part.position.set(...position);
    root.add(part);
    return part;
  };

  const box = (
    size: Position,
    position: Position,
    material: Material,
    name: string,
    radius = 0.5
  ) => {
    const rounding = Math.min(radius, ...size.map((side) => side / 2));
    const geometry = usesUv(material)
      ? shared(texturedBoxGeometry, ...size, rounding)
      : shared(roundedBoxGeometry, ...size, rounding);
    return mesh(geometry, material, position, name);
  };

  const instanced = (
    geometry: BufferGeometry,
    material: Material,
    count: number,
    name: string
  ) => {
    geometries.add(geometry);
    materials.add(material);
    const part = new InstancedMesh(geometry, material, count);
    instances.add(part);
    part.name = name;
    root.add(part);
    return part;
  };

  const facePlate = (
    size: Position,
    position: Position,
    material: Material,
    name: string,
    radius: number
  ) => {
    const [x, y, z] = position;
    const [width, height, depth] = size;
    return mesh(
      shared(facePlateGeometry, width, height, depth, radius),
      material,
      [x, y, z - depth / 2 + faceBevel(depth)],
      name
    );
  };

  const cylinder = (
    radius: number,
    depth: number,
    position: Position,
    material: Material,
    name: string,
    segments = 48
  ) => {
    const part = mesh(
      shared(cylinderGeometry, radius, radius, depth, segments),
      material,
      position,
      name
    );
    part.rotation.x = Math.PI / 2;
    return part;
  };

  const disc = (
    radius: number,
    position: Position,
    material: Material,
    name: string
  ) => mesh(shared(circleGeometry, radius, 64), material, position, name);

  const ring = (
    radius: number,
    thickness: number,
    position: Position,
    material: Material,
    name: string
  ) =>
    mesh(
      shared(torusGeometry, radius, thickness, 12, 64),
      material,
      position,
      name
    );

  const lathe = (
    profile: readonly (readonly [number, number])[],
    position: Position,
    material: Material,
    name: string
  ) => {
    const part = mesh(
      shared(turnedProfileGeometry, profile),
      material,
      position,
      name
    );
    part.rotation.x = Math.PI / 2;
    return part;
  };

  const inkMaterial = (texture: Texture, illuminated = false) => {
    textures.add(texture);
    return illuminated
      ? new MeshBasicMaterial({
          map: texture,
          transparent: true,
          depthWrite: false,
          toneMapped: false,
        })
      : new MeshStandardMaterial({
          map: texture,
          transparent: true,
          depthWrite: false,
          roughness: 0.72,
          metalness: 0.08,
          polygonOffset: true,
          polygonOffsetFactor: -1,
          polygonOffsetUnits: -1,
        });
  };

  /** 曲面に貼る印字の材質。UV が 0 から 1 までの面に、印字の全体が写る。 */
  const label = (
    width: number,
    height: number,
    draw: Print["draw"],
    resolution: number
  ) => inkMaterial(createPrintTexture({ width, height, draw, resolution }));

  const print = (
    width: number,
    height: number,
    position: Position,
    draw: Print["draw"],
    name: string,
    resolution = 2048,
    illuminated = false
  ) => {
    const sheet = createPrintSheet({ width, height, draw, resolution });
    const material = inkMaterial(sheet.texture, illuminated);
    const lettering = mesh(sheet.geometry, material, position, name);
    lettering.userData["castShadow"] = false;
    return lettering;
  };

  const screw = (
    position: Position,
    face: "front" | "rear" | "top" | "bottom" | "left" | "right" = "front",
    dark = false,
    finish?: Material
  ) => {
    const group = new Group();
    group.position.set(...position);
    if (face === "rear") {
      group.rotation.y = Math.PI;
    }
    if (face === "top") {
      group.rotation.x = -Math.PI / 2;
    }
    if (face === "bottom") {
      group.rotation.x = Math.PI / 2;
    }
    if (face === "right") {
      group.rotation.y = Math.PI / 2;
    }
    if (face === "left") {
      group.rotation.y = -Math.PI / 2;
    }
    const head = mesh(
      shared(screwHeadGeometry),
      finish ?? (dark ? black : steel),
      [0, 0, 0],
      "Beveled screw head with a recessed Phillips drive"
    );
    const recess = disc(
      1.58,
      [0, 0, -0.08],
      cavity,
      "Dark floor beneath the screw drive"
    );
    group.add(head, recess);
    root.add(group);
    return group;
  };

  return {
    root,
    shared,
    mesh,
    box,
    instanced,
    facePlate,
    cylinder,
    disc,
    ring,
    lathe,
    label,
    print,
    screw,
    silver,
    turned,
    turnedFace() {
      dialFace ??= createTurnedFace();
      materials.add(dialFace.material);
      for (const texture of dialFace.textures) {
        textures.add(texture);
      }
      return dialFace.material;
    },
    steel,
    footMetal,
    gold,
    black,
    rubber,
    cavity,
    rear,
    glass,
    blue,
    dispose() {
      for (const instance of instances) {
        instance.dispose();
      }
      for (const geometry of geometries) {
        geometry.dispose();
      }
      for (const material of materials) {
        material.dispose();
      }
      for (const texture of textures) {
        texture.dispose();
      }
    },
  };
}

export type ModelParts = ReturnType<typeof createModelParts>;
