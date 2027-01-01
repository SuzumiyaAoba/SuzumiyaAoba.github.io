import {
  AdditiveBlending,
  BoxGeometry,
  ConeGeometry,
  CylinderGeometry,
  Group,
  IcosahedronGeometry,
  Mesh,
  MeshBasicMaterial,
  PointLight,
  Sprite,
  SpriteMaterial,
  Vector3,
} from "three";
import type { BufferGeometry } from "three";
import { part, plantField, propField } from "./flora";
import { clamp, fbm2, glowSprite, palette, rng, smoothstep, TAU } from "./kit";
import { mannequin } from "./mannequin";
import { meadow } from "./meadow";
import { length2 } from "./numeric";

/** 人が立って用事をする地点。 */
export const PLACES = {
  camp: new Vector3(0.2, 0, 1),
  stump: new Vector3(-4.1, 0, -1.7),
  forest: new Vector3(2.7, 0, -1.7),
  branches: new Vector3(-3.6, 0, 2.3),
  shop: new Vector3(4.1, 0, 1.9),
} as const satisfies Record<string, Vector3>;
export type Place = keyof typeof PLACES;

const WIDTH = 11.4;
const DEPTH = 7.8;
const FIRE = new Vector3(0.2, 0, 0.35);
const STUMP = new Vector3(-4.1, 0, -2.25);
const WOOD = "#8a6240";
const DARK_WOOD = "#6b4a30";
const CUT_WOOD = "#c79a66";

/** 点から線分までの距離（床の上）。 */
function distanceToPath(x: number, z: number, a: Vector3, b: Vector3) {
  const dx = b.x - a.x;
  const dz = b.z - a.z;
  const t = clamp(
    ((x - a.x) * dx + (z - a.z) * dz) / (dx * dx + dz * dz),
    0,
    1
  );
  return length2(x - a.x - dx * t, z - a.z - dz * t);
}

const PATHS = [
  [PLACES.camp, PLACES.stump],
  [PLACES.camp, PLACES.forest],
  [PLACES.camp, PLACES.branches],
  [PLACES.camp, PLACES.shop],
] as const;

/** よく歩く道と焚き火のまわりは、草がすり切れている。 */
function wearAt(x: number, z: number) {
  const edge = fbm2(x * 2.4, z * 2.4 + 9);
  const nearest = Math.min(
    ...PATHS.map(([a, b]) => distanceToPath(x, z, a, b)),
    distanceToPath(x, z, FIRE, PLACES.camp) - 0.45
  );
  return 1 - smoothstep(0.1, 0.42, nearest + edge * 0.35);
}

/** 横に寝かせた丸太。 */
const log = (
  length: number,
  radius: number,
  at: readonly [number, number, number],
  turn = 0
) =>
  part(
    new CylinderGeometry(radius, radius, length, 7)
      .rotateZ(Math.PI / 2)
      .rotateY(turn)
      .translate(...at),
    WOOD
  );

/** 部品をまとめた、1 つだけ置く小道具。 */
function prop(pieces: BufferGeometry[], at: Vector3, turn = 0) {
  const field = propField(pieces, 1);
  field.plant(at, 1, turn);
  field.commit();
  return field;
}

/** 森と、まわりの草木や岩。 */
function plants() {
  const random = rng(11);
  const pick = (from: number, to: number) => from + (to - from) * random();
  const conifers = plantField("conifer", 24);
  const broadleaf = plantField("broadleaf", 10);
  const shrubs = plantField("shrub", 12);
  const rocks = plantField("rock", 8);
  const forest = [
    [1.5, -3.1],
    [2.2, -2.7],
    [2.5, -3.4],
    [3.1, -2.35],
    [3.4, -3.2],
    [4.1, -2.5],
    [4.3, -3.5],
    [4.9, -2.9],
    [5.2, -2.1],
    [5.2, -3.6],
    [3.9, -1.6],
    [4.8, -1.3],
    [0.8, -3.5],
  ] as const;
  for (const [index, [x, z]] of forest.entries()) {
    const kind = index % 4 === 2 ? broadleaf : conifers;
    kind.plant(
      new Vector3(x, 0, z),
      pick(1.4, 2.1),
      pick(0, TAU),
      pick(0.88, 1.12)
    );
  }
  const edges = [
    [-5.2, -3.3, "tree"],
    [-4.8, 0.4, "shrub"],
    [-5.3, 1.6, "tree"],
    [-4.6, 3.3, "shrub"],
    [-2.6, 3.4, "shrub"],
    [-2.2, -3.4, "rock"],
    [-0.6, -3.3, "shrub"],
    [-1.9, -2.9, "shrub"],
    [1.8, 3.4, "rock"],
    [5.3, 3.3, "shrub"],
    [-5.3, -0.7, "rock"],
    [5.4, 0.3, "shrub"],
  ] as const;
  for (const [x, z, kind] of edges) {
    const at = new Vector3(x, 0, z);
    const turn = pick(0, TAU);
    if (kind === "tree") {
      broadleaf.plant(at, pick(1.3, 1.6), turn);
    } else if (kind === "shrub") {
      shrubs.plant(at, pick(0.3, 0.5), turn);
    } else {
      rocks.plant(at, pick(0.25, 0.45), turn);
    }
  }
  for (const field of [conifers, broadleaf, shrubs, rocks]) {
    field.commit();
  }
  return new Group().add(conifers, broadleaf, shrubs, rocks);
}

/** 落ちている枝。 */
function fallenBranches() {
  const random = rng(4);
  const pieces = Array.from({ length: 13 }, () =>
    log(
      0.3 + random() * 0.35,
      0.018,
      [(random() - 0.5) * 1.7, 0.03, (random() - 0.5) * 1.1],
      random() * Math.PI
    )
  );
  return prop(pieces, PLACES.branches.clone().add(new Vector3(-0.3, 0, 0.2)));
}

/** 屋根のある薪の店と、店の人。 */
function shop() {
  const pieces = [
    part(new BoxGeometry(1.3, 0.42, 0.4).translate(0, 0.21, 0), "#7d5b3c"),
    part(new BoxGeometry(1.42, 0.05, 0.5).translate(0, 0.45, 0), CUT_WOOD),
  ];
  for (const x of [-0.66, 0.66]) {
    for (const z of [0.2, -0.75]) {
      const height = z > 0 ? 1.12 : 1.32;
      pieces.push(
        part(
          new BoxGeometry(0.05, height, 0.05).translate(x, height / 2, z),
          DARK_WOOD
        )
      );
    }
  }
  for (let stripe = 0; stripe < 6; stripe++) {
    pieces.push(
      part(
        new BoxGeometry(0.25, 0.03, 1.2)
          .rotateX(0.2)
          .translate(-0.625 + stripe * 0.25, 1.22, -0.25),
        stripe % 2 === 0 ? "#b9544f" : "#e3dccf"
      )
    );
  }
  for (const [x, y] of [
    [0.86, 0.08],
    [1.02, 0.08],
    [1.18, 0.08],
    [0.94, 0.22],
    [1.1, 0.22],
    [1.02, 0.36],
  ] as const) {
    pieces.push(log(0.5, 0.075, [x, y, -0.2], Math.PI / 2));
  }
  const stall = prop(
    pieces,
    PLACES.shop.clone().add(new Vector3(0.1, 0, -0.75))
  );
  const keeper = mannequin({ accent: palette.violet });
  keeper.root.scale.setScalar(0.52);
  keeper.root.position.copy(PLACES.shop).add(new Vector3(0, 0, -1.2));
  return new Group().add(stall, keeper.root);
}

/** 焚き火。lit で火をつけ、time で揺らす。 */
function campfire() {
  const stones = Array.from({ length: 9 }, (_, index) => {
    const angle = (index / 9) * TAU;
    return part(
      new IcosahedronGeometry(0.085, 0)
        .rotateY(index * 1.7)
        .translate(Math.cos(angle) * 0.34, 0.05, Math.sin(angle) * 0.34),
      index % 2 === 0 ? "#847d72" : "#6f695f"
    );
  });
  const hearth = prop(stones, FIRE);
  const logs = prop(
    [0, 1, 2].map((index) =>
      log(0.46, 0.05, [0, 0.08, 0], (index * Math.PI) / 3)
    ),
    FIRE
  );
  const flames = [
    { color: "#ff7a2e", radius: 0.17, height: 0.62 },
    { color: "#ffc04d", radius: 0.1, height: 0.42 },
  ].map(({ color, radius, height }) => {
    const flame = new Mesh(
      new ConeGeometry(radius, height, 9).translate(0, height / 2, 0),
      new MeshBasicMaterial({ color, toneMapped: false })
    );
    flame.position.copy(FIRE).setY(0.1);
    return flame;
  });
  const glow = new Sprite(
    new SpriteMaterial({
      map: glowSprite(),
      color: "#ff9a4a",
      blending: AdditiveBlending,
      depthWrite: false,
      opacity: 0.55,
    })
  );
  glow.scale.setScalar(1.9);
  glow.position.copy(FIRE).setY(0.4);
  const light = new PointLight("#ff9a4a", 0, 6);
  light.position.copy(FIRE).setY(0.8);
  const group = new Group().add(hearth, logs, ...flames, glow, light);
  /** 薪が組んであるか、火がついているかを見た目に反映する。 */
  const show = (hasWood: boolean, lit: boolean, time: number) => {
    logs.visible = hasWood || lit;
    glow.visible = lit;
    light.intensity = lit ? 7 + Math.sin(time * 19) * 1.4 : 0;
    for (const [index, flame] of flames.entries()) {
      flame.visible = lit;
      flame.scale.set(
        1 + Math.sin(time * 13 + index * 2) * 0.08,
        1 + Math.sin(time * 17 + index) * 0.14,
        1
      );
    }
  };
  return { group, show };
}

/** 斧。柄の根元が原点で、上へ伸びる。 */
function axe() {
  return propField(
    [
      part(
        new CylinderGeometry(0.018, 0.022, 0.62, 6).translate(0, 0.31, 0),
        CUT_WOOD
      ),
      part(
        new BoxGeometry(0.2, 0.13, 0.035).translate(0.08, 0.56, 0),
        "#cfd4d6"
      ),
    ],
    1
  );
}

/** 背負う薪の束。 */
function woodBundle() {
  return prop(
    [
      log(0.52, 0.06, [0, 0, 0]),
      log(0.5, 0.06, [0.01, 0.1, -0.02]),
      log(0.48, 0.055, [-0.01, 0.05, -0.1]),
    ],
    new Vector3()
  );
}

/** 森、切り株の斧、落ちた枝、薪の店、焚き火のある野営地。 */
export function campsite() {
  const stump = prop(
    [
      part(
        new CylinderGeometry(0.2, 0.25, 0.3, 9).translate(0, 0.15, 0),
        DARK_WOOD
      ),
      part(
        new CylinderGeometry(0.19, 0.19, 0.02, 9).translate(0, 0.31, 0),
        CUT_WOOD
      ),
    ],
    STUMP
  );
  const stuckAxe = axe();
  stuckAxe.plant(new Vector3(), 1, 0);
  stuckAxe.commit();
  // 刃を下にして、切り株に刺しておく
  stuckAxe.position.copy(STUMP).add(new Vector3(0.42, 0.78, 0));
  stuckAxe.rotation.z = 2.35;
  const heldAxe = axe();
  heldAxe.plant(new Vector3(), 1.5, 0);
  heldAxe.commit();
  heldAxe.rotation.x = 1.2;
  const bundle = woodBundle();
  bundle.position.set(0, 0.1, -0.2);
  const fire = campfire();
  const group = new Group().add(
    meadow(WIDTH, DEPTH, wearAt),
    plants(),
    stump,
    stuckAxe,
    fallenBranches(),
    shop(),
    fire.group
  );
  return { group, stuckAxe, heldAxe, bundle, showFire: fire.show };
}
