import { fillGrid, marchCubes, scalarGrid } from "./marching";
import { voxelSurface, weldSoup } from "./triangle-surface";
import { length3 } from "./numeric";

/** なめらかな和集合（内側が正の場）。k はつなぎ目を丸める幅。 */
function blend(a: number, b: number, k: number) {
  const h = Math.max(0, k - Math.abs(a - b)) / k;
  return Math.max(a, b) + h * h * k * 0.25;
}

/** 楕円体。中心からの差 (x, y, z) と、軸ごとの半径を渡す。内側が正。 */
function ellipsoid(
  x: number,
  y: number,
  z: number,
  rx: number,
  ry: number,
  rz: number
) {
  const k0 = length3(x / rx, y / ry, z / rz);
  const k1 = length3(x / (rx * rx), y / (ry * ry), z / (rz * rz));
  return k1 < 1e-9 ? Math.min(rx, ry, rz) : (k0 * (1 - k0)) / k1;
}

/** 耳：根元から先へ伸びる、少しつぶれた棒。 */
function ear(x: number, y: number, z: number) {
  const along = Math.min(1, Math.max(0, (y - 2) / 0.85));
  const dx = x - (0.17 + 0.17 * along);
  const dy = y - (2 + 0.85 * along);
  const dz = z - (0.42 - 0.2 * along);
  return 0.165 - length3(dx, dy, dz * 1.25);
}

/**
 * うさぎの形をした場。表面が 0、内側が正。
 * 高さ約 3 で y = 0 に立ち、+z を向く。
 */
function rabbit(x: number, y: number, z: number) {
  const side = Math.abs(x);
  let value = ellipsoid(x, y - 0.86, z + 0.15, 0.76, 0.84, 0.98);
  value = blend(value, ellipsoid(x, y - 1.72, z - 0.58, 0.5, 0.5, 0.56), 0.3);
  value = blend(
    value,
    ellipsoid(side - 0.42, y - 0.2, z - 0.55, 0.23, 0.22, 0.46),
    0.12
  );
  value = blend(value, ellipsoid(x, y - 0.72, z + 1.18, 0.27, 0.27, 0.25), 0.1);
  return blend(value, ear(side, y, z), 0.12);
}

/** 場を調べる範囲。 */
const BOUNDS = { min: [-1.1, -0.15, -1.6], size: [2.2, 3.4, 3] } as const;

const gridSize = (cell: number): [number, number, number] => {
  const [x, y, z] = BOUNDS.size;
  const cellsIn = (size: number) => Math.ceil(size / cell) + 1;
  return [cellsIn(x), cellsIn(y), cellsIn(z)];
};

/** うさぎの表面を、マーチングキューブで三角形にする。cell は格子の間隔。 */
export function rabbitSurface(cell: number) {
  const grid = scalarGrid(...gridSize(cell), BOUNDS.min, cell);
  fillGrid(grid, rabbit);
  return weldSoup(marchCubes(grid, 0).positions);
}

/** うさぎを立方体の積み木で組む。cell は 1 個の大きさ。 */
export function rabbitVoxels(cell: number) {
  const [x, , z] = BOUNDS.min;
  return voxelSurface(
    [x, 0, z],
    gridSize(cell),
    cell,
    (px, py, pz) => rabbit(px, py, pz) > 0
  );
}
