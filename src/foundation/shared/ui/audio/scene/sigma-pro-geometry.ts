import { MathUtils, Path, Shape, Vector2, Vector3 } from "three";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
import { extrudeGeometry } from "./extrude-geometry";
import {
  adaptiveGeometry,
  reshapeGeometry,
  withTolerance,
} from "./curve-detail";
import { createGeometryBuilder, cutTriangles } from "./geometry-builder";
import { gridGeometry } from "./grid-geometry";
import { thinGrid } from "./thin-grid";
import { projectUv } from "./surface-uv";

export const SIGMA_WIDTH = 85;
const SIGMA_DEPTH = 155.7;
// Thickness and individual component dimensions are measured proportionally from photos.
export const SIGMA_HEIGHT = 20;
export const SIGMA_FRONT = 67.85;
export const SIGMA_REAR = -77.85;
export const SIGMA_WINDOW = { width: 81.4, depth: 115.6, z: -16 } as const;
export const SIGMA_BUTTON_X = [4.5, 14.7, 24.9, 35.1] as const;
export const SIGMA_KNOB_BORE = {
  angle: Math.PI / 6,
  z: 5.8,
  radius: 1.08,
} as const;
const KNOB_TWIST = 0.45;
export const sigmaOutputs = [
  { x: -28, y: 10.5, radius: 3.175, bezel: 8, label: "6.35mm SE" },
  { x: -10, y: 8.25, radius: 2.2, bezel: 5.4, label: "4.4mm BAL" },
  { x: 5, y: 8.25, radius: 1.75, bezel: 4.35, label: "3.5mm" },
] as const;
export const sigmaInputs = [
  { x: -32, y: 8.6, width: 3.2, height: 8.6, label: "DC 5V" },
  { x: -22.5, y: 8.6, width: 3.2, height: 8.6, label: "USB" },
  { x: -10.7, y: 8.6, radius: 4.8, bezel: 6.7, label: "S/PDIF" },
  { x: 4.8, y: 10.3, width: 8.4, height: 7.2, label: "OPT" },
  { x: 19, y: 12.2, radius: 2.2, bezel: 4.7, label: "4.4mm" },
  { x: 32.5, y: 12.2, radius: 1.75, bezel: 4.35, label: "3.5mm" },
] as const;

export function sigmaOutline(width: number, height: number, radius: number) {
  const x = width / 2;
  const y = height / 2;
  const shape = new Shape();
  shape.moveTo(-x + radius, -y);
  shape.lineTo(x - radius, -y);
  shape.quadraticCurveTo(x, -y, x, -y + radius);
  shape.lineTo(x, y - radius);
  shape.quadraticCurveTo(x, y, x - radius, y);
  shape.lineTo(-x + radius, y);
  shape.quadraticCurveTo(-x, y, -x, y - radius);
  shape.lineTo(-x, -y + radius);
  shape.quadraticCurveTo(-x, -y, -x + radius, -y);
  shape.closePath();
  return shape;
}

function roundedHole(
  x: number,
  y: number,
  width: number,
  height: number,
  radius: number
) {
  return new Path(
    sigmaOutline(width, height, radius)
      .getPoints(32)
      .map((point) => new Vector2(point.x + x, point.y + y))
  );
}

function circularHole(x: number, y: number, radius: number) {
  const hole = new Path();
  hole.absarc(x, y, radius, 0, Math.PI * 2, true);
  return hole;
}

export function sigmaPlate(shape: Shape, depth: number, bevel = 0.12) {
  const geometry = extrudeGeometry(shape, {
    depth,
    bevelEnabled: bevel > 0,
    bevelSize: bevel,
    bevelThickness: bevel,
    bevelSegments: 4,
    curveSegments: 48,
  });
  reshapeGeometry(geometry, (target) => target.translate(0, 0, -depth / 2));
  return projectUv(geometry, (x, y) => [x / 32, y / 32]);
}

export function sigmaFrontGeometry() {
  const shape = sigmaOutline(80.6, SIGMA_HEIGHT - 2.4, 0.8);
  for (const { x, y, bezel } of sigmaOutputs) {
    shape.holes.push(circularHole(x, y - 10, bezel));
  }
  shape.holes.push(circularHole(27.5, 0, 8.25));
  return sigmaPlate(shape, 1.5);
}

export function sigmaTopGeometry() {
  const shape = sigmaOutline(SIGMA_WIDTH - 0.8, 145.3, 2.2);
  shape.holes.push(
    roundedHole(0, 11, SIGMA_WINDOW.width, SIGMA_WINDOW.depth, 2)
  );
  shape.holes.push(roundedHole(-20.8, -59.2, 35.6, 16.6, 1.35));
  for (const x of SIGMA_BUTTON_X) {
    shape.holes.push(circularHole(x, -62, 3.35));
  }
  return sigmaPlate(shape, 1.1);
}

export function sigmaSideGeometry() {
  const shape = sigmaOutline(SIGMA_DEPTH - 0.5, SIGMA_HEIGHT - 0.4, 2);
  shape.holes.push(roundedHole(-72.6, 0, 5.6, 13.5, 1.9));
  for (const y of [-4.3, 4.3]) {
    shape.holes.push(circularHole(-59.5, y, 1.15));
  }
  return sigmaPlate(shape, 2.15, 0.2);
}

export function sigmaRearGeometry() {
  const shape = sigmaOutline(82.4, SIGMA_HEIGHT - 1.4, 1.4);
  for (const input of sigmaInputs) {
    if ("radius" in input) {
      shape.holes.push(circularHole(input.x, input.y - 10, input.bezel));
    } else {
      shape.holes.push(
        roundedHole(
          input.x,
          input.y - 10,
          input.width,
          input.height,
          input.label === "OPT" ? 0.4 : 1.55
        )
      );
    }
  }
  return sigmaPlate(shape, 1.5);
}

const KNOB_LENGTH = 9.3;
const KNOB_GROOVES = 72;
// 溝 1 本を 8 列に分ける。溝のねじれは緩いので、奥行きは粗くてよい。
const knobColumns = KNOB_GROOVES * 8;
const knobBody = { start: 0.55, length: 8.15, rows: 16 } as const;
const knobBodyZ = (row: number) =>
  knobBody.start + (knobBody.length * row) / knobBody.rows;
const knobProfile = [
  [0, 7.65],
  [0.3, 7.95],
  ...Array.from(
    { length: knobBody.rows + 1 },
    (_, row) => [knobBodyZ(row), 8.05] as const
  ),
  [9, 7.95],
  [KNOB_LENGTH, 7.65],
] as const;
// 止めねじ穴のまわり。溝 6 本ぶんの幅で、胴の 8 段目から 13 段目まで。
const knobPatch = { columns: [0, 48], rows: [8, 13] } as const;

function knobPoint(turn: number, z: number, radius: number, isEnd = false) {
  const phase = turn * Math.PI * 2;
  const angle = phase + (z / KNOB_LENGTH) * KNOB_TWIST;
  const groove = (0.5 + 0.5 * Math.cos(phase * KNOB_GROOVES)) ** 4;
  const distance = radius - (isEnd ? 0 : groove * 0.14);
  return new Vector3(Math.cos(angle) * distance, Math.sin(angle) * distance, z);
}

/** 止めねじ穴のまわりだけを細かく分け、穴の中の三角形を除く。 */
function knobBoreGeometry() {
  const [from, to] = knobPatch.columns;
  const [low, high] = knobPatch.rows;
  const patch = gridGeometry(
    (u, v) =>
      knobPoint(
        MathUtils.lerp(from, to, u) / knobColumns,
        MathUtils.lerp(knobBodyZ(low), knobBodyZ(high), v),
        8.05
      ),
    {
      columns: to - from,
      rows: 24,
      uv: (u, _, { z }) => [
        MathUtils.lerp(from, to, u) / knobColumns,
        z / KNOB_LENGTH,
      ],
    }
  );
  const { angle, z, radius } = SIGMA_KNOB_BORE;
  const axis = new Vector3(Math.cos(angle), Math.sin(angle), 0);
  return cutTriangles(
    patch,
    (center) =>
      Math.hypot(axis.x * center.y - axis.y * center.x, center.z - z) < radius
  );
}

function buildKnob() {
  const builder = createGeometryBuilder();
  const last = knobProfile.length - 1;
  for (const [row, [z, radius]] of knobProfile.entries()) {
    for (let column = 0; column <= knobColumns; column += 1) {
      const turn = column / knobColumns;
      const isEnd = row === 0 || row === last;
      const point = knobPoint(turn, z, radius, isEnd);
      const d = builder.addVertex(point, point, turn, z / KNOB_LENGTH);
      if (row > 0 && column > 0) {
        const b = d - knobColumns - 1;
        builder.indices.push(b - 1, b, d - 1, d - 1, b, d);
      }
    }
  }
  const knurl = builder.build();
  knurl.computeVertexNormals();
  const [low, high] = knobPatch.rows;
  const body = thinGrid(knurl, {
    columns: knobColumns,
    rows: last,
    vertexAt: (column, row) => row * (knobColumns + 1) + column,
    opening: { columns: knobPatch.columns, rows: [low + 2, high + 2] },
  });
  // 穴の縁は粗くしても、細い輪の下に隠れる大きさに保つ。
  return mergeGeometries([body, withTolerance(0, knobBoreGeometry)]);
}

/** 斜めに走る切削溝と、側面から開く止めねじ穴を実形状にする。 */
export function sigmaKnobGeometry() {
  return adaptiveGeometry(buildKnob);
}
