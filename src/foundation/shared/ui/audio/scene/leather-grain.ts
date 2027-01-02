import { CanvasTexture, RedFormat, RepeatWrapping } from "three";

// 升目や画素の番号から、0 から 1 までのばらばらな値を作る係数。
const hashX = 127.1;
const hashY = 311.7;
const hashScale = 43_758.5453;

function fraction(value: number) {
  return value - Math.floor(value);
}

function cellOffset(x: number, y: number) {
  return fraction(Math.sin(x * hashX + y * hashY) * hashScale);
}

/** 升目ごとに 1 つ置いた点。周囲の一列は折り返しで、端の画素も近くの九つを境目なく調べられる。 */
function scatterPoints(columns: number, rows: number) {
  const stride = columns + 2;
  const across = new Float64Array(stride * (rows + 2));
  const along = new Float64Array(across.length);
  for (let cy = -1; cy <= rows; cy += 1) {
    for (let cx = -1; cx <= columns; cx += 1) {
      const cell = (cy + 1) * stride + cx + 1;
      const wrappedX = (cx + columns) % columns;
      const wrappedY = (cy + rows) % rows;
      across[cell] = cx + 0.2 + cellOffset(wrappedX, wrappedY) * 0.6;
      along[cell] = cy + 0.2 + cellOffset(wrappedY + 71, wrappedX + 19) * 0.6;
    }
  }
  return { stride, across, along };
}

/** 1 行ずつ明るさを書き出す。行や列で共通の値は先に求め、画素ごとの計算を減らす。 */
function createLeatherRows(width: number, height: number, cellSize: number) {
  const columns = Math.ceil(width / cellSize);
  const rows = Math.ceil(height / cellSize);
  const { stride, across, along } = scatterPoints(columns, rows);
  const dropSquared = new Float64Array(stride * 3);
  const sines = new Float64Array(width);
  const cosines = new Float64Array(width);
  for (let x = 0; x < width; x += 1) {
    sines[x] = Math.sin(x * hashX);
    cosines[x] = Math.cos(x * hashX);
  }
  return (y: number, target: Float64Array) => {
    const py = (y / height) * rows;
    const top = Math.floor(py) * stride;
    for (let cell = 0; cell < dropSquared.length; cell += 1) {
      const dy = py - (along[top + cell] ?? 0);
      dropSquared[cell] = dy * dy;
    }
    const sine = Math.sin(y * hashY);
    const cosine = Math.cos(y * hashY);
    for (let x = 0; x < width; x += 1) {
      const px = (x / width) * columns;
      let nearest = Infinity;
      let second = Infinity;
      for (let line = Math.floor(px); line < stride * 3; line += stride) {
        for (let cell = line; cell < line + 3; cell += 1) {
          const dx = px - (across[top + cell] ?? 0);
          const distance = dx * dx + (dropSquared[cell] ?? 0);
          // 近い順に二つを残す。結果の偏らない比較なので、分岐させないほうが速い。
          second = Math.min(second, Math.max(nearest, distance));
          nearest = Math.min(nearest, distance);
        }
      }
      const distance = Math.sqrt(nearest);
      const ridge = Math.min(1, (Math.sqrt(second) - distance) * 6);
      // 加法定理で、cellOffset(x, y) と同じ値を表から求める。
      const wave = (sines[x] ?? 0) * cosine + (cosines[x] ?? 0) * sine;
      const pores = fraction(wave * hashScale) * 10;
      target[x] = 90 + ridge * 62 - distance * 12 + pores;
    }
  };
}

/** 浅い多角形のシボと毛穴。色ではなく、革の表面の高さだけを生成する。 */
export function createLeatherGrain(
  width: number,
  height: number,
  cellSize: number,
  emboss?: (context: CanvasRenderingContext2D) => void
) {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext("2d");
  if (!context) {
    throw new Error("Cannot create the leather grain height map.");
  }
  const pixels = context.createImageData(width, height);
  const { data } = pixels;
  const shadeRow = createLeatherRows(width, height, cellSize);
  const shades = new Float64Array(width);
  for (let y = 0; y < height; y += 1) {
    shadeRow(y, shades);
    for (let x = 0; x < width; x += 1) {
      const index = (y * width + x) * 4;
      const shade = shades[x] ?? 0;
      data[index] = shade;
      data[index + 1] = shade;
      data[index + 2] = shade;
      data[index + 3] = 255;
    }
  }
  context.putImageData(pixels, 0, 0);
  emboss?.(context);
  const texture = new CanvasTexture(canvas);
  texture.format = RedFormat;
  texture.wrapS = RepeatWrapping;
  texture.wrapT = RepeatWrapping;
  texture.anisotropy = 8;
  return texture;
}
