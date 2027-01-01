import {
  BoxGeometry,
  Group,
  Mesh,
  MeshStandardMaterial,
  PlaneGeometry,
} from "three";
import { glslHash, glslPerlin } from "./glsl";
import { standard } from "./kit";

/** 横から見える水の厚み（m）。 */
const THICKNESS = 0.5;

/** 細い光の網目。2 枚の模様を別の向きへ流して、同じ形がくり返して見えないようにする。 */
const RIPPLES = /* glsl */ `
  vec2 at = vLakeAt * 0.55;
  vec2 bend = vec2(
    perlin2(at * 0.7 + uTime * 0.12),
    perlin2(at * 0.7 + 31.0 - uTime * 0.1)
  );
  float wide = 1.0 - abs(perlin2(at * 1.2 + bend * 1.1 + vec2(uTime * 0.07, 0.0)));
  float fine = 1.0 - abs(perlin2(at * 2.3 - bend * 0.9 - vec2(0.0, uTime * 0.09)));
  float net = smoothstep(0.9, 1.0, wide) * 0.6 + smoothstep(0.92, 1.0, fine) * 0.25;
  diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.32, 0.62, 0.66), net * 0.34);
  diffuseColor.rgb *= 0.92 + perlin2(at * 0.28 + 9.0) * 0.3;
`;

/** 上から見下ろす湖。水面が y = 0 で、advance に渡した時刻に合わせて、さざ波が動く。 */
export function lake(width: number, depth: number) {
  const uTime = { value: 0 };
  const material = new MeshStandardMaterial({
    color: "#1b5a6b",
    roughness: 0.6,
  });
  material.onBeforeCompile = (shader) => {
    shader.uniforms["uTime"] = uTime;
    shader.vertexShader = shader.vertexShader
      .replace("#include <common>", "#include <common>\nvarying vec2 vLakeAt;")
      .replace(
        "#include <begin_vertex>",
        "#include <begin_vertex>\nvLakeAt = position.xz;"
      );
    shader.fragmentShader = shader.fragmentShader
      .replace(
        "#include <common>",
        `#include <common>\nvarying vec2 vLakeAt;\nuniform float uTime;\n${glslHash}\n${glslPerlin}`
      )
      .replace(
        "#include <color_fragment>",
        `#include <color_fragment>\n${RIPPLES}`
      );
  };
  const surface = new Mesh(
    new PlaneGeometry(width, depth).rotateX(-Math.PI / 2),
    material
  );
  surface.receiveShadow = true;
  const body = new Mesh(
    new BoxGeometry(width, THICKNESS, depth).translate(
      0,
      -THICKNESS / 2 - 0.005,
      0
    ),
    standard("#123f4c", { roughness: 0.6 })
  );
  const advance = (time: number) => {
    uTime.value = time;
  };
  return Object.assign(new Group().add(surface, body), { advance });
}
