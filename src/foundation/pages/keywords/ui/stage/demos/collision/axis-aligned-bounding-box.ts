import {
  Box3,
  BoxGeometry,
  Color,
  Euler,
  Group,
  Matrix4,
  Mesh,
  Quaternion,
  Vector3,
} from "three";
import {
  boxEdges,
  clamp,
  floorRect,
  palette,
  rng,
  segments,
  standard,
} from "../../kit";
import type { DemoContext, DemoModule, DemoParams } from "../../types";

const COUNT = 16;
const PAIRS = (COUNT * (COUNT - 1)) / 2;
/** 16 個の箱が飛び回る範囲の、中心からの幅。高さは床からの範囲。 */
const FIELD = { x: 4.1, bottom: 0.5, top: 3, z: 2.6 };
/** 区間を映す 3 本の軸が交わる角。 */
const CORNER = new Vector3(-3.5, 0, -2.4);
const AXES = ["x", "y", "z"] as const;
type Axis = (typeof AXES)[number];

type Body = {
  mesh: Mesh;
  half: Vector3;
  spin: Vector3;
  velocity: Vector3;
  box: Box3;
};

const rotation = new Matrix4();
const extent = new Vector3();
const turn = new Quaternion();
const tilt = new Euler();

/** 箱を囲む AABB を求める。 */
function fitBox({ mesh, half, box }: Body, loose: boolean) {
  if (loose) {
    // どの向きでもはみ出さない立方体：半分の辺の長さ = 中心から角までの距離
    extent.setScalar(half.length());
  } else {
    // 回転行列の成分の絶対値を、半分の大きさに掛ける
    const e = rotation.makeRotationFromQuaternion(mesh.quaternion).elements;
    const row = (at: number) =>
      Math.abs(e[at] ?? 0) * half.x +
      Math.abs(e[at + 4] ?? 0) * half.y +
      Math.abs(e[at + 8] ?? 0) * half.z;
    extent.set(row(0), row(1), row(2));
  }
  box.min.copy(mesh.position).sub(extent);
  box.max.copy(mesh.position).add(extent);
}

const localAxes = (body: Body) =>
  [new Vector3(1, 0, 0), new Vector3(0, 1, 0), new Vector3(0, 0, 1)].map(
    (axis) => axis.applyQuaternion(body.mesh.quaternion)
  );

/** 箱の中心から、軸の向きに測った端までの長さ。 */
const reach = (body: Body, axes: readonly Vector3[], axis: Vector3) =>
  body.half
    .toArray()
    .reduce(
      (sum, size, index) => sum + size * Math.abs(axes[index]?.dot(axis) ?? 0),
      0
    );

/** 回転した箱どうしの正確な判定（分離軸：面の法線 6 本と、辺の組 9 本）。 */
function boxesTouch(a: Body, b: Body) {
  const axesA = localAxes(a);
  const axesB = localAxes(b);
  const between = b.mesh.position.clone().sub(a.mesh.position);
  const crossed = axesA.flatMap((u) =>
    axesB.map((v) => new Vector3().crossVectors(u, v))
  );
  return [...axesA, ...axesB, ...crossed].every(
    (axis) =>
      Math.abs(between.dot(axis)) <=
      reach(a, axesA, axis) + reach(b, axesB, axis) + 1e-9
  );
}

/** 1 本の軸の上での、2 つの区間の重なり。離れているときは負。 */
const overlapOn = (axis: Axis, a: Box3, b: Box3) =>
  Math.min(a.max[axis], b.max[axis]) - Math.max(a.min[axis], b.min[axis]);

function createBody(parent: Group, half: Vector3, spin: Vector3): Body {
  const mesh = new Mesh(
    new BoxGeometry(half.x * 2, half.y * 2, half.z * 2),
    standard("#8a97ab", { roughness: 0.5 })
  );
  mesh.castShadow = true;
  parent.add(mesh);
  return { mesh, half, spin, velocity: new Vector3(), box: new Box3() };
}

function rotateBody({ mesh, spin }: Body, dt: number) {
  tilt.set(spin.x * dt, spin.y * dt, spin.z * dt);
  mesh.quaternion.multiply(turn.setFromEuler(tilt));
}

/** AABB の辺。 */
const boundsEdges = (bodies: readonly Body[]) =>
  bodies.flatMap(({ box }) => boxEdges(box.min, box.max));

/** AABB の枠を、重なっているかどうかで描き分ける。 */
function boundsLines(parent: Group) {
  const idle = segments([], palette.ink, { width: 1.3, opacity: 0.55 });
  const hot = segments([], palette.amber, { width: 2.4 });
  parent.add(idle, hot);
  return (bodies: readonly Body[], overlapping: ReadonlySet<Body>) => {
    idle.setPoints(
      boundsEdges(bodies.filter((body) => !overlapping.has(body)))
    );
    hot.setPoints(boundsEdges(bodies.filter((body) => overlapping.has(body))));
  };
}

const plain = new Color("#8a97ab");
const contact = new Color(palette.coral);
const paint = (body: Body, touching: boolean) => {
  const { material } = body.mesh;
  if ("color" in material && material.color instanceof Color) {
    material.color.copy(touching ? contact : plain);
  }
};

/** 2 つの箱の AABB を 3 本の軸へ映し、区間の重なりを見せる場面。 */
function pairScene(context: DemoContext) {
  const group = new Group();
  context.scene.add(group);
  const fixed = createBody(
    group,
    new Vector3(0.85, 0.34, 0.48),
    new Vector3(0.12, 0.35, 0.2)
  );
  fixed.mesh.position.set(0.7, 1.3, 0.1);
  fixed.mesh.quaternion.setFromEuler(new Euler(0.3, 0.6, 0.5));
  const moving = createBody(
    group,
    new Vector3(0.9, 0.24, 0.32),
    new Vector3(0.25, -0.3, 0.28)
  );
  moving.mesh.quaternion.setFromEuler(new Euler(0.2, 0.9, 0.7));
  const bodies = [fixed, moving];
  const drawBounds = boundsLines(group);
  const end = CORNER.clone().add(new Vector3(6.9, 3.2, 4.9));
  const frame = segments(
    [
      CORNER,
      new Vector3(end.x, CORNER.y, CORNER.z),
      CORNER,
      new Vector3(CORNER.x, end.y, CORNER.z),
      CORNER,
      new Vector3(CORNER.x, CORNER.y, end.z),
    ],
    palette.muted,
    { width: 1.5 }
  );
  const guides = segments([], palette.muted, { width: 1, opacity: 0.45 });
  const idleBars = segments([], palette.ink, { width: 6 });
  const hotBars = segments([], palette.amber, { width: 6 });
  group.add(frame, guides, idleBars, hotBars);
  const labels = AXES.map((axis) => {
    const label = context.label(axis, { tone: "strong" });
    label.position.copy(CORNER);
    label.position[axis] = end[axis] + 0.25;
    group.add(label);
    return { axis, label };
  });

  let travel = 0;
  let manual = false;
  context.draggable(moving.mesh, {
    normal: [0, 1, 0],
    clamp: (position) => {
      position.x = clamp(position.x, -2.3, 2.6);
      position.z = clamp(position.z, -1.5, 2);
    },
    onDrag: () => {
      manual = true;
    },
  });

  /** 軸に沿った 1 本の区間。2 つの箱の線が重ならないように、少しずつずらす。 */
  const bar = (axis: Axis, { box }: Body, lane: number) => {
    const offset = 0.1 + lane * 0.13;
    const at = (value: number) => {
      const point = CORNER.clone();
      point.x -= axis === "x" ? 0 : offset;
      point.z -= axis === "x" ? offset : 0;
      point[axis] = value;
      return point;
    };
    return [at(box.min[axis]), at(box.max[axis])];
  };
  /** AABB の床の影と、影や高さから軸までの補助線。 */
  const guidesOf = ({ box: { min, max } }: Body) => [
    ...floorRect(
      { left: min.x, right: max.x, back: min.z, front: max.z },
      0.01
    ),
    ...[min.x, max.x].flatMap((x) => [
      new Vector3(x, 0.01, min.z),
      new Vector3(x, 0.01, CORNER.z),
    ]),
    ...[min.z, max.z].flatMap((z) => [
      new Vector3(min.x, 0.01, z),
      new Vector3(CORNER.x, 0.01, z),
    ]),
    ...[min.y, max.y].flatMap((y) => [
      new Vector3(min.x, y, min.z),
      new Vector3(CORNER.x, y, CORNER.z),
    ]),
  ];

  const update = (dt: number, loose: boolean) => {
    if (!manual) {
      travel += dt;
      moving.mesh.position.set(
        0.3 - 2.3 * Math.cos(travel * 0.42 + 0.95),
        1.75 + 0.8 * Math.sin(travel * 0.55 + 3.6),
        0.25 + 1.5 * Math.sin(travel * 0.6 + 0.5)
      );
    }
    for (const body of bodies) {
      rotateBody(body, dt);
      fitBox(body, loose);
    }
    const overlaps = AXES.map((axis) => ({
      axis,
      length: overlapOn(axis, fixed.box, moving.box),
    }));
    const apart = overlaps.filter(({ length }) => length < 0);
    const candidate = apart.length === 0;
    const touching = candidate && boxesTouch(fixed, moving);
    const barsOf = (hot: boolean) =>
      overlaps
        .filter(({ length }) => length >= 0 === hot)
        .flatMap(({ axis }) =>
          bodies.flatMap((body, lane) => bar(axis, body, lane))
        );
    idleBars.setPoints(barsOf(false));
    hotBars.setPoints(barsOf(true));
    guides.setPoints(bodies.flatMap(guidesOf));
    for (const [index, { axis, label }] of labels.entries()) {
      const separated = (overlaps[index]?.length ?? 0) < 0;
      label.setText(`${axis}：${separated ? "離れている" : "重なる"}`, axis);
    }
    drawBounds(bodies, new Set(candidate ? bodies : []));
    for (const body of bodies) {
      paint(body, touching);
    }
    for (const { axis, length } of overlaps) {
      context.readout(
        `${axis} の区間`,
        `${Math.abs(length).toFixed(2)} m ${length < 0 ? "離れている" : "重なる"}`
      );
    }
    context.readout("AABB の判定", candidate ? "重なっている" : "重ならない");
    const exact = touching ? "接触している" : "接触していない";
    context.readout("箱どうしの判定", candidate ? exact : "調べなくてよい");
    return { apart: apart.map(({ axis }) => axis), touching };
  };
  const clearReadouts = () => {
    for (const label of [
      ...AXES.map((axis) => `${axis} の区間`),
      "AABB の判定",
      "箱どうしの判定",
    ]) {
      context.readout(label, "");
    }
  };
  return { group, update, clearReadouts };
}

/** 範囲の端に当たったら、はね返す。 */
const bounce = (body: Body, axis: Axis, low: number, high: number) => {
  const { position } = body.mesh;
  if (position[axis] < low || position[axis] > high) {
    body.velocity[axis] *= -1;
    position[axis] = clamp(position[axis], low, high);
  }
};

/** 16 個の箱が飛び回り、AABB で候補の組を絞る場面。 */
function crowdScene(context: DemoContext) {
  const group = new Group();
  context.scene.add(group);
  const random = rng(13);
  const signed = () => random() * 2 - 1;
  const bodies = Array.from({ length: COUNT }, () => {
    const body = createBody(
      group,
      new Vector3(
        0.2 + random() * 0.45,
        0.12 + random() * 0.3,
        0.15 + random() * 0.35
      ),
      new Vector3(signed(), signed(), signed()).multiplyScalar(1.4)
    );
    body.mesh.position.set(
      signed() * FIELD.x,
      FIELD.bottom + random() * (FIELD.top - FIELD.bottom),
      signed() * FIELD.z
    );
    body.mesh.quaternion.setFromEuler(
      new Euler(random() * 6, random() * 6, random() * 6)
    );
    body.velocity.set(signed(), signed() * 0.4, signed()).multiplyScalar(0.9);
    return body;
  });
  const drawBounds = boundsLines(group);

  const update = (dt: number, loose: boolean) => {
    for (const body of bodies) {
      body.mesh.position.addScaledVector(body.velocity, dt);
      bounce(body, "x", -FIELD.x, FIELD.x);
      bounce(body, "y", FIELD.bottom, FIELD.top);
      bounce(body, "z", -FIELD.z, FIELD.z);
      rotateBody(body, dt);
      fitBox(body, loose);
    }
    const overlapping = new Set<Body>();
    const touching = new Set<Body>();
    let candidates = 0;
    let contacts = 0;
    for (const [index, a] of bodies.entries()) {
      for (const b of bodies.slice(index + 1)) {
        if (!a.box.intersectsBox(b.box)) {
          continue;
        }
        candidates++;
        overlapping.add(a).add(b);
        if (boxesTouch(a, b)) {
          contacts++;
          touching.add(a).add(b);
        }
      }
    }
    drawBounds(bodies, overlapping);
    let outer = 0;
    let inner = 0;
    for (const body of bodies) {
      paint(body, touching.has(body));
      const size = body.box.getSize(extent);
      outer += size.x * size.y * size.z;
      inner += body.half.x * body.half.y * body.half.z * 8;
    }
    context.readout("全部の組", `${PAIRS} 組`);
    context.readout("AABB の重なった組", `${candidates} 組`);
    context.readout("本当に接触した組", `${contacts} 組`);
    context.readout("AABB の体積", `箱の ${(outer / inner).toFixed(1)} 倍`);
  };
  const clearReadouts = () => {
    for (const label of [
      "全部の組",
      "AABB の重なった組",
      "本当に接触した組",
      "AABB の体積",
    ]) {
      context.readout(label, "");
    }
  };
  return { group, update, clearReadouts };
}

const describePair = (apart: readonly Axis[], touching: boolean) => {
  const [first] = apart;
  if (first) {
    return `${apart.join(" と ")} の区間が離れているので、2 つの箱は重なっていない。1 本でも離れた軸が見つかれば、そこで打ち切れる。`;
  }
  return touching
    ? "3 本の軸のどれでも区間が重なり、AABB は重なっている。正確な判定でも、箱どうしが接触している。"
    : "3 本の軸のどれでも区間が重なり、AABB は重なっている。だが箱どうしは触れておらず、正確な判定で外れる。";
};

const describeCrowd = (params: DemoParams) =>
  params["fit"] === "loose"
    ? "どの向きに回っても中身がはみ出さない立方体で囲む。作り直さずに済むが、大きすぎて、重なる組が増える。"
    : "AABB の重なった組（黄色）だけを、回転した箱どうしの正確な判定にかける。残りの組は、区間を比べるだけで捨てられる。";

export const demo: DemoModule = {
  alt: "物体を、座標軸に平行な箱（AABB）で囲んで、衝突の候補を絞り込むデモ。2 つの箱の場面では、それぞれの AABB を x・y・z の軸に映した区間を並べ、3 本とも重なったときだけ AABB が重なることを示す。16 個の箱の場面では、AABB の重なった組（黄色）だけを、回転した箱どうしの正確な判定にかけ、本当に接触した箱を赤くする。",
  camera: { position: [3, 5.6, 9.2], target: [0.1, 0.95, 0.1], fov: 40 },
  controls: [
    {
      type: "select",
      key: "scene",
      label: "場面",
      value: "pair",
      options: [
        { value: "pair", label: "2 つの箱の区間を比べる" },
        { value: "crowd", label: "16 個の箱から候補を絞る" },
      ],
    },
    {
      type: "select",
      key: "fit",
      label: "AABB の作り方",
      value: "tight",
      options: [
        { value: "tight", label: "回転のたびに作り直す" },
        { value: "loose", label: "回転しても変わらない立方体" },
      ],
    },
    {
      type: "range",
      key: "speed",
      label: "動く速さ",
      min: 0,
      max: 2,
      step: 0.1,
      value: 0.7,
      format: (value) => `${value.toFixed(1)} 倍`,
    },
  ],
  legend: [
    { color: palette.ink, label: "AABB と、離れている区間" },
    { color: palette.amber, label: "重なった AABB と、重なった区間" },
    { color: palette.coral, label: "本当に接触した箱" },
  ],
  hint: "「2 つの箱の区間を比べる」では、動いている箱をドラッグできます。",
  setup(context) {
    const { params } = context;
    const pair = pairScene(context);
    const crowd = crowdScene(context);

    return {
      update({ dt }) {
        const isPair = params["scene"] !== "crowd";
        const loose = params["fit"] === "loose";
        const step = dt * Number(params["speed"]);
        pair.group.visible = isPair;
        crowd.group.visible = !isPair;
        if (isPair) {
          crowd.clearReadouts();
          const { apart, touching } = pair.update(step, loose);
          context.caption(describePair(apart, touching));
        } else {
          pair.clearReadouts();
          crowd.update(step, loose);
          context.caption(describeCrowd(params));
        }
      },
    };
  },
};
