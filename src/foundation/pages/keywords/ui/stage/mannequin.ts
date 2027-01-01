import {
  BoxGeometry,
  CapsuleGeometry,
  DataTexture,
  Group,
  LinearFilter,
  LinearMipmapLinearFilter,
  Matrix4,
  Mesh,
  Object3D,
  PlaneGeometry,
  Quaternion,
  RepeatWrapping,
  SphereGeometry,
  SRGBColorSpace,
  Vector3,
} from "three";
import type { Material } from "three";
import {
  cycleLength,
  hipJointHeight,
  HIP_JOINT_HEIGHT,
  LEG,
  legAngles,
  solveLeg,
} from "./gait";
import { mix, smoothstep, standard, TAU } from "./kit";

/** 腰の中心から股関節までの下がり。 */
const HIP_DROP = 0.02;

/** 骨の長さ（メートル）。 */
export const BODY = {
  hipHeight: HIP_JOINT_HEIGHT + HIP_DROP,
  hipWidth: 0.1,
  spine: 0.22,
  chest: 0.24,
  neck: 0.08,
  head: 0.12,
  shoulderWidth: 0.19,
  upperArm: 0.29,
  forearm: 0.27,
  upperLeg: LEG.upper,
  lowerLeg: LEG.lower,
  foot: 0.17,
} as const;

export type Side = "L" | "R";

export type Mannequin = {
  root: Group;
  hips: Object3D;
  spine: Object3D;
  chest: Object3D;
  neck: Object3D;
  head: Object3D;
  shoulder: Record<Side, Object3D>;
  upperArm: Record<Side, Object3D>;
  forearm: Record<Side, Object3D>;
  hand: Record<Side, Object3D>;
  upperLeg: Record<Side, Object3D>;
  lowerLeg: Record<Side, Object3D>;
  foot: Record<Side, Object3D>;
  toe: Record<Side, Object3D>;
  /** すべての骨の回転を立ち姿勢に戻す。 */
  rest: () => void;
  bones: Object3D[];
};

/** 関節（Object3D）の子として、骨に沿ったカプセルを付ける。骨は関節から局所 -Y の向きに伸びる。 */
function limb(
  parent: Object3D,
  length: number,
  radius: number,
  material: Material
) {
  const mesh = new Mesh(
    new CapsuleGeometry(radius, Math.max(0.001, length - radius * 2), 6, 12),
    material
  );
  mesh.position.y = -length / 2;
  mesh.castShadow = true;
  parent.add(mesh);
  return mesh;
}

function joint(
  parent: Object3D,
  x: number,
  y: number,
  z: number,
  name: string
) {
  const node = new Object3D();
  node.name = name;
  node.position.set(x, y, z);
  parent.add(node);
  return node;
}

/**
 * 関節の階層を持つ人型のマネキン。root は足元（地面）にあり、キャラクターは +Z を向く。
 */
export function mannequin(
  options: { body?: string; accent?: string; joints?: string } = {}
): Mannequin {
  const body = standard(options.body ?? "#c9d2e0", { roughness: 0.55 });
  const accent = standard(options.accent ?? "#5aa9ff", { roughness: 0.5 });
  const jointMaterial = standard(options.joints ?? "#39424f", {
    roughness: 0.6,
  });
  const root = new Group();
  const hips = joint(root, 0, BODY.hipHeight, 0, "hips");
  const pelvis = new Mesh(new CapsuleGeometry(0.1, 0.12, 6, 12), jointMaterial);
  pelvis.rotation.z = Math.PI / 2;
  pelvis.castShadow = true;
  hips.add(pelvis);
  const spine = joint(hips, 0, 0.04, 0, "spine");
  const spineMesh = new Mesh(
    new CapsuleGeometry(0.1, BODY.spine - 0.1, 6, 12),
    body
  );
  spineMesh.position.y = BODY.spine / 2;
  spineMesh.castShadow = true;
  spine.add(spineMesh);
  const chest = joint(spine, 0, BODY.spine, 0, "chest");
  const chestMesh = new Mesh(new CapsuleGeometry(0.14, 0.1, 6, 12), accent);
  chestMesh.position.y = BODY.chest / 2;
  chestMesh.scale.set(1.15, 1, 0.8);
  chestMesh.castShadow = true;
  chest.add(chestMesh);
  const neck = joint(chest, 0, BODY.chest, 0, "neck");
  const neckMesh = new Mesh(new CapsuleGeometry(0.045, 0.08, 4, 10), body);
  neckMesh.position.y = BODY.neck / 2;
  neckMesh.castShadow = true;
  neck.add(neckMesh);
  const headJoint = joint(neck, 0, BODY.neck, 0, "head");
  const headMesh = new Mesh(new SphereGeometry(BODY.head, 24, 16), body);
  headMesh.position.y = BODY.head;
  headMesh.castShadow = true;
  headJoint.add(headMesh);
  // 顔の向きが分かるよう、目の代わりの帯を付ける
  const visor = new Mesh(new CapsuleGeometry(0.03, 0.1, 4, 8), accent);
  visor.rotation.z = Math.PI / 2;
  visor.position.set(0, BODY.head * 1.1, BODY.head * 0.88);
  headJoint.add(visor);

  const sides: Side[] = ["L", "R"];
  const buildSide = (side: Side) => {
    const s = side === "L" ? 1 : -1;
    const shoulderJoint = joint(
      chest,
      s * BODY.shoulderWidth,
      BODY.chest - 0.04,
      0,
      `shoulder${side}`
    );
    const upperArmJoint = joint(shoulderJoint, 0, 0, 0, `upperArm${side}`);
    limb(upperArmJoint, BODY.upperArm, 0.05, body);
    const forearmJoint = joint(
      upperArmJoint,
      0,
      -BODY.upperArm,
      0,
      `forearm${side}`
    );
    limb(forearmJoint, BODY.forearm, 0.042, body);
    const handJoint = joint(forearmJoint, 0, -BODY.forearm, 0, `hand${side}`);
    const palm = new Mesh(new SphereGeometry(0.05, 12, 8), jointMaterial);
    palm.position.y = -0.04;
    palm.castShadow = true;
    handJoint.add(palm);
    const upperLegJoint = joint(
      hips,
      s * BODY.hipWidth,
      -HIP_DROP,
      0,
      `upperLeg${side}`
    );
    limb(upperLegJoint, BODY.upperLeg, 0.07, body);
    const lowerLegJoint = joint(
      upperLegJoint,
      0,
      -BODY.upperLeg,
      0,
      `lowerLeg${side}`
    );
    limb(lowerLegJoint, BODY.lowerLeg, 0.055, body);
    const footJoint = joint(lowerLegJoint, 0, -BODY.lowerLeg, 0, `foot${side}`);
    const sole = new Mesh(new CapsuleGeometry(0.045, BODY.foot, 4, 10), accent);
    sole.rotation.x = Math.PI / 2;
    // 靴は上下に平たくし、底を足首から ANKLE_HEIGHT（gait.ts）だけ下にそろえる
    sole.scale.z = 0.76;
    sole.position.set(0, -0.012, BODY.foot / 2 - 0.02);
    sole.castShadow = true;
    footJoint.add(sole);
    const toeJoint = joint(footJoint, 0, -0.03, BODY.foot, `toe${side}`);
    for (const knot of [forearmJoint, lowerLegJoint]) {
      knot.add(new Mesh(new SphereGeometry(0.052, 12, 8), jointMaterial));
    }
    return {
      shoulder: shoulderJoint,
      upperArm: upperArmJoint,
      forearm: forearmJoint,
      hand: handJoint,
      upperLeg: upperLegJoint,
      lowerLeg: lowerLegJoint,
      foot: footJoint,
      toe: toeJoint,
    };
  };
  const left = buildSide("L");
  const right = buildSide("R");
  const shoulder = { L: left.shoulder, R: right.shoulder };
  const upperArm = { L: left.upperArm, R: right.upperArm };
  const forearm = { L: left.forearm, R: right.forearm };
  const hand = { L: left.hand, R: right.hand };
  const upperLeg = { L: left.upperLeg, R: right.upperLeg };
  const lowerLeg = { L: left.lowerLeg, R: right.lowerLeg };
  const foot = { L: left.foot, R: right.foot };
  const toe = { L: left.toe, R: right.toe };
  const bones = [
    hips,
    spine,
    chest,
    neck,
    headJoint,
    ...sides.flatMap((side) => [
      shoulder[side],
      upperArm[side],
      forearm[side],
      hand[side],
      upperLeg[side],
      lowerLeg[side],
      foot[side],
    ]),
  ];
  const rest = () => {
    for (const bone of bones) {
      bone.quaternion.identity();
    }
    hips.position.set(0, BODY.hipHeight, 0);
    for (const side of sides) {
      // 腕は体の横に少し開いて下ろす
      upperArm[side].rotation.z = (side === "L" ? 1 : -1) * 0.12;
    }
  };
  rest();
  return {
    root,
    hips,
    spine,
    chest,
    neck,
    head: headJoint,
    shoulder,
    upperArm,
    forearm,
    hand,
    upperLeg,
    lowerLeg,
    foot,
    toe,
    rest,
    bones,
  };
}

const X_AXIS = new Vector3(1, 0, 0);
const Y_AXIS = new Vector3(0, 1, 0);
const swing = new Quaternion();

/**
 * 歩き・走りの姿勢。phase は 0〜1 で 2 歩の周期（0 で左足が着地、0.5 で右足が着地）。
 * stride は歩幅の大きさ（0 で直立、1 でふつう）、run は走りの割合（0〜1）。
 * 1 周期に cycleLength(stride, run) だけ本体を前へ動かすと、足が滑らない。
 */
export function walkPose(man: Mannequin, phase: number, stride = 1, run = 0) {
  // 骨盤は前へ出た脚の側が前になるように回り、胸は逆へ回る。顔は進む向きに保つ
  const yaw = -0.1 * stride * Math.cos(phase * TAU);
  const lean = mix(0.03, 0.2, run) * stride;
  man.hips.position.y = hipJointHeight(phase, stride, run) + HIP_DROP;
  man.hips.rotation.set(0, yaw, 0);
  man.spine.rotation.set(lean, 0, 0);
  man.chest.rotation.set(0, -yaw * 2.6, 0);
  man.head.rotation.set(-lean * 0.8, yaw * 1.6, 0);
  for (const side of ["L", "R"] as const) {
    const s = side === "L" ? 1 : -1;
    const legPhase = side === "L" ? phase : phase + 0.5;
    const jointZ = -s * BODY.hipWidth * Math.sin(yaw);
    const { hip, knee, ankle } = legAngles(legPhase, stride, run, jointZ);
    // 骨盤の回転を打ち消し、脚は進む向きの面の中で振る
    man.upperLeg[side].quaternion
      .setFromAxisAngle(Y_AXIS, -yaw)
      .multiply(swing.setFromAxisAngle(X_AXIS, -hip));
    man.lowerLeg[side].rotation.set(knee, 0, 0);
    man.foot[side].rotation.set(-ankle, 0, 0);
    // 腕は、反対側の脚と同じ向きに振る
    const armSwing = -Math.cos(legPhase * TAU) * stride;
    man.upperArm[side].rotation.set(
      -armSwing * mix(0.36, 0.72, run) + 0.12 * run,
      0,
      s * 0.11
    );
    man.forearm[side].rotation.set(
      -mix(0.22 + 0.14 * Math.max(0, armSwing), 1.5 + 0.2 * armSwing, run),
      0,
      0
    );
  }
}

/** 腰を depth だけ下げ、両膝を曲げて足の裏を床に着けた姿勢にする。 */
export function crouchLegs(man: Mannequin, depth: number) {
  man.hips.position.y = BODY.hipHeight - depth;
  const { hip, knee, ankle } = solveLeg(0, depth - LEG.upper - LEG.lower, 0);
  for (const side of ["L", "R"] as const) {
    man.upperLeg[side].rotation.set(-hip, 0, 0);
    man.lowerLeg[side].rotation.set(knee, 0, 0);
    man.foot[side].rotation.set(-ankle, 0, 0);
  }
}

/** 速さ（m/s）に見合う歩幅と走りの割合。 */
export function strideForSpeed(speed: number) {
  const run = smoothstep(1.6, 2.2, speed);
  const walkStride = (speed / 1.15) ** 0.6;
  const runStride = (speed / 2.6) ** 0.6;
  return {
    run,
    stride: Math.min(1.08, Math.max(0.3, mix(walkStride, runStride, run))),
  };
}

/**
 * 進んだ距離に合わせて手足を動かす。返す関数に「今回進んだ距離」と「速さ」を毎フレーム渡す。
 * scale はマネキンの拡大率。
 */
export function locomotion(man: Mannequin, scale = 1) {
  let phase = 0;
  let stride = 0;
  let run = 0;
  return (distance: number, speed: number, dt: number) => {
    const isMoving = speed > 0.02;
    const wanted = isMoving
      ? strideForSpeed(speed / scale)
      : { stride: 0, run: 0 };
    const ease = 1 - Math.exp(-dt * 9);
    stride += (wanted.stride - stride) * ease;
    run += (wanted.run - run) * ease;
    if (stride > 0.05) {
      phase = (phase + distance / (scale * cycleLength(stride, run))) % 1;
    }
    man.rest();
    walkPose(man, phase, stride, run);
  };
}

/** ベルトの縞の間隔（メートル）。 */
const BELT_STRIPE = 0.3;

/** その場で歩く人物の足元に置く、動くベルト。advance に歩いた距離を渡すと後ろへ流れる。 */
export function treadmill(width = 0.62, length = 1.5) {
  const size = 64;
  const pixels = new Uint8Array(size * 4);
  for (let i = 0; i < size; i++) {
    const shade = i < 5 ? 104 : 52;
    pixels.set([shade, shade * 0.97, shade * 0.93, 255], i * 4);
  }
  const texture = new DataTexture(pixels, 1, size);
  texture.colorSpace = SRGBColorSpace;
  texture.wrapS = RepeatWrapping;
  texture.wrapT = RepeatWrapping;
  texture.magFilter = LinearFilter;
  texture.minFilter = LinearMipmapLinearFilter;
  texture.generateMipmaps = true;
  texture.anisotropy = 8;
  texture.repeat.y = length / BELT_STRIPE;
  texture.needsUpdate = true;
  const root = new Group();
  const frame = new Mesh(
    new BoxGeometry(width + 0.08, 0.05, length + 0.08),
    standard("#2b2825", { roughness: 0.8 })
  );
  frame.position.y = -0.027;
  const surface = standard("#ffffff", { roughness: 0.9 });
  surface.map = texture;
  const belt = new Mesh(new PlaneGeometry(width, length), surface);
  belt.rotation.x = -Math.PI / 2;
  belt.receiveShadow = true;
  root.add(frame, belt);
  return Object.assign(root, {
    advance: (distance: number) => {
      texture.offset.y = (texture.offset.y - distance / BELT_STRIPE) % 1;
    },
    dispose: () => texture.dispose(),
  });
}

const basis = new Matrix4();
const xAxis = new Vector3();
const yAxis = new Vector3();
const zAxis = new Vector3();
const parentRotation = new Quaternion();
const worldRotation = new Quaternion();

/**
 * 骨の向きを、局所 -Y が from → to を向き、局所 +Z が pole の側を向くように設定する。
 * 位置は変えず、回転だけを親の座標系に直して書き込む。
 */
function aimBone(bone: Object3D, from: Vector3, to: Vector3, pole: Vector3) {
  yAxis.subVectors(from, to).normalize(); // 骨は -Y 方向に伸びる
  zAxis.subVectors(pole, from);
  zAxis.addScaledVector(yAxis, -zAxis.dot(yAxis));
  if (zAxis.lengthSq() < 1e-8) {
    zAxis.set(0, 0, 1).addScaledVector(yAxis, -yAxis.z);
  }
  zAxis.normalize();
  xAxis.crossVectors(yAxis, zAxis).normalize();
  basis.makeBasis(xAxis, yAxis, zAxis);
  worldRotation.setFromRotationMatrix(basis);
  bone.parent?.getWorldQuaternion(parentRotation);
  bone.quaternion.copy(parentRotation.invert().multiply(worldRotation));
}

/**
 * 2 ボーン IK：付け根 root、長さ l1・l2 の 2 本の骨の先を target に届かせる中間関節（肘・膝）の位置を求める。
 * pole は関節を曲げたい側を指す点。届かない場合はまっすぐ伸ばす。
 */
function solveTwoBone(
  root: Vector3,
  target: Vector3,
  pole: Vector3,
  l1: number,
  l2: number
) {
  const toTarget = new Vector3().subVectors(target, root);
  const distance = Math.min(toTarget.length(), (l1 + l2) * 0.9999);
  const direction = toTarget.clone().normalize();
  // 余弦定理：付け根での角度
  const cosAngle =
    (l1 * l1 + distance * distance - l2 * l2) / (2 * l1 * distance);
  const angle = Math.acos(Math.min(1, Math.max(-1, cosAngle)));
  // 曲げる向き：pole の方向から、目標方向の成分を取り除いたもの
  const bend = new Vector3().subVectors(pole, root);
  bend.addScaledVector(direction, -bend.dot(direction));
  if (bend.lengthSq() < 1e-8) {
    bend.set(0, 0, 1);
  }
  bend.normalize();
  const mid = root
    .clone()
    .addScaledVector(direction, Math.cos(angle) * l1)
    .addScaledVector(bend, Math.sin(angle) * l1);
  const end = root.clone().addScaledVector(direction, distance);
  return { mid, end, reached: toTarget.length() <= l1 + l2 };
}

/** 2 ボーン IK の結果を、上の骨と下の骨の回転として書き込む。 */
export function applyTwoBone(
  upper: Object3D,
  lower: Object3D,
  target: Vector3,
  pole: Vector3,
  l1: number,
  l2: number
) {
  upper.updateWorldMatrix(true, false);
  const root = upper.getWorldPosition(new Vector3());
  const { mid, end, reached } = solveTwoBone(root, target, pole, l1, l2);
  aimBone(upper, root, mid, pole);
  upper.updateWorldMatrix(false, false);
  aimBone(lower, mid, end, pole);
  lower.updateWorldMatrix(false, true);
  return { root, mid, end, reached };
}

const footWorld = new Quaternion();

/** 足の裏を地面と平行にし、つま先を yaw の向き（ラジアン、0 で +Z）へ向ける。 */
export function levelFoot(foot: Object3D, yaw = 0, pitch = 0) {
  foot.parent?.updateWorldMatrix(true, false);
  foot.parent?.getWorldQuaternion(parentRotation);
  footWorld.setFromAxisAngle(new Vector3(0, 1, 0), yaw);
  if (pitch !== 0) {
    footWorld.multiply(
      new Quaternion().setFromAxisAngle(new Vector3(1, 0, 0), pitch)
    );
  }
  foot.quaternion.copy(parentRotation.invert().multiply(footWorld));
}
