import {
  AmbientLight,
  BoxGeometry,
  Group,
  InstancedMesh,
  Mesh,
  MeshPhysicalMaterial,
  MeshStandardMaterial,
  PerspectiveCamera,
  Scene,
  SphereGeometry,
  Texture,
  Vector4,
  WebGLRenderer as RendererStub,
} from "three";
import type * as Three from "three";
import { afterEach, beforeEach, expect, it, vi } from "vite-plus/test";
import {
  sealedGlass,
  showOnlyThroughGlass,
  showThroughGlass,
} from "./scene/glass-visibility";
import { applySurfaceFinish } from "./scene/surface-finish";
import { rewriteShader } from "./scene/test-fixtures";
import { createViewerGlass } from "./viewer-glass";

const state = vi.hoisted(() => ({
  target: null as Three.WebGLRenderTarget | null,
  clear: { color: 0x12_34_56, alpha: 0.25 },
  drawn: [] as {
    scene: Three.Object3D;
    camera: Three.Camera;
    target: Three.WebGLRenderTarget | null;
    clear: { color: number; alpha: number };
  }[],
}));
const drawSize = { width: 1600, height: 1000 };

// oxlint-disable-next-line vitest/prefer-import-in-mock -- GPUを使わない部分モックとして必要なメソッドだけを実装する。
vi.mock("three", async (importOriginal) => {
  const actual = await importOriginal<typeof Three>();
  const record = (scene: Three.Object3D, camera: Three.Camera) => {
    state.drawn.push({
      scene,
      camera,
      target: state.target,
      clear: state.clear,
    });
  };
  return {
    ...actual,
    WebGLRenderer: function WebGLRenderer(this: unknown) {
      return {
        getRenderTarget: () => state.target,
        setRenderTarget(target: Three.WebGLRenderTarget | null) {
          state.target = target;
        },
        getClearAlpha: () => state.clear.alpha,
        getClearColor: (color: Three.Color) => color.set(state.clear.color),
        setClearColor(color: Three.ColorRepresentation, alpha: number) {
          state.clear = { color: new actual.Color(color).getHex(), alpha };
        },
        getDrawingBufferSize: (size: Three.Vector2) =>
          size.set(drawSize.width, drawSize.height),
        render: record,
        async compileAsync(scene: Three.Object3D, camera: Three.Camera) {
          record(scene, camera);
          await Promise.resolve();
          return scene;
        },
      };
    },
  };
});

let scene: Scene;
let root: Group;
let glass: ReturnType<typeof createViewerGlass>;
const renderer = new RendererStub();
const camera = new PerspectiveCamera(35, 1.6, 0.5, 5000);
camera.position.z = 400;

beforeEach(() => {
  state.target = null;
  state.clear = { color: 0x12_34_56, alpha: 0.25 };
  state.drawn.length = 0;
  root = new Group();
  scene = new Scene();
  scene.environment = new Texture();
  scene.add(new AmbientLight(), root);
  glass = createViewerGlass(scene, root);
});
afterEach(() => glass.dispose());

/** ガラスの窓と、その奥の部品を持つ機器。 */
function device(name: string, material = glassMaterial()) {
  const group = new Group();
  group.userData["audioStaticRoot"] = true;
  const pane = new Mesh(new BoxGeometry(20, 10, 1), material);
  pane.position.z = 20;
  const solids = ["front", "inside", "back"].map((part) => {
    const mesh = new Mesh(new SphereGeometry(4), new MeshStandardMaterial());
    mesh.name = `${name} ${part}`;
    return mesh;
  });
  group.add(pane, ...solids);
  root.add(group);
  return { group, pane, solids, material };
}

function glassMaterial() {
  return new MeshPhysicalMaterial({ transmission: 1, thickness: 0.5 });
}

function draw() {
  root.updateMatrixWorld(true);
  glass.refresh();
  glass.render(renderer, camera);
}

function copiesIn(index: number) {
  return (state.drawn[index]?.scene.children ?? []).filter(isMesh);
}

function isMesh(part: Three.Object3D): part is Mesh {
  return part instanceof Mesh;
}

it("機器の不透明な部品だけを、元の位置のままガラスの背後に描く", () => {
  const { group, solids } = device("amplifier");
  group.position.set(30, -20, 5);
  group.rotation.y = 0.4;
  const label = new Mesh(
    new BoxGeometry(),
    new MeshStandardMaterial({ transparent: true })
  );
  group.add(label);
  draw();
  expect(state.drawn).toHaveLength(1);
  const copies = copiesIn(0);
  expect(copies.map(({ name }) => name)).toStrictEqual(
    solids.map(({ name }) => name)
  );
  for (const [index, copy] of copies.entries()) {
    const solid = solids[index];
    expect(copy.matrixWorld.equals(solid?.matrixWorld ?? copy.matrix)).toBe(
      true
    );
    expect(copy.geometry).toBe(solid?.geometry);
    // 画面と出力の色空間が違うので、材質は複製を使う。
    expect(copy.material).not.toBe(solid?.material);
  }
  const [drawn] = state.drawn;
  expect(drawn?.scene.children.some((part) => "isLight" in part)).toBe(true);
  expect(drawn?.scene instanceof Scene && drawn.scene.environment).toBe(
    scene.environment
  );
  expect(solids.every((solid) => solid.parent === group)).toBe(true);
});

it("印のある機器では印の付いた部品だけを描き、画面に描かない部品も背後には写す", () => {
  const { solids } = device("amplifier");
  const [front, inside] = solids;
  if (!front || !inside) {
    throw new Error("Missing parts.");
  }
  showThroughGlass(front);
  showOnlyThroughGlass(inside);
  draw();
  const copies = copiesIn(0);
  expect(copies.map(({ name }) => name)).toStrictEqual([
    "amplifier front",
    "amplifier inside",
  ]);
  const [drawn] = state.drawn;
  expect(copies.every((copy) => copy.layers.test(camera.layers))).toBe(true);
  expect(drawn?.camera.layers.mask).toBe(camera.layers.mask);
  expect(front.layers.test(camera.layers)).toBe(true);
  expect(inside.layers.test(camera.layers)).toBe(false);
});

it("機器ごとに背後の画像を分け、ほかの機器の部品は写さない", () => {
  device("amplifier").group.position.x = -40;
  device("player").group.position.x = 40;
  draw();
  expect(state.drawn).toHaveLength(2);
  expect(state.drawn[0]?.target).not.toBe(state.drawn[1]?.target);
  for (const [index, name] of ["amplifier", "player"].entries()) {
    expect(copiesIn(index)).toHaveLength(3);
    expect(copiesIn(index).every((copy) => copy.name.startsWith(name))).toBe(
      true
    );
  }
});

it("ガラスの写る範囲だけを描き、描画先と背景を元へ戻す", () => {
  const { pane, material } = device("amplifier");
  draw();
  const [drawn] = state.drawn;
  const { target } = drawn ?? {};
  expect(target?.width).toBeLessThan(drawSize.width / 2);
  expect(target?.height).toBeLessThan(drawSize.height / 2);
  expect(drawn?.clear).toStrictEqual({ color: 0xff_ff_ff, alpha: 0.5 });
  expect(state.target).toBeNull();
  expect(state.clear).toStrictEqual({ color: 0x12_34_56, alpha: 0.25 });
  // 窓は画面の中央にあるので、切り出す範囲も中央を含む。
  const region = regionOf(material);
  expect(region.x).toBeLessThan(0.5);
  expect(region.x + region.z).toBeGreaterThan(0.5);
  expect(region.y).toBeLessThan(0.5);
  expect(region.y + region.w).toBeGreaterThan(0.5);
  // 画面の外へ出た窓のためには描かない。
  state.drawn.length = 0;
  pane.position.x = 1000;
  draw();
  expect(state.drawn).toHaveLength(0);
});

it("カメラのすぐ前に窓があるときは、画面全体を描く", () => {
  const { group, material } = device("amplifier");
  group.position.z = 380;
  draw();
  expect(regionOf(material).toArray()).toStrictEqual([0, 0, 1, 1]);
});

it("奥のふさがった窓では、部品を描かない所を筐体に近い色で塗る", () => {
  device("amplifier", sealedGlass(glassMaterial(), 0x20_20_20));
  draw();
  expect(state.drawn[0]?.clear).toStrictEqual({ color: 0x20_20_20, alpha: 1 });
});

it("部品の形が替わると、次の描画から背後の画像にも使う", () => {
  const { solids } = device("amplifier");
  draw();
  const [solid] = solids;
  if (!solid) {
    throw new Error("Missing parts.");
  }
  solid.geometry = new SphereGeometry(4, 64, 32);
  glass.render(renderer, camera);
  expect(copiesIn(1)[0]?.geometry).toBe(solid.geometry);
});

it("同じ形を並べた部品の置き場所は、複製せずに元の部品と共有する", () => {
  const { group } = device("amplifier");
  const screws = new InstancedMesh(
    new SphereGeometry(1),
    new MeshStandardMaterial(),
    3
  );
  group.add(screws);
  draw();
  const copy = copiesIn(0).find((part) => part instanceof InstancedMesh);
  expect(copy?.count).toBe(3);
  expect(copy?.instanceMatrix).toBe(screws.instanceMatrix);
  screws.dispose();
});

it("複製した材質でも、微細加工の質感とシェーダーの見分けを保つ", () => {
  const { solids } = device("amplifier");
  const finished = applySurfaceFinish(new MeshStandardMaterial());
  for (const solid of solids) {
    solid.material = finished;
  }
  draw();
  const [copy, another] = copiesIn(0);
  if (!(copy?.material instanceof MeshStandardMaterial)) {
    throw new Error("Missing copied material.");
  }
  expect(another?.material).toBe(copy.material);
  expect(copy.material.customProgramCacheKey()).toBe(
    finished.customProgramCacheKey()
  );
  expect(rewriteShader(copy.material).fragmentShader).toContain(
    "audioSurfaceNoise"
  );
});

it("three.js の透過処理を止め、切り出した画像を読む式に差し替える", () => {
  const { material } = device("amplifier");
  draw();
  expect(material.transmission).toBe(0);
  expect(material.defines).toHaveProperty("USE_TRANSMISSION");
  const { fragmentShader, uniforms } = rewriteShader(material);
  expect(uniforms["transmission"]?.value).toBe(1);
  expect(uniforms["thickness"]?.value).toBe(0.5);
  expect(uniforms["transmissionSamplerMap"]?.value).toBe(
    state.drawn[0]?.target?.texture
  );
  expect(fragmentShader).not.toContain("#include <transmission_pars_fragment>");
  expect(fragmentShader).toContain("uniform vec4 audioGlassRegion;");
  expect(fragmentShader).toContain(
    "( fragCoord.xy - audioGlassRegion.xy ) / audioGlassRegion.zw"
  );
});

it("最初の描画の前に、背後の部品のシェーダーを同じ描画先で用意する", async () => {
  device("amplifier");
  root.updateMatrixWorld(true);
  glass.refresh();
  await glass.prepare(renderer, camera);
  expect(state.drawn).toHaveLength(1);
  expect(state.drawn[0]?.target).not.toBeNull();
  expect(state.target).toBeNull();
});

it("破棄するのは背後の画像と複製だけで、元の部品は残す", () => {
  const { solids } = device("amplifier");
  draw();
  const released = vi.fn<() => void>();
  const original = vi.fn<() => void>();
  state.drawn[0]?.target?.addEventListener("dispose", released);
  for (const copy of copiesIn(0)) {
    for (const material of [copy.material].flat()) {
      material.addEventListener("dispose", released);
    }
  }
  for (const solid of solids) {
    solid.material.addEventListener("dispose", original);
    solid.geometry.addEventListener("dispose", original);
  }
  glass.dispose();
  expect(released).toHaveBeenCalledTimes(4);
  expect(original).not.toHaveBeenCalled();
});

function regionOf(material: Three.Material) {
  const region: unknown =
    rewriteShader(material).uniforms["audioGlassRegion"]?.value;
  if (!(region instanceof Vector4)) {
    throw new Error("Missing glass region.");
  }
  return region;
}
