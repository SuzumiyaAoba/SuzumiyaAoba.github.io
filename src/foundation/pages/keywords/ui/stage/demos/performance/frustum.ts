import { BoxGeometry, Color, InstancedMesh, Matrix4, Mesh } from "three";
import type { Vector3 } from "three";
import { flatFrustum, floorArea } from "../../flat-frustum";
import { clamp, palette, rng, standard } from "../../kit";
import { pictureInPicture } from "../../platformer-scene";
import type { DemoContext, DemoModule } from "../../types";
import { HUD_FONT, handle, hudCanvas, shiftScene } from "../../widgets";

const COUNT = 700;
/** 物体を包む球の半径。 */
const RADIUS = 0.17;
const FAR = 15;
/** 深度バッファの横の画素数。 */
const PIXELS = 160;
const HALF_WIDTH = 9;
const HALF_DEPTH = 5.5;
const OUTSIDE = "#4a4540";

type Wall = { x0: number; z0: number; x1: number; z1: number };
const WALLS: readonly Wall[] = [
  { x0: -4, z0: -1, x1: -3.7, z1: 1.9 },
  { x0: -1.2, z0: -4.2, x1: 0.8, z1: -3.9 },
  { x0: 0.4, z0: 0.4, x1: 0.7, z1: 3.9 },
  { x0: 2.4, z0: -2.6, x1: 5, z1: -2.3 },
  { x0: -2.6, z0: 3.4, x1: -0.8, z1: 3.7 },
  { x0: 4.6, z0: 0.6, x1: 4.9, z1: 2.8 },
];

type Mode = "none" | "frustum" | "occlusion";
const modeOf = (value: unknown): Mode =>
  value === "none" || value === "frustum" ? value : "occlusion";

/** 点 from から向き (dx, dz) へ進む光線が壁に当たるまでの長さ。向きの長さを 1 とする。 */
function hitWall(
  from: { x: number; z: number },
  [dx, dz]: readonly [number, number],
  wall: Wall
) {
  const tx = [(wall.x0 - from.x) / dx, (wall.x1 - from.x) / dx];
  const tz = [(wall.z0 - from.z) / dz, (wall.z1 - from.z) / dz];
  const enter = Math.max(Math.min(...tx), Math.min(...tz));
  const leave = Math.min(Math.max(...tx), Math.max(...tz));
  return enter > 0 && enter <= leave ? enter : Number.POSITIVE_INFINITY;
}

const isInWall = ({ x, z }: { x: number; z: number }, margin: number) =>
  WALLS.some(
    (wall) =>
      x > wall.x0 - margin &&
      x < wall.x1 + margin &&
      z > wall.z0 - margin &&
      z < wall.z1 + margin
  );

type Dot = { u: number; depth: number; isDrawn: boolean };

/** 画面の左右を横軸、奥行きを縦軸に取り、壁の深度と物体の位置を重ねる図。 */
function depthPanel(context: DemoContext) {
  const { canvas, paint } = hudCanvas(context, {
    title: "深度バッファと物体の奥行き",
    height: 236,
  });
  const left = 50;
  const right = canvas.width - 6;
  const top = 8;
  const bottom = canvas.height - 34;
  const xOf = (u: number) => left + clamp(u) * (right - left);
  const yOf = (depth: number) => bottom - clamp(depth / FAR) * (bottom - top);
  return (depths: Float32Array, dots: readonly Dot[]) => {
    if (!paint) {
      return;
    }
    paint.clearRect(0, 0, canvas.width, canvas.height);
    const width = (right - left) / PIXELS;
    for (const [pixel, depth] of depths.entries()) {
      const x = left + pixel * width;
      paint.fillStyle = palette.violet;
      paint.globalAlpha = 0.24;
      paint.fillRect(x, top, width + 0.5, yOf(depth) - top);
      if (depth < FAR) {
        paint.globalAlpha = 1;
        paint.fillRect(x, yOf(depth) - 2, width + 0.5, 4);
      }
    }
    paint.globalAlpha = 1;
    for (const { u, depth, isDrawn } of dots) {
      paint.fillStyle = isDrawn ? palette.lime : palette.violet;
      paint.fillRect(xOf(u) - 2.5, yOf(depth) - 2.5, 5, 5);
    }
    paint.fillStyle = "#5f5a53";
    paint.fillRect(left, bottom, right - left, 2);
    paint.fillRect(left, top, 2, bottom - top);
    paint.fillStyle = palette.muted;
    paint.font = `19px ${HUD_FONT}`;
    paint.textAlign = "right";
    paint.fillText("奥", left - 10, top + 18);
    paint.fillText("手前", left - 8, bottom);
    paint.textAlign = "left";
    paint.fillText("画面の左", left, bottom + 26);
    paint.textAlign = "right";
    paint.fillText("右", right, bottom + 26);
  };
}

const CAPTIONS: Record<Mode, string> = {
  none: "カメラの後ろや横、壁の裏にある物まで、すべて描画に回す。映像に出ない物のためにも、頂点の計算や命令の準備の手間がかかる。",
  frustum:
    "見える範囲（青い三角形）の外にある物を、描く前に外す。包む球と面の位置を比べるだけで済むが、壁の裏の物は残る。",
  occlusion:
    "先に壁だけの深度を調べ、壁の裏に隠れる物（紫）も外す。描く数はさらに減るが、小窓の映像は変わらない。",
};

export const demo: DemoModule = {
  alt: "画面に映らない物体を、描く前に外すカリングのデモ。上から見た地図に、カメラの見える範囲と、700 個の物体、6 枚の壁がある。視錐台カリングは見える範囲の外にある物体を外し、遮蔽カリングは壁の裏に隠れた物体も外す。小窓のカメラの映像は、どの方法でも変わらない。深度バッファの図で、壁より奥にある物体が外されることが分かる。",
  camera: {
    position: [0, 16, 6],
    target: [0.3, 0, 0.2],
    fov: 42,
    orbit: false,
  },
  controls: [
    {
      type: "select",
      key: "mode",
      label: "カリング",
      value: "occlusion",
      options: [
        { value: "none", label: "なし（全部描く）" },
        { value: "frustum", label: "視錐台カリング" },
        { value: "occlusion", label: "視錐台 + 遮蔽カリング" },
      ],
    },
    {
      type: "range",
      key: "spin",
      label: "カメラを振る速さ",
      min: 0,
      max: 2,
      step: 0.1,
      value: 0.5,
    },
  ],
  legend: [
    { color: palette.lime, label: "描く物体" },
    {
      color: palette.violet,
      label: "壁に隠れて外した物体",
      when: [{ key: "mode", is: ["occlusion"] }],
    },
    {
      color: OUTSIDE,
      label: "見える範囲の外で外した物体",
      when: [{ key: "mode", is: ["frustum", "occlusion"] }],
    },
    { color: palette.sky, label: "カメラと、見える範囲" },
  ],
  hint: "カメラ（青い点）をドラッグで動かせます。",
  setup(context) {
    const { scene, params } = context;
    // 左上の小窓と右下の図を避けて、地図を寄せる
    shiftScene(context, {
      wide: { right: 0.1, down: -0.05, zoom: 0.88 },
      narrow: { right: 0, down: 0.12 },
    });
    const random = rng(2);
    const objects: { x: number; z: number; matrix: Matrix4 }[] = [];
    while (objects.length < COUNT) {
      const x = (random() * 2 - 1) * HALF_WIDTH;
      const z = (random() * 2 - 1) * HALF_DEPTH;
      const height = 0.7 + random() * 1.1;
      if (!isInWall({ x, z }, RADIUS)) {
        const matrix = new Matrix4()
          .makeScale(1, height, 1)
          .setPosition(x, 0, z);
        objects.push({ x, z, matrix });
      }
    }
    const geometry = new BoxGeometry(0.22, 0.34, 0.22).translate(0, 0.17, 0);
    const drawn = new InstancedMesh(
      geometry,
      standard(palette.lime, { roughness: 0.6 }),
      COUNT
    );
    const culled = new InstancedMesh(
      geometry,
      standard("#ffffff", { roughness: 0.7 }),
      COUNT
    );
    for (const mesh of [drawn, culled]) {
      mesh.frustumCulled = false;
      mesh.castShadow = true;
    }
    scene.add(drawn, culled);
    for (const wall of WALLS) {
      const mesh = new Mesh(
        new BoxGeometry(wall.x1 - wall.x0, 1.2, wall.z1 - wall.z0),
        standard("#a79d8f")
      );
      mesh.position.set((wall.x0 + wall.x1) / 2, 0.6, (wall.z0 + wall.z1) / 2);
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      scene.add(mesh);
    }

    const view = flatFrustum({ fov: 80, far: FAR, height: 0.75 });
    // 壁の裏になる範囲。画素ごとに、壁から奥の面までの四角形を敷く
    const hiddenArea = floorArea(PIXELS * 2, {
      color: palette.violet,
      opacity: 0.2,
      height: 0.015,
    });
    const eye = handle(palette.sky, 0.24);
    eye.position.set(-7.6, 0.4, 0);
    const lastEye = eye.position.clone();
    context.draggable(eye, {
      clamp: (position: Vector3) => {
        position.x = clamp(position.x, -HALF_WIDTH, HALF_WIDTH);
        position.z = clamp(position.z, -HALF_DEPTH, HALF_DEPTH);
        // 壁の中には入れず、直前の位置にとどめる
        if (isInWall(position, 0.3)) {
          position.copy(lastEye);
        }
        lastEye.copy(position);
      },
    });
    scene.add(view.area, hiddenArea, eye);
    pictureInPicture(context, view.camera, {
      title: "カメラの映像",
      beforeInset: (inset) => {
        // 映像には、描くと決めた物体だけを出す
        culled.visible = !inset;
        eye.visible = !inset;
        view.area.visible = !inset;
        hiddenArea.visible = !inset && modeOf(params["mode"]) === "occlusion";
      },
    });
    const drawPanel = depthPanel(context);
    const violet = new Color(palette.violet);
    const outside = new Color(OUTSIDE);
    const depths = new Float32Array(PIXELS);
    let phase = 0;

    /** 壁だけを描いて、画素ごとにいちばん手前の深度を求める。 */
    const renderDepth = () => {
      const { x, z } = eye.position;
      for (let pixel = 0; pixel < PIXELS; pixel++) {
        const [px, pz] = view.pointAt((pixel + 0.5) / PIXELS, 1);
        const direction = [px - x, pz - z] as const;
        depths[pixel] = Math.min(
          FAR,
          ...WALLS.map((wall) => hitWall({ x, z }, direction, wall))
        );
      }
      for (const [pixel, depth] of depths.entries()) {
        const near = [pixel, pixel + 1].map((edge) =>
          view.pointAt(edge / PIXELS, depth)
        );
        const far = [pixel, pixel + 1].map((edge) =>
          view.pointAt(edge / PIXELS, FAR)
        );
        const [a = [0, 0], b = [0, 0]] = near;
        const [c = [0, 0], d = [0, 0]] = far;
        hiddenArea.setTriangle(pixel * 2, [a, b, c]);
        hiddenArea.setTriangle(pixel * 2 + 1, [b, d, c]);
      }
      hiddenArea.commit();
    };
    /**
     * 物体の横幅が占める画素のどこを見ても、壁のほうが手前にあるか。
     * 見える範囲のふちや、カメラのすぐ後ろにあって、どの画素にもかからない物は、隠れているとは言えない。
     */
    const isBehindWalls = (depth: number, side: number) => {
      const from = view.screenX(depth, side - RADIUS) * PIXELS;
      const to = view.screenX(depth, side + RADIUS) * PIXELS;
      const first = Math.max(0, Math.floor(from));
      const last = Math.min(PIXELS - 1, Math.floor(to));
      if (first > last) {
        return false;
      }
      for (let pixel = first; pixel <= last; pixel++) {
        if ((depths[pixel] ?? FAR) > depth - RADIUS) {
          return false;
        }
      }
      return true;
    };

    return {
      update({ dt }) {
        phase += dt * Number(params["spin"]);
        const { x, z } = eye.position;
        // 地図の中央を向いた状態から、左右に首を振る
        const yaw = Math.atan2(0.3 - x, -z) + Math.sin(phase) * 0.7;
        view.place(x, z, yaw);
        renderDepth();
        const mode = modeOf(params["mode"]);
        const dots: Dot[] = [];
        let hidden = 0;
        let outsideCount = 0;
        let drawnCount = 0;
        const cull = (matrix: Matrix4, color: Color) => {
          const slot = hidden + outsideCount;
          culled.setMatrixAt(slot, matrix);
          culled.setColorAt(slot, color);
        };
        for (const object of objects) {
          const { depth, side } = view.locate(object.x, object.z);
          const isInView = view.contains(object.x, object.z, RADIUS);
          const isHidden =
            mode === "occlusion" && isInView && isBehindWalls(depth, side);
          // カメラにかかっていて中心が後ろにある物は、奥行きの図には表せない
          if (isInView && depth > 0) {
            const u = view.screenX(depth, side);
            dots.push({ u, depth, isDrawn: !isHidden });
          }
          if (mode !== "none" && !isInView) {
            cull(object.matrix, outside);
            outsideCount++;
          } else if (isHidden) {
            cull(object.matrix, violet);
            hidden++;
          } else {
            drawn.setMatrixAt(drawnCount, object.matrix);
            drawnCount++;
          }
        }
        drawn.count = drawnCount;
        culled.count = hidden + outsideCount;
        drawn.instanceMatrix.needsUpdate = true;
        culled.instanceMatrix.needsUpdate = true;
        if (culled.instanceColor) {
          culled.instanceColor.needsUpdate = true;
        }
        drawPanel(depths, dots);
        context.readout("描く物体", `${drawnCount} / ${COUNT}`);
        context.readout("見える範囲の外", `${outsideCount}`);
        context.readout("壁に隠れる", `${hidden}`);
        context.caption(CAPTIONS[mode]);
      },
      dispose() {
        drawn.dispose();
        culled.dispose();
      },
    };
  },
};
