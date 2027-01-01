/**
 * 2 次元の MPM（物質点法）。粒子が質量・速度・変形を持ち、力と衝突は格子の上で計算する。
 * 受け渡しは MLS-MPM（Hu ら、2018）、雪の塑性は Stomakhin ら（2013）の方法による。
 */

export const WATER = 0;
export const JELLY = 1;
export const SNOW = 2;

/** 外側の、材料が入れない節点の数。 */
export const MARGIN = 2;
const GRAVITY = 9.81;
/** 密度（kg/m³）。3 つの材料で同じにして、硬さの違いだけを比べる。 */
const DENSITY = 1000;
const POISSON = 0.25;
/** 水の縮みにくさ（Pa）。実際の水よりずっと小さいが、この場面では縮みが 1 割に収まる。 */
const WATER_BULK = 160_000;
/** 水の粒子が覚える伸びの上限（体積の比）。 */
const WATER_STRETCH = 1.1;
const SNOW_YOUNG = 80_000;
/** 雪が元に戻れる縮みと伸びの限度。これを超えた分は形が変わったままになる。 */
const SNOW_SQUEEZE = 0.025;
const SNOW_STRETCH = 0.0075;
/** 押し固められた雪が硬くなる上限（倍率）と、ゆるんだ雪が軟らかくなる下限。 */
const HARDEST = 5;
const SOFTEST = 0.05;
/** 1 刻みで音が進んでよい距離（マスの大きさに対する比）。 */
const COURANT = 0.7;
/** 動く速さの見込み（m/s）。 */
const TOP_SPEED = 4;
/** 壁や棒とのこすれ。水はすべり、ゼリーと雪は引っかかる。 */
const GRIP = [0, 0.35, 0.6] as const;

export type MpmRod = {
  x: number;
  y: number;
  r: number;
  vx: number;
  vy: number;
};

type MpmSettings = {
  /** ゼリーのヤング率（Pa）。 */
  jellyYoung: number;
  /** 雪の固まりやすさ（押し固められたときに硬くなる度合い）。 */
  hardening: number;
};

/** ヤング率から、ずれと体積変化への硬さ（ラメ定数 μ・λ）を求める。 */
const lame = (young: number) => ({
  mu: young / (2 * (1 + POISSON)),
  lambda: (young * POISSON) / ((1 + POISSON) * (1 - 2 * POISSON)),
});

const soundSpeed = (young: number) => {
  const { mu, lambda } = lame(young);
  return Math.sqrt((lambda + 2 * mu) / DENSITY);
};

/** 二次の B スプライン。3 つの節点への重み。 */
const weigh = (out: Float64Array, f: number) => {
  out[0] = 0.5 * (1.5 - f) ** 2;
  out[1] = 0.75 - (f - 1) ** 2;
  out[2] = 0.5 * (f - 0.5) ** 2;
};

export class MpmSolid {
  readonly columns: number;
  readonly rows: number;
  readonly cell: number;
  readonly capacity: number;
  /** 粒子の間隔。1 マスに 2×2 個並べる。 */
  readonly spacing: number;
  count = 0;
  readonly x: Float64Array;
  readonly y: Float64Array;
  readonly vx: Float64Array;
  readonly vy: Float64Array;
  /** 材料の種類（WATER・JELLY・SNOW）。 */
  readonly material: Uint8Array;
  /** 粒子の周りの速度の傾き（APIC と同じ）。 */
  private readonly slope: Float64Array;
  /** 変形勾配 F。最初の形から、どう伸び縮みし、回ったか。水は F の 1 番目に体積の比だけを入れる。 */
  readonly deformation: Float64Array;
  /** 雪が元に戻らず変わった体積の比。 */
  readonly plastic: Float64Array;
  /** 節点の質量と速度。 */
  readonly mass: Float64Array;
  readonly u: Float64Array;
  readonly v: Float64Array;
  private readonly grip: Float64Array;
  /** その列の節点で、右（左）へ動けないか。壁と仕切りで立てる。 */
  private readonly stopRight: Uint8Array;
  private readonly stopLeft: Uint8Array;
  private readonly wx = new Float64Array(3);
  private readonly wy = new Float64Array(3);
  /** 応力と運動量をまとめて節点へ渡す 2×2 行列。 */
  private readonly push = new Float64Array(4);

  constructor(options: {
    columns: number;
    rows: number;
    cell: number;
    capacity: number;
  }) {
    this.columns = options.columns;
    this.rows = options.rows;
    this.cell = options.cell;
    this.capacity = options.capacity;
    this.spacing = options.cell / 2;
    const n = options.capacity;
    this.x = new Float64Array(n);
    this.y = new Float64Array(n);
    this.vx = new Float64Array(n);
    this.vy = new Float64Array(n);
    this.material = new Uint8Array(n);
    this.slope = new Float64Array(n * 4);
    this.deformation = new Float64Array(n * 4);
    this.plastic = new Float64Array(n);
    const nodes = options.columns * options.rows;
    this.mass = new Float64Array(nodes);
    this.u = new Float64Array(nodes);
    this.v = new Float64Array(nodes);
    this.grip = new Float64Array(nodes);
    this.stopRight = new Uint8Array(options.columns);
    this.stopLeft = new Uint8Array(options.columns);
    this.setDividers([]);
  }

  /** 縦の仕切りを、節点の列の番号で置く。 */
  setDividers(columns: readonly number[]) {
    const { stopRight, stopLeft } = this;
    stopRight.fill(0);
    stopLeft.fill(0);
    stopLeft.fill(1, 0, MARGIN + 1);
    stopRight.fill(1, this.columns - MARGIN - 1);
    for (const column of columns) {
      stopRight.fill(1, column - 1, column + 1);
      stopLeft.fill(1, column, column + 2);
    }
  }

  clear() {
    this.count = 0;
  }

  /** 節点 (column, row) を左下とするマスに、材料があるか。 */
  hasMaterial(column: number, row: number) {
    const k = row * this.columns + column;
    const enough = 0.4 * DENSITY * this.cell * this.cell;
    const around =
      (this.mass[k] ?? 0) +
      (this.mass[k + 1] ?? 0) +
      (this.mass[k + this.columns] ?? 0) +
      (this.mass[k + this.columns + 1] ?? 0);
    return around / 4 > enough;
  }

  /**
   * 粒子の変形の大きさ。ゼリーは元の形からのずれ、
   * 雪と水は体積の変化（雪は元に戻らない分）を返す。
   */
  strain(p: number) {
    const F = this.deformation;
    const at = 4 * p;
    if (this.material[p] === WATER) {
      return Math.abs((F[at] ?? 1) - 1);
    }
    if (this.material[p] === SNOW) {
      return Math.abs((this.plastic[p] ?? 1) - 1);
    }
    const f00 = F[at] ?? 1;
    const f01 = F[at + 1] ?? 0;
    const f10 = F[at + 2] ?? 0;
    const f11 = F[at + 3] ?? 1;
    const length = Math.max(1e-12, Math.hypot(f00 + f11, f10 - f01));
    const cos = (f00 + f11) / length;
    const sin = (f10 - f01) / length;
    return Math.hypot(f00 - cos, f01 + sin, f10 - sin, f11 - cos);
  }

  /** 中心 (cx, cy)、幅 w・高さ h の四角い塊を足す。 */
  addBlock(material: number, cx: number, cy: number, w: number, h: number) {
    const { spacing } = this;
    const across = Math.round(w / spacing);
    const up = Math.round(h / spacing);
    for (let j = 0; j < up; j++) {
      for (let i = 0; i < across && this.count < this.capacity; i++) {
        const p = this.count++;
        this.x[p] = cx + (i + 0.5 - across / 2) * spacing;
        this.y[p] = cy + (j + 0.5 - up / 2) * spacing;
        this.vx[p] = 0;
        this.vy[p] = 0;
        this.material[p] = material;
        this.slope.fill(0, 4 * p, 4 * p + 4);
        this.deformation.fill(0, 4 * p, 4 * p + 4);
        this.deformation[4 * p] = 1;
        this.deformation[4 * p + 3] = 1;
        this.plastic[p] = 1;
      }
    }
  }

  /**
   * 計算が発散しない刻み（秒）。硬い材料ほど力が速く伝わるので、細かく刻む。
   */
  stableStep(settings: MpmSettings) {
    const fastest = Math.max(
      Math.sqrt(WATER_BULK / DENSITY),
      soundSpeed(settings.jellyYoung),
      soundSpeed(SNOW_YOUNG * (settings.hardening > 0 ? HARDEST : 1))
    );
    return (COURANT * this.cell) / (fastest + TOP_SPEED);
  }

  step(dt: number, settings: MpmSettings, rods: readonly MpmRod[]) {
    this.mass.fill(0);
    this.u.fill(0);
    this.v.fill(0);
    this.grip.fill(0);
    const jelly = lame(settings.jellyYoung);
    const snow = lame(SNOW_YOUNG);
    for (let p = 0; p < this.count; p++) {
      const material = this.material[p] ?? WATER;
      if (material === WATER) {
        this.pressWater(p, dt);
      } else {
        this.deform(p, dt);
        if (material === JELLY) {
          this.pressElastic(p, jelly.mu, jelly.lambda, dt);
        } else {
          const hardness = this.yieldSnow(p, settings.hardening);
          this.pressElastic(p, snow.mu * hardness, snow.lambda * hardness, dt);
        }
      }
      this.scatter(p, GRIP[material] ?? 0);
    }
    this.advanceNodes(dt, rods);
    for (let p = 0; p < this.count; p++) {
      this.gather(p, dt);
    }
  }

  /** 応力（単位体積あたりの力）を、節点へ渡す行列 push に直す。 */
  private setPush(
    p: number,
    dt: number,
    s00: number,
    s01: number,
    s11: number
  ) {
    const { push, slope, cell, spacing } = this;
    const volume = spacing * spacing;
    const mass = volume * DENSITY;
    const scale = (-dt * volume * 4) / (cell * cell);
    push[0] = scale * s00 + mass * (slope[4 * p] ?? 0);
    push[1] = scale * s01 + mass * (slope[4 * p + 1] ?? 0);
    push[2] = scale * s01 + mass * (slope[4 * p + 2] ?? 0);
    push[3] = scale * s11 + mass * (slope[4 * p + 3] ?? 0);
  }

  /**
   * 水：形は覚えず、体積の比 J だけを覚える。縮むと押し返し、伸びても引き戻さない。
   * 伸びをまったく覚えないと、しぶきが戻ったときに水のかさが増える。
   */
  private pressWater(p: number, dt: number) {
    const { slope, deformation } = this;
    const spread = (slope[4 * p] ?? 0) + (slope[4 * p + 3] ?? 0);
    const J = Math.min(
      WATER_STRETCH,
      Math.max(0.6, (deformation[4 * p] ?? 1) * (1 + dt * spread))
    );
    deformation[4 * p] = J;
    const pressure = J < 1 ? WATER_BULK * J * (J - 1) : 0;
    this.setPush(p, dt, pressure, 0, pressure);
  }

  /** 変形勾配の更新：F ← (I + dt·C) F */
  private deform(p: number, dt: number) {
    const { slope, deformation: F } = this;
    const at = 4 * p;
    const a = 1 + dt * (slope[at] ?? 0);
    const b = dt * (slope[at + 1] ?? 0);
    const c = dt * (slope[at + 2] ?? 0);
    const d = 1 + dt * (slope[at + 3] ?? 0);
    const f00 = F[at] ?? 1;
    const f01 = F[at + 1] ?? 0;
    const f10 = F[at + 2] ?? 0;
    const f11 = F[at + 3] ?? 1;
    F[at] = a * f00 + b * f10;
    F[at + 1] = a * f01 + b * f11;
    F[at + 2] = c * f00 + d * f10;
    F[at + 3] = c * f01 + d * f11;
  }

  /** 固定共回転モデルの応力：2μ(F − R)Fᵀ + λJ(J − 1)I。R は F から取り出した回転。 */
  private pressElastic(p: number, mu: number, lambda: number, dt: number) {
    const F = this.deformation;
    const at = 4 * p;
    const f00 = F[at] ?? 1;
    const f01 = F[at + 1] ?? 0;
    const f10 = F[at + 2] ?? 0;
    const f11 = F[at + 3] ?? 1;
    const x = f00 + f11;
    const y = f10 - f01;
    const length = Math.max(1e-12, Math.hypot(x, y));
    const cos = x / length;
    const sin = y / length;
    const J = f00 * f11 - f01 * f10;
    const volume = lambda * J * (J - 1);
    const d00 = f00 - cos;
    const d01 = f01 + sin;
    const d10 = f10 - sin;
    const d11 = f11 - cos;
    this.setPush(
      p,
      dt,
      2 * mu * (d00 * f00 + d01 * f01) + volume,
      2 * mu * (d00 * f10 + d01 * f11),
      2 * mu * (d10 * f10 + d11 * f11) + volume
    );
  }

  /**
   * 雪：伸び縮みが限度を超えた分を、元に戻らない変形として F から取り除く。
   * 押し固められた雪ほど硬く、ゆるんだ雪ほど軟らかくなる。返り値は硬さの倍率。
   */
  private yieldSnow(p: number, hardening: number) {
    const F = this.deformation;
    const at = 4 * p;
    const a = F[at] ?? 1;
    const b = F[at + 1] ?? 0;
    const c = F[at + 2] ?? 0;
    const d = F[at + 3] ?? 1;
    // 特異値分解 F = U Σ Vᵀ：回転 V・軸ごとの伸び縮み Σ・回転 U に分ける
    const e = (a + d) / 2;
    const f = (a - d) / 2;
    const g = (c + b) / 2;
    const h = (c - b) / 2;
    const q = Math.hypot(e, h);
    const r = Math.hypot(f, g);
    const a1 = Math.atan2(g, f);
    const a2 = Math.atan2(h, e);
    const low = 1 - SNOW_SQUEEZE;
    const high = 1 + SNOW_STRETCH;
    const s1 = Math.min(high, Math.max(low, q + r));
    const s2 = Math.min(high, Math.max(low, q - r));
    if (s1 !== q + r || s2 !== q - r) {
      const J = (q + r) * (q - r);
      const kept = Math.min(4, Math.max(0.5, (this.plastic[p] ?? 1) * J));
      this.plastic[p] = kept / (s1 * s2);
      const cu = Math.cos((a2 + a1) / 2);
      const su = Math.sin((a2 + a1) / 2);
      const cv = Math.cos((a2 - a1) / 2);
      const sv = Math.sin((a2 - a1) / 2);
      F[at] = cu * s1 * cv - su * s2 * sv;
      F[at + 1] = -cu * s1 * sv - su * s2 * cv;
      F[at + 2] = su * s1 * cv + cu * s2 * sv;
      F[at + 3] = -su * s1 * sv + cu * s2 * cv;
    }
    const hardness = Math.exp(hardening * (1 - (this.plastic[p] ?? 1)));
    return Math.min(HARDEST, Math.max(SOFTEST, hardness));
  }

  /** 粒子 → 格子：質量と、応力を足した運動量を、周りの 3×3 の節点へ配る。 */
  private scatter(p: number, grip: number) {
    const { cell, columns, push, wx, wy } = this;
    const mass = this.spacing * this.spacing * DENSITY;
    const gx = (this.x[p] ?? 0) / cell;
    const gy = (this.y[p] ?? 0) / cell;
    const column = Math.floor(gx - 0.5);
    const row = Math.floor(gy - 0.5);
    const fx = gx - column;
    const fy = gy - row;
    weigh(wx, fx);
    weigh(wy, fy);
    const px = mass * (this.vx[p] ?? 0);
    const py = mass * (this.vy[p] ?? 0);
    for (let j = 0; j < 3; j++) {
      const dy = (j - fy) * cell;
      for (let i = 0; i < 3; i++) {
        const dx = (i - fx) * cell;
        const weight = (wx[i] ?? 0) * (wy[j] ?? 0);
        const k = (row + j) * columns + column + i;
        this.mass[k] = (this.mass[k] ?? 0) + weight * mass;
        this.grip[k] = (this.grip[k] ?? 0) + weight * mass * grip;
        this.u[k] =
          (this.u[k] ?? 0) +
          weight * (px + (push[0] ?? 0) * dx + (push[1] ?? 0) * dy);
        this.v[k] =
          (this.v[k] ?? 0) +
          weight * (py + (push[2] ?? 0) * dx + (push[3] ?? 0) * dy);
      }
    }
  }

  /** 格子：運動量を質量で割って速度にし、重力を足し、棒と壁に当たる向きを止める。 */
  private advanceNodes(dt: number, rods: readonly MpmRod[]) {
    const { columns, rows, mass, u, v, grip } = this;
    for (let j = 0; j < rows; j++) {
      for (let i = 0; i < columns; i++) {
        const k = j * columns + i;
        const m = mass[k] ?? 0;
        if (m <= 0) {
          continue;
        }
        u[k] = (u[k] ?? 0) / m;
        v[k] = (v[k] ?? 0) / m - dt * GRAVITY;
        const friction = (grip[k] ?? 0) / m;
        for (const rod of rods) {
          this.hitRod(k, i * this.cell, j * this.cell, rod, friction);
        }
        this.hitWalls(k, i, j, friction);
      }
    }
  }

  /** 棒の中の節点：食い込む向きの速さを消し、その分だけこすれで横の速さも減らす。 */
  private hitRod(
    k: number,
    nodeX: number,
    nodeY: number,
    rod: MpmRod,
    friction: number
  ) {
    const dx = nodeX - rod.x;
    const dy = nodeY - rod.y;
    const d2 = dx * dx + dy * dy;
    if (d2 >= rod.r * rod.r || d2 === 0) {
      return;
    }
    const d = Math.sqrt(d2);
    const nx = dx / d;
    const ny = dy / d;
    const rx = (this.u[k] ?? 0) - rod.vx;
    const ry = (this.v[k] ?? 0) - rod.vy;
    const inward = rx * nx + ry * ny;
    if (inward >= 0) {
      return;
    }
    const tx = rx - inward * nx;
    const ty = ry - inward * ny;
    const slide = Math.hypot(tx, ty);
    const keep = slide > 0 ? Math.max(0, 1 + (friction * inward) / slide) : 0;
    this.u[k] = rod.vx + tx * keep;
    this.v[k] = rod.vy + ty * keep;
  }

  private hitWalls(k: number, i: number, j: number, friction: number) {
    const { u, v } = this;
    const vx = u[k] ?? 0;
    const vy = v[k] ?? 0;
    if (
      (vx > 0 && this.stopRight[i] === 1) ||
      (vx < 0 && this.stopLeft[i] === 1)
    ) {
      u[k] = 0;
    }
    if (j <= MARGIN && vy < 0) {
      v[k] = 0;
      const speed = Math.abs(u[k] ?? 0);
      const keep = speed > 0 ? Math.max(0, 1 + (friction * vy) / speed) : 0;
      u[k] = (u[k] ?? 0) * keep;
    }
    if (j >= this.rows - 1 - MARGIN && vy > 0) {
      v[k] = 0;
    }
  }

  /** 格子 → 粒子：速度とその傾きを集め、粒子を動かす。 */
  private gather(p: number, dt: number) {
    const { cell, columns, wx, wy } = this;
    const gx = (this.x[p] ?? 0) / cell;
    const gy = (this.y[p] ?? 0) / cell;
    const column = Math.floor(gx - 0.5);
    const row = Math.floor(gy - 0.5);
    const fx = gx - column;
    const fy = gy - row;
    weigh(wx, fx);
    weigh(wy, fy);
    let vx = 0;
    let vy = 0;
    let c00 = 0;
    let c01 = 0;
    let c10 = 0;
    let c11 = 0;
    for (let j = 0; j < 3; j++) {
      for (let i = 0; i < 3; i++) {
        const k = (row + j) * columns + column + i;
        const weight = (wx[i] ?? 0) * (wy[j] ?? 0);
        const gu = weight * (this.u[k] ?? 0);
        const gv = weight * (this.v[k] ?? 0);
        vx += gu;
        vy += gv;
        c00 += gu * (i - fx);
        c01 += gu * (j - fy);
        c10 += gv * (i - fx);
        c11 += gv * (j - fy);
      }
    }
    const scale = 4 / cell;
    this.slope[4 * p] = scale * c00;
    this.slope[4 * p + 1] = scale * c01;
    this.slope[4 * p + 2] = scale * c10;
    this.slope[4 * p + 3] = scale * c11;
    this.vx[p] = vx;
    this.vy[p] = vy;
    const low = MARGIN * cell;
    const right = (columns - 1 - MARGIN) * cell;
    const top = (this.rows - 1 - MARGIN) * cell;
    this.x[p] = Math.min(right, Math.max(low, (this.x[p] ?? 0) + dt * vx));
    this.y[p] = Math.min(top, Math.max(low, (this.y[p] ?? 0) + dt * vy));
  }
}
