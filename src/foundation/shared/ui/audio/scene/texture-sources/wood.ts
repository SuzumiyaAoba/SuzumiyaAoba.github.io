const width = 1024;
const height = 768;
// 木目の流れは、行の位置から上へ 13、下へ 72 まで揺れる。
const flowReach = { above: 13, below: 72 } as const;

function mix(a: number, b: number, amount: number) {
  return a + (b - a) * amount;
}

function hash(u: number, v: number) {
  let seed = Math.imul(u + 137, 374_761_393) + Math.imul(v + 59, 668_265_263);
  // oxlint-disable-next-line no-bitwise -- 整数ハッシュの攪拌で、木目を再現可能にする。
  seed = Math.imul(seed ^ (seed >>> 13), 1_274_126_177);
  // oxlint-disable-next-line no-bitwise -- 符号なし 32 bit 値を 0〜1 へ正規化する。
  return ((seed ^ (seed >>> 16)) >>> 0) / 4_294_967_295;
}

/**
 * 格子点の値を滑らかにつないだ、0 から 1 までの模様。sizeX と sizeY は格子の間隔。
 * 1 行ずつ、列 x の高さ heights[x] での値を target へ書き出す。
 */
function createLattice(sizeX: number, sizeY: number) {
  const columns = Math.floor((width - 1) / sizeX) + 2;
  const first = Math.floor(-flowReach.above / sizeY);
  const last = Math.floor((height + flowReach.below) / sizeY) + 1;
  const values = new Float64Array(columns * (last - first + 1));
  for (let row = first; row <= last; row += 1) {
    const start = (row - first) * columns;
    for (let column = 0; column < columns; column += 1) {
      values[start + column] = hash(column, row);
    }
  }
  const starts = new Uint16Array(width);
  const shares = new Float64Array(width);
  for (let x = 0; x < width; x += 1) {
    const start = Math.floor(x / sizeX);
    const ratio = x / sizeX - start;
    starts[x] = start;
    shares[x] = ratio * ratio * (3 - 2 * ratio);
  }
  return (heights: Float64Array, target: Float64Array) => {
    for (let x = 0; x < width; x += 1) {
      const place = (heights[x] ?? 0) / sizeY;
      const row = Math.floor(place);
      const ratio = place - row;
      const cell = (row - first) * columns + (starts[x] ?? 0);
      const across = shares[x] ?? 0;
      target[x] = mix(
        mix(values[cell] ?? 0, values[cell + 1] ?? 0, across),
        mix(
          values[cell + columns] ?? 0,
          values[cell + columns + 1] ?? 0,
          across
        ),
        ratio * ratio * (3 - 2 * ratio)
      );
    }
  };
}

/** 年輪と導管を異なる尺度で揺らす、木目の流れ。1 行ずつ flow へ書き出す。 */
function createFlow() {
  const readCurl = createLattice(280, 420);
  const readFineCurl = createLattice(145, 270);
  const curl = new Float64Array(width);
  const fineCurl = new Float64Array(width);
  const level = new Float64Array(width);
  // 行と列の和の正弦は、加法定理で列ごとの表から求める。
  const sines = Float64Array.from(level, (_, x) => Math.sin(x / 220));
  const cosines = Float64Array.from(level, (_, x) => Math.cos(x / 220));
  return (y: number, flow: Float64Array) => {
    level.fill(y);
    readCurl(level, curl);
    readFineCurl(level, fineCurl);
    const sine = Math.sin(y / 180);
    const cosine = Math.cos(y / 180);
    for (let x = 0; x < width; x += 1) {
      const sway = (sines[x] ?? 0) * cosine + (cosines[x] ?? 0) * sine;
      flow[x] = y + ((curl[x] ?? 0) * 46 + (fineCurl[x] ?? 0) * 13) + 13 * sway;
    }
  };
}

/** HA-1A の木目、それを別の色調に仕上げたウォールナット、両方が使う凹凸と粗さ。 */
export function* paintWood() {
  const [wood, walnut, surface] = [
    new ImageData(width, height),
    new ImageData(width, height),
    new ImageData(width, height),
  ];
  const { data: woodData } = wood;
  const { data: walnutData } = walnut;
  const { data: surfaceData } = surface;
  const readFlow = createFlow();
  const readBroad = createLattice(460, 100);
  const readGrain = createLattice(190, 15);
  const readFibers = createLattice(74, 2.4);
  const readPores = createLattice(12, 0.75);
  const [flow, broad, grain, fibers, pores] = [
    new Float64Array(width),
    new Float64Array(width),
    new Float64Array(width),
    new Float64Array(width),
    new Float64Array(width),
  ];
  for (let y = 0; y < height; y += 1) {
    readFlow(y, flow);
    readBroad(flow, broad);
    readGrain(flow, grain);
    readFibers(flow, fibers);
    readPores(flow, pores);
    for (let x = 0; x < width; x += 1) {
      const ring = ((broad[x] ?? 0) - 0.5) * 39;
      const streak = ((grain[x] ?? 0) - 0.5) * 28;
      const fiber = ((fibers[x] ?? 0) - 0.5) * 10;
      const cubed = (pores[x] ?? 0) ** 3;
      const pore = cubed * cubed * cubed * cubed;
      const shade = ring + streak + fiber - pore * 17;
      const index = (y * width + x) * 4;
      woodData[index] = 151 + shade;
      woodData[index + 1] = 61 + shade * 0.63;
      woodData[index + 2] = 24 + shade * 0.36;
      woodData[index + 3] = 255;
      const tone = (woodData[index] ?? 151) - 151;
      walnutData[index] = 122 + tone;
      walnutData[index + 1] = 87 + tone * 0.8;
      walnutData[index + 2] = 64 + tone * 0.65;
      walnutData[index + 3] = 255;
      // ラッカーの凹凸へ色の縞を転用しない。
      const matte = 161 + streak * 0.3 + pore * 12;
      surfaceData[index] = 132 - pore * 20 + fiber * 0.3;
      surfaceData[index + 1] = matte;
      surfaceData[index + 2] = matte;
      surfaceData[index + 3] = 255;
    }
    yield;
  }
  return {
    "ha-wood": wood,
    "wood-surface": surface,
    "kantof-wood": walnut,
  };
}
