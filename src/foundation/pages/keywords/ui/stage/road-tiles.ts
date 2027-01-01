import { BoxGeometry, CylinderGeometry } from "three";
import type { ColorRepresentation } from "three";
import { part, propField } from "./flora";
import { WAYS } from "./wfc";

/** 道のタイルの番号は、道が通る辺（奥・右・手前・左）をビットで表す。 */
export const ROAD_KINDS = 16;
export const roadsAt = (mask: number) =>
  [...WAYS.keys()].filter((way) => ((mask >> way) & 1) === 1);

/** 地面・歩道・車道の高さ。タイルの一辺を 1 とする。 */
export const LAWN = 0.2;
const CURB = 0.225;
const ASPHALT = 0.235;

/** 中心が (x, z) で、上の面が top にある板。 */
function slab(
  [x, z]: readonly [number, number],
  [width, depth]: readonly [number, number],
  top: number,
  color: ColorRepresentation
) {
  const geometry = new BoxGeometry(width, top, depth);
  return part(geometry.translate(x, top / 2, z), color);
}

/** 道のタイル 1 枚。芝の上に、歩道と車道を重ねる。 */
function roadPieces(mask: number) {
  const pieces = [slab([0, 0], [1, 1], LAWN, "#6f9150")];
  const ways = roadsAt(mask);
  if (ways.length === 0) {
    return pieces;
  }
  const layers = [
    { half: 0.25, top: CURB, color: "#b3aea3" },
    { half: 0.18, top: ASPHALT, color: "#3b3d42" },
  ];
  for (const { half, top, color } of layers) {
    if (ways.length === 1) {
      // 行き止まりは、車が向きを変えられる丸い広場にする
      const round = new CylinderGeometry(half * 1.35, half * 1.35, top, 20);
      pieces.push(part(round.translate(0, top / 2, 0), color));
    } else {
      pieces.push(slab([0, 0], [half * 2, half * 2], top, color));
    }
    for (const way of ways) {
      const [dx, dz] = WAYS[way] ?? [0, 0];
      const length = 0.5 - half * 0.9;
      const middle = 0.5 - length / 2;
      const size: [number, number] =
        dx === 0 ? [half * 2, length] : [length, half * 2];
      pieces.push(slab([dx * middle, dz * middle], size, top, color));
    }
  }
  for (const way of ways) {
    const [dx, dz] = WAYS[way] ?? [0, 0];
    const size: [number, number] = dx === 0 ? [0.03, 0.14] : [0.14, 0.03];
    pieces.push(slab([dx * 0.38, dz * 0.38], size, ASPHALT + 0.006, "#e8dfc4"));
  }
  return pieces;
}

export const roadField = (mask: number, capacity: number) =>
  propField(roadPieces(mask), capacity);

/** 切り妻屋根の家。根元が原点で、高さは約 1。 */
export const houseField = (roof: ColorRepresentation, capacity: number) =>
  propField(
    [
      part(new BoxGeometry(0.9, 0.62, 0.74).translate(0, 0.31, 0), "#d6cbb7"),
      part(
        new CylinderGeometry(0.5, 0.5, 1, 3)
          .rotateX(-Math.PI / 2)
          .rotateY(Math.PI / 2)
          .scale(1, 0.72, 1)
          .translate(0, 0.78, 0),
        roof
      ),
      part(
        new BoxGeometry(0.16, 0.34, 0.02).translate(0, 0.17, 0.375),
        "#6b4d38"
      ),
    ],
    capacity
  );
