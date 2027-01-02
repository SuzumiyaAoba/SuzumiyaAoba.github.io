import { Box2, ShapeUtils, Vector2, Vector3 } from "three";
import type { ExtrudeGeometryOptions, Shape } from "three";
import type { Bend } from "./bend-geometry";
import {
  adaptiveGeometry,
  isResolved,
  isUntwisted,
  thinLines,
  withTolerance,
} from "./curve-detail";
import type { SurfacePoint } from "./curve-detail";
import { createGeometryBuilder } from "./geometry-builder";
import type { GeometryBuilder } from "./geometry-builder";
import {
  coincident,
  cornerAt,
  isLandmark,
  isSmooth,
  surfacePointOf,
} from "./outline";
import type { Corner, Point } from "./outline";
import { contains, coversPlate, triangulatePlate } from "./triangulate-plate";

/** 側面の段。below / above は前後の面の法線で、x は輪郭の外へ、y は厚みの方向へ向かう。 */
type Layer = { offset: number; z: number; below: Point; above: Point };

type Outlines = readonly (readonly Corner[])[];

type ExtrudeOptions = Pick<
  ExtrudeGeometryOptions,
  | "depth"
  | "steps"
  | "curveSegments"
  | "bevelEnabled"
  | "bevelThickness"
  | "bevelSize"
  | "bevelSegments"
> & {
  /** 丸みをならさず、面ごとに平らな陰影にする。 */
  flat?: boolean;
  /** 作った後に bendGeometry で行う曲げ加工。蓋も曲面に沿うように切り分ける。穴のある輪郭には使えない。 */
  bend?: Bend;
};

/** 輪郭を間引くときに比べる断面。lid と wall は、蓋と壁の位置まで輪郭を広げる幅。 */
type Section = {
  lid: number;
  wall: number;
  /** 蓋の高さ。背面、前面の順。 */
  lids: readonly number[];
  /** 壁の段の高さ。 */
  walls: readonly number[];
  creaseCosine: number;
  bend?: Bend | undefined;
};

// 面の向きの変化が 45° 未満なら、曲面の途中とみなして法線をならす。
// 45° ちょうどは、輪郭では面取りした角、断面では 2 分割の丸みを表す。
const outlineCrease = Math.cos(Math.PI / 4 - 0.01);
const bevelCrease = Math.cos(Math.PI / 4 + 0.01);
// 曲がる区間で蓋を切り分ける数の上限。
const finestCuts = 256;

function cornersOf(points: readonly Vector2[], clockwise: boolean) {
  const loop = points.filter((point, index) => {
    const previous = points.at(index - 1);
    return !previous || point.distanceTo(previous) > coincident;
  });
  if (ShapeUtils.isClockWise(loop) !== clockwise) {
    loop.reverse();
  }
  return loop.map((point, index) =>
    cornerAt(
      loop.at(index - 1) ?? point,
      point,
      loop[index + 1] ?? loop[0] ?? point
    )
  );
}

function bentPoint(
  { position, before, after }: SurfacePoint,
  z: number,
  bend: Bend
): SurfacePoint {
  const [start, end] = [before, after].map((direction) => {
    const moved = position.clone().setZ(z);
    const normal = direction.clone();
    bend.deform(moved, normal);
    return { moved, normal: normal.normalize() };
  });
  return {
    position: start?.moved ?? position,
    before: start?.normal ?? before,
    after: end?.normal ?? after,
  };
}

/** 蓋の上の点を曲げる。蓋の法線は、輪郭の向きによらず厚みの方向を向く。 */
function bentFace(
  line: readonly Pick<SurfacePoint, "position">[],
  z: number,
  bend: Bend
) {
  // 表と裏は同じだけ曲がるので、向きの符号は間引きの判定に影響しない。
  const facing = new Vector3(0, 0, 1);
  return line.map(({ position }) =>
    bentPoint({ position, before: facing, after: facing }, z, bend)
  );
}

/** 形が変わらないかを比べる、蓋と壁の縁の線。曲げる形では、曲げた後の線を段ごとに比べる。 */
function comparedLines(
  loop: readonly Corner[],
  { lid, wall, lids, walls, creaseCosine, bend }: Section
) {
  const [lidLine = [], wallLine = []] = [lid, wall].map((offset) =>
    loop.map((corner) =>
      surfacePointOf(corner, offset, isSmooth(corner, creaseCosine))
    )
  );
  if (!bend) {
    return { lidLines: lid === wall ? [] : [lidLine], wallLines: [wallLine] };
  }
  return {
    lidLines: lids.map((z) => bentFace(lidLine, z, bend)),
    wallLines: walls.map((z) =>
      wallLine.map((point) => bentPoint(point, z, bend))
    ),
  };
}

/** 蓋を切り分ける高さ。輪郭の点だけで張った三角形は、曲がる区間で面から離れる。 */
function cutsOf(
  outline: readonly Vector2[],
  { lids, bend }: Section
): readonly number[] {
  if (!bend) {
    return [];
  }
  const { from, to } = bend;
  const { min, max } = new Box2().setFromPoints([...outline]);
  // 曲がらない区間は幅によらず平らなので、曲がる区間の幅だけで比べる。
  const bent = new Box2().setFromPoints(
    crossCuts(outline, [from, to]).filter(({ y }) => y >= from && y <= to)
  );
  const heights = [
    min.y,
    ...Array.from(
      { length: finestCuts + 1 },
      (_, index) => from + ((to - from) * index) / finestCuts
    ),
    max.y,
  ];
  const edges = lids.map((z) => {
    const [left = [], right = []] = [bent.min.x, bent.max.x].map((x) =>
      bentFace(
        heights.map((y) => ({ position: new Vector3(x, y, z) })),
        z,
        bend
      )
    );
    return [left, right] as const;
  });
  const isFlat = (start: number, end: number) =>
    edges.every(([left, right]) => isUntwisted(left, right, start, end));
  return thinLines(edges.flat(), [0, heights.length - 1], isFlat)
    .slice(1, -1)
    .flatMap((index) => heights[index] ?? []);
}

/** 輪郭が cuts の高さと交わる所に点を足す。すぐそばにある点は、その高さにそろえる。 */
function crossCuts(outline: readonly Vector2[], cuts: readonly number[]) {
  const aligned = outline.map(({ x, y }) => {
    const nearby = cuts.find((cut) => Math.abs(cut - y) <= coincident);
    return new Vector2(x, nearby ?? y);
  });
  return aligned.flatMap((end, index) => {
    const start = aligned.at(index - 1) ?? end;
    const crossings = cuts
      .filter((y) => (start.y - y) * (end.y - y) < 0)
      .map((y) => {
        const ratio = (y - start.y) / (end.y - start.y);
        return new Vector2(start.x + (end.x - start.x) * ratio, y);
      });
    return [...(start.y < end.y ? crossings : crossings.toReversed()), end];
  });
}

/** 蓋の縁と壁の線を同時に比べ、どちらの形も変わらない点だけを省く。 */
function thinCorners(
  corners: readonly Corner[],
  section: Section,
  cuts: readonly number[]
) {
  const marked = corners.flatMap((corner, index) =>
    isLandmark(corner, section.creaseCosine) || cuts.includes(corner.point.y)
      ? [index]
      : []
  );
  const [first = 0] = marked;
  // 一周して始点へ戻る並びにし、つなぎ目もほかの区間と同じ条件で間引く。
  const loop = [...corners.slice(first), ...corners.slice(0, first + 1)];
  const landmarks = [...marked.map((index) => index - first), corners.length];
  const { lidLines, wallLines } = comparedLines(loop, section);
  const isFlat = (start: number, end: number) =>
    wallLines.every((line, row) => {
      const next = wallLines[row + 1];
      return !next || isUntwisted(line, next, start, end);
    });
  return thinLines([...lidLines, ...wallLines], landmarks, isFlat)
    .slice(0, -1)
    .flatMap((index) => loop[index] ?? []);
}

/** 背面の面取り・壁・前面の面取りを順に並べた断面。x は輪郭を広げる幅、y は高さ。 */
function profileOf({
  depth = 1,
  steps = 1,
  bevelThickness = 0.2,
  bevelSize = bevelThickness - 0.1,
  bevelEnabled = true,
  bevelSegments = 3,
}: ExtrudeOptions) {
  const wall = bevelEnabled ? bevelSize : 0;
  const count = bevelEnabled ? bevelSegments : 0;
  const bevel = Array.from({ length: count }, (_, index) => {
    const angle = ((index / count) * Math.PI) / 2;
    return { x: wall * Math.sin(angle), y: bevelThickness * Math.cos(angle) };
  });
  return [
    ...bevel.map(({ x, y }) => new Vector2(x, -y)),
    ...Array.from(
      { length: steps + 1 },
      (_, step) => new Vector2(wall, (depth * step) / steps)
    ),
    ...bevel.toReversed().map(({ x, y }) => new Vector2(x, depth + y)),
  ].filter((point, index, all) => {
    const previous = all[index - 1];
    return !previous || point.distanceTo(previous) > coincident;
  });
}

function layersOf(options: ExtrudeOptions): Layer[] {
  const points = profileOf(options);
  const crease = options.flat ? 1 : bevelCrease;
  const layers = points.map((point, index): Layer => {
    // 両端の先に蓋の面を延ばすと、蓋と面取りの間も同じ規則で扱える。
    const lid = new Vector2(point.x - 1, point.y);
    // 上から下へたどると、左側の法線が輪郭の外を向く。
    const corner = cornerAt(
      points[index + 1] ?? lid,
      point,
      points[index - 1] ?? lid
    );
    const { before, after } = surfacePointOf(
      corner,
      0,
      isSmooth(corner, crease)
    );
    return { offset: point.x, z: point.y, below: after, above: before };
  });
  const wall = Math.max(...layers.map(({ offset }) => offset));
  const back = layers[0]?.z ?? 0;
  const front = layers.at(-1)?.z ?? 0;
  const walls = layers.filter(({ offset }) => offset === wall);
  const isHidden =
    walls.length < layers.length && !isResolved(Math.max(wall, -back));
  // 曲げる形の蓋は細かく切り分けるので、広げると切り口どうしが交わる。面取りを残す。
  if (isHidden && !options.bend) {
    // 見えない大きさの面取りは省き、壁を両端まで延ばして外形寸法を保つ。
    // 壁の法線は面取りがあるときのまま残し、精度を切り替えても陰影を変えない。
    return walls.map((layer, index) => {
      const isLast = index === walls.length - 1;
      return { ...layer, z: index === 0 ? back : isLast ? front : layer.z };
    });
  }
  // 壁の段は曲げ加工にも使うので、指定された数のまま残す。
  const landmarks = layers.flatMap(({ offset }, index) =>
    offset === wall || index === 0 || index === layers.length - 1 ? [index] : []
  );
  const line = layers.map(({ offset, z, below, above }) => ({
    position: new Vector3(offset, z, 0),
    before: new Vector3(below.x, below.y, 0),
    after: new Vector3(above.x, above.y, 0),
  }));
  return thinLines([line], landmarks).flatMap((index) => layers[index] ?? []);
}

type Cap = { points: Vector2[]; faces: number[][]; complete: boolean };

/**
 * 輪郭の内側を、cuts の高さを通る線分で切り分ける。領域は点の番号の並びで表す。
 * 凹んだ輪郭では同じ高さに線分がいくつも並ぶので、1 本ずつ分ける。
 */
function splitOutline(outline: readonly Point[], cuts: readonly number[]) {
  const regions = [[...outline.keys()]];
  for (const cut of cuts) {
    const ends = outline
      .flatMap(({ x, y }, index) => (y === cut ? [{ x, index }] : []))
      .toSorted((first, second) => first.x - second.x);
    for (const [order, right] of ends.entries()) {
      const left = ends[order - 1];
      if (!left || !contains(outline, { x: (left.x + right.x) / 2, y: cut })) {
        continue;
      }
      // 左から順に切るので、両端を含む領域は 1 つしかない。
      const pair = [left.index, right.index];
      const region =
        regions.find((members) =>
          pair.every((index) => members.includes(index))
        ) ?? [];
      const [start = 0, end = 0] = pair
        .map((index) => region.indexOf(index))
        .toSorted((first, second) => first - second);
      // 両端の点は、分けた両側の領域に残す。
      regions.push(region.slice(start, end + 1));
      region.splice(start + 1, end - start - 1);
    }
  }
  return regions;
}

/** 蓋を三角形に分ける。薄い壁の輪郭が間引きで交わると、complete が false になる。 */
function triangulate(
  outlines: Outlines,
  offset: number,
  cuts: readonly number[]
): Cap {
  const loops = outlines.map((corners) =>
    corners.map(
      ({ point, move }) =>
        new Vector2(point.x + move.x * offset, point.y + move.y * offset)
    )
  );
  const points = loops.flat();
  if (cuts.length === 0) {
    const faces = triangulatePlate(loops);
    return { points, faces, complete: coversPlate(loops, faces) };
  }
  const regions = splitOutline(
    outlines.flat().map(({ point }) => point),
    cuts
  );
  const faces = regions.flatMap((region) =>
    ShapeUtils.triangulateShape(
      region.flatMap((index) => points[index] ?? []),
      []
    ).map((face) => face.flatMap((index) => region[index] ?? []))
  );
  return { points, faces, complete: coversPlate(loops, faces) };
}

function outlinesOf(shape: Shape, curveSegments: number, section: Section) {
  const dense = shape.extractPoints(curveSegments);
  if (section.bend && dense.holes.length > 0) {
    throw new Error("A bent plate cannot have holes.");
  }
  const cuts = cutsOf(dense.shape, section);
  const corners = [
    cornersOf(crossCuts(dense.shape, cuts), true),
    ...dense.holes.map((hole) => cornersOf(hole, false)),
  ];
  const attempt = () => {
    const outlines = corners.map((outline) =>
      thinCorners(outline, section, cuts)
    );
    return { outlines, cap: triangulate(outlines, section.lid, cuts) };
  };
  const thinned = attempt();
  return thinned.cap.complete ? thinned : withTolerance(0, attempt);
}

function addCap(
  { addVertex, indices }: GeometryBuilder,
  { points, faces }: Cap,
  z: number,
  facing: 1 | -1
) {
  const normal = new Vector3(0, 0, facing);
  const vertices = points.map(({ x, y }) =>
    addVertex({ x, y, z }, normal, x, y)
  );
  for (const face of faces) {
    const triangle = facing > 0 ? face : face.toReversed();
    indices.push(...triangle.flatMap((index) => vertices[index] ?? []));
  }
}

/** 頂点の法線と UV を決める向き。edge は輪郭の、slope は断面の法線。 */
type Facing = { edge: Point; slope: Point; horizontal: boolean };

/** 輪郭の 1 点に立つ頂点の列。法線と UV が等しい頂点を段ごとに共有する。 */
type Column = {
  corner: Corner;
  before: Point;
  after: Point;
  rows: { index: number; facing: Facing }[][];
};

const outward: Point = { x: 1, y: 0 };
const axisAligned = 1 - 1e-9;

/** 列の、指定した段にある頂点の番号。法線と UV の向きが等しい頂点がなければ足す。 */
function vertexOf(
  { addVertex }: GeometryBuilder,
  { corner: { point, move }, rows }: Column,
  row: number,
  { offset, z }: Layer,
  facing: Facing
) {
  const { edge, slope, horizontal } = facing;
  const shared = (rows[row] ??= []);
  const existing = shared.find(
    (vertex) =>
      vertex.facing.edge === edge &&
      vertex.facing.slope === slope &&
      vertex.facing.horizontal === horizontal
  );
  if (existing) {
    return existing.index;
  }
  const x = point.x + move.x * offset;
  const y = point.y + move.y * offset;
  const index = addVertex(
    { x, y, z },
    { x: edge.x * slope.x, y: edge.y * slope.x, z: slope.y },
    horizontal ? x : y,
    1 - z
  );
  shared.push({ index, facing });
  return index;
}

/** 隣り合う列の間に、輪郭の 1 辺から立ち上がる側面を張る。 */
function addWall(
  builder: GeometryBuilder,
  from: Column,
  to: Column,
  layers: readonly Layer[]
) {
  const { before, point } = to.corner;
  const start = from.corner.point;
  const horizontal = Math.abs(point.y - start.y) < Math.abs(point.x - start.x);
  const isAligned =
    Math.max(Math.abs(before.x), Math.abs(before.y)) > axisAligned;
  for (const [row, upper] of layers.entries()) {
    const lower = layers[row - 1];
    if (!lower) {
      continue;
    }
    // 平面へ面取りの法線を広げると、長い三角形の対角線が反射に現れる。
    const isFlat = isAligned && lower.offset === upper.offset;
    const left = isFlat ? before : to.before;
    const right = isFlat ? from.corner.after : from.after;
    const [a = 0, b = 0, c = 0, d = 0] = (
      [
        [to, row - 1, lower, left, lower.above],
        [from, row - 1, lower, right, lower.above],
        [from, row, upper, right, upper.below],
        [to, row, upper, left, upper.below],
      ] as const
    ).map(([column, level, layer, edge, bevel]) =>
      vertexOf(builder, column, level, layer, {
        edge,
        slope: isFlat ? outward : bevel,
        horizontal,
      })
    );
    builder.indices.push(a, b, d, b, c, d);
  }
}

function addSide(
  builder: GeometryBuilder,
  corners: readonly Corner[],
  layers: readonly Layer[],
  creaseCosine: number
) {
  const columns = corners.map((corner): Column => {
    const smooth = isSmooth(corner, creaseCosine);
    const { before, after } = surfacePointOf(corner, 0, smooth);
    return { corner, before, after, rows: [] };
  });
  for (const [index, to] of columns.entries()) {
    addWall(builder, columns.at(index - 1) ?? to, to, layers);
  }
}

function buildExtrusion(
  shapes: Shape | readonly Shape[],
  options: ExtrudeOptions
) {
  const layers = layersOf(options);
  const [back] = layers;
  const front = layers.at(-1);
  const builder = createGeometryBuilder();
  if (!back || !front) {
    return builder.build();
  }
  const wall = Math.max(...layers.map(({ offset }) => offset));
  const section: Section = {
    lid: back.offset,
    wall,
    lids: [back.z, front.z],
    walls: layers.flatMap(({ offset, z }) => (offset === wall ? [z] : [])),
    creaseCosine: options.flat ? 1 : outlineCrease,
    bend: options.bend,
  };
  for (const shape of [shapes].flat()) {
    const { cap, outlines } = outlinesOf(
      shape,
      options.curveSegments ?? 12,
      section
    );
    addCap(builder, cap, back.z, -1);
    addCap(builder, cap, front.z, 1);
    for (const corners of outlines) {
      addSide(builder, corners, layers, section.creaseCosine);
    }
  }
  return builder.build();
}

/** ExtrudeGeometry と同じ形を、頂点を共有し、面取りの丸みを法線で表して作る。 */
export function extrudeGeometry(
  shapes: Shape | readonly Shape[],
  options: ExtrudeOptions = {}
) {
  return adaptiveGeometry(() => buildExtrusion(shapes, options));
}

/** ShapeGeometry と同じ、z = 0 に置く平らな図形。 */
export function shapeGeometry(
  shapes: Shape | readonly Shape[],
  curveSegments = 12
) {
  const section: Section = {
    lid: 0,
    wall: 0,
    lids: [0],
    walls: [0],
    creaseCosine: outlineCrease,
  };
  return adaptiveGeometry(() => {
    const builder = createGeometryBuilder();
    for (const shape of [shapes].flat()) {
      const { cap } = outlinesOf(shape, curveSegments, section);
      addCap(builder, cap, 0, 1);
    }
    return builder.build();
  });
}
