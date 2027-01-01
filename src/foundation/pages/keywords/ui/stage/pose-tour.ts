import type { Vector3 } from "three";
import { clamp, mix, smoothstep } from "./kit";

/** 位置（x と z）を順に巡る動き。次の位置へ動いたら、next を呼ぶまでそこで止まる。 */
export function poseTour(
  stops: readonly (readonly [x: number, z: number])[],
  seconds = 1.2
) {
  let index = 0;
  let progress = 1;
  let from: readonly [number, number] = stops[0] ?? [0, 0];
  return {
    get moving() {
      return progress < 1;
    },
    /** 今の位置から、次の位置へ動き始める。 */
    next(position: Vector3) {
      from = [position.x, position.z];
      index = (index + 1) % stops.length;
      progress = 0;
    },
    /** 動いているあいだ、position を書き換える。 */
    advance(dt: number, position: Vector3) {
      if (progress >= 1) {
        return;
      }
      progress = clamp(progress + dt / seconds);
      const [x, z] = stops[index] ?? from;
      const eased = smoothstep(0, 1, progress);
      position.x = mix(from[0], x, eased);
      position.z = mix(from[1], z, eased);
    },
  };
}
