import {
  ConeGeometry,
  EquirectangularReflectionMapping,
  Fog,
  Group,
  HemisphereLight,
  Vector3,
} from "three";
import { part, plantField, propField } from "./flora";
import { clamp, fbm2, gradientBackdrop, rng, TAU } from "./kit";
import { gridTerrain } from "./surface";
import type { DemoContext } from "./types";

/** 水の色。奥へ行くほど、この色に溶ける。 */
const WATER = "#13424f";

/** 水平線で砂地が溶ける色とつながる、上ほど明るい水の色。 */
function openWater() {
  const water = gradientBackdrop([
    [0, "#5db3c2"],
    [0.38, "#3f93a6"],
    [0.49, WATER],
  ]);
  water.mapping = EquirectangularReflectionMapping;
  return water;
}

/** 砂の海底と、水の色の背景。studio の床（方眼）は消して使う。 */
export function undersea(
  { scene, track }: DemoContext,
  options: {
    width: number;
    depth: number;
    /** 岩と海藻を置く場所（x, z, 大きさ）。 */
    rocks?: readonly (readonly [number, number, number])[];
    weeds?: readonly (readonly [number, number, number])[];
    /** 水の色に溶け始める距離と、溶けきる距離（m）。 */
    fog?: readonly [number, number];
  }
) {
  scene.background = track(openWater());
  const [near, far] = options.fog ?? [9, 30];
  scene.fog = new Fog(WATER, near, far);
  const sand = gridTerrain({
    width: options.width,
    depth: options.depth,
    segments: 150,
  });
  sand.update(
    (x, z) =>
      0.018 * Math.sin(z * 9 + fbm2(x * 0.5, z * 0.5) * 9) -
      0.02 +
      fbm2(x * 0.35 + 3, z * 0.35) * 0.05,
    (x, z, h, out) => {
      out
        .set("#a3a98c")
        .multiplyScalar(
          clamp(0.78 + h * 5 + fbm2(x * 0.8, z * 0.8 + 5) * 0.35, 0.45, 1.15)
        );
    }
  );
  const random = rng(18);
  const rocks = plantField("rock", 24);
  const at = new Vector3();
  for (const [x, z, size] of options.rocks ?? []) {
    rocks.plant(at.set(x, -0.03, z), size, random() * TAU, 0.8);
  }
  rocks.commit();
  const blades = Array.from({ length: 6 }, (_, index) => {
    const angle = (index / 6) * TAU;
    const height = 0.75 + (index % 3) * 0.18;
    return part(
      new ConeGeometry(0.05, height, 4)
        .scale(1, 1, 0.3)
        .translate(0, height / 2, 0)
        .rotateZ(0.12 + (index % 2) * 0.12)
        .translate(0.06, 0, 0)
        .rotateY(angle),
      index % 2 === 0 ? "#3f7a4c" : "#5a9257"
    );
  });
  const weeds = propField(blades, 40);
  for (const [x, z, size] of options.weeds ?? []) {
    weeds.plant(at.set(x, -0.03, z), size, random() * TAU);
  }
  weeds.commit();
  return new Group().add(
    new HemisphereLight("#a5e6ee", "#27525a", 0.9),
    sand,
    rocks,
    weeds
  );
}
