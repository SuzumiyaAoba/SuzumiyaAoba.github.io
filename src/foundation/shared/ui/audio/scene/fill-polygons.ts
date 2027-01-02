type Outline = readonly (readonly [x: number, y: number])[];

/**
 * 印字の記号を図形で描く。内側の輪郭は穴になる。
 * 書体にない文字で記号を表すと、代わりの書体を探す間に表示が止まり、字形も環境で変わる。
 */
export function fillPolygons(
  context: CanvasRenderingContext2D,
  outlines: readonly Outline[]
) {
  context.beginPath();
  for (const [start, ...rest] of outlines) {
    if (start) {
      context.moveTo(...start);
      for (const point of rest) {
        context.lineTo(...point);
      }
      context.closePath();
    }
  }
  context.fill("evenodd");
}
