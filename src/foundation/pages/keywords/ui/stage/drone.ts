import {
  BoxGeometry,
  CylinderGeometry,
  Group,
  Mesh,
  TorusGeometry,
} from "three";
import type { ColorRepresentation } from "three";
import { part, solidProp } from "./flora";
import { marker, standard, TAU } from "./kit";

/**
 * 4 つの回転翼で浮く無人機。原点が機体の中心で、回転翼まで入れた幅は約 1.2 m。
 * core に色を渡すと、まん中に光る核を置く。spin で回転翼を回す。
 */
export function drone(options: { shell?: string; core?: string } = {}) {
  const shell: ColorRepresentation = options.shell ?? "#a3a9b8";
  const arms = [1, 3, 5, 7].map((eighth) => (eighth / 8) * TAU);
  const body = solidProp([
    part(new TorusGeometry(0.24, 0.075, 6, 14).rotateX(Math.PI / 2), shell),
    ...arms.flatMap((angle) => [
      part(
        new BoxGeometry(0.3, 0.04, 0.05).translate(0.42, 0, 0).rotateY(angle),
        "#6b7180"
      ),
      part(
        new CylinderGeometry(0.05, 0.05, 0.1, 8)
          .translate(0.58, 0.03, 0)
          .rotateY(angle),
        shell
      ),
    ]),
  ]);
  const blur = standard("#d3d9e4", { roughness: 0.4 });
  blur.transparent = true;
  blur.opacity = 0.3;
  blur.depthWrite = false;
  const blade = standard("#e8ecf3", { roughness: 0.4 });
  const rotors = arms.map((angle) => {
    const rotor = new Group().add(
      new Mesh(new CylinderGeometry(0.19, 0.19, 0.01, 20), blur),
      new Mesh(new BoxGeometry(0.37, 0.012, 0.03), blade)
    );
    rotor.position.set(Math.cos(angle) * 0.58, 0.09, -Math.sin(angle) * 0.58);
    return rotor;
  });
  const craft = new Group().add(body, ...rotors);
  if (options.core !== undefined) {
    craft.add(marker(options.core, 0.13));
  }
  /** 回転翼を angle（ラジアン）だけ進める。隣どうしは逆に回る。 */
  const spin = (angle: number) => {
    for (const [index, rotor] of rotors.entries()) {
      rotor.rotation.y += index % 2 === 0 ? angle : -angle;
    }
  };
  return Object.assign(craft, { spin });
}
