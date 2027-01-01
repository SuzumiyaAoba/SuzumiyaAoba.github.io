import {
  BoxGeometry,
  CatmullRomCurve3,
  Color,
  ConeGeometry,
  CylinderGeometry,
  Group,
  Mesh,
  PerspectiveCamera,
  Vector3,
} from "three";
import { plantField } from "../../flora";
import {
  palette,
  polyline,
  rng,
  segments,
  smoothstep,
  standard,
  TAU,
} from "../../kit";
import { meadow } from "../../meadow";
import { ruins } from "../../ruins";
import { handle } from "../../widgets";
import type { DemoModule } from "../../types";

const SKY = new Color("#a9c1cf");
const RAIL_HEIGHT = 1.6;
const SAMPLES = 240;
const INSET_LAYER = 1;
/** 石像の胸の高さ（m）。レールのカメラが見つめる点。 */
const STATUE_CHEST = 1.7;
/** 通過点と、その札を球から見て置く向き（m）。札は輪の外側に置いて、線や隣の札と重ねない。 */
const WAYPOINTS = [
  { at: [-4, RAIL_HEIGHT, -2.2], label: [-0.4, 0.2, 0] },
  { at: [-0.6, RAIL_HEIGHT + 1.2, -3.8], label: [-0.4, 0.3, 0] },
  { at: [0.1, RAIL_HEIGHT + 1, -3.4], label: [0.4, 0.3, 0] },
  { at: [4.2, RAIL_HEIGHT + 0.2, -1.4], label: [0.4, 0.2, 0] },
  { at: [3.2, RAIL_HEIGHT + 1, 3.2], label: [0.4, 0, 0.1] },
  { at: [-2.8, RAIL_HEIGHT + 0.4, 3.6], label: [-0.4, 0, 0.1] },
] as const;
/** 草地の中心の x。右上の小窓の下まで地面が続くように、遺跡より右へずらす。 */
const MEADOW_X = 2.6;

const captions = {
  catmullrom:
    "一様：接線は前後の通過点を結ぶ向きで決まる。点の間隔が偏ると、詰まった側で行き過ぎやループができる。",
  centripetal:
    "求心：点どうしの距離の平方根でパラメータの間隔を決める。通過点を並べるだけで、すべてを通る滑らかな経路になる。",
  chordal:
    "弦長：点どうしの距離でパラメータの間隔を決める。長い区間が外へ膨らみやすい。",
} as const;

const curveTypeOf = (value: unknown): keyof typeof captions =>
  value === "catmullrom" || value === "chordal" ? value : "centripetal";

/** 草地の端に植える木と岩。レールの下と、手前の眺めは空けておく。 */
function woods() {
  const random = rng(5);
  const conifers = plantField("conifer", 12);
  const trees = plantField("broadleaf", 12);
  const rocks = plantField("rock", 8);
  for (const [x, z] of [
    [-5.9, -4.6],
    [-4.6, -5.2],
    [-3.2, -5.1],
    [-1.6, -5.3],
    [1.3, -5.2],
    [2.9, -5],
    [4.5, -5.2],
    [5.8, -4.6],
    [7.2, -5.2],
    [8.8, -4.9],
    [10.4, -5.1],
    [11.4, -3.8],
    [-6.2, -3],
    [-6.2, 0.4],
    [7.6, -3.2],
  ] as const) {
    const field = random() < 0.6 ? conifers : trees;
    field.plant(new Vector3(x, 0, z), 1.3 + random() * 0.9, random() * TAU);
  }
  for (const [x, z] of [
    [-5.4, 3.9],
    [6.4, 1.2],
    [9.2, -1.4],
    [0.6, 4.9],
  ] as const) {
    rocks.plant(new Vector3(x, 0, z), 0.3 + random() * 0.25, random() * TAU);
  }
  const fields = [conifers, trees, rocks];
  for (const field of fields) {
    field.commit();
  }
  return fields;
}

export const demo: DemoModule = {
  alt: "剣を掲げた石像の立つ遺跡の周りに通過点を置き、カトマル・ロム曲線で結んだカメラレール。カメラが曲線に沿って移動し、小窓にそのカメラの映像が表示される。曲線の種類を切り替えると、点の間隔が不均一な場所での膨らみ方が変わる。",
  studio: { floor: false },
  // 右上の小窓に通過点が隠れないよう、注視点を右へずらす。
  camera: { position: [2.4, 9.5, 9.5], target: [2.4, 0.6, 0] },
  controls: [
    {
      type: "select",
      key: "type",
      label: "パラメータ化",
      value: "centripetal",
      options: [
        { value: "catmullrom", label: "一様" },
        { value: "centripetal", label: "求心" },
        { value: "chordal", label: "弦長" },
      ],
      hint: "一様は点の間隔が偏ると行き過ぎやループが出ます。求心では、区間の中にループや尖りができません。",
    },
    {
      type: "select",
      key: "look",
      label: "カメラの向き",
      value: "center",
      options: [
        { value: "center", label: "石像を注視" },
        { value: "forward", label: "進行方向" },
      ],
    },
    {
      type: "range",
      key: "speed",
      label: "1 周の時間",
      min: 4,
      max: 20,
      step: 1,
      value: 10,
      format: (value) => `${value} 秒`,
    },
    { type: "toggle", key: "inset", label: "カメラの映像を表示", value: true },
  ],
  hint: "通過点（白い球）をドラッグして経路を変えられます。",
  setup(context) {
    const { scene, params, renderer, camera } = context;
    camera.layers.enable(INSET_LAYER);
    const ground = meadow(19, 11.8, (x, z) => {
      const reach = Math.hypot(x + MEADOW_X, z);
      return 1 - smoothstep(2.4, 3.3, reach);
    });
    ground.position.x = MEADOW_X;
    scene.add(ground, ruins(), ...woods());

    const waypoints = WAYPOINTS.map(({ at }) => new Vector3(...at));
    let railChanged = true;
    const markChanged = () => {
      railChanged = true;
    };
    for (const [index, point] of waypoints.entries()) {
      const item = handle(palette.ink, 0.12);
      item.position.copy(point);
      item.traverse((child) => child.layers.set(INSET_LAYER));
      scene.add(item);
      const label = context.label(`${index + 1}`);
      label.position.fromArray(WAYPOINTS[index]?.label ?? [0, 0.35, 0]);
      item.add(label);
      context.draggable(item, {
        clamp: (position) => {
          position.x = Math.max(-5.5, Math.min(5.5, position.x));
          position.z = Math.max(-5, Math.min(5, position.z));
        },
        onDrag: (position) => {
          point.copy(position);
          markChanged();
        },
      });
    }
    const curve = new CatmullRomCurve3(waypoints, true, "centripetal", 0.5);
    const rail = polyline([], palette.cyan, { width: 3 });
    const railShadow = polyline([], "#1b2a26", { width: 2, opacity: 0.45 });
    const stems = segments([], palette.ink, { width: 1.2, opacity: 0.4 });
    scene.add(rail, railShadow, stems);
    // レールは宙に浮いた設定上の線なので、小窓の映像には写さない
    for (const line of [rail, railShadow, stems]) {
      line.layers.set(INSET_LAYER);
    }
    const rebuildRail = () => {
      // three.js は弧長の表を使い回すので、形が変わったら作り直しを頼む。
      curve.updateArcLengths();
      const points = curve.getSpacedPoints(SAMPLES);
      rail.setPoints(points);
      railShadow.setPoints(
        points.map((point) => new Vector3(point.x, 0.02, point.z))
      );
      stems.setPoints(
        waypoints.flatMap((point) => [
          point.clone(),
          new Vector3(point.x, 0.02, point.z),
        ])
      );
    };

    // レールを走るカメラの模型（メインカメラにだけ見せる）。Object3D.lookAt は +Z を対象へ向ける。
    const dolly = new Group();
    const shell = standard("#e8e2d6", { roughness: 0.45 });
    const metal = standard("#4a4744", { metalness: 0.4, roughness: 0.4 });
    const body = new Mesh(new BoxGeometry(0.26, 0.3, 0.46), shell);
    const lens = new Mesh(new CylinderGeometry(0.12, 0.09, 0.2, 20), metal);
    lens.rotation.x = Math.PI / 2;
    lens.position.z = 0.32;
    // 上に載せた 2 つのフィルム缶
    const reels = [-0.13, 0.13].map((z) => {
      const reel = new Mesh(new CylinderGeometry(0.14, 0.14, 0.1, 20), metal);
      reel.rotation.z = Math.PI / 2;
      reel.position.set(0, 0.27, z);
      return reel;
    });
    const frustum = new Mesh(
      new ConeGeometry(0.45, 0.9, 4, 1, true),
      standard(palette.amber, { emissive: 0.4 })
    );
    frustum.material.transparent = true;
    frustum.material.opacity = 0.18;
    frustum.material.depthWrite = false;
    frustum.rotation.x = -Math.PI / 2;
    frustum.rotation.z = Math.PI / 4;
    frustum.position.z = 0.8;
    dolly.add(body, lens, ...reels, frustum);
    dolly.traverse((child) => child.layers.set(INSET_LAYER));
    scene.add(dolly);

    const railCamera = new PerspectiveCamera(55, 16 / 9, 0.05, 80);
    const insetFrame = document.createElement("div");
    insetFrame.className = "keyword-stage-inset";
    const insetTitle = document.createElement("span");
    insetTitle.className = "keyword-stage-label";
    insetTitle.textContent = "レールの映像";
    insetFrame.append(insetTitle);
    context.overlay(insetFrame);

    context.setRender(() => {
      const { x: width, y: height } = context.size;
      renderer.setScissorTest(false);
      renderer.setViewport(0, 0, width, height);
      renderer.render(scene, camera);
      if (params["inset"] !== true) {
        return;
      }
      const insetWidth = Math.round(width * 0.3);
      const insetHeight = Math.round((insetWidth * 9) / 16);
      const x = width - insetWidth - 12;
      const y = height - insetHeight - 12;
      railCamera.aspect = insetWidth / insetHeight;
      railCamera.updateProjectionMatrix();
      renderer.setScissorTest(true);
      renderer.setScissor(x, y, insetWidth, insetHeight);
      renderer.setViewport(x, y, insetWidth, insetHeight);
      // 小窓だけは、ゲームの画面らしく空を付けて描く
      const { background, fog } = scene;
      scene.background = SKY;
      scene.fog = null;
      renderer.render(scene, railCamera);
      scene.background = background;
      scene.fog = fog;
      renderer.setScissorTest(false);
      renderer.setViewport(0, 0, width, height);
    });

    const position = new Vector3();
    const tangent = new Vector3();
    const focus = new Vector3(0, STATUE_CHEST, 0);
    let progress = 0;

    return {
      update({ dt }) {
        const type = curveTypeOf(params["type"]);
        if (railChanged || curve.curveType !== type) {
          curve.curveType = type;
          railChanged = false;
          rebuildRail();
        }
        progress = (progress + dt / Number(params["speed"])) % 1;
        curve.getPointAt(progress, position);
        curve.getTangentAt(progress, tangent);
        dolly.position.copy(position);
        railCamera.position.copy(position);
        if (params["look"] === "center") {
          dolly.lookAt(focus);
          railCamera.lookAt(focus);
        } else {
          dolly.lookAt(position.clone().add(tangent));
          railCamera.lookAt(position.clone().add(tangent));
        }
        insetFrame.hidden = params["inset"] !== true;
        context.readout("通過点", `${waypoints.length} 個`);
        context.readout("曲線の長さ", `${curve.getLength().toFixed(1)} m`);
        context.caption(captions[type]);
      },
      dispose() {
        camera.layers.disable(INSET_LAYER);
      },
    };
  },
};
