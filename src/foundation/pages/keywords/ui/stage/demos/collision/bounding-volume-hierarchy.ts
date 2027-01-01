import {
  Box3,
  CatmullRomCurve3,
  Color,
  InstancedMesh,
  Matrix4,
  SphereGeometry,
  Vector3,
} from "three";
import { buildBvh } from "../../bvh";
import type { Bvh, BvhNode } from "../../bvh";
import {
  boxEdges,
  marker,
  palette,
  polyline,
  rng,
  segments,
  standard,
} from "../../kit";
import type { DemoContext, DemoModule, DemoParams } from "../../types";
import { hudCanvas } from "../../widgets";

const MIN_POWER = 6;
const MAX_POWER = 11;
const BASE_COUNT = 256;
const CLUSTERS = 7;
/** 平均の手間を求めるのに飛ばす光線の本数。 */
const SAMPLE_RAYS = 400;
const EMITTER = new Vector3(-6.2, 2.2, 2.6);
const BEAM_LENGTH = 17;
/** これより上の段の箱は大きく、線が目立ちすぎるので薄く描く。 */
const DEEP_LEVEL = 4;

type Sphere = { center: Vector3; radius: number };
type Trace = { opened: BvhNode[]; tested: Set<number> };

/** 光線と箱。入る距離を返す（当たらなければ Infinity）。 */
function rayBox(origin: Vector3, inverse: Vector3, box: Box3) {
  let enter = 0;
  let exit = Number.POSITIVE_INFINITY;
  for (const axis of ["x", "y", "z"] as const) {
    const t0 = (box.min[axis] - origin[axis]) * inverse[axis];
    const t1 = (box.max[axis] - origin[axis]) * inverse[axis];
    enter = Math.max(enter, Math.min(t0, t1));
    exit = Math.min(exit, Math.max(t0, t1));
  }
  return enter <= exit ? enter : Number.POSITIVE_INFINITY;
}

const toCenter = new Vector3();

/** 光線と球。当たる距離を返す（当たらなければ Infinity）。 */
function raySphere(origin: Vector3, direction: Vector3, sphere: Sphere) {
  toCenter.subVectors(sphere.center, origin);
  const along = toCenter.dot(direction);
  const inside =
    along * along - toCenter.lengthSq() + sphere.radius * sphere.radius;
  if (inside < 0) {
    return Number.POSITIVE_INFINITY;
  }
  const distance = along - Math.sqrt(inside);
  return distance > 0 ? distance : Number.POSITIVE_INFINITY;
}

/** 木をたどって、いちばん近い球を探す。trace を渡すと、開けた箱と調べた球を書き込む。 */
function castRay(
  tree: Bvh,
  spheres: readonly Sphere[],
  direction: Vector3,
  trace?: Trace
) {
  const inverse = new Vector3(
    1 / direction.x,
    1 / direction.y,
    1 / direction.z
  );
  const hit = {
    distance: Number.POSITIVE_INFINITY,
    index: -1,
    boxTests: 0,
    sphereTests: 0,
  };
  const testBox = (node: BvhNode) => {
    hit.boxTests++;
    return { node, enter: rayBox(EMITTER, inverse, node.box) };
  };
  const testSpheres = (indices: readonly number[]) => {
    for (const index of indices) {
      const sphere = spheres[index];
      hit.sphereTests++;
      trace?.tested.add(index);
      const distance = sphere
        ? raySphere(EMITTER, direction, sphere)
        : Number.POSITIVE_INFINITY;
      if (distance < hit.distance) {
        hit.distance = distance;
        hit.index = index;
      }
    }
  };
  const stack = [testBox(tree.root)];
  let next = stack.pop();
  while (next) {
    const { node, enter } = next;
    // 当たらなかった箱と、すでに見つかった当たりより遠い箱は開けない
    if (enter < hit.distance) {
      trace?.opened.push(node);
      if (node.children) {
        const [a, b] = node.children;
        // 遠い方を先に積み、近い方から取り出す
        stack.push(
          ...[testBox(a), testBox(b)].toSorted((p, q) => q.enter - p.enter)
        );
      } else {
        testSpheres(tree.order.slice(node.start, node.end));
      }
    }
    next = stack.pop();
  }
  return hit;
}

/** 7 つの塊に分かれた球。数を増やすときは、込み具合が変わらないように小さくする。 */
function scatterSpheres(count: number) {
  const random = rng(21);
  const spread = () => random() * 2 - 1;
  const clusters = Array.from(
    { length: CLUSTERS },
    () => new Vector3(spread() * 4.3, 0.9 + random() * 2.3, spread() * 2.7)
  );
  const scale = Math.cbrt(BASE_COUNT / count);
  const spheres = Array.from({ length: count }, (_, index): Sphere => {
    const cluster = clusters[index % CLUSTERS] ?? new Vector3();
    return {
      center: new Vector3(spread(), spread(), spread())
        .multiplyScalar(1.05)
        .add(cluster)
        .setY(Math.max(0.3, cluster.y + spread())),
      radius: (0.1 + random() * 0.16) * scale,
    };
  });
  return { clusters, spheres };
}

/** カーソルがないときに光線を向ける先。塊の中心を、発射口から見て端から順につなぐ。 */
function sweepPath(clusters: readonly Vector3[]) {
  const bearing = (point: Vector3) =>
    Math.atan2(point.z - EMITTER.z, point.x - EMITTER.x);
  return new CatmullRomCurve3(
    clusters.toSorted((a, b) => bearing(a) - bearing(b))
  );
}

/** 木の全体を薄く描き、光線が開けた枝だけを目立たせる図。 */
function treeFigure(context: DemoContext) {
  const { canvas, paint } = hudCanvas(context, {
    title: "木の中で調べた所（上が根、下が葉）",
    height: 216,
  });
  const still = document.createElement("canvas");
  still.width = canvas.width;
  still.height = canvas.height;
  const base = still.getContext("2d");
  let count = 1;
  let depth = 1;
  const x = (node: BvhNode) =>
    8 + ((node.start + node.end) / 2 / count) * (canvas.width - 16);
  const y = (level: number) => 10 + (level / depth) * (canvas.height - 20);
  const branch = (
    target: CanvasRenderingContext2D,
    parent: BvhNode,
    child: BvhNode
  ) => {
    target.moveTo(x(parent), y(parent.depth));
    target.lineTo(x(child), y(child.depth));
  };

  const setTree = (tree: Bvh) => {
    count = tree.order.length;
    ({ depth } = tree);
    if (!base) {
      return;
    }
    base.clearRect(0, 0, still.width, still.height);
    base.strokeStyle = "#4a4640";
    base.lineWidth = 1.5;
    base.beginPath();
    for (const node of tree.nodes) {
      for (const child of node.children ?? []) {
        branch(base, node, child);
      }
    }
    base.stroke();
  };

  /** 開けた葉を点で示す。当たった球の入った葉だけ、大きな赤い点にする。 */
  const drawLeaves = (
    target: CanvasRenderingContext2D,
    opened: readonly BvhNode[],
    hitAt: number
  ) => {
    for (const node of opened) {
      if (node.children) {
        continue;
      }
      const found = hitAt >= node.start && hitAt < node.end;
      target.fillStyle = found ? palette.coral : palette.sky;
      target.beginPath();
      target.arc(x(node), y(node.depth), found ? 7 : 5, 0, Math.PI * 2);
      target.fill();
    }
  };

  const draw = (opened: readonly BvhNode[], hitAt: number, level: number) => {
    if (!paint) {
      return;
    }
    paint.clearRect(0, 0, canvas.width, canvas.height);
    if (level >= 0) {
      paint.fillStyle = palette.violet;
      paint.globalAlpha = 0.35;
      paint.fillRect(0, y(level) - 5, canvas.width, 10);
      paint.globalAlpha = 1;
    }
    paint.drawImage(still, 0, 0);
    const shown = new Set(opened);
    paint.strokeStyle = palette.amber;
    paint.lineWidth = 3;
    paint.beginPath();
    for (const node of opened) {
      for (const child of node.children ?? []) {
        if (shown.has(child)) {
          branch(paint, node, child);
        }
      }
    }
    paint.stroke();
    drawLeaves(paint, opened, hitAt);
  };
  return { setTree, draw };
}

function describe(params: DemoParams, shown: number, found: boolean) {
  const level = Number(params["level"]);
  if (level >= 0 && shown === 0) {
    return `${level} 段目には箱がない。この木は、それより上の段で終わっている。`;
  }
  if (level >= 0) {
    return params["split"] === "sah"
      ? `${level} 段目の箱は ${shown} 個。光線の当たりにくい小さな箱になる位置で分けるので、中の球の数はまちまち。`
      : `${level} 段目の箱は ${shown} 個。1 段ごとに、いちばん長い軸で、球の数が半分ずつになるように分けている。`;
  }
  return found
    ? "光線の当たった箱だけを、近い方から開けて中を調べる。当たりが見つかったら、それより遠い箱は開けない。"
    : "どの球にも当たっていない。光線の当たった箱は残らず開けたが、それ以外の箱の中身は調べずに済んでいる。";
}

/** 節の箱の辺。 */
const edgesOf = (nodes: readonly BvhNode[]) =>
  nodes.flatMap(({ box }) => boxEdges(box.min, box.max));

export const demo: DemoModule = {
  alt: "たくさんの球を、箱の入れ子の木（BVH、包囲体階層）に入れて、光線の当たり判定の回数を減らすデモ。光線は根の箱から調べ、当たった箱だけを開けて中へ進むので、当たらなかった箱の中の球は調べずに済む。光線が開けた箱を黄色、調べた球を水色、いちばん近い当たりを赤で示し、添えた図で、木のどの枝をたどったかを見せる。球の数を増やしても、調べる回数は少ししか増えない。",
  camera: { position: [0.4, 8, 12.4], target: [0.4, 0.4, 0.2], fov: 40 },
  controls: [
    {
      type: "range",
      key: "power",
      label: "球の数",
      min: MIN_POWER,
      max: MAX_POWER,
      step: 1,
      value: 8,
      format: (value) => `${2 ** value} 個`,
    },
    {
      type: "select",
      key: "split",
      label: "箱の分け方",
      value: "median",
      options: [
        { value: "median", label: "数を半分ずつ（中央値）" },
        { value: "sah", label: "表面積で見積もる（SAH）" },
      ],
    },
    {
      type: "range",
      key: "level",
      label: "箱を表示する段",
      min: -1,
      max: 8,
      step: 1,
      value: -1,
      format: (value) => (value < 0 ? "なし" : `${value} 段目`),
    },
  ],
  legend: [
    { color: palette.coral, label: "光線と、いちばん近い当たり" },
    { color: palette.amber, label: "光線が開けた箱" },
    { color: palette.sky, label: "光線が調べた球" },
    { color: palette.violet, label: "選んだ段の箱" },
  ],
  hint: "光線は、カーソルのある方向へ飛びます。",
  setup(context) {
    const { scene, params } = context;
    const mesh = new InstancedMesh(
      new SphereGeometry(1, 14, 10),
      standard("#ffffff", { roughness: 0.5 }),
      2 ** MAX_POWER
    );
    mesh.castShadow = true;
    mesh.frustumCulled = false;
    const levelLines = segments([], palette.violet, { width: 1.6 });
    const shallowLines = segments([], palette.amber, {
      width: 1.2,
      opacity: 0.4,
    });
    const deepLines = segments([], palette.amber, { width: 2 });
    const beam = polyline([], palette.coral, { width: 3 });
    const emitter = marker(palette.coral, 0.13);
    emitter.position.copy(EMITTER);
    const spark = marker(palette.coral, 0.09);
    scene.add(mesh, levelLines, shallowLines, deepLines, beam, emitter, spark);
    const figure = treeFigure(context);

    const baseColor = new Color("#8a97ab");
    const testedColor = new Color(palette.sky);
    const hitColor = new Color(palette.coral);
    const matrix = new Matrix4();
    const path = sweepPath(scatterSpheres(BASE_COUNT).clusters);
    let spheres: Sphere[] = [];
    let tree = buildBvh([new Box3()]);

    const measure = () => {
      const random = rng(5);
      const target = new Vector3();
      const sum = { boxes: 0, spheres: 0 };
      for (let ray = 0; ray < SAMPLE_RAYS; ray++) {
        target.set(
          (random() * 2 - 1) * 5,
          0.3 + random() * 3.2,
          (random() * 2 - 1) * 3.4
        );
        const hit = castRay(tree, spheres, target.sub(EMITTER).normalize());
        sum.boxes += hit.boxTests / SAMPLE_RAYS;
        sum.spheres += hit.sphereTests / SAMPLE_RAYS;
      }
      return sum;
    };

    const rebuild = () => {
      const count = 2 ** Number(params["power"]);
      ({ spheres } = scatterSpheres(count));
      tree = buildBvh(
        spheres.map(({ center, radius }) =>
          new Box3().set(center, center).expandByScalar(radius)
        ),
        params["split"] === "sah" ? "sah" : "median"
      );
      const average = measure();
      for (const [index, { center, radius }] of spheres.entries()) {
        matrix.makeScale(radius, radius, radius).setPosition(center);
        mesh.setMatrixAt(index, matrix);
      }
      mesh.count = count;
      mesh.instanceMatrix.needsUpdate = true;
      figure.setTree(tree);
      context.readout(
        "木の段数と箱の数",
        `${tree.depth} 段・${tree.nodes.length} 個`
      );
      context.readout(
        `光線 ${SAMPLE_RAYS} 本の平均`,
        `箱 ${average.boxes.toFixed(1)} 回・球 ${average.spheres.toFixed(1)} 回`
      );
    };

    const showLevel = () => {
      const level = Number(params["level"]);
      const nodes = tree.nodes.filter((node) => node.depth === level);
      levelLines.setPoints(
        nodes.flatMap(({ box }) => boxEdges(box.min, box.max))
      );
      return nodes.length;
    };

    rebuild();
    let shownNodes = showLevel();
    const target = new Vector3();
    const direction = new Vector3();
    const plane = {
      normal: [0, 1, 0],
      origin: [0, 1.6, 0],
    } as const;

    return {
      update({ time }) {
        if (!context.pointerOnPlane(plane, target)) {
          path.getPoint(0.5 - 0.5 * Math.cos(time * 0.14 + 1), target);
        }
        direction.subVectors(target, EMITTER).normalize();
        const trace: Trace = { opened: [], tested: new Set() };
        const hit = castRay(tree, spheres, direction, trace);
        const found = hit.index >= 0;
        const end = EMITTER.clone().addScaledVector(
          direction,
          Math.min(BEAM_LENGTH, hit.distance)
        );
        beam.setPoints([EMITTER, end]);
        spark.visible = found;
        spark.position.copy(end);
        for (const index of spheres.keys()) {
          mesh.setColorAt(
            index,
            trace.tested.has(index) ? testedColor : baseColor
          );
        }
        if (found) {
          mesh.setColorAt(hit.index, hitColor);
        }
        if (mesh.instanceColor) {
          mesh.instanceColor.needsUpdate = true;
        }
        shallowLines.setPoints(
          edgesOf(trace.opened.filter((node) => node.depth < DEEP_LEVEL))
        );
        deepLines.setPoints(
          edgesOf(trace.opened.filter((node) => node.depth >= DEEP_LEVEL))
        );
        figure.draw(
          trace.opened,
          tree.order.indexOf(hit.index),
          Number(params["level"])
        );
        context.readout("この光線で調べた箱", `${hit.boxTests} 回`);
        context.readout(
          "この光線で調べた球",
          `${hit.sphereTests} 回（総当たりなら ${spheres.length} 回）`
        );
        context.caption(describe(params, shownNodes, found));
      },
      change(key) {
        if (key !== "level") {
          rebuild();
        }
        shownNodes = showLevel();
      },
      dispose() {
        mesh.dispose();
      },
    };
  },
};
