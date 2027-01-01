import {
  BoxGeometry,
  Mesh,
  MeshPhysicalMaterial,
  Quaternion,
  SphereGeometry,
  Vector3,
} from "three";
import type { BufferGeometry } from "three";
import { mergeVertices } from "three/addons/utils/BufferGeometryUtils.js";
import { BEND, createJelly, SHEAR, STRUCTURAL } from "../../jelly";
import type { Contact, SpringSettings } from "../../jelly";
import { clamp, fixedStep, palette, segments, standard, TAU } from "../../kit";
import type { DemoContext, DemoModule } from "../../types";
import { handle } from "../../widgets";

const N = 5;
const SIZE = 1.6;
const MASS = 0.1;
const STEP = 1 / 1200;
/** 表示用の面の細かさと、角の丸み。 */
const FACE = 14;
const ROUND = 0.22;
/** つまんだ角を引く力の強さ（N/m）。 */
const PULL = 260;
const PULL_REACH = 1.1;
const HILL = { x: 1.95, y: -1.1, z: 0, radius: 1.65 };
/** ばね定数を変えたときに追いつく速さ（1 秒で何倍まで）。急に硬くすると、つぶれた分の力で飛び上がる。 */
const STIFFEN_RATE = 12;

const floorContact: Contact = (_x, y, _z, normal) => {
  normal.x = 0;
  normal.y = 1;
  normal.z = 0;
  return -y;
};
const hillContact: Contact = (x, y, z, normal) => {
  const dx = x - HILL.x;
  const dy = y - HILL.y;
  const dz = z - HILL.z;
  const distance = Math.max(1e-6, Math.hypot(dx, dy, dz));
  normal.x = dx / distance;
  normal.y = dy / distance;
  normal.z = dz / distance;
  return HILL.radius - distance;
};
const CONTACTS = [hillContact, floorContact];

/** 角を丸めた立方体の面。質点とは別に、表示のためだけに細かく分ける。 */
function roundedCube(): BufferGeometry {
  const box = new BoxGeometry(SIZE, SIZE, SIZE, FACE, FACE, FACE);
  box.deleteAttribute("normal");
  box.deleteAttribute("uv");
  const geometry = mergeVertices(box);
  box.dispose();
  const points = geometry.getAttribute("position");
  const point = new Vector3();
  const core = new Vector3();
  const inner = SIZE / 2 - ROUND;
  for (let index = 0; index < points.count; index++) {
    point.fromBufferAttribute(points, index);
    core.copy(point).clampScalar(-inner, inner);
    point.sub(core).setLength(ROUND).add(core);
    points.setXYZ(index, point.x, point.y, point.z);
  }
  return geometry;
}

/** 面の頂点を、それを囲む 8 個の質点の重み付き平均で動かす。 */
function skinTo(
  geometry: BufferGeometry,
  jelly: ReturnType<typeof createJelly>
) {
  const points = geometry.getAttribute("position");
  const nodes = new Uint16Array(points.count * 8);
  const weights = new Float32Array(points.count * 8);
  for (let index = 0; index < points.count; index++) {
    const cell = [
      points.getX(index),
      points.getY(index),
      points.getZ(index),
    ].map((value) => {
      const at = clamp(value / SIZE + 0.5) * (N - 1);
      const from = Math.min(N - 2, Math.floor(at));
      return { from, t: at - from };
    });
    for (let corner = 0; corner < 8; corner++) {
      let node = 0;
      let weight = 1;
      for (const [axis, { from, t }] of cell.entries()) {
        const far = Math.floor(corner / 2 ** axis) % 2;
        node += (from + far) * N ** axis;
        weight *= far === 1 ? t : 1 - t;
      }
      nodes[index * 8 + corner] = node;
      weights[index * 8 + corner] = weight;
    }
  }
  return () => {
    for (let index = 0; index < points.count; index++) {
      let x = 0;
      let y = 0;
      let z = 0;
      for (let slot = index * 8; slot < index * 8 + 8; slot++) {
        const at = (nodes[slot] ?? 0) * 3;
        const weight = weights[slot] ?? 0;
        x += (jelly.positions[at] ?? 0) * weight;
        y += (jelly.positions[at + 1] ?? 0) * weight;
        z += (jelly.positions[at + 2] ?? 0) * weight;
      }
      points.setXYZ(index, x, y, z);
    }
    points.needsUpdate = true;
    geometry.computeVertexNormals();
  };
}

function createBlock(
  context: DemoContext,
  color: string,
  start: Vector3,
  tilt: number
) {
  const { scene } = context;
  const jelly = createJelly(N, SIZE, MASS);
  const mesh = new Mesh(
    roundedCube(),
    new MeshPhysicalMaterial({
      color,
      roughness: 0.2,
      transmission: 0.3,
      thickness: 1.2,
      clearcoat: 1,
      clearcoatRoughness: 0.15,
    })
  );
  mesh.castShadow = true;
  mesh.frustumCulled = false;
  const updateSkin = skinTo(mesh.geometry, jelly);
  scene.add(mesh);

  // つまむ角：手前の上の角の質点。印は、丸めた面の角に合わせて少し内側へ置く
  const corner = N * N * N - 1;
  const innerNode = N * N * N - 1 - (N * N + N + 1);
  const inset = (ROUND * (1 - 1 / Math.sqrt(3))) / (SIZE / (N - 1));
  const cornerAt = new Vector3();
  const gripAt = new Vector3();
  const grip = handle(palette.ink, 0.085);
  scene.add(grip);
  let held = false;
  context.draggable(grip, {
    normal: [0, 0, 1],
    clamp: (position) =>
      position.set(
        clamp(position.x, -4.6, 4.6),
        clamp(position.y, 0.1, 4),
        position.z
      ),
    onDrag: () => {
      held = true;
    },
  });
  // 角だけが尖らないよう、近くの質点にも力を分ける
  const cornerRest = new Vector3().fromArray(jelly.rest, corner * 3);
  const shares = Array.from({ length: jelly.count }, (_, index) => {
    const distance = cornerRest.distanceTo(
      new Vector3().fromArray(jelly.rest, index * 3)
    );
    return Math.max(0, 1 - distance / PULL_REACH);
  });
  const total = shares.reduce((sum, share) => sum + share, 0);
  const pull = (forces: Float32Array) => {
    const axes = [grip.position.x, grip.position.y, grip.position.z];
    for (const [axis, target] of axes.entries()) {
      const gap = target - (jelly.positions[corner * 3 + axis] ?? 0);
      for (const [index, share] of shares.entries()) {
        if (share > 0) {
          const at = index * 3 + axis;
          forces[at] = (forces[at] ?? 0) + (PULL * gap * share) / total;
        }
      }
    }
  };

  const scratch = new Vector3();
  const drop = () => {
    held = false;
    jelly.place(
      start,
      new Quaternion().setFromAxisAngle(
        new Vector3(1, 0.3, 0.6).normalize(),
        tilt
      ),
      scratch
    );
  };
  drop();
  return {
    jelly,
    mesh,
    drop,
    step: (settings: SpringSettings) =>
      jelly.step(STEP, settings, CONTACTS, held ? pull : undefined),
    draw(xray: boolean) {
      held &&= context.pointer.down;
      if (!held) {
        cornerAt.fromArray(jelly.positions, corner * 3);
        gripAt.fromArray(jelly.positions, innerNode * 3);
        grip.position.lerpVectors(cornerAt, gripAt, inset);
      }
      updateSkin();
      mesh.material.transparent = xray;
      mesh.material.opacity = xray ? 0.22 : 1;
      mesh.material.transmission = xray ? 0 : 0.3;
    },
  };
}

function describe(settings: SpringSettings, xray: boolean) {
  if (!settings.shear) {
    return "斜めのばねがないと、辺の長さを保ったまま面をひし形にずらす変形を止められず、立方体は床の上でつぶれてしまう。";
  }
  if (xray) {
    return "1 個のゼリーは 125 個の質点と 1,261 本のばね。表面のメッシュは、近くの質点の動きを平均して後から付いていく。";
  }
  if (settings.stiffness < 70) {
    return "ばねが柔らかいと、着地の勢いで大きくつぶれる。つぶれすぎると、一部の格子が裏返って戻らなくなることがある。";
  }
  return "ばねは、伸びれば両端の質点を引き寄せ、縮めば押し離す。この力の合計で質点を動かすと、つぶれても元の形へ戻る。";
}

export const demo: DemoModule = {
  alt: "質点（重さを持つ点）をばねでつないだ立方体のゼリー 2 個を、床と丘の上に落とすデモ。1 個は 5×5×5 個の質点と、隣同士・斜め・1 つ飛ばしの 3 種類のばねでできていて、着地するとつぶれて弾み、元の形へ戻る。角の白い点をドラッグすると、つまんで引っ張れる。斜めのばねを外すと、立方体は形を保てずにつぶれてしまう。",
  camera: { position: [0.9, 3, 7.5], target: [0.1, 0.95, 0], fov: 38 },
  controls: [
    { type: "button", key: "drop", label: "落とす" },
    {
      type: "range",
      key: "stiffness",
      label: "ばね定数",
      min: 20,
      max: 400,
      step: 10,
      value: 160,
    },
    {
      type: "range",
      key: "damping",
      label: "ばねの減衰",
      min: 0,
      max: 3,
      step: 0.1,
      value: 1.2,
    },
    {
      type: "toggle",
      key: "shear",
      label: "斜め（せん断）のばね",
      value: true,
    },
    {
      type: "toggle",
      key: "bend",
      label: "1 つ飛ばし（曲げ）のばね",
      value: true,
    },
    { type: "toggle", key: "springs", label: "ばねを表示", value: false },
  ],
  legend: [
    {
      color: palette.amber,
      label: "構造のばね（隣同士）",
      when: [{ key: "springs", is: [true] }],
    },
    {
      color: palette.sky,
      label: "せん断のばね（斜め）",
      when: [{ key: "springs", is: [true] }],
    },
    {
      color: palette.violet,
      label: "曲げのばね（1 つ飛ばし）",
      when: [{ key: "springs", is: [true] }],
    },
  ],
  hint: "角の白い点をドラッグすると、引っ張れます。",
  setup(context) {
    const { scene, params } = context;
    // 床の上に出ている部分だけの面にする
    const hill = new Mesh(
      new SphereGeometry(
        HILL.radius,
        64,
        24,
        0,
        TAU,
        0,
        Math.acos(-HILL.y / HILL.radius)
      ),
      standard("#66707f", { roughness: 0.7 })
    );
    hill.position.set(HILL.x, HILL.y, HILL.z);
    hill.castShadow = true;
    hill.receiveShadow = true;
    scene.add(hill);
    const blocks = [
      createBlock(context, "#f06f8b", new Vector3(-1.8, 1.7, 0), 0.4),
      createBlock(context, "#63c7a4", new Vector3(1.6, 2.35, 0.5), 0.6),
    ];
    const kinds = [
      { kind: STRUCTURAL, color: palette.amber, width: 2, opacity: 1 },
      { kind: SHEAR, color: palette.sky, width: 1.1, opacity: 0.45 },
      { kind: BEND, color: palette.violet, width: 1.1, opacity: 0.6 },
    ] as const;
    const lines = kinds.map(({ kind, color, width, opacity }) => {
      const line = segments([], color, { width, opacity });
      line.visible = false;
      scene.add(line);
      return { kind, line };
    });

    const settings: SpringSettings = {
      stiffness: 160,
      damping: 1.2,
      shear: true,
      bend: true,
    };
    const readSettings = (dt: number) => {
      const reach = STIFFEN_RATE ** dt;
      settings.stiffness = clamp(
        Number(params["stiffness"]),
        settings.stiffness / reach,
        settings.stiffness * reach
      );
      settings.damping = Number(params["damping"]);
      settings.shear = params["shear"] === true;
      settings.bend = params["bend"] === true;
    };
    const drop = () => {
      for (const block of blocks) {
        block.drop();
      }
    };
    const advance = () => {
      for (const block of blocks) {
        block.step(settings);
      }
    };
    // 開いた時点で着地しているよう、先に進めておく
    for (let time = 0; time < 0.42; time += STEP) {
      advance();
    }
    const run = fixedStep(STEP, 64);

    const drawSprings = (visible: boolean) => {
      for (const { kind, line } of lines) {
        const used =
          kind === STRUCTURAL ||
          (kind === SHEAR ? settings.shear : settings.bend);
        line.visible = visible && used;
        if (!line.visible) {
          continue;
        }
        const points: Vector3[] = [];
        for (const { jelly } of blocks) {
          for (const [spring, start] of jelly.springs.starts.entries()) {
            if (jelly.springs.kinds[spring] === kind) {
              points.push(
                new Vector3().fromArray(jelly.positions, start),
                new Vector3().fromArray(
                  jelly.positions,
                  jelly.springs.ends[spring] ?? 0
                )
              );
            }
          }
        }
        line.setPoints(points);
      }
    };

    return {
      action: drop,
      change(key) {
        // 形の支え方を変えたら、落とし直して違いを見せる
        if (key === "shear" || key === "bend") {
          drop();
        }
      },
      update({ dt }) {
        readSettings(dt);
        run(dt, advance);
        const xray = params["springs"] === true;
        for (const block of blocks) {
          block.draw(xray);
        }
        drawSprings(xray);
        context.caption(describe(settings, xray));
      },
    };
  },
};
