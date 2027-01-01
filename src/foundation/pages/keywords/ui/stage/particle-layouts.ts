import { rng } from "./kit";

/** 粒子 1 個が持つ値。どれも 4 バイトとして数える。 */
export const PARTICLE_FIELDS = [
  "x",
  "y",
  "z",
  "vx",
  "vy",
  "vz",
  "r",
  "g",
  "b",
  "life",
  "size",
  "id",
] as const;
const STRIDE = PARTICLE_FIELDS.length;
const LIFE = PARTICLE_FIELDS.indexOf("life");

/** 値の並べ方。粒子ごとのオブジェクト、1 本の配列に粒子の順、値の種類ごとの配列。 */
export type ParticleLayout = "object" | "packed" | "soa";
/** 毎フレーム行う処理。move は位置の更新、age は寿命を減らす。 */
export type ParticleTask = "move" | "age";

/** 処理で読み書きする値の番号。 */
export const TASK_FIELDS: Record<ParticleTask, ReadonlySet<number>> = {
  move: new Set([0, 1, 2, 3, 4, 5]),
  age: new Set([LIFE]),
};

type Particle = Record<(typeof PARTICLE_FIELDS)[number], number>;

/** 同じ粒子を 3 通りの並べ方で持ち、1 フレーム分の処理を実行する。 */
export function particleLayouts(count: number) {
  const random = rng(4);
  const objects: Particle[] = [];
  const packed = new Float32Array(count * STRIDE);
  const arrays = PARTICLE_FIELDS.map(() => new Float32Array(count));
  for (let i = 0; i < count; i++) {
    const particle: Particle = {
      x: random(),
      y: random(),
      z: random(),
      vx: random() - 0.5,
      vy: random() - 0.5,
      vz: random() - 0.5,
      r: random(),
      g: random(),
      b: random(),
      life: random(),
      size: random(),
      id: i,
    };
    objects.push(particle);
    for (const [field, name] of PARTICLE_FIELDS.entries()) {
      packed[i * STRIDE + field] = particle[name];
      const array = arrays[field];
      if (array) {
        array[i] = particle[name];
      }
    }
  }
  const empty = new Float32Array(0);
  const [x = empty, y = empty, z = empty, vx = empty, vy = empty, vz = empty] =
    arrays;
  const life = arrays[LIFE] ?? empty;

  const move: Record<ParticleLayout, (dt: number) => void> = {
    object(dt) {
      for (const particle of objects) {
        particle.x += particle.vx * dt;
        particle.y += particle.vy * dt;
        particle.z += particle.vz * dt;
      }
    },
    packed(dt) {
      for (let at = 0; at < packed.length; at += STRIDE) {
        packed[at] = (packed[at] ?? 0) + (packed[at + 3] ?? 0) * dt;
        packed[at + 1] = (packed[at + 1] ?? 0) + (packed[at + 4] ?? 0) * dt;
        packed[at + 2] = (packed[at + 2] ?? 0) + (packed[at + 5] ?? 0) * dt;
      }
    },
    soa(dt) {
      for (let i = 0; i < count; i++) {
        x[i] = (x[i] ?? 0) + (vx[i] ?? 0) * dt;
        y[i] = (y[i] ?? 0) + (vy[i] ?? 0) * dt;
        z[i] = (z[i] ?? 0) + (vz[i] ?? 0) * dt;
      }
    },
  };
  const age: Record<ParticleLayout, (dt: number) => void> = {
    object(dt) {
      for (const particle of objects) {
        particle.life -= dt;
      }
    },
    packed(dt) {
      for (let at = LIFE; at < packed.length; at += STRIDE) {
        packed[at] = (packed[at] ?? 0) - dt;
      }
    },
    soa(dt) {
      for (let i = 0; i < count; i++) {
        life[i] = (life[i] ?? 0) - dt;
      }
    },
  };
  const tasks = { move, age };
  return (task: ParticleTask, layout: ParticleLayout, dt: number) =>
    tasks[task][layout](dt);
}
