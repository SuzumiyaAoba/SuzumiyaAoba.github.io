import {
  AdditiveBlending,
  BoxGeometry,
  CanvasTexture,
  CylinderGeometry,
  Group,
  InstancedMesh,
  Matrix4,
  Mesh,
  PointLight,
  Quaternion,
  SphereGeometry,
  Sprite,
  SpriteMaterial,
  SRGBColorSpace,
  TorusGeometry,
  Vector3,
} from "three";
import {
  fixedStep,
  glowSprite,
  palette,
  polyline,
  rng,
  segments,
  standard,
} from "../../kit";
import {
  boxBody,
  fixedBody,
  GRAVITY,
  hingeAngle,
  jointGap,
  stepJoints,
} from "../../rigid-joints";
import type { Joint, RigidBody } from "../../rigid-joints";
import type { DemoContext, DemoModule, DemoParams } from "../../types";

const FRAME = 1 / 60;
const DEGREES = 180 / Math.PI;
const LINKS = 9;
const LINK_LENGTH = 0.32;
const LINK_WIRE = 0.028;
const LINK_WIDTH = 0.085;
const LANTERN = new Vector3(0.46, 0.66, 0.46);
const ARM_Y = 4.45;
const CHAIN_ANCHOR = new Vector3(-1.75, ARM_Y - 0.12, 0);
const SIGN = new Vector3(1.7, 1.05, 0.09);
const SIGN_ANCHOR = new Vector3(2.75, ARM_Y - 0.16, 0);
const SIGN_LIMIT = 35 / DEGREES;
/** 蝶番から看板の重心までの長さと、蝶番のまわりの回転半径。 */
const SIGN_ARM = SIGN.y / 2 + 0.05;
const SIGN_GYRATION = Math.hypot(
  SIGN_ARM,
  Math.hypot(SIGN.y, SIGN.z) / Math.sqrt(12)
);
/** 鎖を持ち上げて放す角度と、看板を傾けて放す角度。 */
const CHAIN_START = -52 / DEGREES;
const SIGN_START = 48 / DEGREES;
/** まっすぐ下がったときの、ランタンの重心の高さ。 */
const LANTERN_LOWEST = CHAIN_ANCHOR.y - LINKS * LINK_LENGTH - LANTERN.y / 2;
/** 「揺らす」で、ランタンが上がる高さと、看板が振り上がる角度。看板は真横を超え、腕木には届かない。 */
const LANTERN_RISE = 0.7;
const SIGN_SWING = 112 / DEGREES;
/** 1 秒あたりの減衰。分割数を変えても、揺れの収まり方は変わらない。 */
const DAMPING = { linear: 0.08, angular: 0.3 };

const xAxis = new Vector3(1, 0, 0);
const zAxis = new Vector3(0, 0, 1);

/** 長円の輪。上下の端が、隣の輪と重なる関節の位置に来る。 */
function linkGeometry() {
  const geometry = new TorusGeometry(LINK_WIDTH, LINK_WIRE, 10, 28);
  const points = geometry.getAttribute("position");
  const stretch = LINK_LENGTH / 2 + LINK_WIRE * 0.6 - LINK_WIDTH;
  for (let index = 0; index < points.count; index++) {
    const y = points.getY(index);
    points.setY(index, y + Math.sign(y) * stretch);
  }
  geometry.computeVertexNormals();
  return geometry;
}

function lanternMesh() {
  const group = new Group();
  const iron = standard("#4b5160", { metalness: 0.7, roughness: 0.45 });
  const part = (geometry: CylinderGeometry, y: number, material = iron) => {
    const mesh = new Mesh(geometry, material);
    mesh.position.y = y;
    mesh.castShadow = material === iron;
    group.add(mesh);
  };
  part(new CylinderGeometry(0.05, 0.27, 0.16, 6), 0.2);
  part(
    new CylinderGeometry(0.19, 0.19, 0.34, 6),
    -0.05,
    standard("#ffcf6b", { emissive: 1.3 })
  );
  part(new CylinderGeometry(0.25, 0.25, 0.07, 6), -0.25);
  for (let index = 0; index < 6; index++) {
    const angle = (index / 6) * Math.PI * 2;
    const bar = new Mesh(new CylinderGeometry(0.014, 0.014, 0.36, 6), iron);
    bar.position.set(Math.sin(angle) * 0.21, -0.05, Math.cos(angle) * 0.21);
    group.add(bar);
  }
  const ring = new Mesh(new TorusGeometry(0.05, 0.016, 8, 18), iron);
  ring.position.y = LANTERN.y / 2 - 0.02;
  const glow = new Sprite(
    new SpriteMaterial({
      map: glowSprite(),
      color: "#ffb45a",
      opacity: 0.5,
      blending: AdditiveBlending,
      depthWrite: false,
    })
  );
  glow.scale.setScalar(1.9);
  const light = new PointLight("#ffb45a", 7, 7);
  group.add(ring, glow, light);
  return group;
}

function signTexture() {
  const canvas = document.createElement("canvas");
  canvas.width = 512;
  canvas.height = 316;
  const context2d = canvas.getContext("2d");
  if (context2d) {
    context2d.fillStyle = "#9a6a3f";
    context2d.fillRect(0, 0, 512, 316);
    const random = rng(8);
    for (let index = 0; index < 90; index++) {
      context2d.fillStyle = `rgba(60,34,14,${0.05 + random() * 0.12})`;
      context2d.fillRect(0, random() * 316, 512, 1 + random() * 3);
    }
    context2d.strokeStyle = "#f0d9a8";
    context2d.lineWidth = 8;
    context2d.strokeRect(20, 20, 472, 276);
    context2d.fillStyle = "#f4e3bb";
    context2d.font = "700 168px serif";
    context2d.textAlign = "center";
    context2d.textBaseline = "middle";
    context2d.fillText("INN", 256, 168);
  }
  const texture = new CanvasTexture(canvas);
  texture.colorSpace = SRGBColorSpace;
  texture.anisotropy = 8;
  return texture;
}

/** 柱と腕木。 */
function addPost({ scene }: DemoContext) {
  const wood = standard("#6b533c", { roughness: 0.85 });
  const parts = [
    { size: [0.2, ARM_Y + 0.25, 0.2], at: [1.15, (ARM_Y + 0.25) / 2, 0] },
    { size: [6.1, 0.17, 0.17], at: [0.75, ARM_Y + 0.02, 0] },
    { size: [0.62, 0.16, 0.62], at: [1.15, 0.08, 0] },
  ] as const;
  for (const { size, at } of parts) {
    const [width, height, depth] = size;
    const [x, y, z] = at;
    const mesh = new Mesh(new BoxGeometry(width, height, depth), wood);
    mesh.position.set(x, y, z);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    scene.add(mesh);
  }
}

/** 看板の横に、角度の制限の範囲を扇形で描く。 */
function limitFan({ scene }: DemoContext) {
  const x = SIGN_ANCHOR.x + SIGN.x / 2 + 0.14;
  const at = (angle: number, radius: number) =>
    new Vector3(
      x,
      SIGN_ANCHOR.y - Math.cos(angle) * radius,
      -Math.sin(angle) * radius
    );
  const radius = SIGN.y + 0.12;
  const arc = Array.from({ length: 25 }, (_, index) =>
    at((index / 12 - 1) * SIGN_LIMIT, radius)
  );
  const fan = new Group();
  fan.add(
    polyline(arc, palette.coral, { width: 2 }),
    segments(
      [at(0, 0), at(SIGN_LIMIT, radius), at(0, 0), at(-SIGN_LIMIT, radius)],
      palette.coral,
      { width: 2 }
    )
  );
  scene.add(fan);
  return fan;
}

function describe(params: DemoParams) {
  if (Number(params["substeps"]) <= 3) {
    return "分割が少ないと、関節を直しきれずにずれが残り、輪と輪が離れて鎖が伸びる。分割を増やすと、ずれは小さくなる。";
  }
  if (params["chain"] === "hinge") {
    return "蝶番の関節は、点を重ねる拘束に加えて、回転軸（青緑）をそろえる。鎖は 1 つの平面の中だけで曲がるようになる。";
  }
  if (params["limit"] !== true) {
    return "角度の制限を外すと、看板は勢いのまま真横を超えて回る。制限は、角度が範囲を超えたときだけ働く拘束になる。";
  }
  return "関節は、2 つの物体の決まった点を重ねる拘束。離れた分を、重さと回しにくさに応じて両方の物体に分け、位置と向きを直す。";
}

/** あと rise だけ上がりきる速さ。いまの勢いのほうが大きければ、それを保つ。 */
const climbSpeed = (speed: number, rise: number) =>
  Math.max(speed, Math.sqrt(2 * GRAVITY * Math.max(0, rise)));

/** つなぎ目の位置を合わせて、止まった状態の物体を置く。 */
const placeBelow = (joint: Joint, at: Vector3, rotation: Quaternion) => {
  const { b } = joint;
  b.rotation.copy(rotation);
  b.position
    .copy(joint.localB)
    .applyQuaternion(rotation)
    .multiplyScalar(-1)
    .add(at);
  b.velocity.set(0, 0, 0);
  b.angular.set(0, 0, 0);
};

export const demo: DemoModule = {
  alt: "剛体を関節でつなぎ、拘束ソルバーで動かすデモ。腕木の左には、9 個の輪を関節でつないだ鎖とランタンが下がり、振り子のように揺れる。右には、蝶番で吊った木の看板が前後に揺れ、制限した角度の端で止まる。毎ステップ、つないだ点同士が離れた分だけ、両方の物体の位置と向きを直す。",
  camera: { position: [4.5, 3.2, 7.3], target: [0.1, 2.35, 0], fov: 38 },
  controls: [
    { type: "button", key: "shake", label: "揺らす" },
    {
      type: "select",
      key: "chain",
      label: "鎖の関節",
      value: "ball",
      options: [
        { value: "ball", label: "球関節" },
        { value: "hinge", label: "蝶番" },
      ],
      hint: "球関節はどの向きにも曲がり、蝶番は 1 つの軸のまわりだけに曲がります。",
    },
    {
      type: "toggle",
      key: "limit",
      label: "看板の角度を ±35° に制限",
      value: true,
    },
    {
      type: "range",
      key: "substeps",
      label: "1 フレームの分割数",
      min: 1,
      max: 40,
      step: 1,
      value: 20,
      format: (value) => `${value} 分割`,
    },
    { type: "toggle", key: "show", label: "関節を表示", value: true },
  ],
  legend: [
    {
      color: palette.amber,
      label: "関節（2 つの点を重ねる）",
      when: [{ key: "show", is: [true] }],
    },
    {
      color: palette.cyan,
      label: "蝶番の軸",
      when: [{ key: "show", is: [true] }],
    },
    {
      color: palette.coral,
      label: "角度の制限",
      when: [{ key: "limit", is: [true] }],
    },
  ],
  setup(context) {
    const { scene, params } = context;
    const random = rng(6);
    const world = fixedBody();
    addPost(context);
    const fan = limitFan(context);

    // 鎖：輪を順につなぎ、先にランタンを下げる
    const metal = standard("#b4bdcc", { metalness: 0.85, roughness: 0.3 });
    const linkShape = context.track(linkGeometry());
    const half = LINK_LENGTH / 2;
    const views: { body: RigidBody; object: Group }[] = [];
    const links = Array.from({ length: LINKS }, (_, index) => {
      const body = boxBody(new Vector3(0.12, LINK_LENGTH, 0.12), 0.35);
      const object = new Group();
      const ring = new Mesh(linkShape, metal);
      ring.castShadow = true;
      ring.rotation.y = index % 2 === 0 ? 0 : Math.PI / 2;
      object.add(ring);
      views.push({ body, object });
      return body;
    });
    const lantern = boxBody(LANTERN, 3);
    views.push({ body: lantern, object: lanternMesh() });
    const chain = [...links, lantern];
    const chainJoints: Joint[] = chain.map((body, index) => {
      const above = chain[index - 1];
      return {
        a: above ?? world,
        b: body,
        localA: above ? new Vector3(0, -half, 0) : CHAIN_ANCHOR.clone(),
        localB: new Vector3(0, body === lantern ? LANTERN.y / 2 : half, 0),
        axis: null,
        limit: null,
      };
    });

    // 看板：上の辺を蝶番で吊る
    const sign = boxBody(SIGN, 2.4);
    const board = new Group();
    const face = standard("#ffffff", { roughness: 0.75 });
    face.map = context.track(signTexture());
    const edge = standard("#7d5532", { roughness: 0.85 });
    const plank = new Mesh(new BoxGeometry(SIGN.x, SIGN.y, SIGN.z), [
      edge,
      edge,
      edge,
      edge,
      face,
      face,
    ]);
    plank.castShadow = true;
    board.add(plank);
    for (const side of [-1, 1]) {
      const eye = new Mesh(new TorusGeometry(0.055, 0.016, 8, 18), metal);
      eye.rotation.y = Math.PI / 2;
      eye.position.set((side * SIGN.x) / 3, SIGN.y / 2 + 0.03, 0);
      board.add(eye);
    }
    views.push({ body: sign, object: board });
    const signJoint: Joint = {
      a: world,
      b: sign,
      localA: SIGN_ANCHOR.clone(),
      localB: new Vector3(0, SIGN_ARM, 0),
      axis: xAxis,
      limit: SIGN_LIMIT,
    };
    for (const { object } of views) {
      scene.add(object);
    }

    const bodies = [...chain, sign];
    const joints = [...chainJoints, signJoint];
    const dots = new InstancedMesh(
      new SphereGeometry(0.05, 14, 10),
      standard(palette.amber, { emissive: 0.9 }),
      joints.length
    );
    dots.material.depthTest = false;
    dots.material.transparent = true;
    dots.renderOrder = 10;
    dots.frustumCulled = false;
    const axisLines = segments([], palette.cyan, { width: 2.6 });
    scene.add(dots, axisLines);

    // 鎖はまっすぐ伸ばして斜めに持ち上げ、看板は傾けて、手を放す
    const at = CHAIN_ANCHOR.clone();
    const tilt = new Quaternion().setFromAxisAngle(zAxis, CHAIN_START);
    for (const joint of chainJoints) {
      placeBelow(joint, at, tilt);
      at.add(new Vector3(0, -LINK_LENGTH, 0).applyQuaternion(tilt));
    }
    lantern.velocity.set(0, 0, 0.9);
    placeBelow(
      signJoint,
      SIGN_ANCHOR,
      new Quaternion().setFromAxisAngle(xAxis, SIGN_START)
    );

    const run = fixedStep(FRAME, 4);
    const matrix = new Matrix4();
    const point = new Vector3();
    const drawJoints = () => {
      const lines: Vector3[] = [];
      for (const [index, joint] of joints.entries()) {
        point
          .copy(joint.localA)
          .applyQuaternion(joint.a.rotation)
          .add(joint.a.position);
        dots.setMatrixAt(
          index,
          matrix.makeTranslation(point.x, point.y, point.z)
        );
        if (joint.axis) {
          const reach = joint.axis
            .clone()
            .applyQuaternion(joint.a.rotation)
            .multiplyScalar(joint === signJoint ? SIGN.x / 2 + 0.1 : 0.2);
          lines.push(point.clone().sub(reach), point.clone().add(reach));
        }
      }
      dots.instanceMatrix.needsUpdate = true;
      axisLines.setPoints(lines);
    };

    return {
      action() {
        // 続けて押しても勢いが積み重ならないよう、決めた高さまでの残りの分だけの速さにする
        const lifted = lantern.position.y - LANTERN_LOWEST;
        const speed = climbSpeed(
          lantern.velocity.length(),
          LANTERN_RISE - lifted
        );
        lantern.velocity
          .set(random() < 0.5 ? -1 : 1, 0, random() - 0.5)
          .setLength(speed);
        const rise =
          SIGN_ARM * (Math.cos(hingeAngle(signJoint)) - Math.cos(SIGN_SWING));
        const spin =
          climbSpeed(sign.angular.length() * SIGN_GYRATION, rise) /
          SIGN_GYRATION;
        sign.angular.set(sign.angular.x < 0 ? -spin : spin, 0, 0);
        // 重心も、蝶番のまわりの回転に合わせて動かす
        sign.velocity
          .copy(sign.angular)
          .cross(point.subVectors(sign.position, SIGN_ANCHOR));
      },
      update({ dt }) {
        const hinge = params["chain"] === "hinge";
        for (const joint of chainJoints) {
          joint.axis = hinge ? zAxis : null;
        }
        signJoint.limit = params["limit"] === true ? SIGN_LIMIT : null;
        const substeps = Number(params["substeps"]);
        run(dt, () => {
          for (let count = 0; count < substeps; count++) {
            stepJoints(bodies, joints, FRAME / substeps, DAMPING);
          }
        });
        for (const { body, object } of views) {
          object.position.copy(body.position);
          object.quaternion.copy(body.rotation);
        }
        const show = params["show"] === true;
        dots.visible = show;
        axisLines.visible = show;
        fan.visible = signJoint.limit !== null;
        drawJoints();
        const farthest = Math.max(...joints.map(jointGap));
        context.readout(
          "関節のずれ（最大）",
          `${(farthest * 1000).toFixed(1)} mm`
        );
        context.readout(
          "看板の角度",
          `${Math.round(hingeAngle(signJoint) * DEGREES)}°`
        );
        context.caption(describe(params));
      },
    };
  },
};
