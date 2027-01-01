import { BoxGeometry, CylinderGeometry, Vector3 } from "three";
import { part, propField } from "./flora";
import { TAU } from "./kit";

const POST_HEIGHT = 0.62;
/** 柱と柱の間隔（m）の目安。 */
const SPAN = 1.15;

/** 丸太の柱に横木を 2 本渡した、丸い柵。radius は柱の並ぶ半径。 */
export function roundFence(radius: number) {
  const count = Math.round((TAU * radius) / SPAN);
  const span = (TAU * radius) / count;
  const rail = (y: number, lift: number) =>
    part(
      new BoxGeometry(span * 1.04, 0.07, 0.035)
        .rotateZ(lift)
        .translate(span / 2, y, 0.05),
      "#a08560"
    );
  const fence = propField(
    [
      part(
        new CylinderGeometry(0.045, 0.055, POST_HEIGHT, 6).translate(
          0,
          POST_HEIGHT / 2,
          0
        ),
        "#7d6446"
      ),
      rail(POST_HEIGHT * 0.78, 0.02),
      rail(POST_HEIGHT * 0.42, -0.015),
    ],
    count
  );
  const at = new Vector3();
  for (let index = 0; index < count; index++) {
    const angle = (index / count) * TAU;
    // 横木（+X 向き）が次の柱へ届くように、弦の向きへ回す
    fence.plant(
      at.set(Math.cos(angle) * radius, 0, Math.sin(angle) * radius),
      1,
      -(angle + Math.PI / 2 + Math.PI / count),
      0.92 + (index % 3) * 0.07
    );
  }
  fence.commit();
  return fence;
}
