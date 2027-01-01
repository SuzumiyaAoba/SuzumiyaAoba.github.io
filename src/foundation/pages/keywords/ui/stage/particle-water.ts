/** 水槽の中を動かす棒（円）。 */
export type Paddle = { x: number; y: number; r: number } | null;

export const GRAVITY = 9.81;
/** 壁からこの距離より内側に粒子を保つ。 */
const MARGIN = 0.01;

export type WaterOptions = {
  width: number;
  height: number;
  /** 粒子どうしが影響し合う距離。 */
  radius: number;
  /** 静かな水での粒子の間隔。 */
  spacing: number;
  capacity: number;
};

/**
 * 2 次元の粒子の水。粒子の置き場所、近くの粒子の探索（格子）、壁と棒による押し戻しを受け持つ。
 * 水としての動かし方（SPH・PBF）は、これを継いだクラスで書く。
 */
export abstract class ParticleWater {
  readonly width: number;
  readonly height: number;
  readonly radius: number;
  readonly spacing: number;
  readonly capacity: number;
  count = 0;
  readonly x: Float64Array;
  readonly y: Float64Array;
  readonly vx: Float64Array;
  readonly vy: Float64Array;
  readonly density: Float64Array;
  /** 静かな水の中での密度。 */
  restDensity = 1;
  protected readonly previousX: Float64Array;
  protected readonly previousY: Float64Array;
  /** 近くの粒子の一覧。粒子 i の分は neighborStart[i] から neighborStart[i + 1] の手前まで。 */
  protected readonly neighborStart: Int32Array;
  protected readonly neighbors: Int32Array;
  private readonly columns: number;
  private readonly rows: number;
  private readonly head: Int32Array;
  private readonly next: Int32Array;

  constructor(options: WaterOptions) {
    this.width = options.width;
    this.height = options.height;
    this.radius = options.radius;
    this.spacing = options.spacing;
    this.capacity = options.capacity;
    const n = options.capacity;
    this.x = new Float64Array(n);
    this.y = new Float64Array(n);
    this.vx = new Float64Array(n);
    this.vy = new Float64Array(n);
    this.density = new Float64Array(n);
    this.previousX = new Float64Array(n);
    this.previousY = new Float64Array(n);
    this.neighborStart = new Int32Array(n + 1);
    this.neighbors = new Int32Array(n * 64);
    this.columns = Math.ceil(this.width / this.radius) + 1;
    this.rows = Math.ceil(this.height / this.radius) + 1;
    this.head = new Int32Array(this.columns * this.rows);
    this.next = new Int32Array(n);
  }

  /** 左の壁ぎわに、幅 w・高さ h の水の柱を置く。 */
  fillColumn(w: number, h: number) {
    const { spacing } = this;
    this.count = 0;
    for (let j = 0; j * spacing < h; j++) {
      for (let i = 0; i * spacing < w; i++) {
        if (this.count >= this.capacity) {
          return;
        }
        const k = this.count++;
        // 真上にそろいすぎた並びは崩れ方が不自然なので、段ごとにわずかにずらす
        this.x[k] = MARGIN + (i + 0.5 + (j % 2) * 0.05) * spacing;
        this.y[k] = MARGIN + (j + 0.5) * spacing;
        this.vx[k] = 0;
        this.vy[k] = 0;
        this.density[k] = this.restDensity;
      }
    }
  }

  private column(value: number) {
    return Math.max(
      0,
      Math.min(this.columns - 1, Math.floor(value / this.radius))
    );
  }

  private row(value: number) {
    return Math.max(
      0,
      Math.min(this.rows - 1, Math.floor(value / this.radius))
    );
  }

  /** 影響する距離と同じ大きさのマスに粒子を振り分け、隣り合うマスだけを調べて近くの粒子を集める。 */
  protected findNeighbors() {
    const { head, next, columns, x, y } = this;
    head.fill(-1);
    for (let i = 0; i < this.count; i++) {
      const cell = this.row(y[i] ?? 0) * columns + this.column(x[i] ?? 0);
      next[i] = head[cell] ?? -1;
      head[cell] = i;
    }
    let cursor = 0;
    for (let i = 0; i < this.count; i++) {
      this.neighborStart[i] = cursor;
      const column = this.column(x[i] ?? 0);
      const row = this.row(y[i] ?? 0);
      for (let r = Math.max(0, row - 1); r <= row + 1 && r < this.rows; r++) {
        for (
          let c = Math.max(0, column - 1);
          c <= column + 1 && c < columns;
          c++
        ) {
          cursor = this.collect(i, r * columns + c, cursor);
        }
      }
    }
    this.neighborStart[this.count] = cursor;
  }

  /** マス cell の中から、粒子 i に近いものを一覧の cursor 番目以降へ書き足す。 */
  private collect(i: number, cell: number, cursor: number) {
    const { x, y, next, neighbors } = this;
    const xi = x[i] ?? 0;
    const yi = y[i] ?? 0;
    const reach = this.radius * this.radius;
    let end = cursor;
    for (let j = this.head[cell] ?? -1; j >= 0; j = next[j] ?? -1) {
      const dx = (x[j] ?? 0) - xi;
      const dy = (y[j] ?? 0) - yi;
      if (j !== i && dx * dx + dy * dy < reach && end < neighbors.length) {
        neighbors[end++] = j;
      }
    }
    return end;
  }

  /**
   * 壁と棒の中に入った粒子を押し戻す。
   * grip は壁に触れた粒子のすべりを止める割合（0 = よくすべる、1 = くっつく）。
   */
  protected collide(paddle: Paddle, grip = 0) {
    const { x, y } = this;
    for (let i = 0; i < this.count; i++) {
      let px = x[i] ?? 0;
      let py = y[i] ?? 0;
      if (paddle) {
        const dx = px - paddle.x;
        const dy = py - paddle.y;
        const d = Math.hypot(dx, dy);
        if (d < paddle.r && d > 1e-6) {
          px = paddle.x + (dx / d) * paddle.r;
          py = paddle.y + (dy / d) * paddle.r;
        }
      }
      // 壁の角で粒子がぴったり重なると押し離す向きが決まらないので、粒ごとに置く場所を少し変える
      const marginX = MARGIN + (i % 13) * 4e-4;
      const marginY = MARGIN + (i % 11) * 4e-4;
      const insideX = Math.min(this.width - marginX, Math.max(marginX, px));
      const insideY = Math.min(this.height - marginY, Math.max(marginY, py));
      const slideX = insideY === py ? 0 : grip;
      const slideY = insideX === px ? 0 : grip;
      x[i] = insideX + ((this.previousX[i] ?? 0) - insideX) * slideX;
      y[i] = insideY + ((this.previousY[i] ?? 0) - insideY) * slideY;
    }
  }

  /** 位置が動いた量から、速度を求め直す。 */
  protected deriveVelocity(h: number) {
    for (let i = 0; i < this.count; i++) {
      this.vx[i] = ((this.x[i] ?? 0) - (this.previousX[i] ?? 0)) / h;
      this.vy[i] = ((this.y[i] ?? 0) - (this.previousY[i] ?? 0)) / h;
    }
  }

  /** 水面に出ていない粒子だけで平均した密度（静かな水を 1 とする）。 */
  innerDensity() {
    let sum = 0;
    let inner = 0;
    for (let i = 0; i < this.count; i++) {
      const around =
        (this.neighborStart[i + 1] ?? 0) - (this.neighborStart[i] ?? 0);
      if (around >= this.fullNeighbors) {
        sum += this.density[i] ?? 0;
        inner++;
      }
    }
    return inner === 0 ? 1 : sum / inner / this.restDensity;
  }

  /** 内側の粒子とみなす、近くの粒子の数。 */
  private fullNeighbors = 0;

  /** 静かに並べた水で、基準の密度を測る。 */
  protected calibrate(weight: (distance: number) => number) {
    const { spacing, radius } = this;
    const reach = Math.ceil(radius / spacing);
    let sum = weight(0);
    let around = 0;
    for (let j = -reach; j <= reach; j++) {
      for (let i = -reach; i <= reach; i++) {
        const distance = Math.hypot(i, j) * spacing;
        if (distance > 0 && distance < radius) {
          sum += weight(distance);
          around++;
        }
      }
    }
    this.restDensity = sum;
    this.fullNeighbors = Math.floor(around * 0.85);
  }
}
