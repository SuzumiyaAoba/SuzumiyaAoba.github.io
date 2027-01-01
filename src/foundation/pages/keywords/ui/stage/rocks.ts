import { CylinderGeometry } from "three";
import { lump, part, solidProp } from "./flora";
import { hash2, TAU } from "./kit";

/** 柱の周りの面の数。 */
const SIDES = 9;

/** 風や水に削られた岩の柱。底が y = 0。半径は、上と下の平均の値。 */
export function rockColumn(
  [top, bottom]: readonly [number, number],
  height: number,
  color = "#9a8168"
) {
  const shaft = new CylinderGeometry(top, bottom, height, SIDES, 4).translate(
    0,
    height / 2,
    0
  );
  const position = shaft.getAttribute("position");
  for (let index = 0; index < position.count; index++) {
    const [x, y, z] = [
      position.getX(index),
      position.getY(index),
      position.getZ(index),
    ];
    // 継ぎ目で重なっている頂点が離れないように、面の番号と高さから決まる量だけ動かす
    const side =
      (Math.round((Math.atan2(z, x) / TAU) * SIDES * 2) + SIDES * 2) %
      (SIDES * 2);
    const level = Math.round((y / height) * 4);
    const bump =
      0.82 + hash2(side, 1) * 0.24 + hash2(side + 40, level * 7) * 0.12;
    const shoulder = level === 4 ? 0.84 : 1;
    position.setXYZ(index, x * bump * shoulder, y, z * bump * shoulder);
  }
  return solidProp([part(shaft, color)]);
}

/** 角の取れた大きな岩。地面に少し埋まり、半径 radius は高さの真ん中あたりで測る。 */
export const boulder = (radius: number, height: number, color = "#8f8878") =>
  solidProp([
    part(
      lump(
        [0, height * 0.42, 0],
        [radius * 1.04, height * 0.58, radius * 1.04],
        2,
        0.07
      ),
      color
    ),
  ]);
