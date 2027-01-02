import { createRandom } from "../value-noise";
import { createPatternContext } from "./pattern-context";

const size = 512;
const fiberCount = 18_000;
const fibersPerStep = 500;

/** 1 行ずつ、乱数の粒で塗る。shadeAt には 0 から 1 までの乱数を渡す。 */
function* sprinkle(
  random: () => number,
  shadeAt: (random: number, x: number, y: number) => number
) {
  const pixels = new ImageData(size, size);
  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      const index = (y * size + x) * 4;
      const shade = shadeAt(random(), x, y);
      pixels.data[index] = shade;
      pixels.data[index + 1] = shade;
      pixels.data[index + 2] = shade;
      pixels.data[index + 3] = 255;
    }
    yield;
  }
  return pixels;
}

/** 短い繊維を 1 本ずつ別の向きに重ねる。繰り返しの継ぎ目は、ふつうの距離では見えない。 */
function* drawFibers(ground: ImageData, random: () => number) {
  const context = createPatternContext(size);
  context.putImageData(ground, 0, 0);
  for (let fiber = 0; fiber < fiberCount; fiber += 1) {
    const x = random() * size;
    const y = random() * size;
    const angle = random() * Math.PI * 2;
    const length = 1 + random() * 3;
    context.strokeStyle = `rgb(${160 + random() * 80} 160 160 / 0.55)`;
    context.lineWidth = 0.45 + random() * 0.5;
    context.beginPath();
    context.moveTo(x, y);
    context.lineTo(x + Math.cos(angle) * length, y + Math.sin(angle) * length);
    context.stroke();
    if (fiber % fibersPerStep === 0) {
      // 線は画素を読むまで溜められる。最後にまとめて描かれて長く止まらないよう、少しずつ読む。
      context.getImageData(0, 0, 1, 1);
      yield;
    }
  }
  return context.getImageData(0, 0, size, size);
}

/**
 * HD 800 S の起毛。毛並みの濃淡と、繊維の高さ・粗さを描く。
 * @yields {undefined} 1 行か 500 本ごとの、順番を譲れる切れ目。
 */
export function* paintMicrofiber() {
  const random = createRandom(800);
  const ground = yield* sprinkle(random, (value) => 100 + value * 60);
  const waves = Float64Array.from({ length: size }, (_, x) => Math.sin(x / 43));
  const color = yield* sprinkle(random, (value, x, y) => {
    const nap = (waves[x] ?? 0) * Math.sin(y / 61) * 17;
    return 163 + nap + value * 75;
  });
  const matte = yield* sprinkle(random, (value) => 225 + value * 30);
  const surface = yield* drawFibers(ground, random);
  for (let index = 0; index < surface.data.length; index += 4) {
    const shade = matte.data[index] ?? 0;
    surface.data[index + 1] = shade;
    surface.data[index + 2] = shade;
  }
  return { "hd-fabric-color": color, "hd-fabric-surface": surface };
}
