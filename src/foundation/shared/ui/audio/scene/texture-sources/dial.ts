const size = 512;

/** 旋盤で削ったつまみの天面。溝の向きと、同心円の溝の深さを描く。 */
export function* paintDial() {
  const directions = new ImageData(size, size);
  const grooves = new ImageData(size, size);
  for (let y = 0; y < size; y += 1) {
    const dy = size / 2 - y - 0.5;
    for (let x = 0; x < size; x += 1) {
      const dx = x + 0.5 - size / 2;
      const distance = Math.hypot(dx, dy);
      const index = (y * size + x) * 4;
      directions.data[index] = (0.5 - (dy / distance) * 0.5) * 255;
      directions.data[index + 1] = (0.5 + (dx / distance) * 0.5) * 255;
      directions.data[index + 2] = 255;
      directions.data[index + 3] = 255;
      const shade = 180 + Math.sin(distance * 2.3) * 24;
      grooves.data[index] = shade;
      grooves.data[index + 1] = shade;
      grooves.data[index + 2] = shade;
      grooves.data[index + 3] = 255;
    }
    yield;
  }
  return { "ha-dial-anisotropy": directions, "ha-dial-bump": grooves };
}
