import {
  BoxGeometry,
  CylinderGeometry,
  InstancedMesh,
  Matrix4,
  Mesh,
  SphereGeometry,
  Vector3,
} from "three";
import {
  clamp,
  fixedStep,
  marker,
  palette,
  polyline,
  segments,
  standard,
} from "../../kit";
import type { DemoContext, DemoModule, DemoParams } from "../../types";

const SEGMENTS = 22;
const SPAN = 8;
const WIDTH = 1.3;
const ANCHOR_Y = 2.4;
/** ロープを、端から端までの長さより少し長くして、たわませる。 */
const SLACK = 1.05;
const ROPE = (SPAN / SEGMENTS) * SLACK;
const BALL_RADIUS = 0.42;
/** 球と点の間にとる隙間（板とロープの厚みの分）。 */
const SKIN = 0.09;
const BALL_START = new Vector3(-1.1, 1.45, 0);
const RIVER_Y = -2.6;
const GRAVITY = 9.81;
const STEP = 1 / 60;
/** 速度の線を描く長さ：速さ 1 m/s を何 m で描くか。 */
const VELOCITY_SCALE = 0.32;

type Particle = { position: Vector3; previous: Vector3; pinned: boolean };
type Rope = { a: number; b: number; length: number };

const nodeAt = (side: number, i: number) => side * (SEGMENTS + 1) + i;

/** 橋の点と、点と点を結ぶ距離の拘束。 */
function buildBridge() {
  const particles: Particle[] = [];
  for (const side of [0, 1]) {
    for (let i = 0; i <= SEGMENTS; i++) {
      const position = new Vector3(
        -SPAN / 2 + (i / SEGMENTS) * SPAN,
        ANCHOR_Y,
        (side - 0.5) * WIDTH
      );
      particles.push({
        position,
        previous: position.clone(),
        pinned: i === 0 || i === SEGMENTS,
      });
    }
  }
  const ropes: Rope[] = [];
  const diagonal = Math.hypot(ROPE, WIDTH);
  for (let i = 0; i <= SEGMENTS; i++) {
    ropes.push({ a: nodeAt(0, i), b: nodeAt(1, i), length: WIDTH });
    if (i < SEGMENTS) {
      ropes.push(
        { a: nodeAt(0, i), b: nodeAt(0, i + 1), length: ROPE },
        { a: nodeAt(1, i), b: nodeAt(1, i + 1), length: ROPE },
        // 板の対角線：橋がねじれにくくなる
        { a: nodeAt(0, i), b: nodeAt(1, i + 1), length: diagonal },
        { a: nodeAt(1, i), b: nodeAt(0, i + 1), length: diagonal }
      );
    }
  }
  return { particles, ropes };
}

const moved = new Vector3();
/** ベルレ積分：速度は持たず、今の位置と 1 つ前の位置の差を使って進む。 */
function integrate(particles: readonly Particle[], keep: number) {
  for (const { position, previous, pinned } of particles) {
    if (pinned) {
      continue;
    }
    moved.subVectors(position, previous).multiplyScalar(keep);
    previous.copy(position);
    position.add(moved);
    position.y -= GRAVITY * STEP * STEP;
  }
}

const between = new Vector3();
/** 長さのずれのうち、a が受け持つ割合。固定された点は動かさず、相手が全部を受け持つ。 */
const shareOf = (a: Particle, b: Particle) => {
  if (a.pinned) {
    return 0;
  }
  return b.pinned ? 1 : 0.5;
};

/** 2 点の距離を元の長さへ戻す。 */
function restoreLength(particles: readonly Particle[], rope: Rope) {
  const a = particles[rope.a];
  const b = particles[rope.b];
  if (!a || !b || (a.pinned && b.pinned)) {
    return;
  }
  between.subVectors(b.position, a.position);
  const distance = Math.max(1e-6, between.length());
  between.multiplyScalar((distance - rope.length) / distance);
  const shareA = shareOf(a, b);
  a.position.addScaledVector(between, shareA);
  b.position.addScaledVector(between, shareA - 1);
}

const outward = new Vector3();
/** 崖・川・球にめり込んだ点を、表面まで押し戻す。 */
function pushOut({ position, pinned }: Particle, ball: Vector3) {
  if (pinned) {
    return;
  }
  const wall = SPAN / 2 - 0.06;
  if (position.y < ANCHOR_Y - 0.1 && Math.abs(position.x) > wall) {
    position.x = Math.sign(position.x) * wall;
  }
  position.y = Math.max(RIVER_Y + 0.05, position.y);
  // 球は板の真ん中に触れるので、横から見た距離だけで判定し、板の両端を同じだけ動かす
  outward.set(position.x - ball.x, position.y - ball.y, 0);
  const distance = outward.length();
  const reach = BALL_RADIUS + SKIN;
  if (distance < reach && distance > 1e-6) {
    position.addScaledVector(outward, reach / distance - 1);
  }
}

function addScenery({ scene }: DemoContext) {
  const rock = standard("#5b5146", { roughness: 0.95 });
  const wood = standard("#8a6a4a", { roughness: 0.85 });
  for (const side of [-1, 1]) {
    const cliff = new Mesh(new BoxGeometry(3, 6, 4), rock);
    cliff.position.set(side * (SPAN / 2 + 1.5), ANCHOR_Y - 3.12, 0);
    cliff.receiveShadow = true;
    scene.add(cliff);
    for (const z of [-WIDTH / 2, WIDTH / 2]) {
      const post = new Mesh(new CylinderGeometry(0.08, 0.1, 1, 12), wood);
      post.position.set(side * (SPAN / 2 + 0.06), ANCHOR_Y + 0.32, z);
      post.castShadow = true;
      scene.add(post);
    }
  }
  const river = new Mesh(
    new BoxGeometry(SPAN, 0.2, 8),
    standard("#1d3b4a", { roughness: 0.25, metalness: 0.1 })
  );
  river.position.y = RIVER_Y - 0.1;
  river.receiveShadow = true;
  scene.add(river);
}

/** 橋の見た目：板、2 本のロープ、点と速度の線。 */
function bridgeView({ scene }: DemoContext) {
  const planks = new InstancedMesh(
    new BoxGeometry(1, 1, 1),
    standard("#b98a58", { roughness: 0.8 }),
    SEGMENTS + 1
  );
  planks.castShadow = true;
  planks.receiveShadow = true;
  planks.frustumCulled = false;
  const lines = [0, 1].map(() => polyline([], palette.amber, { width: 3.5 }));
  const dots = new InstancedMesh(
    new SphereGeometry(0.07, 14, 10),
    standard(palette.ink, { emissive: 0.7 }),
    (SEGMENTS + 1) * 2
  );
  dots.frustumCulled = false;
  const velocities = segments([], palette.cyan, { width: 3 });
  scene.add(planks, dots, velocities, ...lines);

  const matrix = new Matrix4();
  const along = new Vector3();
  const across = new Vector3();
  const normal = new Vector3();
  const center = new Vector3();
  const size = new Vector3();
  const placePlank = (particles: readonly Particle[], i: number) => {
    const a = particles[nodeAt(0, i)]?.position;
    const b = particles[nodeAt(1, i)]?.position;
    const before = particles[nodeAt(0, Math.max(0, i - 1))]?.position;
    const after = particles[nodeAt(0, Math.min(SEGMENTS, i + 1))]?.position;
    if (!a || !b || !before || !after) {
      return;
    }
    // 板は、ロープの向き・横方向・その両方に垂直な向きにそろえて置く
    across.subVectors(b, a);
    const width = across.length();
    across.normalize();
    along.subVectors(after, before).normalize();
    normal.crossVectors(across, along).normalize();
    along.crossVectors(normal, across).normalize();
    center.addVectors(a, b).multiplyScalar(0.5);
    matrix.makeBasis(along, normal, across);
    matrix.scale(size.set(ROPE * 0.8, 0.07, width + 0.16));
    matrix.setPosition(center);
    planks.setMatrixAt(i, matrix);
  };
  return (particles: readonly Particle[], showPoints: boolean) => {
    for (let i = 0; i <= SEGMENTS; i++) {
      placePlank(particles, i);
    }
    planks.instanceMatrix.needsUpdate = true;
    for (const [side, line] of lines.entries()) {
      line.setPoints(
        particles
          .slice(nodeAt(side, 0), nodeAt(side, SEGMENTS) + 1)
          .map(({ position }) => position.clone().setY(position.y + 0.07))
      );
    }
    dots.visible = showPoints;
    velocities.visible = showPoints;
    if (!showPoints) {
      return;
    }
    const ends: Vector3[] = [];
    for (const [index, { position, previous }] of particles.entries()) {
      const { x, y, z } = position;
      dots.setMatrixAt(index, matrix.makeTranslation(x, y + 0.07, z));
      const from = position.clone().setY(y + 0.07);
      ends.push(
        from,
        from
          .clone()
          .add(position)
          .sub(previous)
          .sub(from)
          .multiplyScalar(VELOCITY_SCALE / STEP)
          .add(from)
      );
    }
    dots.instanceMatrix.needsUpdate = true;
    velocities.setPoints(ends);
  };
}

function describe(params: DemoParams) {
  if (Number(params["iterations"]) <= 3) {
    return "補正の回数が少ないと、直しきれない伸びが残り、橋はゴムのように垂れ下がる。固定した端から遠い所ほど補正が届きにくい。";
  }
  if (params["cut"] === true) {
    return "左端の固定を外すと、橋は右の崖にぶら下がって揺れる。計算は同じままで、固定していた点を動けるようにしただけ。";
  }
  if (params["points"] === true) {
    return "青緑の線は、今の位置と 1 つ前の位置の差から求めた速度。点が持っているのは 2 つの位置だけで、速度は覚えていない。";
  }
  return "点は「今の位置 − 1 つ前の位置」の分だけ進み、そのあと隣との距離が元に戻るよう位置を直す。直した分も、次の動きに入る。";
}

export const demo: DemoModule = {
  alt: "ロープと板の吊り橋を、ベルレ積分で動かすデモ。各点は、今の位置と 1 つ前の位置だけを覚えていて、その差を速度の代わりに使って次の位置を決める。そのあと、点と点の距離をロープの長さに戻す補正をくり返す。橋はたわんで揺れ、赤い球を押し当てると沈み込む。左のロープを切ると、右の崖にぶら下がって揺れる。",
  camera: { position: [1.6, 3.7, 9], target: [0, 1, 0] },
  studio: { floor: false },
  controls: [
    {
      type: "toggle",
      key: "cut",
      label: "左のロープを切る",
      value: false,
    },
    {
      type: "range",
      key: "iterations",
      label: "距離の補正回数",
      min: 1,
      max: 40,
      step: 1,
      value: 15,
    },
    {
      type: "range",
      key: "drag",
      label: "空気抵抗",
      min: 0,
      max: 5,
      step: 0.1,
      value: 0.4,
    },
    { type: "toggle", key: "points", label: "点と速度を表示", value: false },
  ],
  legend: [
    { color: palette.amber, label: "ロープ（距離の拘束）" },
    { color: palette.coral, label: "ドラッグできる球" },
    {
      color: palette.cyan,
      label: "速度（今の位置 − 前の位置）",
      when: [{ key: "points", is: [true] }],
    },
  ],
  hint: "赤い球をドラッグすると、橋を押せます。",
  setup(context) {
    const { scene, params } = context;
    addScenery(context);
    const draw = bridgeView(context);
    let bridge = buildBridge();

    const ball = marker(palette.coral, BALL_RADIUS);
    ball.castShadow = true;
    ball.position.copy(BALL_START);
    scene.add(ball);
    context.draggable(ball, {
      normal: [0, 0, 1],
      origin: [0, 0, 0],
      clamp: (position) =>
        position.set(
          clamp(position.x, -3.4, 3.4),
          clamp(position.y, RIVER_Y + BALL_RADIUS, 4),
          0
        ),
    });

    const advance = () => {
      const { particles, ropes } = bridge;
      integrate(particles, Math.exp(-Number(params["drag"]) * STEP));
      for (let count = Number(params["iterations"]); count > 0; count--) {
        for (const rope of ropes) {
          restoreLength(particles, rope);
        }
        for (const particle of particles) {
          pushOut(particle, ball.position);
        }
      }
    };
    // 開いた時点で球が橋に載っているよう、上から下ろすところまで先に進めておく
    for (let time = 0; time < 2; time += STEP) {
      ball.position.y = Math.max(BALL_START.y, 4.2 - time * 1.8);
      advance();
    }
    const run = fixedStep(STEP, 4);

    const longestStretch = () => {
      let stretch = 0;
      for (const { a, b, length } of bridge.ropes) {
        const from = bridge.particles[a]?.position;
        const to = bridge.particles[b]?.position;
        if (from && to) {
          stretch = Math.max(stretch, from.distanceTo(to) / length - 1);
        }
      }
      return stretch;
    };

    return {
      change(key, value) {
        if (key !== "cut") {
          return;
        }
        if (value !== true) {
          bridge = buildBridge();
          return;
        }
        for (const side of [0, 1]) {
          const end = bridge.particles[nodeAt(side, 0)];
          if (end) {
            end.pinned = false;
          }
        }
      },
      update({ dt }) {
        run(dt, advance);
        draw(bridge.particles, params["points"] === true);
        context.readout("点の数", `${bridge.particles.length}`);
        context.readout(
          "最大の伸び",
          `${(longestStretch() * 100).toFixed(1)}%`
        );
        context.caption(describe(params));
      },
    };
  },
};
