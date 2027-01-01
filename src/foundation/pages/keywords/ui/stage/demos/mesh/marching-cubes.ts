import {
  BackSide,
  BufferAttribute,
  BufferGeometry,
  Color,
  Group,
  Mesh,
  MeshBasicMaterial,
  MeshStandardMaterial,
  Raycaster,
  SphereGeometry,
  Vector3,
} from "three";
import {
  boxEdges,
  clamp,
  marker,
  palette,
  pointCloud,
  segments,
  smoothstep,
  valueNoise3,
} from "../../kit";
import {
  CUBE_CORNERS,
  CUBE_EDGES,
  fillGrid,
  marchCubes,
  scalarGrid,
} from "../../marching";
import type { MarchedMesh, ScalarGrid } from "../../marching";
import type { DemoModule } from "../../types";
import { length3 } from "../../numeric";

/** 場を調べる範囲。y = 0 の床に置く。 */
const SIZE = new Vector3(5.2, 2.8, 3.6);
const MIN = new Vector3(-SIZE.x / 2, 0, -SIZE.z / 2);
/** 1 つのセルを見るときの、立方体の 1 辺と位置。 */
const CELL = 2.3;
const CELL_MIN = new Vector3(-CELL / 2, 0.55, -CELL / 2);
const DIG_RADIUS = 0.42;
/** 格子点を描くのは、横のマスがこの数以下のとき。細かいと点で埋まって見えなくなる。 */
const COARSE = 18;
const MAX_POINTS = 5000;

/** 掘った球の中心と半径。 */
type Hole = { center: Vector3; radius: number };

/** 最初に掘っておくトンネル。手前の面からまっすぐ入り、曲がって右の面へ抜ける。 */
const TUNNEL: Hole[] = Array.from({ length: 20 }, (_, index) => {
  const t = index / 19;
  const bend = 2 * t * (1 - t);
  return {
    center: new Vector3(
      -0.75 * (1 - t) ** 2 - 0.75 * bend + 2.9 * t ** 2,
      0.78 + 0.1 * t,
      2.1 * (1 - t) ** 2 + 0.1 * bend + 0.1 * t ** 2
    ),
    radius: 0.44,
  };
});

/** 3 次元のフラクタルノイズ（-1〜1）。 */
function noise3(x: number, y: number, z: number) {
  let sum = 0;
  let amplitude = 0.5;
  let frequency = 1;
  for (let octave = 0; octave < 4; octave++) {
    sum +=
      (valueNoise3(x * frequency, y * frequency, z * frequency) * 2 - 1) *
      amplitude;
    amplitude *= 0.5;
    frequency *= 2.03;
  }
  return sum;
}

/** 地形の値。地面より下ほど大きく、3 次元のノイズで張り出しや浮いた岩を作る。 */
const terrain = (x: number, y: number, z: number) =>
  (1.45 - y) * 0.9 + noise3(x * 0.55 + 7, y * 0.55, z * 0.55 + 3) * 1.5;

/** 横のマスの数から、立方体のマスの格子を作る。 */
function makeGrid(cells: number) {
  const spacing = SIZE.x / cells;
  return scalarGrid(
    cells + 1,
    Math.round(SIZE.y / spacing) + 1,
    Math.round(SIZE.z / spacing) + 1,
    [MIN.x, MIN.y, MIN.z],
    spacing
  );
}

/** 球の内側の値を下げて掘る。球の面までの距離を値にするので、ふちがなめらかになる。 */
function carve(
  { nx, ny, nz, values, origin, spacing }: ScalarGrid,
  hole: Hole
) {
  const { center, radius } = hole;
  for (let index = 0; index < values.length; index++) {
    const i = index % nx;
    const j = Math.floor(index / nx) % ny;
    const k = Math.floor(index / (nx * ny)) % nz;
    const dx = origin[0] + i * spacing - center.x;
    const dy = origin[1] + j * spacing - center.y;
    const dz = origin[2] + k * spacing - center.z;
    const gap = length3(dx, dy, dz);
    if (gap < radius * 1.7) {
      values[index] = Math.min(values[index] ?? 0, (gap - radius) * 1.4);
    }
  }
}

/** 高さマップで表した場合：いちばん上の地面より下を、すべて土で埋める。 */
function fillBelow(grid: ScalarGrid, iso: number) {
  const { nx, ny, nz, values, spacing } = grid;
  for (let column = 0; column < nx * nz; column++) {
    const base = (column % nx) + nx * ny * Math.floor(column / nx);
    let top = ny - 1;
    while (top > 0 && (values[base + nx * top] ?? 0) <= iso) {
      top--;
    }
    for (let j = 0; j < top; j++) {
      const index = base + nx * j;
      values[index] = Math.max(
        values[index] ?? 0,
        iso + (top - j) * spacing * 0.9
      );
    }
  }
}

/** 格子の外周を外側の値にして、切り口にも面を張る。内側の隣と打ち消す値にすると、面が平らになる。 */
function closeBorders(grid: ScalarGrid, iso: number) {
  const { nx, ny, nz, values } = grid;
  const at = (i: number, j: number, k: number) => i + nx * (j + ny * k);
  for (let k = 0; k < nz; k++) {
    for (let j = 0; j < ny; j++) {
      for (let i = 0; i < nx; i++) {
        const inner = at(
          clamp(i, 1, nx - 2),
          clamp(j, 1, ny - 2),
          clamp(k, 1, nz - 2)
        );
        const index = at(i, j, k);
        if (inner !== index) {
          const value = values[inner] ?? 0;
          values[index] = value > iso ? 2 * iso - value : value;
        }
      }
    }
  }
}

const GRASS = new Color("#7fa65a");
const ROCK = new Color("#a08466");
const DEEP = new Color("#6b5443");

/** 上を向いた面は草、切り立った面は岩、低い所ほど濃い土の色にする。 */
function terrainColors({ positions, normals }: MarchedMesh) {
  const colors = new Float32Array(positions.length);
  const color = new Color();
  for (let index = 0; index < positions.length; index += 3) {
    const height = (positions[index + 1] ?? 0) / SIZE.y;
    color
      .lerpColors(DEEP, ROCK, clamp(height * 2))
      .lerp(
        GRASS,
        smoothstep(0.55, 0.8, normals[index + 1] ?? 0) *
          smoothstep(0.32, 0.42, height)
      )
      .toArray(colors, index);
  }
  return colors;
}

/** 取り出した表面と、その三角形の辺。 */
function surfaceView(root: Group) {
  const front = new MeshStandardMaterial({
    roughness: 0.78,
    polygonOffset: true,
    polygonOffsetFactor: 1,
    polygonOffsetUnits: 1,
  });
  const mesh = new Mesh(new BufferGeometry(), front);
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  // 1 つのセルの三角形は裏からも見えるので、裏側を暗い色で描く。閉じた形では使わない
  const back = new Mesh(
    mesh.geometry,
    new MeshStandardMaterial({ color: "#5d4a3a", side: BackSide })
  );
  const wire = new Mesh(
    mesh.geometry,
    new MeshBasicMaterial({
      color: "#26221e",
      wireframe: true,
      transparent: true,
      opacity: 0.5,
    })
  );
  root.add(mesh, back, wire);
  const show = (result: MarchedMesh, colors: Float32Array | null) => {
    // 三角形の辺の表示は、頂点の数が変わると作り直しが要るので、形ごと差し替える
    mesh.geometry.dispose();
    const geometry = new BufferGeometry();
    geometry.setAttribute("position", new BufferAttribute(result.positions, 3));
    geometry.setAttribute("normal", new BufferAttribute(result.normals, 3));
    if (colors) {
      geometry.setAttribute("color", new BufferAttribute(colors, 3));
    }
    if (front.vertexColors !== (colors !== null)) {
      front.vertexColors = colors !== null;
      front.needsUpdate = true;
    }
    front.color.set(colors ? "#ffffff" : "#e2b36b");
    for (const part of [mesh, back, wire]) {
      part.geometry = geometry;
    }
  };
  return { mesh, back, wire, show };
}

/** 角の内側・外側から決まるケース番号と、値を持つ 1 つのセル。 */
function cellGrid(caseIndex: number, iso: number) {
  const grid = scalarGrid(2, 2, 2, [CELL_MIN.x, CELL_MIN.y, CELL_MIN.z], CELL);
  for (const [corner, [dx, dy, dz]] of CUBE_CORNERS.entries()) {
    const inside = (caseIndex & (1 << corner)) !== 0;
    // 補間の効果が見えるよう、値の大きさは角ごとに変える
    const spread = 0.3 + 0.6 * ((corner * 0.618) % 1);
    grid.values[dx + 2 * (dy + 2 * dz)] = iso + (inside ? spread : -spread);
  }
  return grid;
}

const binary = (caseIndex: number) => caseIndex.toString(2).padStart(8, "0");

/** 溶け合う球の中心。 */
const metaballs = (time: number) =>
  Array.from({ length: 6 }, (_, index) => {
    const phase = time * (0.32 + index * 0.06) + index * 2.1;
    return new Vector3(
      Math.sin(phase) * 1.75,
      SIZE.y / 2 + Math.sin(phase * 1.3 + index) * 0.62,
      Math.cos(phase * 0.8 + index * 1.4) * 0.95
    );
  });

/** 自動で見せるケース。三角形の少ないものから並べ、最後に、角が 1 つだけ外側の形を見せる。 */
const TOUR = [1, 3, 5, 15, 7, 35, 23, 39, 60, 90, 165, 254];

export const demo: DemoModule = {
  alt: "3 次元の格子の各点に数値を持たせ、数値がしきい値をまたぐ所に三角形を張って表面を取り出すマーチングキューブのデモ。トンネルの通った土の塊をクリックすると、そこが球の形に掘れる。高さマップで表した場合に切り替えると、トンネルが埋まる。1 つのセルの表示では、立方体の 8 つの角をクリックして内側と外側を入れ替え、張られる三角形の変化を見られる。",
  camera: { position: [4.9, 3.6, 5.6], target: [0, 1.05, 0], fov: 40 },
  controls: [
    {
      type: "select",
      key: "mode",
      label: "値の場",
      value: "terrain",
      options: [
        { value: "terrain", label: "掘れる地形" },
        { value: "metaballs", label: "溶け合う球" },
        { value: "cell", label: "1 つのセルを見る" },
      ],
    },
    {
      type: "range",
      key: "cells",
      label: "格子の細かさ（横のマスの数）",
      min: 6,
      max: 64,
      step: 1,
      value: 44,
      when: { key: "mode", is: ["terrain", "metaballs"] },
    },
    {
      type: "range",
      key: "iso",
      label: "しきい値",
      min: -0.6,
      max: 0.6,
      step: 0.02,
      value: 0,
      when: { key: "mode", is: ["terrain", "metaballs"] },
    },
    {
      type: "toggle",
      key: "interpolate",
      label: "辺の上の位置を補間する",
      value: true,
    },
    {
      type: "toggle",
      key: "heightmap",
      label: "高さマップで表した場合",
      value: false,
      when: { key: "mode", is: ["terrain"] },
    },
    { type: "toggle", key: "wire", label: "三角形の辺を表示", value: false },
    {
      type: "toggle",
      key: "points",
      label: "粗い格子で格子点を見る",
      value: false,
      when: { key: "mode", is: ["terrain", "metaballs"] },
    },
    {
      type: "button",
      key: "restore",
      label: "地形を元に戻す",
      when: { key: "mode", is: ["terrain"] },
    },
    {
      type: "toggle",
      key: "tour",
      label: "ケースを自動で切り替える",
      value: true,
      when: { key: "mode", is: ["cell"] },
    },
  ],
  legend: [
    {
      color: palette.amber,
      label: "しきい値より大きい格子点（内側）",
      when: [
        { key: "mode", is: ["cell"] },
        { key: "points", is: [true] },
      ],
    },
    {
      color: palette.coral,
      label: "辺の上に置いた頂点",
      when: [{ key: "mode", is: ["cell"] }],
    },
  ],
  hint: "「掘れる地形」では、クリックした所を掘れます。「1 つのセルを見る」では、角の球をクリックすると内と外が入れ替わります。",
  setup(context) {
    const { scene, params, camera, pointer } = context;
    const root = new Group();
    scene.add(root);
    const surface = surfaceView(root);
    const bounds = segments(
      boxEdges(MIN, MIN.clone().add(SIZE)),
      palette.muted,
      { width: 1.2, opacity: 0.35 }
    );
    const samples = pointCloud(MAX_POINTS, { size: 9, color: palette.amber });
    // 土の中の点も見えるようにする
    samples.shader.depthTest = false;
    const digCursor = new Mesh(
      new SphereGeometry(DIG_RADIUS, 32, 20),
      new MeshBasicMaterial({
        color: palette.ink,
        transparent: true,
        opacity: 0.14,
        depthWrite: false,
      })
    );
    const cellCursor = segments([], palette.ink, { width: 2 });
    cellCursor.material.depthTest = false;
    root.add(bounds, samples, digCursor, cellCursor);

    // 1 つのセル：角の球、辺の上の頂点、番号
    const cellGroup = new Group();
    scene.add(cellGroup);
    const cornerAt = (corner: number) => {
      const [dx = 0, dy = 0, dz = 0] = CUBE_CORNERS[corner] ?? [];
      return new Vector3(dx, dy, dz).multiplyScalar(CELL).add(CELL_MIN);
    };
    const corners = CUBE_CORNERS.map((_, corner) => {
      const ball = marker(palette.amber, 0.13);
      ball.castShadow = false;
      ball.position.copy(cornerAt(corner));
      const label = context.label(String(corner), { size: "sm" });
      label.position.copy(ball.position).y += 0.32;
      cellGroup.add(ball, label);
      return ball;
    });
    const edgeDots = CUBE_EDGES.map(() => {
      const ball = marker(palette.coral, 0.075);
      ball.castShadow = false;
      cellGroup.add(ball);
      return ball;
    });
    cellGroup.add(
      segments(
        boxEdges(CELL_MIN, CELL_MIN.clone().addScalar(CELL)),
        palette.muted,
        { width: 1.8 }
      )
    );

    let holes = [...TUNNEL];
    /** ノイズだけで作った地形。マスの数が変わったときに作り直す。 */
    let base = scalarGrid(2, 2, 2, [0, 0, 0], 1);
    let grid = base;
    let drawn = "";
    let caseIndex = 35;
    let caseAge = 0;
    let shownMode = "terrain";
    const raycaster = new Raycaster();

    /** 内側の格子点。 */
    const showSamples = (iso: number) => {
      const { nx, ny, values, origin, spacing } = grid;
      let count = 0;
      if (params["points"] === true && nx <= COARSE + 1) {
        for (const [index, value] of values.entries()) {
          if (value > iso && count < MAX_POINTS) {
            const place = [
              origin[0] + (index % nx) * spacing,
              origin[1] + (Math.floor(index / nx) % ny) * spacing,
              origin[2] + Math.floor(index / (nx * ny)) * spacing,
            ];
            samples.positions.set(place, count * 3);
            count++;
          }
        }
      }
      samples.geometry.setDrawRange(0, count);
      samples.commit();
    };

    const extract = (colored: boolean) => {
      const iso = Number(params["iso"]);
      const start = performance.now();
      const result = marchCubes(grid, iso, params["interpolate"] === true);
      const took = performance.now() - start;
      surface.show(result, colored ? terrainColors(result) : null);
      const cells = (grid.nx - 1) * (grid.ny - 1) * (grid.nz - 1);
      context.readout("三角形", result.triangles.toLocaleString());
      context.readout(
        "表面が通るセル",
        `${result.activeCells.toLocaleString()} / ${cells.toLocaleString()}`
      );
      context.readout("表面を作る時間", `${took.toFixed(1)} ms`);
      showSamples(iso);
    };

    const showTerrain = () => {
      const cells = Number(params["cells"]);
      const iso = Number(params["iso"]);
      const heightmap = params["heightmap"] === true;
      const key = [
        cells,
        iso,
        heightmap,
        params["interpolate"],
        params["points"],
        holes.length,
      ].join("|");
      if (key !== drawn) {
        drawn = key;
        if (base.nx !== cells + 1) {
          base = makeGrid(cells);
          fillGrid(base, terrain);
        }
        grid = { ...base, values: Float32Array.from(base.values) };
        for (const hole of holes) {
          carve(grid, hole);
        }
        if (heightmap) {
          fillBelow(grid, iso);
        }
        closeBorders(grid, iso);
        extract(true);
      }
      context.caption(
        heightmap
          ? "高さマップは、場所ごとに高さを 1 つしか持てない。いちばん上の地面より下は、すべて土で埋まる。"
          : "地面より下ほど大きい値を格子に持たせ、しきい値をまたぐ所に三角形を張った。クリックすると、値を下げて掘る。"
      );
    };

    const showMetaballs = (time: number) => {
      drawn = "";
      grid = makeGrid(Number(params["cells"]));
      const balls = metaballs(time);
      fillGrid(grid, (x, y, z) => {
        let sum = -1;
        for (const ball of balls) {
          const dx = x - ball.x;
          const dy = y - ball.y;
          const dz = z - ball.z;
          sum += 0.27 / (dx * dx + dy * dy + dz * dz + 1e-3);
        }
        return sum;
      });
      closeBorders(grid, Number(params["iso"]));
      extract(false);
      context.caption(
        "6 つの球が、近いほど大きい値を場に足す。合計がしきい値を超える所の表面を、毎フレーム作り直している。"
      );
    };

    const isInside = (corner: number) => (caseIndex & (1 << corner)) !== 0;

    /** 角の色、辺の上の頂点、ケース番号を更新する。 */
    const drawCell = () => {
      for (const [corner, ball] of corners.entries()) {
        const color = isInside(corner) ? palette.amber : "#6a655e";
        ball.material.color.set(color);
        ball.material.emissive.set(isInside(corner) ? color : "#000000");
      }
      const valueAt = (corner: number) => {
        const [dx = 0, dy = 0, dz = 0] = CUBE_CORNERS[corner] ?? [];
        return grid.values[dx + 2 * (dy + 2 * dz)] ?? 0;
      };
      for (const [edge, [a, b]] of CUBE_EDGES.entries()) {
        const dot = edgeDots[edge];
        if (dot) {
          const t = valueAt(a) / (valueAt(a) - valueAt(b));
          dot.visible = isInside(a) !== isInside(b);
          dot.position.lerpVectors(
            cornerAt(a),
            cornerAt(b),
            params["interpolate"] === true ? t : 0.5
          );
        }
      }
      context.readout("ケース番号", String(caseIndex));
      context.readout("2 進で書くと（角 7 〜 0）", binary(caseIndex));
    };

    const showCell = (dt: number) => {
      if (params["tour"] === true) {
        caseAge += dt;
        if (caseAge > 2.2) {
          caseAge = 0;
          caseIndex = TOUR[(TOUR.indexOf(caseIndex) + 1) % TOUR.length] ?? 1;
        }
      }
      const key = `${caseIndex}|${params["interpolate"]}`;
      if (key !== drawn) {
        drawn = key;
        grid = cellGrid(caseIndex, 0);
        surface.show(marchCubes(grid, 0, params["interpolate"] === true), null);
        drawCell();
      }
      context.caption(
        "角の球をクリックすると、内側（黄）と外側（灰）が入れ替わる。ケース番号で表を引き、三角形の張り方を決める。"
      );
    };

    const aim = () => {
      raycaster.setFromCamera(pointer.ndc, camera);
      return raycaster.intersectObject(surface.mesh)[0]?.point;
    };

    /** 掘る範囲と、指しているセルのケース番号を見せる。 */
    const showAim = () => {
      const point =
        params["mode"] === "terrain" && pointer.inside ? aim() : undefined;
      digCursor.visible = point !== undefined;
      cellCursor.visible = point !== undefined;
      if (!point) {
        context.readout("指しているセル", "");
        return;
      }
      digCursor.position.copy(point);
      const { nx, ny, nz, origin, spacing, values } = grid;
      const cell = [nx, ny, nz].map((count, axis) =>
        clamp(
          Math.floor(
            (point.getComponent(axis) - (origin[axis] ?? 0)) / spacing
          ),
          0,
          count - 2
        )
      );
      const [i = 0, j = 0, k = 0] = cell;
      let index = 0;
      for (const [corner, [dx, dy, dz]] of CUBE_CORNERS.entries()) {
        const value = values[i + dx + nx * (j + dy + ny * (k + dz))] ?? 0;
        if (value > Number(params["iso"])) {
          index |= 1 << corner;
        }
      }
      const low = new Vector3(i, j, k)
        .multiplyScalar(spacing)
        .add(new Vector3(...origin));
      cellCursor.setPoints(boxEdges(low, low.clone().addScalar(spacing)));
      context.readout("指しているセル", `ケース ${index}`);
    };

    const flipCorner = () => {
      raycaster.setFromCamera(pointer.ndc, camera);
      const reach = (ball: Mesh) =>
        raycaster.ray.distanceToPoint(ball.position);
      const [nearest] = corners.toSorted((a, b) => reach(a) - reach(b));
      if (nearest && reach(nearest) < 0.32) {
        context.setParam("tour", false);
        caseIndex ^= 1 << corners.indexOf(nearest);
      }
    };

    context.onPick(() => {
      const { mode } = params;
      if (mode === "cell") {
        flipCorner();
      }
      const point = mode === "terrain" ? aim() : undefined;
      if (point) {
        holes = [...holes, { center: point.clone(), radius: DIG_RADIUS }];
      }
    });

    /** 表示を切り替えたときに、視点と読み値を合わせる。 */
    const matchMode = (mode: string) => {
      const isCell = mode === "cell";
      cellGroup.visible = isCell;
      bounds.visible = !isCell;
      samples.visible = !isCell;
      surface.back.visible = isCell;
      surface.wire.visible = params["wire"] === true || isCell;
      if (mode === shownMode) {
        return;
      }
      shownMode = mode;
      drawn = "";
      if (isCell) {
        context.setView([2.7, 3, 5.2], [0, 1.75, 0]);
        for (const name of ["三角形", "表面が通るセル", "表面を作る時間"]) {
          context.readout(name, "");
        }
      } else {
        context.setView([4.9, 3.6, 5.6], [0, 1.05, 0]);
        for (const name of ["ケース番号", "2 進で書くと（角 7 〜 0）"]) {
          context.readout(name, "");
        }
      }
    };

    return {
      action() {
        holes = [];
      },
      change(key, value) {
        const cells = Number(params["cells"]);
        if (key === "points" && value === true && cells > COARSE) {
          context.setParam("cells", 14);
        }
        if (key === "cells" && cells > COARSE) {
          context.setParam("points", false);
        }
      },
      update({ time, dt }) {
        const mode = String(params["mode"]);
        matchMode(mode);
        if (mode === "cell") {
          showCell(dt);
        } else if (mode === "metaballs") {
          showMetaballs(time);
        } else {
          showTerrain();
        }
        showAim();
      },
    };
  },
};
