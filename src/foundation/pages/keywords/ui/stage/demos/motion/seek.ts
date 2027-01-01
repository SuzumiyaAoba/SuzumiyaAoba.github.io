import {
  BoxGeometry,
  ConeGeometry,
  CylinderGeometry,
  Group,
  Mesh,
  RingGeometry,
  Vector3,
} from "three";
import { limit } from "../../agents";
import { tugboat, wake } from "../../boat";
import { part, plantField, solidProp } from "../../flora";
import { arrow, clamp, palette, rng, standard } from "../../kit";
import { lake } from "../../lake";
import { meadow } from "../../meadow";
import type { DemoModule } from "../../types";

/** 船の進む列の、目標からのずれ（m）。奥がシーク、手前がアライバル。 */
const LANE = 1.5;
/** 希望速度との差を埋める速さ（1/秒）。 */
const RESPONSE = 4;
/** 船首の向きを変えられる速さ（ラジアン/秒）。 */
const TURN_RATE = 3.4;
/** 目標を自動で動かす間隔（秒）。 */
const INTERVAL = 6;
/** 計算の刻みを細かくする回数。 */
const SUBSTEPS = 4;
/** 矢印を描く高さと、長さの倍率。 */
const ARROW_HEIGHT = 0.85;
const VELOCITY_SCALE = 0.5;
const FORCE_SCALE = 0.35;
/** これより小さい速度や力は、矢印を描かない。 */
const MIN_ARROW = 0.2;

const TREES = [
  [-7.2, -6, 2],
  [-5.6, -6.6, 1.6],
  [-1.4, -6.7, 1.5],
  [3.6, -6.5, 1.9],
  [5.4, -6.1, 1.5],
  [7.3, -6.6, 2.1],
] as const;
const ROCKS = [
  [-3.4, -5.4, 0.7],
  [-2.8, -5.2, 0.4],
  [6.4, -5.3, 0.6],
  [1.9, -5.3, 0.45],
] as const;

/** 岸から伸びる木の桟橋。 */
function pier() {
  const planks = Array.from({ length: 8 }, (_, index) =>
    part(
      new BoxGeometry(0.9, 0.05, 0.21).translate(0, 0.22, index * 0.235),
      index % 2 === 0 ? "#9a7b57" : "#8a6c4b"
    )
  );
  const posts = [
    [-0.4, 0.3],
    [0.4, 0.3],
    [-0.4, 1.6],
    [0.4, 1.6],
  ].map(([x = 0, z = 0]) =>
    part(
      new CylinderGeometry(0.05, 0.05, 0.8, 7).translate(x, 0.05, z),
      "#6d543a"
    )
  );
  return solidProp([...planks, ...posts]);
}

/** 奥の岸：草地と木、岩、桟橋。 */
function shore() {
  const bank = meadow(17, 2.6);
  bank.position.set(0, 0.14, -6.4);
  const trees = plantField("broadleaf", TREES.length);
  const rocks = plantField("rock", ROCKS.length);
  const at = new Vector3();
  for (const [x, z, height] of TREES) {
    trees.plant(at.set(x, 0.14, z), height, x * 3);
  }
  for (const [x, z, size] of ROCKS) {
    rocks.plant(at.set(x, -0.04, z), size, x * 5);
  }
  trees.commit();
  rocks.commit();
  const dock = pier();
  dock.position.set(0.4, 0, -5.5);
  return new Group().add(bank, trees, rocks, dock);
}

/** 水の上に浮かぶ、行き先の印。 */
function waypoint(color: string) {
  const glow = standard(color, { emissive: 1 });
  const pointer = new Mesh(
    new ConeGeometry(0.17, 0.36, 4).rotateX(Math.PI),
    glow
  );
  const ring = new Mesh(
    new RingGeometry(0.2, 0.28, 32).rotateX(-Math.PI / 2),
    glow
  );
  ring.position.y = 0.02;
  return Object.assign(new Group().add(pointer, ring), { pointer });
}

export const demo: DemoModule = {
  alt: "湖の上で、同じ形の目標へ向かう 2 隻の引き船。シークだけの赤い船は全速力のまま目標を通り過ぎては引き返し、アライバルの水色の船は減速円に入ると速度を落として目標で止まる。",
  camera: { position: [0, 8.2, 7.4], target: [0, 0, -0.25] },
  studio: { floor: false },
  controls: [
    {
      type: "range",
      key: "radius",
      label: "減速を始める距離（アライバル）",
      min: 0.3,
      max: 4,
      step: 0.1,
      value: 2,
      format: (value) => `${value.toFixed(1)} m`,
    },
    {
      type: "range",
      key: "maxSpeed",
      label: "最高速度",
      min: 1,
      max: 5,
      step: 0.1,
      value: 2.4,
      format: (value) => `${value.toFixed(1)} m/s`,
    },
    {
      type: "range",
      key: "maxForce",
      label: "最大操舵力（曲がる力）",
      min: 0.5,
      max: 10,
      step: 0.1,
      value: 3,
      format: (value) => `${value.toFixed(1)} m/s²`,
    },
    {
      type: "toggle",
      key: "vectors",
      label: "希望速度と操舵ベクトル",
      value: true,
    },
    { type: "toggle", key: "auto", label: "目標を自動で動かす", value: true },
  ],
  legend: [
    { color: palette.coral, label: "シーク（奥の列）" },
    { color: palette.cyan, label: "シーク＋アライバル（手前の列）" },
    {
      color: palette.ink,
      label: "希望速度（白）",
      when: [{ key: "vectors", is: [true] }],
    },
    {
      color: palette.amber,
      label: "操舵力（黄）",
      when: [{ key: "vectors", is: [true] }],
    },
  ],
  hint: "水面をクリックすると、その点の奥と手前に 2 隻の目標が移ります。",
  setup(context) {
    const { scene, params } = context;
    const random = rng(8);
    const water = lake(17, 10.4);
    scene.add(water, shore());
    const target = new Vector3(2.6, 0, 0.2);

    const boats = [false, true].map((arrives) => {
      const color = arrives ? palette.cyan : palette.coral;
      const hull = tugboat(arrives ? "#2f9d94" : "#c2453d");
      const foam = wake();
      const goal = waypoint(color);
      const desired = arrow(palette.ink, { radius: 0.03 });
      const steering = arrow(palette.amber, { radius: 0.034 });
      scene.add(hull, foam, goal, desired, steering);
      return {
        arrives,
        lane: arrives ? LANE : -LANE,
        position: new Vector3(-4, 0, arrives ? 2.2 : -2.2),
        velocity: new Vector3(),
        force: new Vector3(),
        wanted: new Vector3(),
        heading: Math.PI / 2,
        hull,
        foam,
        goal,
        desired,
        steering,
      };
    });
    type Boat = (typeof boats)[number];
    const ring = new Mesh(
      new RingGeometry(0.985, 1, 96).rotateX(-Math.PI / 2),
      standard(palette.cyan, { emissive: 0.9 })
    );
    scene.add(ring);

    let timer = 0;
    context.onPick((point) => {
      context.setParam("auto", false);
      target.set(clamp(point.x, -6, 6), 0, clamp(point.z, -3, 3));
    });

    const steer = (boat: Boat, dt: number) => {
      const maxSpeed = Number(params["maxSpeed"]);
      const radius = Number(params["radius"]);
      const { wanted, force, position, velocity } = boat;
      wanted
        .copy(target)
        .setZ(target.z + boat.lane)
        .sub(position);
      const distance = wanted.length();
      const slows = boat.arrives && distance < radius;
      const speed = slows ? maxSpeed * (distance / radius) : maxSpeed;
      wanted.setLength(distance > 1e-4 ? speed : 0);
      force.copy(wanted).sub(velocity).multiplyScalar(RESPONSE);
      limit(force, Number(params["maxForce"]));
      velocity.addScaledVector(force, dt);
      limit(velocity, maxSpeed);
      position.addScaledVector(velocity, dt);
    };

    const nose = new Vector3();
    const draw = (boat: Boat, dt: number, time: number) => {
      const { position, velocity, hull } = boat;
      // 船首は、進む向きへ少し遅れて向く。ほとんど止まっている間は、前の向きのまま
      if (velocity.length() > 0.12) {
        const turn = Math.atan2(velocity.x, velocity.z) - boat.heading;
        const shortest = Math.atan2(Math.sin(turn), Math.cos(turn));
        boat.heading += clamp(shortest, -TURN_RATE * dt, TURN_RATE * dt);
      }
      nose.set(Math.sin(boat.heading), 0, Math.cos(boat.heading));
      hull.position.copy(position);
      hull.position.y = Math.sin(time * 2 + boat.lane) * 0.02;
      hull.rotation.set(0, boat.heading, Math.sin(time * 1.6) * 0.02);
      boat.foam.advance(dt, position, nose);
      boat.goal.position.copy(target).setZ(target.z + boat.lane);
      boat.goal.pointer.position.y = 1.35 + Math.sin(time * 3) * 0.08;
      boat.goal.pointer.rotation.y = time * 1.5;
      const from = position.clone().setY(ARROW_HEIGHT);
      const shows = params["vectors"] === true;
      boat.desired.visible = shows && boat.wanted.length() > MIN_ARROW;
      boat.steering.visible = shows && boat.force.length() > MIN_ARROW;
      boat.desired.set(
        from,
        boat.wanted.clone().multiplyScalar(VELOCITY_SCALE)
      );
      boat.steering.set(from, boat.force.clone().multiplyScalar(FORCE_SCALE));
    };

    return {
      update({ dt, time }) {
        water.advance(time);
        timer += dt;
        if (params["auto"] === true && timer > INTERVAL) {
          timer = 0;
          target.set((random() - 0.5) * 9, 0, (random() - 0.5) * 2.6);
        }
        const steps = dt > 0 ? SUBSTEPS : 0;
        for (const boat of boats) {
          for (let step = 0; step < steps; step++) {
            steer(boat, dt / SUBSTEPS);
          }
          draw(boat, dt, time);
        }
        ring.position.set(target.x, 0.015, target.z + LANE);
        ring.scale.setScalar(Number(params["radius"]));
        const [seeker, arriver] = boats;
        if (seeker && arriver) {
          context.readout(
            "シークの速さ",
            `${seeker.velocity.length().toFixed(2)} m/s`
          );
          context.readout(
            "アライバルの速さ",
            `${arriver.velocity.length().toFixed(2)} m/s`
          );
          context.readout(
            "アライバルの残り距離",
            `${arriver.position.distanceTo(arriver.goal.position).toFixed(2)} m`
          );
        }
        context.caption(
          "操舵力は、希望速度と現在の速度の差から決める。シークは常に全速の希望速度を出すので止まれない。アライバルは減速円の中で、希望速度を距離に比例して小さくする。"
        );
      },
    };
  },
};
