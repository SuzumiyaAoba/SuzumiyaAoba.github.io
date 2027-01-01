import {
  BoxGeometry,
  InstancedMesh,
  Matrix4,
  Mesh,
  SphereGeometry,
  TorusGeometry,
  Vector3,
} from "three";
import { fixedStep, palette, polyline, standard } from "../../kit";
import { ParticleSystem } from "../../pbd";
import type { DistanceConstraint } from "../../pbd";
import type { DemoContext, DemoModule } from "../../types";

const GRAVITY = 9.81;
const FRAME = 1 / 60;
const SEGMENTS = 8;
const SEGMENT_LENGTH = 0.2;
const REST_LENGTH = SEGMENTS * SEGMENT_LENGTH;
const CORD_MASS = 0.05;
const BALL_MASS = 2;
const BALL_RADIUS = 0.3;
const BEAM_Y = 4.6;
/** 1 秒あたりの減衰の強さ。刻みの細かさによらず同じ速さで揺れが収まる。 */
const DAMPING = 0.5;
/** ゴム 1 区間のコンプライアンス（m/N）。柔らかさ 1 のときの値。 */
const COMPLIANCE = 0.0036;
/** PBD の硬さ。反復 10 回・2 分割のときに、理論上の長さと合うように決めた値。 */
const PBD_STIFFNESS = 0.066;
const PULLED = 1.9;
const ITERATIONS = [30, 10, 3] as const;
const SPACING = 1.15;

type Mode = "pbd" | "xpbd";

/** 釣り合ったときの長さ：各区間は、下にぶら下がる重さ × コンプライアンスだけ伸びる。 */
function balancedLength(compliance: number) {
  let length = 0;
  for (let index = 0; index < SEGMENTS; index++) {
    const below = BALL_MASS + CORD_MASS * (SEGMENTS - 1 - index);
    length += SEGMENT_LENGTH + compliance * below * GRAVITY;
  }
  return length;
}

function createCord(
  context: DemoContext,
  mode: Mode,
  iterations: number,
  x: number
) {
  const { scene } = context;
  const color = mode === "pbd" ? palette.amber : palette.cyan;
  const system = new ParticleSystem(SEGMENTS + 1);
  const position = new Vector3();
  const stretchTo = (length: number) => {
    for (let index = 0; index <= SEGMENTS; index++) {
      system.set(
        index,
        position.set(x, BEAM_Y - (index / SEGMENTS) * length, 0)
      );
    }
  };
  stretchTo(REST_LENGTH);
  for (let index = 0; index < SEGMENTS; index++) {
    system.connect(index, index + 1);
    system.inverseMass[index] = index === 0 ? 0 : 1 / CORD_MASS;
  }
  system.inverseMass[SEGMENTS] = 1 / BALL_MASS;
  const ends = [new Vector3(), new Vector3()] as const;
  /** ゴムひもは引くだけなので、たるんだ区間は直さない（このステップで引いた分は、戻せるように計算を続ける）。 */
  const isPulling = ({ a, b, rest, lambda }: DistanceConstraint) =>
    lambda < 0 ||
    system.get(a, ends[0]).distanceTo(system.get(b, ends[1])) > rest;

  const line = polyline([], color, { width: 4 });
  const beads = new InstancedMesh(
    new SphereGeometry(0.055, 14, 10),
    standard(color, { emissive: 0.3 }),
    SEGMENTS
  );
  const ball = new Mesh(
    new SphereGeometry(BALL_RADIUS, 36, 24),
    standard(color, { roughness: 0.35, metalness: 0.2 })
  );
  ball.castShadow = true;
  const hook = new Mesh(
    new TorusGeometry(0.09, 0.028, 8, 20),
    standard("#9aa4b5", { metalness: 0.8, roughness: 0.3 })
  );
  hook.position.set(x, BEAM_Y + 0.07, 0);
  const label = context.label(`${iterations} 回`, {
    size: "sm",
    short: String(iterations),
  });
  label.position.set(x, BEAM_Y + 0.5, 0.2);
  scene.add(line, beads, ball, hook, label);

  const matrix = new Matrix4();
  return {
    mode,
    iterations,
    stretchTo,
    /** 1 ステップ：予測 → 拘束を反復して解く → 位置の変化から速度を求める。 */
    step(h: number, stiffness: number) {
      system.predict(h, GRAVITY, 1 - Math.exp(-DAMPING * h));
      for (let count = 0; count < iterations; count++) {
        system.solveDistances(h, mode, stiffness, isPulling);
      }
      // 伸びすぎたおもりは床で、急に硬くして跳ね上がったおもりは梁で止める
      system.collideFloor(BALL_RADIUS * 2);
      system.collideCeiling(BEAM_Y);
      system.updateVelocities(h);
    },
    soften(compliance: number) {
      for (const constraint of system.constraints) {
        constraint.compliance = compliance;
      }
    },
    length: () => BEAM_Y - system.get(SEGMENTS, position).y,
    draw() {
      const points: Vector3[] = [];
      for (let index = 0; index <= SEGMENTS; index++) {
        const point = system.get(index, new Vector3());
        points.push(point);
        if (index < SEGMENTS) {
          beads.setMatrixAt(
            index,
            matrix.makeTranslation(point.x, point.y, point.z)
          );
        }
      }
      beads.instanceMatrix.needsUpdate = true;
      line.setPoints(points);
      system.get(SEGMENTS, position);
      ball.position.set(position.x, position.y - BALL_RADIUS, position.z);
    },
  };
}

function describe(substeps: number) {
  if (substeps === 1) {
    return "分割しないと、PBD は大きく伸びる。XPBD も、反復 3 回では計算が収束しきらず、白い点線の長さより少し長くなる。";
  }
  if (substeps >= 5) {
    return "分割を増やすと、PBD は 3 本とも縮んで硬いゴムになる。XPBD の 3 本は、白い点線の長さから動かない。";
  }
  return "PBD は、反復が少ないほど長く伸びる。XPBD は、どの反復回数でも、ばねの法則で決まる長さ（白い点線）で釣り合う。";
}

export const demo: DemoModule = {
  alt: "同じゴムひもで吊るした同じ重さのおもり 6 個で、PBD と XPBD（拡張位置ベース物理）を比べるデモ。左の 3 本は PBD、右の 3 本は XPBD で、それぞれ拘束の反復回数を 30 回、10 回、3 回にしてある。PBD は反復が少ないほどゴムが伸びて、おもりの高さがばらばらになり、XPBD は 3 本とも、ばねの法則で決まる高さにそろう。",
  camera: { position: [0, 3.1, 9.8], target: [0, 2.84, 0], fov: 38 },
  controls: [
    {
      type: "range",
      key: "substeps",
      label: "1 フレームの分割数",
      min: 1,
      max: 8,
      step: 1,
      value: 2,
      format: (value) => `${value} 分割`,
    },
    {
      type: "range",
      key: "softness",
      label: "ゴムの柔らかさ",
      min: 0.3,
      max: 2.2,
      step: 0.05,
      value: 1,
      hint: "XPBD ではコンプライアンスに、PBD では 1 回の補正の割合に換算します。",
    },
    { type: "button", key: "pull", label: "引っ張って離す" },
  ],
  legend: [
    { color: palette.amber, label: "PBD" },
    { color: palette.cyan, label: "XPBD" },
    { color: palette.ink, label: "ばねの法則で決まる長さ" },
  ],
  hint: "上の数字は、1 ステップの反復回数です。",
  setup(context) {
    const { scene, params } = context;
    const groups = [
      { mode: "pbd", title: "PBD", color: palette.amber, center: -2.1 },
      { mode: "xpbd", title: "XPBD", color: palette.cyan, center: 2.1 },
    ] as const;
    const cords = groups.flatMap(({ mode, title, color, center }) => {
      const heading = context.label(title, { color });
      heading.position.set(center, BEAM_Y + 1.26, 0.2);
      scene.add(heading);
      return ITERATIONS.map((iterations, index) =>
        createCord(context, mode, iterations, center + (index - 1) * SPACING)
      );
    });
    const beam = new Mesh(
      new BoxGeometry(7.6, 0.2, 0.4),
      standard("#4a5568", { metalness: 0.5, roughness: 0.4 })
    );
    beam.position.set(0, BEAM_Y + 0.26, 0);
    beam.castShadow = true;
    const theory = polyline([], palette.ink, { width: 2, dashed: true });
    scene.add(beam, theory);

    const pull = () => {
      const balanced = balancedLength(Number(params["softness"]) * COMPLIANCE);
      for (const cord of cords) {
        cord.stretchTo(Math.min(BEAM_Y - 0.8, balanced + PULLED * 0.5));
      }
    };
    pull();
    const run = fixedStep(FRAME, 4);

    return {
      action: pull,
      update({ dt }) {
        const substeps = Number(params["substeps"]);
        const softness = Number(params["softness"]);
        const compliance = softness * COMPLIANCE;
        const stiffness = Math.min(1, PBD_STIFFNESS / softness);
        run(dt, () => {
          for (const cord of cords) {
            cord.soften(compliance);
            for (let count = 0; count < substeps; count++) {
              cord.step(FRAME / substeps, stiffness);
            }
          }
        });
        for (const cord of cords) {
          cord.draw();
        }
        const balanced = balancedLength(compliance);
        const y = BEAM_Y - balanced - BALL_RADIUS;
        theory.setPoints([
          new Vector3(-3.9, y, 0.32),
          new Vector3(3.9, y, 0.32),
        ]);
        const lengths = (mode: Mode) =>
          cords
            .filter((cord) => cord.mode === mode)
            .map((cord) => cord.length().toFixed(2))
            .join(" / ");
        context.readout("PBD の長さ", `${lengths("pbd")} m`);
        context.readout("XPBD の長さ", `${lengths("xpbd")} m`);
        context.readout("ばねの法則", `${balanced.toFixed(2)} m`);
        context.caption(describe(substeps));
      },
    };
  },
};
