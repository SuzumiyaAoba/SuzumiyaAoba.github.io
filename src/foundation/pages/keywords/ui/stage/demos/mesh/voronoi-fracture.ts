import {
  AdditiveBlending,
  BoxGeometry,
  Color,
  Group,
  Mesh,
  MeshStandardMaterial,
  Quaternion,
  Sprite,
  SpriteMaterial,
  Vector3,
} from "three";
import type {
  ColorRepresentation,
  MeshStandardMaterialParameters,
} from "three";
import {
  boxSolid,
  insideSolid,
  solidGeometry,
  solidMass,
  solidsTouch,
  solidVertices,
  surfaceEdges,
  voronoiSplit,
} from "../../convex-split";
import type { Solid } from "../../convex-split";
import {
  clamp,
  fixedStep,
  glowSprite,
  palette,
  pointCloud,
  rng,
  segments,
  TAU,
} from "../../kit";
import type { DemoModule, Vec3 } from "../../types";

const WIDTH = 3.4;
const HEIGHT = 2.6;
/** 衝撃が 1/e に弱まる距離。 */
const SPREAD = 0.9;
/** 2 発目からは、当たった場所からこの距離までの破片だけを割り直す。 */
const RESPLIT_RADIUS = 0.9;
/** これより多くなったら、床に落ちた古い破片から消す。 */
const MAX_PIECES = 260;
const MAX_SEEDS = 90;
const CHIPS = 90;
const GRAVITY = 9.8;
const FRICTION = 0.6;
const STEP = 1 / 120;
/** 「ゆっくり再生する」ときの時間の進み方。 */
const SLOW = 0.12;
/** 設定を変えて撃ち直したときに、最初に見せる時刻。 */
const REPLAY_FROM = 0.16;
/** この時間だけ動かなければ、止まったとみなす。 */
const SETTLED = 0.35;

type Style = {
  depth: number;
  outer: MeshStandardMaterialParameters;
  inner: MeshStandardMaterialParameters;
  crack: string;
  /** 距離の 2 乗を、軸ごとに何倍に数えるか。 */
  weight: Vec3;
  /** 四方を枠で固定するか。固定しなければ、床に立っているだけ。 */
  framed: boolean;
};

const STONE: Style = {
  depth: 0.36,
  outer: { color: "#8f877c", roughness: 0.85 },
  inner: { color: "#ecd6ac", roughness: 0.95 },
  crack: "#2b2622",
  weight: [1, 1, 1],
  framed: false,
};
const STYLES: Record<string, Style> = {
  stone: STONE,
  grid: STONE,
  glass: {
    depth: 0.05,
    outer: {
      color: "#a9dcf5",
      roughness: 0.05,
      metalness: 0.1,
      transparent: true,
      opacity: 0.34,
      depthWrite: false,
    },
    inner: {
      color: "#eefaff",
      roughness: 0.1,
      transparent: true,
      opacity: 0.8,
    },
    crack: "#eaf7ff",
    weight: [1, 1, 1],
    framed: true,
  },
  wood: {
    depth: 0.2,
    outer: { color: "#7b583b", roughness: 0.8 },
    inner: { color: "#dcab70", roughness: 0.9 },
    crack: "#2a1b10",
    // 縦の距離を 1/6 に数える（2 乗では 1/36）
    weight: [1, 1 / 36, 1],
    framed: false,
  },
};

type Piece = {
  seed: Vector3;
  solid: Solid;
  vertices: readonly Vector3[];
  mesh: Mesh;
  center: Vector3;
  volume: number;
  /** 壁に残っているか。 */
  attached: boolean;
  velocity: Vector3;
  spin: Vector3;
  /** 回りにくさ（慣性モーメント ÷ 質量）。どの軸でも同じとみなす。 */
  gyration: number;
  /** 動かずにいた時間。 */
  still: number;
};

const inWall = (x: number, y: number) =>
  Math.abs(x) < WIDTH / 2 - 0.01 && y > 0.01 && y < HEIGHT - 0.01;

/** 当たった場所の近くほど多くなるように、種点をばらまく。 */
function clusteredSeeds(
  count: number,
  focus: number,
  impact: Vector3,
  style: Style,
  random: () => number
) {
  // 長く伸ばす向きには、種点も広く散らす
  const spreadY = Math.min(2.5, 1 / Math.sqrt(style.weight[1]));
  return Array.from({ length: count }, () => {
    const z = (random() - 0.5) * style.depth;
    if (random() < focus) {
      const radius = random() ** 2 * 1.6;
      const angle = random() * TAU;
      const x = impact.x + Math.cos(angle) * radius;
      const y = impact.y + Math.sin(angle) * radius * spreadY;
      if (inWall(x, y)) {
        return new Vector3(x, y, z);
      }
    }
    return new Vector3((random() - 0.5) * WIDTH, random() * HEIGHT, z);
  });
}

/** 当たった場所を中心に、放射状の線と輪の上へ種点を並べる。 */
function radialSeeds(
  count: number,
  focus: number,
  impact: Vector3,
  random: () => number
) {
  const rings = Math.max(2, Math.round(Math.sqrt(count) * 0.8));
  for (let spokes = 4; ; spokes++) {
    const seeds: Vector3[] = [new Vector3(impact.x, impact.y, 0)];
    const lean = Array.from({ length: spokes }, () => (random() - 0.5) * 0.7);
    for (let ring = 1; ring <= rings; ring++) {
      const radius = 0.1 + 2.6 * (ring / rings) ** (1 + focus * 1.4);
      for (const [spoke, offset] of lean.entries()) {
        const angle = ((spoke + offset) / spokes) * TAU;
        const reach = radius * (0.9 + random() * 0.2);
        const x = impact.x + Math.cos(angle) * reach;
        const y = impact.y + Math.sin(angle) * reach;
        if (inWall(x, y)) {
          seeds.push(new Vector3(x, y, 0));
        }
      }
    }
    if (seeds.length >= count || spokes > count) {
      return seeds.slice(0, count);
    }
  }
}

/** 種点を、縦横の間隔をそろえて並べる。 */
function gridSeeds(count: number) {
  const columns = Math.max(1, Math.round(Math.sqrt((count * WIDTH) / HEIGHT)));
  const rows = Math.max(1, Math.round(count / columns));
  return Array.from(
    { length: columns * rows },
    (_, index) =>
      new Vector3(
        (((index % columns) + 0.5) / columns - 0.5) * WIDTH,
        ((Math.floor(index / columns) + 0.5) / rows) * HEIGHT,
        0
      )
  );
}

const arm = new Vector3();
const contact = new Vector3();
const impulse = new Vector3();
const torque = new Vector3();

/** 重心から arm だけ離れた点に力積（÷ 質量）を加える。 */
function push(piece: Piece, force: Vector3) {
  piece.velocity.add(force);
  torque.crossVectors(arm, force);
  piece.spin.addScaledVector(torque, 1 / piece.gyration);
}

/** 床より下に出た頂点を押し返し、すべりを摩擦で止める。床に触れていれば true。 */
function hitFloor(piece: Piece) {
  const { mesh, gyration } = piece;
  let lowest = 0;
  for (const vertex of piece.vertices) {
    arm.subVectors(vertex, piece.center).applyQuaternion(mesh.quaternion);
    const height = mesh.position.y + arm.y;
    if (height >= 0) {
      continue;
    }
    lowest = Math.min(lowest, height);
    contact.crossVectors(piece.spin, arm).add(piece.velocity);
    if (contact.y >= 0) {
      continue;
    }
    const bounce = contact.y < -1 ? 0.2 : 0;
    const lift =
      (-(1 + bounce) * contact.y) / (1 + (arm.x ** 2 + arm.z ** 2) / gyration);
    push(piece, impulse.set(0, lift, 0));
    const slide = Math.hypot(contact.x, contact.z);
    const stop = Math.min(
      slide / (1 + arm.lengthSq() / gyration),
      FRICTION * lift
    );
    impulse.set(-contact.x, 0, -contact.z).multiplyScalar(stop / (slide || 1));
    push(piece, impulse);
  }
  mesh.position.y -= lowest;
  return lowest < 0;
}

const turn = new Quaternion();
const axis = new Vector3();

/** 落ちた破片を 1 刻み進める。 */
function advance(piece: Piece) {
  piece.velocity.y -= GRAVITY * STEP;
  piece.mesh.position.addScaledVector(piece.velocity, STEP);
  const speed = piece.spin.length();
  if (speed > 1e-6) {
    turn.setFromAxisAngle(
      axis.copy(piece.spin).divideScalar(speed),
      speed * STEP
    );
    piece.mesh.quaternion.premultiply(turn).normalize();
  }
  if (!hitFloor(piece)) {
    piece.still = 0;
    return;
  }
  piece.spin.multiplyScalar(0.985);
  const energy = piece.velocity.lengthSq() + speed ** 2 * piece.gyration;
  piece.still = energy < 0.01 ? piece.still + STEP : 0;
}

/** 当たった瞬間に飛び散る細かい粉。 */
function chipBurst(root: Group) {
  const cloud = pointCloud(CHIPS, { size: 5 });
  cloud.sizes.fill(0);
  cloud.commit();
  root.add(cloud);
  const velocities = Array.from({ length: CHIPS }, () => new Vector3());
  const position = new Vector3();
  return {
    fire(
      at: Vector3,
      color: ColorRepresentation,
      away: number,
      power: number,
      random: () => number
    ) {
      const { r, g, b } = new Color(color);
      for (const [index, velocity] of velocities.entries()) {
        at.toArray(cloud.positions, index * 3);
        cloud.colors.set([r, g, b], index * 3);
        cloud.sizes[index] = 0.5 + random();
        // 半分は手前へ、半分は奥へ飛ぶ
        const side = index % 2 === 0 ? away : -away * 0.7;
        velocity
          .set(random() - 0.5, random() * 0.7 - 0.1, side * (0.3 + random()))
          .multiplyScalar(0.6 + power * 0.45);
      }
    },
    advance() {
      for (const [index, velocity] of velocities.entries()) {
        if ((cloud.sizes[index] ?? 0) <= 0) {
          continue;
        }
        velocity.y -= GRAVITY * STEP;
        position
          .fromArray(cloud.positions, index * 3)
          .addScaledVector(velocity, STEP)
          .toArray(cloud.positions, index * 3);
        if (position.y < 0) {
          cloud.sizes[index] = 0;
        }
      }
      cloud.commit();
    },
    clear() {
      cloud.sizes.fill(0);
      cloud.commit();
    },
  };
}

/** 四方の枠。 */
function frame() {
  const group = new Group();
  const material = new MeshStandardMaterial({
    color: "#4b4f55",
    roughness: 0.5,
    metalness: 0.6,
  });
  const bars: [Vec3, Vec3][] = [
    [
      [0.1, HEIGHT + 0.1, 0.14],
      [-WIDTH / 2 - 0.05, (HEIGHT + 0.1) / 2, 0],
    ],
    [
      [0.1, HEIGHT + 0.1, 0.14],
      [WIDTH / 2 + 0.05, (HEIGHT + 0.1) / 2, 0],
    ],
    [
      [WIDTH, 0.1, 0.14],
      [0, HEIGHT + 0.05, 0],
    ],
    [
      [WIDTH, 0.05, 0.14],
      [0, 0.025, 0],
    ],
  ];
  for (const [size, place] of bars) {
    const bar = new Mesh(new BoxGeometry(...size), material);
    bar.position.set(...place);
    bar.castShadow = true;
    group.add(bar);
  }
  return group;
}

const CAPTIONS: Record<string, string> = {
  stone:
    "当たった場所の近くほど細かく割れて飛ぶ。衝撃がつなぎ目の強さに届かない外側は残り、支えを失った破片は落ちる。",
  glass:
    "当たった場所を中心に、放射状の線と輪に沿って種点を並べた。枠につながった破片だけが残る。",
  wood: "縦の距離を 1/6 に数えて「いちばん近い種点」を決めると、破片が縦に長くなり、木が裂けたように見える。",
  grid: "種点を等間隔に並べると、どの破片も同じ大きさの四角になり、割れたようには見えない。",
};

/** リットルの表示。小さい値だけ小数を付ける。 */
const liters = (value: number) => value.toFixed(value < 10 ? 1 : 0);

export const demo: DemoModule = {
  alt: "壁を撃つと、当たった場所の周りが砕けて穴が開くボロノイ破砕のデモ。壁の中にばらまいた種点のうち、いちばん近い種点が同じ場所を 1 つの破片として切り分ける。石、ガラス、木で種点の置き方を変えてあり、石は当たった場所ほど細かく、ガラスは放射状に、木は縦に長く割れる。続けて撃つと残った破片がさらに割れ、床や枠とのつながりを失った破片は落ちる。",
  camera: { position: [2.8, 2.3, 5.1], target: [0.1, 1.2, -0.3], fov: 42 },
  controls: [
    { type: "button", key: "shoot", label: "残っている所を撃つ" },
    { type: "button", key: "restore", label: "壁を元に戻す" },
    {
      type: "select",
      key: "material",
      label: "素材（種点の置き方）",
      value: "stone",
      options: [
        { value: "stone", label: "石（当たった場所に集める）" },
        { value: "glass", label: "ガラス（放射状に並べる）" },
        { value: "wood", label: "木（縦に長く割る）" },
        { value: "grid", label: "石（等間隔に並べる）" },
      ],
    },
    {
      type: "range",
      key: "pieces",
      label: "種点の数",
      min: 6,
      max: MAX_SEEDS,
      step: 1,
      value: 50,
    },
    {
      type: "range",
      key: "focus",
      label: "当たった場所への集中",
      min: 0,
      max: 1,
      step: 0.05,
      value: 0.7,
      when: { key: "material", is: ["stone", "glass", "wood"] },
    },
    {
      type: "range",
      key: "power",
      label: "衝撃の強さ",
      min: 0,
      max: 12,
      step: 0.5,
      value: 6,
    },
    {
      type: "range",
      key: "bond",
      label: "つなぎ目の強さ",
      min: 0,
      max: 6,
      step: 0.1,
      value: 2,
      hint: "0 にすると、すべての破片が外れます。",
    },
    {
      type: "range",
      key: "explode",
      label: "割れる前の壁を分解する",
      min: 0,
      max: 1,
      step: 0.05,
      value: 0,
    },
    { type: "toggle", key: "seeds", label: "種点を表示", value: false },
    { type: "toggle", key: "slow", label: "ゆっくり再生する", value: false },
  ],
  legend: [
    { color: "#ecd6ac", label: "割れ口（切り分けた面）" },
    {
      color: palette.coral,
      label: "種点",
      when: [{ key: "seeds", is: [true] }],
    },
  ],
  hint: "壁をクリックすると、そこを撃ちます。",
  setup(context) {
    const { scene, params, camera } = context;
    const root = new Group();
    scene.add(root);
    const materials = new Map<string, MeshStandardMaterial[]>();
    for (const [kind, style] of Object.entries(STYLES)) {
      materials.set(
        kind,
        [style.outer, style.inner].map((look) =>
          context.track(
            new MeshStandardMaterial({
              ...look,
              flatShading: true,
              polygonOffset: true,
              polygonOffsetFactor: 1,
              polygonOffsetUnits: 1,
            })
          )
        )
      );
    }
    const windowFrame = frame();
    root.add(windowFrame);
    const cracks = segments([], STONE.crack, { width: 1.4, opacity: 0.6 });
    root.add(cracks);
    const seedsView = pointCloud(MAX_PIECES, {
      size: 13,
      color: palette.coral,
    });
    seedsView.shader.depthTest = false;
    seedsView.renderOrder = 2;
    root.add(seedsView);
    const flash = new Sprite(
      new SpriteMaterial({
        map: glowSprite(),
        color: "#ffca7a",
        transparent: true,
        blending: AdditiveBlending,
        depthTest: false,
      })
    );
    root.add(flash);
    const chips = chipBurst(root);

    let pieces: Piece[] = [];
    /** いま見せているもの：割れていない壁、撃った後、割れる前の分解図。 */
    let view: "intact" | "broken" | "exploded" = "intact";
    let shots = 0;
    let splitMs = 0;
    let flashAge = 1;
    const impact = new Vector3(-0.35, 1.45, 0);
    const aimed = new Vector3();
    const step = fixedStep(STEP, 8);

    const kind = () => String(params["material"]);
    const look = () => STYLES[kind()] ?? STONE;

    const remove = (piece: Piece) => {
      root.remove(piece.mesh);
      piece.mesh.geometry.dispose();
    };

    const makePiece = (seed: Vector3, solid: Solid): Piece => {
      const vertices = solidVertices(solid);
      const { volume, center } = solidMass(solid, vertices);
      const mesh = new Mesh(
        solidGeometry(solid, center),
        materials.get(kind()) ?? []
      );
      mesh.position.copy(center);
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      root.add(mesh);
      let size = 0;
      for (const vertex of vertices) {
        size += vertex.distanceToSquared(center) / vertices.length;
      }
      return {
        seed,
        solid,
        vertices,
        mesh,
        center,
        volume,
        attached: true,
        velocity: new Vector3(),
        spin: new Vector3(),
        gyration: 0.25 * size,
        still: 0,
      };
    };

    /** 割れていない 1 枚の壁に戻す。 */
    const restore = () => {
      for (const piece of pieces) {
        remove(piece);
      }
      const { depth } = look();
      const corner = new Vector3(WIDTH / 2, HEIGHT, depth / 2);
      const wall = boxSolid(new Vector3(-corner.x, 0, -corner.z), corner);
      pieces = [makePiece(new Vector3(0, HEIGHT / 2, 0), wall)];
      view = "intact";
      shots = 0;
      windowFrame.visible = look().framed;
      chips.clear();
    };

    const makeSeeds = () => {
      const count = Number(params["pieces"]);
      const focus = Number(params["focus"]);
      const random = rng(7 + shots * 13);
      if (kind() === "grid") {
        return gridSeeds(count);
      }
      return kind() === "glass"
        ? radialSeeds(count, focus, impact, random)
        : clusteredSeeds(count, focus, impact, look(), random);
    };

    /** 種点が 2 つ以上入っている破片を、その種点ごとに切り分ける。 */
    const splitPieces = (seeds: readonly Vector3[]) => {
      const start = performance.now();
      const next: Piece[] = [];
      for (const piece of pieces) {
        const inside = piece.attached
          ? seeds.filter((seed) => insideSolid(piece.solid, seed))
          : [];
        if (inside.length < 2) {
          next.push(piece);
          continue;
        }
        remove(piece);
        for (const part of voronoiSplit(piece.solid, inside, look().weight)) {
          next.push(makePiece(part.seed, part.solid));
        }
      }
      pieces = next;
      splitMs = performance.now() - start;
    };

    const showCracks = () => {
      const standing = pieces.filter((piece) => piece.attached);
      cracks.material.color.set(look().crack);
      cracks.setPoints(standing.flatMap((piece) => surfaceEdges(piece.solid)));
    };

    /** 割れていない壁に、いまの場所を撃ったときの割れ目だけを描く。 */
    const previewCracks = () => {
      const [wall] = pieces;
      if (!wall) {
        return;
      }
      const start = performance.now();
      const parts = voronoiSplit(wall.solid, makeSeeds(), look().weight);
      splitMs = performance.now() - start;
      cracks.material.color.set(look().crack);
      cracks.setPoints(parts.flatMap((part) => surfaceEdges(part.solid)));
      for (const [index, { seed }] of parts.entries()) {
        seed.toArray(seedsView.positions, index * 3);
      }
      seedsView.geometry.setDrawRange(0, parts.length);
      seedsView.commit();
    };

    /** 衝撃がつなぎ目の強さに届いた破片を外して飛ばす。 */
    const release = (away: number, random: () => number) => {
      const power = Number(params["power"]);
      const bond = Number(params["bond"]);
      for (const piece of pieces) {
        const direction = piece.center.clone().sub(impact);
        const strength = power * Math.exp(-direction.length() / SPREAD);
        if (!piece.attached || strength < bond) {
          continue;
        }
        piece.attached = false;
        direction.normalize().multiplyScalar(0.55);
        direction.y += 0.15;
        // 手前の面にある破片の一部は、撃った側へはじけ飛ぶ
        const front = piece.center.z * away < -0.04 && random() < 0.4;
        direction.z += front ? -0.5 * away : away;
        // 小さい破片ほど速く飛ぶ
        const lightness = clamp(Math.cbrt(0.02 / piece.volume), 0.6, 1.6);
        piece.velocity
          .copy(direction.normalize())
          .multiplyScalar(0.3 + strength * lightness * 0.8);
        piece.spin
          .set(random() - 0.5, random() - 0.5, random() - 0.5)
          .multiplyScalar(2 + strength * 2.5);
      }
    };

    const anchored = (piece: Piece) =>
      piece.vertices.some(
        ({ x, y }) =>
          y < 1e-3 ||
          (look().framed &&
            (Math.abs(x) > WIDTH / 2 - 1e-3 || y > HEIGHT - 1e-3))
      );

    /** 床や枠から、くっついている破片をたどる。たどり着けない破片は落とす。 */
    const dropUnsupported = (away: number, random: () => number) => {
      const standing = pieces.filter((piece) => piece.attached);
      const held = new Set(standing.filter(anchored));
      // 調べながら増える集合を、最後まで順にたどる
      for (const piece of held) {
        for (const other of standing) {
          if (!held.has(other) && solidsTouch(piece, other)) {
            held.add(other);
          }
        }
      }
      for (const piece of standing) {
        if (!held.has(piece)) {
          piece.attached = false;
          piece.velocity.set(0, 0, 0.8 * away);
          piece.spin.set(random() - 0.5, 0, random() - 0.5);
        }
      }
    };

    /** 多すぎる破片を、床に落ちた古いものから消す。 */
    const discardOld = () => {
      let extra = pieces.length - MAX_PIECES;
      pieces = pieces.filter((piece) => {
        if (extra <= 0 || piece.attached) {
          return true;
        }
        extra--;
        remove(piece);
        return false;
      });
    };

    const shoot = (x: number, y: number) => {
      impact.set(x, y, 0);
      const seeds = makeSeeds();
      splitPieces(
        view === "broken"
          ? seeds.filter((seed) => seed.distanceTo(impact) < RESPLIT_RADIUS)
          : seeds
      );
      view = "broken";
      shots++;
      const random = rng(shots * 31);
      // 視点のある側から撃つ
      const away = camera.position.z < 0 ? 1 : -1;
      release(away, random);
      dropUnsupported(away, random);
      discardOld();
      showCracks();
      const face = new Vector3(x, y, (-away * look().depth) / 2);
      chips.fire(
        face,
        look().inner.color ?? palette.ink,
        away,
        Number(params["power"]),
        random
      );
      flash.position.copy(face);
      flashAge = 0;
    };

    const advanceAll = () => {
      for (const piece of pieces) {
        if (!piece.attached && piece.still < SETTLED) {
          advance(piece);
        }
      }
      chips.advance();
    };

    /** 壁を新しくして同じ場所を撃ち、破片が飛んでいるところまで進める。 */
    const replay = () => {
      const { x, y } = impact;
      restore();
      shoot(x, y);
      for (let count = 0; count < REPLAY_FROM / STEP; count++) {
        advanceAll();
      }
    };

    /** 壁に残っている破片のどれかを撃つ。残っていなければ、壁を新しくしてから撃つ。 */
    const shootRemaining = () => {
      const standing = pieces.filter((piece) => piece.attached);
      const random = rng(shots * 17 + 5);
      const target = standing[Math.floor(random() * standing.length)];
      if (view !== "broken" || !target) {
        const { x, y } = impact;
        restore();
        shoot(x, y);
        return;
      }
      shoot(target.center.x, target.center.y);
    };

    /** 分解して見せる。explode は離す量。 */
    const spreadPieces = (explode: number) => {
      for (const { mesh, center } of pieces) {
        mesh.position.copy(center);
        mesh.position.x += center.x * explode * 0.4;
        mesh.position.y += center.y * explode * 0.18;
        mesh.position.z += center.z * explode * 2;
      }
    };

    const showSeeds = () => {
      const visible = params["seeds"] === true;
      seedsView.visible = visible;
      if (!visible || pieces.length < 2) {
        return;
      }
      for (const [index, { seed, center, mesh }] of pieces.entries()) {
        arm
          .subVectors(seed, center)
          .applyQuaternion(mesh.quaternion)
          .add(mesh.position)
          .toArray(seedsView.positions, index * 3);
      }
      seedsView.geometry.setDrawRange(0, pieces.length);
      seedsView.commit();
    };

    const report = () => {
      const standing = pieces.filter((piece) => piece.attached).length;
      const volumes = pieces.map((piece) => piece.volume * 1000);
      context.readout(
        "壁に残る / 落ちた破片",
        view === "broken" ? `${standing} / ${pieces.length - standing}` : ""
      );
      context.readout(
        "破片の体積（最小〜最大）",
        pieces.length > 1
          ? `${liters(Math.min(...volumes))}〜${liters(Math.max(...volumes))} L`
          : ""
      );
      context.readout("切り分けの時間", `${splitMs.toFixed(1)} ms`);
    };

    const showExploded = (explode: number, changed: boolean) => {
      if (changed || view !== "exploded") {
        restore();
        splitPieces(makeSeeds());
        view = "exploded";
      }
      spreadPieces(explode);
      context.caption(
        "どの破片も、いちばん近い種点が同じ場所の集まり。隣との境目は、2 つの種点から同じ距離にある平面になる。"
      );
    };

    const showBroken = (dt: number, changed: boolean) => {
      if (changed) {
        replay();
      }
      step(params["slow"] === true ? dt * SLOW : dt, advanceAll);
      context.caption(
        pieces.some((piece) => piece.attached)
          ? (CAPTIONS[kind()] ?? "")
          : "すべての破片が外れて崩れた。つなぎ目の強さを上げると、衝撃の弱い外側が残るようになる。"
      );
    };

    /** 割れていない壁：指している場所を撃ったときの割れ目を見せる。 */
    const showIntact = (changed: boolean) => {
      const pointed = context.pointerOnPlane(
        { normal: [0, 0, 1], origin: [0, 0, look().depth / 2] },
        aimed
      );
      const near =
        pointed && Math.hypot(aimed.x - impact.x, aimed.y - impact.y);
      const aims = near !== null && near > 0.06 && inWall(aimed.x, aimed.y);
      if (aims) {
        impact.set(aimed.x, aimed.y, 0);
      }
      if (aims || changed) {
        previewCracks();
      }
      context.caption(
        "壁の線は、指している場所を撃ったときの割れ目。撃つ場所に合わせて種点を置き、切り分け方を決める。"
      );
    };

    context.onPick(
      ({ x, y }) => {
        if (!inWall(x, y)) {
          return;
        }
        if (view === "exploded") {
          context.setParam("explode", 0);
          restore();
        }
        shoot(x, y);
      },
      { normal: [0, 0, 1], origin: [0, 0, STONE.depth / 2] }
    );

    // 開いた直後は、撃ったところから見せる
    replay();
    let shown = "";
    return {
      action(key) {
        context.setParam("explode", 0);
        if (key === "shoot") {
          shootRemaining();
        } else {
          restore();
          previewCracks();
        }
      },
      update({ dt }) {
        const settings = [
          kind(),
          params["pieces"],
          params["focus"],
          params["power"],
          params["bond"],
        ].join("|");
        const changed = shown !== "" && settings !== shown;
        shown = settings;
        const explode = Number(params["explode"]);
        if (explode > 0) {
          showExploded(explode, changed);
        } else if (view === "exploded") {
          restore();
          showIntact(true);
        } else if (view === "broken") {
          showBroken(dt, changed);
        } else {
          if (changed) {
            restore();
          }
          showIntact(changed);
        }
        cracks.visible = explode === 0;
        flashAge += dt;
        flash.material.opacity = clamp(1 - flashAge / 0.14);
        flash.scale.setScalar(1.3 + flashAge * 5);
        showSeeds();
        report();
      },
    };
  },
};
