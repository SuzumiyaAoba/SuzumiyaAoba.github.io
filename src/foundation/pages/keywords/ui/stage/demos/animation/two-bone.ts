import {
  BoxGeometry,
  Mesh,
  MeshBasicMaterial,
  SphereGeometry,
  Vector3,
} from "three";
import { ANKLE_HEIGHT } from "../../gait";
import { clamp, palette, polyline, standard } from "../../kit";
import { applyTwoBone, BODY, levelFoot, mannequin } from "../../mannequin";
import type { DemoModule } from "../../types";
import { handle } from "../../widgets";

/** 踏み台の上面の高さ。 */
const STEP_HEIGHT = 0.25;
const ARM = BODY.upperArm + BODY.forearm;

export const demo: DemoModule = {
  alt: "手足の先を目標の位置へ合わせる 2 ボーン IK のデモ。肩から手までを上腕と前腕の 2 本の骨とみなし、三角形の 3 辺（上腕・前腕・肩から目標までの距離）から、余弦定理で肘の角度を求める。黄色い球をドラッグすると右手が、青い球をドラッグすると左足が追いかける。届かない所に目標を置くと、腕はまっすぐ伸びて目標の方を指す。",
  camera: { position: [-1.9, 1.5, 3.1], target: [0, 0.98, 0.1], fov: 34 },
  controls: [
    {
      type: "range",
      key: "pole",
      label: "肘の向き（ポールベクトル）",
      min: -180,
      max: 180,
      step: 1,
      value: -40,
      format: (value) => `${value}°`,
      hint: "腕の曲がる向きは長さだけでは決まらないので、どちらへ曲げるかを別に指定します。",
    },
    { type: "toggle", key: "reach", label: "腕が届く範囲を表示", value: true },
    { type: "toggle", key: "triangle", label: "三角形を表示", value: true },
  ],
  legend: [
    { color: palette.amber, label: "右手の目標（ドラッグ）" },
    { color: palette.sky, label: "左足の目標（ドラッグ）" },
    {
      color: palette.coral,
      label: "上腕・前腕・目標までの距離の三角形",
      when: [{ key: "triangle", is: [true] }],
    },
  ],
  hint: "黄色と青の球をドラッグできます。",
  setup(context) {
    const { scene, params } = context;
    const man = mannequin({ accent: "#3a7fc4" });
    scene.add(man.root);
    const step = new Mesh(
      new BoxGeometry(0.5, STEP_HEIGHT, 0.5),
      standard("#5a534a", { roughness: 0.8 })
    );
    step.position.set(0.24, STEP_HEIGHT / 2, 0.42);
    step.receiveShadow = true;
    step.castShadow = true;
    scene.add(step);

    const handTarget = handle(palette.amber, 0.06);
    handTarget.position.set(-0.55, 1.28, 0.36);
    // 足の目標は、つま先の少し先に置く
    const footTarget = handle(palette.sky, 0.05);
    footTarget.position.set(0.2, STEP_HEIGHT + 0.05, 0.6);
    scene.add(handTarget, footTarget);
    context.draggable(handTarget, {
      normal: [0, 0, 1],
      origin: [0, 0, 0.36],
      clamp: (p) => p.set(clamp(p.x, -1.1, 0.5), clamp(p.y, 0.4, 2), p.z),
    });
    context.draggable(footTarget, {
      normal: [0, 0, 1],
      origin: [0, 0, 0.6],
      clamp: (p) =>
        p.set(
          clamp(p.x, -0.05, 0.5),
          clamp(p.y, (p.x > 0 ? STEP_HEIGHT : 0) + 0.05, 0.95),
          p.z
        ),
    });

    const reachSphere = new Mesh(
      new SphereGeometry(ARM, 32, 20),
      new MeshBasicMaterial({
        color: palette.amber,
        wireframe: true,
        transparent: true,
        opacity: 0.12,
      })
    );
    scene.add(reachSphere);
    const triangle = polyline([], palette.coral, { width: 2.5 });
    const legTriangle = polyline([], palette.coral, { width: 2.5 });
    for (const line of [triangle, legTriangle]) {
      // 腕や脚の内側を通る線なので、手前に重ねて描く
      line.material.depthTest = false;
      line.renderOrder = 5;
    }
    scene.add(triangle, legTriangle);
    const shoulderWorld = new Vector3();
    const pole = new Vector3();
    const axis = new Vector3();
    const side = new Vector3();

    return {
      update() {
        man.rest();
        man.root.updateMatrixWorld(true);
        // 右腕：肩 → 手を目標へ
        man.upperArm.R.getWorldPosition(shoulderWorld);
        axis.subVectors(handTarget.position, shoulderWorld).normalize();
        // ポールベクトル：肩と目標を結ぶ軸の周りに回す（0° で肘が後ろ下を向く）
        side
          .set(0, -0.4, -1)
          .addScaledVector(axis, -new Vector3(0, -0.4, -1).dot(axis))
          .normalize();
        side.applyAxisAngle(axis, (Number(params["pole"]) * Math.PI) / 180);
        pole.copy(shoulderWorld).addScaledVector(side, 0.5);
        const arm = applyTwoBone(
          man.upperArm.R,
          man.forearm.R,
          handTarget.position,
          pole,
          BODY.upperArm,
          BODY.forearm
        );
        // 左脚：膝は前を向く
        man.upperLeg.L.updateWorldMatrix(true, false);
        const hip = man.upperLeg.L.getWorldPosition(new Vector3());
        const knee = hip.clone().add(new Vector3(0, -0.3, 0.6));
        const leg = applyTwoBone(
          man.upperLeg.L,
          man.lowerLeg.L,
          footTarget.position
            .clone()
            .add(new Vector3(0, ANKLE_HEIGHT - 0.05, -0.24)),
          knee,
          BODY.upperLeg,
          BODY.lowerLeg
        );
        levelFoot(man.foot.L);

        reachSphere.position.copy(shoulderWorld);
        reachSphere.visible = params["reach"] === true;
        const showTriangle = params["triangle"] === true;
        triangle.visible = showTriangle;
        legTriangle.visible = showTriangle;
        if (showTriangle) {
          triangle.setPoints([arm.root, arm.mid, arm.end, arm.root]);
          legTriangle.setPoints([leg.root, leg.mid, leg.end, leg.root]);
        }
        const upper = arm.mid.clone().sub(arm.root);
        const lower = arm.end.clone().sub(arm.mid);
        const elbow = 180 - (upper.angleTo(lower) * 180) / Math.PI;
        context.readout("肘の角度", `${elbow.toFixed(0)}°`);
        context.readout(
          "目標までの距離",
          `${handTarget.position.distanceTo(shoulderWorld).toFixed(2)} m（腕の長さ ${ARM.toFixed(2)} m）`
        );
        context.caption(
          arm.reached
            ? "上腕・前腕・肩から目標までの 3 辺の長さが分かれば、余弦定理で肘の角度が決まる。反復計算は要らない。"
            : "目標が腕の長さより遠いので、腕をまっすぐ伸ばして目標の方を指している。"
        );
      },
    };
  },
};
