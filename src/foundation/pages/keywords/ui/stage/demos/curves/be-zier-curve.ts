import { CylinderGeometry, Group, Mesh, Vector3 } from "three";
import { plantField } from "../../flora";
import {
  marker,
  palette,
  polyline,
  rng,
  segments,
  standard,
  TAU,
  trail,
} from "../../kit";
import { meadow } from "../../meadow";
import { slime } from "../../slime";
import { handle } from "../../widgets";
import type { DemoModule } from "../../types";

const SAMPLES = 90;
/** スライムの中心から足元までの高さ（m）。柱の上の面は、端の制御点よりこれだけ低い。 */
const FOOT = 0.27;
/** 札を制御点から見て置く向き（m）。跳ぶスライムや曲線と重ねない。 */
const LABEL_SIDES = [
  [-0.55, 0, 0],
  [-0.45, 0.15, 0],
  [0.45, 0.15, 0],
  [0.55, 0, 0],
];
const levelColors = [palette.muted, palette.sky, palette.violet, palette.amber];

/** De Casteljau のアルゴリズム。各段の点列を返す（最後の段が曲線上の点）。 */
function deCasteljau(points: readonly Vector3[], t: number) {
  const levels: Vector3[][] = [points.map((point) => point.clone())];
  let current = levels[0] ?? [];
  while (current.length > 1) {
    const next: Vector3[] = [];
    for (let index = 0; index < current.length - 1; index++) {
      const a = current[index];
      const b = current[index + 1];
      if (a && b) {
        next.push(a.clone().lerp(b, t));
      }
    }
    levels.push(next);
    current = next;
  }
  return levels;
}

/** 高さを変えられる石の柱。setTop で上の面の高さを決める。 */
function pillar() {
  const stone = standard("#a59b8a", { roughness: 0.92 });
  const shaft = new Mesh(new CylinderGeometry(0.4, 0.46, 1, 12), stone);
  const cap = new Mesh(new CylinderGeometry(0.5, 0.46, 0.12, 12), stone);
  for (const mesh of [shaft, cap]) {
    mesh.castShadow = true;
    mesh.receiveShadow = true;
  }
  const setTop = (x: number, top: number) => {
    const height = Math.max(0.02, top - 0.12);
    shaft.scale.y = height;
    shaft.position.set(x, height / 2, 0);
    cap.position.set(x, top - 0.06, 0);
  };
  return Object.assign(new Group().add(shaft, cap), { setTop });
}

/** 柱の後ろの木立と岩。 */
function backdrop() {
  const random = rng(7);
  const conifers = plantField("conifer", 8);
  const trees = plantField("broadleaf", 8);
  const rocks = plantField("rock", 6);
  const at = new Vector3();
  for (const x of [-5.2, -4.3, -2.4, -1.2, 0.4, 2.2, 4.4, 5.3]) {
    const field = random() < 0.5 ? conifers : trees;
    at.set(x + random() * 0.4, 0, -2.1 - random() * 0.5);
    field.plant(at, 1.1 + random() * 0.7, random() * TAU);
  }
  for (const [x, z] of [
    [-1.6, 1.4],
    [1.9, 1.7],
    [5, 0.9],
  ] as const) {
    rocks.plant(at.set(x, 0, z), 0.25 + random() * 0.15, random() * TAU);
  }
  const fields = [conifers, trees, rocks];
  for (const field of fields) {
    field.commit();
  }
  return fields;
}

export const demo: DemoModule = {
  alt: "石の柱から柱へスライムが跳び移る軌道を、ベジェ曲線で描くデモ。制御点をドラッグすると軌道が変わり、制御点の間を同じ比率で分割していく De Casteljau の作図が色分けされた線で表示される。",
  camera: { position: [0.5, 3.4, 9.2], target: [0, 2.15, 0] },
  studio: { floor: false },
  controls: [
    {
      type: "select",
      key: "degree",
      label: "次数",
      value: "3",
      options: [
        { value: "2", label: "2 次（制御点 3 個）" },
        { value: "3", label: "3 次（制御点 4 個）" },
      ],
    },
    {
      type: "range",
      key: "t",
      label: "t（手動）",
      min: 0,
      max: 1,
      step: 0.01,
      value: 0.4,
      hint: "「自動で動かす」をオフにすると、この t で作図を止めて観察できます。",
    },
    { type: "toggle", key: "auto", label: "自動で動かす", value: true },
    { type: "toggle", key: "construction", label: "作図の線", value: true },
  ],
  legend: [
    {
      color: palette.muted,
      label: "制御ポリゴン",
      when: [{ key: "construction", is: [true] }],
    },
    {
      color: palette.sky,
      label: "1 段目の分割点",
      when: [{ key: "construction", is: [true] }],
    },
    {
      color: palette.violet,
      label: "2 段目の分割点",
      when: [{ key: "degree", is: ["3"] }],
    },
    { color: palette.amber, label: "曲線上の点" },
  ],
  hint: "白い球（制御点）をドラッグできます。曲線は制御点を結んだ多角形の内側に収まります。",
  setup(context) {
    const { scene, params } = context;
    const controlPoints = [
      new Vector3(-3.6, 1, 0),
      new Vector3(-2.2, 4.4, 0),
      new Vector3(1.6, 4.7, 0),
      new Vector3(3.6, 1.6, 0),
    ];
    const labels: ReturnType<typeof context.label>[] = [];
    const glow = trail(30, palette.amber, { width: 4 });
    const handles = controlPoints.map((point, index) => {
      const item = handle(palette.ink, 0.13);
      item.position.copy(point);
      scene.add(item);
      context.draggable(item, {
        normal: [0, 0, 1],
        origin: [0, 0, 0],
        clamp: (position) => {
          position.z = 0;
          position.y = Math.max(0.45, Math.min(5.2, position.y));
          position.x = Math.max(-5, Math.min(5, position.x));
        },
        onDrag: (position) => {
          controlPoints[index]?.copy(position);
          glow.reset();
        },
      });
      const label = context.label(`P${index}`);
      label.position.fromArray(LABEL_SIDES[index] ?? [0, 0.32, 0]);
      item.add(label);
      labels.push(label);
      return item;
    });
    const endLabel = labels[3] ?? context.label("P3");

    const pillars = [pillar(), pillar()];
    scene.add(meadow(12, 5.4), ...backdrop(), ...pillars);

    const curve = polyline([], palette.amber, { width: 3 });
    const levelLines = levelColors.map((color, index) =>
      segments([], color, {
        width: index === 0 ? 1.5 : 1.8,
        opacity: index === 0 ? 0.7 : 0.9,
      })
    );
    const levelDots = levelColors.map((color) =>
      Array.from({ length: 4 }, () => {
        const dot = marker(color, 0.06);
        scene.add(dot);
        return dot;
      })
    );
    scene.add(curve, ...levelLines);
    const jumper = slime(palette.lime);
    scene.add(jumper, glow);
    const velocity = new Vector3();
    let clock = 0;
    /** 自動で動かすときは 0 と 1 の間を往復し、そうでなければスライダーの値を使う。 */
    const advanceT = (dt: number) => {
      if (params["auto"] !== true) {
        return Number(params["t"]);
      }
      clock += dt * 0.45;
      return (Math.sin(clock * Math.PI - Math.PI / 2) + 1) / 2;
    };

    return {
      change() {
        // 曲線の形や t が飛ぶと、軌跡が曲線から外れた直線になる
        glow.reset();
      },
      update({ dt }) {
        const degree = Number(params["degree"]);
        for (const [index, item] of handles.entries()) {
          item.visible = degree === 3 || index !== 2;
          const point = controlPoints[index];
          if (point) {
            item.position.copy(point);
          }
        }
        endLabel.setText(degree === 2 ? "P2" : "P3");
        const pointsForCurve =
          degree === 2
            ? [controlPoints[0], controlPoints[1], controlPoints[3]]
            : controlPoints;
        const curvePoints = pointsForCurve.filter(
          (point): point is Vector3 => point !== undefined
        );
        const t = advanceT(dt);

        const samples: Vector3[] = [];
        for (let sample = 0; sample <= SAMPLES; sample++) {
          const levels = deCasteljau(curvePoints, sample / SAMPLES);
          const last = levels.at(-1)?.[0];
          if (last) {
            samples.push(last);
          }
        }
        curve.setPoints(samples);

        const levels = deCasteljau(curvePoints, t);
        const showConstruction = params["construction"] === true;
        renderInterpolationLevels(levels, showConstruction);
        const onCurve = levels.at(-1)?.[0];
        if (onCurve) {
          if (dt > 0) {
            velocity.copy(onCurve).sub(jumper.position).divideScalar(dt);
            jumper.pose(velocity);
          }
          jumper.position.copy(onCurve);
          glow.push(onCurve);
        }
        const [first] = curvePoints;
        const last = curvePoints.at(-1);
        if (first && last) {
          pillars[0]?.setTop(first.x, first.y - FOOT);
          pillars[1]?.setTop(last.x, last.y - FOOT);
        }

        context.readout("t", t.toFixed(2));
        context.readout("作図の段数", `${levels.length - 1} 段`);
        context.caption(
          degree === 2
            ? "制御点が 3 個なら、2 段の分割で点が 1 つになる。2 次のベジェ曲線は放物線の一部。"
            : "隣り合う制御点を t : 1−t に分ける操作を、点が 1 つになるまで繰り返す。最後に残った点が曲線上の位置。"
        );
      },
    };

    function renderInterpolationLevels(
      levels: Vector3[][],
      showConstruction: boolean
    ) {
      for (const [levelIndex, line] of levelLines.entries()) {
        const level = levels[levelIndex] ?? [];
        const pairs: Vector3[] = [];
        for (let index = 0; index < level.length - 1; index++) {
          const a = level[index];
          const b = level[index + 1];
          if (a && b) {
            pairs.push(a, b);
          }
        }
        line.visible =
          pairs.length > 0 && (levelIndex === 0 || showConstruction);
        if (line.visible) {
          line.setPoints(pairs);
        }
        renderInterpolationDots(levelIndex, level, showConstruction, levels);
      }
    }

    function renderInterpolationDots(
      levelIndex: number,
      level: Vector3[],
      showConstruction: boolean,
      levels: Vector3[][]
    ) {
      for (const [dotIndex, dot] of (levelDots[levelIndex] ?? []).entries()) {
        const point = level[dotIndex];
        dot.visible =
          levelIndex > 0 &&
          point !== undefined &&
          (showConstruction || levelIndex === levels.length - 1);
        if (point) {
          dot.position.copy(point);
        }
      }
    }
  },
};
