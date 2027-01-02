import {
  Box3,
  BoxGeometry,
  DynamicDrawUsage,
  Group,
  InstancedMesh,
  Matrix4,
  Mesh,
  MeshStandardMaterial,
  Vector3,
} from "three";
import type { Object3D } from "three";
import { afterEach, expect, it, vi } from "vite-plus/test";
import { createViewerMeshBatches } from "./viewer-mesh-batches";
import { applySurfaceFinish } from "./scene/surface-finish";

const disposals: (() => void)[] = [];

afterEach(() => {
  for (const dispose of disposals) {
    dispose();
  }
  disposals.length = 0;
});

function parts(parent = new Group(), material = new MeshStandardMaterial()) {
  const geometry = new BoxGeometry(2, 4, 6);
  const meshes = Array.from({ length: 4 }, (_, index) => {
    const mesh = new Mesh(geometry, material);
    mesh.position.set(index * 10, index, 0);
    mesh.rotation.y = index * 0.2;
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    parent.add(mesh);
    return mesh;
  });
  disposals.push(() => {
    geometry.dispose();
    material.dispose();
  });
  return { parent, meshes, geometry, material };
}

function visibleMeshes(root: Object3D) {
  const meshes: Mesh[] = [];
  root.traverseVisible((part) => {
    if (isMesh(part)) {
      meshes.push(part);
    }
  });
  return meshes;
}

function isMesh(part: Object3D): part is Mesh {
  return part instanceof Mesh;
}

function optimize(root: Object3D) {
  const batches = createViewerMeshBatches(root);
  disposals.unshift(() => batches.dispose());
  batches.refresh();
  return batches;
}

it("材質を共有する部品の描画をまとめ、位置・回転・親の拡大と影を保つ", () => {
  const { parent, meshes, geometry } = parts();
  parent.position.set(20, 10, -30);
  parent.rotation.x = 0.4;
  parent.scale.set(2, 1, 3);
  const bounds = new Box3().setFromObject(parent, true);
  const positions = geometry.getAttribute("position").clone();
  optimize(parent);
  const rendered = visibleMeshes(parent);
  expect(rendered).toHaveLength(1);
  const [batch] = rendered;
  if (!batch) {
    throw new Error("The merged model is missing");
  }
  const mergedBounds = new Box3().setFromObject(batch, true);
  expect(mergedBounds.min.distanceTo(bounds.min)).toBeLessThan(0.0001);
  expect(mergedBounds.max.distanceTo(bounds.max)).toBeLessThan(0.0001);
  expect(batch.geometry.index?.count).toBe((geometry.index?.count ?? 0) * 4);
  expect(batch.castShadow).toBe(true);
  expect(batch.receiveShadow).toBe(true);
  expect(geometry.getAttribute("position").array).toStrictEqual(
    positions.array
  );
  expect(meshes.every((mesh) => mesh.parent === parent)).toBe(true);
  const normal = new Vector3().fromBufferAttribute(
    batch.geometry.getAttribute("normal"),
    geometry.getAttribute("normal").count
  );
  expect(normal.x).toBeCloseTo(Math.cos(0.2));
  expect(normal.z).toBeCloseTo(-Math.sin(0.2));
});

it("透過・独自シェーダー・動かす並び・頂点の多い並びには手を加えない", () => {
  const root = new Group();
  const transparent = new MeshStandardMaterial({ transparent: true });
  const custom = new MeshStandardMaterial();
  custom.onBeforeCompile = () => {};
  const transparentParts = parts(new Group(), transparent);
  const customParts = parts(new Group(), custom);
  const { geometry, material } = parts();
  const moving = new InstancedMesh(geometry, material, 4);
  moving.instanceMatrix.setUsage(DynamicDrawUsage);
  const many = new InstancedMesh(geometry, material, 400);
  disposals.push(
    () => moving.dispose(),
    () => many.dispose()
  );
  const untouched = [
    ...transparentParts.meshes,
    ...customParts.meshes,
    moving,
    many,
  ];
  root.add(transparentParts.parent, customParts.parent, moving, many);
  optimize(root);
  expect(visibleMeshes(root)).toStrictEqual(untouched);
});

it("頂点の少ない並びは 1 つずつ書き出し、ほかの部品と一度に描画する", () => {
  const { parent, geometry, material } = parts();
  const row = new InstancedMesh(geometry, material, 3);
  row.castShadow = true;
  row.receiveShadow = true;
  for (let index = 0; index < 3; index += 1) {
    row.setMatrixAt(
      index,
      new Matrix4().makeTranslation(0, 20 * (index + 1), 0)
    );
  }
  parent.add(row);
  disposals.push(() => row.dispose());
  const bounds = new Box3().setFromObject(parent, true);
  optimize(parent);
  const [batch, ...others] = visibleMeshes(parent);
  expect(others).toHaveLength(0);
  expect(batch?.geometry.index?.count).toBe((geometry.index?.count ?? 0) * 7);
  const mergedBounds = new Box3().setFromObject(parent, true);
  expect(mergedBounds.min.distanceTo(bounds.min)).toBeLessThan(0.0001);
  expect(mergedBounds.max.distanceTo(bounds.max)).toBeLessThan(0.0001);
});

it("色や粗さだけが違う材質の部品も、共有の材質で一度に描画する", () => {
  const root = new Group();
  root.userData["audioStaticRoot"] = true;
  const red = parts(
    new Group(),
    new MeshStandardMaterial({ color: 0xff_00_00 })
  );
  const matte = parts(
    new Group(),
    new MeshStandardMaterial({ roughness: 0.9 })
  );
  root.add(red.parent, matte.parent);
  optimize(root);
  const [batch, ...others] = visibleMeshes(root);
  expect(others).toHaveLength(0);
  const rows = batch?.geometry.getAttribute("audioMaterial");
  const vertices = red.geometry.getAttribute("position").count * 4;
  expect(rows?.count).toBe(vertices * 2);
  expect(rows?.getX(0)).not.toBe(rows?.getX(vertices));
});

it("ガラス越しに写る部品は、写らない部品と分けてまとめる", () => {
  const { parent, meshes, material } = parts();
  for (const mesh of meshes.slice(2)) {
    mesh.layers.enable(1);
  }
  parts(parent, material);
  optimize(parent);
  const masks = visibleMeshes(parent).map((mesh) => mesh.layers.mask);
  expect(new Set(masks)).toStrictEqual(new Set([1, 3]));
  expect(masks).toHaveLength(2);
});

it.each([2, 3])("材質を共有する %s 個の静的な部品も一度に描画する", (count) => {
  const { parent, meshes } = parts();
  parent.remove(...meshes.slice(count));
  optimize(parent);
  expect(visibleMeshes(parent)).toHaveLength(1);
});

it("ヘッドホンを切り替えても親グループの表示状態を保ち、追加モデルだけを結合する", () => {
  const root = new Group();
  const first = parts();
  root.add(first.parent);
  const batches = optimize(root);
  const [initial] = visibleMeshes(root);
  const next = parts();
  root.add(next.parent);
  first.parent.visible = false;
  batches.refresh();
  expect(visibleMeshes(root)).toHaveLength(1);
  expect(visibleMeshes(root)[0]).not.toBe(initial);
  next.parent.visible = false;
  first.parent.visible = true;
  batches.refresh();
  expect(visibleMeshes(root)).toStrictEqual([initial]);
});

it("影・描画順・頂点属性の異なる部品を混ぜない", () => {
  const { parent, geometry, material } = parts();
  const noShadow = parts(parent, material);
  for (const mesh of noShadow.meshes) {
    mesh.castShadow = false;
    mesh.renderOrder = 2;
  }
  const nonIndexed = geometry.toNonIndexed();
  nonIndexed.deleteAttribute("uv");
  disposals.push(() => nonIndexed.dispose());
  for (let index = 0; index < 4; index += 1) {
    parent.add(new Mesh(nonIndexed, material));
  }
  optimize(parent);
  const rendered = visibleMeshes(parent);
  expect(rendered).toHaveLength(3);
  expect(rendered.some((mesh) => !mesh.geometry.hasAttribute("uv"))).toBe(true);
  expect(
    rendered.some((mesh) => !mesh.castShadow && mesh.renderOrder === 2)
  ).toBe(true);
});

it("結合したGPU資源だけを一度解放し、元のモデルや共有材質を破棄しない", () => {
  const { parent, geometry, material } = parts();
  const batches = optimize(parent);
  const [batch] = visibleMeshes(parent);
  const mergedDisposed = vi.fn<() => void>();
  const originalDisposed = vi.fn<() => void>();
  const materialDisposed = vi.fn<() => void>();
  batch?.geometry.addEventListener("dispose", mergedDisposed);
  geometry.addEventListener("dispose", originalDisposed);
  material.addEventListener("dispose", materialDisposed);
  batches.dispose();
  batches.dispose();
  batches.refresh();
  expect(mergedDisposed).toHaveBeenCalledTimes(1);
  expect(originalDisposed).not.toHaveBeenCalled();
  expect(materialDisposed).not.toHaveBeenCalled();
  expect(visibleMeshes(parent)).toHaveLength(4);
});

it("静的な機器は別のグループの部品も結合し、親子の変換を焼き込む", () => {
  const root = new Group();
  root.userData["audioStaticRoot"] = true;
  root.position.set(80, 40, -20);
  root.rotation.z = 0.2;
  const first = parts();
  const next = parts(new Group(), first.material);
  next.parent.position.set(30, 15, -10);
  next.parent.rotation.y = Math.PI / 3;
  next.parent.scale.set(2, 1, 0.5);
  root.add(first.parent, next.parent);
  const bounds = new Box3().setFromObject(root, true);
  optimize(root);
  const rendered = visibleMeshes(root);
  expect(rendered).toHaveLength(1);
  const [batch] = rendered;
  if (!batch) {
    throw new Error("The merged model is missing");
  }
  const mergedBounds = new Box3().setFromObject(batch, true);
  expect(mergedBounds.min.distanceTo(bounds.min)).toBeLessThan(0.0001);
  expect(mergedBounds.max.distanceTo(bounds.max)).toBeLessThan(0.0001);
  expect(batch.parent).toBe(root);
});

it("鏡像の部品は元の親の下で結合し、面の向きを反転させない", () => {
  const root = new Group();
  root.userData["audioStaticRoot"] = true;
  const mirrored = parts();
  mirrored.parent.scale.x = -1;
  root.add(mirrored.parent);
  optimize(root);
  const rendered = visibleMeshes(root);
  expect(rendered).toHaveLength(1);
  expect(rendered[0]?.parent).toBe(mirrored.parent);
});

it("金属や樹脂の質感には結合前の座標を渡し、元の材質を破棄しない", () => {
  const material = applySurfaceFinish(new MeshStandardMaterial(), {
    scale: [0.08, 7, 7],
  });
  const { parent, geometry } = parts(new Group(), material);
  const batches = optimize(parent);
  const rendered = visibleMeshes(parent);
  expect(rendered).toHaveLength(1);
  const [batch] = rendered;
  if (!(batch?.material instanceof MeshStandardMaterial)) {
    throw new Error("The merged surface material is missing");
  }
  const originalPosition = new Vector3().fromBufferAttribute(
    geometry.getAttribute("position"),
    0
  );
  const preservedPosition = new Vector3().fromBufferAttribute(
    batch.geometry.getAttribute("audioOriginalPosition"),
    geometry.getAttribute("position").count
  );
  expect(preservedPosition.toArray()).toStrictEqual(originalPosition.toArray());
  const disposeOriginal = vi.spyOn(material, "dispose");
  batches.dispose();
  batches.dispose();
  expect(disposeOriginal).not.toHaveBeenCalled();
});
