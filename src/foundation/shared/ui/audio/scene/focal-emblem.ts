import { Shape, Vector2 } from "three";
import outlines from "./focal-emblem-shapes.json";
import { extrudeGeometry } from "./extrude-geometry";
import { adaptiveGeometry, withScale } from "./curve-detail";
import { flipWinding } from "./geometry-builder";

/** Focal 公式 SVG の輪郭を保持した、メッシュ上の薄い金属エンブレム。
 * Source: https://www.focal.com/products/clear-mg-professional
 */
export function focalEmblemGeometry() {
  const shapes = outlines.map((outline) =>
    new Shape().fromJSON({
      ...outline,
      currentPoint: new Vector2().fromArray(outline.currentPoint).toArray(),
      holes: [],
    })
  );
  return adaptiveGeometry(() => {
    const emblem = withScale(0.34, () =>
      extrudeGeometry(shapes, {
        depth: 0.7,
        bevelEnabled: true,
        bevelSize: 0.3,
        bevelThickness: 0.3,
        bevelSegments: 3,
        curveSegments: 24,
      })
    );
    emblem.scale(0.34, -0.34, 0.34);
    emblem.translate(-59.95 * 0.34, 62.85 * 0.34, 0);
    return flipWinding(emblem);
  });
}
