import { drawCompactPatterns } from "./compact-patterns";
import { painters } from "./painters";

function paintAll() {
  return Object.values(painters).flatMap((paint) => {
    const steps = paint();
    let step = steps.next();
    while (!step.done) {
      step = steps.next();
    }
    return Object.entries(step.value);
  });
}

function encodePng(name: string, pixels: ImageData) {
  const canvas = document.createElement("canvas");
  canvas.width = pixels.width;
  canvas.height = pixels.height;
  canvas.getContext("2d")?.putImageData(pixels, 0, 0);
  const [, png] = canvas.toDataURL("image/png").split(",");
  if (!png) {
    throw new Error(`Cannot encode audio texture: ${name}`);
  }
  return png;
}

/**
 * 配る画像の元になる模様。painted のものは端末側で描き直すので、縮小した画像で足りる。
 * ビルド専用。ブラウザーへ配るモデルからはインポートしない。
 */
export function captureAudioTextures() {
  const painted = paintAll();
  const compact = Object.entries(drawCompactPatterns());
  return [
    ...painted.map(([name, pixels]) => ({
      name,
      painted: true,
      png: encodePng(name, pixels),
    })),
    ...compact.map(([name, pixels]) => ({
      name,
      painted: false,
      png: encodePng(name, pixels),
    })),
  ];
}
