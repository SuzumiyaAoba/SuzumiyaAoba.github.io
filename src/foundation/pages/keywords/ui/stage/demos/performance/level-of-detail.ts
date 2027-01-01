import {
  Color,
  Frustum,
  Matrix4,
  Mesh,
  MeshStandardMaterial,
  PerspectiveCamera,
  TorusKnotGeometry,
  Vector3,
} from "three";
import { palette, rng } from "../../kit";
import { pictureInPicture } from "../../platformer-scene";
import type { DemoModule } from "../../types";
import { historyGraph } from "../../widgets";
import { leastIndex } from "../../numeric";

const LEVELS = [
  { tubular: 200, radial: 24, color: palette.lime, name: "LOD0" },
  { tubular: 80, radial: 10, color: palette.sky, name: "LOD1" },
  { tubular: 32, radial: 6, color: palette.amber, name: "LOD2" },
  { tubular: 12, radial: 3, color: palette.coral, name: "LOD3" },
] as const;
/** 画面の高さに対する物体の大きさの境目。これより小さくなったら次のレベルへ。 */
const THRESHOLDS = [0.2, 0.08, 0.035] as const;
/** 切り替えに必要な、境目を余分に越える割合。 */
const MARGIN = 0.15;
const ROWS = 24;
const COLUMNS = 7;
/** 物体の中心から、いちばん遠い頂点までの距離（m）。 */
const RADIUS = 0.83;
const PLAIN = "#c9c0b2";
/** 小窓で拡大する物体の、カメラからの距離の範囲と、その中心（m）。 */
const LENS_RANGE = { from: 22, middle: 32, to: 44 } as const;
const LENS_FOV = 20;
/** 小窓に映る高さの半分と、小窓の中央に来る高さ（m）。 */
const LENS_HALF_HEIGHT = 1;
const LENS_AIM_HEIGHT = 1;
const DEGREES = Math.PI / 180;

/**
 * 見かけの大きさから、使うレベルを選ぶ。
 * margin があるときは、境目をその割合だけ余分に越えるまで、今のレベルを保つ。
 */
function chooseLevel(size: number, current: number, margin: number) {
  const next = THRESHOLDS.filter((threshold) => size < threshold).length;
  if (next === current) {
    return current;
  }
  const isCoarser = next > current;
  const boundary = THRESHOLDS[isCoarser ? current : current - 1] ?? 0;
  const isClear = isCoarser
    ? size < boundary * (1 - margin)
    : size > boundary * (1 + margin);
  return isClear ? next : current;
}

const trianglesOf = ({ tubular, radial }: (typeof LEVELS)[number]) =>
  tubular * radial * 2;

const CAPTIONS = {
  on: "画面での大きさが境目より小さい物体を、粗い形に替える。小窓で拡大すると角ばっているが、元の大きさでは違いがほとんど分からない。",
  off: "遠くの小さな物体まで、いちばん細かい形で描く。小窓で見ると滑らかだが、画面ではその違いが見えず、三角形の数だけが増える。",
};

export const demo: DemoModule = {
  alt: "遠くの物体を、三角形の少ない形に切り替えて描く LOD のデモ。奥まで並んだ 168 個の結び目の形を、画面での大きさに応じて 4 段階の細かさで描き分け、段階ごとに色を付ける。カメラが前後に動くとレベルが切り替わる。小窓には奥の 1 個を望遠で拡大した映像を出し、粗い形になっていることを確かめられる。描いた三角形の数を、すべて細かい形で描いた場合と比べる。",
  camera: { position: [0, 3, 10], target: [0, 1, -6], fov: 50, orbit: false },
  studio: { fog: false, shadows: false },
  controls: [
    { type: "toggle", key: "lod", label: "LOD を使う", value: true },
    { type: "toggle", key: "tint", label: "レベルを色で表示", value: true },
    { type: "toggle", key: "wire", label: "三角形の辺を表示", value: false },
    {
      type: "range",
      key: "bias",
      label: "切り替えの境目（倍率）",
      min: 0.3,
      max: 3,
      step: 0.1,
      value: 1,
      hint: "大きいほど、近くでも粗い形になる",
      when: { key: "lod", is: [true] },
    },
    {
      type: "range",
      key: "shake",
      label: "カメラの細かいゆれ（m）",
      min: 0,
      max: 0.3,
      step: 0.05,
      value: 0.1,
    },
    {
      type: "toggle",
      key: "hysteresis",
      label: "境目に余裕を持たせる",
      value: true,
      when: { key: "lod", is: [true] },
    },
  ],
  legend: LEVELS.map((level) => ({
    color: level.color,
    label: `${level.name}（${trianglesOf(level).toLocaleString()} 三角形）`,
  })),
  setup(context) {
    const { scene, params, camera } = context;
    const geometries = LEVELS.map((level) =>
      context.track(
        new TorusKnotGeometry(0.45, 0.15, level.tubular, level.radial)
      )
    );
    const random = rng(3);
    const items = Array.from({ length: ROWS * COLUMNS }, (_, i) => {
      const material = new MeshStandardMaterial({
        roughness: 0.35,
        metalness: 0.1,
      });
      const mesh = new Mesh(geometries[0], material);
      mesh.position.set(
        ((i % COLUMNS) - (COLUMNS - 1) / 2) * 2.4,
        0.8,
        4 - Math.floor(i / COLUMNS) * 3
      );
      mesh.rotation.set(random() * 6, random() * 6, 0);
      scene.add(mesh);
      return { mesh, material, level: 0, spin: 0.3 + random() * 0.6 };
    });
    type Item = (typeof items)[number];
    /** 小窓に拡大して見せる物体。 */
    let target: Item | undefined;
    // カメラと同じ位置から、奥の 1 個を望遠で見る
    const lens = new PerspectiveCamera(LENS_FOV, 16 / 9, 0.1, 200);
    const inset = pictureInPicture(context, lens, {
      title: "",
      // 小窓には、拡大する 1 個だけを映す
      beforeInset: (isInset) => {
        for (const item of items) {
          item.mesh.visible = !isInset || item === target;
        }
      },
    });
    const graph = historyGraph(context, {
      title: "描いた三角形の数（万）",
      min: 0,
      max: 170,
      seconds: 12,
      series: [
        { color: palette.amber, label: "実際" },
        { color: palette.muted, dashed: true, label: "すべて LOD0" },
      ],
    });
    const plain = new Color(PLAIN);
    const levelColors = LEVELS.map((level) => new Color(level.color));
    const frustum = new Frustum();
    const projection = new Matrix4();
    /** レベルが切り替わった時刻。 */
    let switches: number[] = [];
    let settings = "";
    const aim = new Vector3();

    const moveCamera = (time: number) => {
      const shake = Number(params["shake"]);
      camera.position.set(
        Math.sin(time * 0.2) * 2,
        3 + Math.sin(time * 0.13) * 0.8,
        10 - (0.5 - Math.cos(time * 0.3) * 0.5) * 14
      );
      camera.position.x += Math.sin(time * 41) * shake * 0.5;
      camera.position.z += Math.sin(time * 53) * shake;
      camera.lookAt(camera.position.x * 0.5, 1, camera.position.z - 16);
      camera.updateMatrixWorld();
      projection.multiplyMatrices(
        camera.projectionMatrix,
        camera.matrixWorldInverse
      );
      frustum.setFromProjectionMatrix(projection);
    };
    const distanceOf = (item: Item) =>
      item.mesh.position.distanceTo(camera.position);

    /** 奥の物体に小窓のカメラを向ける。近づきすぎるまで、同じ物体を映し続ける。 */
    const aimLens = () => {
      const current = target ? distanceOf(target) : 0;
      if (!target || current < LENS_RANGE.from || current > LENS_RANGE.to) {
        const gapOf = (item: Item) =>
          Math.abs(distanceOf(item) - LENS_RANGE.middle);
        target = items[leastIndex(items.map(gapOf))];
      }
      if (!target) {
        return;
      }
      const distance = distanceOf(target);
      const lensSlope = Math.tan((LENS_FOV * DEGREES) / 2);
      lens.zoom = (lensSlope * distance) / LENS_HALF_HEIGHT;
      lens.position.copy(camera.position);
      // 小窓の題と重ならないよう、物体を中央より少し下に映す
      lens.lookAt(aim.copy(target.mesh.position).setY(LENS_AIM_HEIGHT));
      const mainSlope = Math.tan((camera.fov * DEGREES) / 2);
      const magnification = (mainSlope * lens.zoom) / lensSlope;
      const { name } = LEVELS[target.level] ?? LEVELS[0];
      inset.setTitle(`${magnification.toFixed(0)} 倍に拡大（${name}）`);
    };

    const updateItem = (item: Item, time: number) => {
      const useLod = params["lod"] === true;
      const margin = params["hysteresis"] === true ? MARGIN : 0;
      const slope = Math.tan((camera.fov * DEGREES) / 2);
      // 画面の高さに対する、包む球の直径の割合
      const size = RADIUS / (distanceOf(item) * slope);
      const level = useLod
        ? chooseLevel(size / Number(params["bias"]), item.level, margin)
        : 0;
      if (level !== item.level) {
        item.level = level;
        item.mesh.geometry = geometries[level] ?? item.mesh.geometry;
        switches.push(time);
      }
      const isTinted = params["tint"] === true;
      item.material.color.copy(
        isTinted ? (levelColors[level] ?? plain) : plain
      );
      item.material.wireframe = params["wire"] === true;
    };

    return {
      update({ time, dt }) {
        moveCamera(time);
        const counts = LEVELS.map(() => 0);
        for (const item of items) {
          item.mesh.rotation.y += dt * item.spin;
          updateItem(item, time);
          // 描画のときと同じ判定で、画面に入る物だけを数える
          item.mesh.updateMatrixWorld();
          if (frustum.intersectsObject(item.mesh)) {
            counts[item.level] = (counts[item.level] ?? 0) + 1;
          }
        }
        aimLens();
        const next = `${params["lod"]}|${params["bias"]}|${params["hysteresis"]}`;
        if (next !== settings) {
          // 設定を変えたことによる切り替えは、回数に入れない
          settings = next;
          switches = [];
        }
        switches = switches.filter((at) => at > time - 1);
        const shown = counts.reduce((sum, count) => sum + count, 0);
        const total = LEVELS.reduce(
          (sum, level, i) => sum + trianglesOf(level) * (counts[i] ?? 0),
          0
        );
        const full = trianglesOf(LEVELS[0]) * shown;
        graph.push([total / 10_000, full / 10_000], dt);
        context.readout("描いた三角形", total.toLocaleString());
        context.readout("すべて LOD0 なら", full.toLocaleString());
        context.readout("LOD0 / 1 / 2 / 3 の数", counts.join(" / "));
        context.readout("切り替え（直近 1 秒）", `${switches.length} 回`);
        context.caption(params["lod"] === true ? CAPTIONS.on : CAPTIONS.off);
      },
    };
  },
};
