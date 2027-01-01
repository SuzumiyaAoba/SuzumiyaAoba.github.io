import {
  BufferAttribute,
  BufferGeometry,
  Color,
  Group,
  Mesh,
  MeshBasicMaterial,
  MeshStandardMaterial,
  Vector3,
} from "three";
import {
  applyCollapses,
  clusterVertices,
  edgeKey,
  qemSequence,
} from "../../decimate";
import type { Collapse, Reduced } from "../../decimate";
import { clamp, fbm2, palette, segments } from "../../kit";
import { rabbitSurface } from "../../rabbit";
import { distanceToSurface, extentOf } from "../../surface-distance";
import { voxelSurface } from "../../triangle-surface";
import type { Surface } from "../../triangle-surface";
import type { DemoModule, Vec3 } from "../../types";

/** 残す面の割合は、2 の何乗かで表す（0 なら 100%、-4 なら 6.25%）。 */
const LEVEL_MIN = -6.5;
const LEVEL_STEP = 0.25;
const shareOf = (level: number) => 2 ** level;
const percent = (share: number) =>
  `${(share * 100).toFixed(share < 0.095 ? 1 : 0)}%`;

/** 平らな野原と、尾根のある山（1 辺 2.8 m の格子）。 */
function terrain(): Surface {
  const n = 57;
  const positions = new Float32Array(n * n * 3);
  for (let j = 0; j < n; j++) {
    for (let i = 0; i < n; i++) {
      const x = (i / (n - 1)) * 2.8 - 1.4;
      const z = (j / (n - 1)) * 2.8 - 1.4;
      const mountain = Math.max(0, 1 - Math.hypot(x - 0.3, z + 0.35) / 1.05);
      const ridge = 1 - Math.abs(fbm2(x * 1.3 + 3, z * 1.3 + 1, 5) * 2);
      const height = mountain * mountain * (0.6 + ridge * ridge * 1.3);
      positions.set([x, height, z], (j * n + i) * 3);
    }
  }
  const triangles: number[] = [];
  for (let j = 0; j < n - 1; j++) {
    for (let i = 0; i < n - 1; i++) {
      const a = j * n + i;
      triangles.push(a, a + n, a + 1, a + 1, a + n, a + n + 1);
    }
  }
  return { positions, triangles: new Uint32Array(triangles) };
}

/** 見張り塔の中にあるか。台座、胴、張り出した屋上、胸壁を積み、入り口と窓をくり抜く。 */
function insideTower(x: number, y: number, z: number) {
  const wide = Math.max(Math.abs(x), Math.abs(z));
  const isDoor = z > 0.25 && Math.abs(x) < 0.25 && y > 0.1 && y < 1;
  const side = Math.min(Math.abs(x), Math.abs(z));
  const isWindow = wide > 0.35 && side < 0.15 && y > 1.4 && y < 1.8;
  if (isDoor || isWindow || y > 2.7) {
    return false;
  }
  if (y < 0.3) {
    return wide < 0.75;
  }
  if (y < 2.1) {
    return wide < 0.55;
  }
  if (y < 2.4) {
    return wide < 0.75;
  }
  // 胸壁：屋上の縁に、0.3 m ごとに壁とすき間を並べる
  const along = Math.abs(z) > Math.abs(x) ? x : z;
  return wide > 0.65 && Math.floor((along + 0.75) / 0.3) % 2 === 0;
}

type Preset = {
  make: () => Surface;
  /** 3 つ並べるときの間隔と、向き。 */
  gap: number;
  turn: number;
  /** ラベルを置く高さ。 */
  top: number;
  view: { position: Vec3; target: Vec3 };
};

const PRESETS: Record<string, Preset> = {
  rabbit: {
    make: () => rabbitSurface(0.08),
    gap: 2.7,
    turn: 0.55,
    top: 3.25,
    view: { position: [0, 2.8, 9.6], target: [0, 1.22, 0] },
  },
  terrain: {
    make: terrain,
    gap: 3,
    turn: 0.3,
    top: 1.95,
    view: { position: [0, 6.9, 9.2], target: [0, 0.05, 0] },
  },
  tower: {
    make: () => voxelSurface([-0.75, 0, -0.75], [15, 27, 15], 0.1, insideTower),
    gap: 2.7,
    turn: 0.6,
    top: 3,
    view: { position: [0, 3.4, 9.6], target: [0, 1.02, 0] },
  },
};

type Drift = {
  mean: number;
  max: number;
  /** 減らした形の頂点ごとの、ずれの平均。 */
  byVertex: Float32Array;
};

/** 元の形の各頂点から、減らした形のいちばん近い面までの距離。 */
function measureDrift(source: Surface, reduced: Reduced): Drift {
  const { positions, owner } = reduced;
  const distance = distanceToSurface(reduced);
  const point = new Vector3();
  const sums = new Float32Array(positions.length / 3);
  const counts = new Uint32Array(positions.length / 3);
  let total = 0;
  let max = 0;
  for (const [vertex, target] of owner.entries()) {
    const gap = distance(point.fromArray(source.positions, vertex * 3));
    total += gap;
    max = Math.max(max, gap);
    sums[target] = (sums[target] ?? 0) + gap;
    counts[target] = (counts[target] ?? 0) + 1;
  }
  return {
    mean: total / owner.length,
    max,
    byVertex: sums.map((sum, vertex) => sum / Math.max(1, counts[vertex] ?? 1)),
  };
}

/** 目標の面数に近くなる格子の大きさを、二分法で探す。 */
function clusterTo(source: Surface, extent: number, target: number) {
  let fine = extent / 80;
  let coarse = extent / 2;
  let best = clusterVertices(source, fine);
  const miss = (shape: Reduced) =>
    Math.abs(shape.triangles.length / 3 - target);
  for (let n = 0; n < 9 && miss(best) > target * 0.02; n++) {
    const size = Math.sqrt(fine * coarse);
    const shape = clusterVertices(source, size);
    if (miss(shape) < miss(best)) {
      best = shape;
    }
    if (shape.triangles.length / 3 > target) {
      fine = size;
    } else {
      coarse = size;
    }
  }
  return best;
}

/** これから縮める辺のうち、いまの形にある最初の limit 本。 */
function upcomingEdges(
  sequence: readonly Collapse[],
  done: number,
  { positions, triangles }: Reduced,
  limit: number
) {
  const edges = new Set<number>();
  for (const [corner, a] of triangles.entries()) {
    const next = corner % 3 === 2 ? corner - 2 : corner + 1;
    edges.add(edgeKey(a, triangles[next] ?? 0));
  }
  const points: Vector3[] = [];
  for (const { keep, remove } of sequence.slice(done, done + limit * 4)) {
    if (edges.has(edgeKey(keep, remove)) && points.length < limit * 2) {
      points.push(
        new Vector3().fromArray(positions, keep * 3),
        new Vector3().fromArray(positions, remove * 3)
      );
    }
  }
  return points;
}

/** 面の色。ずれが形の大きさの 2% に達したら、いちばん濃い赤にする。 */
const PLAIN = new Color("#d3b48f");
const DRIFTED = new Color("#e0432f");
const DRIFT_SCALE = 0.02;

type Result = { qem: Reduced; cluster: Reduced; done: number } & Record<
  "qemDrift" | "clusterDrift",
  Drift
>;

function describe(preset: string, level: number) {
  if (level === 0) {
    return "まだ減らしていない形。割合を下げると、縮めても形が変わりにくい辺から順に、1 点へまとめていく。";
  }
  if (preset === "terrain") {
    return "平らな野原は大きな三角形にまとまり、尾根や谷には細かい三角形が残る。格子の方は、どこも同じ細かさになる。";
  }
  if (preset === "tower") {
    return level > -4
      ? "平らな面の中の頂点は、まとめても誤差が 0。壁を大きな三角形にしても、窓や胸壁の角は元の位置に残る。"
      : "平らな面をまとめ終えると、窓や胸壁の角を縮めるしかなくなる。ここから、ずれが急に大きくなる。";
  }
  return level > -5.5
    ? "面の数は中央と右でほぼ同じ。中央は、耳に縦長の三角形、足もとに細かい三角形を残し、右よりずれが小さい。"
    : "ここまで減らすと、二次誤差でも丸みは失われる。それでも、耳や足の位置は元の形に近い。";
}

/** 辺を示す線の素材。 */
const wireMaterial = (opacity: number) =>
  new MeshBasicMaterial({
    color: "#1b2230",
    wireframe: true,
    transparent: true,
    opacity,
  });

/** 面の数。 */
const faceCount = (shape: Surface) =>
  (shape.triangles.length / 3).toLocaleString();

export const demo: DemoModule = {
  alt: "メッシュの面の数を減らす、メッシュ簡略化のデモ。左が元の形、中央が二次誤差（QEM）の小さい辺から順に縮めた形、右が格子で頂点をまとめた形で、中央と右の面の数はほぼ同じ。中央は、平らな所を大きな三角形にまとめ、形が変わりやすい所に細かい三角形を残す。右は、どこも同じ細かさになり、細い部分が崩れて、元の形からのずれを示す赤い色が付く。",
  camera: {
    position: [0, 2.8, 9.6],
    target: [0, 1.22, 0],
    fov: 28,
  },
  controls: [
    {
      type: "select",
      key: "preset",
      label: "元の形",
      value: "rabbit",
      options: [
        { value: "rabbit", label: "うさぎ" },
        { value: "terrain", label: "野原と山の地形" },
        { value: "tower", label: "見張り塔（平らな面と角）" },
      ],
    },
    {
      type: "range",
      key: "level",
      label: "残す面の割合",
      min: LEVEL_MIN,
      max: 0,
      step: LEVEL_STEP,
      value: -4,
      format: (value) => percent(shareOf(value)),
    },
    {
      type: "toggle",
      key: "auto",
      label: "割合を自動で上下させる",
      value: false,
    },
    { type: "toggle", key: "drift", label: "ずれを色で表示", value: true },
    { type: "toggle", key: "next", label: "次に縮める辺を表示", value: false },
    { type: "toggle", key: "wire", label: "三角形の辺を表示", value: true },
  ],
  legend: [
    {
      color: "#e0432f",
      label: "元の形からのずれが大きい面",
      when: [{ key: "drift", is: [true] }],
    },
    {
      color: palette.cyan,
      label: "次に縮める辺",
      when: [{ key: "next", is: [true] }],
    },
  ],
  setup(context) {
    const { scene, params } = context;
    const material = new MeshStandardMaterial({
      vertexColors: true,
      roughness: 0.75,
      flatShading: true,
      polygonOffset: true,
      polygonOffsetFactor: 1,
      polygonOffsetUnits: 1,
    });
    const makeColumn = (side: number) => {
      const group = new Group();
      const mesh = new Mesh(new BufferGeometry(), material);
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      const wire = new Mesh(mesh.geometry, wireMaterial(0.55));
      group.add(mesh, wire);
      const label = context.label("", { tone: "strong" });
      scene.add(group, label);
      return { side, group, mesh, wire, label };
    };
    const original = makeColumn(-1);
    const collapsed = makeColumn(0);
    const clustered = makeColumn(1);
    const columns = [original, collapsed, clustered];
    // 元の形は三角形が細かいので、狭い画面では辺の線で黒くつぶれないようにする
    context.onResize((width) => {
      original.wire.material.opacity = clamp(width / 2200, 0.12, 0.5);
    });
    const edges = segments([], palette.cyan, { width: 3 });
    collapsed.group.add(edges);

    const tint = new Color();
    /** 元の形の大きさ。ずれの色は、これに対する割合で決める。 */
    let extent = 1;
    /** 三角形ごとに頂点を分けた形にして、ずれの大きさを頂点の色で表す。 */
    const showShape = (
      column: (typeof columns)[number],
      { positions, triangles }: Surface,
      drift: Float32Array | null
    ) => {
      const place = new Float32Array(triangles.length * 3);
      const colors = new Float32Array(triangles.length * 3);
      for (const [corner, vertex] of triangles.entries()) {
        for (let axis = 0; axis < 3; axis++) {
          place[corner * 3 + axis] = positions[vertex * 3 + axis] ?? 0;
        }
        const amount = clamp((drift?.[vertex] ?? 0) / (extent * DRIFT_SCALE));
        tint.lerpColors(PLAIN, DRIFTED, amount).toArray(colors, corner * 3);
      }
      const geometry = new BufferGeometry();
      geometry.setAttribute("position", new BufferAttribute(place, 3));
      geometry.setAttribute("color", new BufferAttribute(colors, 3));
      geometry.computeVertexNormals();
      column.mesh.geometry.dispose();
      column.mesh.geometry = geometry;
      column.wire.geometry = geometry;
    };

    let presetUsed = "";
    let source: Surface = {
      positions: new Float32Array(),
      triangles: new Uint32Array(),
    };
    let sequence: Collapse[] = [];
    let orderTime = 0;
    let results = new Map<number, Result>();
    let shown = "";
    let clock = 0;

    const preparePreset = () => {
      const name = String(params["preset"]);
      const preset = PRESETS[name];
      if (name === presetUsed || !preset) {
        return;
      }
      presetUsed = name;
      source = preset.make();
      extent = extentOf(source);
      const start = performance.now();
      sequence = qemSequence(source);
      orderTime = performance.now() - start;
      results = new Map();
      shown = "";
      for (const { side, group, label } of columns) {
        group.position.x = side * preset.gap;
        group.rotation.y = preset.turn;
        label.position.set(side * preset.gap, preset.top, 0);
      }
      context.setView(preset.view.position, preset.view.target);
      showShape(original, source, null);
    };

    /** その割合まで減らした 2 つの形。一度作ったものは覚えておく。 */
    const resultAt = (level: number) => {
      const known = results.get(level);
      if (known) {
        return known;
      }
      const target = Math.round((source.triangles.length / 3) * shareOf(level));
      // 面の数が目標以下になるまで、記録した縮約を先頭から適用する
      const found = sequence.findIndex((step) => step.triangles <= target);
      const last = found === -1 ? sequence.length : found + 1;
      const done = level === 0 ? 0 : last;
      const qem = applyCollapses(source, sequence, done);
      const cluster = clusterTo(source, extent, qem.triangles.length / 3);
      const result = {
        qem,
        cluster,
        done,
        qemDrift: measureDrift(source, qem),
        clusterDrift: measureDrift(source, cluster),
      };
      results.set(level, result);
      return result;
    };

    const showResult = (level: number) => {
      const key = `${presetUsed}|${level}|${params["drift"]}|${params["next"]}`;
      if (key === shown) {
        return;
      }
      shown = key;
      const { qem, cluster, done, qemDrift, clusterDrift } = resultAt(level);
      const colored = params["drift"] === true;
      showShape(collapsed, qem, colored ? qemDrift.byVertex : null);
      showShape(clustered, cluster, colored ? clusterDrift.byVertex : null);
      edges.setPoints(
        params["next"] === true ? upcomingEdges(sequence, done, qem, 24) : []
      );
      original.label.setText(`元の形 ${faceCount(source)} 面`, "元の形");
      collapsed.label.setText(
        `二次誤差（QEM） ${faceCount(qem)} 面`,
        "二次誤差"
      );
      clustered.label.setText(
        `格子でまとめる ${faceCount(cluster)} 面`,
        "格子"
      );
      const ratio = (gap: number) => ((gap / extent) * 100).toFixed(2);
      context.readout("面の数", `${faceCount(source)} → ${faceCount(qem)}`);
      context.readout(
        "ずれの平均（二次誤差 / 格子）",
        `${ratio(qemDrift.mean)} / ${ratio(clusterDrift.mean)}%`
      );
      context.readout(
        "ずれの最大（二次誤差 / 格子）",
        `${ratio(qemDrift.max)} / ${ratio(clusterDrift.max)}%`
      );
      context.readout("縮める順番を作る時間", `${orderTime.toFixed(0)} ms`);
    };

    /** 100% から下限まで行って戻る。両端では少し待つ。 */
    const advanceLevel = (dt: number) => {
      if (params["auto"] !== true) {
        return;
      }
      clock += dt;
      const steps = -LEVEL_MIN / LEVEL_STEP;
      const swing = 0.5 - 0.62 * Math.cos((clock * Math.PI * 2) / 16);
      const step = Math.round(clamp(swing) * steps);
      context.setParam("level", -step * LEVEL_STEP);
    };

    return {
      change(key) {
        if (key === "level") {
          context.setParam("auto", false);
        }
        if (key === "auto") {
          clock = 0;
        }
      },
      update({ dt }) {
        preparePreset();
        advanceLevel(dt);
        const level = Number(params["level"]);
        showResult(level);
        for (const { wire } of columns) {
          wire.visible = params["wire"] === true;
        }
        context.caption(describe(presetUsed, level));
      },
    };
  },
};
