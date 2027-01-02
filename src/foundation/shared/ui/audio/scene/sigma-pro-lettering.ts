import { Box2, Vector2 } from "three";
import { Font } from "three/addons/loaders/FontLoader.js";
import fontData from "./sigma-pro-fonts.json";
import { extrudeGeometry } from "./extrude-geometry";
import { adaptiveGeometry, withScale } from "./curve-detail";

const fonts = {
  sans: new Font(fontData.sans),
  serif: new Font(fontData.serif),
  wordmark: new Font(fontData.wordmark),
};

export type SigmaFont = keyof typeof fonts;

const curveSegments = 6;

/** Solid outlines, including counters. Every letter has real edges and thickness. */
export function sigmaLetteringGeometry(
  text: string,
  height: number,
  font: SigmaFont = "sans",
  maxWidth = Number.POSITIVE_INFINITY
) {
  const shapes = fonts[font].generateShapes(text, 1);
  const bounds = new Box2().setFromPoints(
    shapes.flatMap((shape) => shape.getPoints(curveSegments))
  );
  const size = bounds.getSize(new Vector2());
  const center = bounds.getCenter(new Vector2());
  const scale = height / size.y;
  return adaptiveGeometry(() =>
    withScale(scale, () =>
      extrudeGeometry(shapes, {
        depth: 0.006,
        bevelEnabled: false,
        curveSegments,
      })
    )
      .translate(-center.x, -center.y, 0)
      .scale(Math.min(scale, maxWidth / size.x), scale, 1)
  );
}
