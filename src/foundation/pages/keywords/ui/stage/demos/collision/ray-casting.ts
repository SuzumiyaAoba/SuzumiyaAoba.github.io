import {
  BoxGeometry,
  CylinderGeometry,
  Group,
  Mesh,
  PlaneGeometry,
  Quaternion,
  Shape,
  ShapeGeometry,
  SphereGeometry,
  Vector2,
  Vector3,
} from "three";
import type { MeshStandardMaterial, Color } from "three";
import { LEG } from "../../gait";
import {
  arrow,
  clamp,
  fixedStep,
  marker,
  palette,
  polyline,
  segments,
  standard,
} from "../../kit";
import { applyTwoBone, locomotion, mannequin } from "../../mannequin";
import type { Mannequin } from "../../mannequin";
import type { DemoContext, DemoModule } from "../../types";

type Hit = { t: number; normal: Vector3 };
type Solid = {
  name: string;
  material: MeshStandardMaterial;
  color: Color;
  /** 当たりに応じて色を変えるか。壁は面が大きいので変えない。 */
  isTinted: boolean;
  intersect: (origin: Vector3, direction: Vector3) => Hit | null;
};
type SolidHit = Hit & { solid: Solid };

/** 光線と球：|o + t d - c|² = r² の、小さいほうの解。 */
function raySphere(
  origin: Vector3,
  direction: Vector3,
  center: Vector3,
  radius: number
): Hit | null {
  const fromCenter = origin.clone().sub(center);
  const b = fromCenter.dot(direction);
  const discriminant = b * b - fromCenter.lengthSq() + radius * radius;
  if (discriminant < 0) {
    return null;
  }
  const t = -b - Math.sqrt(discriminant);
  if (t < 0) {
    return null;
  }
  const point = origin.clone().addScaledVector(direction, t);
  return { t, normal: point.sub(center).normalize() };
}

/** 光線と軸に平行な箱：3 組の平行な面に入る距離の最大と、出る距離の最小を比べる。 */
function rayBox(
  origin: Vector3,
  direction: Vector3,
  min: Vector3,
  max: Vector3
): Hit | null {
  let enter = Number.NEGATIVE_INFINITY;
  let exit = Number.POSITIVE_INFINITY;
  const normal = new Vector3();
  for (const axis of ["x", "y", "z"] as const) {
    const speed = direction[axis];
    if (Math.abs(speed) < 1e-9) {
      // この軸の向きには進まないので、始点が 2 枚の面の間になければ当たらない
      if (origin[axis] < min[axis] || origin[axis] > max[axis]) {
        return null;
      }
      continue;
    }
    const toMin = (min[axis] - origin[axis]) / speed;
    const toMax = (max[axis] - origin[axis]) / speed;
    if (Math.min(toMin, toMax) > enter) {
      enter = Math.min(toMin, toMax);
      normal.set(0, 0, 0);
      normal[axis] = -Math.sign(speed);
    }
    exit = Math.min(exit, Math.max(toMin, toMax));
  }
  return enter > exit || enter < 0 ? null : { t: enter, normal };
}

/** 光線と交わる物を、近い順に並べて返す。 */
const intersections = (
  solids: readonly Solid[],
  origin: Vector3,
  direction: Vector3
): SolidHit[] =>
  solids
    .flatMap((solid) => {
      const hit = solid.intersect(origin, direction);
      return hit ? [{ ...hit, solid }] : [];
    })
    .toSorted((a, b) => a.t - b.t);

const AIM_HEIGHT = 0.6;
const MAX_BOUNCES = 6;
const LASER = new Vector3(-4.7, AIM_HEIGHT, 0);
const BARREL = 0.7;

/** 照準の場面に置く物。球の中心と光線の高さをそろえ、反射した光線も同じ高さを進むようにする。 */
function aimSolids(group: Group) {
  const solids: Solid[] = [];
  const add = (
    name: string,
    mesh: Mesh,
    material: MeshStandardMaterial,
    intersect: Solid["intersect"]
  ) => {
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    group.add(mesh);
    solids.push({
      name,
      material,
      color: material.color.clone(),
      isTinted: name !== "壁",
      intersect,
    });
  };
  const addSphere = (x: number, z: number) => {
    const radius = AIM_HEIGHT;
    const material = standard("#8a97ab");
    const mesh = new Mesh(new SphereGeometry(radius, 40, 24), material);
    const center = mesh.position.set(x, radius, z).clone();
    add("球", mesh, material, (origin, direction) =>
      raySphere(origin, direction, center, radius)
    );
  };
  const addBox = (
    name: string,
    [x, z]: readonly [number, number],
    [w, h, d]: readonly [number, number, number]
  ) => {
    const material = standard(name === "壁" ? "#414c5e" : "#8a97ab");
    const mesh = new Mesh(new BoxGeometry(w, h, d), material);
    mesh.position.set(x, h / 2, z);
    const min = new Vector3(x - w / 2, 0, z - d / 2);
    const max = new Vector3(x + w / 2, h, z + d / 2);
    add(name, mesh, material, (origin, direction) =>
      rayBox(origin, direction, min, max)
    );
    return material;
  };
  addSphere(-1.2, -1.55);
  addSphere(2.2, 1.1);
  addSphere(0.2, 1.95);
  addBox("箱", [1.5, -1.65], [1.2, 1.2, 0.8]);
  addBox("箱", [-0.4, 0.2], [0.6, 1.1, 1.3]);
  addBox("箱", [3.8, -0.3], [0.5, 1.2, 1.9]);
  addBox("壁", [0, -3.1], [11.4, 0.8, 0.2]);
  addBox("壁", [5.6, 0], [0.2, 0.8, 6]);
  addBox("壁", [-5.6, 0], [0.2, 0.8, 6]);
  // 手前の壁は、内側の当たりが見えるように透かす
  const front = addBox("壁", [0, 3.1], [11.4, 0.8, 0.2]);
  front.transparent = true;
  front.opacity = 0.35;
  front.depthWrite = false;
  return solids;
}

function aimScene(context: DemoContext) {
  const group = new Group();
  context.scene.add(group);
  const solids = aimSolids(group);

  const turret = new Group();
  const base = new Mesh(
    new CylinderGeometry(0.3, 0.38, 0.75, 28),
    standard(palette.sky)
  );
  base.position.y = 0.375;
  const barrel = new Mesh(
    new CylinderGeometry(0.075, 0.09, BARREL, 20).rotateX(Math.PI / 2),
    standard("#4f6f96")
  );
  barrel.position.set(0, AIM_HEIGHT, BARREL / 2);
  base.castShadow = true;
  barrel.castShadow = true;
  turret.add(base, barrel);
  turret.position.set(LASER.x, 0, LASER.z);
  const glow = polyline([], palette.coral, { width: 10, opacity: 0.25 });
  const beam = polyline([], palette.coral, { width: 4 });
  const beyond = polyline([], palette.amber, {
    width: 2,
    dashed: true,
    opacity: 0.9,
  });
  group.add(turret, glow, beam, beyond);

  const bounceMarks = Array.from({ length: MAX_BOUNCES + 1 }, () => {
    const dot = marker(palette.coral, 0.075);
    const normal = arrow(palette.ink, { radius: 0.02 });
    group.add(dot, normal);
    return { dot, normal };
  });
  const tMarks = Array.from({ length: 5 }, (_, index) => {
    const color = index === 0 ? palette.coral : palette.amber;
    const dot = marker(color, 0.075);
    const label = context.label("", { color });
    group.add(dot, label);
    return { dot, label };
  });

  /** 1 本目の光線と交わる物に、手前から 5 つまで、距離 t の札を付ける。 */
  const showDistances = (origin: Vector3, direction: Vector3) => {
    const hits = intersections(solids, origin, direction);
    for (const [index, { dot, label }] of tMarks.entries()) {
      const hit = hits[index];
      dot.visible = index > 0 && hit !== undefined;
      label.visible = hit !== undefined;
      if (hit) {
        dot.position.copy(origin).addScaledVector(direction, hit.t);
        // 札は当たった点より少し手前に出す。壁の札は右端をその位置に合わせ、画面の端で切れないようにする
        label.position
          .copy(dot.position)
          .addScaledVector(direction, -0.4)
          .setY(AIM_HEIGHT + 0.9);
        label.center.x = hit.solid.name === "壁" ? 1 : 0.5;
        label.setText(`t = ${hit.t.toFixed(2)}`, hit.t.toFixed(1));
      }
      if (hit?.solid.isTinted === true && index > 0) {
        hit.solid.material.color.set(palette.amber);
      }
    }
    beyond.setPoints(
      [hits.at(0), hits.at(-1)].flatMap((hit) =>
        hit ? [origin.clone().addScaledVector(direction, hit.t)] : []
      )
    );
    return hits;
  };

  /** 当たった点で折り返しながら、光線の道すじをたどる。 */
  const trace = (start: Vector3, aim: Vector3, bounces: number) => {
    const path = [start];
    let origin = start;
    let direction = aim;
    for (const [index, { dot, normal }] of bounceMarks.entries()) {
      const [hit] =
        index <= bounces ? intersections(solids, origin, direction) : [];
      dot.visible = hit !== undefined;
      normal.visible = hit !== undefined;
      if (!hit) {
        continue;
      }
      const point = origin.clone().addScaledVector(direction, hit.t);
      path.push(point);
      dot.position.copy(point);
      normal.set(point, hit.normal.clone().multiplyScalar(0.7));
      if (hit.solid.isTinted) {
        hit.solid.material.color.set(palette.coral);
      }
      // 反射した向き：d - 2 (d・n) n。始点は面から少し浮かせ、同じ面にまた当たるのを防ぐ
      direction = direction
        .clone()
        .addScaledVector(hit.normal, -2 * direction.dot(hit.normal));
      origin = point.clone().addScaledVector(hit.normal, 1e-3);
    }
    return path;
  };

  const update = (time: number) => {
    const pointed = context.pointerOnPlane({
      normal: [0, 1, 0],
      origin: [0, AIM_HEIGHT, 0],
    });
    const sweep = Math.sin(time * 0.35) * 0.62;
    const aim =
      pointed && pointed.distanceTo(LASER) > BARREL + 0.1
        ? pointed.sub(LASER).setY(0).normalize()
        : new Vector3(Math.cos(sweep), 0, Math.sin(sweep));
    turret.rotation.y = Math.atan2(aim.x, aim.z);
    const muzzle = LASER.clone().addScaledVector(aim, BARREL);
    for (const { material, color } of solids) {
      material.color.copy(color);
    }
    const hits = showDistances(muzzle, aim);
    const bounces = Number(context.params["bounces"]);
    const path = trace(muzzle, aim, bounces);
    beam.setPoints(path);
    glow.setPoints(path);

    const [nearest] = hits;
    context.readout("光線と交わる物", `${hits.length} 個`);
    context.readout(
      "最初に当たる物",
      nearest ? `${nearest.solid.name}（t = ${nearest.t.toFixed(2)}）` : "なし"
    );
    context.readout(
      "調べた回数",
      `${solids.length} 個 × 光線 ${path.length - 1} 本`
    );
    const rule =
      hits.length > 1
        ? "光線と交わる物ごとに距離 t を求め、最小の物を当たりとする。"
        : "この向きで交わる物は 1 つだけなので、それが当たりになる。";
    context.caption(
      bounces > 0
        ? `${rule}当たった点の法線（白い矢印）で折り返すと、跳弾になる。`
        : rule
    );
  };
  return { group, update };
}

const HALF_WIDTH = 7;
const DEPTH = 2.2;
const TURN = 3;
/** 接地判定の光線を出す高さ（足元から）。 */
const RAY_START = 1;
const FRAME = 1 / 60;
const ground = (x: number) =>
  0.95 + 0.5 * Math.sin(0.9 * x + 0.4) + 0.17 * Math.sin(2.1 * x + 1.2);
const slopeAt = (x: number) => (ground(x + 0.01) - ground(x - 0.01)) / 0.02;

function terrain() {
  const top = new PlaneGeometry(2 * HALF_WIDTH, DEPTH, 240, 1);
  top.rotateX(-Math.PI / 2);
  const positions = top.getAttribute("position");
  for (let index = 0; index < positions.count; index++) {
    positions.setY(index, ground(positions.getX(index)));
  }
  top.computeVertexNormals();
  const outline = [
    new Vector2(-HALF_WIDTH, 0),
    ...Array.from({ length: 241 }, (_, index) => {
      const x = -HALF_WIDTH + (index / 240) * 2 * HALF_WIDTH;
      return new Vector2(x, ground(x));
    }),
    new Vector2(HALF_WIDTH, 0),
  ];
  const surface = new Mesh(top, standard("#4a617d", { roughness: 0.9 }));
  surface.receiveShadow = true;
  const cut = new Mesh(
    new ShapeGeometry(new Shape(outline)),
    standard("#26313f", { roughness: 1 })
  );
  cut.position.z = DEPTH / 2;
  const group = new Group();
  group.add(surface, cut);
  return group;
}

/** 平らな床用の歩きを、坂の高さと傾きに合わせて直す。 */
function fitLegs(man: Mannequin, x: number, facing: number) {
  const ankle = new Vector3();
  const tilt = new Quaternion();
  const before = new Quaternion();
  const parent = new Quaternion();
  const feet = (["L", "R"] as const).map((side) => {
    man.foot[side].getWorldPosition(ankle);
    man.foot[side].getWorldQuaternion(before);
    const target = ankle.clone();
    target.y += ground(ankle.x) - ground(x);
    tilt.setFromAxisAngle(new Vector3(0, 0, 1), Math.atan(slopeAt(ankle.x)));
    return { side, target, turned: tilt.clone().multiply(before) };
  });
  // 坂の下側の足が届くように、傾きに応じて腰を下げる
  man.hips.position.y -= 0.26 * Math.abs(slopeAt(x));
  man.root.updateWorldMatrix(true, true);
  for (const { side, target, turned } of feet) {
    const pole = target.clone().add(new Vector3(facing * 2, 0.6, 0));
    applyTwoBone(
      man.upperLeg[side],
      man.lowerLeg[side],
      target,
      pole,
      LEG.upper,
      LEG.lower
    );
    man.foot[side].parent?.getWorldQuaternion(parent);
    man.foot[side].quaternion.copy(parent.invert().multiply(turned));
  }
}

/** ほかの物に隠れない線にする。 */
const onTop = <T extends ReturnType<typeof segments>>(line: T) => {
  line.material.depthTest = false;
  line.renderOrder = 12;
  return line;
};

function groundScene(context: DemoContext) {
  const group = new Group();
  context.scene.add(group);
  const man = mannequin({ accent: palette.amber });
  const walk = locomotion(man);
  const hitRay = onTop(segments([], palette.lime, { width: 4 }));
  const missRay = onTop(segments([], palette.pink, { width: 4 }));
  const rest = onTop(
    segments([], palette.ink, {
      width: 2,
      dashed: true,
      dashSize: 0.05,
      gapSize: 0.04,
    })
  );
  const normal = arrow(palette.ink, { radius: 0.022 });
  const state = context.label("", { tone: "strong" });
  const lossMarks = Array.from({ length: 8 }, () => {
    const mark = marker(palette.pink, 0.07);
    mark.visible = false;
    group.add(mark);
    return mark;
  });
  group.add(terrain(), man.root, hitRay, missRay, rest, normal, state);

  let x = -2.8;
  let y = ground(x);
  let facing = 1;
  let fall = 0;
  let isGrounded = true;
  let airTime = 0;
  let losses = 0;
  let sinceLoss = Number.POSITIVE_INFINITY;
  let moved = 0;
  const tick = fixedStep(FRAME, 5);

  const step = (speed: number, reach: number) => {
    x += facing * speed * FRAME;
    moved += speed * FRAME;
    if (Math.abs(x) > TURN) {
      facing = -Math.sign(x);
      x = clamp(x, -TURN, TURN);
    }
    const distance = y + RAY_START - ground(x);
    const wasGrounded = isGrounded;
    isGrounded = distance <= RAY_START + reach;
    sinceLoss += FRAME;
    if (isGrounded) {
      y = ground(x);
      fall = 0;
      airTime = 0;
      return;
    }
    if (wasGrounded) {
      const mark = lossMarks[losses % lossMarks.length];
      mark?.position.set(x, ground(x) + 0.05, DEPTH / 2 - 0.12);
      if (mark) {
        mark.visible = true;
      }
      losses++;
      sinceLoss = 0;
    }
    fall += 9.8 * FRAME;
    y = Math.max(ground(x), y - fall * FRAME);
    airTime += FRAME;
  };

  const drawRay = (reach: number) => {
    const at = (height: number) => new Vector3(x, height, 0);
    const start = y + RAY_START;
    const surface = ground(x);
    hitRay.visible = isGrounded;
    missRay.visible = !isGrounded;
    hitRay.setPoints([at(start), at(surface)]);
    missRay.setPoints([at(start), at(y - reach)]);
    rest.visible = isGrounded;
    rest.setPoints([at(surface), at(surface - reach)]);
    normal.visible = isGrounded;
    if (isGrounded) {
      const up = new Vector3(-slopeAt(x), 1, 0).normalize();
      normal.set(new Vector3(x, surface, 0.62), up.multiplyScalar(0.75));
    }
  };

  const pose = (speed: number, dt: number) => {
    man.root.position.set(x, y, 0);
    man.root.rotation.y = (facing * Math.PI) / 2;
    walk(isGrounded ? moved : 0, isGrounded ? speed : 0, dt);
    moved = 0;
    man.root.updateWorldMatrix(true, true);
    if (isGrounded) {
      fitLegs(man, x, facing);
      return;
    }
    for (const [side, sign] of [
      ["L", 1],
      ["R", -1],
    ] as const) {
      man.upperArm[side].rotation.set(-0.3, 0, sign * 1.1);
      man.forearm[side].rotation.set(-0.5, 0, 0);
      man.upperLeg[side].rotation.set(-0.35 - 0.2 * sign, 0, 0);
      man.lowerLeg[side].rotation.set(0.7, 0, 0);
    }
  };

  const reset = () => {
    losses = 0;
    sinceLoss = Number.POSITIVE_INFINITY;
    for (const mark of lossMarks) {
      mark.visible = false;
    }
  };

  const update = (dt: number) => {
    const speed = Number(context.params["speed"]);
    const reach = Number(context.params["reach"]);
    tick(dt, () => step(speed, reach));
    pose(speed, dt);
    drawRay(reach);
    state.setText(isGrounded ? "接地" : "空中");
    state.position.set(x, y + 2.1, 0);

    const descent = -facing * slopeAt(x);
    const degrees = (Math.atan(Math.abs(descent)) * 180) / Math.PI;
    context.readout(
      "状態",
      isGrounded ? "接地" : `空中（${airTime.toFixed(2)} 秒）`
    );
    context.readout(
      "坂の角度",
      `${descent > 0 ? "下り" : "上り"} ${degrees.toFixed(0)}°`
    );
    context.readout(
      "1 フレームで下がる地面",
      `${Math.max(0, descent * speed * FRAME).toFixed(3)} m`
    );
    context.readout("接地が途切れた回数", `${losses} 回`);
    context.caption(
      sinceLoss < 2.5
        ? "地面が、調べる長さより下まで一度に下がった。光線が届かず、下り坂の途中なのに空中と判定されて落ちる。"
        : "腰から真下へ光線を飛ばし、足元から調べる長さの中に地面があれば接地とする。足は、当たった高さに合わせる。"
    );
  };
  return { group, update, reset };
}

const VIEWS = {
  aim: { position: [0, 7.9, 7], target: [0, 0, 0.45] },
  ground: { position: [0, 2.6, 7], target: [0, 1.62, 0] },
} as const;

export const demo: DemoModule = {
  alt: "光線と物体の交差を調べるレイキャストのデモ。「照準と跳弾」では、銃口からカーソルの方向へ光線を飛ばし、球・箱・壁との交点までの距離をすべて求めて、いちばん近い物を当たりとする。当たった点の法線で折り返すと、跳弾になる。「接地判定」では、キャラクターの腰から真下へ光線を飛ばし、地面までの距離と坂の傾きを調べる。足元から下へ調べる長さが短すぎると、速く下り坂を歩いたときに地面を見失い、空中と判定される。",
  camera: { ...VIEWS.aim, fov: 40 },
  controls: [
    {
      type: "select",
      key: "mode",
      label: "使い方",
      value: "aim",
      options: [
        { value: "aim", label: "照準と跳弾" },
        { value: "ground", label: "接地判定" },
      ],
    },
    {
      type: "range",
      key: "bounces",
      label: "反射の回数（照準）",
      min: 0,
      max: MAX_BOUNCES,
      step: 1,
      value: 2,
      format: (value) => `${value} 回`,
    },
    {
      type: "range",
      key: "reach",
      label: "足元から下へ調べる長さ（接地）",
      min: 0.01,
      max: 0.3,
      step: 0.01,
      value: 0.2,
      format: (value) => `${value.toFixed(2)} m`,
    },
    {
      type: "range",
      key: "speed",
      label: "歩く速さ（接地）",
      min: 0.5,
      max: 5,
      step: 0.1,
      value: 1.5,
      format: (value) => `${value.toFixed(1)} m/s`,
    },
  ],
  legend: [
    {
      color: palette.coral,
      label: "光線と、当たった物",
      when: [{ key: "mode", is: ["aim"] }],
    },
    {
      color: palette.amber,
      label: "光線の先にあるが、届かない物",
      when: [{ key: "mode", is: ["aim"] }],
    },
    { color: palette.ink, label: "当たった点の法線" },
    {
      color: palette.lime,
      label: "地面に届いた光線",
      when: [{ key: "mode", is: ["ground"] }],
    },
    {
      color: palette.pink,
      label: "地面に届かなかった光線",
      when: [{ key: "mode", is: ["ground"] }],
    },
  ],
  hint: "「照準と跳弾」では、カーソルを向けた方向へ撃ちます。",
  setup(context) {
    const aim = aimScene(context);
    const walk = groundScene(context);
    let mode = "";
    const enter = (next: string) => {
      const view = VIEWS[next === "ground" ? "ground" : "aim"];
      if (mode !== "" || next === "ground") {
        context.setView(view.position, view.target);
      }
      mode = next;
      aim.group.visible = mode === "aim";
      walk.group.visible = mode === "ground";
      walk.reset();
      for (const name of [
        "光線と交わる物",
        "最初に当たる物",
        "調べた回数",
        "状態",
        "坂の角度",
        "1 フレームで下がる地面",
        "接地が途切れた回数",
      ]) {
        context.readout(name, "");
      }
    };
    return {
      update({ time, dt }) {
        const next = String(context.params["mode"]);
        if (next !== mode) {
          enter(next);
        }
        if (mode === "aim") {
          aim.update(time);
        } else {
          walk.update(dt);
        }
      },
      change(key) {
        if (key === "reach" || key === "speed") {
          walk.reset();
        }
      },
    };
  },
};
