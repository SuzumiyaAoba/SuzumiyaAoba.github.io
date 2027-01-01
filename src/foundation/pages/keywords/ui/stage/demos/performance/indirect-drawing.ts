import { ConeGeometry, InstancedMesh, Matrix4 } from "three";
import type { BufferGeometry, ColorRepresentation } from "three";
import { tablePanel } from "../../diagram";
import { flatFrustum } from "../../flat-frustum";
import { TAU, fixedStep, marker, palette, rng, standard } from "../../kit";
import { pictureInPicture } from "../../platformer-scene";
import type { DemoContext, DemoModule } from "../../types";
import { HUD_FONT, hudCanvas, shiftScene } from "../../widgets";

const COUNT = 2000;
const FIELD_RADIUS = 13;
const FAR = 11;
/** 物体を包む球の半径。 */
const RADIUS = 0.3;
const FRAME = 1 / 60;
const MAX_LATENCY = 6;
const OUTSIDE = "#4a4540";

type Field = { name: string; meaning: string };
const FIELDS: readonly Field[] = [
  { name: "indexCount", meaning: "1 個の形の番号の数" },
  { name: "instanceCount", meaning: "描く個数" },
  { name: "firstIndex", meaning: "番号の読み始め" },
  { name: "baseVertex", meaning: "頂点番号に足す値" },
  { name: "firstInstance", meaning: "個体番号の始まり" },
];
const INSTANCE_COUNT = 1;

type Paint = CanvasRenderingContext2D;
type Box = { x: number; y: number; width: number; text: string; color: string };
/** 図の、今のフレームの幅。前のフレームより広く取る。 */
const NOW_WIDTH = 132;

const drawLink = (
  to: Paint,
  from: readonly [number, number],
  goal: readonly [number, number]
) => {
  to.strokeStyle = palette.ink;
  to.lineWidth = 2.5;
  to.beginPath();
  to.moveTo(...from);
  to.lineTo(...goal);
  to.stroke();
};

/** 数えてから描くまでに、数がどこを通るかを、フレームの並びで示す図。 */
function flowPanel(context: DemoContext) {
  const { canvas, paint } = hudCanvas(context, {
    title: "数が描画に届くまで",
    height: 176,
    rem: 17,
  });
  const lanes = { cpu: 38, gpu: 104 } as const;
  const boxHeight = 40;
  const left = 62;
  const pitch = (canvas.width - left - NOW_WIDTH - 4) / MAX_LATENCY;

  const drawBox = (to: Paint, { x, y, width, text, color }: Box) => {
    to.fillStyle = color;
    to.fillRect(x, y, width, boxHeight);
    to.fillStyle = palette.background;
    to.font = `17px ${HUD_FONT}`;
    to.textAlign = "center";
    to.fillText(text, x + width / 2, y + boxHeight / 2 + 1);
  };
  return (latency: number) => {
    if (!paint) {
      return;
    }
    paint.clearRect(0, 0, canvas.width, canvas.height);
    paint.textBaseline = "middle";
    // 右端が今のフレームで、左へ行くほど古い
    const nowX = left + MAX_LATENCY * pitch;
    for (let column = 0; column <= MAX_LATENCY; column++) {
      const isNow = column === MAX_LATENCY;
      paint.fillStyle = isNow ? "#3a3733" : "#23201d";
      const width = isNow ? NOW_WIDTH : pitch - 3;
      paint.fillRect(left + column * pitch, 26, width, 124);
    }
    paint.font = `17px ${HUD_FONT}`;
    paint.fillStyle = palette.muted;
    paint.textAlign = "left";
    paint.fillText("CPU", 4, lanes.cpu + boxHeight / 2);
    paint.fillText("GPU", 4, lanes.gpu + boxHeight / 2);
    paint.textAlign = "center";
    paint.fillText("このフレーム", nowX + NOW_WIDTH / 2, 12);

    const half = NOW_WIDTH / 2 - 5;
    const drawX = nowX + NOW_WIDTH / 2 + 2;
    const count = {
      x: latency === 0 ? nowX + 3 : nowX - latency * pitch + 2,
      width: latency === 0 ? half : pitch - 7,
    };
    const middle = lanes.gpu + boxHeight / 2;
    drawBox(paint, {
      ...count,
      y: lanes.gpu,
      text: "数える",
      color: palette.sky,
    });
    drawBox(paint, {
      x: drawX,
      y: lanes.gpu,
      width: half,
      text: "描く",
      color: palette.lime,
    });
    drawBox(paint, {
      x: drawX,
      y: lanes.cpu,
      width: half,
      text: "命令",
      color: palette.muted,
    });
    drawLink(
      paint,
      [drawX + half / 2, lanes.cpu + boxHeight],
      [drawX + half / 2, lanes.gpu]
    );
    // 数は、遅れがなければ GPU の中で描画へ渡り、あれば CPU の命令を通る
    drawLink(
      paint,
      [count.x + count.width, middle],
      latency === 0 ? [drawX, middle] : [drawX, lanes.cpu + boxHeight / 2]
    );
  };
}

/** 番号の列で指定した物体だけを描く、同じ形の集まり。 */
function objectGroup(
  geometry: BufferGeometry,
  color: ColorRepresentation,
  matrices: readonly Matrix4[],
  emissive: number
) {
  const mesh = new InstancedMesh(
    geometry,
    standard(color, { roughness: 0.7, emissive }),
    COUNT
  );
  mesh.frustumCulled = false;
  const show = (ids: readonly number[]) => {
    for (const [slot, id] of ids.entries()) {
      const matrix = matrices[id];
      if (matrix) {
        mesh.setMatrixAt(slot, matrix);
      }
    }
    mesh.count = ids.length;
    mesh.instanceMatrix.needsUpdate = true;
  };
  return Object.assign(mesh, { show });
}

export const demo: DemoModule = {
  alt: "描く物体の数を GPU が決める、インダイレクト描画のデモ。上から見た地図の中心にゲームのカメラがあり、見える範囲の物体だけを描く。見える物体の数を CPU が読み戻してから命令を出すと、数フレーム前の結果で描くことになり、カメラを回した先で描き漏れが出る。GPU が引数のバッファに数を書き、同じフレームで描く方法では、描き漏れが出ない。小窓にカメラの映像、図に引数の値と、数が描画に届くまでの流れを示す。",
  camera: { position: [0, 25, 12], target: [0, 0, 0], fov: 50, orbit: false },
  studio: { fog: false },
  controls: [
    {
      type: "select",
      key: "mode",
      label: "描く数の決め方",
      value: "readback",
      options: [
        { value: "readback", label: "CPU が数を読み戻してから描く" },
        { value: "indirect", label: "インダイレクト描画（GPU が数を書く）" },
      ],
    },
    {
      type: "range",
      key: "latency",
      label: "読み戻しの遅れ（フレーム）",
      min: 1,
      max: MAX_LATENCY,
      step: 1,
      value: 3,
      when: { key: "mode", is: ["readback"] },
    },
    {
      type: "range",
      key: "spin",
      label: "カメラを回す速さ",
      min: 0,
      max: 3,
      step: 0.1,
      value: 1.4,
    },
  ],
  legend: [
    { color: palette.lime, label: "描いた物体" },
    { color: palette.coral, label: "見えるのに描き漏れた物体" },
    { color: palette.amber, label: "もう見えないのに描いた物体" },
    { color: palette.sky, label: "カメラと、見える範囲" },
  ],
  setup(context) {
    const { scene, params } = context;
    // 左上の小窓と右下の図を避けて、地図を寄せる
    shiftScene(context, {
      wide: { right: 0.01, down: -0.05, zoom: 0.92 },
      narrow: { right: 0.08, down: 0.03 },
    });
    const random = rng(6);
    const spots = Array.from({ length: COUNT }, () => {
      const radius = Math.sqrt(0.004 + random() * 0.996) * FIELD_RADIUS;
      const angle = random() * TAU;
      return { x: Math.cos(angle) * radius, z: Math.sin(angle) * radius };
    });
    const matrices = spots.map(({ x, z }) => {
      const size = 0.75 + random() * 0.6;
      return new Matrix4().makeScale(size, size, size).setPosition(x, 0, z);
    });
    const geometry = new ConeGeometry(0.22, 0.7, 6).translate(0, 0.35, 0);
    const indexCount = geometry.index?.count ?? 0;
    const drawn = objectGroup(geometry, palette.lime, matrices, 0.15);
    const missed = objectGroup(geometry, palette.coral, matrices, 0.4);
    const wasted = objectGroup(geometry, palette.amber, matrices, 0.2);
    const rest = objectGroup(geometry, OUTSIDE, matrices, 0);
    const view = flatFrustum({ fov: 70, far: FAR, height: 1 });
    const eye = marker(palette.sky, 0.26);
    eye.position.y = 0.4;
    scene.add(drawn, missed, wasted, rest, view.area, eye);
    pictureInPicture(context, view.camera, {
      title: "ゲームのカメラの映像",
      beforeInset: (inset) => {
        rest.visible = !inset;
        eye.visible = !inset;
        view.area.visible = !inset;
      },
    });
    const table = tablePanel(context, {
      title: "描画命令の引数",
      width: 300,
      rem: 17,
      rows: FIELDS.length,
      columns: [
        { title: "名前", x: 6 },
        { title: "値", x: 160, anchor: "end" },
        { title: "意味", x: 178 },
      ],
    });
    const drawFlow = flowPanel(context);

    let yaw = 0;
    /** 選別の結果。先頭がいちばん古く、末尾がこのフレーム。 */
    const history: number[][] = [];
    const steps = fixedStep(FRAME);

    /** 本来は GPU のコンピュートシェーダーで行う、見える物体の選別。 */
    const collect = () => {
      view.place(0, 0, yaw);
      const visible: number[] = [];
      for (const [id, { x, z }] of spots.entries()) {
        if (view.contains(x, z, RADIUS)) {
          visible.push(id);
        }
      }
      history.push(visible);
      while (history.length > MAX_LATENCY + 1) {
        history.shift();
      }
    };
    collect();

    return {
      update({ dt }) {
        steps(dt, () => {
          yaw += FRAME * Number(params["spin"]);
          collect();
        });
        const isIndirect = params["mode"] === "indirect";
        const latency = isIndirect ? 0 : Number(params["latency"]);
        const visible = history.at(-1) ?? [];
        const used = history.at(-1 - latency) ?? visible;
        const visibleSet = new Set(visible);
        const usedSet = new Set(used);
        const missedIds = visible.filter((id) => !usedSet.has(id));
        const wastedIds = used.filter((id) => !visibleSet.has(id));
        drawn.show(used.filter((id) => visibleSet.has(id)));
        missed.show(missedIds);
        wasted.show(wastedIds);
        rest.show(
          [...spots.keys()].filter(
            (id) => !(visibleSet.has(id) || usedSet.has(id))
          )
        );

        const values = [indexCount, used.length, 0, 0, 0];
        table.paint(
          FIELDS.map(({ name, meaning }, index) => ({
            cells: [name, `${values[index] ?? 0}`, meaning],
            color: index === INSTANCE_COUNT ? palette.lime : palette.muted,
            glow: index === INSTANCE_COUNT ? 0.5 : 0,
          }))
        );
        drawFlow(latency);
        context.readout("見える物体", `${visible.length}`);
        context.readout("描いた物体", `${used.length}`);
        context.readout(
          "描き漏れ / むだ",
          `${missedIds.length} / ${wastedIds.length}`
        );
        context.caption(
          isIndirect
            ? "GPU が数えた個数（instanceCount）を引数のバッファに書き、同じフレームの描画命令がそれを読む。CPU は数を知らないまま命令を出す。"
            : `CPU が個数を読み戻すと、使えるのは ${latency} フレーム前の結果になる。回した先に入ってきた物体は、まだ描かれない（赤）。`
        );
      },
      dispose() {
        for (const mesh of [drawn, missed, wasted, rest]) {
          mesh.dispose();
        }
      },
    };
  },
};
