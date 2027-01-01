import { DirectionalLight, Group, HemisphereLight } from "three";

/** 月明かり。発光するものが目立つように、studio の照明の代わりに使う（studio: false）。 */
export function moonlight() {
  const moon = new DirectionalLight("#b4c6f0", 1.5);
  moon.position.set(-5, 9, 5);
  moon.castShadow = true;
  moon.shadow.mapSize.set(2048, 2048);
  moon.shadow.camera.left = -8;
  moon.shadow.camera.right = 8;
  moon.shadow.camera.top = 8;
  moon.shadow.camera.bottom = -8;
  moon.shadow.camera.far = 30;
  moon.shadow.bias = -0.0004;
  moon.shadow.normalBias = 0.02;
  moon.shadow.radius = 4;
  return new Group().add(new HemisphereLight("#8fa3cf", "#2a2420", 0.9), moon);
}
