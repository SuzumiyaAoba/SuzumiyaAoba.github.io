import { Shape, Vector3 } from "three";
import { adaptiveGeometry, arcSegments } from "./curve-detail";
import { extrudeGeometry } from "./extrude-geometry";
import { createGeometryBuilder } from "./geometry-builder";
import type { GeometryBuilder } from "./geometry-builder";
import { cornerAt, isSmooth, surfacePointOf } from "./outline";

// カップリングの外面。x は深さ、y は半径。径とロック溝が変わる位置だけで区切る。
const couplingProfile = [
  { x: 0, y: 6.05 },
  { x: 0.6, y: 6.2 },
  { x: 1.2, y: 5.95 },
  { x: 3.75, y: 5.95 },
  { x: 5.85, y: 5.95 },
  { x: 7.2, y: 5.95 },
  { x: 7.8, y: 6.9 },
  { x: 12, y: 6.9 },
  { x: 12.6, y: 6.36 },
] as const;
const couplingBore = 4.95;
const couplingColumns = 256;
// これより浅い段は丸みとして法線をつなぐ。
const couplingCrease = Math.cos(Math.PI / 5);

/** 円周を 256 に分けた升に、筒の壁があるか。向かい合う 2 か所に L 字の溝を切る。 */
function hasCouplingWall(column: number, row: number) {
  const start = couplingProfile[row];
  const end = couplingProfile[row + 1];
  if (!start || !end) {
    return false;
  }
  const angle =
    (((column + 0.5) / couplingColumns) * Math.PI * 2 + Math.PI * 2) % Math.PI;
  const relative = angle > Math.PI / 2 ? angle - Math.PI : angle;
  const z = (start.x + end.x) / 2;
  const entry = Math.abs(relative + Math.PI / 4) < 0.19 && z < 5.85;
  const lock =
    relative >= -Math.PI / 4 && relative < 0.2 && z >= 3.75 && z < 5.85;
  return !entry && !lock;
}

/** 断面の 1 点。before と after は、前後の辺の法線。 */
type Ring = { z: number; radius: number; before: Vector3; after: Vector3 };

function directionOf(column: number) {
  const angle = (column / couplingColumns) * Math.PI * 2;
  return new Vector3(Math.cos(angle), Math.sin(angle), 0);
}

function ringPoint(direction: Vector3, radius: number, z: number) {
  return direction.clone().multiplyScalar(radius).setZ(z);
}

/** 表から見て反時計回りの 4 点に面を張る。normalAt は点の番号から法線を返す。 */
function addQuad(
  { addVertex, indices }: GeometryBuilder,
  points: readonly Vector3[],
  normalAt: (corner: number) => Vector3
) {
  const [a = 0, b = 0, c = 0, d = 0] = points.map((point, corner) =>
    addVertex(point, normalAt(corner))
  );
  indices.push(a, b, c, a, c, d);
}

/** 断面の row 番目の辺を、円周の start から end まで張る。溝に面した側も閉じる。 */
function addWall(
  builder: GeometryBuilder,
  rings: readonly Ring[],
  row: number,
  [start, end]: readonly [number, number]
) {
  const near = rings[row];
  const far = rings[row + 1];
  if (!near || !far || !hasCouplingWall(start, row)) {
    return;
  }
  const from = directionOf(start);
  const to = directionOf(end);
  const a = ringPoint(from, near.radius, near.z);
  const b = ringPoint(to, near.radius, near.z);
  const c = ringPoint(to, far.radius, far.z);
  const d = ringPoint(from, far.radius, far.z);
  const ai = ringPoint(from, couplingBore, near.z);
  const bi = ringPoint(to, couplingBore, near.z);
  const ci = ringPoint(to, couplingBore, far.z);
  const di = ringPoint(from, couplingBore, far.z);
  addQuad(builder, [a, b, c, d], (corner) => {
    const slope = corner < 2 ? near.after : far.before;
    const direction = corner === 0 || corner === 3 ? from : to;
    return ringPoint(direction, slope.y, slope.x);
  });
  addQuad(builder, [bi, ai, di, ci], (corner) =>
    (corner === 1 || corner === 2 ? from : to).clone().negate()
  );
  if (!hasCouplingWall(start, row - 1)) {
    addQuad(builder, [b, a, ai, bi], () => new Vector3(0, 0, -1));
  }
  if (!hasCouplingWall(start, row + 1)) {
    addQuad(builder, [d, c, ci, di], () => new Vector3(0, 0, 1));
  }
  if (!hasCouplingWall(start - 1, row)) {
    addQuad(builder, [a, d, di, ai], () => new Vector3(from.y, -from.x, 0));
  }
  if (!hasCouplingWall(end, row)) {
    addQuad(builder, [c, b, bi, ci], () => new Vector3(-to.y, to.x, 0));
  }
}

/** 両側の L 字ロック溝を貫通させた BNC カップリング。 */
export function bncBayonetGeometry() {
  return adaptiveGeometry(() => {
    const builder = createGeometryBuilder();
    const rings = couplingProfile.map((point, row): Ring => {
      const corner = cornerAt(
        couplingProfile[row - 1] ?? { x: point.x, y: point.y - 1 },
        point,
        couplingProfile[row + 1] ?? { x: point.x, y: point.y - 1 }
      );
      const smooth = isSmooth(corner, couplingCrease);
      const { before, after } = surfacePointOf(corner, 0, smooth);
      return { z: point.x, radius: point.y, before, after };
    });
    // 円周の分割は精度に合わせて減らし、溝の両端の位置だけは必ず残す。
    const stride = couplingColumns / arcSegments(6.9, couplingColumns);
    const columns = Array.from(
      { length: couplingColumns + 1 },
      (_, column) => column
    ).filter(
      (column) =>
        column % stride === 0 ||
        rings.some(
          (_, row) =>
            hasCouplingWall(column, row) !== hasCouplingWall(column - 1, row)
        )
    );
    for (const [index, end] of columns.slice(1).entries()) {
      const start = columns[index] ?? end;
      for (const row of rings.keys()) {
        addWall(builder, rings, row, [start, end]);
      }
    }
    return builder.build();
  });
}

/** Four spring leaves engage the inside of the jack barrel. */
export function bncGroundContactGeometry() {
  const leaves: Shape[] = [];
  for (let index = 0; index < 4; index += 1) {
    const start = (index * Math.PI) / 2 + 0.028;
    const end = ((index + 1) * Math.PI) / 2 - 0.028;
    const leaf = new Shape();
    leaf.absarc(0, 0, 4.07, start, end, false);
    leaf.absarc(0, 0, 3.5, end, start, true);
    leaf.closePath();
    leaves.push(leaf);
  }
  return extrudeGeometry(leaves, {
    depth: 8.4,
    bevelEnabled: true,
    bevelSize: 0.035,
    bevelThickness: 0.035,
    bevelSegments: 2,
    curveSegments: 32,
  });
}
