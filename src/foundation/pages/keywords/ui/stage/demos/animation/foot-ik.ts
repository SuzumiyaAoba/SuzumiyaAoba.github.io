import {
  Color,
  CylinderGeometry,
  Float32BufferAttribute,
  Group,
  Mesh,
  MeshStandardMaterial,
  PlaneGeometry,
  Vector3,
} from "three";
import {
  ANKLE_HEIGHT,
  cycleLength,
  LEG,
  legAngles,
  plantedZ,
  stanceRatio,
} from "../../gait";
import { clamp, fract, mix, palette, polyline, standard } from "../../kit";
import {
  applyTwoBone,
  BODY,
  levelFoot,
  mannequin,
  walkPose,
} from "../../mannequin";
import type { Side } from "../../mannequin";
import type { DemoModule, DemoParams } from "../../types";

/** 地形がくり返す長さ。 */
const TRACK = 7.2;
const WIDTH = 1.9;
const SIDES: readonly Side[] = ["L", "R"];
const PRINTS = 16;
/** 足首から踵・指の付け根までの前後の長さ。 */
const HEEL = -0.055;
const BALL = 0.12;
/** 踵と指の付け根の高さがこれ以上違えば、段の縁とみなす。 */
const EDGE = 0.07;

/** ゆるい起伏、2 段の階段、下り坂がくり返す地面。z は歩いた距離で測った位置。 */
function ground(x: number, z: number) {
  const local = z - Math.floor(z / TRACK) * TRACK;
  const wave = Math.sin((z / TRACK) * Math.PI * 4 + 0.4) * 0.035;
  const tilt = Math.sin((z / TRACK) * Math.PI * 10) * x * 0.16;
  const calm = clamp(Math.min(local / 0.5, (3 - local) / 0.5));
  const stairs = (local > 3.2 ? 0.16 : 0) + (local > 3.62 ? 0.16 : 0);
  const slope = local > 5 ? clamp((7 - local) / 2) : 1;
  return (wave + tilt) * calm + stairs * slope;
}

function buildTerrain() {
  const geometry = new PlaneGeometry(WIDTH, TRACK, 24, 360);
  geometry.rotateX(-Math.PI / 2);
  geometry.translate(0, 0, TRACK / 2);
  const position = geometry.getAttribute("position");
  const colors: number[] = [];
  const color = new Color();
  for (let i = 0; i < position.count; i++) {
    const x = position.getX(i);
    const z = position.getZ(i);
    position.setY(i, ground(x, z));
    const isStep = z > 3.2 && z < 5;
    color.set(isStep ? "#8a8074" : "#6d6455");
    // 25 cm ごとの線で、歩幅と傾きを読み取れるようにする
    if (fract(z / 0.25) < 0.09) {
      color.multiplyScalar(0.72);
    }
    colors.push(color.r, color.g, color.b);
  }
  geometry.setAttribute("color", new Float32BufferAttribute(colors, 3));
  geometry.computeVertexNormals();
  return geometry;
}

/** 足の下の地面の高さと傾き。踵と指の付け根の 2 点で調べる。 */
function footing(x: number, z: number) {
  const heel = ground(x, z + HEEL);
  const ball = ground(x, z + BALL);
  if (Math.abs(ball - heel) > EDGE) {
    // 段の縁にかかったら、高いほうの段に平らに置く
    return { height: Math.max(heel, ball), pitch: 0 };
  }
  return {
    height: mix(heel, ball, -HEEL / (BALL - HEEL)),
    pitch: Math.atan2(ball - heel, BALL - HEEL),
  };
}

type FootLock = {
  isPlanted: boolean;
  /** 脚が届かなくなり、着地の途中で固定をあきらめたか。 */
  isReleased: boolean;
  /** 着地してから滑った長さ（m）。 */
  slide: number;
  /** 着地した位置。 */
  spot: number;
  /** 固定するために足へ加える前後のずれと、その強さ（0〜1）。外れたら短い時間で 0 へ戻す。 */
  correction: number;
  weight: number;
  /** 足の下の地面の高さと傾き（急に変わらないようにならしたもの）。 */
  height: number;
  pitch: number;
  marks: Vector3[];
};

function describe(params: DemoParams) {
  if (params["ik"] !== true) {
    return "平らな床用のアニメーションをそのまま再生した状態。階段や坂で、足がめり込んだり浮いたりする。";
  }
  if (params["lock"] !== true && Number(params["mismatch"]) !== 1) {
    return "本体の速さと足の運びが合っていないので、着地した足が地面の上を滑る（黄色の線）。";
  }
  return "足の下の地面の高さに足を合わせ、低いほうの足が届くように腰を下げて、両脚を 2 ボーン IK で解き直す。";
}

/** まだ接地していない足。 */
const newLock = (): FootLock => ({
  isPlanted: false,
  isReleased: false,
  slide: 0,
  spot: 0,
  correction: 0,
  weight: 0,
  height: 0,
  pitch: 0,
  marks: [],
});

export const demo: DemoModule = {
  alt: "起伏と階段と坂のある道を歩くマネキンで、フット IK とフットロックの効果を確かめるデモ。平らな床用の歩きをそのまま再生すると、足が地面にめり込んだり浮いたりする。フット IK は足の下の地面の高さを調べて足を合わせ、腰を下げて脚を届かせる。フットロックは着地した足の位置を固定し、本体の速さと足の運びが合わないときの滑りを防ぐ。",
  camera: { position: [3.5, 1.35, 1.7], target: [0, 0.78, 0.15], fov: 36 },
  studio: { floor: false },
  controls: [
    {
      type: "toggle",
      key: "ik",
      label: "フット IK（地面の高さに合わせる）",
      value: true,
    },
    {
      type: "toggle",
      key: "lock",
      label: "フットロック（着地中の足を固定）",
      value: true,
    },
    {
      type: "range",
      key: "mismatch",
      label: "本体の速さ ÷ 足の運びの速さ",
      min: 0.7,
      max: 1.4,
      step: 0.05,
      value: 1.2,
      format: (value) => `${value.toFixed(2)} 倍`,
      hint: "1 倍のとき、歩幅と本体の移動がちょうど合います。",
    },
    {
      type: "range",
      key: "speed",
      label: "本体の速さ",
      min: 0.2,
      max: 1.5,
      step: 0.05,
      value: 0.8,
      format: (value) => `${value.toFixed(2)} m/s`,
    },
  ],
  legend: [
    { color: palette.coral, label: "足跡（着地した位置）" },
    { color: palette.amber, label: "着地中の足の滑り" },
  ],
  setup(context) {
    const { scene, params } = context;
    // 人物は画面の中央にとどめ、地面と足跡をまとめた world を後ろへ流す
    const world = new Group();
    scene.add(world);
    const man = mannequin({ accent: "#3a7fc4" });
    world.add(man.root);
    const terrain = context.track(buildTerrain());
    const surface = context.track(
      new MeshStandardMaterial({ roughness: 0.95, vertexColors: true })
    );
    const floors = [0, 1, 2].map(() => {
      const floor = new Mesh(terrain, surface);
      floor.receiveShadow = true;
      floor.castShadow = true;
      world.add(floor);
      return floor;
    });
    const printGeometry = context.track(
      new CylinderGeometry(0.05, 0.05, 0.008, 20)
    );
    const printMaterial = standard(palette.coral, { emissive: 0.35 });
    const prints = Array.from({ length: PRINTS }, () => {
      const print = new Mesh(printGeometry, printMaterial);
      print.scale.set(0.8, 1, 2.2);
      print.visible = false;
      world.add(print);
      return print;
    });
    let nextPrint = 0;
    const slideLines = SIDES.map(() =>
      polyline([], palette.amber, { width: 4 })
    );
    world.add(...slideLines);

    const locks = { L: newLock(), R: newLock() };
    const animated = { L: new Vector3(), R: new Vector3() };
    const targets = { L: new Vector3(), R: new Vector3() };
    const pole = new Vector3();
    const hip = new Vector3();
    let z = 0;
    let phase = 0;
    let bodyHeight = ground(0, 0);
    let hipDrop = 0;
    /** いちばん新しく着地した足。 */
    let latest: Side = "L";

    const stamp = (x: number, at: number) => {
      const print = prints[nextPrint % PRINTS];
      nextPrint++;
      if (print) {
        const { height, pitch } = footing(x, at);
        print.visible = true;
        print.position.set(x, height + 0.004, at + 0.04);
        print.rotation.x = -pitch;
      }
    };

    /** 着地と離地を見て、足を固定する位置と強さを決める。 */
    const updateLock = (side: Side, legPhase: number, dt: number) => {
      const lock = locks[side];
      const { x } = animated[side];
      const isPlanted = legPhase < stanceRatio();
      /** アニメーションの足が、いま踏んでいる位置。 */
      const contact = z + plantedZ(legPhase);
      if (isPlanted && !lock.isPlanted) {
        lock.spot = contact;
        lock.isReleased = false;
        lock.marks = [];
        lock.slide = 0;
        latest = side;
        stamp(x, contact);
      }
      lock.isPlanted = isPlanted;
      const isHeld = isPlanted && !lock.isReleased && params["lock"] === true;
      if (isHeld) {
        lock.correction = lock.spot - contact;
        lock.weight = 1;
        return;
      }
      lock.weight *= Math.exp(-dt * 16);
      const last = lock.marks.at(-1);
      if (isPlanted) {
        lock.slide += last ? Math.abs(contact - last.z) : 0;
        lock.marks.push(new Vector3(x, 0, contact));
      }
    };

    /** 足の目標：前後は固定のずれを加え、高さと傾きは地面に合わせる。 */
    const aimFoot = (side: Side, dt: number) => {
      const lock = locks[side];
      const target = targets[side].copy(animated[side]);
      const lift = target.y - bodyHeight;
      target.z += lock.correction * lock.weight;
      if (params["ik"] !== true) {
        return;
      }
      const under = footing(target.x, target.z);
      const ease = lock.isPlanted ? 1 : 1 - Math.exp(-dt * 14);
      lock.height += (under.height - lock.height) * ease;
      lock.pitch += (under.pitch - lock.pitch) * ease;
      target.y = Math.max(lock.height + lift, under.height + ANKLE_HEIGHT);
    };

    const solve = (side: Side, legPhase: number) => {
      const target = targets[side];
      man.upperLeg[side].getWorldPosition(hip);
      world.worldToLocal(hip);
      const reach = (LEG.upper + LEG.lower) * 0.998;
      const lock = locks[side];
      if (lock.weight === 1 && hip.distanceTo(target) > reach * 1.02) {
        // 取り残された足に脚が届かなくなったら、固定を外す
        lock.isReleased = true;
      }
      const goal = world.localToWorld(target.clone());
      world.localToWorld(hip);
      pole.copy(hip).add(new Vector3(0, -0.2, 1));
      applyTwoBone(
        man.upperLeg[side],
        man.lowerLeg[side],
        goal,
        pole,
        BODY.upperLeg,
        BODY.lowerLeg
      );
      const angles = legAngles(legPhase);
      const pitch = angles.hip - angles.knee + angles.ankle;
      const slope = params["ik"] === true ? lock.pitch : 0;
      levelFoot(man.foot[side], 0, -(pitch + slope));
    };

    return {
      update({ dt }) {
        const speed = Number(params["speed"]);
        z += speed * dt;
        phase = fract(
          phase + (speed * dt) / (cycleLength() * Number(params["mismatch"]))
        );
        world.position.z = -z;
        for (const [index, floor] of floors.entries()) {
          floor.position.z = (Math.floor(z / TRACK) + index - 1) * TRACK;
        }
        // 本体（当たり判定のカプセル）は、足元の地面の高さに沿って上下する
        const ease = 1 - Math.exp(-dt * 9);
        bodyHeight += (ground(0, z) - bodyHeight) * ease;
        world.position.y = -bodyHeight;
        man.rest();
        walkPose(man, phase);
        man.root.position.set(0, bodyHeight, z);
        world.updateMatrixWorld(true);

        const phases = { L: phase, R: fract(phase + 0.5) };
        let lowest = 0;
        for (const side of SIDES) {
          world.worldToLocal(man.foot[side].getWorldPosition(animated[side]));
          updateLock(side, phases[side], dt);
          aimFoot(side, dt);
          lowest = Math.min(lowest, targets[side].y - animated[side].y);
        }
        hipDrop += (Math.max(-0.3, lowest) - hipDrop) * ease;
        if (params["ik"] === true || params["lock"] === true) {
          man.hips.position.y += params["ik"] === true ? hipDrop : 0;
          world.updateMatrixWorld(true);
          for (const side of SIDES) {
            solve(side, phases[side]);
          }
        }
        for (const [index, side] of SIDES.entries()) {
          const line = slideLines[index];
          const { marks } = locks[side];
          line?.setPoints(
            marks.map((p) => new Vector3(p.x, ground(p.x, p.z) + 0.014, p.z))
          );
          if (line) {
            line.visible = marks.length > 1;
          }
        }
        context.readout(
          "足の滑り（この 1 歩）",
          `${(locks[latest].slide * 100).toFixed(0)} cm`
        );
        context.readout(
          "腰を下げた量",
          params["ik"] === true ? `${(-hipDrop * 100).toFixed(0)} cm` : ""
        );
        context.caption(describe(params));
      },
    };
  },
};
