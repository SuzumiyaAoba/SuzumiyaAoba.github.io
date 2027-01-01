import { describe, expect, it } from "vite-plus/test";
import {
  add,
  chooseVelocity,
  clipPolygon,
  distance,
  excess,
  lengthOf,
  orcaLine,
  scale,
} from "./orca";
import type { Body } from "./orca";

const COMBINED = 0.8;
const HORIZON = 3;
const STEP = 1 / 60;
const MAX_SPEED = 1.5;
const options = { combined: COMBINED, horizon: HORIZON, step: STEP };

/** 同じ速度で進み続けたとき、先読みの時間のうちに最も近づく距離。 */
const closest = (a: Body, b: Body) => {
  const distances = Array.from({ length: 61 }, (_, i) => {
    const time = (i / 60) * HORIZON;
    return distance(
      add(a.position, scale(a.velocity, time)),
      add(b.position, scale(b.velocity, time))
    );
  });
  return Math.min(...distances);
};

/** 2 人がそれぞれ、相手についての半平面だけを守って速度を選び直す。 */
const avoid = (a: Body, b: Body): [Body, Body] => [
  {
    ...a,
    velocity: chooseVelocity([orcaLine(a, b, options)], MAX_SPEED, a.velocity)
      .velocity,
  },
  {
    ...b,
    velocity: chooseVelocity([orcaLine(b, a, options)], MAX_SPEED, b.velocity)
      .velocity,
  },
];

describe("orca", () => {
  it("keeps the preferred velocity when nobody is in the way", () => {
    expect(chooseVelocity([], MAX_SPEED, { x: 1, y: 0 })).toStrictEqual({
      feasible: true,
      velocity: { x: 1, y: 0 },
    });
  });

  it("never exceeds the maximum speed", () => {
    const { velocity } = chooseVelocity([], MAX_SPEED, { x: 9, y: 12 });
    expect(lengthOf(velocity)).toBeCloseTo(MAX_SPEED);
  });

  it("lets two people pass when each takes half of the responsibility", () => {
    // 少しだけずれた正面どうしと、直角に交わる進み方
    const pairs: [Body, Body][] = [
      [
        { position: { x: -2, y: 0.05 }, velocity: { x: 1.2, y: 0 } },
        { position: { x: 2, y: -0.05 }, velocity: { x: -1.2, y: 0 } },
      ],
      [
        { position: { x: -2, y: 0 }, velocity: { x: 1.2, y: 0 } },
        { position: { x: 0, y: -2.2 }, velocity: { x: 0, y: 1.2 } },
      ],
    ];
    expect(pairs.map(([a, b]) => closest(a, b) < COMBINED)).toStrictEqual([
      true,
      true,
    ]);
    expect(
      pairs
        .map(([a, b]) => avoid(a, b))
        .map(([a, b]) => closest(a, b) >= COMBINED - 1e-3)
    ).toStrictEqual([true, true]);
  });

  it("separates people who already overlap within one step", () => {
    const [a, b] = avoid(
      { position: { x: -0.395, y: 0 }, velocity: { x: 0, y: 0 } },
      { position: { x: 0.395, y: 0 }, velocity: { x: 0, y: 0 } }
    );
    expect(
      distance(
        add(a.position, scale(a.velocity, STEP)),
        add(b.position, scale(b.velocity, STEP))
      )
    ).toBeCloseTo(COMBINED);
  });

  it("shares the excess evenly when the conditions contradict each other", () => {
    // x ≥ 1 と x ≤ −1 を同時には満たせない
    const lines = [
      { point: { x: 1, y: 0 }, direction: { x: 0, y: -1 } },
      { point: { x: -1, y: 0 }, direction: { x: 0, y: 1 } },
    ];
    const { velocity, feasible } = chooseVelocity(lines, MAX_SPEED, {
      x: 0,
      y: 0,
    });
    expect(feasible).toBe(false);
    expect(lines.map((line) => excess(line, velocity))).toStrictEqual([1, 1]);
  });

  it("cuts a polygon down to the allowed side", () => {
    const square = [
      { x: -1, y: -1 },
      { x: 1, y: -1 },
      { x: 1, y: 1 },
      { x: -1, y: 1 },
    ];
    const line = { point: { x: 0, y: 0 }, direction: { x: 0, y: -1 } };
    const kept = clipPolygon(square, line);
    expect(kept).toHaveLength(4);
    expect(Math.min(...kept.map(({ x }) => x))).toBeCloseTo(0);
    expect(Math.max(...kept.map(({ x }) => x))).toBeCloseTo(1);
  });
});
