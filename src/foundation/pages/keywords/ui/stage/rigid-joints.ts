import { Quaternion, Vector3 } from "three";

/** 並進と回転の状態を持つ剛体。inverseMass が 0 なら、動かない物体として扱う。 */
export type RigidBody = {
  position: Vector3;
  rotation: Quaternion;
  velocity: Vector3;
  angular: Vector3;
  previousPosition: Vector3;
  previousRotation: Quaternion;
  inverseMass: number;
  /** 本体の軸に沿った慣性モーメントの逆数。 */
  inverseInertia: Vector3;
};

export type Joint = {
  a: RigidBody;
  b: RigidBody;
  /** 重ねる点の位置（それぞれの本体座標）。 */
  localA: Vector3;
  localB: Vector3;
  /** 蝶番の軸（本体座標）。null なら、どの向きにも曲がる球関節。 */
  axis: Vector3 | null;
  /** 蝶番の角度の制限（ラジアン）。null なら制限しない。 */
  limit: number | null;
};

export const GRAVITY = 9.81;
/** 蝶番の角度を測る基準の向き（どちらの本体でも真下）。 */
const DOWN = new Vector3(0, -1, 0);

export const fixedBody = (): RigidBody => ({
  position: new Vector3(),
  rotation: new Quaternion(),
  velocity: new Vector3(),
  angular: new Vector3(),
  previousPosition: new Vector3(),
  previousRotation: new Quaternion(),
  inverseMass: 0,
  inverseInertia: new Vector3(),
});

/** 直方体の剛体。慣性モーメントは大きさと質量から決まる。 */
export function boxBody({ x, y, z }: Vector3, mass: number): RigidBody {
  return {
    ...fixedBody(),
    inverseMass: 1 / mass,
    inverseInertia: new Vector3(
      12 / (mass * (y * y + z * z)),
      12 / (mass * (x * x + z * z)),
      12 / (mass * (x * x + y * y))
    ),
  };
}

const inverseRotation = new Quaternion();
/** 世界座標のベクトルに、慣性モーメントの逆数を掛ける。 */
function applyInverseInertia(body: RigidBody, vector: Vector3, out: Vector3) {
  inverseRotation.copy(body.rotation).invert();
  return out
    .copy(vector)
    .applyQuaternion(inverseRotation)
    .multiply(body.inverseInertia)
    .applyQuaternion(body.rotation);
}

const spin = new Quaternion();
/** 小さな回転ベクトルの分だけ、向きを回す（q += ½ [v, 0] q）。 */
function rotateBy(rotation: Quaternion, vector: Vector3, scale: number) {
  spin
    .set(
      vector.x * scale * 0.5,
      vector.y * scale * 0.5,
      vector.z * scale * 0.5,
      0
    )
    .multiply(rotation);
  rotation
    .set(
      rotation.x + spin.x,
      rotation.y + spin.y,
      rotation.z + spin.z,
      rotation.w + spin.w
    )
    .normalize();
}

const armA = new Vector3();
const armB = new Vector3();
const gap = new Vector3();
const pointB = new Vector3();
const normal = new Vector3();
const crossA = new Vector3();
const crossB = new Vector3();
const impulse = new Vector3();
const torque = new Vector3();

/** 重ねるはずの 2 点の差（a から b へ）。 */
function measureGap({ a, b, localA, localB }: Joint) {
  armA.copy(localA).applyQuaternion(a.rotation);
  armB.copy(localB).applyQuaternion(b.rotation);
  gap.copy(b.position).add(armB);
  return gap.sub(pointB.copy(a.position).add(armA));
}

export const jointGap = (joint: Joint) => measureGap(joint).length();

/** 2 つの点を重ねる拘束。離れた分を、動かしにくさに応じて両方の物体に分けて直す。 */
function solvePosition(joint: Joint) {
  const { a, b } = joint;
  const distance = measureGap(joint).length();
  if (distance < 1e-9) {
    return;
  }
  normal.copy(gap).divideScalar(distance);
  crossA.crossVectors(armA, normal);
  crossB.crossVectors(armB, normal);
  const wA = a.inverseMass + crossA.dot(applyInverseInertia(a, crossA, torque));
  const wB = b.inverseMass + crossB.dot(applyInverseInertia(b, crossB, torque));
  impulse.copy(normal).multiplyScalar(distance / (wA + wB));
  a.position.addScaledVector(impulse, a.inverseMass);
  b.position.addScaledVector(impulse, -b.inverseMass);
  crossA.crossVectors(armA, impulse);
  crossB.crossVectors(armB, impulse);
  rotateBy(a.rotation, applyInverseInertia(a, crossA, torque), 1);
  rotateBy(b.rotation, applyInverseInertia(b, crossB, torque), -1);
}

const turnAxis = new Vector3();
/** 回転ベクトル delta の分だけ、2 つの物体の向きを近づける。 */
function solveRotation({ a, b }: Joint, delta: Vector3) {
  const angle = delta.length();
  if (angle < 1e-9) {
    return;
  }
  turnAxis.copy(delta).divideScalar(angle);
  const wA = turnAxis.dot(applyInverseInertia(a, turnAxis, torque));
  const wB = turnAxis.dot(applyInverseInertia(b, turnAxis, torque));
  impulse.copy(turnAxis).multiplyScalar(angle / (wA + wB));
  rotateBy(a.rotation, applyInverseInertia(a, impulse, torque), 1);
  rotateBy(b.rotation, applyInverseInertia(b, impulse, torque), -1);
}

const axisA = new Vector3();
const axisB = new Vector3();
const downA = new Vector3();
const downB = new Vector3();
const delta = new Vector3();

/** 蝶番の軸のまわりに、a に対して b が何ラジアン回っているか。 */
export function hingeAngle({ a, b, axis }: Joint) {
  axisA.copy(axis ?? DOWN).applyQuaternion(a.rotation);
  downA.copy(DOWN).applyQuaternion(a.rotation);
  downB.copy(DOWN).applyQuaternion(b.rotation);
  return Math.atan2(
    delta.crossVectors(downA, downB).dot(axisA),
    downA.dot(downB)
  );
}

/** 蝶番の拘束：軸をそろえ、角度が範囲を超えていたら端まで戻す。 */
function solveHinge(joint: Joint) {
  if (!joint.axis) {
    return;
  }
  axisA.copy(joint.axis).applyQuaternion(joint.a.rotation);
  axisB.copy(joint.axis).applyQuaternion(joint.b.rotation);
  solveRotation(joint, delta.crossVectors(axisA, axisB));
  if (joint.limit === null) {
    return;
  }
  const angle = hingeAngle(joint);
  if (Math.abs(angle) > joint.limit) {
    downA.applyAxisAngle(axisA, Math.sign(angle) * joint.limit);
    solveRotation(joint, delta.crossVectors(downA, downB));
  }
}

const change = new Quaternion();

/** 予測 → 拘束の補正 → 速度の求め直し、を 1 回行う。減衰は 1 秒あたりの強さで渡す。 */
export function stepJoints(
  bodies: readonly RigidBody[],
  joints: readonly Joint[],
  h: number,
  damping: { linear: number; angular: number }
) {
  const keepLinear = Math.exp(-damping.linear * h);
  const keepAngular = Math.exp(-damping.angular * h);
  // 1. 拘束を無視して、速度で位置と向きを進める
  for (const body of bodies) {
    body.previousPosition.copy(body.position);
    body.previousRotation.copy(body.rotation);
    body.velocity.y -= GRAVITY * h;
    body.velocity.multiplyScalar(keepLinear);
    body.angular.multiplyScalar(keepAngular);
    body.position.addScaledVector(body.velocity, h);
    rotateBy(body.rotation, body.angular, h);
  }
  // 2. 関節の拘束を満たすよう、位置と向きを直接直す
  for (const joint of joints) {
    solveHinge(joint);
    solvePosition(joint);
  }
  // 3. 直した後の位置と向きの変化から、速度と角速度を求める
  for (const body of bodies) {
    body.velocity.subVectors(body.position, body.previousPosition);
    body.velocity.divideScalar(h);
    change.copy(body.previousRotation).invert().premultiply(body.rotation);
    body.angular
      .set(change.x, change.y, change.z)
      .multiplyScalar((change.w >= 0 ? 2 : -2) / h);
  }
}
