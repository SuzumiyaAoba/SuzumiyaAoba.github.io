import {
  BoxGeometry,
  BufferGeometry,
  Color,
  ConeGeometry,
  CylinderGeometry,
  Float32BufferAttribute,
  Group,
  IcosahedronGeometry,
  Mesh,
  MeshStandardMaterial,
  Points,
  PointsMaterial,
  SphereGeometry,
  Vector3,
} from "three";
import type { ColorRepresentation } from "three";
import { part, solidProp } from "./flora";
import { palette, rng, standard, TAU, valueNoise3 } from "./kit";

const SKY_RADIUS = 70;

/** 遠くの星空。大きさは画面上の点で決まり、近づいても変わらない。 */
export function starfield(count = 700) {
  const random = rng(3);
  const positions: number[] = [];
  const colors: number[] = [];
  const tint = new Color();
  const cool = new Color("#b9cdf2");
  const warm = new Color("#f3dcc0");
  for (let index = 0; index < count; index++) {
    const y = random() * 2 - 1;
    const angle = random() * TAU;
    const ring = Math.sqrt(1 - y * y) * SKY_RADIUS;
    positions.push(
      Math.cos(angle) * ring,
      y * SKY_RADIUS,
      Math.sin(angle) * ring
    );
    tint
      .lerpColors(cool, warm, random())
      .multiplyScalar(0.25 + random() ** 3 * 0.75)
      .toArray(colors, index * 3);
  }
  const geometry = new BufferGeometry();
  geometry.setAttribute("position", new Float32BufferAttribute(positions, 3));
  geometry.setAttribute("color", new Float32BufferAttribute(colors, 3));
  const stars = new Points(
    geometry,
    new PointsMaterial({
      size: 1.8,
      sizeAttenuation: false,
      vertexColors: true,
      depthWrite: false,
      fog: false,
    })
  );
  stars.frustumCulled = false;
  return stars;
}

/** 海と陸と、両極の氷がある惑星。面ごとに 1 色で塗る。 */
export function planet(radius: number) {
  const geometry = new IcosahedronGeometry(radius, 14);
  const position = geometry.getAttribute("position");
  const colors: number[] = [];
  const center = new Vector3();
  const corner = new Vector3();
  const tint = new Color();
  const paint = {
    deep: new Color("#234a80"),
    shallow: new Color("#3f79ad"),
    plain: new Color("#6f8f4e"),
    dry: new Color("#a89466"),
    ice: new Color("#cdd7dd"),
  };
  const choose = (at: Vector3) => {
    const { x, y, z } = at;
    const broad = valueNoise3(x * 1.7 + 9, y * 1.7 + 4, z * 1.7);
    const fine = valueNoise3(x * 5 + 2, y * 5, z * 5 + 7);
    const land = broad * 0.72 + fine * 0.28;
    if (Math.abs(y) + fine * 0.14 > 0.93) {
      return tint.copy(paint.ice);
    }
    return land < 0.52
      ? tint.lerpColors(paint.deep, paint.shallow, land / 0.52)
      : tint.lerpColors(paint.plain, paint.dry, (land - 0.52) / 0.3);
  };
  for (let face = 0; face < position.count; face += 3) {
    center.set(0, 0, 0);
    for (let index = face; index < face + 3; index++) {
      center.add(corner.fromBufferAttribute(position, index));
    }
    choose(center.normalize());
    for (let index = face; index < face + 3; index++) {
      tint.toArray(colors, index * 3);
    }
  }
  geometry.setAttribute("color", new Float32BufferAttribute(colors, 3));
  geometry.computeVertexNormals();
  return new Mesh(
    geometry,
    new MeshStandardMaterial({ vertexColors: true, roughness: 0.8 })
  );
}

/** 後ろへ流れる三角の翼。 */
function wings() {
  const half = 0.78;
  const geometry = new BoxGeometry(half * 2, 0.05, 0.7, 2, 1, 1);
  const position = geometry.getAttribute("position");
  for (let index = 0; index < position.count; index++) {
    const share = Math.abs(position.getX(index)) / half;
    const z = position.getZ(index);
    position.setZ(index, z * (1 - share * 0.62) - share * 0.44);
  }
  return geometry.translate(0, -0.02, -0.12);
}

/** 立っている形を、+Z へ向けて倒す。 */
const lying = (geometry: BufferGeometry) => geometry.rotateX(Math.PI / 2);

/** +Z を向く宇宙船。全長は約 1.7 m。 */
export function spaceship(accent: ColorRepresentation) {
  const hull = "#dcdfe4";
  const dark = "#4b5058";
  const body = solidProp([
    part(lying(new CylinderGeometry(0.11, 0.2, 1.05, 8)), hull),
    part(lying(new ConeGeometry(0.11, 0.4, 8)).translate(0, 0, 0.725), accent),
    part(wings(), accent),
    part(
      new SphereGeometry(0.13, 10, 6)
        .scale(0.75, 0.75, 1.8)
        .translate(0, 0.13, 0.2),
      "#2b4d70"
    ),
    part(new BoxGeometry(0.04, 0.34, 0.3).translate(0, 0.28, -0.44), accent),
    ...[-0.24, 0.24].map((x) =>
      part(
        lying(new CylinderGeometry(0.075, 0.09, 0.46, 8)).translate(x, 0, -0.5),
        dark
      )
    ),
  ]);
  const flame = standard(palette.amber, { emissive: 2.2 });
  const flames = [-0.24, 0.24].map((x) => {
    const jet = new Mesh(
      new ConeGeometry(0.06, 0.3, 8).rotateX(-Math.PI / 2),
      flame
    );
    jet.position.set(x, 0, -0.86);
    return jet;
  });
  return new Group().add(body, ...flames);
}
