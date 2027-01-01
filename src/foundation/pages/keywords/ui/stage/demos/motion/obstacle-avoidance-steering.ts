import { Vector3 } from "three";
import { limit } from "../../agents";
import { fishSchool } from "../../creatures";
import { clamp, palette, rng, segments } from "../../kit";
import { boulder } from "../../rocks";
import { undersea } from "../../undersea";
import type { DemoModule } from "../../types";

const AGENTS = 28;
const AGENT_RADIUS = 0.18;
/** 魚が泳ぐ高さと、岩の高さ（m）。 */
const HEIGHT = 0.5;
const ROCK_HEIGHT = 1.15;
const FISH_SCALE = 1.35;
const START_X = -5.6;
const END_X = 5.6;

type Pillar = { center: Vector3; radius: number };

/** 泳ぐ速さ 1 m/s あたりに進む、くねりの位相（ラジアン/秒）。 */
const WAG = 7;
/** 魚の体の色。 */
const SCALES = ["#f2c46b", "#f5d79a", "#ecb04c"];
/** 泳ぐ範囲の外に置く岩と海藻（x, z, 大きさ）。 */
const SEA_FLOOR = {
  rocks: [
    [-6.6, -3.9, 1.1],
    [-5.4, -4.4, 0.7],
    [5.9, -4.1, 1],
    [7, -2.9, 0.7],
    [-7, 3.7, 0.8],
    [6.6, 3.9, 0.9],
    [1.2, -4.7, 0.9],
  ],
  weeds: [
    [-5.9, -3.5, 1],
    [-3.6, -4.3, 1.1],
    [-1, -4.4, 0.9],
    [2.4, -4.4, 1.2],
    [4.8, -4.3, 0.9],
    [6.4, -3.3, 1],
    [-6.2, 3.9, 0.7],
    [5.7, 4.1, 0.7],
    [-7.2, 0.5, 0.9],
  ],
} as const;

/** 泳ぎ始める所と泳ぎ終わる所で、魚が急に現れたり消えたりしないようにする倍率。 */
const entrance = (x: number) =>
  clamp((x - START_X) / 0.7) * clamp((END_X - x) / 0.7);

export const demo: DemoModule = {
  alt: "大きな岩が並ぶ海底を、左から右へ横切る魚の群れ。1 匹ずつが進行方向に触角のような先読み線を伸ばし、岩に触れそうなら横へ舵を切ってよける。回避をオフにすると岩にぶつかって詰まる。",
  camera: { position: [0, 8, 5.9], target: [0, 0.2, 0.15] },
  studio: { floor: false },
  controls: [
    { type: "toggle", key: "avoid", label: "障害物回避", value: true },
    {
      type: "range",
      key: "lookAhead",
      label: "先読みの長さ",
      min: 0.3,
      max: 3,
      step: 0.05,
      value: 1.4,
      format: (value) => `${value.toFixed(2)} m`,
      hint: "短いと直前で急旋回し、長いと早めに大きく迂回します。",
    },
    {
      type: "range",
      key: "strength",
      label: "回避の強さ",
      min: 1,
      max: 30,
      step: 0.5,
      value: 14,
    },
    { type: "toggle", key: "feelers", label: "先読み線を表示", value: true },
  ],
  legend: [
    {
      color: palette.ink,
      label: "先読み線（何もない）",
      when: [{ key: "feelers", is: [true] }],
    },
    {
      color: palette.coral,
      label: "先読み線（岩を検知）",
      when: [{ key: "feelers", is: [true] }],
    },
  ],
  setup(context) {
    const { scene, params } = context;
    const random = rng(31);
    const pillars: Pillar[] = [];
    for (let attempt = 0; pillars.length < 11 && attempt < 400; attempt++) {
      const center = new Vector3(
        (random() - 0.5) * 7.5,
        0,
        (random() - 0.5) * 5.6
      );
      const radius = 0.3 + random() * 0.35;
      if (
        pillars.every(
          (pillar) =>
            pillar.center.distanceTo(center) > pillar.radius + radius + 0.7
        )
      ) {
        pillars.push({ center, radius });
      }
    }
    for (const { center, radius } of pillars) {
      const rock = boulder(radius, ROCK_HEIGHT);
      rock.position.set(center.x, 0, center.z);
      rock.rotation.y = center.x * 5;
      scene.add(rock);
    }
    const agents = fishSchool(AGENTS);
    scene.add(
      undersea(context, { width: 32, depth: 24, fog: [12, 26], ...SEA_FLOOR }),
      agents
    );
    const positions = Array.from(
      { length: AGENTS },
      (_, index) =>
        new Vector3(
          START_X + random() * (END_X - START_X),
          HEIGHT,
          (index / AGENTS - 0.5) * 5.4
        )
    );
    const velocities = positions.map(() => new Vector3(1.4, 0, 0));
    const lanes = positions.map((position) => position.z);
    const wags = positions.map(() => random() * 6);
    const quiet = segments([], palette.ink, { width: 1.4, opacity: 0.45 });
    const alert = segments([], palette.coral, { width: 2.6 });
    scene.add(quiet, alert);

    const desired = new Vector3();
    const steer = new Vector3();
    const ahead = new Vector3();
    const toCenter = new Vector3();
    const closest = new Vector3();
    const heading = new Vector3();
    let bumps = 0;

    return {
      update({ dt }) {
        const avoid = params["avoid"] === true;
        const lookAhead = Number(params["lookAhead"]);
        const strength = Number(params["strength"]);
        const quietPoints: Vector3[] = [];
        const alertPoints: Vector3[] = [];
        advanceSteeringAgents(
          lookAhead,
          avoid,
          strength,
          dt,
          alertPoints,
          quietPoints
        );
        agents.commit();
        const showFeelers = params["feelers"] === true;
        quiet.visible = showFeelers && quietPoints.length > 0;
        alert.visible = showFeelers && alertPoints.length > 0;
        if (quiet.visible) {
          quiet.setPoints(quietPoints);
        }
        if (alert.visible) {
          alert.setPoints(alertPoints);
        }
        context.readout("岩を検知している魚", `${alertPoints.length / 2} 匹`);
        context.readout("岩に触れていた時間（合計）", `${bumps.toFixed(1)} 秒`);
        context.caption(
          avoid
            ? "進行方向に伸ばした先読み線が岩にかかったら、岩から離れる横向きの力を足す。目標へ向かう力と合成され、流れるように迂回する。"
            : "回避なし：目標へまっすぐ進む力しかないので、岩に正面からぶつかり、押し戻されながら滑るように回り込むしかない。"
        );
      },
    };

    function advanceSteeringAgents(
      lookAhead: number,
      avoid: boolean,
      strength: number,
      dt: number,
      alertPoints: Vector3[],
      quietPoints: Vector3[]
    ) {
      for (let index = 0; index < AGENTS; index++) {
        const position = positions[index];
        const velocity = velocities[index];
        if (!(position && velocity)) {
          continue;
        }
        // 目標：右へ進みつつ自分の列（z）に戻る
        desired.set(1.6, 0, ((lanes[index] ?? 0) - position.z) * 0.8);
        steer.copy(desired).sub(velocity).multiplyScalar(2);
        heading.copy(velocity).normalize();
        ahead.copy(position).addScaledVector(heading, lookAhead);
        let threat: Pillar | undefined;
        let nearest = Number.POSITIVE_INFINITY;
        ({ nearest, threat } = findThreateningPillar(
          position,
          lookAhead,
          nearest,
          threat
        ));
        steerAwayFromThreat(threat, avoid, strength, nearest, lookAhead);
        velocity.addScaledVector(limit(steer, 30), dt);
        limit(velocity, 2.2);
        position.addScaledVector(velocity, dt);
        // 岩にめり込んだら押し戻す（回避しない場合はここで詰まる）
        for (const pillar of pillars) {
          toCenter.copy(position).sub(pillar.center.clone().setY(HEIGHT));
          const overlap = pillar.radius + AGENT_RADIUS - toCenter.length();
          if (overlap > 0) {
            position.addScaledVector(toCenter.normalize(), overlap);
            velocity.addScaledVector(toCenter, -velocity.dot(toCenter));
            bumps += dt;
          }
        }
        if (position.x > END_X) {
          position.x = START_X;
        }
        wags[index] = (wags[index] ?? 0) + velocity.length() * WAG * dt;
        agents.set(index, position, velocity, {
          scale: FISH_SCALE * entrance(position.x),
          phase: -(wags[index] ?? 0),
          swing: 0.035,
        });
        agents.paint(index, SCALES[index % SCALES.length] ?? "#ffffff");
        (threat ? alertPoints : quietPoints).push(
          position.clone(),
          ahead.clone()
        );
      }
    }

    function steerAwayFromThreat(
      threat: Pillar | undefined,
      avoid: boolean,
      strength: number,
      nearest: number,
      lookAhead: number
    ) {
      if (threat && avoid) {
        // 岩の中心から見て先読み点が外れる向きへ、横方向の力をかける
        const away = ahead.clone().sub(threat.center.clone().setY(HEIGHT));
        away.addScaledVector(heading, -away.dot(heading));
        if (away.lengthSq() < 1e-4) {
          away.set(-heading.z, 0, heading.x);
        }
        steer.addScaledVector(
          away.normalize(),
          strength * (1 - nearest / (lookAhead + 1e-3) + 0.3)
        );
      }
    }

    function findThreateningPillar(
      position: Vector3,
      lookAhead: number,
      initialNearest: number,
      initialThreat: Pillar | undefined
    ) {
      let nearest = initialNearest;
      let threat = initialThreat;

      for (const pillar of pillars) {
        // 先読み線分上で岩の中心に最も近い点を求める
        toCenter.copy(pillar.center).setY(HEIGHT).sub(position);
        const along = Math.max(0, Math.min(lookAhead, toCenter.dot(heading)));
        closest.copy(position).addScaledVector(heading, along);
        const gap = closest.distanceTo(pillar.center.clone().setY(HEIGHT));
        if (gap < pillar.radius + AGENT_RADIUS + 0.1 && along < nearest) {
          nearest = along;
          threat = pillar;
        }
      }
      return { nearest, threat };
    }
  },
};
