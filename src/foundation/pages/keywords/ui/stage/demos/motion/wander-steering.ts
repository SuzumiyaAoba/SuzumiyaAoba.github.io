import { Vector3 } from "three";
import { limit } from "../../agents";
import { sheepFlock } from "../../creatures";
import { plantField } from "../../flora";
import {
  clamp,
  fbm2,
  marker,
  palette,
  polyline,
  rng,
  TAU,
  trail,
} from "../../kit";
import { meadow } from "../../meadow";
import { roundFence } from "../../paddock";
import type { DemoModule } from "../../types";

const COUNT = 14;
/** 羊が歩ける範囲の半径と、柵の半径（m）。 */
const ARENA = 4;
const FENCE = 4.35;
/** 柵のこの距離だけ手前から、中心へ戻す力を足す。 */
const MARGIN = 0.6;
const SPEED = 1.1;
/** 重なった羊を押し離す距離。 */
const BODY = 0.62;
/** 線を描く高さ。 */
const HEIGHT = 0.05;
/** 1 m 歩くごとに進む、脚の動きの位相（ラジアン）。 */
const STRIDE = 9;
/** 向きの変化を集計する時間（秒）。 */
const WINDOW = 1;

/** 柵の外の木と岩（x, z, 高さ）。 */
const TREES = [
  [-6.3, -3.1, 2.1],
  [-5.2, -4.4, 1.7],
  [6.1, -3.6, 2.3],
  [5, -4.6, 1.6],
  [7, 0.4, 1.5],
] as const;
const STONES = [
  [-6.6, 1.4, 0.55],
  [-6.1, 1.9, 0.3],
  [-5.6, 3.7, 0.35],
  [5.9, 3.2, 0.5],
  [0.6, -5, 0.4],
] as const;

type Mode = "wander" | "random";

const captions: Record<Mode, string> = {
  wander:
    "前方に置いた円の上で目標点を少しずつ動かし、それを追う。向きの変化が連続するので、気ままでも滑らかに歩き回る。",
  random:
    "毎フレーム無関係な方向へ引っ張ると、力が打ち消し合う。向きが小刻みに震えるだけで、ゆったりした曲がりにならない。",
};

const isMode = (value: unknown): value is Mode =>
  typeof value === "string" && Object.hasOwn(captions, value);

/** 直近 1 秒の向きの変化。total は変化の大きさの合計、net は差し引き（ラジアン）。 */
function turnMeter() {
  const steps: { dt: number; turn: number }[] = [];
  const push = (dt: number, turn: number) => {
    steps.push({ dt, turn });
    let elapsed = 0;
    for (const step of steps) {
      elapsed += step.dt;
    }
    while (steps.length > 1 && elapsed > WINDOW) {
      elapsed -= steps.shift()?.dt ?? 0;
    }
  };
  const read = () => {
    let total = 0;
    let net = 0;
    for (const { turn } of steps) {
      total += Math.abs(turn);
      net += turn;
    }
    return { total, net: Math.abs(net) };
  };
  return { push, read };
}

const degrees = (angle: number) => `${((angle * 180) / Math.PI).toFixed(0)}°`;

export const demo: DemoModule = {
  alt: "丸い柵の中の草地を歩き回る羊の群れ。ワンダー操舵では前方の円周上の目標点を少しずつずらして追うため、羊はゆるやかに曲がりながら気ままに歩く。毎フレームでたらめな方向を選ぶ方式に切り替えると、震えるような動きになる。",
  camera: { position: [0, 7.4, 8.1], target: [0, 0, 0.35] },
  studio: { floor: false },
  controls: [
    {
      type: "select",
      key: "mode",
      label: "方向の決め方",
      value: "wander",
      options: [
        { value: "wander", label: "ワンダー操舵" },
        { value: "random", label: "毎フレーム乱数" },
      ],
    },
    {
      type: "range",
      key: "distance",
      label: "円までの距離",
      min: 0.2,
      max: 3,
      step: 0.05,
      value: 1.4,
      format: (value) => `${value.toFixed(2)} m`,
      when: { key: "mode", is: ["wander"] },
    },
    {
      type: "range",
      key: "radius",
      label: "円の半径",
      min: 0.1,
      max: 1.5,
      step: 0.05,
      value: 0.6,
      format: (value) => `${value.toFixed(2)} m`,
      when: { key: "mode", is: ["wander"] },
    },
    {
      type: "range",
      key: "jitter",
      label: "揺らぎの強さ",
      min: 0,
      max: 6,
      step: 0.1,
      value: 2.4,
    },
  ],
  legend: [
    { color: palette.amber, label: "観察中の 1 匹と軌跡" },
    {
      color: palette.cyan,
      label: "ワンダー円と目標点",
      when: [{ key: "mode", is: ["wander"] }],
    },
  ],
  setup(context) {
    const { scene, params } = context;
    const random = rng(5);
    const trees = plantField("broadleaf", TREES.length);
    const stones = plantField("rock", STONES.length);
    const at = new Vector3();
    for (const [x, z, height] of TREES) {
      trees.plant(at.set(x, 0, z), height, x * 3);
    }
    for (const [x, z, height] of STONES) {
      stones.plant(at.set(x, 0, z), height, x * 3);
    }
    trees.commit();
    stones.commit();
    const sheep = sheepFlock(COUNT);
    scene.add(
      // 羊がよく通る柵の内側は、草がすり切れている
      meadow(
        17,
        11.6,
        (x, z) =>
          clamp(1 - Math.abs(Math.hypot(x, z) - ARENA + 0.4) / 0.7) *
          clamp(0.55 + fbm2(x * 0.9, z * 0.9 + 7) * 1.4)
      ),
      roundFence(FENCE),
      trees,
      stones,
      sheep
    );

    const positions = Array.from({ length: COUNT }, () => {
      const angle = random() * TAU;
      const radius = Math.sqrt(random()) * (ARENA - MARGIN);
      return new Vector3(Math.cos(angle) * radius, 0, Math.sin(angle) * radius);
    });
    const velocities = positions.map(() => {
      const angle = random() * TAU;
      return new Vector3(Math.cos(angle), 0, Math.sin(angle)).multiplyScalar(
        SPEED
      );
    });
    const wanderAngles = positions.map(() => random() * TAU);
    const strides = positions.map(() => random() * TAU);
    for (let index = 0; index < COUNT; index++) {
      sheep.paint(index, index === 0 ? palette.amber : "#ece7dc");
    }

    const circle = polyline([], palette.cyan, { width: 2.2 });
    const toCircle = polyline([], palette.cyan, {
      width: 1.6,
      dashed: true,
      dashSize: 0.08,
      gapSize: 0.06,
    });
    const wanderPoint = marker(palette.cyan, 0.075);
    const focusTrail = trail(260, palette.amber, {
      width: 3,
      fade: "#56683f",
    });
    scene.add(circle, toCircle, wanderPoint, focusTrail);

    const ahead = new Vector3();
    const target = new Vector3();
    const steer = new Vector3();
    const heading = new Vector3();
    const right = new Vector3();
    const gap = new Vector3();
    let turns = turnMeter();

    return {
      change(key) {
        if (key === "mode") {
          turns = turnMeter();
        }
      },
      update({ dt }) {
        const mode = isMode(params["mode"]) ? params["mode"] : "wander";
        const distance = Number(params["distance"]);
        const radius = Number(params["radius"]);
        const jitter = Number(params["jitter"]);
        for (const [index, position] of positions.entries()) {
          const velocity = velocities[index];
          if (!velocity) {
            continue;
          }
          const before = Math.atan2(velocity.x, velocity.z);
          heading.copy(velocity).normalize();
          if (mode === "wander") {
            steerToWanderTarget({
              index,
              jitter,
              dt,
              position,
              velocity,
              distance,
              radius,
            });
          } else {
            // 比較用：毎フレームまったく新しい方向へ引っ張る
            const angle = random() * TAU;
            steer
              .set(Math.cos(angle), 0, Math.sin(angle))
              .multiplyScalar(SPEED * jitter * 4);
          }
          keepInside(position);
          velocity.addScaledVector(limit(steer, 12), dt);
          velocity.setLength(SPEED);
          position.addScaledVector(velocity, dt);
          if (index === 0 && dt > 0) {
            const after = Math.atan2(velocity.x, velocity.z);
            const turn = after - before;
            turns.push(dt, Math.atan2(Math.sin(turn), Math.cos(turn)));
          }
        }
        separate();
        for (const [index, position] of positions.entries()) {
          const velocity = velocities[index];
          if (velocity) {
            const stride = (strides[index] ?? 0) + SPEED * STRIDE * dt;
            strides[index] = stride;
            sheep.set(index, position, velocity, { phase: stride, swing: 0.6 });
          }
        }
        sheep.commit();
        const [focus] = positions;
        if (focus) {
          focusTrail.push(focus.clone().setY(HEIGHT));
        }
        const wander = mode === "wander";
        circle.visible = wander;
        toCircle.visible = wander;
        wanderPoint.visible = wander;
        const { total, net } = turns.read();
        context.readout("直近 1 秒に曲がった角度の合計", degrees(total));
        context.readout("うち差し引きの変化", degrees(net));
        context.caption(captions[mode]);
      },
    };

    /** 柵へ近づきすぎた羊に、中心へ戻す力を足す。 */
    function keepInside(position: Vector3) {
      const over = Math.hypot(position.x, position.z) - (ARENA - MARGIN);
      if (over > 0) {
        steer.addScaledVector(position.clone().normalize(), -over * 12);
      }
    }

    /** 重なった羊どうしを、半分ずつ押し離す。 */
    function separate() {
      for (const [index, position] of positions.entries()) {
        for (const other of positions.slice(index + 1)) {
          gap.copy(position).sub(other);
          const overlap = BODY - gap.length();
          if (overlap > 0) {
            gap.setLength(overlap * 0.15);
            position.add(gap);
            other.sub(gap);
          }
        }
      }
    }

    function steerToWanderTarget(sheepState: {
      index: number;
      jitter: number;
      dt: number;
      position: Vector3;
      velocity: Vector3;
      distance: number;
      radius: number;
    }) {
      const { index, jitter, dt, position, velocity, distance, radius } =
        sheepState;
      // 円周上の目標点の角度（進む向きから測る）を少しずつ乱数でずらす。積み重ねた乱数の
      // ばらつきは回数の平方根に比例するので、dt ではなく √dt を掛けるとフレームレートに依存しない
      const angle =
        (wanderAngles[index] ?? 0) +
        (random() - 0.5) * 2 * jitter * Math.sqrt(dt);
      wanderAngles[index] = angle;
      ahead.copy(position).addScaledVector(heading, distance);
      right.set(-heading.z, 0, heading.x);
      target
        .copy(ahead)
        .addScaledVector(heading, Math.cos(angle) * radius)
        .addScaledVector(right, Math.sin(angle) * radius);
      steer
        .copy(target)
        .sub(position)
        .setLength(SPEED)
        .sub(velocity)
        .multiplyScalar(3);
      if (index !== 0) {
        return;
      }
      circle.setPoints(
        Array.from({ length: 49 }, (_, sample) => {
          const turn = (sample / 48) * TAU;
          return new Vector3(
            ahead.x + Math.cos(turn) * radius,
            HEIGHT,
            ahead.z + Math.sin(turn) * radius
          );
        })
      );
      toCircle.setPoints([
        position.clone().setY(HEIGHT),
        ahead.clone().setY(HEIGHT),
      ]);
      wanderPoint.position.copy(target).setY(HEIGHT);
    }
  },
};
