import {
  Color,
  CylinderGeometry,
  DataTexture,
  LinearFilter,
  Mesh,
  MeshBasicMaterial,
  PlaneGeometry,
  RGBAFormat,
  SRGBColorSpace,
} from "three";
import { ChannelFlow } from "../../channel-flow";
import {
  clamp,
  fixedStep,
  mix,
  palette,
  pointCloud,
  smoothstep,
  standard,
} from "../../kit";
import type { DemoModule, DemoParams } from "../../types";

const NX = 96;
const NY = 52;
/** 左端から流れ込む速さ（マス/秒）。 */
const INFLOW = 24;
const STEP = 1 / 60;
const WORLD_W = 8.3;
const CELL = WORLD_W / NX;
const WORLD_H = NY * CELL;
const CENTER_Y = 2.25;
/** 色水を流し込む位置の数と、流してから消すまでのステップ数。 */
const LINES = 20;
const LIFE = 480;
const FEW_ITERATIONS = 10;
/** 表示する前に進めておくステップ数。その間は反復を少なくし、最後の SETTLE ステップだけ、選ばれた回数で解く。 */
const WARM_UP = 300;
const SETTLE = 40;
const WARM_ITERATIONS = 15;
/** いちばん濃い色にする圧力の下限。これより高い圧力があれば、それに合わせる。 */
const FULL_PRESSURE = 8;

const describe = (params: DemoParams) => {
  if (params["project"] !== true) {
    return params["view"] === "pressure"
      ? "圧力投影をしていないので、圧力はどこも 0。水を押しのける力がなく、流れは柱に突き当たって消える。"
      : "水は柱をよけずに突き当たって消える。柱の手前には、流れ込むだけで出ていかない所（青）が残る。";
  }
  if (Number(params["iterations"]) < FEW_ITERATIONS) {
    return "くり返しが少ないと、圧力が柱の近くまでしか伝わらない。発散が残り、柱に触れて消える水もある。";
  }
  return params["view"] === "pressure"
    ? "柱の手前は圧力が高く（赤）、横と後ろは低い（青）。高い方から低い方へ押されて、流れが曲がる。"
    : "流れ込んだ分だけ流れ出すように圧力で押し出すので、水は柱の上下に分かれ、後ろに渦が並ぶ。";
};

export const demo: DemoModule = {
  alt: "左から水が流れ込む水路に丸い柱を置き、圧力投影の役割を見るデモ。流れは色水の筋で表す。圧力投影をすると、マスごとに流れ込んだ分だけ流れ出すように圧力で押し出すので、水は柱の上下に分かれて回り込み、後ろに渦が並ぶ。圧力投影をしないと、水は柱に突き当たって消え、流れ込むだけで出ていかない所が青く現れる。柱はドラッグで動かせる。",
  camera: {
    position: [0, CENTER_Y, 6.4],
    target: [0, CENTER_Y, 0],
    orbit: false,
  },
  studio: { floor: false },
  controls: [
    { type: "toggle", key: "project", label: "圧力投影", value: true },
    {
      type: "range",
      key: "iterations",
      label: "圧力を解く反復回数",
      min: 1,
      max: 80,
      step: 1,
      value: 40,
    },
    {
      type: "select",
      key: "view",
      label: "背景の色",
      value: "divergence",
      options: [
        { value: "divergence", label: "発散（湧き出し・吸い込み）" },
        { value: "pressure", label: "圧力" },
      ],
    },
    {
      type: "range",
      key: "radius",
      label: "柱の太さ",
      min: 3,
      max: 14,
      step: 0.5,
      value: 6.5,
      format: (value) => `${value * 2} マス`,
    },
  ],
  legend: [
    {
      color: palette.coral,
      label: "湧き出し",
      when: [{ key: "view", is: ["divergence"] }],
    },
    {
      color: palette.coral,
      label: "高い圧力",
      when: [{ key: "view", is: ["pressure"] }],
    },
    {
      color: palette.sky,
      label: "吸い込み",
      when: [{ key: "view", is: ["divergence"] }],
    },
    {
      color: palette.sky,
      label: "低い圧力",
      when: [{ key: "view", is: ["pressure"] }],
    },
    { color: palette.amber, label: "柱に向かう水" },
    { color: palette.ink, label: "そのほかの水" },
  ],
  hint: "柱をドラッグすると、水路の中で動かせます。",
  setup(context) {
    const { scene, params } = context;
    const flow = new ChannelFlow(NX, NY, INFLOW);
    const pillar = { x: 27, y: NY / 2 + 0.4, radius: 6.5 };
    const worldX = (x: number) => (x - NX / 2) * CELL;
    const worldY = (y: number) => CENTER_Y + (y - NY / 2) * CELL;

    // 発散や圧力を色で塗る板
    const pixels = new Uint8Array(NX * NY * 4).fill(255);
    const texture = context.track(new DataTexture(pixels, NX, NY, RGBAFormat));
    texture.colorSpace = SRGBColorSpace;
    texture.magFilter = LinearFilter;
    const board = new Mesh(
      new PlaneGeometry(WORLD_W, WORLD_H),
      new MeshBasicMaterial({ map: texture, toneMapped: false })
    );
    board.position.set(0, CENTER_Y, -0.02);
    scene.add(board);

    const column = new Mesh(
      new CylinderGeometry(CELL, CELL, 0.24, 64),
      standard("#8d857a", { roughness: 0.85 })
    );
    column.rotation.x = Math.PI / 2;
    column.position.z = 0.1;
    scene.add(column);
    const placePillar = () => {
      pillar.radius = Number(params["radius"]);
      const margin = pillar.radius + 2;
      pillar.x = clamp(pillar.x, margin + 4, NX * 0.6);
      pillar.y = clamp(pillar.y, margin, NY - margin);
      column.position.x = worldX(pillar.x);
      column.position.y = worldY(pillar.y);
      column.scale.set(pillar.radius, 1, pillar.radius);
      flow.setPillar(pillar.x, pillar.y, pillar.radius);
    };
    placePillar();
    context.draggable(column, {
      normal: [0, 0, 1],
      onDrag(position) {
        pillar.x = position.x / CELL + NX / 2;
        pillar.y = (position.y - CENTER_Y) / CELL + NY / 2;
        placePillar();
      },
    });

    // 色水の筋：左端の決まった位置から、1 ステップに 1 粒ずつ流し込む
    const dye = pointCloud(LINES * LIFE, { size: 4.4 });
    scene.add(dye);
    const x = new Float32Array(LINES * LIFE);
    const y = new Float32Array(LINES * LIFE);
    dye.sizes.fill(0);
    const toPillar = new Color(palette.amber);
    const others = new Color(palette.ink).multiplyScalar(0.6);
    let clock = 0;
    const pour = () => {
      const slot = clock % LIFE;
      for (let line = 0; line < LINES; line++) {
        const k = line * LIFE + slot;
        const height = ((line + 0.5) / LINES) * NY;
        x[k] = 0.1;
        y[k] = height;
        const color =
          Math.abs(height - pillar.y) < pillar.radius ? toPillar : others;
        color.toArray(dye.colors, k * 3);
        dye.sizes[k] = 1;
      }
      clock++;
    };
    const drift = () => {
      for (let k = 0; k < x.length; k++) {
        if (dye.sizes[k] === 0) {
          continue;
        }
        const px = x[k] ?? 0;
        const py = y[k] ?? 0;
        const midX = px + 0.5 * STEP * flow.speedX(px, py);
        const midY = py + 0.5 * STEP * flow.speedY(px, py);
        const nx = px + STEP * flow.speedX(midX, midY);
        const ny = py + STEP * flow.speedY(midX, midY);
        x[k] = nx;
        y[k] = ny;
        if (nx > NX - 1.5 || flow.isSolidAt(nx, ny)) {
          dye.sizes[k] = 0;
        }
      }
    };

    let remaining = 0;
    const advance = (maxIterations = Number.POSITIVE_INFINITY) => {
      flow.advect(STEP);
      if (params["project"] === true) {
        flow.project(Math.min(maxIterations, Number(params["iterations"])));
      } else {
        flow.clearPressure();
      }
      remaining = flow.measureDivergence();
      drift();
      pour();
    };
    const restart = () => {
      flow.restart();
      if (params["project"] === true) {
        flow.ripple(pillar.x, pillar.y, pillar.radius);
      }
    };
    // 開いたときに、流れが行き渡って渦ができているところから始める
    restart();
    for (let step = 0; step < WARM_UP; step++) {
      advance(step < WARM_UP - SETTLE ? WARM_ITERATIONS : undefined);
    }

    const ground = [27, 26, 24] as const;
    const hot = new Color(palette.coral).convertLinearToSRGB().toArray();
    const cold = new Color(palette.sky).convertLinearToSRGB().toArray();
    let fullPressure = FULL_PRESSURE;
    const paint = () => {
      const showPressure = params["view"] === "pressure";
      const field = showPressure ? flow.pressure : flow.divergence;
      if (showPressure) {
        let peak = 0;
        for (const value of field) {
          peak = Math.max(peak, Math.abs(value));
        }
        // 色の基準がちらつかないよう、少しずつ合わせる
        fullPressure = mix(
          fullPressure,
          Math.max(FULL_PRESSURE, peak * 0.8),
          0.05
        );
      }
      const full = showPressure ? fullPressure : INFLOW * 0.25;
      for (const [k, value] of field.entries()) {
        const strength = smoothstep(0, 1, Math.abs(value) / full);
        const target = value > 0 ? hot : cold;
        for (const [channel, base] of ground.entries()) {
          pixels[k * 4 + channel] =
            base + ((target[channel] ?? 0) * 255 - base) * strength;
        }
      }
      texture.needsUpdate = true;
    };
    const drawDye = () => {
      for (let k = 0; k < x.length; k++) {
        dye.positions[k * 3] = worldX(x[k] ?? 0);
        dye.positions[k * 3 + 1] = worldY(y[k] ?? 0);
        dye.positions[k * 3 + 2] = 0.01;
      }
      dye.commit();
    };
    const run = fixedStep(STEP, 2);

    return {
      change(key) {
        if (key === "radius") {
          placePillar();
        }
        if (key === "project") {
          // 前の流れが残らないように始め直す
          restart();
        }
      },
      update({ dt }) {
        run(dt, () => advance());
        paint();
        drawDye();
        context.readout("格子", `${NX}×${NY}`);
        context.readout(
          "残った発散 / 流れ込む速さ",
          `${((remaining / INFLOW) * 100).toFixed(2)}%`
        );
        context.caption(describe(params));
      },
    };
  },
};
