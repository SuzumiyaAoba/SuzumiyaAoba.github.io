/** 模様を描き、画素を読み出すための描画面。 */
export function createPatternContext(size: number) {
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const context = canvas.getContext("2d", { willReadFrequently: true });
  if (!context) {
    throw new Error("Cannot draw an audio texture.");
  }
  return context;
}
