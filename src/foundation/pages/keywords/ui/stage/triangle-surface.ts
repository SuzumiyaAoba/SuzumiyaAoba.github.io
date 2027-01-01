/** 頂点の座標と、三角形ごとの頂点番号。 */
export type Surface = { positions: Float32Array; triangles: Uint32Array };

/** 座標を 0.1 mm の升目に丸めて、1 つの整数にする（負の座標は 2 m ずらして正にする）。 */
const SPAN = 65_536;
const placeKey = (x: number, y: number, z: number) =>
  Math.round((x + 2) * 1e4) +
  SPAN * (Math.round((y + 2) * 1e4) + SPAN * Math.round((z + 2) * 1e4));

/** 三角形ごとに並んだ座標から、同じ位置の頂点を 1 つにまとめる。座標は -2〜4.5 m に収める。 */
export function weldSoup(soup: Float32Array): Surface {
  const positions: number[] = [];
  const triangles = new Uint32Array(soup.length / 3);
  const seen = new Map<number, number>();
  for (let corner = 0; corner < triangles.length; corner++) {
    const x = soup[corner * 3] ?? 0;
    const y = soup[corner * 3 + 1] ?? 0;
    const z = soup[corner * 3 + 2] ?? 0;
    const key = placeKey(x, y, z);
    let index = seen.get(key);
    if (index === undefined) {
      index = positions.length / 3;
      seen.set(key, index);
      positions.push(x, y, z);
    }
    triangles[corner] = index;
  }
  return { positions: new Float32Array(positions), triangles };
}

type Corner = readonly [number, number, number];
/** 立方体の 6 面。面の外にある隣のマスと、外から見て反時計回りの 4 つの角。 */
const CUBE_FACES: readonly { next: Corner; corners: readonly Corner[] }[] = [
  {
    next: [1, 0, 0],
    corners: [
      [1, 0, 0],
      [1, 1, 0],
      [1, 1, 1],
      [1, 0, 1],
    ],
  },
  {
    next: [-1, 0, 0],
    corners: [
      [0, 0, 1],
      [0, 1, 1],
      [0, 1, 0],
      [0, 0, 0],
    ],
  },
  {
    next: [0, 1, 0],
    corners: [
      [0, 1, 1],
      [1, 1, 1],
      [1, 1, 0],
      [0, 1, 0],
    ],
  },
  {
    next: [0, -1, 0],
    corners: [
      [0, 0, 0],
      [1, 0, 0],
      [1, 0, 1],
      [0, 0, 1],
    ],
  },
  {
    next: [0, 0, 1],
    corners: [
      [0, 0, 1],
      [1, 0, 1],
      [1, 1, 1],
      [0, 1, 1],
    ],
  },
  {
    next: [0, 0, -1],
    corners: [
      [0, 1, 0],
      [1, 1, 0],
      [1, 0, 0],
      [0, 0, 0],
    ],
  },
];

/**
 * 立方体の積み木で組んだ形。外から見える面だけを残す。
 * min は範囲の角（y は 0 から始める）、counts は軸ごとの個数、cell は 1 個の大きさ、
 * inside は、立方体の中心がその形の中にあるかを返す。
 */
export function voxelSurface(
  min: readonly [number, number, number],
  counts: readonly [number, number, number],
  cell: number,
  inside: (x: number, y: number, z: number) => boolean
): Surface {
  const [nx, ny, nz] = counts;
  // まわりに 1 マスずつ空きを足した表に、積み木のあるマスを記録する
  const slot = (i: number, j: number, k: number) =>
    i + 1 + (nx + 2) * (j + 1 + (ny + 2) * (k + 1));
  const blocks = new Uint8Array((nx + 2) * (ny + 2) * (nz + 2));
  const positions: number[] = [];
  const triangles: number[] = [];
  const seen = new Map<number, number>();
  const vertex = (i: number, j: number, k: number) => {
    const key = slot(i, j, k);
    let index = seen.get(key);
    if (index === undefined) {
      index = positions.length / 3;
      seen.set(key, index);
      positions.push(min[0] + i * cell, min[1] + j * cell, min[2] + k * cell);
    }
    return index;
  };
  const addFaces = (i: number, j: number, k: number) => {
    for (const { next, corners } of CUBE_FACES) {
      if (blocks[slot(i + next[0], j + next[1], k + next[2])] === 1) {
        continue;
      }
      const [a = 0, b = 0, c = 0, d = 0] = corners.map(([dx, dy, dz]) =>
        vertex(i + dx, j + dy, k + dz)
      );
      triangles.push(a, b, c, a, c, d);
    }
  };
  const visit = (action: (i: number, j: number, k: number) => void) => {
    for (let k = 0; k < nz; k++) {
      for (let j = 0; j < ny; j++) {
        for (let i = 0; i < nx; i++) {
          action(i, j, k);
        }
      }
    }
  };
  visit((i, j, k) => {
    const filled = inside(
      min[0] + (i + 0.5) * cell,
      min[1] + (j + 0.5) * cell,
      min[2] + (k + 0.5) * cell
    );
    blocks[slot(i, j, k)] = filled ? 1 : 0;
  });
  visit((i, j, k) => {
    if (blocks[slot(i, j, k)] === 1) {
      addFaces(i, j, k);
    }
  });
  return {
    positions: new Float32Array(positions),
    triangles: new Uint32Array(triangles),
  };
}
