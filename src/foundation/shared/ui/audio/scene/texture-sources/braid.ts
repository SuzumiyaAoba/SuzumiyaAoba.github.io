const size = 512;
const bundle = 128;
// 束の縁にある、細い赤い糸の幅。
const redWidth = 12;

/** 束を横切る位置で決まる、色・高さ・粗さ。grain は、色に加える細かな濃淡の強さ。 */
function strandAt(place: number) {
  // 束の膨らみと、束をなす糸の丸み。
  const crown = Math.sin((place / bundle) * Math.PI);
  const fiber =
    (0.5 + 0.5 * Math.cos((place / bundle) * 24 * Math.PI * 2)) ** 2;
  const height = 55 + crown * 120 + fiber * 40;
  const matte = Math.floor(190 + crown * 25 - fiber * 15);
  if (place < redWidth) {
    return {
      red: 105 + Math.round(crown * 38 + fiber * 28),
      green: 17 + Math.round(crown * 14 + fiber * 9),
      blue: 12 + Math.round(crown * 9 + fiber * 7),
      grain: 0,
      height,
      matte: matte - 10,
    };
  }
  const shade = 15 + crown * 24 + fiber * 30;
  return { red: shade, green: shade, blue: shade + 2, grain: 5, height, matte };
}

/** 交互に重なる黒い繊維束と、その縁の細い赤い糸を繰り返す編組。 */
export function* paintBraid() {
  const color = new ImageData(size, size);
  const surface = new ImageData(size, size);
  const strands = Array.from({ length: bundle }, (_, place) => strandAt(place));
  for (let row = 0; row < size; row += 1) {
    for (let column = 0; column < size; column += 1) {
      const rising = column + row;
      const falling = column - row + size;
      const over =
        (Math.floor(rising / bundle) + Math.floor(falling / bundle)) % 2 === 0;
      const strand = strands[(over ? rising : falling) % bundle];
      if (!strand) {
        continue;
      }
      const grain =
        Math.sin(column * 17.13 + row * 91.7) *
        Math.sin(column * 5.23 - row * 13.81);
      const index = (row * size + column) * 4;
      color.data[index] = strand.red + grain * strand.grain;
      color.data[index + 1] = strand.green + grain * strand.grain;
      color.data[index + 2] = strand.blue + grain * strand.grain;
      color.data[index + 3] = 255;
      surface.data[index] = Math.floor(strand.height + grain * 6);
      surface.data[index + 1] = strand.matte;
      surface.data[index + 2] = strand.matte;
      surface.data[index + 3] = 255;
    }
    yield;
  }
  return { "cinnamon-braid-color": color, "cinnamon-braid-surface": surface };
}
