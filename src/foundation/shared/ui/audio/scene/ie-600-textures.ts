import {
  CanvasTexture,
  DataTexture,
  LinearFilter,
  LinearMipmapLinearFilter,
  RedFormat,
  RepeatWrapping,
  RGBAFormat,
} from "three";
import { createNoiseRows, createRandom } from "./value-noise";

// Sennheiser のシンボル形状。Simple Icons の sennheiser と同じ輪郭。
export const ie600SymbolPath =
  "M0 3v18h24V3zm13.209 1.659c-1.428.548-2.799 1.757-3.905 4.182c-.321.703-.925 2.062-1.2 2.67c-2.224 4.882-3.364 5.932-6.72 5.932V4.35H13.15c.184-.011.235.25.06.309zm9.428 1.894V19.65H10.851c-.181.005-.227-.25-.055-.309c1.427-.548 2.798-1.757 3.904-4.182c.321-.703.926-2.062 1.2-2.67c2.22-4.882 3.36-5.932 6.716-5.932z";

/** R: ショットブラストの凹凸、G: 粗さ、B: 金属の微細な色むら。 */
export function ie600GrainTexture() {
  const size = 512;
  const random = createRandom(600);
  const coarse = Float32Array.from({ length: 48 * 48 }, random);
  const fine = Float32Array.from({ length: 128 * 128 }, random);
  const readPebbles = createNoiseRows(coarse, 48, size);
  const readPores = createNoiseRows(fine, 128, size);
  const pebbles = new Float64Array(size);
  const poreRow = new Float64Array(size);
  const pixels = new Uint8Array(size * size * 4);
  for (let row = 0; row < size; row += 1) {
    readPebbles(row, pebbles);
    readPores(row, poreRow);
    for (let column = 0; column < size; column += 1) {
      const index = (row * size + column) * 4;
      const pebble = pebbles[column] ?? 0;
      const pores = poreRow[column] ?? 0;
      const micro = random();
      pixels[index] = 60 + Math.round(pebble * 112 + pores * 52 + micro * 12);
      pixels[index + 1] = 180 + Math.round(pebble * 42 + pores * 17);
      pixels[index + 2] = 150 + Math.round(pebble * 58 + pores * 32);
      pixels[index + 3] = 255;
    }
  }
  const texture = new DataTexture(pixels, size, size, RGBAFormat);
  texture.wrapS = RepeatWrapping;
  texture.wrapT = RepeatWrapping;
  texture.magFilter = LinearFilter;
  texture.minFilter = LinearMipmapLinearFilter;
  texture.generateMipmaps = true;
  texture.anisotropy = 8;
  texture.needsUpdate = true;
  return texture;
}

/** 透明被覆越しの細い撚り線。色とは分けた線形の高さマップ。 */
export function ie600CableTexture() {
  const width = 512;
  const height = 256;
  // 撚り目は斜めに同じ形が続くので、横 1 行分だけを計算して、行ごとにずらす。
  const strand = Uint8Array.from({ length: width }, (_, shift) => {
    const turn = (shift / width) * 24;
    const ridge = 0.5 + 0.5 * Math.sin(turn * Math.PI * 2);
    return Math.round(70 + 140 * ridge ** 0.65);
  });
  const pixels = new Uint8Array(width * height);
  for (let row = 0; row < height; row += 1) {
    const offset = (row * width) / height;
    for (let column = 0; column < width; column += 1) {
      pixels[row * width + column] =
        strand[(offset - column + width) % width] ?? 0;
    }
  }
  const texture = new DataTexture(pixels, width, height, RedFormat);
  texture.wrapS = RepeatWrapping;
  texture.wrapT = RepeatWrapping;
  texture.generateMipmaps = true;
  texture.magFilter = LinearFilter;
  texture.minFilter = LinearMipmapLinearFilter;
  texture.anisotropy = 8;
  texture.needsUpdate = true;
  return texture;
}

export function ie600EngravingTexture(side: number, rear: boolean) {
  const canvas = document.createElement("canvas");
  canvas.width = 1024;
  canvas.height = 1024;
  const context = canvas.getContext("2d");
  if (!context) {
    throw new Error("Cannot create IE 600 engraving masks.");
  }
  context.fillStyle = "#000000";
  context.fillRect(0, 0, 1024, 1024);
  context.scale(1024 / 28, 1024 / 28);
  context.fillStyle = "#ffffff";
  context.strokeStyle = "#ffffff";
  if (rear) {
    context.translate(20, 10);
    context.rotate(side === 1 ? 1.08 : 1.08 - Math.PI);
    context.scale(-side, 1);
    context.textAlign = "center";
    context.textBaseline = "middle";
    context.font = "2.5px Arial";
    context.lineWidth = 0.075;
    context.strokeText("IE 600", 0, 0);
  } else {
    context.translate(11.45, 17.1);
    context.scale(side, 1);
    context.translate(-2.5, -1.875);
    context.scale(5 / 24, 3.75 / 18);
    context.translate(0, -3);
    context.fill(new Path2D(ie600SymbolPath));
  }
  const texture = new CanvasTexture(canvas);
  texture.format = RedFormat;
  texture.anisotropy = 8;
  return texture;
}
