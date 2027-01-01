/**
 * 粒子と格子を組み合わせた 2 次元の流体（PIC / FLIP / APIC）。
 * 速度はマスの辺に置く（u は左の辺、v は下の辺）。粒子の押し離しと圧力の解き方は、
 * Matthias Müller の「Ten Minute Physics」の FLIP の回を参考にした。
 */

const AIR = 0;
const WATER = 1;
const WALL = 2;
const ROD = 3;

/** 圧力を解くときの過緩和の係数。 */
const OVER_RELAXATION = 1.9;
/** 粒子の間隔は、この値の 2 倍（マスの大きさに対する比）。 */
const PARTICLE_RADIUS = 0.3;
/**
 * 粒子どうしが、最初の間隔に対してどこまで近づいてよいか。
 * ばらけた並びは隙間が増えるので、1 にすると水のかさが増える。
 */
const CLOSEST = 0.8;

export type Transfer = "pic" | "flip" | "apic";

type Rod = { x: number; y: number; r: number; vx: number; vy: number } | null;

type StepOptions = {
  dt: number;
  gravity: number;
  mode: Transfer;
  /** FLIP の割合（mode が "flip" のときだけ使う）。 */
  flipRatio: number;
  iterations: number;
  rod: Rod;
};

/** 粒子を囲む 4 点への重み。1 粒ごとに書き換えて使い回す。 */
type Stencil = {
  /** 左下の点の番号。 */
  base: number;
  /** 左下の点からの位置（0〜1）。 */
  tx: number;
  ty: number;
};

export class PicFluid {
  readonly columns: number;
  readonly rows: number;
  /** マスの大きさ。 */
  readonly cell: number;
  /** 粒子の半径。 */
  readonly radius: number;
  readonly capacity: number;
  count = 0;
  readonly x: Float32Array;
  readonly y: Float32Array;
  readonly vx: Float32Array;
  readonly vy: Float32Array;
  readonly u: Float32Array;
  readonly v: Float32Array;
  /** 速度の傾き（APIC）。粒子ごとに ∂u/∂x, ∂u/∂y, ∂v/∂x, ∂v/∂y。 */
  readonly affine: Float32Array;
  private readonly weightU: Float32Array;
  private readonly weightV: Float32Array;
  private readonly beforeU: Float32Array;
  private readonly beforeV: Float32Array;
  private readonly kind: Uint8Array;
  private readonly wall: Uint8Array;
  private readonly stencil: Stencil = { base: 0, tx: 0, ty: 0 };
  // 粒子の押し離しに使う、細かいマスへの振り分け
  private readonly binSize: number;
  private readonly binColumns: number;
  private readonly binRows: number;
  private readonly binHead: Int32Array;
  private readonly binNext: Int32Array;

  /** cellsX × cellsY マスの水槽。外周の 1 マスは壁にする（closed なら上も塞ぐ）。 */
  constructor(options: {
    cellsX: number;
    cellsY: number;
    cell: number;
    capacity: number;
    closed?: boolean;
  }) {
    const { cellsX, cellsY, cell, capacity } = options;
    this.columns = cellsX;
    this.rows = cellsY;
    this.cell = cell;
    this.radius = PARTICLE_RADIUS * cell;
    this.capacity = capacity;
    const cells = cellsX * cellsY;
    this.u = new Float32Array(cells);
    this.v = new Float32Array(cells);
    this.weightU = new Float32Array(cells);
    this.weightV = new Float32Array(cells);
    this.beforeU = new Float32Array(cells);
    this.beforeV = new Float32Array(cells);
    this.kind = new Uint8Array(cells);
    this.wall = new Uint8Array(cells);
    this.x = new Float32Array(capacity);
    this.y = new Float32Array(capacity);
    this.vx = new Float32Array(capacity);
    this.vy = new Float32Array(capacity);
    this.affine = new Float32Array(capacity * 4);
    this.binSize = 2.2 * this.radius;
    this.binColumns = Math.floor((cellsX * cell) / this.binSize) + 1;
    this.binRows = Math.floor((cellsY * cell) / this.binSize) + 1;
    this.binHead = new Int32Array(this.binColumns * this.binRows);
    this.binNext = new Int32Array(capacity);
    for (let j = 0; j < cellsY; j++) {
      for (let i = 0; i < cellsX; i++) {
        const outer =
          i === 0 ||
          i === cellsX - 1 ||
          j === 0 ||
          (options.closed === true && j === cellsY - 1);
        this.wall[j * cellsX + i] = outer ? 1 : 0;
      }
    }
  }

  /**
   * inside が true を返す場所に、粒子を互い違いに敷き詰める。
   * 渡す座標は、壁を除いた内側の左下を原点とする。
   */
  fill(inside: (x: number, y: number) => boolean) {
    const { cell, radius } = this;
    const dx = 2 * radius;
    const dy = Math.sqrt(3) * radius;
    const width = (this.columns - 2) * cell;
    const height = (this.rows - 2) * cell;
    this.count = 0;
    for (let j = 0; radius + j * dy <= height - radius + 1e-9; j++) {
      const shift = (j % 2) * radius;
      for (let i = 0; radius + shift + i * dx <= width - radius + 1e-9; i++) {
        const px = radius + shift + i * dx;
        const py = radius + j * dy;
        if (this.count < this.capacity && inside(px, py)) {
          const k = this.count++;
          this.x[k] = cell + px;
          this.y[k] = cell + py;
        }
      }
    }
    this.vx.fill(0);
    this.vy.fill(0);
    this.affine.fill(0);
    this.kind.fill(AIR);
  }

  step(options: StepOptions) {
    const { dt, rod, mode } = options;
    this.drift(dt);
    this.pushApart();
    this.pushApart();
    this.collide(rod);
    for (let i = 0; i < this.count; i++) {
      this.vy[i] = (this.vy[i] ?? 0) + dt * options.gravity;
    }
    this.markCells(rod);
    this.toGrid(mode === "apic", rod);
    this.solvePressure(options.iterations);
    const flip = mode === "flip" ? options.flipRatio : 0;
    this.toParticles(flip, mode === "apic");
  }

  /**
   * 粒子を、前のステップで縮まないように直した格子の速度で運ぶ。
   * 重力を足した直後の速度で運ぶと、水が少しずつ沈んで、かさが減る。
   * まっすぐ 1 回で動かすと渦の外へずれていくので、途中（半ステップ先）の速度を使う。
   */
  private drift(dt: number) {
    const { x, y } = this;
    for (let i = 0; i < this.count; i++) {
      const fromX = x[i] ?? 0;
      const fromY = y[i] ?? 0;
      x[i] = fromX + 0.5 * dt * this.flowX(i);
      y[i] = fromY + 0.5 * dt * this.flowY(i);
      const midX = this.flowX(i);
      const midY = this.flowY(i);
      x[i] = fromX + dt * midX;
      y[i] = fromY + dt * midY;
    }
  }

  /** 粒子のいる場所の、格子の速度。 */
  private flowX(i: number) {
    const { u } = this;
    return this.gather(i, this.vx[i] ?? 0, u, u, 0, -1, 0, 0.5, 1);
  }

  private flowY(i: number) {
    const { v } = this;
    return this.gather(i, this.vy[i] ?? 0, v, v, 0, -1, 0.5, 0, this.columns);
  }

  /** 粒子どうしが重ならないよう押し離す（混み合って体積が減るのを防ぐ）。 */
  private pushApart() {
    const { x, y, binHead, binNext, binSize, binColumns, binRows } = this;
    binHead.fill(-1);
    for (let i = 0; i < this.count; i++) {
      const bin = this.binOf(x[i] ?? 0, y[i] ?? 0);
      binNext[i] = binHead[bin] ?? -1;
      binHead[bin] = i;
    }
    for (let i = 0; i < this.count; i++) {
      const column = Math.floor((x[i] ?? 0) / binSize);
      const row = Math.floor((y[i] ?? 0) / binSize);
      const right = Math.min(column + 1, binColumns - 1);
      const top = Math.min(row + 1, binRows - 1);
      for (let r = Math.max(row - 1, 0); r <= top; r++) {
        for (let c = Math.max(column - 1, 0); c <= right; c++) {
          this.separate(i, r * binColumns + c);
        }
      }
    }
  }

  private binOf(px: number, py: number) {
    const { binSize, binColumns, binRows } = this;
    const column = Math.floor(px / binSize);
    const row = Math.floor(py / binSize);
    return (
      Math.max(0, Math.min(binRows - 1, row)) * binColumns +
      Math.max(0, Math.min(binColumns - 1, column))
    );
  }

  /** 粒子 i を、bin の中の番号が大きい粒子と押し離す（1 組を 1 回だけ調べる）。 */
  private separate(i: number, bin: number) {
    const { x, y, binNext } = this;
    const gap = 2 * this.radius * CLOSEST;
    for (let j = this.binHead[bin] ?? -1; j >= 0; j = binNext[j] ?? -1) {
      if (j <= i) {
        continue;
      }
      const dx = (x[j] ?? 0) - (x[i] ?? 0);
      const dy = (y[j] ?? 0) - (y[i] ?? 0);
      const d2 = dx * dx + dy * dy;
      if (d2 >= gap * gap || d2 === 0) {
        continue;
      }
      const d = Math.sqrt(d2);
      const push = (0.5 * (gap - d)) / d;
      x[i] = (x[i] ?? 0) - dx * push;
      y[i] = (y[i] ?? 0) - dy * push;
      x[j] = (x[j] ?? 0) + dx * push;
      y[j] = (y[j] ?? 0) + dy * push;
    }
  }

  /** 棒と壁の中に入った粒子を押し戻す。 */
  private collide(rod: Rod) {
    const { x, y, vx, vy, cell, radius } = this;
    const low = cell + radius;
    const right = (this.columns - 1) * cell - radius;
    const top = (this.rows - 1) * cell - radius;
    for (let i = 0; i < this.count; i++) {
      if (rod) {
        this.collideRod(i, rod);
      }
      const px = x[i] ?? 0;
      const py = y[i] ?? 0;
      if (px < low || px > right) {
        x[i] = px < low ? low : right;
        vx[i] = 0;
      }
      if (py < low || py > top) {
        y[i] = py < low ? low : top;
        vy[i] = 0;
      }
    }
  }

  private collideRod(i: number, rod: NonNullable<Rod>) {
    const dx = (this.x[i] ?? 0) - rod.x;
    const dy = (this.y[i] ?? 0) - rod.y;
    const reach = rod.r + this.radius;
    const d = Math.hypot(dx, dy);
    if (d >= reach || d < 1e-9) {
      return;
    }
    const nx = dx / d;
    const ny = dy / d;
    this.x[i] = rod.x + nx * reach;
    this.y[i] = rod.y + ny * reach;
    // 棒へ食い込む向きの速さだけを、棒の速さに合わせる
    const inward =
      ((this.vx[i] ?? 0) - rod.vx) * nx + ((this.vy[i] ?? 0) - rod.vy) * ny;
    if (inward < 0) {
      this.vx[i] = (this.vx[i] ?? 0) - inward * nx;
      this.vy[i] = (this.vy[i] ?? 0) - inward * ny;
    }
  }

  /** 粒子のいるマスを水、ほかを空気とする。棒の中は、空気ではなく固体として扱う。 */
  private markCells(rod: Rod) {
    const { kind, wall, columns, cell } = this;
    for (let k = 0; k < kind.length; k++) {
      kind[k] = wall[k] === 1 ? WALL : AIR;
    }
    if (rod) {
      this.markRod(rod);
    }
    for (let i = 0; i < this.count; i++) {
      const column = Math.floor((this.x[i] ?? 0) / cell);
      const row = Math.floor((this.y[i] ?? 0) / cell);
      const k = row * columns + column;
      if (kind[k] === AIR) {
        kind[k] = WATER;
      }
    }
  }

  private markRod(rod: NonNullable<Rod>) {
    const { kind, wall, columns, cell } = this;
    for (let k = 0; k < kind.length; k++) {
      const dx = ((k % columns) + 0.5) * cell - rod.x;
      const dy = (Math.floor(k / columns) + 0.5) * cell - rod.y;
      if (wall[k] === 0 && dx * dx + dy * dy < rod.r * rod.r) {
        kind[k] = ROD;
      }
    }
  }

  /** 壁か棒のマスか。 */
  private solid(k: number) {
    return (this.kind[k] ?? AIR) >= WALL;
  }

  /** 粒子を囲む 4 点と重み。offsetX・offsetY は、値を置く点がマスの左下からどれだけずれるか。 */
  private locate(i: number, offsetX: number, offsetY: number) {
    const { columns, rows, cell, stencil } = this;
    const gx = (this.x[i] ?? 0) / cell - offsetX;
    const gy = (this.y[i] ?? 0) / cell - offsetY;
    const column = Math.max(0, Math.min(columns - 2, Math.floor(gx)));
    const row = Math.max(0, Math.min(rows - 2, Math.floor(gy)));
    stencil.base = row * columns + column;
    stencil.tx = gx - column;
    stencil.ty = gy - row;
    return stencil;
  }

  /** 粒子の速度を、近くの点へ重み付きで集める。 */
  private toGrid(affine: boolean, rod: Rod) {
    const { u, v, weightU, weightV } = this;
    u.fill(0);
    v.fill(0);
    weightU.fill(0);
    weightV.fill(0);
    for (let i = 0; i < this.count; i++) {
      this.deposit(i, u, weightU, this.vx[i] ?? 0, affine ? 4 * i : -1, 0, 0.5);
      this.deposit(
        i,
        v,
        weightV,
        this.vy[i] ?? 0,
        affine ? 4 * i + 2 : -1,
        0.5,
        0
      );
    }
    for (let k = 0; k < u.length; k++) {
      u[k] = (u[k] ?? 0) / Math.max(1e-9, weightU[k] ?? 0);
      v[k] = (v[k] ?? 0) / Math.max(1e-9, weightV[k] ?? 0);
    }
    this.applySolids(rod);
    this.beforeU.set(u);
    this.beforeV.set(v);
  }

  /** slope は affine の中での傾きの位置（−1 なら傾きを使わない）。 */
  private deposit(
    i: number,
    field: Float32Array,
    weights: Float32Array,
    velocity: number,
    slope: number,
    offsetX: number,
    offsetY: number
  ) {
    const { base, tx, ty } = this.locate(i, offsetX, offsetY);
    const { columns, cell } = this;
    const gx = slope < 0 ? 0 : (this.affine[slope] ?? 0) * cell;
    const gy = slope < 0 ? 0 : (this.affine[slope + 1] ?? 0) * cell;
    // 左下の点で受け取る速度。右・上の点では、傾き × 1 マスぶんずつ変わる
    const corner = velocity - gx * tx - gy * ty;
    const w00 = (1 - tx) * (1 - ty);
    const w10 = tx * (1 - ty);
    const w01 = (1 - tx) * ty;
    const w11 = tx * ty;
    const above = base + columns;
    field[base] = (field[base] ?? 0) + w00 * corner;
    field[base + 1] = (field[base + 1] ?? 0) + w10 * (corner + gx);
    field[above] = (field[above] ?? 0) + w01 * (corner + gy);
    field[above + 1] = (field[above + 1] ?? 0) + w11 * (corner + gx + gy);
    weights[base] = (weights[base] ?? 0) + w00;
    weights[base + 1] = (weights[base + 1] ?? 0) + w10;
    weights[above] = (weights[above] ?? 0) + w01;
    weights[above + 1] = (weights[above + 1] ?? 0) + w11;
  }

  /** 壁の面を横切る速度を 0 に、棒の面を横切る速度を棒の速度にする。 */
  private applySolids(rod: Rod) {
    const { columns, rows, u, v } = this;
    for (let j = 0; j < rows; j++) {
      for (let i = 0; i < columns; i++) {
        const k = j * columns + i;
        this.coverFace(u, k, i > 0 ? k - 1 : k, rod?.vx ?? 0);
        this.coverFace(v, k, j > 0 ? k - columns : k, rod?.vy ?? 0);
      }
    }
  }

  /** マス k と、その左か下のマス other との間の面。どちらも固体でなければ何もしない。 */
  private coverFace(
    field: Float32Array,
    k: number,
    other: number,
    rodSpeed: number
  ) {
    if (this.solid(k) || this.solid(other)) {
      const isWall = this.kind[k] === WALL || this.kind[other] === WALL;
      field[k] = isWall ? 0 : rodSpeed;
    }
  }

  /** 水のあるマスで流れ込む量と流れ出す量が釣り合うように、辺の速度を直す。 */
  private solvePressure(iterations: number) {
    const { columns, rows, kind } = this;
    for (let iteration = 0; iteration < iterations; iteration++) {
      for (let j = 1; j < rows - 1; j++) {
        for (let i = 1; i < columns - 1; i++) {
          const k = j * columns + i;
          if (kind[k] === WATER) {
            this.balance(k);
          }
        }
      }
    }
  }

  private balance(k: number) {
    const { u, v, columns } = this;
    const left = this.solid(k - 1) ? 0 : 1;
    const right = this.solid(k + 1) ? 0 : 1;
    const bottom = this.solid(k - columns) ? 0 : 1;
    const top = this.solid(k + columns) ? 0 : 1;
    const open = left + right + bottom + top;
    if (open === 0) {
      return;
    }
    const divergence =
      (u[k + 1] ?? 0) - (u[k] ?? 0) + (v[k + columns] ?? 0) - (v[k] ?? 0);
    const push = (-divergence / open) * OVER_RELAXATION;
    u[k] = (u[k] ?? 0) - left * push;
    u[k + 1] = (u[k + 1] ?? 0) + right * push;
    v[k] = (v[k] ?? 0) - bottom * push;
    v[k + columns] = (v[k + columns] ?? 0) + top * push;
  }

  /** 格子の速度を粒子へ戻す。flip は、格子で変わった分だけを足す割合。 */
  private toParticles(flip: number, affine: boolean) {
    for (let i = 0; i < this.count; i++) {
      this.vx[i] = this.gather(
        i,
        this.vx[i] ?? 0,
        this.u,
        this.beforeU,
        flip,
        affine ? 4 * i : -1,
        0,
        0.5,
        1
      );
      this.vy[i] = this.gather(
        i,
        this.vy[i] ?? 0,
        this.v,
        this.beforeV,
        flip,
        affine ? 4 * i + 2 : -1,
        0.5,
        0,
        this.columns
      );
    }
  }

  /** 値が決まっている点か（両側とも空気の辺は、だれも値を決めていない）。 */
  private known(k: number, stride: number) {
    return this.kind[k] !== AIR || this.kind[k - stride] !== AIR ? 1 : 0;
  }

  private gather(
    i: number,
    velocity: number,
    field: Float32Array,
    before: Float32Array,
    flip: number,
    slope: number,
    offsetX: number,
    offsetY: number,
    stride: number
  ) {
    const { base, tx, ty } = this.locate(i, offsetX, offsetY);
    const above = base + this.columns;
    const w00 = (1 - tx) * (1 - ty) * this.known(base, stride);
    const w10 = tx * (1 - ty) * this.known(base + 1, stride);
    const w01 = (1 - tx) * ty * this.known(above, stride);
    const w11 = tx * ty * this.known(above + 1, stride);
    const total = w00 + w10 + w01 + w11;
    if (total <= 1e-6) {
      return velocity;
    }
    const f00 = field[base] ?? 0;
    const f10 = field[base + 1] ?? 0;
    const f01 = field[above] ?? 0;
    const f11 = field[above + 1] ?? 0;
    const pic = (w00 * f00 + w10 * f10 + w01 * f01 + w11 * f11) / total;
    if (slope >= 0) {
      this.storeSlope(slope, pic, base, tx, ty, field, stride);
    }
    if (flip === 0) {
      return pic;
    }
    const old =
      (w00 * (before[base] ?? 0) +
        w10 * (before[base + 1] ?? 0) +
        w01 * (before[above] ?? 0) +
        w11 * (before[above + 1] ?? 0)) /
      total;
    return (1 - flip) * pic + flip * (velocity + pic - old);
  }

  /** 粒子の周りで速度がどう変わるか（傾き）を覚える。値のない点は、変化なしとみなす。 */
  private storeSlope(
    slope: number,
    pic: number,
    base: number,
    tx: number,
    ty: number,
    field: Float32Array,
    stride: number
  ) {
    const above = base + this.columns;
    const difference = (k: number) =>
      this.known(k, stride) === 1 ? (field[k] ?? 0) - pic : 0;
    const d00 = difference(base);
    const d10 = difference(base + 1);
    const d01 = difference(above);
    const d11 = difference(above + 1);
    this.affine[slope] =
      ((d10 - d00) * (1 - ty) + (d11 - d01) * ty) / this.cell;
    this.affine[slope + 1] =
      ((d01 - d00) * (1 - tx) + (d11 - d10) * tx) / this.cell;
  }

  /** そのマスに水があるか。 */
  hasWater(column: number, row: number) {
    return this.kind[row * this.columns + column] === WATER;
  }

  /** 粒子の速度と、その場所の格子の速度との差（二乗平均平方根）。 */
  roughness() {
    let sum = 0;
    for (let i = 0; i < this.count; i++) {
      sum +=
        ((this.vx[i] ?? 0) - this.flowX(i)) ** 2 +
        ((this.vy[i] ?? 0) - this.flowY(i)) ** 2;
    }
    return Math.sqrt(sum / Math.max(1, this.count));
  }
}
