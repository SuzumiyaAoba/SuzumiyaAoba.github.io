/** 平面上の点。床に置く図なので、x と z で表す。 */
export type Site = { x: number; z: number };
/** 多角形。角の x と z を交互に並べる。 */
export type Cell = number[];

/** x·nx + z·nz が limit 以下の側だけを残して、out へ書き込む。 */
function clip(cell: Cell, nx: number, nz: number, limit: number, out: Cell) {
  out.length = 0;
  let px = cell.at(-2) ?? 0;
  let pz = cell.at(-1) ?? 0;
  let before = px * nx + pz * nz - limit;
  for (let index = 0; index < cell.length; index += 2) {
    const x = cell[index] ?? 0;
    const z = cell[index + 1] ?? 0;
    const here = x * nx + z * nz - limit;
    if (before * here < 0) {
      const t = before / (before - here);
      out.push(px + (x - px) * t, pz + (z - pz) * t);
    }
    if (here <= 0) {
      out.push(x, z);
    }
    px = x;
    pz = z;
    before = here;
  }
}

/** (x, z) からいちばん遠い角までの距離の 2 乗。 */
function reachOf(cell: Cell, x: number, z: number) {
  let reach = 0;
  for (let index = 0; index < cell.length; index += 2) {
    const dx = (cell[index] ?? 0) - x;
    const dz = (cell[index + 1] ?? 0) - z;
    reach = Math.max(reach, dx * dx + dz * dz);
  }
  return reach;
}

/**
 * 点ごとのボロノイ領域を、width × depth の長方形（原点が中心）で切り取った多角形で返す。
 * 長方形から始めて、ほかの点との垂直二等分線の向こう側を切り落としていく。
 */
export function voronoiCells(
  sites: readonly Site[],
  width: number,
  depth: number
): Cell[] {
  const near = (6 * width * depth) / Math.max(1, sites.length);
  let cell: Cell = [];
  let next: Cell = [];
  return sites.map(({ x, z }) => {
    cell.length = 0;
    cell.push(-width / 2, -depth / 2, width / 2, -depth / 2);
    cell.push(width / 2, depth / 2, -width / 2, depth / 2);
    let reach = reachOf(cell, x, z);
    // 近い点から先に調べると領域がすぐ小さくなり、遠い点はほとんど調べずに済む
    for (const isNear of [true, false]) {
      for (const other of sites) {
        const nx = other.x - x;
        const nz = other.z - z;
        const gap = nx * nx + nz * nz;
        const isTurn = gap <= near === isNear;
        // 二等分線は中間を通るので、角までの距離の 2 倍より遠い点は領域に届かない
        if (isTurn && gap > 0 && gap < 4 * reach) {
          const limit =
            (other.x * other.x + other.z * other.z - x * x - z * z) / 2;
          clip(cell, nx, nz, limit, next);
          [cell, next] = [next, cell];
          reach = reachOf(cell, x, z);
        }
      }
    }
    return [...cell];
  });
}

/** 三角形を細かく分ける数（1 辺あたり）。密度にむらがあるときの、重心の精度を決める。 */
const SPLIT = 3;
/** 三角形を SPLIT² 個の合同な三角形に分けたときの、それぞれの重心の位置（2 辺に沿った割合）。 */
const PIECES = Array.from({ length: SPLIT }, (_, u) => u)
  .flatMap((u) => Array.from({ length: SPLIT - u }, (_, v) => [u, v] as const))
  .flatMap(([u, v]) =>
    [1 / 3, 2 / 3].map(
      (offset) => [(u + offset) / SPLIT, (v + offset) / SPLIT] as const
    )
  )
  .filter(([s, t]) => s + t < 1);

/** 多角形の面積と、密度で重みを付けた重心。 */
export function massOf(
  cell: Cell,
  density: (x: number, z: number) => number
): { area: number; center: Site } {
  const [rootX = 0, rootZ = 0] = cell;
  let area = 0;
  let mass = 0;
  const center = { x: 0, z: 0 };
  const add = (x: number, z: number, piece: number) => {
    const weight = piece * density(x, z);
    mass += weight;
    center.x += x * weight;
    center.z += z * weight;
  };
  for (let index = 2; index + 3 < cell.length; index += 2) {
    const bx = (cell[index] ?? 0) - rootX;
    const bz = (cell[index + 1] ?? 0) - rootZ;
    const cx = (cell[index + 2] ?? 0) - rootX;
    const cz = (cell[index + 3] ?? 0) - rootZ;
    const triangle = Math.abs(bx * cz - bz * cx) / 2;
    area += triangle;
    const piece = triangle / PIECES.length;
    for (const [s, t] of PIECES) {
      add(rootX + bx * s + cx * t, rootZ + bz * s + cz * t, piece);
    }
  }
  if (mass > 0) {
    center.x /= mass;
    center.z /= mass;
  }
  return { area, center };
}
