import { describe, expect, it } from "vitest";
import {
  buildNavMesh,
  findCorridor,
  funnel,
  locate,
  nearestPoint,
  pathLength,
  portalsOf,
} from "./navmesh";
import type { NavMesh } from "./navmesh";

/** 面の面積の合計。 */
const totalArea = ({ polygons, vertices }: NavMesh) => {
  let twice = 0;
  for (const ring of polygons) {
    for (const [k, index] of ring.entries()) {
      const p = vertices[index] ?? { x: 0, y: 0 };
      const q = vertices[ring[(k + 1) % ring.length] ?? 0] ?? { x: 0, y: 0 };
      twice += p.x * q.y - q.x * p.y;
    }
  }
  return twice / 2;
};

const bounds = { x0: -4, y0: -3, x1: 4, y1: 3 };
/** 真ん中の壁。上下のどちらからでも回り込める。 */
const wall = { x0: -0.5, y0: -1, x1: 0.5, y1: 1.5 };

// 点の y は z 座標なので、+x へ歩く人の左手は y の小さい側になる。
describe("funnel", () => {
  const start = { x: 0, y: 0 };

  it("narrows both sides while the next portal stays inside", () => {
    const goal = { x: 3, y: 0 };
    const wide = { left: { x: 1, y: -1 }, right: { x: 1, y: 1 } };
    const narrow = { left: { x: 2, y: -1 }, right: { x: 2, y: 1 } };
    const { path, steps } = funnel([
      { left: start, right: start },
      wide,
      narrow,
      { left: goal, right: goal },
    ]);

    expect(path).toStrictEqual([start, goal]);
    expect(steps).toStrictEqual([
      {
        portal: 1,
        apex: start,
        ...wide,
        moved: { left: true, right: true },
        corner: null,
        path: [start],
      },
      {
        portal: 2,
        apex: start,
        ...narrow,
        moved: { left: true, right: true },
        corner: null,
        path: [start],
      },
      {
        portal: 3,
        apex: start,
        ...narrow,
        moved: { left: false, right: false },
        corner: null,
        path: [start, goal],
      },
    ]);
  });

  it("turns at the end that the opposite line crosses", () => {
    const corner = { x: 1, y: -0.2 };
    const goal = { x: 2, y: -3 };
    const { path, steps } = funnel([
      { left: start, right: start },
      { left: corner, right: { x: 1, y: 1 } },
      { left: goal, right: goal },
    ]);

    expect(path).toStrictEqual([start, corner, goal]);
    expect(steps.map((step) => step.corner)).toStrictEqual([
      null,
      "left",
      null,
    ]);
  });

  it("returns no path or steps when there are no portals", () => {
    expect(funnel([])).toStrictEqual({ path: [], steps: [] });
  });
});

describe("buildNavMesh", () => {
  it("covers the floor left after widening the obstacles by the radius", () => {
    const area = totalArea(buildNavMesh(bounds, [wall], 0.25));
    expect(area).toBeCloseTo(7.5 * 5.5 - 1.5 * 3, 6);
  });

  it("merges triangles into fewer faces without changing the area", () => {
    const triangles = buildNavMesh(bounds, [wall], 0.25, false);
    const merged = buildNavMesh(bounds, [wall], 0.25);
    expect(merged.polygons.length).toBeLessThan(triangles.polygons.length);
    expect(totalArea(merged)).toBeCloseTo(totalArea(triangles), 6);
  });

  it("finds the shortest way around a wall", () => {
    const mesh = buildNavMesh(bounds, [wall], 0);
    const start = { x: -2, y: 0 };
    const goal = { x: 2, y: 0 };
    const { corridor } = findCorridor(mesh, start, goal);
    const { path } = funnel(portalsOf(mesh, corridor, start, goal));
    expect(pathLength(path)).toBeCloseTo(2 * Math.hypot(1.5, 1) + 1, 6);
  });

  it("returns an empty corridor when the wall splits the floor", () => {
    const split = { x0: -0.5, y0: -3, x1: 0.5, y1: 3 };
    const mesh = buildNavMesh(bounds, [split], 0);
    const found = findCorridor(mesh, { x: -2, y: 0 }, { x: 2, y: 0 });
    expect(found.corridor).toStrictEqual([]);
  });

  it("moves a point inside a wall onto the nearest walkable face", () => {
    const mesh = buildNavMesh(bounds, [wall], 0);
    const point = nearestPoint(mesh, { x: 0.4, y: 0 });
    expect(point.x).toBeCloseTo(0.5, 2);
    expect(locate(mesh, point)).toBeGreaterThanOrEqual(0);
  });
});
