import {
  BoxGeometry,
  BufferAttribute,
  BufferGeometry,
  Group,
  Mesh,
  MeshBasicMaterial,
  MeshStandardMaterial,
  Vector3,
} from "three";
import { clamp, palette, rng } from "../../kit";
import { meshVolume, weld } from "../../meshTopology";
import { rabbitSurface, rabbitVoxels } from "../../rabbit";
import type { Surface } from "../../triangle-surface";
import type { DemoModule } from "../../types";
import { hudGraph } from "../../widgets";

/** 用意しておく、くり返しの回数の上限。 */
const MAX_ITERATIONS = 100;
/** タウビン法で、大きさを保ったまま残す凸凹の細かさの境目。 */
const PASS_BAND = 0.1;
/** 面どうしの折れ曲がりがこれより大きい辺を、とがった辺とみなす。 */
const CREASE = Math.cos((50 * Math.PI) / 180);
/** 頂点の法線との差がこれより大きい角では、面ごとの法線を使って角を立てる。 */
const FLAT = Math.cos((32 * Math.PI) / 180);

/** 頂点ごとの、つながった頂点の番号。頂点 i の分は list の starts[i] から starts[i + 1] の手前まで。 */
type Links = { starts: Uint32Array; list: Uint32Array };

/** 三角形ごとの法線（面積の 2 倍の長さ）。 */
function faceNormals({ positions, triangles }: Surface) {
  const normals = new Float32Array(triangles.length);
  const a = new Vector3();
  const b = new Vector3();
  const c = new Vector3();
  for (let n = 0; n < triangles.length; n += 3) {
    a.fromArray(positions, (triangles[n] ?? 0) * 3);
    b.fromArray(positions, (triangles[n + 1] ?? 0) * 3).sub(a);
    c.fromArray(positions, (triangles[n + 2] ?? 0) * 3).sub(a);
    b.cross(c).toArray(normals, n);
  }
  return normals;
}

/** とがった辺の、両端の頂点の組。 */
function creaseEdges(surface: Surface) {
  const normals = faceNormals(surface);
  const faces = new Map<string, number>();
  const creases: [number, number][] = [];
  const first = new Vector3();
  const second = new Vector3();
  for (const [corner, a] of surface.triangles.entries()) {
    const face = corner - (corner % 3);
    const b = surface.triangles[face + ((corner + 1) % 3)] ?? 0;
    const other = faces.get(`${b},${a}`);
    if (other === undefined) {
      faces.set(`${a},${b}`, face);
      continue;
    }
    first.fromArray(normals, face).normalize();
    second.fromArray(normals, other).normalize();
    if (first.dot(second) < CREASE) {
      creases.push([a, b]);
    }
  }
  return creases;
}

/** 四角形の対角線は、格子に沿っていない辺なので、つながりに数えない。 */
function isDiagonal(positions: Float32Array, a: number, b: number) {
  let axes = 0;
  for (let axis = 0; axis < 3; axis++) {
    const gap = (positions[a * 3 + axis] ?? 0) - (positions[b * 3 + axis] ?? 0);
    axes += Math.abs(gap) > 1e-4 ? 1 : 0;
  }
  return axes > 1;
}

type Preset = {
  surface: Surface;
  /** 格子に沿った四角形でできているか（雑音を足す前の座標で調べる）。 */
  grid: Float32Array | null;
};

/** とがった辺の上にある頂点と、その辺に沿った隣の頂点。 */
function creaseNeighbors(surface: Surface) {
  const along = new Map<number, number[]>();
  for (const [a, b] of creaseEdges(surface)) {
    along.set(a, [...(along.get(a) ?? []), b]);
    along.set(b, [...(along.get(b) ?? []), a]);
  }
  return along;
}

/** つながりの表を作る。keep なら、とがった辺の上の頂点は、辺に沿った隣とだけつなぐ。 */
function linksOf({ surface, grid }: Preset, keep: boolean): Links {
  const count = surface.positions.length / 3;
  const sets = Array.from({ length: count }, () => new Set<number>());
  for (const [corner, a] of surface.triangles.entries()) {
    const face = corner - (corner % 3);
    const b = surface.triangles[face + ((corner + 1) % 3)] ?? 0;
    if (!grid || !isDiagonal(grid, a, b)) {
      sets[a]?.add(b);
      sets[b]?.add(a);
    }
  }
  if (keep) {
    for (const [vertex, others] of creaseNeighbors(surface)) {
      if (others.length >= 2) {
        // 辺の途中なら前後の 2 点、辺が 3 本以上集まる角なら動かさない
        sets[vertex] = new Set(others.length === 2 ? others : []);
      }
    }
  }
  const starts = new Uint32Array(count + 1);
  const list: number[] = [];
  for (const [vertex, set] of sets.entries()) {
    list.push(...set);
    starts[vertex + 1] = list.length;
  }
  return { starts, list: new Uint32Array(list) };
}

/** 1 回分。各頂点を、つながった頂点の平均へ factor の割合だけ寄せる（負なら遠ざける）。 */
function smoothStep(from: Float32Array, links: Links, factor: number) {
  const { starts, list } = links;
  const to = new Float32Array(from);
  for (let vertex = 0; vertex + 1 < starts.length; vertex++) {
    const start = starts[vertex] ?? 0;
    const end = starts[vertex + 1] ?? 0;
    let x = 0;
    let y = 0;
    let z = 0;
    for (let n = start; n < end; n++) {
      const other = (list[n] ?? 0) * 3;
      x += from[other] ?? 0;
      y += from[other + 1] ?? 0;
      z += from[other + 2] ?? 0;
    }
    const share = end > start ? factor / (end - start) : 0;
    const keepShare = end > start ? 1 - factor : 1;
    const at = vertex * 3;
    to[at] = (from[at] ?? 0) * keepShare + x * share;
    to[at + 1] = (from[at + 1] ?? 0) * keepShare + y * share;
    to[at + 2] = (from[at + 2] ?? 0) * keepShare + z * share;
  }
  return to;
}

type History = { shapes: Float32Array[]; volumes: number[] };

/** 回数を渡すと、そのときの体積を返す関数。 */
const volumeAt = (history: History) => (iterations: number) =>
  history.volumes[Math.round(iterations)] ?? 0;

/** 0 回から上限の回数までの形を、すべて計算しておく。 */
function smoothAll(
  { positions, triangles }: Surface,
  links: Links,
  factors: readonly number[]
): History {
  const shapes = [positions];
  let current = positions;
  for (let n = 0; n < MAX_ITERATIONS; n++) {
    for (const factor of factors) {
      current = smoothStep(current, links, factor);
    }
    shapes.push(current);
  }
  const first = meshVolume(positions, triangles);
  return {
    shapes,
    volumes: shapes.map(
      (shape) => (meshVolume(shape, triangles) / first) * 100
    ),
  };
}

/** 頂点ごとの法線（まわりの面の法線を、面積に応じて平均する）。 */
function vertexNormals(surface: Surface) {
  const faces = faceNormals(surface);
  const normals = new Float32Array(surface.positions.length);
  for (const [corner, vertex] of surface.triangles.entries()) {
    const face = corner - (corner % 3);
    for (let axis = 0; axis < 3; axis++) {
      const at = vertex * 3 + axis;
      normals[at] = (normals[at] ?? 0) + (faces[face + axis] ?? 0);
    }
  }
  const normal = new Vector3();
  for (let at = 0; at < normals.length; at += 3) {
    normal.fromArray(normals, at).normalize().toArray(normals, at);
  }
  return { faces, normals };
}

/** 頂点を法線の向きへ、でたらめに動かす。 */
function addNoise(surface: Surface, amount: number): Surface {
  const random = rng(5);
  const { normals } = vertexNormals(surface);
  const positions = Float32Array.from(surface.positions);
  for (let at = 0; at < positions.length; at += 3) {
    const shift = (random() - 0.5) * 2 * amount;
    for (let axis = 0; axis < 3; axis++) {
      positions[at + axis] =
        (positions[at + axis] ?? 0) + (normals[at + axis] ?? 0) * shift;
    }
  }
  return { positions, triangles: surface.triangles };
}

/** 面を細かく分けた箱。 */
function denseBox(): Surface {
  const geometry = weld(
    new BoxGeometry(1.9, 1.9, 1.9, 18, 18, 18).translate(0, 1.05, 0)
  );
  return {
    positions: Float32Array.from(geometry.getAttribute("position").array),
    triangles: Uint32Array.from(geometry.index?.array ?? []),
  };
}

const PRESETS: Record<string, () => Preset> = {
  voxel: () => {
    const surface = rabbitVoxels(0.08);
    return { surface, grid: surface.positions };
  },
  scan: () => ({ surface: addNoise(rabbitSurface(0.08), 0.03), grid: null }),
  box: () => {
    const clean = denseBox();
    return { surface: addNoise(clean, 0.025), grid: clean.positions };
  },
};

/**
 * 三角形ごとに頂点を分けて描く形。
 * なめらかにつながる所は頂点の法線、折れ曲がりの強い所は面の法線を使い、段差や角を立てる。
 */
function creasedMesh(material: MeshStandardMaterial) {
  const mesh = new Mesh(new BufferGeometry(), material);
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  const face = new Vector3();
  const normal = new Vector3();
  const reset = (count: number) => {
    mesh.geometry.dispose();
    mesh.geometry = new BufferGeometry();
    for (const name of ["position", "normal"]) {
      mesh.geometry.setAttribute(
        name,
        new BufferAttribute(new Float32Array(count * 3), 3)
      );
    }
  };
  const show = (surface: Surface) => {
    const { positions, triangles } = surface;
    const { faces, normals } = vertexNormals(surface);
    const place = mesh.geometry.getAttribute("position");
    const facing = mesh.geometry.getAttribute("normal");
    for (const [corner, vertex] of triangles.entries()) {
      const at = vertex * 3;
      place.setXYZ(
        corner,
        positions[at] ?? 0,
        positions[at + 1] ?? 0,
        positions[at + 2] ?? 0
      );
      face.fromArray(faces, corner - (corner % 3)).normalize();
      normal.fromArray(normals, at);
      const used = face.dot(normal) < FLAT ? face : normal;
      facing.setXYZ(corner, used.x, used.y, used.z);
    }
    place.needsUpdate = true;
    facing.needsUpdate = true;
    mesh.geometry.computeBoundingSphere();
  };
  return { mesh, reset, show };
}

/** 左の細かい凸凹が消えるまでの回数の目安。ここを過ぎると、縮み方の差が目立ってくる。 */
const EARLY = 12;

function describe(preset: string, iterations: number, keep: boolean) {
  if (iterations === 0) {
    return "元の形。ここから、各頂点を、つながった頂点の平均の位置へ少しずつ寄せていく。";
  }
  if (iterations <= EARLY) {
    return "細かい段差や雑音から先に消える。右は押し戻す分だけ、なめらかになるまでに回数がかかる。";
  }
  if (preset !== "box") {
    return "左は、細い耳から縮んでいく。右は、寄せるたびに少し押し戻すので、大きさが保たれる。";
  }
  return keep
    ? "とがった辺の上の頂点は、辺に沿った隣とだけ平均した。面の雑音は消え、辺と角は残る。"
    : "角も平均の位置へ寄せられて丸くなる。右も、大きさは保たれるが、角は丸くなる。";
}

export const demo: DemoModule = {
  alt: "メッシュの各頂点を、つながった頂点の平均の位置へ少しずつ寄せて、表面をなめらかにするラプラシアン平滑化のデモ。積み木で組んだうさぎが、くり返すほどなめらかになる。左の単純な方法では、細い耳から縮んで形全体が小さくなる。右のタウビン法は、寄せた直後に少し押し戻すので大きさが保たれる。グラフは、くり返しの回数と体積の関係。",
  camera: { position: [1.6, 2.7, 7], target: [0.35, 1.35, 0], fov: 40 },
  controls: [
    {
      type: "select",
      key: "preset",
      label: "元の形",
      value: "voxel",
      options: [
        { value: "voxel", label: "積み木で組んだうさぎ" },
        { value: "scan", label: "雑音の乗ったうさぎ" },
        { value: "box", label: "雑音の乗った箱" },
      ],
    },
    {
      type: "range",
      key: "iterations",
      label: "くり返しの回数",
      min: 0,
      max: MAX_ITERATIONS,
      step: 1,
      value: 0,
    },
    { type: "toggle", key: "auto", label: "回数を自動で増やす", value: true },
    {
      type: "range",
      key: "lambda",
      label: "1 回に寄せる割合 λ",
      min: 0.05,
      max: 0.65,
      step: 0.05,
      value: 0.5,
    },
    {
      type: "toggle",
      key: "keep",
      label: "とがった辺を守る",
      value: false,
      when: { key: "preset", is: ["box"] },
    },
    { type: "toggle", key: "ghost", label: "元の形を重ねる", value: false },
    { type: "toggle", key: "wire", label: "三角形の辺を表示", value: false },
  ],
  legend: [
    { color: palette.coral, label: "ラプラシアン平滑化" },
    { color: palette.sky, label: "タウビン法" },
  ],
  setup(context) {
    const { scene, params } = context;
    const material = new MeshStandardMaterial({
      color: "#d7b28c",
      roughness: 0.6,
      polygonOffset: true,
      polygonOffsetFactor: 1,
      polygonOffsetUnits: 1,
    });
    const wireMaterial = new MeshBasicMaterial({
      color: "#1b2230",
      wireframe: true,
      transparent: true,
      opacity: 0.4,
    });
    const ghostMaterial = new MeshBasicMaterial({
      color: palette.ink,
      wireframe: true,
      transparent: true,
      opacity: 0.12,
      depthWrite: false,
    });
    const makeView = (name: string, color: string, x: number) => {
      const group = new Group();
      group.position.x = x;
      group.rotation.y = 0.5;
      const shape = creasedMesh(material);
      const wire = new Mesh(shape.mesh.geometry, wireMaterial);
      const ghost = new Mesh(new BufferGeometry(), ghostMaterial);
      group.add(shape.mesh, wire, ghost);
      const label = context.label(name, { color, tone: "strong" });
      label.position.set(x, 3.35, 0);
      scene.add(group, label);
      return { shape, wire, ghost };
    };
    const left = makeView("ラプラシアン平滑化", palette.coral, -1.55);
    const right = makeView("タウビン法", palette.sky, 1.55);
    const graph = hudGraph(context, {
      title: "体積（元の形 = 100%）",
      min: 50,
      max: 110,
      xMax: MAX_ITERATIONS,
      xLabel: "くり返しの回数",
      samples: MAX_ITERATIONS,
    });

    let made = "";
    let source = PRESETS["voxel"]?.() ?? { surface: denseBox(), grid: null };
    let sourceKey = "voxel";
    let plain: History = { shapes: [], volumes: [] };
    let taubin = plain;
    let shown = -1;
    let clock = 0;

    /** 形か λ が変わったら、すべての回数の形を計算し直す。 */
    const prepare = () => {
      const preset = String(params["preset"]);
      const keep = params["keep"] === true && preset === "box";
      const lambda = Number(params["lambda"]);
      const key = `${preset}|${lambda}|${keep}`;
      if (key === made) {
        return;
      }
      made = key;
      shown = -1;
      if (preset !== sourceKey) {
        sourceKey = preset;
        source = PRESETS[preset]?.() ?? source;
        clock = 0;
      }
      const { surface } = source;
      const links = linksOf(source, keep);
      // 押し戻す割合。細かさの境目 PASS_BAND の凸凹が、ちょうど元の大きさに戻るように決める
      const mu = 1 / (PASS_BAND - 1 / lambda);
      plain = smoothAll(surface, links, [lambda]);
      taubin = smoothAll(surface, links, [lambda, mu]);
      for (const { shape, wire, ghost } of [left, right]) {
        shape.reset(surface.triangles.length);
        wire.geometry = shape.mesh.geometry;
        ghost.geometry.dispose();
        ghost.geometry = new BufferGeometry();
        ghost.geometry.setAttribute(
          "position",
          new BufferAttribute(surface.positions, 3)
        );
        ghost.geometry.setIndex(new BufferAttribute(surface.triangles, 1));
      }
      graph.setSeries([
        { fn: volumeAt(plain), color: palette.coral },
        { fn: volumeAt(taubin), color: palette.sky },
      ]);
    };

    /** 最初はゆっくり、だんだん速く回数を増やし、最後まで行ったら少し待って戻る。 */
    const advanceCount = (dt: number) => {
      if (params["auto"] !== true) {
        return;
      }
      clock = (clock + dt) % 12;
      const t = clamp((clock - 0.7) / 9);
      context.setParam("iterations", Math.round(t * t * MAX_ITERATIONS));
    };

    const showShapes = (iterations: number) => {
      const { triangles } = source.surface;
      for (const [view, history] of [
        [left, plain],
        [right, taubin],
      ] as const) {
        const positions = history.shapes[iterations];
        if (positions) {
          view.shape.show({ positions, triangles });
        }
      }
      const volumes = [plain, taubin].map((history) =>
        (history.volumes[iterations] ?? 0).toFixed(1)
      );
      context.readout("くり返し", `${iterations} 回`);
      context.readout("体積（左 / 右）", `${volumes.join(" / ")}%`);
      graph.setMarker(iterations);
    };

    return {
      change(key) {
        if (key === "iterations") {
          context.setParam("auto", false);
        }
      },
      update({ dt }) {
        advanceCount(dt);
        prepare();
        const iterations = Number(params["iterations"]);
        if (iterations !== shown) {
          shown = iterations;
          showShapes(iterations);
        }
        for (const { wire, ghost } of [left, right]) {
          wire.visible = params["wire"] === true;
          ghost.visible = params["ghost"] === true;
        }
        context.caption(
          describe(
            String(params["preset"]),
            iterations,
            params["keep"] === true
          )
        );
      },
    };
  },
};
