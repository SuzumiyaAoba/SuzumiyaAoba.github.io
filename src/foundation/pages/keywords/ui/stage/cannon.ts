import { BoxGeometry, CylinderGeometry, Group } from "three";
import { part, solidProp } from "./flora";

/** 砲身の回る中心から、砲口までの長さ（m）。 */
export const MUZZLE = 0.83;

/** 砲身を左右からはさむ板。 */
const plate = () => new BoxGeometry(0.5, 0.32, 0.07);

/** 向きを変えられる砲台。height は砲身の高さ。head の砲身は局所の +X を向く。 */
export function cannon(height: number, accent = "#c3cad6") {
  const steel = "#c3cad6";
  const dark = "#767d8b";
  const foot = solidProp([
    part(new CylinderGeometry(0.44, 0.54, 0.14, 8).translate(0, 0.07, 0), dark),
    part(
      new CylinderGeometry(0.18, 0.34, height - 0.34, 8).translate(
        0,
        0.14 + (height - 0.34) / 2,
        0
      ),
      steel
    ),
  ]);
  const barrel = new CylinderGeometry(0.075, 0.1, 0.62, 10);
  const muzzle = new CylinderGeometry(0.11, 0.11, 0.1, 10);
  const head = solidProp([
    part(plate().translate(0.02, 0, 0.19), accent),
    part(plate().translate(0.02, 0, -0.19), accent),
    part(new BoxGeometry(0.1, 0.24, 0.32).translate(-0.24, 0, 0), dark),
    part(new BoxGeometry(0.36, 0.06, 0.32).translate(0.02, -0.19, 0), dark),
    part(barrel.rotateZ(-Math.PI / 2).translate(0.5, 0, 0), dark),
    part(muzzle.rotateZ(-Math.PI / 2).translate(0.78, 0, 0), accent),
  ]);
  head.position.y = height;
  return { group: new Group().add(foot, head), head };
}
