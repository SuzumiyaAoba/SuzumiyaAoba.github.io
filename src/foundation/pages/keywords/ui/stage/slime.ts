import { Group, Mesh, SphereGeometry } from "three";
import type { ColorRepresentation, Vector3 } from "three";
import { clamp, standard } from "./kit";

const RADIUS = 0.3;
/** これだけの速さ（m/s）で、いちばん長く伸びる。 */
const FULL_SPEED = 7;

/** 跳びはねるスライム。進む向きに伸び、止まるとつぶれる。体は半透明で、中心の点が透けて見える。 */
export function slime(color: ColorRepresentation) {
  const skin = standard(color, { roughness: 0.25 });
  skin.transparent = true;
  skin.opacity = 0.72;
  skin.depthWrite = false;
  const body = new Mesh(new SphereGeometry(RADIUS, 32, 20), skin);
  body.castShadow = true;
  const ink = standard("#1d1b19", { roughness: 0.3 });
  const eyes = [-0.085, 0.085].map((x) => {
    const eye = new Mesh(new SphereGeometry(0.035, 12, 8), ink);
    eye.scale.set(0.8, 1.3, 0.6);
    eye.position.set(x, 0.07, RADIUS * 0.94);
    return eye;
  });
  const face = new Group().add(...eyes);
  const group = new Group().add(body, face);
  /** velocity は動く速さ（m/s）。体は局所の XY 面の中で跳ねるものとする。 */
  const pose = (velocity: Vector3) => {
    const speed = velocity.length();
    const share = clamp(speed / FULL_SPEED);
    const long = 0.92 + share * 0.38;
    body.rotation.z = speed > 0.05 ? Math.atan2(velocity.y, velocity.x) : 0;
    if (speed > 0.05) {
      body.scale.set(long, 1 / Math.sqrt(long), 1 / Math.sqrt(long));
    }
    // 目は、進む向きへ寄せる
    face.position.x = clamp(velocity.x / FULL_SPEED, -1, 1) * 0.1;
    face.position.y = clamp(velocity.y / FULL_SPEED, -1, 1) * 0.05;
  };
  return Object.assign(group, { pose });
}
