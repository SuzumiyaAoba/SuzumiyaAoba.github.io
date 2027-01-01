import { Color, PointLight, Vector3 } from "three";
import { palette, rng, TAU } from "../../kit";
import { particleSystem } from "../../particles";
import { shiftScene } from "../../widgets";
import type { DemoModule } from "../../types";

const CAPACITY = 5000;
const GRAVITY = 4.5;
/** 玉だけは重力を強くし、1.4 秒ほどで頂点に着くようにする。 */
const ROCKET_GRAVITY = 5.6;
const TRAIL_PER_SECOND = 180;
const STARS_PER_BURST = 140;
/** 開く前に進めておく時間と、その刻み（秒）。 */
const WARM_UP = 3.3;
const WARM_UP_STEP = 1 / 60;

const Kind = {
  Rocket: 0,
  Trail: 1,
  Star: 2,
  Crackle: 3,
} as const;
type Kind = (typeof Kind)[keyof typeof Kind];

/** 寿命が尽きた粒子。子の放出に使う位置と速度を、消えた時点の値で写しておく。 */
type Ended = { kind: number; position: Vector3; velocity: Vector3 };

const drags = {
  [Kind.Rocket]: 0,
  [Kind.Trail]: 2.5,
  [Kind.Star]: 1.6,
  [Kind.Crackle]: 0.1,
} as const;

const starColors = [
  "#ff5a7a",
  "#ffd166",
  "#5aa9ff",
  "#7dffb2",
  "#c49bff",
  "#ff9b54",
];

/** 粒子の明るさ。星だけは、またたきながら消える。t は寿命に対する経過の割合。 */
const fadeOf = (type: Kind, t: number, current: number, index: number) => {
  if (type === Kind.Star) {
    const twinkle = 0.7 + 0.3 * Math.sin(current * 30 + index);
    return Math.min(1, current * 6) * (1 - t) ** 1.5 * twinkle;
  }
  return 1 - t * (type === Kind.Rocket ? 0.4 : 1);
};

function describe(trail: boolean, burst: boolean, crackle: boolean) {
  if (!burst) {
    return "消滅時のイベントがないので、玉は上って消えるだけ。星が生まれず、その先の連鎖も起きない。";
  }
  if (!crackle) {
    return "玉の消滅を合図に星が開く。星には消滅時のイベントがないので、連鎖はここで終わる。";
  }
  return trail
    ? "玉の移動中に尾、玉の消滅で星、星の消滅でパチパチが生まれる。親に起きたことが、子の放出の合図になる。"
    : "移動中のイベントを切ると、尾が出なくなる。玉の消滅で星が開くところは変わらない。";
}

export const demo: DemoModule = {
  alt: "夜空に打ち上がる花火のデモ。上昇する玉（親の粒子）は移動中に火の粉の尾を出し、頂点で寿命を迎えると色とりどりの星を放射状に放つ。星が消えるときにはさらに小さなパチパチという光が生まれる。サブエミッターをそれぞれ切り替えて効果を確かめられる。",
  camera: { position: [0, 3.6, 12.5], target: [0, 4.6, 0] },
  bloom: { strength: 1.2, radius: 0.6, threshold: 0.4 },
  studio: { background: "#04060b", fog: false },
  controls: [
    {
      type: "toggle",
      key: "trail",
      label: "上昇中に尾を出す（移動イベント）",
      value: true,
    },
    {
      type: "toggle",
      key: "burst",
      label: "消滅時に星を放つ（消滅イベント）",
      value: true,
    },
    {
      type: "toggle",
      key: "crackle",
      label: "星の消滅時にパチパチ（孫）",
      value: true,
    },
    { type: "toggle", key: "auto", label: "自動で打ち上げる", value: true },
    { type: "button", key: "launch", label: "打ち上げ" },
  ],
  legend: [
    { color: "#ffb86b", label: "玉と尾（親と、移動中に出る子）" },
    {
      color: "#ff5a7a",
      label: "星（玉の消滅で生まれる子）",
      when: [{ key: "burst", is: [true] }],
    },
    {
      color: palette.ink,
      label: "パチパチ（星の消滅で生まれる孫）",
      when: [{ key: "crackle", is: [true] }],
    },
  ],
  setup(context) {
    const { scene, params } = context;
    shiftScene(context, {
      wide: { right: 0, down: 0 },
      narrow: { right: 0, down: 0, zoom: 1.3 },
    });
    const random = rng(11);
    const system = particleSystem({
      capacity: CAPACITY,
      mode: "stretched",
      stretch: 0.12,
    });
    scene.add(system);
    const flash = new PointLight("#ffd9a0", 0, 30, 1.2);
    scene.add(flash);

    const kind = Array.from({ length: CAPACITY }, (): Kind => Kind.Trail);
    const age = new Float32Array(CAPACITY);
    const life = new Float32Array(CAPACITY).fill(-1);
    const baseColor = new Float32Array(CAPACITY * 3);
    const size = new Float32Array(CAPACITY);
    /** 尾の粒子のうち、まだ出していない端数。 */
    const trailDebt = new Float32Array(CAPACITY);
    let cursor = 0;
    let launchTimer = 0;
    let events = 0;
    const color = new Color();
    const offset = new Vector3();
    const position = new Vector3();
    const climbing: number[] = [];
    const ended: Ended[] = [];

    const spawn = (
      type: Kind,
      origin: Vector3,
      velocity: readonly [number, number, number],
      lifetime: number,
      radius: number
    ) => {
      const index = cursor;
      cursor = (cursor + 1) % CAPACITY;
      kind[index] = type;
      age[index] = 0;
      life[index] = lifetime;
      size[index] = radius;
      trailDebt[index] = 0;
      system.positions.set([origin.x, origin.y, origin.z], index * 3);
      system.velocities.set(velocity, index * 3);
      baseColor.set([color.r, color.g, color.b], index * 3);
    };

    const launch = () => {
      const apex = 4.8 + random() * 1.8;
      const speed = Math.sqrt(2 * ROCKET_GRAVITY * apex);
      color.set("#ffe2b0").multiplyScalar(2);
      offset.set((random() - 0.5) * 6, 0.1, (random() - 0.5) * 2);
      spawn(
        Kind.Rocket,
        offset,
        [(random() - 0.5) * 1.2, speed, (random() - 0.5) * 0.6],
        speed / ROCKET_GRAVITY,
        0.07
      );
    };

    /** 移動イベント：1 秒あたりの個数から今のフレームの個数を決め、端数は次へ持ち越す。 */
    const emitTrail = (index: number, dt: number) => {
      const due = (trailDebt[index] ?? 0) + dt * TRAIL_PER_SECOND;
      const count = Math.floor(due);
      trailDebt[index] = due - count;
      color.set("#ffb86b").multiplyScalar(1.6);
      for (let spark = 0; spark < count; spark++) {
        // フレームの間に通った道のりへ散らす
        const back = random() * dt;
        offset
          .fromArray(system.velocities, index * 3)
          .multiplyScalar(-back)
          .add(position.fromArray(system.positions, index * 3));
        spawn(
          Kind.Trail,
          offset,
          [(random() - 0.5) * 0.8, -0.5 - random(), (random() - 0.5) * 0.8],
          0.4 + random() * 0.4,
          0.03
        );
      }
    };

    /** 玉の消滅イベント：球面上の向きに、玉の速度を足して星を放つ。 */
    const emitStars = (parent: Ended) => {
      events++;
      color
        .set(starColors[Math.floor(random() * starColors.length)] ?? "#fff")
        .multiplyScalar(3.2);
      const speed = 3 + random() * 1.5;
      for (let star = 0; star < STARS_PER_BURST; star++) {
        const theta = random() * TAU;
        const phi = Math.acos(2 * random() - 1);
        const s = speed * (0.85 + random() * 0.3);
        spawn(
          Kind.Star,
          parent.position,
          [
            parent.velocity.x + Math.sin(phi) * Math.cos(theta) * s,
            parent.velocity.y + Math.cos(phi) * s,
            parent.velocity.z + Math.sin(phi) * Math.sin(theta) * s,
          ],
          1.3 + random() * 0.6,
          0.11
        );
      }
    };

    /** 星の消滅イベント：小さな光を 3 粒だけ散らす。 */
    const emitCrackle = (parent: Ended) => {
      events++;
      color.set("#ffffff").multiplyScalar(3);
      for (let spark = 0; spark < 3; spark++) {
        spawn(
          Kind.Crackle,
          parent.position,
          [
            (random() - 0.5) * 1.5,
            (random() - 0.5) * 1.5,
            (random() - 0.5) * 1.5,
          ],
          0.15 + random() * 0.15,
          0.035
        );
      }
    };

    /** 全体を dt だけ進める。返す値は、生きている粒子の数。 */
    const step = (dt: number) => {
      if (params["auto"] === true) {
        launchTimer += dt;
        if (launchTimer > 0.9) {
          launchTimer = 0;
          launch();
        }
      }
      const alive = advance(dt);
      // 子を生むのは全粒子を更新したあと。途中で足すと、子だけ 1 フレーム先に進む。
      if (params["trail"] === true) {
        for (const index of climbing) {
          emitTrail(index, dt);
        }
      }
      let flashLevel = 0;
      for (const parent of ended) {
        if (parent.kind === Kind.Rocket && params["burst"] === true) {
          emitStars(parent);
          flash.position.copy(parent.position);
          flashLevel = 1;
        } else if (
          parent.kind === Kind.Star &&
          params["crackle"] === true &&
          random() < 0.25
        ) {
          emitCrackle(parent);
        }
      }
      flash.intensity = Math.max(
        flash.intensity * Math.exp(-dt * 6),
        flashLevel * 22
      );
      return alive;
    };
    // 開いた時点で花火が見えるように、少しだけ先に進めておく
    for (let time = 0; time < WARM_UP; time += WARM_UP_STEP) {
      step(WARM_UP_STEP);
    }

    return {
      action(key) {
        if (key === "launch") {
          launch();
        }
      },
      update({ dt }) {
        const alive = step(dt);
        system.setCount(CAPACITY);
        system.commit();
        context.readout("生きている粒子", `${alive}`);
        context.readout("発生した消滅イベント", `${events}`);
        context.caption(
          describe(
            params["trail"] === true,
            params["burst"] === true,
            params["crackle"] === true
          )
        );
      },
    };

    /** 全粒子を dt だけ進め、上昇中の玉と、消えた粒子を記録する。 */
    function advance(dt: number) {
      climbing.length = 0;
      ended.length = 0;
      let alive = 0;
      for (let index = 0; index < CAPACITY; index++) {
        const lifetime = life[index] ?? -1;
        if (lifetime < 0) {
          system.sizes[index] = 0;
          continue;
        }
        const current = (age[index] ?? 0) + dt;
        age[index] = current;
        const type = kind[index] ?? Kind.Trail;
        if (current >= lifetime) {
          life[index] = -1;
          system.sizes[index] = 0;
          if (type === Kind.Rocket || type === Kind.Star) {
            ended.push({
              kind: type,
              position: new Vector3().fromArray(system.positions, index * 3),
              velocity: new Vector3().fromArray(system.velocities, index * 3),
            });
          }
          continue;
        }
        alive++;
        integrate(index, type, dt);
        if (type === Kind.Rocket) {
          climbing.push(index);
        }
        paint(index, type, current, lifetime);
      }
      return alive;
    }

    function integrate(index: number, type: Kind, dt: number) {
      const keep = Math.exp(-drags[type] * dt);
      const fall = (type === Kind.Rocket ? ROCKET_GRAVITY : GRAVITY) * dt;
      for (let axis = 0; axis < 3; axis++) {
        const at = index * 3 + axis;
        const velocity =
          (system.velocities[at] ?? 0) * keep - (axis === 1 ? fall : 0);
        system.velocities[at] = velocity;
        system.positions[at] = (system.positions[at] ?? 0) + velocity * dt;
      }
    }

    function paint(
      index: number,
      type: Kind,
      current: number,
      lifetime: number
    ) {
      const t = current / lifetime;
      const fade = fadeOf(type, t, current, index);
      system.sizes[index] =
        (size[index] ?? 0.05) * (type === Kind.Crackle ? 1 + t : 1);
      system.colors.set(
        [
          (baseColor[index * 3] ?? 1) * fade,
          (baseColor[index * 3 + 1] ?? 1) * fade,
          (baseColor[index * 3 + 2] ?? 1) * fade,
          fade,
        ],
        index * 4
      );
    }
  },
};
