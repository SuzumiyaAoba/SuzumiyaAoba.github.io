/** 風が起こした海の波を、逆フーリエ変換で一度に足し合わせる計算（CPU）。 */

const TAU = Math.PI * 2;
const GRAVITY = 9.81;
/** 短い波の強さを決める定数（フィリップスの定数）と、長い波を切り落とす強さ。 */
const PHILLIPS_CONSTANT = 8.1e-3;
const LONG_WAVE_CUTOFF = 0.74;

/** この風でよく育つ波の長さの目安 L = V²/g（m）。 */
export const windLength = (wind: number) => (wind * wind) / GRAVITY;

/** 十分に育った海で、いちばん強い波の長さ（m）。 */
export const peakWavelength = (wind: number) => 8.2 * windLength(wind);

/**
 * 波のスペクトル：波数 (kx, kz) の波の強さ（m⁴）。
 * 短い波ほど弱く（k⁻⁴）、L より長い波はほとんどなく、風と同じ向きほど強い。
 */
export function waveSpectrum(
  kx: number,
  kz: number,
  wind: number,
  direction: number
) {
  const k = Math.hypot(kx, kz);
  const along =
    (kx * Math.cos(direction) + kz * Math.sin(direction)) / Math.max(k, 1e-9);
  if (k < 1e-9 || along <= 0) {
    return 0;
  }
  const cutoff = Math.exp(-LONG_WAVE_CUTOFF / (k * windLength(wind)) ** 2);
  const spread = (2 / Math.PI) * along * along;
  return ((PHILLIPS_CONSTANT / 2) * cutoff * spread) / k ** 4;
}

/** n×n（n は 2 のべき乗）の複素数の格子を、その場で逆フーリエ変換する関数を作る。 */
function inverseFft2(n: number) {
  const order = new Uint16Array(n);
  for (let index = 1; index < n; index++) {
    // 2 進数の桁を逆に並べた番号
    order[index] =
      ((order[index >> 1] ?? 0) >> 1) | (index % 2 === 1 ? n >> 1 : 0);
  }
  const turnRe = new Float64Array(n / 2);
  const turnIm = new Float64Array(n / 2);
  for (let index = 0; index < n / 2; index++) {
    turnRe[index] = Math.cos((TAU * index) / n);
    turnIm[index] = Math.sin((TAU * index) / n);
  }
  const lineRe = new Float64Array(n);
  const lineIm = new Float64Array(n);

  /** 長さ size/2 の変換 2 つから、長さ size の変換 1 つを作る。 */
  const combine = (start: number, size: number) => {
    const half = size / 2;
    for (let k = 0; k < half; k++) {
      const a = start + k;
      const b = a + half;
      const wr = turnRe[(k * n) / size] ?? 0;
      const wi = turnIm[(k * n) / size] ?? 0;
      const br = lineRe[b] ?? 0;
      const bi = lineIm[b] ?? 0;
      const tr = br * wr - bi * wi;
      const ti = br * wi + bi * wr;
      const ar = lineRe[a] ?? 0;
      const ai = lineIm[a] ?? 0;
      lineRe[b] = ar - tr;
      lineIm[b] = ai - ti;
      lineRe[a] = ar + tr;
      lineIm[a] = ai + ti;
    }
  };
  /** 格子の 1 行（または 1 列）を変換する。 */
  const transformLine = (
    re: Float64Array,
    im: Float64Array,
    offset: number,
    stride: number
  ) => {
    for (let index = 0; index < n; index++) {
      const from = offset + (order[index] ?? 0) * stride;
      lineRe[index] = re[from] ?? 0;
      lineIm[index] = im[from] ?? 0;
    }
    for (let size = 2; size <= n; size *= 2) {
      for (let start = 0; start < n; start += size) {
        combine(start, size);
      }
    }
    for (let index = 0; index < n; index++) {
      re[offset + index * stride] = lineRe[index] ?? 0;
      im[offset + index * stride] = lineIm[index] ?? 0;
    }
  };
  return (re: Float64Array, im: Float64Array) => {
    for (let row = 0; row < n; row++) {
      transformLine(re, im, row * n, 1);
    }
    for (let column = 0; column < n; column++) {
      transformLine(re, im, column, n);
    }
  };
}

/** 標準正規分布の乱数（ボックス＝ミュラー法）。 */
function gaussian(random: () => number) {
  const radius = Math.sqrt(-2 * Math.log(Math.max(random(), 1e-12)));
  return radius * Math.cos(TAU * random());
}

/** 一辺 size（m）、n×n マスの、端どうしがつながる海面。 */
export function createOcean(options: {
  cells: number;
  size: number;
  random: () => number;
}) {
  const { cells: n, size, random } = options;
  const count = n * n;
  const spacing = TAU / size;
  const kx = new Float64Array(count);
  const kz = new Float64Array(count);
  const length = new Float64Array(count);
  const omega = new Float64Array(count);
  const mirror = new Uint32Array(count);
  const noise = new Float64Array(count * 2);
  /** 番号 0…n−1 を、波の本数 0, 1, …, n/2−1, −n/2, …, −1 に対応させる。 */
  const signed = (index: number) => (index < n / 2 ? index : index - n);
  for (let index = 0; index < count; index++) {
    const column = index % n;
    const row = Math.floor(index / n);
    kx[index] = signed(column) * spacing;
    kz[index] = signed(row) * spacing;
    length[index] = Math.hypot(kx[index] ?? 0, kz[index] ?? 0);
    omega[index] = Math.sqrt(GRAVITY * (length[index] ?? 0));
    mirror[index] = ((n - row) % n) * n + ((n - column) % n);
    noise[index * 2] = gaussian(random);
    noise[index * 2 + 1] = gaussian(random);
  }

  const startRe = new Float64Array(count);
  const startIm = new Float64Array(count);
  /** 風速（m/s）と風向き（ラジアン）から、波ごとの最初の振幅を決める。 */
  const setWind = (wind: number, direction: number) => {
    for (let index = 0; index < count; index++) {
      const edge = index % n === n / 2 || Math.floor(index / n) === n / 2;
      const energy = edge
        ? 0
        : waveSpectrum(kx[index] ?? 0, kz[index] ?? 0, wind, direction);
      const amplitude = 0.5 * Math.sqrt(energy) * spacing;
      startRe[index] = (noise[index * 2] ?? 0) * amplitude;
      startIm[index] = (noise[index * 2 + 1] ?? 0) * amplitude;
    }
  };

  const height = new Float64Array(count);
  const shiftX = new Float64Array(count);
  const shiftZ = new Float64Array(count);
  const rest = new Float64Array(count);
  const transform = inverseFft2(n);
  /** 時刻 time の海面を求める。choppy は横のずれの大きさ（1 で水の粒が円を描く幅）。 */
  const evolve = (time: number, choppy: number) => {
    for (let index = 0; index < count; index++) {
      const phase = (omega[index] ?? 0) * time;
      const c = Math.cos(phase);
      const s = Math.sin(phase);
      const pair = mirror[index] ?? 0;
      const ar = startRe[index] ?? 0;
      const ai = startIm[index] ?? 0;
      const br = startRe[pair] ?? 0;
      const bi = startIm[pair] ?? 0;
      // h(k, t) = h0(k) e^{−iωt} + conj(h0(−k)) e^{iωt}
      const hr = ar * c + ai * s + br * c + bi * s;
      const hi = ai * c - ar * s + br * s - bi * c;
      const k = Math.max(length[index] ?? 0, 1e-9);
      const ux = ((kx[index] ?? 0) / k) * choppy;
      const uz = ((kz[index] ?? 0) / k) * choppy;
      // 横のずれは D = i (k/|k|) h。高さを実部、x のずれを虚部に載せ、1 回の変換で両方求める
      height[index] = hr * (1 - ux);
      shiftX[index] = hi * (1 - ux);
      shiftZ[index] = -uz * hi;
      rest[index] = uz * hr;
    }
    transform(height, shiftX);
    transform(shiftZ, rest);
  };

  /** 1 マスの周りの水面が、もとの面積の何倍になっているか（ヤコビアン）。 */
  const areaRatio = (column: number, row: number) => {
    const right = row * n + ((column + 1) % n);
    const left = row * n + ((column + n - 1) % n);
    const front = ((row + 1) % n) * n + column;
    const back = ((row + n - 1) % n) * n + column;
    const step = (2 * size) / n;
    const xx = 1 + ((shiftX[right] ?? 0) - (shiftX[left] ?? 0)) / step;
    const zz = 1 + ((shiftZ[front] ?? 0) - (shiftZ[back] ?? 0)) / step;
    const xz = ((shiftX[front] ?? 0) - (shiftX[back] ?? 0)) / step;
    const zx = ((shiftZ[right] ?? 0) - (shiftZ[left] ?? 0)) / step;
    return xx * zz - xz * zx;
  };

  /** 格子の値を、位置 (x, z)（m。0 が格子の番号 0）でなめらかに読む。 */
  const read = (field: Float64Array, x: number, z: number) => {
    const u = (x / size) * n;
    const v = (z / size) * n;
    const column = Math.floor(u);
    const row = Math.floor(v);
    const at = (i: number, j: number) =>
      field[((((row + j) % n) + n) % n) * n + ((((column + i) % n) + n) % n)] ??
      0;
    const s = u - column;
    const t = v - row;
    const near = at(0, 0) * (1 - s) + at(1, 0) * s;
    const far = at(0, 1) * (1 - s) + at(1, 1) * s;
    return near * (1 - t) + far * t;
  };
  /** 位置 (x, z) の真上の水面の高さ。横のずれを打ち消しながら、もとの位置を探す。 */
  const surfaceHeight = (x: number, z: number) => {
    let restX = x;
    let restZ = z;
    for (let iteration = 0; iteration < 4; iteration++) {
      const nextX = x - read(shiftX, restX, restZ);
      restZ = z - read(shiftZ, restX, restZ);
      restX = nextX;
    }
    return read(height, restX, restZ);
  };

  return {
    height,
    shiftX,
    shiftZ,
    setWind,
    evolve,
    areaRatio,
    surfaceHeight,
  };
}
