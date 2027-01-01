import { GRAVITY, ParticleWater } from "./particle-water";
import type { Paddle, WaterOptions } from "./particle-water";

export type SphSettings = {
  /** 密度が基準からずれたときの圧力の強さ。 */
  stiffness: number;
  /** ごく近い粒子を押し離す力を加えるか。 */
  nearRepulsion: boolean;
  viscosity: number;
};

/**
 * SPH の水。Clavet らの「予測・緩和」方式（2005）で、
 * 混みすぎた粒子どうしを位置で押し離し、動いた量から速度を求め直す。
 */
export class SphWater extends ParticleWater {
  constructor(options: WaterOptions) {
    super(options);
    this.calibrate((distance) => {
      const q = 1 - distance / this.radius;
      return distance > 0 ? q * q : 0;
    });
  }

  step(h: number, settings: SphSettings, paddle: Paddle) {
    const { x, y, vx, vy } = this;
    for (let i = 0; i < this.count; i++) {
      vy[i] = (vy[i] ?? 0) - GRAVITY * h;
    }
    this.findNeighbors();
    if (settings.viscosity > 0) {
      this.applyViscosity(h, settings.viscosity);
    }
    for (let i = 0; i < this.count; i++) {
      this.previousX[i] = x[i] ?? 0;
      this.previousY[i] = y[i] ?? 0;
      x[i] = (x[i] ?? 0) + (vx[i] ?? 0) * h;
      y[i] = (y[i] ?? 0) + (vy[i] ?? 0) * h;
    }
    for (let i = 0; i < this.count; i++) {
      this.relax(i, h, settings);
    }
    // 粘る液体は、壁や底にもくっつく
    this.collide(paddle, 1 - Math.exp(-settings.viscosity * h));
    this.deriveVelocity(h);
  }

  /** 粒子 i の密度を測り、混みすぎなら近くの粒子と押し合う。 */
  private relax(i: number, h: number, settings: SphSettings) {
    const { x, y, radius, neighbors } = this;
    const from = this.neighborStart[i] ?? 0;
    const to = this.neighborStart[i + 1] ?? 0;
    const xi = x[i] ?? 0;
    const yi = y[i] ?? 0;
    // 密度：近い粒子ほど重く数える（カーネル関数 (1 − r/h)²）
    let density = 0;
    let nearDensity = 0;
    for (let t = from; t < to; t++) {
      const j = neighbors[t] ?? 0;
      const q = Math.max(
        0,
        1 - Math.hypot((x[j] ?? 0) - xi, (y[j] ?? 0) - yi) / radius
      );
      density += q * q;
      nearDensity += q * q * q;
    }
    this.density[i] = density;
    // 圧力：基準より混んでいれば押しのけ、すいていれば引き寄せる
    const pressure = settings.stiffness * (density - this.restDensity);
    const nearPressure = settings.nearRepulsion
      ? settings.stiffness * 2 * nearDensity
      : 0;
    let moveX = 0;
    let moveY = 0;
    for (let t = from; t < to; t++) {
      const j = neighbors[t] ?? 0;
      const dx = (x[j] ?? 0) - xi;
      const dy = (y[j] ?? 0) - yi;
      const r = Math.hypot(dx, dy);
      if (r < 1e-9 || r >= radius) {
        continue;
      }
      const q = 1 - r / radius;
      const push = (0.5 * h * h * (pressure * q + nearPressure * q * q)) / r;
      x[j] = (x[j] ?? 0) + dx * push;
      y[j] = (y[j] ?? 0) + dy * push;
      moveX -= dx * push;
      moveY -= dy * push;
    }
    x[i] = xi + moveX;
    y[i] = yi + moveY;
  }

  /** 粘り気：近くの粒子どうしの速度の差を縮める。近いほど強く効く。 */
  private applyViscosity(h: number, viscosity: number) {
    const { x, y, vx, vy, neighbors, radius } = this;
    for (let i = 0; i < this.count; i++) {
      const to = this.neighborStart[i + 1] ?? 0;
      for (let t = this.neighborStart[i] ?? 0; t < to; t++) {
        const j = neighbors[t] ?? 0;
        if (j < i) {
          continue;
        }
        const r = Math.hypot(
          (x[j] ?? 0) - (x[i] ?? 0),
          (y[j] ?? 0) - (y[i] ?? 0)
        );
        const share =
          0.5 * (1 - Math.exp(-viscosity * h * Math.max(0, 1 - r / radius)));
        const dvx = ((vx[j] ?? 0) - (vx[i] ?? 0)) * share;
        const dvy = ((vy[j] ?? 0) - (vy[i] ?? 0)) * share;
        vx[i] = (vx[i] ?? 0) + dvx;
        vy[i] = (vy[i] ?? 0) + dvy;
        vx[j] = (vx[j] ?? 0) - dvx;
        vy[j] = (vy[j] ?? 0) - dvy;
      }
    }
  }
}
