import {
  BoxGeometry,
  Color,
  Float32BufferAttribute,
  Group,
  Mesh,
  MeshStandardMaterial,
  PlaneGeometry,
} from "three";
import { clamp, fbm2 } from "./kit";

/** 色を付ける点の間隔（m）。 */
const CELL = 0.1;
/** 草の下に見える土の厚み（m）。 */
const THICKNESS = 0.3;

/** 地面の色。dark と light の間でむらを付け、すり切れた所は soil に寄せる。 */
type GroundTones = { dark: string; light: string; soil: string };

const GRASS: GroundTones = {
  dark: "#46573a",
  light: "#64774a",
  soil: "#7d6c52",
};
/** 草の生えない、乾いた荒れ地。 */
export const WASTELAND: GroundTones = {
  dark: "#6f6152",
  light: "#8c7a66",
  soil: "#5d5147",
};

/**
 * 四角く切り取った地面（ふつうは草地）。上の面が y = 0 で、横から見ると土の厚みが見える。
 * wear は、その場所の草がすり切れて、土が見えている割合（0〜1）。
 */
export function meadow(
  width: number,
  depth: number,
  wear: (x: number, z: number) => number = () => 0,
  tones = GRASS
) {
  const top = new PlaneGeometry(
    width,
    depth,
    Math.round(width / CELL),
    Math.round(depth / CELL)
  ).rotateX(-Math.PI / 2);
  const position = top.getAttribute("position");
  const colors: number[] = [];
  const dark = new Color(tones.dark);
  const light = new Color(tones.light);
  const soil = new Color(tones.soil);
  const tint = new Color();
  for (let index = 0; index < position.count; index++) {
    const x = position.getX(index);
    const z = position.getZ(index);
    const patch = fbm2(x * 0.7 + 4, z * 0.7);
    tint.lerpColors(dark, light, clamp(0.5 + patch * 1.3));
    tint.lerp(soil, clamp(wear(x, z)) * 0.75).toArray(colors, index * 3);
  }
  top.setAttribute("color", new Float32BufferAttribute(colors, 3));
  const ground = new Mesh(
    top,
    new MeshStandardMaterial({ vertexColors: true, roughness: 0.95 })
  );
  ground.receiveShadow = true;
  const base = new Mesh(
    new BoxGeometry(width, THICKNESS, depth).translate(
      0,
      -THICKNESS / 2 - 0.005,
      0
    ),
    new MeshStandardMaterial({ color: "#4a3d30", roughness: 1 })
  );
  return new Group().add(ground, base);
}
