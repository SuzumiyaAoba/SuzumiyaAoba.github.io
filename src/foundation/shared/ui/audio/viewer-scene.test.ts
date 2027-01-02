import {
  BoxGeometry,
  Box3,
  DirectionalLight,
  Group,
  Layers,
  Mesh,
  MeshStandardMaterial,
  PerspectiveCamera,
  ShadowMaterial,
  Texture,
  WebGLRenderer,
} from "three";
import type * as Three from "three";
import { afterEach, beforeEach, expect, it, vi } from "vite-plus/test";
import type { AudioModelBuilder } from "@/shared/ui/audio/definitions/viewer";
import { createViewerScene } from "./viewer-scene";

const { disposeEnvironment, disposeRendered, draw } = vi.hoisted(() => ({
  disposeEnvironment: vi.fn<() => void>(),
  disposeRendered: vi.fn<() => void>(),
  draw: vi.fn<Three.WebGLRenderer["render"]>(),
}));
// oxlint-disable-next-line vitest/prefer-import-in-mock -- GPUを使わない部分モックとして必要なメソッドだけを実装する。
vi.mock("three", async (importOriginal) => {
  const actual = await importOriginal<typeof Three>();
  return {
    ...actual,
    WebGLRenderer: RendererStub,
    PMREMGenerator: function PMREMGenerator(this: unknown) {
      return {
        fromScene() {
          const rendered = new actual.WebGLRenderTarget(1, 1);
          rendered.addEventListener("dispose", disposeRendered);
          return rendered;
        },
        dispose() {},
      };
    },
  };
});

function RendererStub(this: unknown) {
  return {
    initRenderTarget(target: Three.WebGLRenderTarget) {
      target.addEventListener("dispose", disposeEnvironment);
    },
    copyTextureToTexture() {},
    getDrawingBufferSize: (size: Three.Vector2) => size.set(800, 600),
    render: draw,
  };
}

let resources: ReturnType<typeof createViewerScene> | undefined;
let modelChanged: (() => void) | undefined;
let group: Group;
let mesh: Mesh<BoxGeometry, MeshStandardMaterial>;
const onChange = vi.fn<() => void>();
const disposeModel = vi.fn<() => void>();

beforeEach(() => {
  vi.clearAllMocks();
  group = new Group();
  mesh = new Mesh(new BoxGeometry(20, 20, 20), new MeshStandardMaterial());
  group.add(mesh);
});

afterEach(() => {
  resources?.dispose();
  resources = undefined;
  mesh.geometry.dispose();
  mesh.material.dispose();
});

function createScene(setHeadphones?: (model: string) => void) {
  const builder: AudioModelBuilder = (notify) => {
    modelChanged = notify;
    // 同期の初期化通知も安全に受け付ける。
    notify?.();
    return {
      group,
      dispose: disposeModel,
      ...(setHeadphones ? { setHeadphones } : {}),
    };
  };
  resources = createViewerScene(
    new WebGLRenderer(),
    "system",
    builder,
    onChange
  );
  const light = resources.scene.children.find(
    (part) => part instanceof DirectionalLight && part.castShadow
  );
  if (!(light instanceof DirectionalLight)) {
    throw new Error("Shadow light is missing");
  }
  return { ...resources, light };
}

it("初回の影と行列を準備し、自動での再計算を止める", () => {
  const { scene, light } = createScene();
  expect(scene.environment).toBeInstanceOf(Texture);
  expect(scene.matrixWorldAutoUpdate).toBe(false);
  expect(light.shadow.autoUpdate).toBe(false);
  expect(light.shadow.needsUpdate).toBe(true);
  expect(mesh.castShadow).toBe(true);
  expect(mesh.receiveShadow).toBe(true);
});

it("床を模型の最下点の直下に置き、小さな機器でも接地した影を作る", () => {
  const { scene } = createScene();
  const floor = scene.children.find(
    (part) => part instanceof Mesh && part.material instanceof ShadowMaterial
  );
  if (!(floor instanceof Mesh)) {
    throw new Error("Shadow floor is missing.");
  }
  const bottom = new Box3().setFromObject(group).min.y;
  expect(floor.position.y).toBeLessThan(bottom);
  expect(bottom - floor.position.y).toBeLessThan(0.1);
});

it("モデルの変更通知で行列と影を更新し、再描画を要求する", () => {
  const { light } = createScene();
  light.shadow.needsUpdate = false;
  group.position.x = 120;
  mesh.position.x = 30;
  onChange.mockClear();
  modelChanged?.();
  expect(mesh.matrixWorld.elements[12]).toBe(150);
  expect(light.shadow.needsUpdate).toBe(true);
  expect(onChange).toHaveBeenCalledTimes(1);
});

it("遅延生成したヘッドホンにも影とワールド座標を設定する", async () => {
  const added = new Mesh(mesh.geometry, mesh.material);
  const { setHeadphones, light } = createScene(() => {
    added.position.x = 390;
    group.add(added);
  });
  light.shadow.needsUpdate = false;
  await setHeadphones("clear-mg-pro");
  expect(added.castShadow).toBe(true);
  expect(added.receiveShadow).toBe(true);
  expect(added.matrixWorld.elements[12]).toBe(390);
  expect(light.shadow.needsUpdate).toBe(true);
});

it("透過印刷は影を落とさず、アルファテストを使うメッシュは影を落とす", () => {
  const { refresh } = createScene();
  mesh.material.transparent = true;
  refresh();
  expect(mesh.castShadow).toBe(false);
  mesh.material.alphaTest = 0.5;
  refresh();
  expect(mesh.castShadow).toBe(true);
  mesh.userData["castShadow"] = false;
  refresh();
  expect(mesh.castShadow).toBe(false);
});

it("描く部品を場面の直下に並べ、部品の親は替えない", () => {
  const { scene } = createScene();
  expect(scene.children).not.toContain(group);
  const drawn = scene.children.filter(
    (part) => part instanceof Mesh && part.parent === group
  );
  expect(drawn).toHaveLength(1);
  expect(mesh.parent).toBe(group);
});

it("形や模様だけの変更では部品を調べ直さず、影と画面だけを描き直す", () => {
  const { scene, redraw, light } = createScene();
  const { children } = scene;
  light.shadow.needsUpdate = false;
  onChange.mockClear();
  redraw();
  expect(scene.children).toBe(children);
  expect(light.shadow.needsUpdate).toBe(true);
  expect(onChange).toHaveBeenCalledTimes(1);
});

it("影は中身が変わったときだけ描き、ガラス越しにしか見えない部品も影に含める", () => {
  const viewer = createScene();
  const camera = new PerspectiveCamera();
  viewer.render(camera);
  const cameras = draw.mock.calls.map(([, used]) => used);
  expect(cameras).toHaveLength(2);
  expect(cameras[1]).toBe(camera);
  const behindGlass = new Layers();
  behindGlass.set(1);
  expect(cameras[0]?.layers.test(behindGlass)).toBe(true);
  expect(camera.layers.test(behindGlass)).toBe(false);
  // three.js は、影を描き終えると印を下ろす。
  viewer.light.shadow.needsUpdate = false;
  viewer.render(camera);
  expect(draw).toHaveBeenCalledTimes(3);
});

it("離れて見るときは手前の面を模型へ寄せ、近づくと元へ戻す", () => {
  const viewer = createScene();
  const camera = new PerspectiveCamera(35, 1, 0.5, 5000);
  camera.position.set(0, 0, 1010);
  viewer.updateDetail(camera, 600);
  // 箱の正面から 1000 mm。画面の端で模型が欠けない余裕を残す。
  expect(camera.near).toBeCloseTo(700);
  camera.position.z = 10.2;
  viewer.updateDetail(camera, 600);
  expect(camera.near).toBe(0.5);
});

it("破棄後のモデル通知では描画を要求しない", () => {
  const scene = createScene();
  // 焼き込みに使った描画面は、色を写し取ったらすぐに手放す。
  expect(disposeRendered).toHaveBeenCalledTimes(1);
  expect(disposeEnvironment).not.toHaveBeenCalled();
  scene.dispose();
  resources = undefined;
  onChange.mockClear();
  modelChanged?.();
  expect(onChange).not.toHaveBeenCalled();
  expect(disposeModel).toHaveBeenCalledTimes(1);
  expect(disposeEnvironment).toHaveBeenCalledTimes(1);
});
