/** HD 800 S の金網の寸法(mm)。形状と、遠くから見るときの図の両方で使う。 */
export const hd800sGrille = {
  radius: 28.5,
  cell: 0.86,
  hole: 0.66,
  bevel: 0.03,
  depth: 0.3,
} as const;

/** 六角に並ぶ丸穴の中心。 */
export function hd800sGrilleHoles() {
  const holes: { x: number; y: number }[] = [];
  for (let column = -24; column <= 24; column += 1) {
    for (let row = -22; row <= 22; row += 1) {
      const x = column * hd800sGrille.cell * 1.5;
      const y =
        (row + (Math.abs(column) % 2) * 0.5) * hd800sGrille.cell * Math.sqrt(3);
      if (Math.hypot(x, y) < hd800sGrille.radius - 0.95) {
        holes.push({ x, y });
      }
    }
  }
  return holes;
}
