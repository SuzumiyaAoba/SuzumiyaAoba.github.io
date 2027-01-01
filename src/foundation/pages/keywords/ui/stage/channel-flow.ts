/** 過緩和の係数。1 より大きくすると、くり返しの収束が速くなる。 */
const OVER_RELAXATION = 1.7;
/** 柱の後ろに付ける波の、流れ込む速さに対する強さと、波長（マス）。 */
const RIPPLE = { strength: 0.7, length: 50 };

/**
 * 左から一定の速さで流れ込む水路を計算する、2 次元の縮まない流れ。
 * 横向きの速さ u をマスの左右の辺に、縦向きの速さ v を上下の辺に置く（MAC 格子）。
 * 長さの単位はマス。上下は壁、右は出口で、丸い柱を 1 本置ける。
 */
export class ChannelFlow {
  readonly nx: number;
  readonly ny: number;
  readonly inflow: number;
  u: Float32Array;
  v: Float32Array;
  readonly pressure: Float32Array;
  readonly divergence: Float32Array;
  /** 1 = 柱の中。 */
  readonly solid: Uint8Array;
  /** 1 = 圧力で速さを変えてよい辺（壁・柱・流れ込む側は 0）。 */
  private readonly openU: Float32Array;
  private readonly openV: Float32Array;
  /** 動かせる辺の数で割った過緩和の係数（柱の中は 0）。 */
  private readonly relaxation: Float32Array;
  private nextU: Float32Array;
  private nextV: Float32Array;
  private readonly forward: Float32Array;
  private readonly backward: Float32Array;
  private readonly carrierX: Float32Array;
  private readonly carrierY: Float32Array;

  constructor(nx: number, ny: number, inflow: number) {
    this.nx = nx;
    this.ny = ny;
    this.inflow = inflow;
    const faces = (nx + 1) * (ny + 1);
    this.u = new Float32Array(faces).fill(inflow);
    this.v = new Float32Array(faces);
    this.nextU = new Float32Array(faces);
    this.nextV = new Float32Array(faces);
    this.forward = new Float32Array(faces);
    this.backward = new Float32Array(faces);
    this.carrierX = new Float32Array(faces);
    this.carrierY = new Float32Array(faces);
    this.pressure = new Float32Array(nx * ny);
    this.divergence = new Float32Array(nx * ny);
    this.solid = new Uint8Array(nx * ny);
    this.openU = new Float32Array(faces);
    this.openV = new Float32Array(faces);
    this.relaxation = new Float32Array(nx * ny);
    this.markOpenFaces();
  }

  /** 水路全体を、流れ込む速さの一様な流れに戻す。 */
  restart() {
    this.u.fill(this.inflow);
    this.v.fill(0);
    this.pressure.fill(0);
    this.applyWalls();
  }

  /** 柱の後ろの流れを、上下に波打たせる。まっすぐな流れから始めるより、渦の列が早く育つ。 */
  ripple(x: number, y: number, radius: number) {
    const { nx, ny, inflow, v } = this;
    const start = x + radius;
    for (let j = 1; j < ny; j++) {
      const across = Math.exp(-(((j - y) / (radius * 1.5)) ** 2));
      for (let i = Math.ceil(start); i < nx; i++) {
        const along = i + 0.5 - start;
        const wave = Math.sin((along / RIPPLE.length) * Math.PI * 2);
        const k = j * (nx + 1) + i;
        v[k] =
          (v[k] ?? 0) +
          RIPPLE.strength * inflow * across * wave * Math.min(1, along / 6);
      }
    }
  }

  /** 柱を置き直す。 */
  setPillar(x: number, y: number, radius: number) {
    for (let j = 0; j < this.ny; j++) {
      for (let i = 0; i < this.nx; i++) {
        const inside = Math.hypot(i + 0.5 - x, j + 0.5 - y) < radius;
        this.solid[j * this.nx + i] = inside ? 1 : 0;
      }
    }
    this.markOpenFaces();
    this.applyWalls();
  }

  /** 圧力で速さを変えられる辺と、マスごとの係数を調べておく。 */
  private markOpenFaces() {
    const { nx, ny, solid, openU, openV, relaxation } = this;
    const stride = nx + 1;
    openU.fill(1);
    openV.fill(1);
    for (let j = 0; j < ny; j++) {
      openU[j * stride] = 0;
    }
    for (let i = 0; i < nx; i++) {
      openV[i] = 0;
      openV[ny * stride + i] = 0;
    }
    for (let c = 0; c < solid.length; c++) {
      if (solid[c] === 1) {
        const f = Math.floor(c / nx) * stride + (c % nx);
        openU[f] = 0;
        openU[f + 1] = 0;
        openV[f] = 0;
        openV[f + stride] = 0;
      }
    }
    for (let c = 0; c < solid.length; c++) {
      const f = Math.floor(c / nx) * stride + (c % nx);
      const sides =
        (openU[f] ?? 0) +
        (openU[f + 1] ?? 0) +
        (openV[f] ?? 0) +
        (openV[f + stride] ?? 0);
      relaxation[c] = sides > 0 ? OVER_RELAXATION / sides : 0;
    }
  }

  isSolidAt(x: number, y: number) {
    const i = Math.floor(x);
    const j = Math.floor(y);
    return this.solid[j * this.nx + i] === 1;
  }

  /** u と v の格子から、線形補間で値を読む。(gx, gy) は格子の番号。 */
  private sample(field: Float32Array, gx: number, gy: number, rows: number) {
    const stride = this.nx + 1;
    const x = Math.min(this.nx - 0.001, Math.max(0, gx));
    const y = Math.min(rows - 1.001, Math.max(0, gy));
    const i = Math.floor(x);
    const j = Math.floor(y);
    const s = x - i;
    const t = y - j;
    const k = j * stride + i;
    const low = (field[k] ?? 0) * (1 - s) + (field[k + 1] ?? 0) * s;
    const high =
      (field[k + stride] ?? 0) * (1 - s) + (field[k + stride + 1] ?? 0) * s;
    return low * (1 - t) + high * t;
  }

  /** 場所 (x, y) の横向きの速さ。 */
  speedX(x: number, y: number) {
    return this.sample(this.u, x, y - 0.5, this.ny);
  }

  /** 場所 (x, y) の縦向きの速さ。 */
  speedY(x: number, y: number) {
    return this.sample(this.v, x - 0.5, y, this.ny + 1);
  }

  /** 壁と柱を通り抜ける速さを 0 にし、左端の流れ込みを決めた速さにする。 */
  private applyWalls() {
    const { nx, ny, u, v, solid } = this;
    const stride = nx + 1;
    for (let j = 0; j < ny; j++) {
      u[j * stride] = this.inflow;
      for (let i = 0; i < nx; i++) {
        if (solid[j * nx + i] === 1) {
          u[j * stride + i] = 0;
          u[j * stride + i + 1] = 0;
          v[j * stride + i] = 0;
          v[(j + 1) * stride + i] = 0;
        }
      }
    }
    for (let i = 0; i < nx; i++) {
      v[i] = 0;
      v[ny * stride + i] = 0;
    }
  }

  /** 辺の上での流れの向きと速さを、まわりの辺の平均から求めておく。 */
  private carrierAt(k: number, i: number, j: number, horizontal: boolean) {
    const { nx, ny, u, v } = this;
    const stride = nx + 1;
    if (horizontal) {
      const left = Math.max(0, i - 1);
      const right = Math.min(nx - 1, i);
      const y =
        (v[j * stride + left] ?? 0) +
        (v[j * stride + right] ?? 0) +
        (v[(j + 1) * stride + left] ?? 0) +
        (v[(j + 1) * stride + right] ?? 0);
      this.carrierX[k] = u[k] ?? 0;
      this.carrierY[k] = y / 4;
      return;
    }
    const below = Math.max(0, j - 1);
    const above = Math.min(ny - 1, j);
    const x =
      (u[below * stride + i] ?? 0) +
      (u[below * stride + Math.min(nx, i + 1)] ?? 0) +
      (u[above * stride + i] ?? 0) +
      (u[above * stride + Math.min(nx, i + 1)] ?? 0);
    this.carrierX[k] = x / 4;
    this.carrierY[k] = v[k] ?? 0;
  }

  /** from の値を、流れを step 秒さかのぼった場所から読んで to に書く（半ラグランジュ移流）。 */
  private trace(
    from: Float32Array,
    to: Float32Array,
    step: number,
    rows: number
  ) {
    const stride = this.nx + 1;
    for (let j = 0; j < rows; j++) {
      for (let i = 0; i < stride; i++) {
        const k = j * stride + i;
        to[k] = this.sample(
          from,
          i - step * (this.carrierX[k] ?? 0),
          j - step * (this.carrierY[k] ?? 0),
          rows
        );
      }
    }
  }

  /**
   * 速度の成分 1 つを、流れに沿って運ぶ（MacCormack 法）。
   * 半ラグランジュ移流だけでは渦がならされてしまうので、誤差を見積もって戻す。
   */
  private advectComponent(
    source: Float32Array,
    target: Float32Array,
    dt: number,
    horizontal: boolean
  ) {
    const { forward, backward } = this;
    const stride = this.nx + 1;
    const rows = horizontal ? this.ny : this.ny + 1;
    for (let j = 0; j < rows; j++) {
      for (let i = 0; i < stride; i++) {
        this.carrierAt(j * stride + i, i, j, horizontal);
      }
    }
    this.trace(source, forward, dt, rows);
    this.trace(forward, backward, -dt, rows);
    for (let j = 0; j < rows; j++) {
      const first = j * stride;
      for (let k = first; k < first + stride; k++) {
        const own = source[k] ?? 0;
        const value = (forward[k] ?? 0) + 0.5 * (own - (backward[k] ?? 0));
        // まわりにない値が生まれないよう、隣の値の範囲に収める
        const left = source[Math.max(first, k - 1)] ?? 0;
        const right = source[Math.min(first + this.nx, k + 1)] ?? 0;
        const below = source[j > 0 ? k - stride : k] ?? 0;
        const above = source[j < rows - 1 ? k + stride : k] ?? 0;
        target[k] = Math.min(
          Math.max(value, Math.min(left, right, below, above, own)),
          Math.max(left, right, below, above, own)
        );
      }
    }
  }

  /** 流れが自分自身を運ぶ（移流）。 */
  advect(dt: number) {
    this.advectComponent(this.u, this.nextU, dt, true);
    this.advectComponent(this.v, this.nextV, dt, false);
    [this.u, this.nextU] = [this.nextU, this.u];
    [this.v, this.nextV] = [this.nextV, this.v];
    // 出口では、手前の流れがそのまま出ていく
    const stride = this.nx + 1;
    for (let j = 0; j < this.ny; j++) {
      const outlet = j * stride + this.nx;
      this.u[outlet] = Math.max(0, this.u[outlet - 1] ?? 0);
    }
    this.applyWalls();
  }

  /**
   * 圧力投影：流れ込んだ分だけ流れ出すように、マスごとに圧力で押し出すことをくり返す。
   * マスの圧力を上げると、動かせる 4 つの辺から外へ流れ出す速さが増える。
   */
  project(iterations: number) {
    const { nx, ny, u, v, openU, openV, pressure, relaxation } = this;
    const stride = nx + 1;
    pressure.fill(0);
    for (let iteration = 0; iteration < iterations; iteration++) {
      for (let j = 0; j < ny; j++) {
        for (let i = 0; i < nx; i++) {
          const c = j * nx + i;
          const left = j * stride + i;
          const right = left + 1;
          const above = left + stride;
          const outflow =
            (u[right] ?? 0) - (u[left] ?? 0) + (v[above] ?? 0) - (v[left] ?? 0);
          const amount = -outflow * (relaxation[c] ?? 0);
          pressure[c] = (pressure[c] ?? 0) + amount;
          u[left] = (u[left] ?? 0) - amount * (openU[left] ?? 0);
          u[right] = (u[right] ?? 0) + amount * (openU[right] ?? 0);
          v[left] = (v[left] ?? 0) - amount * (openV[left] ?? 0);
          v[above] = (v[above] ?? 0) + amount * (openV[above] ?? 0);
        }
      }
    }
  }

  /** 圧力を使わないときに、前の結果を消す。 */
  clearPressure() {
    this.pressure.fill(0);
  }

  /** 残っている発散（流れ出す量 − 流れ込む量）を測り、二乗平均平方根を返す。 */
  measureDivergence() {
    const { nx, u, v, solid, divergence } = this;
    const stride = nx + 1;
    let sum = 0;
    let cells = 0;
    for (let c = 0; c < divergence.length; c++) {
      if (solid[c] === 1) {
        divergence[c] = 0;
        continue;
      }
      const f = Math.floor(c / nx) * stride + (c % nx);
      const value =
        (u[f + 1] ?? 0) - (u[f] ?? 0) + (v[f + stride] ?? 0) - (v[f] ?? 0);
      divergence[c] = value;
      sum += value * value;
      cells++;
    }
    return Math.sqrt(sum / cells);
  }
}
