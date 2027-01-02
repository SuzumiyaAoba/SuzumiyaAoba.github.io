import {
  Box3,
  DepthTexture,
  DirectionalLight,
  HemisphereLight,
  LessEqualCompare,
  LinearFilter,
  Mesh,
  PerspectiveCamera,
  PlaneGeometry,
  RedFormat,
  Scene,
  ShadowMaterial,
  Sphere,
  Vector3,
  WebGLRenderTarget,
} from "three";
import type { WebGLRenderer, Object3D, Texture } from "three";
import type {
  AudioModel,
  HeadphoneModel,
  AudioModelBuilder,
} from "@/shared/ui/audio/definitions/viewer";
import { withTolerance } from "./scene/curve-detail";
import { createViewerMeshBatches } from "./viewer-mesh-batches";
import { createViewerEnvironment } from "./viewer-environment";
import { createViewerGlass } from "./viewer-glass";
import { createViewerPrecision } from "./viewer-precision";

const shadowMapSize = 1024; // 画素
const nearestPlane = 0.5; // mm
// 画面の端へ向かう視線では、奥行きが距離より短くなる。その分の余裕を残す。
const nearPlaneShare = 0.7;

function isMesh(part: Object3D): part is Mesh {
  return part instanceof Mesh;
}

/**
 * three.js が PCFShadowMap 用に作るものと同じ、影の深度の描画面。
 * 色は読まれないので、RGBA の代わりに 1 成分だけを付けて GPU メモリーを節約する。
 */
function createShadowTarget(size: number) {
  const depthTexture = new DepthTexture(size, size);
  depthTexture.compareFunction = LessEqualCompare;
  depthTexture.minFilter = LinearFilter;
  depthTexture.magFilter = LinearFilter;
  return new WebGLRenderTarget(size, size, { format: RedFormat, depthTexture });
}

function configureModelShadows(group: Object3D) {
  group.traverse((part) => {
    if (!isMesh(part)) {
      return;
    }
    const materials = Array.isArray(part.material)
      ? part.material
      : [part.material];
    part.castShadow =
      part.userData["castShadow"] !== false &&
      materials.some(
        (material) => !material.transparent || material.alphaTest > 0
      );
    part.receiveShadow = true;
  });
}

/** 表示中の部品と照明。まとめ役のグループは除き、子を持つ部品は親だけを挙げる。 */
function drawnParts(part: Object3D): Object3D[] {
  if (!part.visible) {
    return [];
  }
  return part.type === "Group" || part.type === "Object3D"
    ? part.children.flatMap(drawnParts)
    : [part];
}

export function createViewerScene(
  renderer: WebGLRenderer,
  modelId: AudioModel,
  createModel: AudioModelBuilder,
  onChange?: () => void,
  sharedEnvironment?: Texture,
  /** 概観で使う形の許容誤差(mm)。0 なら常に最も細かい形を使う。 */
  tolerance = 0
) {
  const scene = new Scene();
  const environment = sharedEnvironment
    ? undefined
    : createViewerEnvironment(renderer);
  scene.environment = sharedEnvironment ?? environment?.texture ?? null;
  scene.environmentIntensity = 0.72;

  let initialized = false;
  const model = withTolerance(tolerance, () => createModel(refresh));
  const batches = createViewerMeshBatches(model.group);
  const precision = createViewerPrecision(
    model.group,
    batches,
    tolerance,
    redraw
  );
  const glass = createViewerGlass(scene, model.group);

  // 全製品を同じ撮影環境に置き、照明範囲だけを実寸に合わせる。
  const bounds = new Box3().setFromObject(model.group);
  const center = bounds.getCenter(new Vector3());
  const size = bounds.getSize(new Vector3());
  const span = Math.max(size.x, size.y, size.z, 50);
  scene.add(new HemisphereLight(0xff_ff_ff, 0x56_5b_66, 0.75));
  const key = new DirectionalLight(0xff_f9_f2, 2.7);
  key.position.copy(center).add(new Vector3(-span * 0.75, span * 2.6, span));
  key.target.position.copy(center);
  key.castShadow = true;
  // 視点を動かしても光源と模型は動かないため、影は内容変更時だけ再計算する。
  key.shadow.autoUpdate = false;
  key.shadow.mapSize.setScalar(shadowMapSize);
  key.shadow.map = createShadowTarget(shadowMapSize);
  const shadowExtent = bounds.getBoundingSphere(new Sphere()).radius * 1.08;
  key.shadow.camera.left = -shadowExtent;
  key.shadow.camera.right = shadowExtent;
  key.shadow.camera.top = shadowExtent;
  key.shadow.camera.bottom = -shadowExtent;
  key.shadow.camera.near = span * 0.2;
  key.shadow.camera.far = span * 4;
  key.shadow.camera.updateProjectionMatrix();
  key.shadow.normalBias = Math.max(0.008, span * 0.00012);
  key.shadow.bias = -0.00005;
  key.shadow.radius = 12;
  scene.add(key, key.target);

  const fill = new DirectionalLight(0xe4_ed_ff, 0.7);
  fill.position.copy(center).add(new Vector3(span, span * 0.4, span * 0.35));
  fill.target.position.copy(center);
  const rim = new DirectionalLight(0xec_f2_ff, 1.6);
  rim.position.copy(center).add(new Vector3(span * 0.3, span, -span));
  rim.target.position.copy(center);
  const underside = new DirectionalLight(0xe6_eb_f5, 0.4);
  underside.position.copy(center).add(new Vector3(0, -span, span * 0.3));
  underside.target.position.copy(center);
  scene.add(fill, fill.target, rim, rim.target, underside, underside.target);

  const floorGeometry = new PlaneGeometry(span * 5, span * 5);
  const floorMaterial = new ShadowMaterial({
    opacity: modelId === "system" ? 0.12 : 0.13,
  });
  const floor = new Mesh(floorGeometry, floorMaterial);
  floor.rotation.x = -Math.PI / 2;
  // 実寸の小さなイヤホンやケーブルでも床から浮いて見えないよう、
  // 模型の最下点に近づけつつ、面が重ならない隙間を残す。
  floor.position.set(
    center.x,
    bounds.min.y - Math.max(0.02, span * 0.0001),
    center.z
  );
  floor.receiveShadow = true;
  scene.add(floor);

  const fixtures = [...scene.children];
  const drawnBounds = new Box3();
  /** 模型と、その影が床に伸びる範囲。 */
  function measureBounds() {
    drawnBounds.setFromObject(model.group);
    const shadow = key.target.position.clone().sub(key.position);
    shadow.multiplyScalar((floor.position.y - drawnBounds.max.y) / shadow.y);
    shadow.y = 0;
    drawnBounds.union(drawnBounds.clone().translate(shadow));
  }

  /** 手前の面を模型へ寄せ、遠くから見ても接近した面の前後を描き分ける。 */
  function fitNearPlane(camera: PerspectiveCamera) {
    const distance = drawnBounds.distanceToPoint(camera.position);
    const near = Math.max(nearestPlane, distance * nearPlaneShare);
    if (near !== camera.near) {
      camera.near = near;
      camera.updateProjectionMatrix();
    }
  }

  /** 部品の顔ぶれが変わらない、形や模様だけの変更を画面と影に反映する。 */
  function redraw() {
    key.shadow.needsUpdate = true;
    onChange?.();
  }

  function refresh() {
    if (!initialized) {
      return;
    }
    configureModelShadows(model.group);
    batches.refresh();
    precision.refresh();
    // 結合済みの部品やグループを毎フレームたどらないよう、描く部品と照明だけを
    // 場面の直下に並べる。部品の親は替えない。
    scene.children = [...fixtures, ...drawnParts(model.group)];
    glass.refresh();
    measureBounds();
    redraw();
  }
  // 静的な模型・床・照明の行列を毎フレーム計算し直さない。
  scene.updateMatrixWorld(true);
  scene.matrixWorldAutoUpdate = false;
  initialized = true;
  refresh();
  // 影に含める部品はカメラのレイヤーで決まる。ガラス越しにしか見えない部品も
  // 対象にしつつ、本体を 1 つも描かないよう、遠くの何もない方向を向けておく。
  const shadowTrigger = new PerspectiveCamera(1, 1, 0.1, 1);
  shadowTrigger.layers.enableAll();
  shadowTrigger.position.setScalar(1e7);

  return {
    scene,
    refresh,
    redraw,
    prepareGlass: async (camera: PerspectiveCamera) => {
      await glass.prepare(renderer, camera);
    },
    render(camera: PerspectiveCamera) {
      if (key.shadow.needsUpdate) {
        renderer.render(scene, shadowTrigger);
      }
      glass.render(renderer, camera);
      renderer.render(scene, camera);
    },
    /** ほかの製品へ切り替えるときに、合間に進めている処理を止める。 */
    suspend() {
      precision.stop();
    },
    /** 視点に合う細かさの部品を選ぶ。材質も替わり、準備が要るときは true を返す。 */
    updateDetail(camera: PerspectiveCamera, viewportHeight: number) {
      fitNearPlane(camera);
      const changed = model.updateDetail?.(camera, viewportHeight) ?? false;
      if (changed) {
        refresh();
      }
      if (precision.update(camera, viewportHeight)) {
        key.shadow.needsUpdate = true;
      }
      return changed;
    },
    setHeadphones: async (selected: HeadphoneModel) => {
      if (model.setHeadphones) {
        await model.setHeadphones(selected);
        refresh();
      }
    },
    dispose() {
      initialized = false;
      glass.dispose();
      precision.dispose();
      batches.dispose();
      model.dispose();
      environment?.dispose();
      floorGeometry.dispose();
      floorMaterial.dispose();
      key.shadow.dispose();
    },
  };
}
