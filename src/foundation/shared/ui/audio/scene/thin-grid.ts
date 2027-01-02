import { BufferAttribute, BufferGeometry, Vector3 } from "three";
import {
  currentTolerance,
  maxTurnCosine,
  normalCosine,
  visibleLength,
} from "./curve-detail";
import { flipWinding } from "./geometry-builder";

type GridLayout = {
  columns: number;
  rows: number;
  /** 行と列から元の頂点番号を求める。一周する向きでは、最後の線で始点へ戻る。 */
  vertexAt: (column: number, row: number) => number;
  /** 面を張らない範囲。 */
  opening?: {
    columns: readonly [number, number];
    rows: readonly [number, number];
  };
};

/** 格子の長方形の範囲。四隅を結ぶ 2 枚の三角形で代える。 */
type Cell = { left: number; right: number; bottom: number; top: number };
type LatticePoint = { column: number; row: number; vertex: number };
type Lattice = ReturnType<typeof readLattice>;

// 細かい格子では点を何万回も見比べるので、座標は配列のまま扱い、途中の値も使い回す。
const corners = new Uint32Array(4);
const weights = new Float64Array(4);
const ends = new Uint32Array(2);
const halves = new Float64Array([0.5, 0.5]);

function readLattice(
  source: BufferGeometry,
  { columns, rows, vertexAt }: GridLayout
) {
  const positions = source.getAttribute("position").array;
  const normals = source.getAttribute("normal").array;
  const vertices = new Uint32Array((columns + 1) * (rows + 1));
  for (let column = 0; column <= columns; column += 1) {
    for (let row = 0; row <= rows; row += 1) {
      vertices[column * (rows + 1) + row] = vertexAt(column, row);
    }
  }
  const lookUp = (column: number, row: number) =>
    vertices[column * (rows + 1) + row] ?? 0;
  // 一周して閉じる所では、始まりと終わりの線に同じ位置の頂点が別々にある。
  const twins = new Map<number, number>();
  const pair = (first: number, second: number) => {
    const isSamePlace = [0, 1, 2].every(
      (axis) => positions[first * 3 + axis] === positions[second * 3 + axis]
    );
    if (first !== second && isSamePlace) {
      twins.set(first, second);
      twins.set(second, first);
    }
  };
  for (let row = 0; row <= rows; row += 1) {
    pair(lookUp(0, row), lookUp(columns, row));
  }
  for (let column = 0; column <= columns; column += 1) {
    pair(lookUp(column, 0), lookUp(column, rows));
  }
  return { positions, normals, twins, vertexAt: lookUp };
}

/** 開口を避けて、格子全体を長方形に分ける。 */
function solidCells({ columns, rows, opening }: GridLayout): Cell[] {
  if (!opening) {
    return [{ left: 0, right: columns, bottom: 0, top: rows }];
  }
  const [left, right] = opening.columns;
  const [bottom, top] = opening.rows;
  return [
    { left: 0, right: columns, bottom: 0, top: bottom },
    { left: 0, right: left, bottom, top },
    { left: right, right: columns, bottom, top },
    { left: 0, right: columns, bottom: top, top: rows },
  ].filter((cell) => cell.right > cell.left && cell.top > cell.bottom);
}

/** 元の形が、左下と右上を結ぶ対角線で四角形を分けているか。 */
function hasRisingDiagonal(
  { index }: BufferGeometry,
  { vertexAt }: Lattice,
  { left, right, bottom, top }: Cell
) {
  const column = Math.floor((left + right) / 2);
  const row = Math.floor((bottom + top) / 2);
  const from = vertexAt(column, row);
  const to = vertexAt(column + 1, row + 1);
  if (!index) {
    return false;
  }
  for (let first = 0; first < index.count; first += 3) {
    const a = index.getX(first);
    const b = index.getX(first + 1);
    const c = index.getX(first + 2);
    if (
      (a === from || b === from || c === from) &&
      (a === to || b === to || c === to)
    ) {
      return true;
    }
  }
  return false;
}

/** 四隅を結ぶ面の上での、四隅(左下・右下・右上・左上)の重みを求める。 */
function weighCorners(across: number, along: number, rising: boolean) {
  if (rising) {
    weights[0] = 1 - Math.max(across, along);
    weights[1] = Math.max(0, across - along);
    weights[2] = Math.min(across, along);
    weights[3] = Math.max(0, along - across);
  } else {
    weights[0] = Math.max(0, 1 - across - along);
    weights[1] = Math.min(across, 1 - along);
    weights[2] = Math.max(0, across + along - 1);
    weights[3] = Math.min(along, 1 - across);
  }
}

function distance({ positions }: Lattice, from: number, to: number) {
  let squared = 0;
  for (let axis = 0; axis < 3; axis += 1) {
    const difference =
      (positions[from * 3 + axis] ?? 0) - (positions[to * 3 + axis] ?? 0);
    squared += difference * difference;
  }
  return Math.sqrt(squared);
}

/** 元の点と、端の点から補間した点との違い。1 を超えると見分けられる。 */
function deviation(
  { positions, normals }: Lattice,
  vertex: number,
  sources: Uint32Array,
  shares: Float64Array,
  tolerance: number,
  visible: boolean
) {
  let gap = 0;
  let cosine = 0;
  let squared = 0;
  for (let axis = 0; axis < 3; axis += 1) {
    let center = 0;
    let facing = 0;
    for (let index = 0; index < sources.length; index += 1) {
      const source = (sources[index] ?? 0) * 3 + axis;
      const share = shares[index] ?? 0;
      center += (positions[source] ?? 0) * share;
      facing += (normals[source] ?? 0) * share;
    }
    const normal = normals[vertex * 3 + axis] ?? 0;
    gap += (center - (positions[vertex * 3 + axis] ?? 0)) * normal;
    cosine += facing * normal;
    squared += facing * facing;
  }
  const share = Math.abs(gap) / tolerance;
  if (!visible) {
    return share;
  }
  const turn = 1 - cosine / (Math.sqrt(squared) || 1);
  return Math.max(share, turn / (1 - normalCosine));
}

/** 曲がり方に合わせて格子を分け、平らな所ほど大きな四角形にする。 */
function divide(lattice: Lattice, whole: Cell) {
  const { normals, vertexAt } = lattice;
  const tolerance = currentTolerance();
  const isVisible = (from: number, to: number) =>
    distance(lattice, from, to) > tolerance * visibleLength;
  const cells: Cell[] = [];

  /** 2 点を結ぶ線の中ほどで、どれだけ元の形から離れるか。 */
  const bend = (from: number, to: number, middle: number) => {
    const visible = isVisible(from, to);
    let cosine = 0;
    for (let axis = 0; axis < 3; axis += 1) {
      cosine += (normals[from * 3 + axis] ?? 0) * (normals[to * 3 + axis] ?? 0);
    }
    if (visible && cosine < maxTurnCosine) {
      return Infinity;
    }
    ends[0] = from;
    ends[1] = to;
    return deviation(lattice, middle, ends, halves, tolerance, visible);
  };

  /** 列を分ける向きと行を分ける向きの、それぞれの曲がりの強さ。 */
  const bends = ({ left, right, bottom, top }: Cell) => {
    const column = Math.floor((left + right) / 2);
    const row = Math.floor((bottom + top) / 2);
    let across = 0;
    let along = 0;
    // 隣り合う線の間には点がなく、それより細かくは分けられない。
    if (column > left) {
      for (const line of [bottom, row, top]) {
        const middle = vertexAt(column, line);
        const gap = bend(vertexAt(left, line), vertexAt(right, line), middle);
        across = Math.max(across, gap);
      }
    }
    if (row > bottom) {
      for (const line of [left, column, right]) {
        const middle = vertexAt(line, row);
        const gap = bend(vertexAt(line, bottom), vertexAt(line, top), middle);
        along = Math.max(along, gap);
      }
    }
    return { across, along };
  };

  const fits = ({ left, right, bottom, top }: Cell) => {
    corners[0] = vertexAt(left, bottom);
    corners[1] = vertexAt(right, bottom);
    corners[2] = vertexAt(right, top);
    corners[3] = vertexAt(left, top);
    const visible = corners.some((from) =>
      corners.some((to) => isVisible(from, to))
    );
    // 縁に隣の頂点が入ると、対角線の向きが変わることがある。どちらでも形が保てる所だけをまとめる。
    return [true, false].every((rising) => {
      for (let column = left; column <= right; column += 1) {
        for (let row = bottom; row <= top; row += 1) {
          weighCorners(
            (column - left) / (right - left),
            (row - bottom) / (top - bottom),
            rising
          );
          const vertex = vertexAt(column, row);
          if (
            deviation(lattice, vertex, corners, weights, tolerance, visible) > 1
          ) {
            return false;
          }
        }
      }
      return true;
    });
  };

  const visit = (cell: Cell) => {
    const { left, right, bottom, top } = cell;
    const isUnit = right - left === 1 && top - bottom === 1;
    const { across, along } = bends(cell);
    if (isUnit || (Math.max(across, along) <= 1 && fits(cell))) {
      cells.push(cell);
    } else if (top - bottom === 1 || (right - left > 1 && across >= along)) {
      const column = Math.floor((left + right) / 2);
      visit({ ...cell, right: column });
      visit({ ...cell, left: column });
    } else {
      const row = Math.floor((bottom + top) / 2);
      visit({ ...cell, top: row });
      visit({ ...cell, bottom: row });
    }
  };
  visit(whole);
  return cells;
}

/** 四角形の縁にある頂点を、左下の角から左回りに並べる。 */
function outlineOf(
  { left, right, bottom, top }: Cell,
  { vertexAt }: Lattice,
  kept: Uint8Array
) {
  const outline: LatticePoint[] = [];
  const add = (column: number, row: number) => {
    const vertex = vertexAt(column, row);
    // 1 点に集まる行では、同じ頂点が続く。
    if (
      kept[vertex] === 1 &&
      outline.every((point) => point.vertex !== vertex)
    ) {
      outline.push({ column, row, vertex });
    }
  };
  for (let column = left; column < right; column += 1) {
    add(column, bottom);
  }
  for (let row = bottom; row < top; row += 1) {
    add(right, row);
  }
  for (let column = right; column > left; column -= 1) {
    add(column, top);
  }
  for (let row = top; row > bottom; row -= 1) {
    add(left, row);
  }
  return outline;
}

function cornerArea(
  from: LatticePoint,
  corner: LatticePoint,
  to: LatticePoint
) {
  return (
    (corner.column - from.column) * (to.row - corner.row) -
    (corner.row - from.row) * (to.column - corner.column)
  );
}

/** 隣の四角形と隙間ができないよう、縁の頂点をすべて使って三角形に分ける。 */
function pushOutline(indices: number[], outline: LatticePoint[]) {
  const points = [...outline];
  while (points.length >= 3) {
    // 小さな角から切り落とすと、縁の途中の頂点が一直線に残らない。
    let smallest = Infinity;
    let ear = 0;
    for (const [index, corner] of points.entries()) {
      const from = points.at(index - 1);
      const to = points[(index + 1) % points.length];
      const area = from && to ? cornerArea(from, corner, to) : 0;
      if (area > 0 && area < smallest) {
        smallest = area;
        ear = index;
      }
    }
    for (const index of [ear - 1, ear, (ear + 1) % points.length]) {
      indices.push(points.at(index)?.vertex ?? 0);
    }
    points.splice(ear, 1);
  }
}

/** 使う頂点だけを取り出す。残した頂点の位置・法線・UV は変えない。 */
function pickVertices(source: BufferGeometry, indices: readonly number[]) {
  // 0 は、まだ番号を付けていない頂点を表す。
  const numbers = new Uint32Array(source.getAttribute("position").count);
  const picked: number[] = [];
  const index = indices.map((vertex) => {
    if (numbers[vertex] === 0) {
      picked.push(vertex);
      numbers[vertex] = picked.length;
    }
    return (numbers[vertex] ?? 1) - 1;
  });
  const geometry = new BufferGeometry();
  for (const [name, { array, itemSize }] of Object.entries(source.attributes)) {
    const values = new Float32Array(picked.length * itemSize);
    for (let number = 0; number < picked.length; number += 1) {
      const start = (picked[number] ?? 0) * itemSize;
      for (let component = 0; component < itemSize; component += 1) {
        values[number * itemSize + component] = array[start + component] ?? 0;
      }
    }
    geometry.setAttribute(name, new BufferAttribute(values, itemSize));
  }
  geometry.setIndex(index);
  return geometry;
}

/** 三角形の並びが、法線と逆の側を表にしているか。 */
function isInsideOut({ index, attributes }: BufferGeometry) {
  const { position, normal } = attributes;
  if (!index || !position || !normal) {
    return false;
  }
  const a = new Vector3();
  const b = new Vector3();
  const c = new Vector3();
  const outward = new Vector3();
  let total = 0;
  for (let first = 0; first < index.count; first += 3) {
    a.fromBufferAttribute(position, index.getX(first));
    b.fromBufferAttribute(position, index.getX(first + 1)).sub(a);
    c.fromBufferAttribute(position, index.getX(first + 2)).sub(a);
    outward.fromBufferAttribute(normal, index.getX(first));
    total += b.cross(c).dot(outward);
  }
  return total < 0;
}

/** 範囲の四角形を、元の形と同じ向きの対角線で 2 枚ずつに分ける。 */
function splitCells(
  indices: number[],
  { left, right, bottom, top }: Cell,
  { vertexAt }: Lattice,
  rising: boolean
) {
  const push = (a: number, b: number, c: number) => {
    // 1 点に集まる行では、四角形の片方がつぶれる。
    if (a !== b && b !== c && c !== a) {
      indices.push(a, b, c);
    }
  };
  for (let column = left; column < right; column += 1) {
    for (let row = bottom; row < top; row += 1) {
      const a = vertexAt(column, row);
      const b = vertexAt(column + 1, row);
      const c = vertexAt(column + 1, row + 1);
      const d = vertexAt(column, row + 1);
      push(a, b, rising ? c : d);
      push(rising ? a : b, c, d);
    }
  }
}

/** 曲がりの緩い所ほど大きな四角形で代える。 */
function mergeCells(
  indices: number[],
  regions: readonly { cells: Cell[]; rising: boolean }[],
  lattice: Lattice
) {
  const kept = new Uint8Array(lattice.positions.length / 3);
  for (const { left, right, bottom, top } of regions.flatMap(
    ({ cells }) => cells
  )) {
    for (const column of [left, right]) {
      for (const row of [bottom, top]) {
        const vertex = lattice.vertexAt(column, row);
        kept[vertex] = 1;
        kept[lattice.twins.get(vertex) ?? vertex] = 1;
      }
    }
  }
  for (const { rising, cells } of regions) {
    for (const cell of cells) {
      const outline = outlineOf(cell, lattice, kept);
      // 角の面積が同じときは先頭の角を切り落とすので、対角線の向きが決まる。
      const start = rising ? 1 : 0;
      pushOutline(indices, [
        ...outline.slice(start),
        ...outline.slice(0, start),
      ]);
    }
  }
}

/** 細かい格子から、形を保つのに要らない頂点を省く。細かさは場所ごとに変える。 */
export function thinGrid(source: BufferGeometry, layout: GridLayout) {
  const lattice = readLattice(source, layout);
  const regions = solidCells(layout).map((region) => ({
    region,
    rising: hasRisingDiagonal(source, lattice, region),
  }));
  const indices: number[] = [];
  if (currentTolerance() === 0) {
    for (const { region, rising } of regions) {
      splitCells(indices, region, lattice, rising);
    }
  } else {
    const divided = regions.map(({ region, rising }) => ({
      cells: divide(lattice, region),
      rising,
    }));
    mergeCells(indices, divided, lattice);
  }
  const geometry = pickVertices(source, indices);
  return isInsideOut(geometry) ? flipWinding(geometry) : geometry;
}
