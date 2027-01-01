import {
  BoxGeometry,
  ConeGeometry,
  CylinderGeometry,
  Group,
  Sprite,
  SpriteMaterial,
  Vector3,
} from "three";
import type { BufferGeometry } from "three";
import { limit } from "../../agents";
import { burst } from "../../burst";
import { cannon, MUZZLE } from "../../cannon";
import { drone } from "../../drone";
import { part, plantField, solidProp } from "../../flora";
import {
  fixedStep,
  glowSprite,
  marker,
  palette,
  polyline,
  rng,
  TAU,
  trail,
} from "../../kit";
import { meadow, WASTELAND } from "../../meadow";
import { moonlight } from "../../night";
import { length2 } from "../../numeric";
import type { DemoModule } from "../../types";

/** 標的とミサイルが飛ぶ高さ。 */
const HEIGHT = 0.8;
/** 発射台の砲口の位置。砲身は奥（−Z）を向く。 */
const LAUNCHER = new Vector3(-4.3, HEIGHT, 1.9);
const LAUNCH_VELOCITY = new Vector3(0, 0, -3);
const MISSILE_SPEED = 4.2;
/** 希望速度との差 1 m/s あたりの、操舵の強さ（m/s²）。 */
const RESPONSE = 3;
const HIT_RADIUS = 0.4;
/** 計算の刻み（秒）。画面の更新頻度によらず、同じ結果にする。 */
const STEP = 1 / 120;
/** 当たらないまま、この秒数がたったら打ち直す。 */
const FUEL = 8;
/** 無人機の回転翼の速さ（ラジアン/秒）。 */
const ROTOR_SPEED = 26;

/** 荒れ地の岩とサボテン（x, z, 大きさ）。 */
const ROCKS = [
  [-6.2, -3.6, 1.1],
  [6.1, -3.2, 0.9],
  [5.3, 3.4, 0.6],
  [-0.6, 0.4, 0.45],
  [0.3, 0.7, 0.3],
  [2.1, -4.3, 0.7],
  [-2.6, 4, 0.4],
] as const;
const CACTI = [
  [-3.9, -4.2, 1.3],
  [4.2, -4.4, 1.5],
  [6.4, 0.9, 1],
  [-6.6, -0.6, 1.1],
  [0.5, -4.6, 0.9],
] as const;

/** 標的の飛ぶ、波打つ輪の形の道。 */
const placeOnCourse = (phase: number, out: Vector3) =>
  out.set(
    Math.cos(phase) * 3.6 + Math.sin(phase * 3) * 0.8,
    HEIGHT,
    Math.sin(phase) * 2.4
  );

/** 標的の飛ぶ道で、媒介変数が 1 増える間に進む距離（m）。 */
const courseRate = (phase: number) =>
  length2(
    -3.6 * Math.sin(phase) + 2.4 * Math.cos(phase * 3),
    2.4 * Math.cos(phase)
  );

const average = (missile: { hits: number; totalTime: number }) =>
  missile.hits > 0
    ? `${(missile.totalTime / missile.hits).toFixed(2)} 秒（${missile.hits} 回）`
    : "—";

/** 立っている形を、+Z へ向けて倒す。 */
const along = (geometry: BufferGeometry) => geometry.rotateX(Math.PI / 2);

/** 誘導ミサイル。長さは約 0.75 m で、+Z を向く。 */
function rocket(color: string) {
  const shell = "#cfd4de";
  const body = solidProp([
    part(along(new CylinderGeometry(0.065, 0.065, 0.46, 10)), shell),
    part(along(new ConeGeometry(0.065, 0.18, 10).translate(0, 0.32, 0)), color),
    part(
      along(new CylinderGeometry(0.069, 0.069, 0.06, 10).translate(0, 0.1, 0)),
      color
    ),
    ...[0, 1, 2, 3].map((quarter) =>
      part(
        new BoxGeometry(0.014, 0.13, 0.15)
          .translate(0, 0.11, -0.19)
          .rotateZ(((quarter + 0.5) / 4) * TAU),
        color
      )
    ),
  ]);
  const flame = new Sprite(
    new SpriteMaterial({
      map: glowSprite(),
      color: "#ffd9a0",
      depthWrite: false,
      transparent: true,
    })
  );
  flame.position.z = -0.32;
  flame.scale.setScalar(0.42);
  return new Group().add(body, flame);
}

function scenery() {
  const random = rng(14);
  const rocks = plantField("rock", ROCKS.length);
  const cacti = plantField("cactus", CACTI.length);
  for (const [x, z, size] of ROCKS) {
    rocks.plant(new Vector3(x, 0, z), size, random() * TAU);
  }
  for (const [x, z, size] of CACTI) {
    cacti.plant(new Vector3(x, 0, z), size, random() * TAU);
  }
  rocks.commit();
  cacti.commit();
  return new Group().add(meadow(15, 10.4, undefined, WASTELAND), rocks, cacti);
}

export const demo: DemoModule = {
  alt: "夜の荒れ地で、蛇行しながら飛ぶ無人機を 2 発のミサイルが追う。現在位置を追う赤いミサイルは無人機の後ろを追いかけ回して遠回りし、未来位置を予測する水色のミサイルは無人機の進路の先へ回り込んで早く命中する。",
  camera: { position: [0, 8.4, 6.9], target: [0, 0, 0.1] },
  studio: false,
  bloom: { strength: 0.6, radius: 0.4, threshold: 0.85 },
  controls: [
    {
      type: "range",
      key: "targetSpeed",
      label: "標的の速さ",
      min: 1,
      max: 3.4,
      step: 0.1,
      value: 2.4,
      format: (value) => `${value.toFixed(1)} m/s`,
      hint: "ミサイルの速さは 4.2 m/s です。",
    },
    {
      type: "range",
      key: "lead",
      label: "予測の強さ（先読み時間の倍率）",
      min: 0,
      max: 2,
      step: 0.05,
      value: 1,
      hint: "0 にすると水色のミサイルもただのシークになります。",
    },
    {
      type: "range",
      key: "turn",
      label: "ミサイルの旋回力",
      min: 4,
      max: 20,
      step: 0.5,
      value: 8,
      format: (value) => `${value.toFixed(1)} m/s²`,
    },
    { type: "toggle", key: "predicted", label: "予測地点を表示", value: true },
  ],
  legend: [
    { color: palette.coral, label: "現在位置を追う（シーク）" },
    { color: palette.cyan, label: "未来位置を追う（予測追跡）" },
    { color: palette.lime, label: "標的" },
  ],
  setup(context) {
    const { scene, params } = context;
    const target = drone({ core: palette.lime });
    const targetTrail = trail(80, palette.lime, { width: 2 });
    const { group: launcher, head } = cannon(HEIGHT);
    launcher.position.set(LAUNCHER.x, 0, LAUNCHER.z + MUZZLE);
    head.rotation.y = Math.PI / 2;
    const aimPoint = marker(palette.cyan, 0.09);
    const aimLine = polyline([], palette.cyan, {
      width: 1.6,
      dashed: true,
      dashSize: 0.1,
      gapSize: 0.08,
      opacity: 0.8,
    });
    scene.add(
      moonlight(),
      scenery(),
      launcher,
      target,
      targetTrail,
      aimPoint,
      aimLine
    );

    const missiles = [false, true].map((predicts) => {
      const color = predicts ? palette.cyan : palette.coral;
      const mesh = rocket(color);
      const line = trail(50, color, { width: 3 });
      const blast = burst(color);
      scene.add(mesh, line, blast);
      return {
        predicts,
        position: LAUNCHER.clone(),
        velocity: LAUNCH_VELOCITY.clone(),
        /** 狙っている地点。 */
        aim: new Vector3(),
        flight: 0,
        mesh,
        line,
        blast,
        hits: 0,
        totalTime: 0,
      };
    });

    type Missile = (typeof missiles)[number];

    const tick = fixedStep(STEP);
    const targetPosition = placeOnCourse(0, new Vector3());
    const targetVelocity = new Vector3();
    const previousTarget = new Vector3();
    const steer = new Vector3();
    let phase = 0;
    /** 最後に当たってからの秒数。機体の揺れに使う。 */
    let sinceHit = 1;

    const flyTarget = () => {
      // 道の上の進みやすさで割り、どこでも同じ速さで飛ばす
      phase += (STEP * Number(params["targetSpeed"])) / courseRate(phase);
      previousTarget.copy(targetPosition);
      placeOnCourse(phase, targetPosition);
      targetVelocity.copy(targetPosition).sub(previousTarget);
      targetVelocity.divideScalar(STEP);
      sinceHit += STEP;
    };

    const relaunch = (missile: Missile) => {
      missile.position.copy(LAUNCHER);
      missile.velocity.copy(LAUNCH_VELOCITY);
      missile.flight = 0;
      missile.line.reset();
    };

    const flyMissile = (missile: Missile, lead: number, turn: number) => {
      missile.flight += STEP;
      missile.aim.copy(targetPosition);
      if (missile.predicts) {
        const distance = missile.position.distanceTo(targetPosition);
        missile.aim.addScaledVector(
          targetVelocity,
          (distance / MISSILE_SPEED) * lead
        );
      }
      steer
        .copy(missile.aim)
        .sub(missile.position)
        .setLength(MISSILE_SPEED)
        .sub(missile.velocity)
        .multiplyScalar(RESPONSE);
      missile.velocity.addScaledVector(limit(steer, turn), STEP);
      limit(missile.velocity, MISSILE_SPEED);
      missile.position.addScaledVector(missile.velocity, STEP);
      const isHit = missile.position.distanceTo(targetPosition) < HIT_RADIUS;
      if (isHit) {
        missile.hits++;
        missile.totalTime += missile.flight;
        missile.blast.start(missile.position);
        sinceHit = 0;
      }
      if (isHit || missile.flight > FUEL) {
        relaunch(missile);
      }
    };

    /** 機体は進む向きへ傾き、当たると揺れる。 */
    const drawTarget = (dt: number) => {
      const shake = Math.max(0, 1 - sinceHit * 2.5);
      target.position.copy(targetPosition);
      target.rotation.set(
        targetVelocity.z * 0.07 + Math.sin(sinceHit * 40) * shake * 0.4,
        0,
        -targetVelocity.x * 0.07 + Math.cos(sinceHit * 33) * shake * 0.4
      );
      target.spin(dt * ROTOR_SPEED);
      targetTrail.push(targetPosition);
    };

    const drawMissile = (missile: Missile, dt: number) => {
      missile.mesh.position.copy(missile.position);
      missile.mesh.lookAt(steer.copy(missile.position).add(missile.velocity));
      missile.line.push(missile.position);
      missile.blast.advance(dt);
      if (missile.predicts) {
        aimPoint.position.copy(missile.aim);
        aimLine.setPoints([targetPosition, missile.aim]);
      }
    };

    return {
      change(key) {
        // 前の条件で飛んだ分が平均に混ざらないように、打ち直して数え直す
        if (key !== "predicted") {
          for (const missile of missiles) {
            relaunch(missile);
            missile.hits = 0;
            missile.totalTime = 0;
          }
        }
      },
      update({ dt }) {
        const lead = Number(params["lead"]);
        const turn = Number(params["turn"]);
        tick(dt, () => {
          flyTarget();
          for (const missile of missiles) {
            flyMissile(missile, lead, turn);
          }
        });
        drawTarget(dt);
        for (const missile of missiles) {
          drawMissile(missile, dt);
        }
        const showsAim = params["predicted"] === true && lead > 0;
        aimPoint.visible = showsAim;
        aimLine.visible = showsAim;
        const [seeker, pursuer] = missiles;
        if (seeker && pursuer) {
          context.readout("シークの平均命中時間", average(seeker));
          context.readout("予測追跡の平均命中時間", average(pursuer));
        }
        context.caption(
          "予測追跡は「今の距離を自分の速さで割った時間」だけ先の標的の位置を狙う。動く相手の進路へ回り込むので、追いかけ回すより短い経路で届く。"
        );
      },
    };
  },
};
