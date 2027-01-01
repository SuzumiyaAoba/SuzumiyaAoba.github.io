import {
  Data3DTexture,
  LinearFilter,
  RedFormat,
  RepeatWrapping,
  UnsignedByteType,
} from "three";
import { hash3 } from "./kit";

/** 立方体の一辺のボクセル数。 */
const SIZE = 48;
/** 雑音を重ねる細かさ（一辺のマスの数）と割合。 */
const OCTAVES = [
  [4, 0.58],
  [8, 0.28],
  [16, 0.14],
] as const;

const wrap = (value: number, period: number) =>
  ((value % period) + period) % period;

/** 一辺 cells 個のマスに 1 つずつ置いた点の、マスの中での位置（x, y, z の並び）。 */
function scatterPoints(cells: number) {
  const points = new Float32Array(cells ** 3 * 3);
  for (let index = 0; index < cells ** 3; index++) {
    const a = (index % cells) + cells * 3.1;
    const b = (Math.floor(index / cells) % cells) + cells * 5.7;
    const c = Math.floor(index / cells ** 2) + cells * 7.3;
    points.set([hash3(a, b, c), hash3(b, c, a), hash3(c, a, b)], index * 3);
  }
  return points;
}

/** 端どうしがつながるセルラーノイズ。最も近い点までの距離（0〜1 程度）を返す関数を作る。 */
function cellularNoise(cells: number) {
  const points = scatterPoints(cells);
  return (x: number, y: number, z: number) => {
    const cx = Math.floor(x);
    const cy = Math.floor(y);
    const cz = Math.floor(z);
    let nearest = 4;
    for (let k = cz - 1; k <= cz + 1; k++) {
      const plane = wrap(k, cells) * cells;
      for (let j = cy - 1; j <= cy + 1; j++) {
        const row = (plane + wrap(j, cells)) * cells;
        for (let i = cx - 1; i <= cx + 1; i++) {
          const at = (row + wrap(i, cells)) * 3;
          const dx = i + (points[at] ?? 0) - x;
          const dy = j + (points[at + 1] ?? 0) - y;
          const dz = k + (points[at + 2] ?? 0) - z;
          nearest = Math.min(nearest, dx * dx + dy * dy + dz * dz);
        }
      }
    }
    return Math.sqrt(nearest);
  };
}

/**
 * 雲の形に使う、繰り返せる 3D の雑音。
 * GPU では texture から、CPU では sample から、同じ値（0〜1）を読む。
 */
export function cloudNoise() {
  const layers = OCTAVES.map(([cells, share]) => ({
    distance: cellularNoise(cells),
    scale: cells / SIZE,
    share,
  }));
  const data = new Uint8Array(SIZE ** 3);
  let index = 0;
  for (let z = 0; z < SIZE; z++) {
    for (let y = 0; y < SIZE; y++) {
      for (let x = 0; x < SIZE; x++) {
        let sum = 0;
        for (const { distance, scale, share } of layers) {
          sum +=
            share *
            (1 - Math.min(1, distance(x * scale, y * scale, z * scale)));
        }
        data[index] = Math.round(sum * 255);
        index++;
      }
    }
  }
  const texture = new Data3DTexture(data, SIZE, SIZE, SIZE);
  texture.format = RedFormat;
  texture.type = UnsignedByteType;
  texture.wrapS = RepeatWrapping;
  texture.wrapT = RepeatWrapping;
  texture.wrapR = RepeatWrapping;
  texture.minFilter = LinearFilter;
  texture.magFilter = LinearFilter;
  texture.unpackAlignment = 1;
  texture.needsUpdate = true;

  const at = (x: number, y: number, z: number) =>
    (data[wrap(x, SIZE) + SIZE * (wrap(y, SIZE) + SIZE * wrap(z, SIZE))] ?? 0) /
    255;
  /** u, v, w は 1 で 1 周する。GPU の線形補間と同じ値を返す。 */
  const sample = (u: number, v: number, w: number) => {
    const x = u * SIZE - 0.5;
    const y = v * SIZE - 0.5;
    const z = w * SIZE - 0.5;
    const x0 = Math.floor(x);
    const y0 = Math.floor(y);
    const z0 = Math.floor(z);
    const fx = x - x0;
    const fy = y - y0;
    const fz = z - z0;
    let sum = 0;
    for (const [i, wx] of [
      [0, 1 - fx],
      [1, fx],
    ] as const) {
      for (const [j, wy] of [
        [0, 1 - fy],
        [1, fy],
      ] as const) {
        for (const [k, wz] of [
          [0, 1 - fz],
          [1, fz],
        ] as const) {
          sum += at(x0 + i, y0 + j, z0 + k) * wx * wy * wz;
        }
      }
    }
    return sum;
  };
  return { texture, sample };
}
