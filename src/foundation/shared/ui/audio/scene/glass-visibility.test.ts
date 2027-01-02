import {
  BackSide,
  Box3,
  DoubleSide,
  Float32BufferAttribute,
  InstancedMesh,
  Matrix4,
  Mesh,
  MeshPhysicalMaterial,
  Vector3,
} from "three";
import type { Object3D } from "three";
import { afterEach, beforeEach, expect, it, vi } from "vite-plus/test";
import { audioModels } from "../definitions/viewer";
import { loadAudioModel } from "../viewer-model-loader";
import { withTolerance } from "./curve-detail";
import { isShownThroughGlass, sealedColorOf } from "./glass-visibility";
import { stubCanvas, stubImage } from "./test-fixtures";

const tolerance = 0.05; // mm
const pixelSize = 0.3; // mm
const directionCount = 80;
// 継ぎ目のすき間からのぞくだけの部品を数えないよう、これより少ない画素は見えないものとする。
const leastPixels = 3;
// 奥をふさいだ窓で、継ぎ目から背景まで見通せてもよい画素の割合。
const seamShare = 0.001;
const goldenAngle = Math.PI * (3 - Math.sqrt(5));

beforeEach(() => {
  stubCanvas();
  stubImage();
});
afterEach(() => vi.unstubAllGlobals());

type Part = {
  mesh: Mesh;
  /** 三角形の頂点を、機器全体の座標で並べたもの。 */
  corners: Float32Array;
  /** 表だけを描く部品は 1、裏だけなら -1、両面なら 0。 */
  facing: number;
  /** じかに見えた画素と、ガラス越しに見えた画素の、すべての向きの合計。 */
  bare: number;
  glazed: number;
};
/** 平行投影で描く画面。画素の中心は整数の座標にあり、奥行きは遠いほど大きい。 */
type View = { toView: Matrix4; columns: number; rows: number };
type Visit = (pixel: number, depth: number) => void;

function isMesh(part: Object3D): part is Mesh {
  return part instanceof Mesh;
}

function materialOf({ material }: Mesh) {
  return Array.isArray(material) ? material[0] : material;
}

function isGlass({ mesh }: Part) {
  const material = materialOf(mesh);
  return material instanceof MeshPhysicalMaterial && material.transmission > 0;
}

function placementsOf(mesh: Mesh) {
  if (!(mesh instanceof InstancedMesh)) {
    return [mesh.matrixWorld];
  }
  return Array.from({ length: mesh.count }, (_, index) => {
    const placement = new Matrix4();
    mesh.getMatrixAt(index, placement);
    return placement.premultiply(mesh.matrixWorld);
  });
}

function cornersOf(mesh: Mesh) {
  const { geometry } = mesh;
  const source = geometry.index ? geometry.toNonIndexed() : geometry;
  const positions = source.getAttribute("position");
  const placements = placementsOf(mesh);
  const corners = new Float32Array(positions.count * 3 * placements.length);
  const corner = new Vector3();
  for (const [copy, placement] of placements.entries()) {
    for (let index = 0; index < positions.count; index += 1) {
      corner
        .fromBufferAttribute(positions, index)
        .applyMatrix4(placement)
        .toArray(corners, (copy * positions.count + index) * 3);
    }
  }
  return corners;
}

function facingOf(mesh: Mesh) {
  const side = materialOf(mesh)?.side;
  if (side === DoubleSide) {
    return 0;
  }
  // 鏡写しに置いた部品では、頂点の並ぶ向きも逆になる。
  const facing = Math.sign(mesh.matrixWorld.determinant());
  return side === BackSide ? -facing : facing;
}

/** 表示中の部品。半透明の印字は、ガラスの背後に写らないので除く。 */
function visibleParts(root: Object3D) {
  const parts: Part[] = [];
  root.traverseVisible((part) => {
    if (isMesh(part) && materialOf(part)?.transparent === false) {
      parts.push({
        mesh: part,
        corners: cornersOf(part),
        facing: facingOf(part),
        bare: 0,
        glazed: 0,
      });
    }
  });
  return parts;
}

/** 球の上にほぼ均等に散らばる向き。 */
function directionsAround(count: number) {
  return Array.from({ length: count }, (_, index) =>
    new Vector3().setFromSphericalCoords(
      1,
      Math.acos(1 - (2 * index + 1) / count),
      index * goldenAngle
    )
  );
}

/** direction の向きに見て、framed の部品だけがちょうど収まる画面。 */
function viewToward(direction: Vector3, framed: readonly Part[]): View {
  const toView = new Matrix4()
    .lookAt(new Vector3(), direction, new Vector3(0, 1, 0))
    .transpose()
    .premultiply(new Matrix4().makeScale(1 / pixelSize, 1 / pixelSize, -1));
  const area = new Box3();
  for (const { corners } of framed) {
    const places = new Float32BufferAttribute(corners, 3);
    places.applyMatrix4(toView);
    area.union(new Box3().setFromBufferAttribute(places));
  }
  const size = area.getSize(new Vector3()).ceil();
  toView.premultiply(
    new Matrix4().makeTranslation(-area.min.x, -area.min.y, 0)
  );
  return { toView, columns: size.x + 1, rows: size.y + 1 };
}

/** 画面の上での三角形の面積の 2 倍。裏を向いていると負になる。 */
function areaOf(a: Vector3, b: Vector3, c: Vector3) {
  return (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x);
}

/** 高さ y の水平線が辺と交わる位置。交わらなければ otherwise を返す。 */
function crossingOf(
  start: Vector3,
  end: Vector3,
  y: number,
  otherwise: number
) {
  if (start.y <= y === end.y <= y) {
    return otherwise;
  }
  return start.x + ((end.x - start.x) * (y - start.y)) / (end.y - start.y);
}

/** 三角形の内側にある画素の奥行きを、1 行ずつ渡す。 */
function paintTriangle(
  [a, b, c]: readonly [Vector3, Vector3, Vector3],
  { columns, rows }: View,
  visit: Visit
) {
  // 奥行きは、画面の上で 1 画素進むごとに一定の割合で変わる。
  const area = areaOf(a, b, c);
  const stepX = ((b.z - a.z) * (c.y - a.y) - (c.z - a.z) * (b.y - a.y)) / area;
  const stepY = ((c.z - a.z) * (b.x - a.x) - (b.z - a.z) * (c.x - a.x)) / area;
  const bottom = Math.max(0, Math.ceil(Math.min(a.y, b.y, c.y)));
  const top = Math.min(rows - 1, Math.max(a.y, b.y, c.y));
  for (let y = bottom; y <= top; y += 1) {
    const left = Math.min(
      crossingOf(a, b, y, Infinity),
      crossingOf(b, c, y, Infinity),
      crossingOf(c, a, y, Infinity)
    );
    const right = Math.max(
      crossingOf(a, b, y, -Infinity),
      crossingOf(b, c, y, -Infinity),
      crossingOf(c, a, y, -Infinity)
    );
    const end = Math.min(columns - 1, right);
    for (let x = Math.max(0, Math.ceil(left)); x <= end; x += 1) {
      visit(y * columns + x, a.z + (x - a.x) * stepX + (y - a.y) * stepY);
    }
  }
}

function paint({ corners, facing }: Part, view: View, visit: Visit) {
  const triangle = [new Vector3(), new Vector3(), new Vector3()] as const;
  for (let start = 0; start < corners.length; start += 9) {
    for (const [index, corner] of triangle.entries()) {
      corner.fromArray(corners, start + index * 3).applyMatrix4(view.toView);
    }
    const area = areaOf(...triangle);
    if (area !== 0 && area * facing >= 0) {
      paintTriangle(triangle, view, visit);
    }
  }
}

/**
 * 機器を 1 つの向きから描き、画素ごとに、最初に見える不透明な部品に数を加える。
 * ガラス越しに背景まで見通せる画素の数を返す。
 */
function look(view: View, windows: readonly Part[], solids: readonly Part[]) {
  const size = view.columns * view.rows;
  const glass = new Float32Array(size).fill(Infinity);
  const depths = new Float32Array(size).fill(Infinity);
  const nearest = new Int32Array(size).fill(-1);
  for (const part of windows) {
    paint(part, view, (pixel, depth) => {
      glass[pixel] = Math.min(glass[pixel] ?? depth, depth);
    });
  }
  for (const [index, part] of solids.entries()) {
    paint(part, view, (pixel, depth) => {
      if (depth < (depths[pixel] ?? 0)) {
        depths[pixel] = depth;
        nearest[pixel] = index;
      }
    });
  }
  let open = 0;
  for (const [pixel, index] of nearest.entries()) {
    const isGlazed = (glass[pixel] ?? 0) < (depths[pixel] ?? 0);
    const part = solids[index];
    if (part) {
      part[isGlazed ? "glazed" : "bare"] += 1;
    } else if (isGlazed) {
      open += 1;
    }
  }
  return open;
}

// システムには同じ機器を並べるので、単体の機器だけを調べる。
it.each(audioModels.filter((name) => name !== "system"))(
  "%s のガラス越しに見える部品と、じかに見える部品には、もれなく印がある",
  { timeout: 60_000 },
  async (name) => {
    const build = await loadAudioModel(name);
    const model = withTolerance(tolerance, () => build());
    model.group.updateMatrixWorld(true);
    const parts = visibleParts(model.group);
    const windows = parts.filter(isGlass);
    const solids = parts.filter((part) => !isGlass(part));
    // 印の漏れが画面に現れるのは、窓の奥と、画面には描かない部品の写る所だけになる。
    const framed = parts.filter(
      (part) => isGlass(part) || !part.mesh.layers.isEnabled(0)
    );
    let open = 0;
    for (const direction of directionsAround(
      framed.length > 0 ? directionCount : 0
    )) {
      open += look(viewToward(direction, framed), windows, solids);
    }

    const undrawn = solids.filter(
      ({ mesh, bare }) => !mesh.layers.isEnabled(0) && bare >= leastPixels
    );
    const unmarked = solids.filter(
      ({ mesh, glazed }) => !isShownThroughGlass(mesh) && glazed >= leastPixels
    );
    expect(undrawn.map(({ mesh }) => mesh.name)).toStrictEqual([]);
    expect(unmarked.map(({ mesh }) => mesh.name)).toStrictEqual([]);

    const closed = solids.reduce((sum, { glazed }) => sum + glazed, 0);
    expect(closed > 0).toBe(windows.length > 0);
    // 1 台の機器のガラスは背後の画像を共有する。1 枚でも奥をふさいだ印があれば、
    // その機器のどの窓からも、継ぎ目のほかに背景まで見通せる所があってはならない。
    const isSealed = windows.some(({ mesh }) => {
      const material = materialOf(mesh);
      return material && sealedColorOf(material) !== undefined;
    });
    expect(open).toBeLessThanOrEqual(isSealed ? closed * seamShare : Infinity);
    model.dispose();
  }
);
