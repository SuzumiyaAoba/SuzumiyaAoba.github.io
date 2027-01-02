import { BoxGeometry, Object3D, PlaneGeometry, Vector3 } from "three";
import type { BufferGeometry, Material, Matrix4 } from "three";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
import { sigmaLetteringGeometry } from "./sigma-pro-lettering";
import type { SigmaParts } from "./sigma-pro-parts";
import { SIGMA_WINDOW } from "./sigma-pro-geometry";
import { circleGeometry, ringGeometry } from "./round-geometry";
import {
  adaptiveGeometry,
  currentTolerance,
  equalAreaScale,
  fewestSegments,
  isResolved,
  withScale,
  withTolerance,
} from "./curve-detail";
import { roundedBoxGeometry } from "./rounded-box-geometry";

export const SIGMA_BOARD = {
  width: SIGMA_WINDOW.width - 0.4,
  depth: SIGMA_WINDOW.depth - 0.4,
  top: 17.15,
  thickness: 0.85,
  bevel: 0.025,
  referenceWidth: 1024,
  referenceHeight: 1536,
} as const;

/** Coordinates measured from Questyle's top view; only numeric layout data is used. */
export function sigmaBoardPoint(x: number, y: number) {
  return [
    (x / SIGMA_BOARD.referenceWidth - 0.5) * SIGMA_BOARD.width,
    SIGMA_WINDOW.z +
      (y / SIGMA_BOARD.referenceHeight - 0.5) * SIGMA_BOARD.depth,
  ] as const;
}

/** 稜線の丸みの大きさは、2 番目に長い辺でほぼ決まる。 */
function typicalSize(matrix: Matrix4) {
  const { x, y, z } = new Vector3().setFromMatrixScale(matrix);
  const [, middle = 1] = [x, y, z].toSorted((a, b) => a - b);
  return middle;
}

// 箱の寸法に対する、稜線の丸みの割合。
const edgeRounding = 0.09;
const finestDotSegments = 16;

/** 稜線の丸い箱から、基板の側の面を省く。側面は、省いた丸みの分だけ下へ延ばす。 */
function withoutBottom(box: BufferGeometry) {
  const positions = box.getAttribute("position");
  const indices = [...(box.getIndex()?.array ?? [])];
  const isBottom = (vertex: number) =>
    positions.getY(vertex) < edgeRounding - 0.499;
  const faces: number[] = [];
  for (let first = 0; first < indices.length; first += 3) {
    const face = indices.slice(first, first + 3);
    if (!face.every(isBottom)) {
      faces.push(...face);
    }
  }
  for (let vertex = 0; vertex < positions.count; vertex += 1) {
    if (isBottom(vertex)) {
      positions.setY(vertex, -0.5);
    }
  }
  box.setIndex(faces);
  return box;
}

/** 基板に載る、稜線の丸い部品。size は仕上がりの寸法。 */
function packageGeometry(size: number) {
  const tolerance = currentTolerance() / size;
  const build = () => roundedBoxGeometry(1, 1, 1, edgeRounding, 2);
  if (edgeRounding > tolerance) {
    return withTolerance(tolerance, build);
  }
  // 足の列は 1 画素より細かく、上面の広さが遠くから見た明るさを決める。
  // 見えない大きさの丸みも、上の縁には面取りとして残す。
  return withoutBottom(withTolerance(edgeRounding * 0.99, build));
}

/** ガラスの縁の網点。size は仕上がりの半径。 */
function dotGeometry(size: number) {
  return withScale(size, () => {
    const segments = fewestSegments(1, finestDotSegments);
    const radius = equalAreaScale(segments, finestDotSegments);
    return circleGeometry(radius, segments, () => segments);
  });
}

/** 印刷や配線の薄い箱。厚みが見えない精度では、上面だけにする。 */
function slabGeometry(height: number) {
  return isResolved(height)
    ? new BoxGeometry(1, 1, 1)
    : new PlaneGeometry(1, 1).rotateX(-Math.PI / 2).translate(0, 0.5, 0);
}

type Batch = {
  geometry: (size: number) => BufferGeometry;
  material: Material;
  matrices: Matrix4[];
  name: string;
};

export function createSigmaBoardParts(parts: SigmaParts) {
  const batches = new Map<string, Batch>();
  const lettering = new Map<Material, (() => BufferGeometry)[]>();
  const transform = new Object3D();
  const batch = (
    key: string,
    material: Material,
    geometry: Batch["geometry"]
  ) => {
    let value = batches.get(key);
    if (!value) {
      value = { geometry, material, matrices: [], name: key };
      batches.set(key, value);
    }
    return value;
  };
  const box = (
    x: number,
    y: number,
    width: number,
    depth: number,
    height: number,
    material: Material,
    name: string,
    lift = 0,
    rounded = true,
    angle = 0
  ) => {
    const [px, pz] = sigmaBoardPoint(x, y);
    transform.position.set(px, SIGMA_BOARD.top + height / 2 + lift, pz);
    transform.rotation.set(0, angle, 0);
    transform.scale.set(
      (width / SIGMA_BOARD.referenceWidth) * SIGMA_BOARD.width,
      height,
      (depth / SIGMA_BOARD.referenceHeight) * SIGMA_BOARD.depth
    );
    transform.updateMatrix();
    batch(`${name}:${material.uuid}`, material, (size) =>
      rounded ? packageGeometry(size) : slabGeometry(height)
    ).matrices.push(transform.matrix.clone());
  };
  const trace = (
    points: readonly (readonly [number, number])[],
    width = 1.7,
    material: Material = parts.traces,
    lift = 0.008
  ) => {
    for (let index = 1; index < points.length; index += 1) {
      const start = points[index - 1];
      const end = points[index];
      if (!(start && end)) {
        continue;
      }
      const dx = end[0] - start[0];
      const dy = end[1] - start[1];
      const xScale = SIGMA_BOARD.width / SIGMA_BOARD.referenceWidth;
      const zScale = SIGMA_BOARD.depth / SIGMA_BOARD.referenceHeight;
      box(
        (start[0] + end[0]) / 2,
        (start[1] + end[1]) / 2,
        Math.hypot(dx * xScale, dy * zScale) / xScale,
        width,
        0.012,
        material,
        material === parts.silkscreen
          ? "Geometric PCB silkscreen"
          : "Copper routing under solder mask",
        lift,
        false,
        -Math.atan2(dy * zScale, dx * xScale)
      );
    }
  };
  const outline = (x: number, y: number, width: number, depth: number) => {
    trace(
      [
        [x - width / 2, y - depth / 2],
        [x + width / 2, y - depth / 2],
        [x + width / 2, y + depth / 2],
        [x - width / 2, y + depth / 2],
        [x - width / 2, y - depth / 2],
      ],
      1.1,
      parts.silkscreen,
      0.024
    );
  };
  const passive = (
    x: number,
    y: number,
    width: number,
    depth: number,
    capacitor = false
  ) => {
    const alongX = width > depth;
    const lead = Math.min(width, depth) * 0.32;
    outline(x, y, width + 6, depth + 5);
    appendComponentLeads(x, alongX, width, lead, y, depth);
    box(
      x,
      y,
      alongX ? width - lead : width,
      alongX ? depth : depth - lead,
      capacitor ? 0.42 : 0.3,
      capacitor ? parts.ceramic : parts.packageSurface,
      capacitor ? "Multilayer ceramic capacitor" : "Thick-film chip resistor",
      0.12
    );
    if (!capacitor && width > 17) {
      box(
        x,
        y,
        alongX ? 4 : width * 0.7,
        alongX ? depth * 0.65 : 4,
        0.006,
        parts.packageInk,
        "Resistor top identification stripe",
        0.425,
        false
      );
    }
  };
  const lead = (x: number, y: number, acrossX: boolean, direction: number) => {
    box(
      x,
      y,
      acrossX ? 10 : 2,
      acrossX ? 2 : 10,
      0.12,
      parts.solder,
      "IC solder lands",
      0.015
    );
    box(
      x,
      y,
      acrossX ? 6 : 1.7,
      acrossX ? 1.7 : 6,
      0.11,
      parts.solder,
      "Gull-wing lead toe",
      0.12
    );
    box(
      x - (acrossX ? direction * 3 : 0),
      y - (acrossX ? 0 : direction * 3),
      1.7,
      1.7,
      0.37,
      parts.solder,
      "Gull-wing lead riser",
      0.12
    );
  };
  const chip = (
    x: number,
    y: number,
    width: number,
    depth: number,
    pins: number,
    name: string,
    layout: "quad" | "dual" | "sot23" = "quad"
  ) => {
    outline(x, y, width + 6, depth + 6);
    box(x, y, width, depth, 0.72, parts.packageSurface, name, 0.12);
    if (layout === "sot23") {
      lead(x - width / 2 - 5, y - depth * 0.3, true, -1);
      lead(x - width / 2 - 5, y + depth * 0.3, true, -1);
      lead(x + width / 2 + 5, y, true, 1);
      return;
    }
    for (let pin = 0; pin < pins; pin += 1) {
      const span = (pin / (pins - 1) - 0.5) * 0.8;
      for (const side of [-1, 1]) {
        if (layout === "quad") {
          lead(x + width * span, y + side * (depth / 2 + 5), false, side);
        }
        lead(x + side * (width / 2 + 5), y + depth * span, true, side);
      }
    }
    box(
      x - width * 0.35,
      y - depth * 0.35,
      3,
      3,
      0.007,
      parts.packageInk,
      "Moulded IC pin-one marker",
      0.845
    );
  };
  const text = (
    value: string,
    x: number,
    y: number,
    height: number,
    lift = 0.87,
    angle = 0,
    material: Material = parts.packageInk
  ) => {
    const [px, pz] = sigmaBoardPoint(x, y);
    const words = lettering.get(material) ?? [];
    words.push(() =>
      sigmaLetteringGeometry(value, height)
        .rotateX(-Math.PI / 2)
        .rotateY(angle)
        .translate(px, SIGMA_BOARD.top + lift, pz)
    );
    lettering.set(material, words);
  };
  const via = (x: number, y: number) => {
    const [px, pz] = sigmaBoardPoint(x, y);
    transform.position.set(px, SIGMA_BOARD.top + 0.023, pz);
    transform.rotation.set(-Math.PI / 2, 0, 0);
    transform.scale.setScalar(1);
    transform.updateMatrix();
    batch("Plated through-hole annuli", parts.solder, () =>
      ringGeometry(0.12, 0.24, 12)
    ).matrices.push(transform.matrix.clone());
  };
  const glassDot = (x: number, y: number, radius: number) => {
    const [px, pz] = sigmaBoardPoint(x, y);
    transform.position.set(px, 19.54, pz);
    transform.rotation.set(-Math.PI / 2, 0, 0);
    transform.scale.setScalar(radius);
    transform.updateMatrix();
    batch(
      "Individual ceramic frit dots beneath glass",
      parts.fritInk,
      dotGeometry
    ).matrices.push(transform.matrix.clone());
  };
  return {
    box,
    trace,
    outline,
    passive,
    chip,
    text,
    via,
    glassDot,
    finish() {
      for (const { geometry, material, matrices, name } of batches.values()) {
        const size = Math.max(...matrices.map(typicalSize));
        const mesh = parts.instanced(
          adaptiveGeometry(() => geometry(size)),
          material,
          matrices.length,
          name
        );
        for (const [index, matrix] of matrices.entries()) {
          mesh.setMatrixAt(index, matrix);
        }
        mesh.instanceMatrix.needsUpdate = true;
        mesh.computeBoundingSphere();
        if (
          material === parts.traces ||
          material === parts.silkscreen ||
          name === "Individual ceramic frit dots beneath glass"
        ) {
          mesh.userData["castShadow"] = false;
        }
      }
      for (const [material, words] of lettering) {
        const mesh = parts.mesh(
          adaptiveGeometry(() => mergeGeometries(words.map((word) => word()))),
          material,
          [0, 0, 0],
          "Solid IC and PCB lettering outlines"
        );
        mesh.userData["castShadow"] = false;
      }
    },
  };

  function appendComponentLeads(
    x: number,
    alongX: boolean,
    width: number,
    leadWidth: number,
    y: number,
    depth: number
  ) {
    for (const side of [-1, 1]) {
      const px = x + (alongX ? (side * (width - leadWidth)) / 2 : 0);
      const py = y + (alongX ? 0 : (side * (depth - leadWidth)) / 2);
      box(
        px,
        py,
        alongX ? leadWidth + 3 : width + 2,
        alongX ? depth + 2 : leadWidth + 3,
        0.1,
        parts.solder,
        "Reflow solder fillets"
      );
      box(
        px,
        py,
        alongX ? leadWidth : width,
        alongX ? depth : leadWidth,
        0.35,
        parts.solder,
        "Tinned passive end caps",
        0.1
      );
    }
  }
}

export type SigmaBoardParts = ReturnType<typeof createSigmaBoardParts>;
