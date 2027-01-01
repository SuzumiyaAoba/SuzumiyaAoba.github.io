import { BoxGeometry, CylinderGeometry, SphereGeometry } from "three";
import type { ColorRepresentation } from "three";
import { part, solidProp } from "./flora";

const DARK = "#2c2a2a";
const BRASS = "#c9a14e";

/** 車輪と台車。どの車両にも共通。車両は +Z を向き、車輪の底が y = 0。 */
function running(length: number) {
  const pieces = [
    part(new BoxGeometry(0.24, 0.05, length).translate(0, 0.105, 0), DARK),
  ];
  for (const x of [-0.125, 0.125]) {
    for (const z of [-0.3, 0, 0.3]) {
      pieces.push(
        part(
          new CylinderGeometry(0.06, 0.06, 0.03, 10)
            .rotateZ(Math.PI / 2)
            .translate(x, 0.06, z * length),
          "#6d6861"
        )
      );
    }
  }
  return pieces;
}

/** 蒸気機関車。 */
const locomotive = (color: ColorRepresentation) => [
  ...running(0.62),
  part(
    new CylinderGeometry(0.105, 0.105, 0.36, 12)
      .rotateX(Math.PI / 2)
      .translate(0, 0.245, 0.1),
    color
  ),
  part(
    new CylinderGeometry(0.112, 0.112, 0.03, 12)
      .rotateX(Math.PI / 2)
      .translate(0, 0.245, 0.285),
    DARK
  ),
  part(
    new CylinderGeometry(0.05, 0.032, 0.14, 10).translate(0, 0.4, 0.2),
    DARK
  ),
  part(new SphereGeometry(0.05, 10, 8).translate(0, 0.35, 0.04), BRASS),
  part(new BoxGeometry(0.25, 0.27, 0.2).translate(0, 0.27, -0.18), color),
  part(new BoxGeometry(0.29, 0.03, 0.26).translate(0, 0.42, -0.18), DARK),
  part(new BoxGeometry(0.2, 0.04, 0.03).translate(0, 0.12, 0.33), "#b8443c"),
];

/** 窓のある客車。 */
const coach = (color: ColorRepresentation) => [
  ...running(0.56),
  part(new BoxGeometry(0.26, 0.2, 0.52).translate(0, 0.23, 0), color),
  part(new BoxGeometry(0.265, 0.07, 0.44).translate(0, 0.27, 0), "#efe6cf"),
  part(new BoxGeometry(0.29, 0.035, 0.56).translate(0, 0.345, 0), DARK),
];

/** 丸太を積んだ貨車。 */
const freight = () => [
  ...running(0.56),
  part(new BoxGeometry(0.26, 0.06, 0.52).translate(0, 0.16, 0), "#7a6047"),
  ...[
    [-0.07, 0.24],
    [0.07, 0.24],
    [0, 0.34],
  ].map(([x = 0, y = 0]) =>
    part(
      new CylinderGeometry(0.062, 0.062, 0.48, 8)
        .rotateX(Math.PI / 2)
        .translate(x, y, 0),
      "#a77b4c"
    )
  ),
];

/** 車両どうしの間隔（m）。 */
export const COACH_PITCH = 0.62;

/** おもちゃの列車。先頭が機関車で、1 両ずつ別に置ける。 */
export function toyTrain() {
  return [
    solidProp(locomotive("#3f6d8f")),
    solidProp(coach("#a8483f")),
    solidProp(coach("#a8483f")),
    solidProp(freight()),
    solidProp(coach("#4f7a55")),
  ];
}
