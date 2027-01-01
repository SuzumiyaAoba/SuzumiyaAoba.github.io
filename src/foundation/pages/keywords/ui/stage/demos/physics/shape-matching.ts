import {
  BufferAttribute,
  BufferGeometry,
  IcosahedronGeometry,
  Matrix3,
  Mesh,
  MeshBasicMaterial,
  MeshPhysicalMaterial,
  Quaternion,
  TorusGeometry,
  TorusKnotGeometry,
  Vector3,
} from "three";
import { RoundedBoxGeometry } from "three/addons/geometries/RoundedBoxGeometry.js";
import { mergeVertices } from "three/addons/utils/BufferGeometryUtils.js";
import { fixedStep, mix, palette, segments, standard } from "../../kit";
import type { DemoContext, DemoModule } from "../../types";

const GRAVITY = 9.81;
/** 1 ステップの長さ。α は 1 ステップで引き戻す割合なので、刻みを一定にする。 */
const STEP = 1 / 60;
/** 1 ステップで、点の速度を目標の形の動きにそろえる割合。形の揺れだけが収まる。 */
const SETTLE = 0.05;
/** 床や段に触れている点の、面に沿う動きを残す割合。 */
const GRIP = 0.75;
/** 線形モードで、伸び縮みを含む変形を回転に混ぜる割合。 */
const STRETCH = 0.5;
/** つぶれた形の体積を戻すときに、広げすぎないための下限。 */
const MIN_VOLUME = 0.4;
const POKE_RADIUS = 1.4;
const POKE_SPEED = 6.5;
const STAIR_DEPTH = 1.5;
const STAIR_ROUND = 0.2;
const STAIRS = [
  { left: 0.9, right: 4.1, height: 0.5 },
  { left: 2.5, right: 4.1, height: 1 },
];

const columns = [new Vector3(), new Vector3(), new Vector3()] as const;
const rotated = [new Vector3(), new Vector3(), new Vector3()] as const;
const omega = new Vector3();
const cross = new Vector3();
const turn = new Quaternion();

/**
 * 変形の行列から回転だけを取り出す（Müller らの反復法）。
 * 前のステップの回転 q から始め、回した軸が行列の各列に重なる向きへ少しずつ回す。
 */
function extractRotation(a: Matrix3, q: Quaternion) {
  a.extractBasis(columns[0], columns[1], columns[2]);
  for (let iteration = 0; iteration < 12; iteration++) {
    rotated[0].set(1, 0, 0).applyQuaternion(q);
    rotated[1].set(0, 1, 0).applyQuaternion(q);
    rotated[2].set(0, 0, 1).applyQuaternion(q);
    omega.set(0, 0, 0);
    let aligned = 0;
    for (const [index, column] of columns.entries()) {
      const axis = rotated[index] ?? column;
      omega.add(cross.crossVectors(axis, column));
      aligned += axis.dot(column);
    }
    omega.divideScalar(Math.abs(aligned) + 1e-9);
    const angle = omega.length();
    if (angle < 1e-9) {
      break;
    }
    turn.setFromAxisAngle(omega.divideScalar(angle), angle);
    q.premultiply(turn).normalize();
  }
}

/** 点の組 (p, q) について Σ p qᵀ を求める。 */
function sumOuterProducts(
  p: Float32Array,
  center: Vector3,
  q: Float32Array,
  out: Matrix3
) {
  const e = out.set(0, 0, 0, 0, 0, 0, 0, 0, 0).elements;
  for (let at = 0; at < q.length; at += 3) {
    const px = (p[at] ?? 0) - center.x;
    const py = (p[at + 1] ?? 0) - center.y;
    const pz = (p[at + 2] ?? 0) - center.z;
    for (let column = 0; column < 3; column++) {
      const value = q[at + column] ?? 0;
      e[column * 3] = (e[column * 3] ?? 0) + px * value;
      e[column * 3 + 1] = (e[column * 3 + 1] ?? 0) + py * value;
      e[column * 3 + 2] = (e[column * 3 + 2] ?? 0) + pz * value;
    }
  }
  return out;
}

function centerOf(points: Float32Array, out: Vector3) {
  out.set(0, 0, 0);
  for (let at = 0; at < points.length; at += 3) {
    out.x += points[at] ?? 0;
    out.y += points[at + 1] ?? 0;
    out.z += points[at + 2] ?? 0;
  }
  return out.multiplyScalar(3 / points.length);
}

const push = new Vector3();
const speed = new Vector3();

/** 角を丸めた段の表面まで、点を押し出す向きと深さを push に入れる。外にあれば false。 */
function pushFromStair(point: Vector3, stair: (typeof STAIRS)[number]) {
  const half = (stair.right - stair.left) / 2;
  const x = point.x - (stair.left + stair.right) / 2;
  // 丸みの分だけ内側へ縮めた箱からの差。段は床の下まで続いているものとして扱う
  const outX = Math.abs(x) - (half - STAIR_ROUND);
  const outY = point.y - (stair.height - STAIR_ROUND);
  const outZ = Math.abs(point.z) - (STAIR_DEPTH - STAIR_ROUND);
  if (Math.max(outX, outY, outZ) <= 0) {
    // 縮めた箱の中：いちばん近い面へ出す
    const nearest = Math.max(outX, outY, outZ);
    push.set(
      nearest === outX ? Math.sign(x) : 0,
      nearest === outX || nearest !== outY ? 0 : 1,
      nearest === outX || nearest === outY ? 0 : Math.sign(point.z)
    );
    push.multiplyScalar(STAIR_ROUND - nearest);
    return true;
  }
  push.set(
    Math.max(0, outX) * Math.sign(x),
    Math.max(0, outY),
    Math.max(0, outZ) * Math.sign(point.z)
  );
  const distance = push.length();
  if (distance >= STAIR_ROUND) {
    return false;
  }
  push.multiplyScalar((STAIR_ROUND - distance) / distance);
  return true;
}

/** 床と階段の外へ押し戻し、めり込む向きの速度を消して、面に沿う速度を弱める。 */
function collide(
  positions: Float32Array,
  velocities: Float32Array,
  at: number
) {
  const point = new Vector3().fromArray(positions, at);
  const slide = () => {
    point.add(push);
    push.normalize();
    speed.fromArray(velocities, at);
    const into = Math.min(0, speed.dot(push));
    speed.addScaledVector(push, -into).multiplyScalar(GRIP);
    speed.toArray(velocities, at);
  };
  let touched = false;
  if (point.y < 0) {
    push.set(0, -point.y, 0);
    slide();
    touched = true;
  }
  for (const stair of STAIRS) {
    if (pushFromStair(point, stair)) {
      slide();
      touched = true;
    }
  }
  if (touched) {
    point.toArray(positions, at);
  }
}

function createBlob(
  context: DemoContext,
  source: BufferGeometry,
  color: string,
  start: Vector3,
  tilt: number
) {
  source.deleteAttribute("normal");
  source.deleteAttribute("uv");
  const geometry = mergeVertices(source);
  source.dispose();
  const original = geometry.getAttribute("position");
  const rest = Float32Array.from(original.array);
  const { count } = original;
  const center = centerOf(rest, new Vector3());
  for (let at = 0; at < rest.length; at += 3) {
    rest[at] = (rest[at] ?? 0) - center.x;
    rest[at + 1] = (rest[at + 1] ?? 0) - center.y;
    rest[at + 2] = (rest[at + 2] ?? 0) - center.z;
  }
  const positions = new Float32Array(rest.length);
  const velocities = new Float32Array(rest.length);
  const goals = new Float32Array(rest.length);
  const lastGoals = new Float32Array(rest.length);
  const rotation = new Quaternion();

  geometry.setAttribute("position", new BufferAttribute(positions, 3));
  const mesh = new Mesh(
    geometry,
    new MeshPhysicalMaterial({
      color,
      roughness: 0.2,
      clearcoat: 1,
      clearcoatRoughness: 0.2,
      transmission: 0.25,
      thickness: 1,
    })
  );
  mesh.castShadow = true;
  mesh.frustumCulled = false;
  // 目標の形：同じ面を、目標の位置で網として重ねる
  const ghostGeometry = new BufferGeometry();
  ghostGeometry.setIndex(geometry.getIndex());
  ghostGeometry.setAttribute("position", new BufferAttribute(goals, 3));
  const ghost = new Mesh(
    ghostGeometry,
    new MeshBasicMaterial({
      color: palette.cyan,
      wireframe: true,
      transparent: true,
      opacity: 0.3,
    })
  );
  ghost.frustumCulled = false;
  const pulls = segments([], palette.cyan, { width: 2 });
  context.scene.add(mesh, ghost, pulls);

  const restSpread = sumOuterProducts(
    rest,
    new Vector3(),
    rest,
    new Matrix3()
  ).invert();
  const matching = new Matrix3();
  const deformation = new Matrix3();
  const point = new Vector3();
  const stretched = new Vector3();

  /** 目標の形：元の形を、今の点にいちばんよく重なる向きと位置に置く。 */
  const findGoals = (linear: boolean) => {
    centerOf(positions, center);
    sumOuterProducts(positions, center, rest, matching);
    extractRotation(matching, rotation);
    if (linear) {
      // 今の点に合う線形変形を求め、体積が変わらないようにそろえる
      deformation.multiplyMatrices(matching, restSpread);
      const volume = deformation.determinant();
      deformation.multiplyScalar(1 / Math.cbrt(Math.max(MIN_VOLUME, volume)));
    }
    for (let at = 0; at < rest.length; at += 3) {
      point.fromArray(rest, at);
      if (linear) {
        stretched.copy(point).applyMatrix3(deformation);
      }
      point.applyQuaternion(rotation);
      if (linear) {
        point.lerp(stretched, STRETCH);
      }
      point.add(center).toArray(goals, at);
    }
  };

  const drop = () => {
    rotation.setFromAxisAngle(new Vector3(1, 0.5, 0.2).normalize(), tilt);
    for (let at = 0; at < rest.length; at += 3) {
      point
        .fromArray(rest, at)
        .applyQuaternion(rotation)
        .add(start)
        .toArray(positions, at);
    }
    velocities.fill(0);
    goals.set(positions);
  };
  drop();

  return {
    count,
    drop,
    step(alpha: number, linear: boolean) {
      lastGoals.set(goals);
      findGoals(linear);
      for (let at = 0; at < rest.length; at++) {
        const goal = goals[at] ?? 0;
        let velocity = velocities[at] ?? 0;
        // 形の揺れを、目標の形の動きに合わせて少しずつ収める
        velocity += SETTLE * ((goal - (lastGoals[at] ?? 0)) / STEP - velocity);
        // 目標との差を、1 ステップで α の割合だけ詰める速度を足す
        velocity += (alpha * (goal - (positions[at] ?? 0))) / STEP;
        velocity -= at % 3 === 1 ? GRAVITY * STEP : 0;
        velocities[at] = velocity;
        positions[at] = (positions[at] ?? 0) + velocity * STEP;
      }
      for (let at = 0; at < rest.length; at += 3) {
        collide(positions, velocities, at);
      }
    },
    poke(target: Vector3) {
      for (let at = 0; at < rest.length; at += 3) {
        const distance = Math.hypot(
          (positions[at] ?? 0) - target.x,
          (positions[at + 2] ?? 0) - target.z
        );
        velocities[at + 1] =
          (velocities[at + 1] ?? 0) +
          Math.max(0, 1 - distance / POKE_RADIUS) * POKE_SPEED;
      }
    },
    /** 描画を更新し、目標の形からいちばん離れた点の距離を返す。 */
    draw(showGoals: boolean) {
      geometry.getAttribute("position").needsUpdate = true;
      geometry.computeVertexNormals();
      ghostGeometry.getAttribute("position").needsUpdate = true;
      ghost.visible = showGoals;
      pulls.visible = showGoals;
      mesh.material.transparent = showGoals;
      mesh.material.opacity = showGoals ? 0.55 : 1;
      const links: Vector3[] = [];
      let farthest = 0;
      for (let at = 0; at < rest.length; at += 3) {
        const from = point.fromArray(positions, at);
        const to = stretched.fromArray(goals, at);
        farthest = Math.max(farthest, from.distanceTo(to));
        if (showGoals && at % 12 === 0) {
          links.push(from.clone(), to.clone());
        }
      }
      if (showGoals) {
        pulls.setPoints(links);
      }
      return farthest;
    },
  };
}

function describe(alpha: number, linear: boolean, showGoals: boolean) {
  if (showGoals) {
    return "青緑の網が目標の形。各点は、目標の形の中の自分の位置へ、青緑の線の向きに引き戻される。点同士のつながりは計算に使わない。";
  }
  if (alpha >= 0.85) {
    return "引き戻す割合が 1 に近いと、点は 1 ステップで目標の形へ戻るので、つぶれずに硬い物のように転がる。";
  }
  if (linear) {
    return "目標の形にも伸び縮みを許すので、全体が押しつぶされたり引き伸ばされたりしながら、ゆっくり元の形へ戻る。";
  }
  return "元の形を、今の点にいちばんよく重なる向きと位置に置き、そこへ各点を引き戻す。ばねがなくても、つぶれた形が元に戻る。";
}

export const demo: DemoModule = {
  alt: "柔らかい塊を、シェイプマッチングで動かすデモ。球・ドーナツ・結び目の 3 つの塊が階段と床に落ち、つぶれて弾み、元の形へ戻る。各点は、元の形を今の点にいちばんよく重なる向きと位置に置いた「目標の形」へ、毎ステップ引き戻される。点同士をつなぐばねは使わない。目標の形は、青緑の網として重ねて表示できる。",
  camera: { position: [0.6, 3.5, 7.9], target: [0.7, 1.1, 0] },
  controls: [
    { type: "button", key: "drop", label: "落とす" },
    {
      type: "range",
      key: "stiffness",
      label: "形に戻る強さ α",
      min: 0.02,
      max: 1,
      step: 0.01,
      value: 0.12,
      hint: "1 ステップで、目標の形との差を詰める割合です。",
    },
    {
      type: "select",
      key: "mode",
      label: "目標の形",
      value: "rigid",
      options: [
        { value: "rigid", label: "回転だけ" },
        { value: "linear", label: "伸び縮みも許す" },
      ],
    },
    { type: "toggle", key: "goals", label: "目標の形を表示", value: false },
  ],
  legend: [
    {
      color: palette.cyan,
      label: "目標の形と、引き戻す向き",
      when: [{ key: "goals", is: [true] }],
    },
  ],
  hint: "地面をクリックすると、下からつつけます。",
  setup(context) {
    const { scene, params } = context;
    const blobs = [
      createBlob(
        context,
        new IcosahedronGeometry(0.8, 9),
        "#6fb3ff",
        new Vector3(-2.5, 2.3, 0.1),
        0.7
      ),
      createBlob(
        context,
        new TorusGeometry(0.6, 0.27, 16, 40),
        "#f5a35c",
        new Vector3(0.45, 2.9, 0.2),
        1.7
      ),
      createBlob(
        context,
        new TorusKnotGeometry(0.5, 0.18, 120, 12),
        "#c792ea",
        new Vector3(3, 3.5, 0),
        2.7
      ),
    ];
    for (const { left, right, height } of STAIRS) {
      const stair = new Mesh(
        new RoundedBoxGeometry(
          right - left,
          height + STAIR_ROUND * 2,
          STAIR_DEPTH * 2,
          6,
          STAIR_ROUND
        ),
        standard("#566076", { roughness: 0.6 })
      );
      stair.position.set((left + right) / 2, height / 2 - STAIR_ROUND, 0);
      stair.receiveShadow = true;
      stair.castShadow = true;
      scene.add(stair);
    }

    context.onPick((point) => {
      for (const blob of blobs) {
        blob.poke(point);
      }
    });

    const drop = () => {
      for (const blob of blobs) {
        blob.drop();
      }
    };
    const advance = () => {
      for (const blob of blobs) {
        blob.step(Number(params["stiffness"]), params["mode"] === "linear");
      }
    };
    // 開いた時点で着地しているよう、先に進めておく
    for (let time = 0; time < 0.6; time += STEP) {
      advance();
    }
    const run = fixedStep(STEP, 4);
    let shownGap = 0;

    return {
      action: drop,
      update({ dt }) {
        run(dt, advance);
        const showGoals = params["goals"] === true;
        const gaps = blobs.map((blob) => blob.draw(showGoals));
        shownGap = mix(shownGap, Math.max(...gaps), 0.2);
        context.readout(
          "点の数",
          blobs.map((blob) => blob.count.toLocaleString("en-US")).join(" / ")
        );
        context.readout(
          "目標の形とのずれ（最大）",
          `${(shownGap * 100).toFixed(0)} cm`
        );
        context.caption(
          describe(
            Number(params["stiffness"]),
            params["mode"] === "linear",
            showGoals
          )
        );
      },
    };
  },
};
