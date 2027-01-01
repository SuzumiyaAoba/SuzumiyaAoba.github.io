import {
  BoxGeometry,
  CatmullRomCurve3,
  CylinderGeometry,
  Group,
  Mesh,
  SphereGeometry,
  TorusGeometry,
  TubeGeometry,
  Vector3,
} from "three";
import { flagstones } from "../../flagstones";
import { part, solidProp } from "../../flora";
import { clamp, mix, palette, standard, TAU } from "../../kit";
import { historyGraph } from "../../widgets";
import type { DemoModule } from "../../types";

/** ずれが 0 のときの、球の中心の高さ。 */
const REST = 1.9;
const BALL = 0.45;
const SUBSTEPS = 8;
/** 球のずれの限界（m）。ばねが伸びきったとみなして、ここで止める。 */
const MAX_OFFSET = 1.85;
/** ばねの下の端の高さと、ずれが 0 のときの長さ。 */
const SPRING_BOTTOM = 0.72;
const SPRING_LENGTH = REST - BALL - 0.06 - SPRING_BOTTOM;
/** 台座が 1 回動くのにかける時間（秒）と、左右の位置（m）。 */
const DASH = 0.25;
const REACH = 1;
/** グローブの待つ位置（球がいちばん左へ来ても触れない所）と、当たるまで・戻るまでの時間（秒）、当てる速さ（m/s）。 */
const GLOVE_REST = -3.6;
const GLOVE_RADIUS = 0.3;
const STRIKE = 0.08;
const RETURN = 0.45;
const HIT_SPEED = 5.5;
const MOUNT_X = -4.3;

/** 球が傾くときの軸。 */
const AXIS = new Vector3(0, 0, 1);

/** 素早く横に動いて止まる、をくり返す台座の位置。phase は 3 秒の周期の中での秒数。 */
const anchorX = (phase: number) => {
  if (phase < DASH) {
    return -REACH + (phase / DASH) * REACH * 2;
  }
  if (phase < 1.5) {
    return REACH;
  }
  if (phase < 1.5 + DASH) {
    return REACH - ((phase - 1.5) / DASH) * REACH * 2;
  }
  return -REACH;
};

function describe(zeta: number) {
  if (zeta === 0) {
    return "ζ = 0（減衰なし）：ブレーキがないので、いつまでも揺れ続ける。";
  }
  if (zeta < 0.95) {
    return "ζ < 1（不足減衰）：行き過ぎて何度か揺れてから止まる。";
  }
  if (zeta < 1.05) {
    return "ζ ≈ 1（臨界減衰）：揺れずに、最短で止まる。";
  }
  return "ζ > 1（過減衰）：揺れないが、ゆっくりとしか戻らない。";
}

const rope = (length: number) => new CylinderGeometry(0.022, 0.022, length, 6);

/** 四隅の柱に 3 本のロープを張ったリング。手前のロープは、見えやすいように省く。 */
function boxingRing() {
  const [half, back, front] = [4.2, -2.5, 2.4];
  const depth = front - back;
  const posts = [
    [-half, back],
    [half, back],
    [-half, front],
    [half, front],
  ].map(([x = 0, z = 0], index) =>
    part(
      new BoxGeometry(0.2, 1.35, 0.2).translate(x, 0.675, z),
      index % 2 === 0 ? "#b23a34" : "#3a5f96"
    )
  );
  const ropes = [0.5, 0.85, 1.2].flatMap((y, index) => {
    const color = ["#d9d4c9", "#b23a34", "#d9d4c9"][index] ?? "#d9d4c9";
    return [
      part(
        rope(half * 2)
          .rotateZ(Math.PI / 2)
          .translate(0, y, back),
        color
      ),
      ...[-half, half].map((x) =>
        part(
          rope(depth)
            .rotateX(Math.PI / 2)
            .translate(x, y, (back + front) / 2),
          color
        )
      ),
    ];
  });
  const rails = [-0.3, 0.3].map((z) =>
    part(
      new BoxGeometry(REACH * 2 + 1.8, 0.05, 0.07).translate(0, 0.025, z),
      "#7d8490"
    )
  );
  return new Group().add(
    flagstones(9.6, 6, { tile: 1.2, color: "#7589a3" }),
    solidProp([...posts, ...ropes, ...rails])
  );
}

/** レールの上を動く、重い台座。 */
const pedestal = () =>
  solidProp([
    part(
      new CylinderGeometry(0.62, 0.72, 0.16, 28).translate(0, 0.15, 0),
      "#33363d"
    ),
    part(
      new CylinderGeometry(0.36, 0.6, 0.12, 28).translate(0, 0.29, 0),
      "#454a54"
    ),
    part(
      new CylinderGeometry(0.09, 0.09, 0.42, 14).translate(0, 0.52, 0),
      "#8b929e"
    ),
  ]);

/** 縫い目のある革の球。中心が原点。 */
function punchingBall() {
  const seam = () => new TorusGeometry(BALL + 0.002, 0.012, 6, 48);
  return solidProp([
    part(new SphereGeometry(BALL, 30, 22).scale(1, 1.06, 1), "#b23a34"),
    part(seam().scale(1, 1.06, 1), "#6b1f1c"),
    part(
      seam()
        .rotateY(Math.PI / 2)
        .scale(1, 1.06, 1),
      "#6b1f1c"
    ),
    part(
      new CylinderGeometry(0.12, 0.17, 0.12, 16).translate(0, -BALL - 0.02, 0),
      "#2f3138"
    ),
  ]);
}

/** 台座と球をつなぐコイル。stretch に、下の端の x と、上の端の位置を渡す。 */
function spring() {
  const turns = 8;
  const helix = new CatmullRomCurve3(
    Array.from({ length: turns * 12 + 1 }, (_, index) => {
      const angle = (index / 12) * TAU;
      return new Vector3(
        Math.cos(angle) * 0.15,
        (index / (turns * 12)) * SPRING_LENGTH,
        Math.sin(angle) * 0.15
      );
    })
  );
  const coil = new Mesh(
    new TubeGeometry(helix, turns * 20, 0.02, 7),
    standard(palette.amber, { roughness: 0.35, metalness: 0.3 })
  );
  coil.castShadow = true;
  coil.matrixAutoUpdate = false;
  const across = new Vector3(1, 0, 0);
  const along = new Vector3();
  const deep = new Vector3(0, 0, 1);
  const stretch = (bottom: number, top: Vector3) => {
    // 下の端を止めたまま、上の端が top に届くように傾けて伸ばす
    along.set(top.x - bottom, top.y - SPRING_BOTTOM, top.z);
    along.divideScalar(SPRING_LENGTH);
    coil.matrix
      .makeBasis(across, along, deep)
      .setPosition(bottom, SPRING_BOTTOM, 0);
  };
  return Object.assign(coil, { stretch });
}

/** 柱から飛び出すグローブ。place に、グローブの中心の位置を渡す。 */
function boxingGlove() {
  const leather = "#31589a";
  const glove = solidProp([
    part(
      new SphereGeometry(GLOVE_RADIUS, 22, 16).scale(1, 0.92, 0.86),
      leather
    ),
    part(
      new SphereGeometry(0.13, 14, 10)
        .scale(1.5, 0.9, 0.9)
        .translate(0.02, 0.13, 0.24),
      leather
    ),
    part(
      new CylinderGeometry(0.17, 0.2, 0.22, 18)
        .rotateZ(Math.PI / 2)
        .translate(-0.33, 0, 0),
      "#e4ded1"
    ),
  ]);
  const rod = solidProp([
    part(
      new CylinderGeometry(0.045, 0.045, 1, 12)
        .rotateZ(Math.PI / 2)
        .translate(0.5, 0, 0),
      "#8b929e"
    ),
  ]);
  const mount = solidProp([
    part(
      new CylinderGeometry(0.34, 0.4, 0.1, 20).translate(0, 0.05, 0),
      "#33363d"
    ),
    part(new BoxGeometry(0.16, 2, 0.16).translate(0, 1.05, 0), "#454a54"),
    part(new BoxGeometry(0.34, 0.3, 0.3).translate(0, REST, 0), "#5b616d"),
  ]);
  mount.position.x = MOUNT_X;
  rod.position.set(MOUNT_X, REST, 0);
  const place = (x: number, y: number) => {
    glove.position.set(x, y, 0);
    rod.scale.x = Math.max(0.1, x - 0.4 - MOUNT_X);
    rod.rotation.z = Math.atan2(y - REST, x - MOUNT_X);
  };
  return Object.assign(new Group().add(mount, rod, glove), { place });
}

export const demo: DemoModule = {
  alt: "ボクシングのリングに置いた、ばね付きのパンチングボール。台座が素早く左右に動いたり、グローブで叩いたりすると、球はばねで引き戻されながら揺れ、減衰で次第に止まる。グラフは横方向のずれの時間変化。",
  camera: { position: [0.3, 3.1, 7.6], target: [0, 1.25, 0] },
  studio: { floor: false },
  controls: [
    {
      type: "range",
      key: "stiffness",
      label: "ばね定数 k（硬さ）",
      min: 5,
      max: 250,
      step: 1,
      value: 90,
      format: (value) => `${value} N/m`,
    },
    {
      type: "range",
      key: "damping",
      label: "減衰係数 c",
      min: 0,
      max: 25,
      step: 0.1,
      value: 3.2,
      format: (value) => `${value.toFixed(1)} N·s/m`,
    },
    { type: "toggle", key: "move", label: "台座を動かす", value: true },
    { type: "button", key: "hit", label: "叩く" },
  ],
  legend: [
    { color: palette.amber, label: "ばね" },
    { color: palette.cyan, label: "横方向のずれ" },
  ],
  setup(context) {
    const { scene, params } = context;
    const base = pedestal();
    const ball = punchingBall();
    const glove = boxingGlove();
    const coil = spring();
    const collar = new Vector3();
    scene.add(boxingRing(), base, ball, glove, coil);

    const graph = historyGraph(context, {
      title: "横方向のずれ（m、直近 4 秒）",
      min: -2,
      max: 2,
      seconds: 4,
      series: [{ color: palette.cyan }],
    });
    /** 台座の真上からの、球の横のずれと速さ。 */
    let offset = 0;
    let velocity = 0;
    let anchor = -REACH;
    let clock = DASH + 1.5;
    /** 叩き始めてからの秒数。 */
    let sinceHit = STRIKE + RETURN;

    const moveAnchor = (dt: number) => {
      if (params["move"] !== true) {
        return;
      }
      clock += dt;
      const next = anchorX(clock % 3);
      // 台座の移動は、球から見ると逆向きのずれとして加わる
      offset -= next - anchor;
      anchor = next;
    };
    const punch = (dt: number) => {
      const before = sinceHit;
      sinceHit += dt;
      if (before < STRIKE && sinceHit >= STRIKE) {
        velocity += HIT_SPEED;
      }
      const reach =
        sinceHit < STRIKE
          ? sinceHit / STRIKE
          : 1 - clamp((sinceHit - STRIKE) / RETURN);
      const contact = anchor + offset - BALL - GLOVE_RADIUS * 0.9;
      glove.place(mix(GLOVE_REST, contact, reach), REST);
    };
    const draw = () => {
      const lean = -offset * 0.35;
      base.position.x = anchor;
      ball.position.set(anchor + offset, REST, 0);
      ball.rotation.z = lean;
      collar
        .set(0, -BALL - 0.06, 0)
        .applyAxisAngle(AXIS, lean)
        .add(ball.position);
      coil.stretch(anchor, collar);
    };

    return {
      action(key) {
        if (key === "hit") {
          sinceHit = 0;
        }
      },
      update({ dt }) {
        const k = Number(params["stiffness"]);
        const c = Number(params["damping"]);
        const m = 1;
        if (dt > 0) {
          moveAnchor(dt);
          punch(dt);
          const h = dt / SUBSTEPS;
          for (let step = 0; step < SUBSTEPS; step++) {
            velocity += ((-k * offset - c * velocity) / m) * h;
            offset += velocity * h;
          }
          if (Math.abs(offset) > MAX_OFFSET) {
            offset = Math.sign(offset) * MAX_OFFSET;
            velocity = 0;
          }
        }
        draw();
        graph.push([offset], dt);
        const zeta = c / (2 * Math.sqrt(k * m));
        context.readout("減衰比 ζ = c / 2√(km)", zeta.toFixed(2));
        context.readout(
          "固有振動数",
          `${(Math.sqrt(k / m) / TAU).toFixed(2)} Hz`
        );
        context.caption(describe(zeta));
      },
    };
  },
};
