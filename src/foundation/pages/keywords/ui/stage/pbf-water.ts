import { GRAVITY, ParticleWater } from "./particle-water";
import type { Paddle, WaterOptions } from "./particle-water";

export type PbfSettings = {
  iterations: number;
  /** 近づきすぎた粒子を押し離す項（人工圧力）を加えるか。 */
  artificialPressure: boolean;
  /** XSPH 粘性の強さ。 */
  viscosity: number;
};

/** 位置ベース流体（Macklin と Müller、2013）。 */
export class PbfWater extends ParticleWater {
  private readonly lambda: Float64Array;
  private readonly moveX: Float64Array;
  private readonly moveY: Float64Array;
  /** 密度のカーネル（poly6）と、その傾き（spiky）の係数。2 次元用。 */
  private readonly poly6: number;
  private readonly spiky: number;
  /** 人工圧力の基準にするカーネルの値。 */
  private readonly correctionBase: number;

  constructor(options: WaterOptions) {
    super(options);
    const h = this.radius;
    this.lambda = new Float64Array(options.capacity);
    this.moveX = new Float64Array(options.capacity);
    this.moveY = new Float64Array(options.capacity);
    this.poly6 = 4 / (Math.PI * h ** 8);
    this.spiky = -30 / (Math.PI * h ** 5);
    this.correctionBase = this.kernel((0.2 * h) ** 2);
    this.calibrate((distance) => this.kernel(distance * distance));
  }

  private kernel(r2: number) {
    const gap = this.radius * this.radius - r2;
    return gap > 0 ? this.poly6 * gap * gap * gap : 0;
  }

  step(h: number, settings: PbfSettings, paddle: Paddle) {
    const { x, y, vx, vy } = this;
    // 1. 予測：重力で速度を変え、仮の位置へ動かす
    for (let i = 0; i < this.count; i++) {
      vy[i] = (vy[i] ?? 0) - GRAVITY * h;
      this.previousX[i] = x[i] ?? 0;
      this.previousY[i] = y[i] ?? 0;
      x[i] = (x[i] ?? 0) + (vx[i] ?? 0) * h;
      y[i] = (y[i] ?? 0) + (vy[i] ?? 0) * h;
    }
    this.collide(paddle);
    this.findNeighbors();
    // 2. 密度の拘束 C = ρ/ρ₀ − 1 = 0 を、位置を直して満たす
    for (let iteration = 0; iteration < settings.iterations; iteration++) {
      this.computeLambda();
      this.applyCorrections(settings.artificialPressure);
      this.collide(paddle);
    }
    // 3. 動いた量から速度を求め、近くの粒子とならす
    this.deriveVelocity(h);
    if (settings.viscosity > 0) {
      this.smoothVelocity(settings.viscosity);
    }
  }

  /** 各粒子の密度と、拘束を満たすための補正の大きさ λ を求める。 */
  private computeLambda() {
    const { x, y, radius, neighbors, restDensity } = this;
    // 分母が 0 に近いときに補正が暴れないようにする値（緩和項）
    const relaxation = 0.1 / (radius * radius);
    for (let i = 0; i < this.count; i++) {
      const to = this.neighborStart[i + 1] ?? 0;
      let density = this.kernel(0);
      let gradients = 0;
      let gx = 0;
      let gy = 0;
      for (let t = this.neighborStart[i] ?? 0; t < to; t++) {
        const j = neighbors[t] ?? 0;
        const dx = (x[i] ?? 0) - (x[j] ?? 0);
        const dy = (y[i] ?? 0) - (y[j] ?? 0);
        const r2 = dx * dx + dy * dy;
        density += this.kernel(r2);
        const r = Math.sqrt(r2);
        if (r > 1e-9 && r < radius) {
          const g = (this.spiky * (radius - r) ** 2) / r / restDensity;
          gradients += g * g * r2;
          gx += g * dx;
          gy += g * dy;
        }
      }
      this.density[i] = density;
      // 水面では粒子が少なく密度が下がる。引き寄せると粒が固まるので、混みすぎのときだけ直す
      const excess = Math.max(0, density / restDensity - 1);
      this.lambda[i] = -excess / (gradients + gx * gx + gy * gy + relaxation);
    }
  }

  /** λ から位置の補正を求め、全部の粒子に一度に適用する。 */
  private applyCorrections(artificialPressure: boolean) {
    const { x, y, radius, neighbors, lambda, moveX, moveY } = this;
    const strength = artificialPressure ? 0.002 * radius * radius : 0;
    for (let i = 0; i < this.count; i++) {
      const to = this.neighborStart[i + 1] ?? 0;
      let sx = 0;
      let sy = 0;
      for (let t = this.neighborStart[i] ?? 0; t < to; t++) {
        const j = neighbors[t] ?? 0;
        const dx = (x[i] ?? 0) - (x[j] ?? 0);
        const dy = (y[i] ?? 0) - (y[j] ?? 0);
        const r2 = dx * dx + dy * dy;
        const r = Math.sqrt(r2);
        if (r < 1e-9 || r >= radius) {
          continue;
        }
        const closeness = this.kernel(r2) / this.correctionBase;
        const correction = -strength * closeness ** 4;
        const scale =
          (((lambda[i] ?? 0) + (lambda[j] ?? 0) + correction) *
            this.spiky *
            (radius - r) ** 2) /
          r;
        sx += scale * dx;
        sy += scale * dy;
      }
      moveX[i] = sx / this.restDensity;
      moveY[i] = sy / this.restDensity;
    }
    // 激しくぶつかった粒が飛び散らないよう、1 回に動かす距離に上限を設ける
    const limit = 0.15 * radius;
    for (let i = 0; i < this.count; i++) {
      const mx = moveX[i] ?? 0;
      const my = moveY[i] ?? 0;
      const scale = Math.min(1, limit / Math.max(1e-9, Math.hypot(mx, my)));
      x[i] = (x[i] ?? 0) + mx * scale;
      y[i] = (y[i] ?? 0) + my * scale;
    }
  }

  /** XSPH 粘性：近くの粒子の平均の動きへ、少しだけ近づける。 */
  private smoothVelocity(viscosity: number) {
    const { x, y, vx, vy, neighbors, moveX, moveY } = this;
    for (let i = 0; i < this.count; i++) {
      const to = this.neighborStart[i + 1] ?? 0;
      let ax = 0;
      let ay = 0;
      for (let t = this.neighborStart[i] ?? 0; t < to; t++) {
        const j = neighbors[t] ?? 0;
        const dx = (x[i] ?? 0) - (x[j] ?? 0);
        const dy = (y[i] ?? 0) - (y[j] ?? 0);
        const weight = this.kernel(dx * dx + dy * dy) / this.restDensity;
        ax += ((vx[j] ?? 0) - (vx[i] ?? 0)) * weight;
        ay += ((vy[j] ?? 0) - (vy[i] ?? 0)) * weight;
      }
      moveX[i] = ax;
      moveY[i] = ay;
    }
    for (let i = 0; i < this.count; i++) {
      vx[i] = (vx[i] ?? 0) + viscosity * (moveX[i] ?? 0);
      vy[i] = (vy[i] ?? 0) + viscosity * (moveY[i] ?? 0);
    }
  }
}
