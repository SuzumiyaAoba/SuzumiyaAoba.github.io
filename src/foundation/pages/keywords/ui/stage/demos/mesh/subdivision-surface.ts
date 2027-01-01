import {
  BufferAttribute,
  BufferGeometry,
  LineBasicMaterial,
  LineSegments,
  Mesh,
  MeshStandardMaterial,
  Vector3,
} from "three";
import {
  applyStencil,
  gapToLimit,
  refine,
  smoothNormals,
} from "../../catmull-clark";
import type { PolyMesh, Stencil } from "../../catmull-clark";
import { cubeCage, dogCage, mugCage } from "../../control-cages";
import type { Cage } from "../../control-cages";
import { palette, segments } from "../../kit";
import type { DemoModule, Vec3 } from "../../types";
import { handle } from "../../widgets";

const MAX_LEVEL = 4;
/** 制御点の数の上限（いちばん多い犬に合わせる）。 */
const MAX_POINTS = 128;

type Shape = {
  make: () => Cage;
  color: string;
  view: { position: Vec3; target: Vec3 };
};

const SHAPES: Record<string, Shape> = {
  dog: {
    make: dogCage,
    color: "#d9a066",
    view: { position: [4.6, 3.1, 5.4], target: [0, 1.32, 0.25] },
  },
  mug: {
    make: mugCage,
    color: "#7fb2d9",
    view: { position: [2.5, 3.7, 4.9], target: [0.35, 1.05, 0] },
  },
  cube: {
    make: cubeCage,
    color: "#c9b08d",
    view: { position: [3.6, 3.6, 5.6], target: [0, 1.32, 0] },
  },
};

const toArray = (points: readonly Vector3[]) =>
  new Float32Array(points.flatMap((point) => point.toArray()));

/** 重なりを除いた、面の輪郭の辺。 */
function outlineIndex({ count, faces }: PolyMesh) {
  const seen = new Set<number>();
  const index: number[] = [];
  for (const face of faces) {
    for (const [corner, a] of face.entries()) {
      const b = face[(corner + 1) % face.length] ?? a;
      const key = Math.min(a, b) * count + Math.max(a, b);
      if (!seen.has(key)) {
        seen.add(key);
        index.push(a, b);
      }
    }
  }
  return index;
}

/** 面を、最初の頂点から扇形に三角形へ分ける。 */
const triangleIndex = ({ faces }: PolyMesh) =>
  faces.flatMap((face) =>
    face
      .slice(2)
      .flatMap((vertex, n) => [face[0] ?? 0, face[n + 1] ?? 0, vertex])
  );

/** 犬の制御点を少し動かす。しっぽを振り、首から上を上下させる。 */
function sway(cage: Cage, points: readonly Vector3[], time: number) {
  const moved = points.map((point) => point.clone());
  const { neck = [], head = [], tail = [] } = cage.parts;
  for (const vertex of tail) {
    const lift = (cage.points[vertex]?.y ?? 0) - 1.5;
    const point = moved[vertex];
    if (point) {
      point.x += Math.sin(time * 7) * 0.45 * lift;
    }
  }
  for (const [vertices, share] of [
    [neck, 0.35],
    [head, 1],
  ] as const) {
    for (const vertex of vertices) {
      const point = moved[vertex];
      if (point) {
        point.y += Math.sin(time * 1.7) * 0.07 * share;
        point.x += Math.sin(time * 0.9) * 0.16 * share;
      }
    }
  }
  return moved;
}

function describe(state: {
  shape: string;
  level: number;
  isPlain: boolean;
  crease: number;
}) {
  if (state.level === 0) {
    return "細分割する前の、角ばった形。白い線と黄の点が、これから形を操る制御メッシュになる。";
  }
  if (state.isPlain) {
    return "面を 4 つに分けるだけで点を動かさないと、面が増えても角ばったまま。丸くなるのは、点を平均の位置へ寄せるから。";
  }
  if (state.shape === "cube") {
    return "立方体の角が取れて、球に近い形になる。ただし球そのものではなく、半径に 3% ほどのむらが残る。";
  }
  if (state.shape === "mug" && state.crease > 0) {
    return state.crease < state.level
      ? "とがらせる規則は最初の数回だけにし、残りは丸める規則に戻した。縁に、幅の狭い丸みが付く。"
      : "口と底の縁では、辺に沿った隣とだけ平均する。縁の角が残り、ほかの所はなめらかになる。";
  }
  return "面を 4 つに分けながら、点をまわりの点の平均の位置へ寄せる。黄の点を動かすと、なめらかな面が付いてくる。";
}

export const demo: DemoModule = {
  alt: "少ない面でできた角ばった形（制御メッシュ）を、面を 4 つに分けながら丸めていくサブディビジョンサーフェスのデモ。角ばった犬の制御メッシュの中に、なめらかな犬の形ができている。制御メッシュの点をドラッグすると、なめらかな面も付いて変わる。マグカップでは、口と底の縁をとがらせる強さを選べる。白い線が制御メッシュ、黄の点が制御点。",
  camera: { position: [4.6, 3.1, 5.4], target: [0, 1.32, 0.25], fov: 34 },
  controls: [
    {
      type: "select",
      key: "shape",
      label: "制御メッシュ",
      value: "dog",
      options: [
        { value: "dog", label: "犬" },
        { value: "mug", label: "マグカップ" },
        { value: "cube", label: "立方体" },
      ],
    },
    {
      type: "range",
      key: "level",
      label: "細分割の回数",
      min: 0,
      max: MAX_LEVEL,
      step: 1,
      value: 3,
    },
    {
      type: "select",
      key: "method",
      label: "新しい点の置き方",
      value: "catmull",
      options: [
        { value: "catmull", label: "カトマル・クラーク（丸める）" },
        { value: "linear", label: "分けるだけ（丸めない）" },
      ],
    },
    {
      type: "range",
      key: "crease",
      label: "縁をとがらせる回数",
      min: 0,
      max: MAX_LEVEL,
      step: 1,
      value: 2,
      format: (value) => (value === 0 ? "なし" : `最初の ${value} 回`),
      when: { key: "shape", is: ["mug"] },
    },
    { type: "toggle", key: "cage", label: "制御メッシュを表示", value: true },
    { type: "toggle", key: "wire", label: "分割後の辺を表示", value: true },
    {
      type: "toggle",
      key: "sway",
      label: "制御点を少し揺らす",
      value: true,
      when: { key: "shape", is: ["dog"] },
    },
    { type: "button", key: "reset", label: "動かした点を元に戻す" },
  ],
  legend: [
    {
      color: palette.ink,
      label: "制御メッシュ",
      when: [{ key: "cage", is: [true] }],
    },
    {
      color: palette.amber,
      label: "制御点",
      when: [{ key: "cage", is: [true] }],
    },
  ],
  hint: "黄の点をドラッグすると、形が変わります。",
  setup(context) {
    const { scene, params } = context;
    const material = new MeshStandardMaterial({
      roughness: 0.7,
      polygonOffset: true,
      polygonOffsetFactor: 1,
      polygonOffsetUnits: 1,
    });
    const mesh = new Mesh(new BufferGeometry(), material);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    const wire = new LineSegments(
      new BufferGeometry(),
      new LineBasicMaterial({
        color: "#1b2230",
        transparent: true,
        opacity: 0.35,
      })
    );
    const cageLines = segments([], palette.ink, { width: 2, opacity: 0.75 });
    scene.add(mesh, wire, cageLines);
    for (const object of [mesh, wire]) {
      object.frustumCulled = false;
    }

    let cage: Cage = cubeCage();
    /** 利用者が動かしたあとの、制御点の位置。 */
    let points: Vector3[] = [];
    let shapeUsed = "";
    let made = "";
    let shown = "";
    let stencils: Stencil[] = [];
    let fine: PolyMesh = cage.mesh;
    /** 制御メッシュの辺の、両端の頂点番号。 */
    let cageOutline: number[] = [];
    let clock = 0;

    const pins = Array.from({ length: MAX_POINTS }, (_, index) => {
      const pin = handle(palette.amber, 0.045);
      pin.castShadow = false;
      scene.add(pin);
      context.draggable(pin, {
        normal: "view",
        onDrag: (position) => {
          context.setParam("sway", false);
          points[index]?.copy(position);
        },
      });
      return pin;
    });

    const matchShape = () => {
      const name = String(params["shape"]);
      const shape = SHAPES[name];
      if (name === shapeUsed || !shape) {
        return;
      }
      shapeUsed = name;
      cage = shape.make();
      points = cage.points.map((point) => point.clone());
      material.color.set(shape.color);
      context.setView(shape.view.position, shape.view.target);
    };

    /** 形か回数が変わったら、重みの表と面の並びを作り直す。 */
    const prepare = () => {
      const level = Number(params["level"]);
      const smooth = params["method"] === "catmull";
      const crease = Number(params["crease"]);
      const key = [shapeUsed, level, smooth, crease].join("|");
      if (key === made) {
        return;
      }
      made = key;
      shown = "";
      stencils = [];
      fine = cage.mesh;
      cageOutline = outlineIndex(cage.mesh);
      const counts = [fine.faces.length];
      for (let n = 0; n < level; n++) {
        const next = refine(fine, { smooth, useCreases: n < crease });
        stencils.push(next.stencil);
        fine = next.mesh;
        counts.push(fine.faces.length);
      }
      // 角ばった形は、面ごとの平らな陰影で見せる
      const isFlat = level === 0 || !smooth;
      if (material.flatShading !== isFlat) {
        material.flatShading = isFlat;
        material.needsUpdate = true;
      }
      const position = new BufferAttribute(new Float32Array(fine.count * 3), 3);
      mesh.geometry.dispose();
      mesh.geometry = new BufferGeometry();
      mesh.geometry.setAttribute("position", position);
      mesh.geometry.setAttribute(
        "normal",
        new BufferAttribute(new Float32Array(fine.count * 3), 3)
      );
      mesh.geometry.setIndex(triangleIndex(fine));
      wire.geometry.dispose();
      wire.geometry = new BufferGeometry();
      wire.geometry.setAttribute("position", position);
      wire.geometry.setIndex(outlineIndex(fine));
      context.readout("制御点", `${cage.points.length} 個`);
      context.readout(
        "面の数",
        counts.map((count) => count.toLocaleString()).join(" → ")
      );
    };

    /** 制御点の位置から、細分割後の位置を計算し直す。 */
    const place = (now: readonly Vector3[]) => {
      let positions = toArray(now);
      for (const stencil of stencils) {
        positions = applyStencil(stencil, positions);
      }
      const normals = new Float32Array(positions.length);
      smoothNormals(fine, positions, normals);
      for (const [name, values] of [
        ["position", positions],
        ["normal", normals],
      ] as const) {
        const attribute = mesh.geometry.getAttribute(name);
        attribute.array.set(values);
        attribute.needsUpdate = true;
      }
      cageLines.setPoints(
        cageOutline.map((vertex) => now[vertex] ?? new Vector3())
      );
      for (const [index, pin] of pins.entries()) {
        const point = now[index];
        if (point) {
          pin.position.copy(point);
        }
      }
      const isLimitKnown =
        stencils.length > 0 &&
        params["method"] === "catmull" &&
        (cage.mesh.creases.length === 0 || Number(params["crease"]) === 0);
      context.readout(
        "極限の曲面までの距離",
        isLimitKnown
          ? `${(gapToLimit(fine, positions) * 100).toFixed(1)} cm`
          : ""
      );
    };

    return {
      action() {
        points = cage.points.map((point) => point.clone());
        shown = "";
      },
      update({ dt }) {
        matchShape();
        prepare();
        const isSwaying = params["sway"] === true && shapeUsed === "dog";
        clock += isSwaying ? dt : 0;
        const now = isSwaying ? sway(cage, points, clock) : points;
        const key = now.map(({ x, y, z }) => `${x},${y},${z}`).join(";");
        if (key !== shown) {
          shown = key;
          place(now);
        }
        const showsCage = params["cage"] === true;
        cageLines.visible = showsCage;
        for (const [index, pin] of pins.entries()) {
          pin.visible = showsCage && index < points.length;
        }
        wire.visible = params["wire"] === true;
        context.caption(
          describe({
            shape: shapeUsed,
            level: Number(params["level"]),
            isPlain: params["method"] === "linear",
            crease: Number(params["crease"]),
          })
        );
      },
    };
  },
};
