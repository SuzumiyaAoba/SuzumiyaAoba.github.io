import { clamp, mix } from "./kit";

/** 浅い水の深さと流れを、格子の上で進める計算（CPU）。 */

const GRAVITY = 9.81;
/** これより浅い所（m）には流れ込めない。 */
const DRY = 1e-4;
/** 地面との摩擦の強さ（重力 × マニングの粗度係数 0.03 の 2 乗）。 */
const FRICTION = GRAVITY * 0.03 ** 2;
/** 1 つ前と 1 つ先の境目の流れを混ぜる割合。1 マスおきに揺れる、計算だけの波を消す。 */
const SMOOTHING = 0.2;
/** 流れの速さの上限。水面の波の速さ √(g d) の何倍まで許すか。 */
const FASTEST = 1.5;

/**
 * マスごとに地面の高さ ground と水の深さ depth を持ち、隣のマスとの境目を流れる水の量
 * （m³/s、右向き・手前向きが正）を flowX・flowZ に持つ。外周は壁なので、水の総量は変わらない。
 */
export function createShallowWater(options: {
  columns: number;
  rows: number;
  /** 1 マスの幅（m）。 */
  cell: number;
}) {
  const { columns, rows, cell } = options;
  const count = columns * rows;
  const ground = new Float32Array(count);
  const depth = new Float32Array(count);
  const flowX = new Float32Array(count);
  const flowZ = new Float32Array(count);
  const allowed = new Float32Array(count);

  /** 更新する前の流れの控え。 */
  const before = new Float32Array(count);
  /**
   * 水面の高さの差で、境目の流れを速める。
   * stride は隣のマスまでの番号の差、edgeStart と edgeEnd は並びの両端かどうか。
   */
  const accelerate = (
    flow: Float32Array,
    from: number,
    stride: number,
    edgeStart: boolean,
    edgeEnd: boolean,
    dt: number
  ) => {
    const to = from + stride;
    const groundFrom = ground[from] ?? 0;
    const groundTo = ground[to] ?? 0;
    const surfaceFrom = groundFrom + (depth[from] ?? 0);
    const surfaceTo = groundTo + (depth[to] ?? 0);
    // 境目を通れる水の深さ：高い方の水面と、高い方の地面との差
    const passage =
      Math.max(surfaceFrom, surfaceTo) - Math.max(groundFrom, groundTo);
    if (passage <= DRY) {
      flow[from] = 0;
      return;
    }
    const old = before[from] ?? 0;
    const behind = edgeStart ? 0 : (before[from - stride] ?? 0);
    const ahead = edgeEnd ? 0 : (before[to] ?? 0);
    const carried = mix(old, (behind + ahead) / 2, SMOOTHING);
    const pushed = carried + dt * GRAVITY * passage * (surfaceFrom - surfaceTo);
    // 浅い所ほど強く効く（水深の 7/3 乗に反比例）
    const rubbing =
      (FRICTION * Math.abs(old)) /
      (cell * passage * passage * Math.cbrt(passage));
    // 急な斜面で速くなりすぎると、計算が乱れる
    const most = FASTEST * cell * passage * Math.sqrt(GRAVITY * passage);
    flow[from] = clamp(pushed / (1 + dt * rubbing), -most, most);
  };
  const accelerateAll = (dt: number) => {
    before.set(flowX);
    for (let index = 0; index < count; index++) {
      const column = index % columns;
      if (column < columns - 1) {
        accelerate(flowX, index, 1, column === 0, column === columns - 2, dt);
      }
    }
    before.set(flowZ);
    const last = count - columns;
    for (let index = 0; index < last; index++) {
      const atEnd = index >= last - columns;
      accelerate(flowZ, index, columns, index < columns, atEnd, dt);
    }
  };
  /** 1 刻みに出ていく水が持っている水を超えないよう、縮める割合を求める。 */
  const limitOutflow = (index: number, dt: number) => {
    const column = index % columns;
    const left = column > 0 ? (flowX[index - 1] ?? 0) : 0;
    const back = index >= columns ? (flowZ[index - columns] ?? 0) : 0;
    const out =
      Math.max(0, flowX[index] ?? 0) +
      Math.max(0, -left) +
      Math.max(0, flowZ[index] ?? 0) +
      Math.max(0, -back);
    const held = (depth[index] ?? 0) * cell * cell;
    allowed[index] = out * dt > held ? held / (out * dt) : 1;
  };
  /** 流れ出す側のマスの割合で、流れを縮める。 */
  const shrink = (flow: Float32Array, from: number, to: number) => {
    const value = flow[from] ?? 0;
    flow[from] = value * (allowed[value > 0 ? from : to] ?? 1);
  };

  const step = (dt: number) => {
    accelerateAll(dt);
    for (let index = 0; index < count; index++) {
      limitOutflow(index, dt);
    }
    for (let index = 0; index < count; index++) {
      if (index % columns < columns - 1) {
        shrink(flowX, index, index + 1);
      }
      if (index < count - columns) {
        shrink(flowZ, index, index + columns);
      }
    }
    // 入ってきた量と出ていった量の差だけ、深さを変える
    const change = dt / (cell * cell);
    for (let index = 0; index < count; index++) {
      const left = index % columns > 0 ? (flowX[index - 1] ?? 0) : 0;
      const back = index >= columns ? (flowZ[index - columns] ?? 0) : 0;
      const net = left + back - (flowX[index] ?? 0) - (flowZ[index] ?? 0);
      depth[index] = Math.max(0, (depth[index] ?? 0) + net * change);
    }
  };

  /** マスの中の流れの速さ（m/s）。 */
  const velocity = (index: number) => {
    const water = depth[index] ?? 0;
    if (water < 0.01) {
      return { x: 0, z: 0 };
    }
    const left = index % columns > 0 ? (flowX[index - 1] ?? 0) : 0;
    const back = index >= columns ? (flowZ[index - columns] ?? 0) : 0;
    const section = 2 * cell * water;
    const most = FASTEST * Math.sqrt(GRAVITY * water);
    return {
      x: clamp((left + (flowX[index] ?? 0)) / section, -most, most),
      z: clamp((back + (flowZ[index] ?? 0)) / section, -most, most),
    };
  };

  const volume = () => {
    let sum = 0;
    for (const water of depth) {
      sum += water;
    }
    return sum * cell * cell;
  };

  return { ground, depth, flowX, flowZ, step, velocity, volume };
}
