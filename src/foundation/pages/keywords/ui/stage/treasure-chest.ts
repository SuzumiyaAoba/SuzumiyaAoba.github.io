import { BoxGeometry, CylinderGeometry, Group } from "three";
import { part, solidProp } from "./flora";

/** 箱の幅・高さ・奥行き（m）。ふたは、この上に載る半円の筒。 */
const SIZE = { width: 1.1, height: 0.5, depth: 0.7 };
const WALL = 0.05;
const WOOD = "#8a5a35";
const DARK_WOOD = "#6e4629";
const BRASS = "#d2a64f";

/** ふた。蝶番（局所の原点）から手前（+Z）へ伸びる、かまぼこ形。 */
function lidPieces() {
  const radius = SIZE.depth / 2;
  const half = (length: number, extra: number) =>
    new CylinderGeometry(
      radius + extra,
      radius + extra,
      length,
      12,
      1,
      false,
      0,
      Math.PI
    ).rotateZ(Math.PI / 2);
  const bands = [-0.38, 0.38].map((x) =>
    part(half(0.09, 0.02).scale(1, 0.72, 1).translate(x, 0, radius), BRASS)
  );
  return [
    part(half(SIZE.width, 0).scale(1, 0.72, 1).translate(0, 0, radius), WOOD),
    // 開いたときに見える、ふたの裏
    part(
      new BoxGeometry(SIZE.width - 0.02, 0.03, SIZE.depth - 0.02).translate(
        0,
        0.015,
        radius
      ),
      DARK_WOOD
    ),
    ...bands,
    part(
      new BoxGeometry(0.16, 0.14, 0.05).translate(0, 0.02, SIZE.depth + 0.02),
      BRASS
    ),
  ];
}

/** 宝箱。手前（+Z）に開き、open(角度) でふたを開ける（0 で閉じる）。 */
export function treasureChest() {
  const { width, height, depth } = SIZE;
  const side = (x: number) =>
    part(
      new BoxGeometry(WALL, height, depth).translate(x, height / 2, 0),
      DARK_WOOD
    );
  const front = (z: number) =>
    part(
      new BoxGeometry(width, height, WALL).translate(0, height / 2, z),
      WOOD
    );
  const box = solidProp([
    side(-width / 2 + WALL / 2),
    side(width / 2 - WALL / 2),
    front(-depth / 2 + WALL / 2),
    front(depth / 2 - WALL / 2),
    part(new BoxGeometry(width, WALL, depth).translate(0, WALL / 2, 0), WOOD),
    ...[-0.38, 0.38].map((x) =>
      part(
        new BoxGeometry(0.09, height + 0.01, depth + 0.04).translate(
          x,
          height / 2,
          0
        ),
        BRASS
      )
    ),
    // 中の金貨の山
    part(
      new BoxGeometry(width - WALL * 2, 0.06, depth - WALL * 2).translate(
        0,
        height - 0.12,
        0
      ),
      "#e0b354"
    ),
  ]);
  const hinge = new Group();
  hinge.position.set(0, height, -depth / 2);
  const lid = solidProp(lidPieces());
  hinge.add(lid);
  const group = new Group().add(box, hinge);
  const open = (angle: number) => {
    hinge.rotation.x = -angle;
  };
  return Object.assign(group, { open, lid, hinge });
}
