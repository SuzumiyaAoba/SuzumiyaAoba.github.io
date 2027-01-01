import {
  BoxGeometry,
  CanvasTexture,
  Color,
  ConeGeometry,
  CylinderGeometry,
  Group,
  InstancedMesh,
  Matrix4,
  Mesh,
  MeshBasicMaterial,
  Quaternion,
  SphereGeometry,
  SRGBColorSpace,
  Vector3,
} from "three";
import type { Object3D } from "three";
import { clamp, fixedStep, palette, rng, segments, standard } from "../../kit";
import type { DemoModule, DemoParams } from "../../types";
import { waterBlock } from "../../water";
import {
  gerstnerShape,
  gerstnerVelocity,
  surfaceAt,
  totalSteepness,
  waveSet,
  waveUniforms,
} from "../../waves";

const GRAVITY = 9.81;
const WATER_DENSITY = 1000;
const STEP = 1 / 240;
/** 「水の抵抗」が 1 のとき、水に対する速さが 1 秒あたりに失う割合。 */
const DRAG_RATE = 2;
/** 落とした場所からこれ以上（m）流されたら、ゆるく引き戻す。 */
const MOORING = 0.6;
/** 沈んだ割合の平均を取り始めるまでの秒数と、平均する長さ（波の周期の 4 回ぶん）。 */
const SETTLING = 2;
const AVERAGING = 8;

const WIDTH = 12;
const LENGTH = 7;
const DEPTH = 3.2;
/** 海底の砂の上面と、波がないときの水面の高さ。 */
const SEABED = 0.25;
const LEVEL = SEABED + DEPTH;

const MAX_DIVISIONS = 3;
const MAX_SAMPLES = 4 * MAX_DIVISIONS ** 3;

type BodySpec = {
  name: string;
  /** 浮力を計算する直方体の大きさ（m）。 */
  size: readonly [number, number, number];
  density: number;
  start: readonly [number, number, number];
  build: (
    size: readonly [number, number, number],
    crate: CanvasTexture
  ) => Object3D;
};

/** 板を並べて枠を打ちつけた、木箱の面。 */
function crateTexture() {
  const canvas = document.createElement("canvas");
  canvas.width = 256;
  canvas.height = 256;
  const paint = canvas.getContext("2d");
  const random = rng(5);
  if (paint) {
    for (let plank = 0; plank < 5; plank++) {
      const light = 46 + random() * 9;
      paint.fillStyle = `hsl(31 42% ${light}%)`;
      paint.fillRect(plank * 51.2, 0, 51.2, 256);
      paint.fillStyle = "hsl(26 45% 20%)";
      paint.fillRect(plank * 51.2 - 1.5, 0, 3, 256);
    }
    paint.lineWidth = 34;
    paint.strokeStyle = "hsl(30 38% 38%)";
    paint.strokeRect(17, 17, 222, 222);
    paint.lineWidth = 3;
    paint.strokeStyle = "hsl(26 45% 20%)";
    paint.strokeRect(35, 35, 186, 186);
  }
  const texture = new CanvasTexture(canvas);
  texture.colorSpace = SRGBColorSpace;
  return texture;
}

const SPECS: readonly BodySpec[] = [
  {
    name: "いかだ",
    size: [2.6, 0.4, 1.7],
    density: 450,
    start: [-3.9, 1.6, 0.2],
    build: ([w, h, d]) => {
      const raft = new Group();
      const planks = 6;
      for (let plank = 0; plank < planks; plank++) {
        const board = new Mesh(
          new BoxGeometry(w, h, d / planks - 0.03),
          standard(plank % 2 === 0 ? "#b98b5b" : "#a97d50")
        );
        board.position.z = ((plank + 0.5) / planks - 0.5) * d;
        raft.add(board);
      }
      return raft;
    },
  },
  {
    name: "木箱",
    size: [1.35, 0.95, 1.35],
    density: 600,
    start: [-0.4, 2.4, 1.2],
    build: (size, crate) => {
      const material = standard("#ffffff", { roughness: 0.8 });
      material.map = crate;
      return new Mesh(new BoxGeometry(...size), material);
    },
  },
  {
    name: "丸太",
    size: [2.4, 0.55, 0.55],
    density: 700,
    start: [3.6, 1.8, -1],
    build: ([w, h]) => {
      const bark = standard("#6f5138", { roughness: 0.95 });
      const wood = standard("#cda873", { roughness: 0.8 });
      const log = new Mesh(new CylinderGeometry(h / 2, h / 2, w, 32), [
        bark,
        wood,
        wood,
      ]);
      log.rotation.z = Math.PI / 2;
      return new Group().add(log);
    },
  },
  {
    name: "鉄の箱",
    size: [0.85, 0.85, 0.85],
    density: 2400,
    start: [2.1, 3, 2.2],
    build: (size) =>
      new Mesh(
        new BoxGeometry(...size),
        standard("#a3abb5", { metalness: 0.75, roughness: 0.35 })
      ),
  },
];

/** 直方体を n×n×n に区切った、それぞれの区画の中心（物体から見た位置）。 */
function cellCenters(size: readonly [number, number, number], n: number) {
  const [w, h, d] = size;
  const centers: Vector3[] = [];
  const at = (index: number) => (index + 0.5) / n - 0.5;
  for (let i = 0; i < n; i++) {
    for (let j = 0; j < n; j++) {
      for (let k = 0; k < n; k++) {
        centers.push(new Vector3(at(i) * w, at(j) * h, at(k) * d));
      }
    }
  }
  return centers;
}

function createBody(spec: BodySpec, crate: CanvasTexture) {
  const [w, h, d] = spec.size;
  const mesh = spec.build(spec.size, crate);
  mesh.traverse((child) => {
    child.castShadow = true;
    child.receiveShadow = true;
  });
  return {
    spec,
    mesh,
    volume: w * h * d,
    density: spec.density,
    corners: [-0.5, 0.5].flatMap((x) =>
      [-0.5, 0.5].flatMap((y) =>
        [-0.5, 0.5].map((z) => new Vector3(x * w, y * h, z * d))
      )
    ),
    position: new Vector3(),
    velocity: new Vector3(),
    orientation: new Quaternion(),
    angular: new Vector3(),
    /** 水に沈んでいる体積の割合と、その平均。 */
    submerged: 0,
    average: 0,
    /** 落としてからの秒数。 */
    age: 0,
  };
}

type Body = ReturnType<typeof createBody>;

const describe = (params: DemoParams) => {
  const density = Number(params["density"]);
  if (params["samples"] === "1") {
    return "浮力が重心にしか掛からないので、浮き沈みはしても、傾きは変わらない。波の斜面にも沿わない。";
  }
  if (Number(params["drag"]) === 0) {
    return "水の抵抗がないと、浮力がばねのように働き、浮かぶ物はいつまでも上下に揺れ続ける。";
  }
  if (density > WATER_DENSITY) {
    return "木箱の密度が水の 1000 kg/m³ を超えると、全体が沈んでも浮力が重さに届かず、海底へ沈む。";
  }
  return "水に沈んだ区画ごとに、押しのけた水の重さだけ上向きの力を加える。沈んだ側ほど強く押され、傾きが戻る。";
};

export const demo: DemoModule = {
  alt: "四角く切り取った海に、いかだ、木箱、丸太、鉄の箱を浮かべるデモ。物体を小さな区画に分け、水面より下にある区画ごとに上向きの力を加える。力の掛かる場所が違うので、傾いた物体は起き上がり、波の斜面に沿って揺れる。密度が水の 6 割の木箱は体積の 6 割が沈んだ所で浮かび、水より重い鉄の箱は海底に沈んでいる。",
  camera: { position: [4.2, 6.4, 13.6], target: [0, 1.6, 0], fov: 34 },
  controls: [
    { type: "button", key: "drop", label: "空から落とす" },
    {
      type: "select",
      key: "samples",
      label: "浮力を測る点",
      value: "3",
      options: [
        { value: "1", label: "中心の 1 点" },
        { value: "2", label: "2×2×2 点" },
        { value: "3", label: "3×3×3 点" },
      ],
    },
    {
      type: "range",
      key: "density",
      label: "木箱の密度",
      min: 100,
      max: 1500,
      step: 50,
      value: 600,
      format: (value) => `${value} kg/m³`,
    },
    {
      type: "range",
      key: "height",
      label: "波の高さ",
      min: 0,
      max: 1.6,
      step: 0.05,
      value: 1,
      format: (value) => `${value.toFixed(2)} 倍`,
    },
    {
      type: "range",
      key: "drag",
      label: "水の抵抗",
      min: 0,
      max: 3,
      step: 0.05,
      value: 1,
    },
    { type: "toggle", key: "forces", label: "点と浮力を表示", value: true },
  ],
  legend: [
    {
      color: palette.amber,
      label: "水中の点と、そこに掛かる浮力",
      when: [{ key: "forces", is: [true] }],
    },
    {
      color: palette.ink,
      label: "水面より上の点",
      when: [{ key: "forces", is: [true] }],
    },
  ],
  setup(context) {
    const { scene, params } = context;
    const state = waveUniforms(
      waveSet({ seed: 4, wavelength: 6.4, amplitude: 0.19, spread: 0.6 })
    );
    state.uWaveCount.value = 5;
    const sea = waterBlock(context, {
      shape: gerstnerShape(state),
      width: WIDTH,
      length: LENGTH,
      depth: DEPTH,
      level: LEVEL,
      segments: 220,
      look: { crest: 0.45, turbidity: 0.34 },
    });
    const sand = new Mesh(
      new BoxGeometry(WIDTH, SEABED, LENGTH),
      standard("#cbb48c", { roughness: 1 })
    );
    sand.position.y = SEABED / 2;
    sand.receiveShadow = true;
    scene.add(sand);

    const crate = context.track(crateTexture());
    const bodies = SPECS.map((spec) => createBody(spec, crate));
    scene.add(...bodies.map(({ mesh }) => mesh));
    const drop = () => {
      for (const [index, body] of bodies.entries()) {
        const [x, y, z] = body.spec.start;
        body.position.set(x, LEVEL + y, z);
        body.velocity.set(0, 0, 0);
        body.angular.set(0, 0, 0);
        body.age = 0;
        body.orientation.setFromAxisAngle(
          new Vector3(1, 0.3, 0.6).normalize(),
          0.5 + index * 0.25
        );
      }
    };

    const matrix = new Matrix4();
    const dots = new InstancedMesh(
      new SphereGeometry(0.05, 12, 8),
      new MeshBasicMaterial(),
      MAX_SAMPLES
    );
    const heads = new InstancedMesh(
      new ConeGeometry(0.055, 0.14, 12),
      new MeshBasicMaterial({ color: palette.amber }),
      MAX_SAMPLES
    );
    dots.frustumCulled = false;
    heads.frustumCulled = false;
    const shafts = segments([], palette.amber, { width: 2 });
    sea.overlay.add(shafts, heads, dots);
    const wet = new Color(palette.amber);
    const dry = new Color(palette.ink);

    const arm = new Vector3();
    const world = new Vector3();
    const flow = new Vector3();
    const force = new Vector3();
    const push = new Vector3();
    const torque = new Vector3();
    const pointVelocity = new Vector3();
    const up = new Vector3();
    const inverse = new Quaternion();
    const spin = new Quaternion();

    let samples = Number(params["samples"]);
    let centers = bodies.map(({ spec }) => cellCenters(spec.size, samples));
    const chooseSamples = () => {
      samples = Number(params["samples"]);
      centers = bodies.map(({ spec }) => cellCenters(spec.size, samples));
    };

    /** 物体の 1 点を押す力を、物体全体の力と、回す力に加える。 */
    const pushAt = () => {
      force.add(push);
      torque.add(arm.cross(push));
    };
    /** 区画の、いまの傾きでの上下の幅。 */
    const cellHeight = ({ orientation, spec }: Body) => {
      const [w, h, d] = spec.size;
      inverse.copy(orientation).invert();
      const { x, y, z } = up.set(0, 1, 0).applyQuaternion(inverse);
      return (Math.abs(x) * w + Math.abs(y) * h + Math.abs(z) * d) / samples;
    };
    /** その点が水面より下にある割合。区画の高さの中で、なめらかに 0 から 1 へ変わる。 */
    const wetness = (body: Body, center: Vector3) => {
      arm.copy(center).applyQuaternion(body.orientation);
      world.copy(arm).add(body.position);
      const surface = surfaceAt(state, world.x, world.z);
      const depth = LEVEL + surface.height - world.y;
      const share = clamp(depth / cellHeight(body) + 0.5);
      return { surface, depth, share };
    };
    /** 区画ごとに、押しのけた水の重さの浮力と、水に対する速さに比例する抵抗を加える。 */
    const pushByWater = (body: Body, cells: readonly Vector3[]) => {
      const cellVolume = body.volume / cells.length;
      const drag = Number(params["drag"]) * DRAG_RATE;
      let submerged = 0;
      for (const center of cells) {
        const { surface, depth, share } = wetness(body, center);
        if (share === 0) {
          continue;
        }
        submerged += share / cells.length;
        const displaced = WATER_DENSITY * cellVolume * share;
        const { x, y, z } = gerstnerVelocity(
          state,
          surface.restX,
          surface.restZ,
          Math.max(0, depth)
        );
        flow.set(x, y, z);
        pointVelocity.copy(body.angular).cross(arm).add(body.velocity);
        push.subVectors(flow, pointVelocity).multiplyScalar(drag * displaced);
        push.y += displaced * GRAVITY;
        pushAt();
      }
      body.submerged = submerged;
    };
    /** 海底に触れた角を、ばねで押し返し、横滑りを止める。 */
    const pushBySeabed = (body: Body, mass: number) => {
      for (const corner of body.corners) {
        arm.copy(corner).applyQuaternion(body.orientation);
        const sunk = SEABED - (body.position.y + arm.y);
        if (sunk <= 0) {
          continue;
        }
        pointVelocity.copy(body.angular).cross(arm).add(body.velocity);
        push.set(
          -3 * mass * pointVelocity.x,
          Math.max(0, mass * (400 * sunk - 14 * pointVelocity.y)),
          -3 * mass * pointVelocity.z
        );
        pushAt();
      }
    };
    /** 流された物体どうしが重ならないよう、つないだ綱のように引き戻す。 */
    const pullBack = (body: Body, mass: number) => {
      const [homeX, , homeZ] = body.spec.start;
      const x = homeX - body.position.x;
      const z = homeZ - body.position.z;
      const distance = Math.hypot(x, z);
      const pull = Math.max(0, distance - MOORING) * 1.5 * mass;
      force.x += (x / Math.max(distance, 1e-6)) * pull;
      force.z += (z / Math.max(distance, 1e-6)) * pull;
    };
    /** 力から速度と位置を、回す力から回転を進める（半陰的オイラー法）。 */
    const integrate = (body: Body, mass: number) => {
      body.velocity.addScaledVector(force, STEP / mass);
      body.position.addScaledVector(body.velocity, STEP);
      const [w, h, d] = body.spec.size;
      inverse.copy(body.orientation).invert();
      torque.applyQuaternion(inverse);
      torque.x /= (mass * (h * h + d * d)) / 12;
      torque.y /= (mass * (w * w + d * d)) / 12;
      torque.z /= (mass * (w * w + h * h)) / 12;
      torque.applyQuaternion(body.orientation);
      body.angular.addScaledVector(torque, STEP);
      const { x, y, z } = body.angular;
      const half = STEP / 2;
      spin.set(x * half, y * half, z * half, 0).multiply(body.orientation);
      body.orientation.set(
        body.orientation.x + spin.x,
        body.orientation.y + spin.y,
        body.orientation.z + spin.z,
        body.orientation.w + spin.w
      );
      body.orientation.normalize();
    };
    const advance = () => {
      state.uTime.value += STEP;
      for (const [index, body] of bodies.entries()) {
        const mass = body.volume * body.density;
        force.set(0, -mass * GRAVITY, 0);
        torque.set(0, 0, 0);
        pushByWater(body, centers[index] ?? []);
        pushBySeabed(body, mass);
        pullBack(body, mass);
        integrate(body, mass);
        // 波で揺れ続ける値を読めるよう、落ち着いてからの平均を取る
        body.age += STEP;
        const span = clamp(body.age - SETTLING, STEP, AVERAGING);
        body.average += (body.submerged - body.average) * (STEP / span);
      }
    };

    /** 測定点と、浮力の矢印を置く。長さは浮力に比例させる。 */
    const drawForces = () => {
      const lines: Vector3[] = [];
      let count = 0;
      let arrows = 0;
      for (const [index, body] of bodies.entries()) {
        for (const center of centers[index] ?? []) {
          const { share } = wetness(body, center);
          matrix.makeTranslation(world);
          dots.setMatrixAt(count, matrix);
          dots.setColorAt(count, share > 0 ? wet : dry);
          count++;
          const length = (share * body.volume * 1.5) / samples;
          if (length > 0.04) {
            const tip = world.clone();
            tip.y += length;
            lines.push(world.clone(), tip);
            matrix.makeTranslation(tip);
            heads.setMatrixAt(arrows, matrix);
            arrows++;
          }
        }
      }
      dots.count = count;
      heads.count = arrows;
      dots.instanceMatrix.needsUpdate = true;
      heads.instanceMatrix.needsUpdate = true;
      if (dots.instanceColor) {
        dots.instanceColor.needsUpdate = true;
      }
      shafts.setPoints(lines);
    };

    const applyParams = () => {
      state.uAmplitudeScale.value = Number(params["height"]);
      // 波頭が裏返らない範囲で、水の粒を横にも動かす
      state.uSway.value = Math.min(1, 0.9 / totalSteepness(state));
      const [, box] = bodies;
      if (box) {
        box.density = Number(params["density"]);
      }
    };
    const run = fixedStep(STEP);
    // 開いたときに、浮かんで揺れている所から見せる
    applyParams();
    drop();
    for (let step = 0; step < 5 / STEP; step++) {
      advance();
    }

    return {
      action(key) {
        if (key === "drop") {
          drop();
        }
      },
      change(key) {
        if (key === "samples") {
          chooseSamples();
          drop();
        }
        // 沈み方の変わる設定なら、平均を取り直す
        if (key !== "forces") {
          for (const body of bodies) {
            body.age = 0;
          }
        }
      },
      update({ dt }) {
        applyParams();
        run(dt, advance);
        sea.advance(dt);
        for (const body of bodies) {
          body.mesh.position.copy(body.position);
          body.mesh.quaternion.copy(body.orientation);
          context.readout(
            body.spec.name,
            `密度 ${body.density}・水中 ${Math.round(body.average * 100)}%`
          );
        }
        const show = params["forces"] === true;
        dots.visible = show;
        heads.visible = show;
        shafts.visible = show;
        if (show) {
          drawForces();
        }
        context.caption(describe(params));
      },
    };
  },
};
