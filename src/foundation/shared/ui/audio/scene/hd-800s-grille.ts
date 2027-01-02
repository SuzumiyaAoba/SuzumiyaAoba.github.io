import {
  BufferGeometry,
  Float32BufferAttribute,
  Vector2,
  Vector3,
} from "three";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
import {
  adaptiveGeometry,
  arcSegments,
  equalAreaScale,
  isResolved,
} from "./curve-detail";
import { createGeometryBuilder } from "./geometry-builder";
import { hd800sGrille, hd800sGrilleHoles } from "./hd-800s-grille-layout";
import { triangulatePlate } from "./triangulate-plate";

export function hd800sGrilleHeight(x: number, y: number) {
  return 6 * Math.max(0, 1 - (x * x + y * y) / hd800sGrille.radius ** 2);
}

// z = 6(1 − r²/R²) の法線。三角形の対角線や穴の配置で反射を変えない。
export function hd800sGrilleNormal(x: number, y: number, target: Vector3) {
  const slope = 12 / hd800sGrille.radius ** 2;
  return target.set(slope * x, slope * y, 1).normalize();
}

/** 丸穴を六角配置した一枚のドーム状金網。縁・面取り・穴壁・裏面を連続させる。 */
export function hd800sPerforatedGrille() {
  return adaptiveGeometry(buildPerforatedGrille);
}

const finestHoleSegments = 24;

function circleAt(x: number, y: number, radius: number, segments: number) {
  return Array.from({ length: segments }, (_, segment) => {
    const angle = (segment / segments) * Math.PI * 2;
    return new Vector2(
      x + Math.cos(angle) * radius,
      y + Math.sin(angle) * radius
    );
  });
}

/** 穴の開いた表の面と、その裏返しの裏の面。 */
function buildFaces(loops: Vector2[][]) {
  const builder = createGeometryBuilder();
  const triangles = triangulatePlate(loops);
  const points = loops.flat();
  const normal = new Vector3();
  for (const facing of [1, -1]) {
    const drop = facing > 0 ? 0 : hd800sGrille.depth;
    const vertices = points.map(({ x, y }) => {
      hd800sGrilleNormal(x, y, normal).multiplyScalar(facing);
      const z = hd800sGrilleHeight(x, y) - drop;
      return builder.addVertex({ x, y, z }, normal);
    });
    for (const triangle of triangles) {
      const corners = facing > 0 ? triangle : triangle.toReversed();
      builder.indices.push(
        ...corners.flatMap((index) => vertices[index] ?? [])
      );
    }
  }
  return builder.build();
}

function buildPerforatedGrille() {
  const { radius, bevel, depth, hole } = hd800sGrille;
  const isBeveled = isResolved(bevel);
  const rimSegments = arcSegments(radius, 192);
  const holeSegments = arcSegments(hole + bevel, finestHoleSegments);
  const scale = equalAreaScale(holeSegments, finestHoleSegments);
  const throat = hole * scale;
  const opening = (hole + (isBeveled ? bevel : bevel / 2)) * scale;
  const holes = hd800sGrilleHoles();
  // 外周も穴も側壁と同じ頂点を通し、輪郭に隙間を残さない。
  const faces = buildFaces([
    circleAt(0, 0, radius, rimSegments).toReversed(),
    ...holes.map(({ x, y }) => circleAt(x, y, opening, holeSegments)),
  ]);
  const positions: number[] = [];
  const indices: number[] = [];
  const wall = isBeveled
    ? ([
        [opening, 0],
        [throat, -0.04],
        [throat, -0.26],
        [opening, -depth],
      ] as const)
    : ([
        [opening, 0],
        [opening, -depth],
      ] as const);
  for (const { x, y } of holes) {
    addWall(positions, indices, x, y, wall, holeSegments);
  }
  addWall(
    positions,
    indices,
    0,
    0,
    [
      [radius, -depth],
      [radius, 0],
    ],
    rimSegments
  );
  const walls = new BufferGeometry();
  walls.setAttribute("position", new Float32BufferAttribute(positions, 3));
  walls.setIndex(indices);
  walls.computeVertexNormals();
  const geometry = mergeGeometries([faces, walls]);
  faces.dispose();
  walls.dispose();
  return geometry;
}

function addWall(
  positions: number[],
  indices: number[],
  x: number,
  y: number,
  profile: readonly (readonly [number, number])[],
  segments: number
) {
  const start = positions.length / 3;
  for (const [radius, depth] of profile) {
    for (const point of circleAt(x, y, radius, segments)) {
      const height = hd800sGrilleHeight(point.x, point.y);
      positions.push(point.x, point.y, height + depth);
    }
  }
  for (let row = 0; row < profile.length - 1; row += 1) {
    for (let segment = 0; segment < segments; segment += 1) {
      const a = start + row * segments + segment;
      const next = start + row * segments + ((segment + 1) % segments);
      indices.push(a, next, a + segments, next, next + segments, a + segments);
    }
  }
}
