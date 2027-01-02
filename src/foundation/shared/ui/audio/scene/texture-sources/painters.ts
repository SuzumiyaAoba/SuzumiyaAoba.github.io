import { paintBraid } from "./braid";
import { paintDial } from "./dial";
import { paintMicrofiber } from "./microfiber";
import { paintWood } from "./wood";

/**
 * 元の大きさの模様を端末側で描く関数。途中で操作を受け付けられるよう、少し進むごとに yield する。
 * 初回の描画には要らないので、配信するモデルからは後で読み込む。
 */
export const painters = {
  braid: paintBraid,
  dial: paintDial,
  microfiber: paintMicrofiber,
  wood: paintWood,
};
