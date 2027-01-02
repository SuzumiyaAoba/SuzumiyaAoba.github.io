import type { Object3D } from "three";

/** 部品が属する機器。1 つの機器の中では、部品どうしの位置関係が変わらない。 */
export function deviceOf(part: Object3D, root: Object3D) {
  let device = root;
  let owner: Object3D | null = part;
  while (owner && owner !== root) {
    owner = owner.parent;
    if (owner?.userData["audioStaticRoot"] === true) {
      device = owner;
    }
  }
  return device;
}
