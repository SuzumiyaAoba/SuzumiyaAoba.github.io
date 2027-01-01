import {
  InstancedMesh,
  Matrix4,
  MeshBasicMaterial,
  SphereGeometry,
  Vector3,
} from "three";
import { palette, segments, trail } from "../../kit";
import type { DemoModule, DemoParams } from "../../types";
import { waterBlock } from "../../water";
import {
  gerstnerPoint,
  gerstnerShape,
  totalSteepness,
  waveSet,
  waveUniforms,
} from "../../waves";
import type { WaveState } from "../../waves";

const WIDTH = 15;
const LENGTH = 8;
const DEPTH = 3.4;
const FRONT = LENGTH / 2;
const GRAVITY = 9.81;
/** 「波の高さ」が 1 倍のときの、振幅の 2 乗の合計の平方根（m）。 */
const RMS_AMPLITUDE = 0.5;

/** 水の粒の、もとの並び（横の間隔と、水面からの深さ）。 */
const SPACING = 0.5;
const COLUMNS = 27;
const ROWS = [0, 0.65, 1.4, 2.3] as const;
/** 軌跡を描く列。 */
const TRACED = [3, 8, 13, 18, 23] as const;
/** 軌跡を残す長さ（秒）と、点を足す間隔。 */
const TRAIL_SECONDS = 2.2;
const TRAIL_STEP = 1 / 40;
/** 横の動きの合計をここで止め、水面が裏返らないようにする。 */
const FOLD_LIMIT = 0.97;

const describe = (params: DemoParams, limit: number) => {
  if (params["mode"] === "sine") {
    return "水の粒は上下に動くだけ。縦の線の間隔は変わらず、山も谷も同じ丸い形になる。";
  }
  if (Number(params["sway"]) > limit) {
    return `Q が ${limit.toFixed(2)} を超えると、波頭で粒の並びが入れ替わり、水面が裏返る。その手前で止めている。`;
  }
  return "水の粒は、波が通るたびに輪を描いて回る。山では縦の線が寄り集まって尖り、谷では離れて平らになる。";
};

/** もとの横の位置が restX の粒が、手前の切り口の上にいるときの位置。 */
function onFrontFace(state: WaveState, restX: number, depth: number) {
  let restZ = FRONT;
  let point = gerstnerPoint(state, restX, restZ, depth);
  for (let iteration = 0; iteration < 3; iteration++) {
    restZ -= point.z - FRONT;
    point = gerstnerPoint(state, restX, restZ, depth);
  }
  return new Vector3(point.x, DEPTH + point.y, FRONT + 0.02);
}

export const demo: DemoModule = {
  alt: "海を四角く切り取り、水の粒の動きから波の形ができる様子を見せるデモ。切り口には、縦横に並べた水の粒と、その軌跡が描かれている。ゲルストナー波では、粒が縦の円を描いて回り、波の山では寄り集まって尖り、谷では離れて平らになる。深い所の粒ほど、描く円は小さい。上下に動かすだけの正弦波に切り替えると、山も谷も同じ丸い形になる。",
  camera: { position: [4.6, 6.6, 15.6], target: [0, 1.55, 0], fov: 36 },
  controls: [
    {
      type: "select",
      key: "mode",
      label: "波の動かし方",
      value: "gerstner",
      options: [
        { value: "sine", label: "正弦波（上下だけ）" },
        { value: "gerstner", label: "ゲルストナー波（円運動）" },
      ],
    },
    {
      type: "range",
      key: "sway",
      label: "横の動き Q",
      min: 0,
      max: 2,
      step: 0.05,
      value: 1,
      format: (value) => value.toFixed(2),
      hint: "横に動く幅が、上下に動く幅の何倍か。1 で円になります。",
    },
    {
      type: "range",
      key: "count",
      label: "重ねる波の数",
      min: 1,
      max: 8,
      step: 1,
      value: 3,
    },
    {
      type: "range",
      key: "height",
      label: "波の高さ",
      min: 0.2,
      max: 2,
      step: 0.05,
      value: 1,
      format: (value) => `${value.toFixed(2)} 倍`,
    },
    {
      type: "toggle",
      key: "tracers",
      label: "水の粒の動きを表示",
      value: true,
    },
  ],
  legend: [
    {
      color: palette.amber,
      label: "水の粒",
      when: [{ key: "tracers", is: [true] }],
    },
    {
      color: palette.ink,
      label: "粒が通った跡",
      when: [{ key: "tracers", is: [true] }],
    },
  ],
  setup(context) {
    const { params } = context;
    const waves = waveSet({
      seed: 7,
      wavelength: 7,
      spread: 0.4,
    });
    // 1 本だけのときに、切り口に沿って進む波が見えるようにする
    if (waves[0]) {
      waves[0].angle = 0;
    }
    const state = waveUniforms(waves);
    const sea = waterBlock(context, {
      shape: gerstnerShape(state),
      width: WIDTH,
      length: LENGTH,
      depth: DEPTH,
      level: DEPTH,
      segments: 260,
    });

    const dots = new InstancedMesh(
      new SphereGeometry(0.07, 16, 12),
      new MeshBasicMaterial({ color: palette.amber }),
      COLUMNS * ROWS.length
    );
    dots.frustumCulled = false;
    const lattice = segments([], palette.ink, { width: 1.2, opacity: 0.4 });
    const trails = TRACED.flatMap((column) =>
      ROWS.map((depth) => ({
        column,
        depth,
        line: trail(Math.round(TRAIL_SECONDS / TRAIL_STEP), palette.ink, {
          width: 2,
        }),
      }))
    );
    sea.overlay.add(lattice, dots, ...trails.map(({ line }) => line));

    const matrix = new Matrix4();
    const restX = (column: number) => (column - (COLUMNS - 1) / 2) * SPACING;

    /** 操作の値を波に反映し、裏返らない Q の上限を返す。 */
    const applyParams = () => {
      const count = Number(params["count"]);
      state.uWaveCount.value = count;
      // 重ねる数を変えても、全体の荒れ方が変わらないようにする
      const energy = waves
        .slice(0, count)
        .reduce((sum, wave) => sum + wave.amplitude ** 2, 0);
      state.uAmplitudeScale.value =
        (Number(params["height"]) * RMS_AMPLITUDE) / Math.sqrt(energy);
      const limit = FOLD_LIMIT / totalSteepness(state);
      state.uSway.value =
        params["mode"] === "sine" ? 0 : Math.min(Number(params["sway"]), limit);
      return limit;
    };

    const placeDots = () => {
      const points: Vector3[] = [];
      for (const [row, depth] of ROWS.entries()) {
        for (let column = 0; column < COLUMNS; column++) {
          const point = onFrontFace(state, restX(column), depth);
          points.push(point);
          matrix.makeTranslation(point);
          dots.setMatrixAt(row * COLUMNS + column, matrix);
        }
      }
      dots.instanceMatrix.needsUpdate = true;
      // 隣り合う粒を縦横に結び、寄り集まる所と離れる所を見せる
      const lines: Vector3[] = [];
      for (const [index, point] of points.entries()) {
        const right = points[index + 1];
        const below = points[index + COLUMNS];
        if (right && index % COLUMNS < COLUMNS - 1) {
          lines.push(point, right);
        }
        if (below) {
          lines.push(point, below);
        }
      }
      lattice.setPoints(lines);
    };

    let time = 0;
    let waiting = 0;
    /** 軌跡の点を、一定の間隔で足す。 */
    const recordTrails = (dt: number) => {
      waiting += dt;
      while (waiting >= TRAIL_STEP) {
        waiting -= TRAIL_STEP;
        state.uTime.value = time - waiting;
        for (const { column, depth, line } of trails) {
          line.push(onFrontFace(state, restX(column), depth));
        }
      }
      state.uTime.value = time;
    };
    const clearTrails = () => {
      for (const { line } of trails) {
        line.reset();
      }
    };
    /** 変えたあとの波で、軌跡を描き直す。 */
    const restartTrails = () => {
      applyParams();
      clearTrails();
      time -= TRAIL_SECONDS;
      const steps = Math.round(TRAIL_SECONDS / TRAIL_STEP);
      for (let k = 0; k < steps; k++) {
        time += TRAIL_STEP;
        recordTrails(TRAIL_STEP);
      }
    };
    time = 4;
    restartTrails();

    return {
      change(key) {
        if (key !== "tracers") {
          restartTrails();
        }
      },
      update({ dt }) {
        time += dt;
        const limit = applyParams();
        recordTrails(dt);
        sea.advance(dt);
        placeDots();
        const show = params["tracers"] === true;
        lattice.visible = show;
        dots.visible = show;
        for (const { line } of trails) {
          line.visible = show;
        }
        const longest = waves[0]?.wavelength ?? 1;
        const speed = Math.sqrt((GRAVITY * longest) / (Math.PI * 2));
        context.readout(
          "いちばん長い波",
          `長さ ${longest.toFixed(1)} m・速さ ${speed.toFixed(1)} m/s`
        );
        context.readout(
          "使っている Q",
          `${state.uSway.value.toFixed(2)}（上限 ${limit.toFixed(2)}）`
        );
        context.caption(describe(params, limit));
      },
    };
  },
};
