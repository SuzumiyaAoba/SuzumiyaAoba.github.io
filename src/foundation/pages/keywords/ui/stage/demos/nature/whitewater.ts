import {
  Color,
  DataTexture,
  IcosahedronGeometry,
  InstancedMesh,
  LinearFilter,
  Matrix4,
  RedFormat,
} from "three";
import { clamp, fixedStep, palette, rng, standard } from "../../kit";
import type { DemoModule, DemoParams } from "../../types";
import { waterBlock } from "../../water";
import {
  areaRatio,
  gerstnerPoint,
  gerstnerShape,
  gerstnerVelocity,
  surfaceAt,
  totalSteepness,
  waveSet,
  waveUniforms,
} from "../../waves";

const CAPACITY = 14_000;
const GRAVITY = 9.81;
const STEP = 1 / 60;
/** 開いたときに泡が広がった海から見せるため、先に進めておく回数と、その間の粗い刻み（秒）。 */
const WARM_UP = { steps: 80, step: 1 / 20 };
const WIDTH = 13;
const LENGTH = 8;
const DEPTH = 3;

/** 1 秒に調べる水面の点の数と、いちばん縮んだ点から生む粒の数。 */
const PROBES = 15_600;
const BIRTHS = 14;
/** 水面の泡の濃さを記録する画像の、1 マスの幅（m）。 */
const FOAM_CELL = 0.1;
const FOAM_COLUMNS = Math.round(WIDTH / FOAM_CELL);
const FOAM_ROWS = Math.round(LENGTH / FOAM_CELL);
/** 泡 1 粒が、マス 1 つの濃さに加える量。 */
const FOAM_WEIGHT = 0.45;
/** 飛沫が風の速さに近づく割合（1/秒）と、風の速さ（m/s）。 */
const AIR_DRAG = 0.7;
const WIND = 3.2;
/** 気泡が浮かぶ速さ（m/s）。 */
const RISE_SPEED = 0.45;

const NONE = 0;
const SPRAY = 1;
const FOAM = 2;
const BUBBLE = 3;

/** 1 つの粒。飛沫は速度で飛び、泡と気泡は「もとの位置」の水の粒と一緒に動く。 */
type Particle = {
  kind: number;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  restX: number;
  restZ: number;
  depth: number;
  life: number;
  radius: number;
};

const describe = (params: DemoParams, alive: number) => {
  if (alive < 60) {
    return "水面の縮みが、境目にほとんど届いていない。白い水は、ほとんど生まれない。";
  }
  if (params["ocean"] !== true) {
    return "水面を消した状態。気泡は水の中で波に揺られながら浮かび、水面に着くと泡になる。";
  }
  if (params["color"] === "white") {
    return "粒をすべて白くした、ゲームの画面に近い見え方。飛沫と泡は明るく、気泡は水を通して青く見える。";
  }
  return "水面が強く縮んだ波頭から粒が生まれる。空中では飛沫、水面では泡、水中では気泡として動く。";
};

export const demo: DemoModule = {
  alt: "荒れた海を四角く切り取り、波頭から生まれる白い水を粒子で表すデモ。水面が強く縮んだ波頭から粒が生まれ、空中の粒は飛沫として風に流されながら落ち、水面の粒は泡として波に乗って漂い、水中の粒は気泡として浮かび上がる。飛沫は落ちると泡か気泡になり、気泡は水面に着くと泡になる。切り口からは、水中の気泡が見える。",
  camera: { position: [4.2, 6.4, 15.2], target: [-0.1, 1.5, 0], fov: 35 },
  controls: [
    {
      type: "range",
      key: "roughness",
      label: "波の荒さ",
      min: 0.4,
      max: 1,
      step: 0.01,
      value: 0.95,
      format: (value) => value.toFixed(2),
      hint: "1 で、波頭が裏返る寸前まで尖ります。",
    },
    {
      type: "range",
      key: "threshold",
      label: "崩れたと見なす縮み",
      min: 0.2,
      max: 0.8,
      step: 0.01,
      value: 0.45,
      format: (value) => `${Math.round(value * 100)}% 以下`,
      hint: "水面の面積が、もとの何 % まで縮んだ所から粒を生むか。",
    },
    {
      type: "select",
      key: "color",
      label: "粒子の色",
      value: "type",
      options: [
        { value: "type", label: "種類で色分け" },
        { value: "white", label: "すべて白" },
      ],
    },
    { type: "toggle", key: "ocean", label: "水を表示", value: true },
  ],
  legend: [
    {
      color: palette.amber,
      label: "飛沫（空中）",
      when: [{ key: "color", is: ["type"] }],
    },
    {
      color: palette.ink,
      label: "泡（水面）",
      when: [{ key: "color", is: ["type"] }],
    },
    {
      color: palette.pink,
      label: "気泡（水中）",
      when: [{ key: "color", is: ["type"] }],
    },
  ],
  setup(context) {
    const { scene, params } = context;
    const random = rng(21);
    const state = waveUniforms(
      waveSet({ seed: 5, wavelength: 6.6, spread: 0.45 })
    );
    state.uWaveCount.value = 5;
    const density = new Float32Array(FOAM_COLUMNS * FOAM_ROWS);
    const pixels = new Uint8Array(FOAM_COLUMNS * FOAM_ROWS);
    const foamMap = context.track(
      new DataTexture(pixels, FOAM_COLUMNS, FOAM_ROWS, RedFormat)
    );
    foamMap.minFilter = LinearFilter;
    foamMap.magFilter = LinearFilter;
    foamMap.unpackAlignment = 1;
    const sea = waterBlock(context, {
      shape: gerstnerShape(state, {
        declarations: "uniform sampler2D uFoamMap;",
        uniforms: { uFoamMap: { value: foamMap } },
        amount: `texture2D(uFoamMap, rest / vec2(${WIDTH.toFixed(1)}, ${LENGTH.toFixed(1)}) + 0.5).r`,
      }),
      width: WIDTH,
      length: LENGTH,
      depth: DEPTH,
      level: DEPTH,
      segments: 240,
    });

    const cloud = new InstancedMesh(
      new IcosahedronGeometry(1, 1),
      standard("#ffffff", { roughness: 0.9, emissive: 0.25 }),
      CAPACITY
    );
    cloud.frustumCulled = false;
    scene.add(cloud);
    const kindColors = [
      new Color(),
      new Color(palette.amber),
      new Color(palette.ink),
      new Color(palette.pink),
    ];
    const white = new Color("#f4f7f8");

    const particles = Array.from({ length: CAPACITY }, (): Particle => ({
      kind: NONE,
      x: 0,
      y: 0,
      z: 0,
      vx: 0,
      vy: 0,
      vz: 0,
      restX: 0,
      restZ: 0,
      depth: 0,
      life: 0,
      radius: 0,
    }));
    let cursor = 0;
    /** いちばん古い粒から使い回す。 */
    const take = () => {
      const particle = particles[cursor];
      cursor = (cursor + 1) % CAPACITY;
      return particle;
    };

    const float = (particle: Particle, restX: number, restZ: number) => {
      particle.kind = FOAM;
      particle.restX = restX;
      particle.restZ = restZ;
      particle.depth = -0.01;
      particle.life = 2 + random() * 6;
    };
    const sink = (
      particle: Particle,
      restX: number,
      restZ: number,
      depth: number
    ) => {
      particle.kind = BUBBLE;
      particle.restX = restX;
      particle.restZ = restZ;
      particle.depth = depth;
      particle.life = 1;
    };
    const launch = (particle: Particle, restX: number, restZ: number) => {
      const point = gerstnerPoint(state, restX, restZ);
      const flow = gerstnerVelocity(state, restX, restZ, 0);
      particle.kind = SPRAY;
      particle.x = point.x;
      particle.y = point.y + 0.03;
      particle.z = point.z;
      // 崩れる波頭の水は、水面の動きより速く前へ飛び出す
      particle.vx = flow.x * 1.6 + random() * 1.4;
      particle.vy = Math.max(0, flow.y) + 0.5 + random() ** 2 * 2.6;
      particle.vz = flow.z * 1.6 + (random() - 0.5) * 1.2;
      particle.life = 1;
    };

    /** 縮んだ所ほど多く、飛沫・泡・気泡を生む。 */
    const emit = (threshold: number, step: number) => {
      for (let probe = 0; probe < PROBES * step; probe++) {
        const x = (random() - 0.5) * WIDTH;
        const z = (random() - 0.5) * LENGTH;
        const ratio = areaRatio(state, x, z);
        const births = ((threshold - ratio) / threshold) * BIRTHS;
        for (let n = 0; n < births; n++) {
          const particle = take();
          if (!particle) {
            continue;
          }
          const restX = x + (random() - 0.5) * 0.3;
          const restZ = z + (random() - 0.5) * 0.3;
          particle.radius = 0.016 + random() ** 2 * 0.026;
          const roll = random();
          if (roll < 0.5) {
            launch(particle, restX, restZ);
          } else if (roll < 0.75) {
            float(particle, restX, restZ);
          } else {
            sink(particle, restX, restZ, 0.1 + random() ** 2 * 0.9);
          }
        }
      }
    };

    /** 飛沫：重力で落ち、空気抵抗で風の速さに近づく。水面に落ちたら泡か気泡になる。 */
    const fly = (particle: Particle, step: number) => {
      particle.vy -= GRAVITY * step;
      particle.vx += (WIND - particle.vx) * AIR_DRAG * step;
      particle.vy -= particle.vy * AIR_DRAG * step;
      particle.vz -= particle.vz * AIR_DRAG * step;
      particle.x += particle.vx * step;
      particle.y += particle.vy * step;
      particle.z += particle.vz * step;
      const surface = surfaceAt(state, particle.x, particle.z);
      if (particle.y > surface.height) {
        return;
      }
      if (random() < 0.7) {
        float(particle, surface.restX, surface.restZ);
      } else {
        sink(particle, surface.restX, surface.restZ, 0.05 + random() * 0.3);
      }
    };
    /** 泡と気泡：もとの位置が同じ水の粒と、一緒に動く。 */
    const ride = (particle: Particle) => {
      const point = gerstnerPoint(
        state,
        particle.restX,
        particle.restZ,
        particle.depth
      );
      particle.x = point.x;
      particle.y = point.y;
      particle.z = point.z;
    };
    const move = (particle: Particle, step: number) => {
      if (particle.kind === SPRAY) {
        fly(particle, step);
        return;
      }
      if (particle.kind === BUBBLE) {
        particle.depth -= RISE_SPEED * step;
        if (particle.depth <= 0) {
          float(particle, particle.restX, particle.restZ);
        }
      } else {
        particle.life -= step;
      }
      ride(particle);
    };
    const isOutside = ({ x, z, life }: Particle) =>
      life <= 0 || Math.abs(x) > WIDTH / 2 || Math.abs(z) > LENGTH / 2;

    const applyParams = () => {
      state.uAmplitudeScale.value = 1;
      state.uAmplitudeScale.value =
        Number(params["roughness"]) / totalSteepness(state);
    };
    const advance = (step: number) => {
      state.uTime.value += step;
      emit(Number(params["threshold"]), step);
      for (const particle of particles) {
        if (particle.kind === NONE) {
          continue;
        }
        move(particle, step);
        if (isOutside(particle)) {
          particle.kind = NONE;
        }
      }
    };

    /** 泡の粒を、もとの位置のマスに足し込む。いちばん近い 4 マスに分ける。 */
    const deposit = ({ restX, restZ, life }: Particle) => {
      const x = (restX / WIDTH + 0.5) * FOAM_COLUMNS - 0.5;
      const z = (restZ / LENGTH + 0.5) * FOAM_ROWS - 0.5;
      const column = Math.floor(x);
      const row = Math.floor(z);
      const weight = FOAM_WEIGHT * Math.min(1, life / 2);
      for (const [i, j] of [
        [0, 0],
        [1, 0],
        [0, 1],
        [1, 1],
      ] as const) {
        const cx = clamp(column + i, 0, FOAM_COLUMNS - 1);
        const cz = clamp(row + j, 0, FOAM_ROWS - 1);
        const share =
          Math.abs(1 - i - (x - column)) * Math.abs(1 - j - (z - row));
        const cell = cz * FOAM_COLUMNS + cx;
        density[cell] = (density[cell] ?? 0) + weight * share;
      }
    };
    const updateFoamMap = () => {
      density.fill(0);
      for (const particle of particles) {
        if (particle.kind === FOAM) {
          deposit(particle);
        }
      }
      for (const [cell, amount] of density.entries()) {
        pixels[cell] = Math.min(255, amount * 255);
      }
      foamMap.needsUpdate = true;
    };

    const matrix = new Matrix4();
    const counts = [0, 0, 0, 0];
    /** 粒の位置と色を描画に反映し、種類ごとの数を数える。 */
    const draw = () => {
      counts.fill(0);
      const byKind = params["color"] === "type";
      let index = 0;
      for (const particle of particles) {
        const { kind, x, y, z, life, radius } = particle;
        if (kind === NONE) {
          continue;
        }
        counts[kind] = (counts[kind] ?? 0) + 1;
        // 泡は、おもに水面の網目模様で見せる。粒は小さく平たくする
        const size = radius * Math.min(1, life) * (kind === FOAM ? 0.6 : 1);
        matrix.makeScale(size, kind === FOAM ? size * 0.4 : size, size);
        matrix.setPosition(x, DEPTH + y, z);
        cloud.setMatrixAt(index, matrix);
        cloud.setColorAt(index, byKind ? (kindColors[kind] ?? white) : white);
        index++;
      }
      cloud.count = index;
      cloud.instanceMatrix.needsUpdate = true;
      if (cloud.instanceColor) {
        cloud.instanceColor.needsUpdate = true;
      }
      return index;
    };

    const run = fixedStep(STEP);
    applyParams();
    for (let index = 0; index < WARM_UP.steps; index++) {
      advance(WARM_UP.step);
    }

    return {
      update({ dt }) {
        applyParams();
        run(dt, () => advance(STEP));
        sea.advance(dt);
        sea.mesh.visible = params["ocean"] === true;
        updateFoamMap();
        const alive = draw();
        context.readout("飛沫", `${counts[SPRAY]} 個`);
        context.readout("泡", `${counts[FOAM]} 個`);
        context.readout("気泡", `${counts[BUBBLE]} 個`);
        context.caption(describe(params, alive));
      },
    };
  },
};
