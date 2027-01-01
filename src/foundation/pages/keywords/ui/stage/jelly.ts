import type { Quaternion, Vector3 } from "three";
import { length3 } from "./numeric";

/** ばねの種類。値は springs の kinds に入る番号。 */
export const STRUCTURAL = 0;
export const SHEAR = 1;
export const BEND = 2;

export type SpringSettings = {
  /** ばね定数（N/m）。 */
  stiffness: number;
  /** 伸びる速さに比例する減衰（N·s/m）。 */
  damping: number;
  shear: boolean;
  bend: boolean;
};

/** 触れている点を押し戻す面。法線は normal に書き込み、めり込みの深さを返す（触れていなければ 0 以下）。 */
export type Contact = (
  x: number,
  y: number,
  z: number,
  normal: { x: number; y: number; z: number }
) => number;

const GRAVITY = 9.81;
const FRICTION = 0.5;

/** 隣（構造）、斜め（せん断）、1 つ飛ばし（曲げ）の相手までの差。同じ組を 2 回つながないよう片側だけ。 */
function neighborOffsets() {
  const offsets: { d: readonly [number, number, number]; kind: number }[] = [];
  for (let dk = -1; dk <= 1; dk++) {
    for (let dj = -1; dj <= 1; dj++) {
      for (let di = -1; di <= 1; di++) {
        if (dk * 9 + dj * 3 + di > 0) {
          const axes = Math.abs(di) + Math.abs(dj) + Math.abs(dk);
          offsets.push({
            d: [di, dj, dk],
            kind: axes === 1 ? STRUCTURAL : SHEAR,
          });
        }
      }
    }
  }
  offsets.push(
    { d: [2, 0, 0], kind: BEND },
    { d: [0, 2, 0], kind: BEND },
    { d: [0, 0, 2], kind: BEND }
  );
  return offsets;
}

/** 1 辺に n 個の質点を並べ、3 種類のばねでつないだ立方体。 */
export function createJelly(n: number, size: number, mass: number) {
  const count = n * n * n;
  const rest = new Float32Array(count * 3);
  const positions = new Float32Array(count * 3);
  const velocities = new Float32Array(count * 3);
  const forces = new Float32Array(count * 3);
  const id = (i: number, j: number, k: number) => (k * n + j) * n + i;
  for (let index = 0; index < count; index++) {
    const cell = [
      index % n,
      Math.floor(index / n) % n,
      Math.floor(index / n / n),
    ];
    for (const [axis, at] of cell.entries()) {
      rest[index * 3 + axis] = (at / (n - 1) - 0.5) * size;
    }
  }

  const starts: number[] = [];
  const ends: number[] = [];
  const kinds: number[] = [];
  const lengths: number[] = [];
  const spacing = size / (n - 1);
  const offsets = neighborOffsets();
  const inside = (value: number) => value >= 0 && value < n;
  for (let index = 0; index < count; index++) {
    const i = index % n;
    const j = Math.floor(index / n) % n;
    const k = Math.floor(index / n / n);
    for (const { d, kind } of offsets) {
      const [di, dj, dk] = d;
      if (inside(i + di) && inside(j + dj) && inside(k + dk)) {
        starts.push(index * 3);
        ends.push(id(i + di, j + dj, k + dk) * 3);
        kinds.push(kind);
        lengths.push(Math.hypot(di, dj, dk) * spacing);
      }
    }
  }

  const addSpringForces = (settings: SpringSettings) => {
    const p = positions;
    const v = velocities;
    for (const [spring, a] of starts.entries()) {
      const kind = kinds[spring];
      if (
        (kind === SHEAR && !settings.shear) ||
        (kind === BEND && !settings.bend)
      ) {
        continue;
      }
      const b = ends[spring] ?? 0;
      const dx = (p[b] ?? 0) - (p[a] ?? 0);
      const dy = (p[b + 1] ?? 0) - (p[a + 1] ?? 0);
      const dz = (p[b + 2] ?? 0) - (p[a + 2] ?? 0);
      const length = length3(dx, dy, dz);
      if (length < 1e-6) {
        continue;
      }
      // フックの法則（伸びに比例）＋ 減衰（伸びる速さに比例）
      const speed =
        (((v[b] ?? 0) - (v[a] ?? 0)) * dx +
          ((v[b + 1] ?? 0) - (v[a + 1] ?? 0)) * dy +
          ((v[b + 2] ?? 0) - (v[a + 2] ?? 0)) * dz) /
        length;
      const k = kind === BEND ? settings.stiffness / 2 : settings.stiffness;
      const f =
        (k * (length - (lengths[spring] ?? 0)) + settings.damping * speed) /
        length;
      forces[a] = (forces[a] ?? 0) + f * dx;
      forces[a + 1] = (forces[a + 1] ?? 0) + f * dy;
      forces[a + 2] = (forces[a + 2] ?? 0) + f * dz;
      forces[b] = (forces[b] ?? 0) - f * dx;
      forces[b + 1] = (forces[b + 1] ?? 0) - f * dy;
      forces[b + 2] = (forces[b + 2] ?? 0) - f * dz;
    }
  };

  const normal = { x: 0, y: 1, z: 0 };
  /** 面にめり込んだ点を押し戻し、めり込む向きの速度を消して、面に沿う速度を摩擦で弱める。 */
  const resolve = (at: number, contact: Contact) => {
    const x = positions[at] ?? 0;
    const y = positions[at + 1] ?? 0;
    const z = positions[at + 2] ?? 0;
    const depth = contact(x, y, z, normal);
    if (depth <= 0) {
      return;
    }
    positions[at] = x + normal.x * depth;
    positions[at + 1] = y + normal.y * depth;
    positions[at + 2] = z + normal.z * depth;
    const vx = velocities[at] ?? 0;
    const vy = velocities[at + 1] ?? 0;
    const vz = velocities[at + 2] ?? 0;
    const into = vx * normal.x + vy * normal.y + vz * normal.z;
    if (into >= 0) {
      return;
    }
    const tx = vx - into * normal.x;
    const ty = vy - into * normal.y;
    const tz = vz - into * normal.z;
    const along = Math.hypot(tx, ty, tz);
    const keep = along > 1e-6 ? Math.max(0, 1 + (FRICTION * into) / along) : 0;
    velocities[at] = tx * keep;
    velocities[at + 1] = ty * keep;
    velocities[at + 2] = tz * keep;
  };

  return {
    count,
    rest,
    positions,
    velocities,
    springs: { starts, ends, kinds },
    /** 元の形を、中心と向きを決めて置く。速度は 0 に戻す。 */
    place(center: Vector3, rotation: Quaternion, scratch: Vector3) {
      for (let index = 0; index < count; index++) {
        scratch
          .fromArray(rest, index * 3)
          .applyQuaternion(rotation)
          .add(center)
          .toArray(positions, index * 3);
      }
      velocities.fill(0);
    },
    /** 半陰的オイラー法で 1 ステップ進める。external で点ごとの力を足せる。 */
    step(
      h: number,
      settings: SpringSettings,
      contacts: readonly Contact[],
      external?: (forces: Float32Array) => void
    ) {
      forces.fill(0);
      addSpringForces(settings);
      external?.(forces);
      for (let at = 0; at < count * 3; at += 3) {
        velocities[at] = (velocities[at] ?? 0) + ((forces[at] ?? 0) / mass) * h;
        velocities[at + 1] =
          (velocities[at + 1] ?? 0) +
          ((forces[at + 1] ?? 0) / mass - GRAVITY) * h;
        velocities[at + 2] =
          (velocities[at + 2] ?? 0) + ((forces[at + 2] ?? 0) / mass) * h;
        positions[at] = (positions[at] ?? 0) + (velocities[at] ?? 0) * h;
        positions[at + 1] =
          (positions[at + 1] ?? 0) + (velocities[at + 1] ?? 0) * h;
        positions[at + 2] =
          (positions[at + 2] ?? 0) + (velocities[at + 2] ?? 0) * h;
        for (const contact of contacts) {
          resolve(at, contact);
        }
      }
    },
  };
}
