import {
  BoxGeometry,
  Group,
  Mesh,
  MeshStandardMaterial,
  OctahedronGeometry,
  Vector3,
} from "three";
import type { Object3D } from "three";
import { flagstones } from "../../flagstones";
import { floorRect, mix, palette, segments, standard } from "../../kit";
import { mannequin } from "../../mannequin";
import { treasureChest } from "../../treasure-chest";
import { hudGraph } from "../../widgets";
import type { DemoModule } from "../../types";

/** 足場が動く範囲（m）。 */
const LANE = { from: -3.4, to: 1, z: 1.55 };
const PLATFORM = { width: 1.2, height: 0.18, depth: 1 };
/** ふたが開ききる角度（ラジアン）。 */
const LID_OPEN = 1.9;
const CHEST_AT = [-2.2, 0.22, -1.3] as const;
const CHEST_SCALE = 1.3;
const CARD_AT = [2.3, 1.5, -1.3] as const;
const CARD = { width: 1.25, height: 1.75 };

const c1 = 1.70158;
const c3 = c1 + 1;
const bounceOut = (t: number) => {
  const n1 = 7.5625;
  const d1 = 2.75;
  if (t < 1 / d1) {
    return n1 * t * t;
  }
  if (t < 2 / d1) {
    const x = t - 1.5 / d1;
    return n1 * x * x + 0.75;
  }
  if (t < 2.5 / d1) {
    const x = t - 2.25 / d1;
    return n1 * x * x + 0.9375;
  }
  const x = t - 2.625 / d1;
  return n1 * x * x + 0.984375;
};

/** easings.net と同じ定義。 */
const easings = {
  linear: (t: number) => t,
  inOutCubic: (t: number) => (t < 0.5 ? 4 * t ** 3 : 1 - (-2 * t + 2) ** 3 / 2),
  outBack: (t: number) => 1 + c3 * (t - 1) ** 3 + c1 * (t - 1) ** 2,
  outBounce: bounceOut,
  outElastic: (t: number) =>
    t === 0 || t === 1
      ? t
      : 2 ** (-10 * t) * Math.sin((t * 10 - 0.75) * ((2 * Math.PI) / 3)) + 1,
  inBack: (t: number) => c3 * t ** 3 - c1 * t ** 2,
} as const;
type EasingKey = keyof typeof easings;
const isEasing = (value: unknown): value is EasingKey =>
  typeof value === "string" && Object.hasOwn(easings, value);

const captions: Record<EasingKey, string> = {
  linear: "Linear：等速で動く。動き出しと止まり方が急なので、機械的に見える。",
  inOutCubic:
    "InOut Cubic：ゆっくり動き出し、ゆっくり止まる。足場やカメラの移動、画面の切り替えに向く。",
  outBack:
    "Out Back：目標を少し行き過ぎてから戻る。カードや UI のポップアップに勢いが出る。",
  outBounce:
    "Out Bounce：着地して何度か跳ねる。落ちてくるアイテムや、勢いよく閉まる扉に向く。",
  outElastic:
    "Out Elastic：ばねのように振動しながら収まる。目立たせたい通知やアイコンに向く。",
  inBack:
    "In Back：動き出す前に、少し逆へ引く。攻撃や跳躍の前の溜め（予備動作）になる。",
};

/** 比較用に、線形の動きを見せる半透明の写し。 */
function ghostly<T extends Object3D>(object: T) {
  const veil = new MeshStandardMaterial({
    color: palette.ink,
    transparent: true,
    opacity: 0.2,
    roughness: 0.8,
  });
  object.traverse((child) => {
    if (child instanceof Mesh) {
      child.material = veil;
      child.castShadow = false;
      child.receiveShadow = false;
    }
  });
  return object;
}

/** 溝の上を動く足場と、それに乗った人。 */
function ferry() {
  const { width, height, depth } = PLATFORM;
  const slab = new Mesh(
    new BoxGeometry(width, height, depth).translate(0, height / 2 + 0.04, 0),
    standard("#6f8d8a", { roughness: 0.6 })
  );
  const trim = new Mesh(
    new BoxGeometry(width + 0.03, 0.05, depth + 0.03).translate(
      0,
      height + 0.02,
      0
    ),
    standard(palette.cyan, { roughness: 0.4 })
  );
  slab.castShadow = true;
  const man = mannequin({ accent: palette.cyan });
  man.root.position.y = height + 0.045;
  man.root.rotation.y = 0.9;
  const group = new Group().add(slab, trim, man.root);
  group.position.z = LANE.z;
  return group;
}

const board = (w: number, h: number, d: number, color: string) =>
  new Mesh(new BoxGeometry(w, h, d), standard(color, { roughness: 0.5 }));

/** 手に入れたアイテムのカード。 */
function itemCard() {
  const { width, height } = CARD;
  const frame = board(width, height, 0.06, "#c9a14e");
  const face = board(width - 0.12, height - 0.12, 0.08, "#2f4156");
  const picture = board(width - 0.3, height * 0.5, 0.09, "#48617d");
  picture.position.y = height * 0.16;
  const gem = new Mesh(
    new OctahedronGeometry(0.27),
    standard("#b69cf0", { roughness: 0.2, emissive: 0.25 })
  );
  gem.position.set(0, height * 0.16, 0.12);
  gem.scale.set(0.9, 1.15, 0.5);
  const lines = [0.8, 0.55].map((share, index) => {
    const line = board((width - 0.3) * share, 0.09, 0.09, "#d9d2c3");
    line.position.set(0, -height * (0.2 + index * 0.12), 0);
    return line;
  });
  const group = new Group().add(frame, face, picture, gem, ...lines);
  frame.castShadow = true;
  group.position.set(...CARD_AT);
  return group;
}

/** 止まる位置と大きさの目印。行き過ぎた量は、この枠とのずれで分かる。 */
function goalMarks() {
  const x = PLATFORM.width / 2 + 0.05;
  const z = PLATFORM.depth / 2 + 0.05;
  const spots = [LANE.from, LANE.to].flatMap((at) =>
    floorRect(
      { left: at - x, right: at + x, back: LANE.z - z, front: LANE.z + z },
      0.015
    )
  );
  const [cardX, cardY, cardZ] = CARD_AT;
  const w = CARD.width / 2 + 0.03;
  const h = CARD.height / 2 + 0.03;
  const corners = [
    [-w, -h],
    [w, -h],
    [w, h],
    [-w, h],
  ].map(([dx = 0, dy = 0]) => new Vector3(cardX + dx, cardY + dy, cardZ));
  const outline = corners.flatMap((corner, index) => [
    corner,
    corners[(index + 1) % corners.length] ?? corner,
  ]);
  return segments([...spots, ...outline], palette.ink, {
    width: 1.6,
    opacity: 0.75,
  });
}

export const demo: DemoModule = {
  alt: "同じ時間で同じ量だけ動かしても、イージングの種類によって手触りが変わるデモ。人を乗せて動く足場、宝箱のふた、拡大して現れるアイテムのカードに同じイージングがかかり、半透明の写しは線形のまま動く。",
  camera: { position: [0.2, 4, 7.9], target: [-0.05, 0.95, 0] },
  studio: { floor: false },
  controls: [
    {
      type: "select",
      key: "easing",
      label: "イージング",
      value: "outBack",
      options: [
        { value: "linear", label: "Linear" },
        { value: "inOutCubic", label: "InOut Cubic" },
        { value: "outBack", label: "Out Back" },
        { value: "inBack", label: "In Back" },
        { value: "outBounce", label: "Out Bounce" },
        { value: "outElastic", label: "Out Elastic" },
      ],
    },
    {
      type: "range",
      key: "duration",
      label: "所要時間",
      min: 0.3,
      max: 2.5,
      step: 0.05,
      value: 1,
      format: (value) => `${value.toFixed(2)} 秒`,
    },
    {
      type: "toggle",
      key: "ghost",
      label: "線形の動き（半透明）を重ねる",
      value: true,
    },
  ],
  legend: [
    { color: palette.cyan, label: "イージングあり" },
    {
      color: palette.muted,
      label: "線形（半透明の写し）",
      when: [{ key: "ghost", is: [true] }],
    },
    { color: palette.ink, label: "止まる位置と大きさ" },
  ],
  setup(context) {
    const { scene, params } = context;
    const platform = ferry();
    const chest = treasureChest();
    chest.position.set(...CHEST_AT);
    chest.scale.setScalar(CHEST_SCALE);
    const card = itemCard();
    const dais = [CHEST_AT[0], CARD_AT[0]].map((x) => {
      const step = new Mesh(
        new BoxGeometry(2, 0.22, 1.3),
        standard("#7b756c", { roughness: 0.9 })
      );
      step.position.set(x, 0.11, -1.3);
      step.castShadow = true;
      step.receiveShadow = true;
      return step;
    });
    const groove = new Mesh(
      new BoxGeometry(LANE.to - LANE.from + 1.6, 0.01, 0.34),
      standard("#2b2825", { roughness: 1 })
    );
    groove.position.set((LANE.from + LANE.to) / 2, 0.004, LANE.z);
    scene.add(
      flagstones(11.4, 6.6),
      groove,
      ...dais,
      goalMarks(),
      platform,
      chest,
      card
    );

    const ghostPlatform = ghostly(ferry());
    const ghostHinge = new Group();
    ghostHinge.position.copy(chest.hinge.position);
    ghostHinge.add(ghostly(new Mesh(chest.lid.geometry)));
    chest.add(ghostHinge);
    const ghostCard = ghostly(
      new Mesh(new BoxGeometry(CARD.width, CARD.height, 0.05))
    );
    ghostCard.position.set(...CARD_AT);
    scene.add(ghostPlatform, ghostCard);

    for (const [text, x, y, z] of [
      ["位置", LANE.from - 0.75, 0.45, LANE.z - 0.35],
      ["回転", CHEST_AT[0], 2.1, CHEST_AT[2]],
      ["拡大", CARD_AT[0], 2.75, CARD_AT[2]],
    ] as const) {
      const label = context.label(text);
      label.position.set(x, y, z);
      scene.add(label);
    }

    const graph = hudGraph(context, {
      title: "",
      min: -0.4,
      max: 1.4,
      xLabel: "t",
    });
    let current: EasingKey | undefined;
    let clock = 0;

    return {
      update({ dt }) {
        const key = isEasing(params["easing"]) ? params["easing"] : "outBack";
        if (key !== current) {
          current = key;
          clock = 0;
          graph.setTitle(`${key} の値`);
          const line = {
            fn: easings.linear,
            color: palette.muted,
            label: "linear",
            dashed: true,
          };
          const curve = { fn: easings[key], color: palette.cyan, label: key };
          graph.setSeries(key === "linear" ? [curve] : [curve, line]);
        }
        const duration = Number(params["duration"]);
        clock += dt;
        const cycle = duration + 1.1;
        const local = clock % cycle;
        const t = Math.min(1, local / duration);
        const eased = easings[key](t);

        platform.position.x = mix(LANE.from, LANE.to, eased);
        ghostPlatform.position.x = mix(LANE.from, LANE.to, t);
        // ふたの角度とカードの大きさは、負の値にはしない
        chest.open(Math.max(0, eased) * LID_OPEN);
        ghostHinge.rotation.x = -t * LID_OPEN;
        card.scale.setScalar(Math.max(0.001, eased));
        ghostCard.scale.setScalar(Math.max(0.001, t));
        const hasGhost = params["ghost"] === true && key !== "linear";
        for (const ghost of [ghostPlatform, ghostHinge, ghostCard]) {
          ghost.visible = hasGhost;
        }
        graph.setMarker(t);

        context.readout("経過 t", t.toFixed(2));
        context.readout("イージング後", eased.toFixed(3));
        context.caption(captions[key]);
      },
    };
  },
};
