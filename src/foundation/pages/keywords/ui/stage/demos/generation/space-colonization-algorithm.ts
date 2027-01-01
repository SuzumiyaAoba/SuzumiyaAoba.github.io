import {
  BoxGeometry,
  BufferAttribute,
  BufferGeometry,
  Color,
  DoubleSide,
  DynamicDrawUsage,
  Group,
  LineBasicMaterial,
  LineSegments,
  Mesh,
  MeshStandardMaterial,
  Shape,
  ShapeGeometry,
  Vector3,
} from "three";
import { leafField, leafTint, limbField } from "../../branches";
import { createColony, pipeRadii } from "../../colony";
import { mix, palette, pointCloud, rng, smoothstep, standard } from "../../kit";
import type { DemoModule } from "../../types";

const MOST_TWIGS = 6000;
const MOST_ATTRACTORS = 4000;
const MOST_LEAVES = 9000;
const TIP_RADIUS = 0.008;
/** 開いたときに、先に進めておく回数。 */
const HEAD_START = 26;

type Range = "crown" | "cone" | "wall" | "leaf";
/** 節の長さ（m）。引き寄せる距離と消える距離は、この何倍かで決める。 */
const STEPS: Record<Range, number> = {
  crown: 0.08,
  cone: 0.075,
  wall: 0.08,
  leaf: 0.04,
};
/** 建物の、木の側の壁の位置（x）。 */
const WALL = 0.95;
/** 葉脈で使う葉の、付け根の高さと長さ。 */
const LEAF_BASE = 0.7;
const LEAF_LENGTH = 4.4;

/** 葉の付け根からの割合 t での、幅の半分。 */
const leafHalf = (t: number) => 3.5 * t ** 0.62 * (1 - t) ** 0.8;

/** 範囲の中の点を 1 つ選ぶ。外れたときは null を返す。 */
const SAMPLERS: Record<
  Range,
  (x: number, y: number, z: number) => Vector3 | null
> = {
  crown: (x, y, z) =>
    x * x + y * y + z * z < 1
      ? new Vector3(x * 1.95, 3.4 + y * 1.5, z * 1.95)
      : null,
  cone: (x, y, z) => {
    const up = (y + 1) / 2;
    const spread = 1 - up;
    return Math.hypot(x, z) < spread
      ? new Vector3(x * 1.45, 0.9 + up * 4.1, z * 1.45)
      : null;
  },
  wall: (x, y, z) => {
    const at = new Vector3(x * 2.3 - 0.3, 3.3 + y * 1.55, z * 1.95);
    const isFree = at.x < WALL - 0.25;
    return x * x + y * y + z * z < 1 && isFree ? at : null;
  },
  leaf: (x, y) => {
    const t = (y + 1) / 2;
    return Math.abs(x) * 1.6 < leafHalf(t) - 0.06
      ? new Vector3(x * 1.6, LEAF_BASE + t * LEAF_LENGTH, 0)
      : null;
  },
};
const isRange = (value: unknown): value is Range =>
  typeof value === "string" && value in SAMPLERS;

function scatter(range: Range, count: number, random: () => number) {
  const points: Vector3[] = [];
  while (points.length < count) {
    const roll = () => random() * 2 - 1;
    const point = SAMPLERS[range](roll(), roll(), roll());
    if (point) {
      points.push(point);
    }
  }
  return points;
}

/** 木の隣に建つ、窓のある建物。 */
function building() {
  const group = new Group();
  const [width, height, depth] = [2.5, 4.4, 3.6];
  const body = new Mesh(
    new BoxGeometry(width, height, depth),
    standard("#8d867b", { roughness: 0.95 })
  );
  body.position.set(WALL + width / 2, height / 2, 0);
  body.castShadow = true;
  body.receiveShadow = true;
  const roof = new Mesh(
    new BoxGeometry(width + 0.16, 0.12, depth + 0.16),
    standard("#5c5750", { roughness: 0.95 })
  );
  roof.position.set(WALL + width / 2, height + 0.06, 0);
  roof.castShadow = true;
  group.add(body, roof);
  const pane = new BoxGeometry(0.04, 0.62, 0.42);
  const glass = standard("#2b3640", { roughness: 0.25, metalness: 0.3 });
  for (const y of [0.95, 2.2, 3.45]) {
    for (const offset of [-1, 0, 1]) {
      const side = new Mesh(pane, glass);
      side.position.set(WALL, y, offset * 1.1);
      const front = new Mesh(pane, glass);
      front.rotation.y = Math.PI / 2;
      front.position.set(WALL + width / 2 + offset * 0.75, y, depth / 2);
      group.add(side, front);
    }
  }
  return group;
}

/** 葉脈の下に敷く、葉の面。 */
function blade() {
  const outline = new Shape();
  const samples = 40;
  outline.moveTo(0, LEAF_BASE);
  for (const side of [1, -1]) {
    for (let n = 0; n <= samples; n++) {
      const t = side > 0 ? n / samples : 1 - n / samples;
      outline.lineTo(side * leafHalf(t), LEAF_BASE + t * LEAF_LENGTH);
    }
  }
  const mesh = new Mesh(
    new ShapeGeometry(outline),
    new MeshStandardMaterial({
      color: "#4a7f38",
      roughness: 0.75,
      side: DoubleSide,
    })
  );
  mesh.position.z = -0.03;
  mesh.castShadow = true;
  return mesh;
}

/** 誘引点から、それが引っぱっている節への細い線。 */
function pullLines() {
  const positions = new BufferAttribute(
    new Float32Array(MOST_ATTRACTORS * 6),
    3
  ).setUsage(DynamicDrawUsage);
  const geometry = new BufferGeometry();
  geometry.setAttribute("position", positions);
  const lines = new LineSegments(
    geometry,
    new LineBasicMaterial({
      color: palette.amber,
      transparent: true,
      opacity: 0.32,
    })
  );
  lines.frustumCulled = false;
  return { lines, positions, geometry };
}

export const demo: DemoModule = {
  alt: "空間に散らばった黄色の誘引点へ向かって、枝が少しずつ伸びて木になるデモ。誘引点はいちばん近い節だけを引っぱり、節は引っぱられる向きの平均へ伸びる。枝が近づいた誘引点は消える。誘引点を置く範囲を変えると、丸い樹冠、円錐形の針葉樹、建物を避けて育つ木、葉脈になる。",
  camera: {
    position: [0, 3.3, 10.6],
    target: [0, 2.62, 0],
    fov: 36,
    autoRotate: 5,
  },
  controls: [
    {
      type: "select",
      key: "range",
      label: "誘引点を置く範囲",
      value: "crown",
      options: [
        { value: "crown", label: "丸い樹冠" },
        { value: "cone", label: "円錐（針葉樹）" },
        { value: "wall", label: "建物のそば" },
        { value: "leaf", label: "平たい葉（葉脈）" },
      ],
    },
    {
      type: "range",
      key: "count",
      label: "誘引点の数",
      min: 100,
      max: MOST_ATTRACTORS,
      step: 100,
      value: 2000,
    },
    {
      type: "range",
      key: "influence",
      label: "引き寄せる距離",
      min: 4,
      max: 40,
      step: 1,
      value: 17,
      format: (value) => `節の ${value} 倍`,
    },
    {
      type: "range",
      key: "kill",
      label: "消える距離",
      min: 1.5,
      max: 12,
      step: 0.5,
      value: 2,
      format: (value) => `節の ${value.toFixed(1)} 倍`,
    },
    {
      type: "range",
      key: "exponent",
      label: "太さの指数 n",
      min: 1.8,
      max: 3.2,
      step: 0.1,
      value: 2.2,
    },
    {
      type: "range",
      key: "speed",
      label: "1 秒に伸ばす回数",
      min: 2,
      max: 60,
      step: 1,
      value: 10,
    },
    {
      type: "toggle",
      key: "pulls",
      label: "引っぱる相手を線で示す",
      value: true,
    },
    { type: "toggle", key: "auto", label: "続けて育てる", value: true },
    { type: "button", key: "step", label: "1 回だけ伸ばす" },
    { type: "button", key: "reseed", label: "別の誘引点で育てる" },
  ],
  legend: [
    { color: palette.amber, label: "誘引点（まだ枝が届いていない）" },
    { color: palette.lime, label: "いま伸びた節" },
  ],
  setup(context) {
    const { scene, params } = context;
    const limbs = limbField(
      MOST_TWIGS,
      new MeshStandardMaterial({ roughness: 0.85 })
    );
    const leaves = leafField(MOST_LEAVES, "#ffffff");
    const dots = pointCloud(MOST_ATTRACTORS, { size: 6, color: palette.amber });
    const pulls = pullLines();
    const house = building();
    const lamina = blade();
    scene.add(limbs, leaves, dots, pulls.lines, house, lamina);

    let seed = 5;
    let range: Range = isRange(params["range"]) ? params["range"] : "crown";
    let colony = createColony({
      attractors: [],
      root: new Vector3(),
      step: STEPS[range],
      most: MOST_TWIGS,
    });
    let times = 0;
    let fresh = 0;
    let isDone = false;
    const isGrowing = () => !isDone;
    let budget = 0;
    /** 育ち終わってから開いた葉の割合。 */
    let sprouted = 0;
    let leafCount = 0;

    const influence = () => Number(params["influence"]) * STEPS[range];
    const kill = () => Number(params["kill"]) * STEPS[range];

    const growOnce = () => {
      const grown = colony.grow(influence(), kill());
      isDone = grown === 0;
      fresh = grown;
      times += isDone ? 0 : 1;
    };

    const restart = () => {
      colony = createColony({
        attractors: scatter(range, Number(params["count"]), rng(seed)),
        root: new Vector3(0, range === "leaf" ? 0.15 : 0, 0),
        step: STEPS[range],
        most: MOST_TWIGS,
      });
      colony.raise(influence(), range === "leaf" ? 1.4 : 3.4);
      times = 0;
      fresh = 0;
      budget = 0;
      sprouted = 0;
      leafCount = 0;
      leaves.count = 0;
      isDone = false;
    };

    const start = new Vector3();
    const end = new Vector3();
    /** 節を親との中間へ寄せて描く。枝分かれの角度が小さくなり、枝がなめらかになる。 */
    const eased = (index: number, out: Vector3) => {
      const twig = colony.twigs[index];
      const parent = colony.twigs[twig?.parent ?? -1];
      if (twig) {
        out.copy(twig.at);
      }
      return twig && parent ? out.lerp(parent.at, 0.5) : out;
    };

    const drawLimbs = () => {
      const { twigs } = colony;
      const radii = pipeRadii(twigs, TIP_RADIUS, Number(params["exponent"]));
      const isVein = range === "leaf";
      const bark = new Color(isVein ? "#c9dc94" : "#6e5138");
      const thin = new Color(isVein ? "#a9c777" : "#857a4c");
      const now = new Color(palette.lime);
      const color = new Color();
      const firstFresh = isDone ? twigs.length : twigs.length - fresh;
      for (const [index, { parent }] of twigs.entries()) {
        if (parent < 0) {
          continue;
        }
        const radius = radii[index] ?? 0;
        const share = smoothstep(TIP_RADIUS, TIP_RADIUS * 4, radius);
        color.copy(thin).lerp(bark, share);
        limbs.set(index - 1, {
          from: eased(parent, start),
          to: eased(index, end),
          fromRadius: mix(radii[parent] ?? radius, radius, 0.5),
          toRadius: radius,
          color: index >= firstFresh ? now : color,
        });
      }
      limbs.commit();
      limbs.show(twigs.length - 1);
    };

    const drawAttractors = () => {
      let count = 0;
      let lines = 0;
      const showsPulls = params["pulls"] === true && !isDone;
      colony.eachAttractor(influence(), ([x, y, z], twig) => {
        dots.positions.set([x, y, z], count * 3);
        count++;
        if (twig && showsPulls) {
          pulls.positions.setXYZ(lines * 2, x, y, z);
          pulls.positions.setXYZ(
            lines * 2 + 1,
            twig.at.x,
            twig.at.y,
            twig.at.z
          );
          lines++;
        }
      });
      dots.geometry.setDrawRange(0, count);
      dots.commit();
      pulls.positions.needsUpdate = true;
      pulls.geometry.setDrawRange(0, lines * 2);
    };

    /** 枝先に 3 枚ずつ、細い枝にところどころ、葉を付ける。 */
    const placeLeaves = () => {
      const { twigs } = colony;
      const random = rng(seed * 17 + 3);
      const radii = pipeRadii(twigs, 1, 2);
      const color = new Color();
      const along = new Vector3();
      const face = new Vector3();
      leafCount = 0;
      for (const [index, { parent, children }] of twigs.entries()) {
        const isTip = children.length === 0;
        const isThin = (radii[index] ?? 9) < 1.8 && random() < 0.45;
        const wanted = isTip ? 3 : Number(isThin);
        for (let n = 0; n < wanted && leafCount < MOST_LEAVES; n++) {
          eased(index, end);
          eased(Math.max(0, parent), start);
          along.copy(end).sub(start).normalize();
          along.x += (random() - 0.5) * 2.2;
          along.y += (random() - 0.5) * 2.2;
          along.z += (random() - 0.5) * 2.2;
          face.set(random() - 0.5, 1, random() * 0.6 + 0.2);
          leaves.put(leafCount, {
            at: end,
            along,
            face,
            length: 0.13 + random() * 0.08,
            color: leafTint(random, color),
          });
          leafCount++;
        }
      }
      leaves.commit();
    };

    const draw = () => {
      drawLimbs();
      drawAttractors();
    };

    const settle = () => {
      if (isDone && range !== "leaf" && leafCount === 0) {
        placeLeaves();
      }
      draw();
    };

    const describe = () => {
      if (!isDone) {
        return "誘引点は、いちばん近い節を 1 つだけ引っぱる。節は引っぱられる向きの平均へ伸び、枝が近づいた誘引点は消える。";
      }
      if (colony.remaining() > Number(params["count"]) * 0.3) {
        return "引き寄せる距離の中に誘引点がなくなり、枝がそれ以上伸びられない。距離を長くするか、誘引点を増やすと広がる。";
      }
      const done: Record<Range, string> = {
        crown:
          "伸ばせる節がなくなり、成長が止まった。枝どうしが誘引点を取り合うので、重ならずに樹冠のすみずみへ行きわたる。",
        cone: "範囲を円錐にすると、まん中の幹が上まで通り、横枝は下ほど長くなる。規則は丸い樹冠のときと同じ。",
        wall: "壁の近くと建物の中には、誘引点を置いていない。枝は壁に当たる前に止まり、反対側へ広く伸びる。",
        leaf: "平たい範囲に誘引点を置くと、同じ規則で葉脈になる。太い脈から細い脈が分かれ、葉のすみまで届く。",
      };
      return done[range];
    };

    const frameView = () => {
      const isFlat = range === "leaf";
      context.setAutoRotate(!isFlat);
      context.setView([0, isFlat ? 2.8 : 3.3, 10.6], [0, 2.62, 0]);
      house.visible = range === "wall";
      lamina.visible = isFlat;
    };

    frameView();
    restart();
    for (let n = 0; n < HEAD_START; n++) {
      growOnce();
    }
    draw();

    return {
      action(key) {
        if (key === "reseed") {
          seed++;
          restart();
        } else {
          context.setParam("auto", false);
          if (isDone) {
            restart();
          }
          growOnce();
        }
        settle();
      },
      change(key) {
        const chosen = params["range"];
        if (key === "range" && isRange(chosen)) {
          range = chosen;
          frameView();
        }
        // 消える距離は、引き寄せる距離より短くしておく
        const reach = Number(params["influence"]);
        const near = Number(params["kill"]);
        if (near > reach * 0.75) {
          if (key === "kill") {
            context.setParam("influence", Math.ceil(near / 0.75));
          } else {
            context.setParam("kill", Math.floor(reach * 1.5) / 2);
          }
        }
        if (["range", "count", "influence", "kill"].includes(key)) {
          restart();
        }
        settle();
      },
      update({ dt }) {
        if (params["auto"] === true && !isDone) {
          budget += dt * Number(params["speed"]);
          const isDue = budget >= 1;
          for (; budget >= 1 && isGrowing(); budget--) {
            growOnce();
          }
          if (isDue) {
            settle();
          }
        }
        if (isDone && sprouted < 1) {
          sprouted = Math.min(1, sprouted + dt / 1.4);
          leaves.count = Math.floor(leafCount * sprouted);
        }
        const tips = colony.twigs.filter(
          ({ children }) => children.length === 0
        ).length;
        context.readout("伸ばした回数", `${times} 回`);
        context.readout("枝の節", colony.twigs.length.toLocaleString());
        context.readout("枝先", tips.toLocaleString());
        context.readout("残りの誘引点", colony.remaining().toLocaleString());
        context.caption(describe());
      },
    };
  },
};
