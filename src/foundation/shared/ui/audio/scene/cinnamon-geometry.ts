import {
  BufferGeometry,
  BoxGeometry,
  Float32BufferAttribute,
  SphereGeometry,
  MathUtils,
  Path,
  Shape,
  Vector2,
  Vector3,
} from "three";

import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
import { extrudeGeometry } from "./extrude-geometry";
import { adaptiveGeometry, arcSegments } from "./curve-detail";
import { flipWinding } from "./geometry-builder";
import { gridGeometry } from "./grid-geometry";

export type CinnamonConnector = "usb-a" | "usb-b";

/** USB-A の長方形と USB-B の面取り形状を、中空の金属シェルにする。 */
export function cinnamonShieldGeometry(type: CinnamonConnector) {
  if (type === "usb-a") {
    return cinnamonUsbAShield();
  }
  // USB 2.0 Series B: 8 × 7.25 mm, 0.3 mm folded sheet.
  // The tiny opening along the bottom is the actual folded-sheet seam.
  const profile = [
    [-0.025, -3.625],
    [-4, -3.625],
    [-4, 1.975],
    [-2.35, 3.625],
    [2.35, 3.625],
    [4, 1.975],
    [4, -3.625],
    [0.025, -3.625],
    [0.025, -3.325],
    [3.7, -3.325],
    [3.7, 1.85],
    [2.225, 3.325],
    [-2.225, 3.325],
    [-3.7, 1.85],
    [-3.7, -3.325],
    [-0.025, -3.325],
  ];
  const shape = new Shape(profile.map(([x, y]) => new Vector2(x, y)));
  return extrudeGeometry(shape, {
    depth: 12,
    bevelEnabled: true,
    bevelSize: 0.035,
    bevelThickness: 0.035,
    bevelSegments: 2,
  });
}

/** USB-A の保持ばねが掛かる上下二組の開口も板厚を持つ。 */
function cinnamonUsbAShield() {
  return adaptiveGeometry(buildUsbAShield);
}

function buildUsbAShield() {
  const pieces: BufferGeometry[] = [];
  for (const side of [-1, 1]) {
    const plate = new Shape();
    plate.moveTo(-6, -12);
    plate.lineTo(6, -12);
    plate.lineTo(6, 0);
    plate.lineTo(-6, 0);
    plate.closePath();
    for (const x of [-2.6, 2.6]) {
      const hole = new Path();
      hole.moveTo(x - 1, -6.8);
      hole.lineTo(x - 1, -4.8);
      hole.lineTo(x + 1, -4.8);
      hole.lineTo(x + 1, -6.8);
      hole.closePath();
      plate.holes.push(hole);
    }
    const stamp = new Path();
    stamp.absellipse(0, -9.4, 0.75, 0.28, 0, Math.PI * 2, true, 0);
    plate.holes.push(stamp);
    // The inside of the lower hemisphere is the shallow stamped depression.
    const depression = flipWinding(
      new SphereGeometry(
        1,
        arcSegments(0.75, 24),
        arcSegments(0.75, 12, Math.PI / 2),
        0,
        Math.PI * 2,
        Math.PI / 2,
        Math.PI / 2
      )
    );
    depression.scale(0.75, 0.16, 0.28);
    const normals = depression.getAttribute("normal");
    for (let index = 0; index < normals.count; index += 1) {
      normals.setXYZ(
        index,
        -normals.getX(index),
        -normals.getY(index),
        -normals.getZ(index)
      );
    }
    if (side < 0) {
      depression.rotateZ(Math.PI);
    }
    depression.translate(0, side * 2.25, 9.4);
    pieces.push(depression);
    const face = extrudeGeometry(plate, {
      depth: 0.3,
      bevelEnabled: false,
    });
    face.rotateX(-Math.PI / 2);
    if (side < 0) {
      face.rotateZ(Math.PI);
    }
    face.translate(0, side * 1.95, 0);
    pieces.push(face);
    const edge = new BoxGeometry(0.3, 3.9, 12);
    edge.translate(side * 5.85, 0, 6);
    pieces.push(edge);
  }
  const geometry = mergeGeometries(pieces);
  for (const piece of pieces) {
    piece.dispose();
  }
  return geometry;
}

export const cinnamonShoulder = 12;
export const cinnamonCableRadius = 3.1;
export const cinnamonPlugProfile = {
  "usb-a": { width: 8, height: 4.4, taperStart: 17, seam: 23.5, tail: 34 },
  "usb-b": { width: 5.6, height: 6, taperStart: 25, seam: 25.5, tail: 40 },
} as const;

function housingSection(type: CinnamonConnector, z: number) {
  const profile = cinnamonPlugProfile[type];
  const taper = MathUtils.smoothstep(z, profile.taperStart, profile.tail);
  const roll =
    0.94 +
    0.06 * Math.sin((Math.min(1, (z - cinnamonShoulder) / 0.7) * Math.PI) / 2);
  return {
    width: MathUtils.lerp(profile.width, 3.9, taper) * roll,
    height: MathUtils.lerp(profile.height, 3.9, taper) * roll,
    power: MathUtils.lerp(0.35, 1, taper),
  };
}

function housingPoint(type: CinnamonConnector, angle: number, z: number) {
  const { width, height, power } = housingSection(type, z);
  const cosine = Math.cos(angle);
  const sine = Math.sin(angle);
  return new Vector3(
    Math.sign(cosine) * Math.abs(cosine) ** power * width,
    Math.sign(sine) * Math.abs(sine) ** power * height,
    z
  );
}

/** The rounded shoulder, red/black join and round cable outlet share one surface. */
export function cinnamonHousingGeometry(
  type: CinnamonConnector,
  section: "cover" | "boot"
) {
  const { seam, tail } = cinnamonPlugProfile[type];
  const isBoot = section === "boot";
  const surface = (u: number, v: number) => {
    const angle = u * Math.PI * 2;
    const join = seam + 6 * Math.abs(Math.sin(angle)) ** 4;
    const z = isBoot
      ? MathUtils.lerp(join, tail, v)
      : MathUtils.lerp(cinnamonShoulder, join, v);
    return housingPoint(type, angle, z);
  };
  // A flat annular lip surrounds the jacket where it leaves each rubber boot.
  const lip = (u: number) => {
    const angle = u * Math.PI * 2;
    return new Vector3(
      cinnamonCableRadius * Math.cos(angle),
      cinnamonCableRadius * Math.sin(angle),
      tail
    );
  };
  const shoulder = () => new Vector3(0, 0, cinnamonShoulder);
  return gridGeometry(surface, {
    columns: 128,
    rows: 48,
    ends: isBoot ? [undefined, lip] : [shoulder],
  });
}

/** 印字を湾曲した赤い塗装面へ密着させる。 */
export function cinnamonMarkGeometry(type: CinnamonConnector) {
  const width = type === "usb-a" ? 11.5 : 8;
  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];
  const segments = 32;
  for (let row = 0; row <= segments; row += 1) {
    for (let column = 0; column <= segments; column += 1) {
      const x = (column / segments - 0.5) * width;
      const z = 14 + (row / segments) * (type === "usb-a" ? 11 : 14);
      const section = housingSection(type, z);
      const y =
        section.height *
        (1 - Math.abs(x / section.width) ** (2 / section.power)) **
          (section.power / 2);
      positions.push(x, y + 0.014, z);
      uvs.push(column / segments, 1 - row / segments);
      if (row < segments && column < segments) {
        const first = row * (segments + 1) + column;
        const next = first + segments + 1;
        indices.push(first, next, first + 1, first + 1, next, next + 1);
      }
    }
  }
  const geometry = new BufferGeometry();
  geometry.setAttribute("position", new Float32BufferAttribute(positions, 3));
  geometry.setAttribute("uv", new Float32BufferAttribute(uvs, 2));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  return geometry;
}
