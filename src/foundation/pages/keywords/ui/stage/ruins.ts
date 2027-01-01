import { BoxGeometry, CylinderGeometry, Group, Mesh, Vector3 } from "three";
import type { BufferGeometry } from "three";
import { part, propField, solidProp } from "./flora";
import { rng, standard, TAU } from "./kit";
import { mannequin } from "./mannequin";

const STONE = "#b9ae99";
const PALE = "#cdc3ae";
const WORN = "#a3988a";

/** 柱が立つ円の半径（m）。 */
const COLUMN_RING = 1.95;
/** 柱の高さ（m）。並び順に円周へ置く。低いものは途中で折れた柱。 */
const COLUMNS = [1.75, 1.75, 0.7, 1.75, 1.75, 0.45, 1.2, 1.75] as const;
const FULL_HEIGHT = 1.75;
/** 梁が残っている柱の組（最初の柱の番号）。 */
const BEAMS = [0, 3] as const;

const columnAt = (index: number) => {
  const angle = (index / COLUMNS.length) * TAU + 0.35;
  return new Vector3(
    Math.sin(angle) * COLUMN_RING,
    0.16,
    Math.cos(angle) * COLUMN_RING
  );
};

/** 柱を 1 本。折れた柱は、上の面を斜めにする。 */
function column(height: number, tilt: number): BufferGeometry[] {
  const shaft = new CylinderGeometry(0.135, 0.165, height - 0.1, 10);
  const broken = height < FULL_HEIGHT;
  if (broken) {
    const position = shaft.getAttribute("position");
    for (let index = 0; index < position.count; index++) {
      if (position.getY(index) > 0) {
        const slope =
          position.getX(index) * Math.cos(tilt) +
          position.getZ(index) * Math.sin(tilt);
        position.setY(index, position.getY(index) + slope * 1.1);
      }
    }
  }
  const pieces = [
    part(new BoxGeometry(0.46, 0.1, 0.46).translate(0, 0.05, 0), STONE),
    part(shaft.translate(0, 0.1 + (height - 0.1) / 2, 0), PALE),
  ];
  if (!broken) {
    pieces.push(
      part(
        new CylinderGeometry(0.22, 0.14, 0.12, 10).translate(
          0,
          height + 0.04,
          0
        ),
        STONE
      ),
      part(
        new BoxGeometry(0.46, 0.08, 0.46).translate(0, height + 0.14, 0),
        PALE
      )
    );
  }
  return pieces;
}

/** 台座の上で、右手の剣を掲げる石像。 */
function statue() {
  const man = mannequin({ body: PALE, accent: STONE, joints: WORN });
  man.upperArm.R.rotation.set(-2.7, 0, -0.35);
  man.forearm.R.rotation.x = -0.25;
  man.upperArm.L.rotation.set(0.35, 0, 0.55);
  man.forearm.L.rotation.set(-1.5, 0, -0.9);
  man.upperLeg.R.rotation.x = 0.22;
  man.upperLeg.L.rotation.x = -0.2;
  man.lowerLeg.L.rotation.x = 0.12;
  man.head.rotation.x = -0.18;
  const steel = standard(WORN, { roughness: 0.7 });
  const blade = new Mesh(
    new BoxGeometry(0.05, 0.62, 0.018).translate(0, -0.42, 0),
    steel
  );
  const guard = new Mesh(
    new BoxGeometry(0.2, 0.035, 0.05).translate(0, -0.1, 0),
    steel
  );
  blade.castShadow = true;
  man.hand.R.add(blade, guard);
  return man.root;
}

/** 崩れた柱に囲まれた、石像のある広場。まん中が原点で、広場の半径は約 2.4 m。 */
export function ruins() {
  const random = rng(12);
  const group = new Group();
  const floor = [
    part(new CylinderGeometry(2.4, 2.5, 0.08, 40).translate(0, 0.04, 0), WORN),
    part(
      new CylinderGeometry(2.25, 2.3, 0.08, 40).translate(0, 0.12, 0),
      STONE
    ),
    part(new CylinderGeometry(1.2, 1.25, 0.1, 32).translate(0, 0.2, 0), PALE),
    part(new BoxGeometry(0.95, 0.12, 0.95).translate(0, 0.31, 0), WORN),
    part(new BoxGeometry(0.72, 0.5, 0.72).translate(0, 0.62, 0), STONE),
    part(new BoxGeometry(0.86, 0.09, 0.86).translate(0, 0.91, 0), PALE),
  ];
  // 広場の石の継ぎ目に見える、細い溝
  for (let index = 0; index < 16; index++) {
    floor.push(
      part(
        new BoxGeometry(0.025, 0.004, 1)
          .translate(0, 0.161, 1.75)
          .rotateY((index / 16) * TAU),
        "#8a7f70"
      )
    );
  }
  group.add(solidProp(floor));

  for (const [index, height] of COLUMNS.entries()) {
    const pillar = solidProp(column(height, random() * TAU));
    pillar.position.copy(columnAt(index));
    pillar.rotation.y = random() * 0.4;
    group.add(pillar);
  }
  for (const first of BEAMS) {
    const from = columnAt(first);
    const to = columnAt(first + 1);
    const beam = new Mesh(
      new BoxGeometry(0.3, 0.22, from.distanceTo(to) + 0.42),
      standard(STONE, { roughness: 0.9 })
    );
    beam.position
      .lerpVectors(from, to, 0.5)
      .setY(0.16 + FULL_HEIGHT + 0.18 + 0.11);
    beam.rotation.y = Math.atan2(to.x - from.x, to.z - from.z);
    beam.castShadow = true;
    beam.receiveShadow = true;
    group.add(beam);
  }

  // 倒れた柱の輪切り
  const drum = propField(
    [
      part(
        new CylinderGeometry(0.15, 0.15, 0.42, 10)
          .rotateZ(Math.PI / 2)
          .translate(0, 0.15, 0),
        PALE
      ),
    ],
    4
  );
  for (const [x, z, turn] of [
    [2.75, 0.9, 0.4],
    [3.1, 0.5, 1.5],
    [-2.8, 0.5, 2.2],
  ] as const) {
    drum.plant(new Vector3(x, 0, z), 1, turn);
  }
  drum.commit();
  const figure = statue();
  figure.position.y = 0.955;
  group.add(drum, figure);
  return group;
}
