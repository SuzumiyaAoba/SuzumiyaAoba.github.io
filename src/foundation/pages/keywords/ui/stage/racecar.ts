import { BoxGeometry, CylinderGeometry, Group, Mesh, Vector3 } from "three";
import type { ColorRepresentation } from "three";
import { part, propField } from "./flora";
import { standard } from "./kit";

const WHEEL_RADIUS = 0.085;
const DARK = "#26262a";

/**
 * 低ポリゴンのレーシングカー。車輪の底が原点の高さで、+Z を向く。長さは約 0.9 m。
 * drive に進んだ距離を渡すと、その分だけ車輪が回る。
 */
export function raceCar(color: ColorRepresentation) {
  const body = propField(
    [
      // 車台と、先の細い鼻先
      part(new BoxGeometry(0.26, 0.09, 0.5).translate(0, 0.13, -0.06), color),
      part(new BoxGeometry(0.13, 0.07, 0.34).translate(0, 0.12, 0.32), color),
      part(new BoxGeometry(0.4, 0.025, 0.09).translate(0, 0.075, 0.46), color),
      // 運転席と、その後ろの吸気口
      part(new BoxGeometry(0.15, 0.09, 0.17).translate(0, 0.21, 0.02), DARK),
      part(new BoxGeometry(0.12, 0.13, 0.2).translate(0, 0.22, -0.16), color),
      // 後ろの翼
      part(new BoxGeometry(0.4, 0.025, 0.11).translate(0, 0.33, -0.38), color),
      part(
        new BoxGeometry(0.02, 0.18, 0.09).translate(0.18, 0.25, -0.38),
        DARK
      ),
      part(
        new BoxGeometry(0.02, 0.18, 0.09).translate(-0.18, 0.25, -0.38),
        DARK
      ),
    ],
    1
  );
  body.plant(new Vector3(), 1, 0);
  body.commit();
  const root = new Group().add(body);
  const wheels = [
    [0.2, 0.27],
    [-0.2, 0.27],
    [0.2, -0.26],
    [-0.2, -0.26],
  ].map(([x = 0, z = 0]) => {
    const wheel = new Group();
    const tire = new Mesh(
      new CylinderGeometry(WHEEL_RADIUS, WHEEL_RADIUS, 0.09, 16).rotateZ(
        Math.PI / 2
      ),
      standard(DARK, { roughness: 0.85 })
    );
    // 回っているのが見えるように、車輪に明るい棒を渡す
    const spoke = new Mesh(
      new BoxGeometry(0.096, 0.11, 0.025),
      standard("#d6d1c8", { roughness: 0.5 })
    );
    tire.castShadow = true;
    wheel.add(tire, spoke);
    wheel.position.set(x, WHEEL_RADIUS, z);
    root.add(wheel);
    return wheel;
  });
  const drive = (distance: number) => {
    for (const wheel of wheels) {
      wheel.rotation.x += distance / WHEEL_RADIUS;
    }
  };
  return Object.assign(root, { drive });
}
