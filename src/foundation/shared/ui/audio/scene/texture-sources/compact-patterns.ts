import { hd800sGrille, hd800sGrilleHoles } from "../hd-800s-grille-layout";
import { createRandom } from "../value-noise";
import { createPatternContext } from "./pattern-context";

const size = 512;

/** 1 行ごとに粗さの変わる、金属の加工目。横には変わらないので、1 画素の幅で足りる。 */
function drawMetal() {
  const random = createRandom(300);
  const pixels = new ImageData(1, size);
  for (let y = 0; y < size; y += 1) {
    const shade = 209 + random() * 16;
    pixels.data.set([shade, shade, shade, 255], y * 4);
  }
  return pixels;
}

/** 耳側の防塵布の、六角形の編み目。横 32、縦 128 画素で一巡する。 */
function drawCloth() {
  const context = createPatternContext(size);
  // 防塵布は黒い細線だけでなく、背後の支持枠を透かしつつ暗くする。
  // マスクの基底値を残し、耳側の六角形の編み目を描く。
  context.fillStyle = "#b4b4b4";
  context.fillRect(0, 0, size, size);
  context.strokeStyle = "#f2f2f2";
  context.lineWidth = 2.5;
  const columns = 16;
  const rows = 24;
  const halfWidth = size / columns / 2;
  const rowStep = size / rows;
  const radius = (rowStep * 2) / 3;
  for (let row = -1; row <= rows; row += 1) {
    for (let column = -1; column <= columns; column += 1) {
      const x = column * halfWidth * 2 + Math.abs(row % 2) * halfWidth;
      const y = row * rowStep;
      context.beginPath();
      context.moveTo(x, y - radius);
      context.lineTo(x + halfWidth, y - radius / 2);
      context.lineTo(x + halfWidth, y + radius / 2);
      context.lineTo(x, y + radius);
      context.lineTo(x - halfWidth, y + radius / 2);
      context.lineTo(x - halfWidth, y - radius / 2);
      context.closePath();
      context.stroke();
    }
  }
  return context.getImageData(0, 0, 32, 128);
}

/** 0.22 mm ピッチの織金網。線材の高さを R に、開口率を G に描く。 */
function drawMesh() {
  const pitch = 32;
  const radius = pitch / 4;
  const pixels = new ImageData(2 * pitch, 2 * pitch);
  const distance = (coordinate: number) =>
    Math.abs(((coordinate + 0.5) % pitch) - pitch / 2);
  const coverage = (coordinate: number) =>
    Math.min(1, Math.max(0, radius + 0.5 - distance(coordinate)));
  const profile = (coordinate: number) =>
    Math.sqrt(Math.max(0, 1 - (distance(coordinate) / radius) ** 2));
  for (let y = 0; y < pixels.height; y += 1) {
    for (let x = 0; x < pixels.width; x += 1) {
      const crossing =
        Math.sin(((x + 0.5) * Math.PI) / pitch) *
        Math.sin(((y + 0.5) * Math.PI) / pitch);
      const warp = profile(x) * (0.76 + 0.24 * crossing);
      const weft = profile(y) * (0.76 - 0.24 * crossing);
      // 画素内で糸が覆う面積を保存し、縮小時にも織金網の透け方を保つ。
      const mask = 255 * (1 - (1 - coverage(x)) * (1 - coverage(y)));
      pixels.data.set(
        [Math.max(warp, weft) * 255, mask, mask, 255],
        (y * pixels.width + x) * 4
      );
    }
  }
  return pixels;
}

/** 4×4 画素ごとに平均し、縮小表示で使われる大きさにする。 */
function averageBlocks(source: ImageData) {
  const block = 4;
  const pixels = new ImageData(source.width / block, source.height / block);
  for (let index = 0; index < pixels.data.length; index += 1) {
    const channel = index % 4;
    const x = Math.floor(index / 4) % pixels.width;
    const y = Math.floor(index / 4 / pixels.width);
    let sum = 0;
    for (let sample = 0; sample < block ** 2; sample += 1) {
      const column = x * block + (sample % block);
      const row = y * block + Math.floor(sample / block);
      sum += source.data[(row * source.width + column) * 4 + channel] ?? 0;
    }
    pixels.data[index] = sum / block ** 2;
  }
  return pixels;
}

/**
 * 遠くから見るときの、HD 800 S の金網。明るさは金属が残る割合を表す。
 * 画面上で 96 画素より大きく写るときは形状に替わるので、128 画素あれば足りる。
 */
function drawGrille() {
  const { radius, hole, bevel } = hd800sGrille;
  const context = createPatternContext(size);
  context.fillStyle = "#000000";
  context.fillRect(0, 0, size, size);
  const scale = size / (radius * 2);
  context.translate(size / 2, size / 2);
  context.scale(scale, -scale);
  context.fillStyle = "#ffffff";
  context.beginPath();
  context.arc(0, 0, radius, 0, Math.PI * 2);
  context.fill();
  context.fillStyle = "#000000";
  for (const { x, y } of hd800sGrilleHoles()) {
    context.beginPath();
    context.arc(x, y, hole + bevel, 0, Math.PI * 2);
    context.fill();
  }
  return averageBlocks(context.getImageData(0, 0, size, size));
}

/** 小さな可逆画像で足りる模様。端末側で描き直さず、使う大きさの画像を配る。 */
export function drawCompactPatterns() {
  return {
    "hd-cloth": drawCloth(),
    "hd-grille-mask": drawGrille(),
    "hd-mesh-surface": drawMesh(),
    "hd-metal-roughness": drawMetal(),
  };
}
