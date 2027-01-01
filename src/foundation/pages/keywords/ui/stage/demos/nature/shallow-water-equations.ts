import { Color, Vector3 } from "three";
import {
  arrowSegments,
  clamp,
  fbm2,
  fixedStep,
  mix,
  palette,
  rng,
  segments,
  smoothstep,
} from "../../kit";
import { createShallowWater } from "../../shallow-water";
import { terrainBlock } from "../../terrain-block";
import type { DemoModule, DemoParams } from "../../types";
import { gridSurface, waterBlock } from "../../water";

/** 1 マスの幅（m）と、マスの数。 */
const CELL = 0.1;
const COLUMNS = 121;
const ROWS = 81;
const COUNT = COLUMNS * ROWS;
const WIDTH = (COLUMNS - 1) * CELL;
const LENGTH = (ROWS - 1) * CELL;
const STEP = 1 / 120;
/** 水面の高さを測る基準。 */
const LEVEL = 1.2;
/** 貯水池の水面と、ダムの位置・上端の高さ。 */
const LAKE_LEVEL = 2.2;
const DAM_X = -2.3;
const DAM_TOP = 2.45;
const OPENING_TIME = 0.12;
const CONCRETE = "#a3a5a3";
/** 水面が上がる速さ（m/s）。実際の雨の数百倍にして、たまる様子を早送りで見せる。 */
const RAIN = 0.006;
/** これだけたまったら雨を止める（m³）。 */
const RAIN_LIMIT = 45;

const xAt = (index: number) => (index % COLUMNS) * CELL - WIDTH / 2;
const zAt = (index: number) => Math.floor(index / COLUMNS) * CELL - LENGTH / 2;

/** 手前の切り口に沿って下る谷。左に貯水池、右にくぼ地がある。 */
const valley = (x: number, z: number) => {
  const lake = 1 - smoothstep(-3.5, -2.4, x);
  const pond = smoothstep(0, 3.6, x);
  const river = 1.9 - 0.12 * (x + 6);
  const bed = mix(mix(river, 1.35, lake), 0.4, pond);
  const center = 3.3 + 0.25 * Math.sin(0.7 * x + 0.6);
  const halfWidth = 0.95 + 1.6 * lake + 1.3 * pond;
  const beyond = Math.max(0, Math.abs(z - center) - halfWidth);
  const bank = 1 - Math.exp(-((beyond / 1.5) ** 2));
  // 奥ほど高くして、尾根と沢を交互に並べる
  const ridge = 0.5 + 0.5 * Math.sin(x * 1.5 + 0.9 * Math.sin(z * 0.7) + 0.8);
  const bumps = 0.5 * fbm2(x * 0.7 + 3, z * 0.7, 4);
  // 左右の端も少し高くして、見えない壁に水がたまらないようにする
  const rim = 0.7 * smoothstep(4.4, 6, Math.abs(x));
  const hill =
    0.85 + rim + 0.17 * beyond + (0.35 + 0.1 * beyond) * ridge + bumps;
  return { bed, height: bed + bank * hill + 0.05 * fbm2(x * 1.4, z * 1.4, 3) };
};
const isDam = (x: number) => Math.abs(x - DAM_X) < CELL * 1.6;
/** ダムのすぐ脇。急な段差になるが、岩肌にはしない。 */
const isBesideDam = (x: number, height: number) =>
  Math.abs(x - DAM_X) < CELL * 2.6 && height < DAM_TOP;

const describe = (
  params: DemoParams,
  state: { broken: boolean; moving: boolean }
) => {
  if (params["rain"] === true) {
    return "斜面に降った雨が沢に集まり、谷を下って低い所からたまる。浅い流れほど、地面との摩擦で遅くなる。";
  }
  if (state.moving) {
    return state.broken
      ? "水面の高い側から低い側へ、水が押し出される。ダムを出た水は谷に沿って走り、くぼ地にたまっていく。"
      : "注いだ水が、水面の低い側へ流れていく。流れ込んだ量と流れ出た量の差で、マスごとの深さが変わる。";
  }
  return state.broken
    ? "水面が平らになり、流れはほとんど止まった。水は隣のマスへ渡されるだけなので、量は変わらない。"
    : "貯水池の水面はどこも同じ高さなので、水は動かない。水面に高低差ができると、低い側へ流れ出す。";
};

export const demo: DemoModule = {
  alt: "谷の断面が見えるように切り取った地形の上で、浅い水の流れを計算するデモ。左の貯水池のダムが決壊すると、水は谷に沿って走り、右のくぼ地にたまっていく。手前の切り口では、貯水池の水面が下がり、流れの先頭が進み、くぼ地の水面が上がる様子が横から見える。地形をクリックすると、その場所に水を注げる。",
  camera: { position: [1.7, 8.1, 13.6], target: [-0.1, 1.2, 0.4], fov: 35 },
  controls: [
    { type: "button", key: "break", label: "ダムを決壊させる" },
    { type: "button", key: "reset", label: "水をためた状態に戻す" },
    { type: "toggle", key: "rain", label: "雨を降らせる", value: false },
    { type: "toggle", key: "arrows", label: "流れの向きを表示", value: false },
  ],
  legend: [
    {
      color: palette.amber,
      label: "流れの向き（長いほど速い）",
      when: [{ key: "arrows", is: [true] }],
    },
  ],
  hint: "地形をクリックすると、その場所に水を注ぎます。",
  setup(context) {
    const { scene, camera, params } = context;
    const water = createShallowWater({
      columns: COLUMNS,
      rows: ROWS,
      cell: CELL,
    });
    const { ground, depth } = water;
    const block = terrainBlock({
      columns: COLUMNS,
      rows: ROWS,
      width: WIDTH,
      length: LENGTH,
      bottom: 0,
      loose: CONCRETE,
    });
    scene.add(block);
    const surface = gridSurface(context, {
      width: WIDTH,
      length: LENGTH,
      columns: COLUMNS,
      rows: ROWS,
      flows: true,
    });
    const view = waterBlock(context, {
      shape: surface.shape,
      // 地形の切り口と重ならないよう、水はわずかに内側で切る
      width: WIDTH - 0.02,
      length: LENGTH - 0.02,
      depth: LEVEL,
      level: LEVEL,
      segments: COLUMNS - 1,
      look: {
        absorption: [1.1, 0.4, 0.28],
        scatter: "#2f93a6",
        turbidity: 0.9,
        ripple: 0.7,
        crest: 4,
        grain: 1.8,
      },
    });
    const arrows = segments([], palette.amber, { width: 2 });
    const rainfall = segments([], palette.sky, { width: 1.2, opacity: 0.55 });
    view.overlay.add(arrows, rainfall);

    let opening = 0;
    let broken = false;
    /** 地面のぬれ具合（0〜1）。水が引いたあとも、しばらく色が濃いまま残る。 */
    const wetness = new Float32Array(COUNT);
    const natural = Array.from({ length: COUNT }, (_, index) =>
      valley(xAt(index), zAt(index))
    );
    const buildGround = () => {
      for (const [index, { bed, height }] of natural.entries()) {
        const x = xAt(index);
        // 決壊すると、手前の側が谷底の高さまで崩れる
        const breach = opening * smoothstep(1.7, 2, zAt(index));
        const dam = isDam(x) ? mix(DAM_TOP, bed, breach) : 0;
        ground[index] = Math.max(height, dam);
      }
    };
    const refill = () => {
      opening = 0;
      broken = false;
      buildGround();
      wetness.fill(0);
      water.flowX.fill(0);
      water.flowZ.fill(0);
      for (let index = 0; index < COUNT; index++) {
        const held = xAt(index) < DAM_X ? LAKE_LEVEL - (ground[index] ?? 0) : 0;
        depth[index] = Math.max(0, held);
      }
    };

    const grass = new Color("#66744a");
    const meadow = new Color("#4f6340");
    const sand = new Color("#b5a07a");
    const concrete = new Color(CONCRETE);
    const speckle = rng(9);
    const shades = Float32Array.from(
      { length: COUNT },
      () => 0.93 + speckle() * 0.14
    );
    /** ダムを除いた地面の高さ。切り口では、これより上をコンクリートの色にする。 */
    const firm = Float32Array.from(natural, ({ height }) => height);
    const paint = (index: number, slope: number, out: Color) => {
      const { bed, height } = natural[index] ?? { bed: 0, height: 0 };
      const isBuilt = (ground[index] ?? 0) > height + 0.05;
      const above = height - bed;
      out
        .copy(sand)
        .lerp(grass, smoothstep(0.12, 0.5, above))
        .lerp(meadow, smoothstep(0.6, 1.9, above));
      if (isBuilt) {
        out.copy(concrete);
      }
      // 隣とならして、ぬれた跡のふちをぼかす
      const wet =
        ((wetness[index] ?? 0) * 2 +
          (wetness[index - 1] ?? 0) +
          (wetness[index + 1] ?? 0) +
          (wetness[index - COLUMNS] ?? 0) +
          (wetness[index + COLUMNS] ?? 0)) /
        6;
      out.multiplyScalar((shades[index] ?? 1) * (1 - 0.42 * wet));
      return isBuilt || isBesideDam(xAt(index), height)
        ? 0
        : smoothstep(0.85, 1.35, slope);
    };

    /** 乾いた点の水面の高さ。隣の水面を延ばして、岸の線がなめらかに見えるようにする。 */
    const shoreHeight = (index: number) => {
      const column = index % COLUMNS;
      let near = -1;
      for (const [other, inside] of [
        [index - 1, column > 0],
        [index + 1, column < COLUMNS - 1],
        [index - COLUMNS, index >= COLUMNS],
        [index + COLUMNS, index < COUNT - COLUMNS],
      ] as const) {
        const held = inside ? (depth[other] ?? 0) : 0;
        if (held > 0.004) {
          near = Math.max(near, (ground[other] ?? 0) + held);
        }
      }
      const under = (ground[index] ?? 0) - 0.03;
      return near < 0 ? under : Math.min(under, near);
    };
    const heightAt = (index: number) => {
      const held = depth[index] ?? 0;
      const high =
        held > 0.004 ? (ground[index] ?? 0) + held : shoreHeight(index);
      return high - LEVEL;
    };
    const foamAt = (index: number) => {
      const held = depth[index] ?? 0;
      if (held < 0.01) {
        return 0;
      }
      const { x, z } = water.velocity(index);
      return 0.8 * clamp((Math.hypot(x, z) - 1.2) / 1.8) * clamp(held / 0.06);
    };

    const pour = (center: number) => {
      const middle = { x: xAt(center), z: zAt(center) };
      for (let index = 0; index < COUNT; index++) {
        const away =
          ((xAt(index) - middle.x) ** 2 + (zAt(index) - middle.z) ** 2) / 0.2;
        if (away < 6) {
          depth[index] = (depth[index] ?? 0) + Math.exp(-away);
        }
      }
    };
    context.onPick(
      (point) => {
        const node = block.nodeAlong(ground, camera.position, point);
        if (node >= 0) {
          pour(node);
        }
      },
      { origin: [0, 1.5, 0] }
    );

    const random = rng(5);
    const drops = Array.from(
      { length: 160 },
      () =>
        new Vector3(
          (random() - 0.5) * WIDTH,
          random() * 5,
          (random() - 0.5) * LENGTH
        )
    );
    const fall = new Vector3(0.02, 0.32, 0);
    const drawRain = (dt: number) => {
      rainfall.visible = params["rain"] === true;
      if (!rainfall.visible) {
        return;
      }
      const lines: Vector3[] = [];
      for (const drop of drops) {
        drop.y -= dt * 9;
        if (drop.y < 1) {
          drop.set(
            (random() - 0.5) * WIDTH,
            drop.y + 5,
            (random() - 0.5) * LENGTH
          );
        }
        lines.push(drop, drop.clone().add(fall));
      }
      rainfall.setPoints(lines);
    };
    const upward = new Vector3(0, 1, 0);
    const drawArrows = () => {
      arrows.visible = params["arrows"] === true;
      if (!arrows.visible) {
        return;
      }
      const lines: Vector3[] = [];
      for (let row = 2; row < ROWS; row += 4) {
        for (let column = 2; column < COLUMNS; column += 4) {
          const index = row * COLUMNS + column;
          const { x, z } = water.velocity(index);
          const speed = Math.hypot(x, z);
          if (speed < 0.06 || (depth[index] ?? 0) < 0.015) {
            continue;
          }
          const length = Math.min(0.55, 0.1 + 0.16 * speed) / speed;
          const high = (ground[index] ?? 0) + (depth[index] ?? 0) + 0.03;
          lines.push(
            ...arrowSegments(
              new Vector3(xAt(index), high, zAt(index)),
              new Vector3(x * length, 0, z * length),
              upward
            )
          );
        }
      }
      arrows.setPoints(lines);
    };

    const advance = () => {
      if (broken && opening < 1) {
        opening = Math.min(1, opening + STEP / OPENING_TIME);
        buildGround();
      }
      if (params["rain"] === true) {
        for (let index = 0; index < COUNT; index++) {
          depth[index] = (depth[index] ?? 0) + RAIN * STEP;
        }
      }
      water.step(STEP);
    };
    const breakDam = () => {
      refill();
      broken = true;
    };
    const updateWetness = (dt: number) => {
      for (let index = 0; index < COUNT; index++) {
        const dried = (wetness[index] ?? 0) - dt * 0.06;
        const wet = clamp((depth[index] ?? 0) / 0.012);
        wetness[index] = Math.max(0, dried, wet);
      }
    };
    /** いちばん速い流れと、水全体の平均の速さ（m/s）。薄くぬれただけの所は数えない。 */
    const measureSpeed = () => {
      let fastest = 0;
      let carried = 0;
      let held = 0;
      for (let index = 0; index < COUNT; index++) {
        const deep = depth[index] ?? 0;
        if (deep > 0.03) {
          const { x, z } = water.velocity(index);
          const speed = Math.hypot(x, z);
          fastest = Math.max(fastest, speed);
          carried += speed * deep;
          held += deep;
        }
      }
      return { fastest, average: held > 0 ? carried / held : 0 };
    };

    // 開いたときに、決壊した水が谷を走り出した所から見せる
    breakDam();
    for (let step = 0; step < 1 / STEP; step++) {
      advance();
    }
    const run = fixedStep(STEP, 8);

    return {
      action(key) {
        if (key === "break") {
          breakDam();
        } else if (key === "reset") {
          refill();
        }
      },
      update({ dt }) {
        run(dt, advance);
        const amount = water.volume();
        if (amount > RAIN_LIMIT && params["rain"] === true) {
          context.setParam("rain", false);
        }
        updateWetness(dt);
        block.update(ground, paint, firm);
        surface.write(heightAt, foamAt, water.velocity);
        view.advance(dt);
        drawArrows();
        drawRain(dt);
        const { fastest, average } = measureSpeed();
        context.readout("水の量", `${amount.toFixed(2)} m³`);
        context.readout("いちばん速い流れ", `${fastest.toFixed(1)} m/s`);
        const moving = broken ? average > 0.05 : fastest > 0.3;
        context.caption(describe(params, { broken, moving }));
      },
    };
  },
};
