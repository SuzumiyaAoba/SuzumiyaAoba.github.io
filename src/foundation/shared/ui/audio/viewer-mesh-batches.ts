import { InstancedMesh, Material, Matrix4, Mesh, StaticDrawUsage } from "three";
import type { BufferGeometry, Object3D } from "three";
import { rebuildGeometry } from "./scene/curve-detail";
import { indexAudioGeometry, isStaticFloat } from "./scene/index-geometry";
import { surfaceFinishOf } from "./scene/surface-finish";
import { usesUv } from "./scene/surface-uv";
import { mergeShapes } from "./viewer-merge-geometry";
import type { MergedShape } from "./viewer-merge-geometry";
import { createMaterialPalette } from "./viewer-palette";

type StaticMesh = Mesh<BufferGeometry, Material>;

// 同じ形を並べた部品も、頂点がこの数に収まれば 1 つずつ書き出して結合する。
const placedVertexLimit = 8192;

function isMesh(part: Object3D): part is Mesh {
  return part instanceof Mesh;
}

function isPlaced(mesh: Mesh): mesh is InstancedMesh {
  return mesh instanceof InstancedMesh;
}

function placementOf(mesh: InstancedMesh, index: number) {
  const placement = new Matrix4();
  mesh.getMatrixAt(index, placement);
  return placement;
}

/** 置き場所が変わらず、書き出しても大きくならない並びか。 */
function isSmallPlacement(mesh: InstancedMesh) {
  const vertices = mesh.geometry.getAttribute("position").count;
  return (
    mesh.constructor === InstancedMesh &&
    mesh.count * vertices <= placedVertexLimit &&
    mesh.instanceMatrix.usage === StaticDrawUsage &&
    mesh.instanceColor === null &&
    mesh.morphTexture === null &&
    Array.from({ length: mesh.count }, (_, index) =>
      placementOf(mesh, index).determinant()
    ).every((determinant) => determinant > 0)
  );
}

function isStaticMesh(part: Object3D): part is StaticMesh {
  if (!isMesh(part) || Array.isArray(part.material)) {
    return false;
  }
  return (
    (part.constructor === Mesh || (isPlaced(part) && isSmallPlacement(part))) &&
    part.userData["audioDynamicDetail"] !== true &&
    (part.material.onBeforeCompile === Material.prototype.onBeforeCompile ||
      surfaceFinishOf(part.material) !== undefined) &&
    !part.material.transparent &&
    part.visible &&
    part.children.length === 0 &&
    Object.keys(part.geometry.morphAttributes).length === 0 &&
    Object.values(part.geometry.attributes).every(isStaticFloat) &&
    part.geometry.drawRange.start === 0 &&
    part.geometry.drawRange.count === Infinity &&
    part.scale.x > 0 &&
    part.scale.y > 0 &&
    part.scale.z > 0
  );
}

/** 材質が参照する頂点属性。使わない UV は GPU へ送らず、結合の妨げにもしない。 */
function drawnAttributes({ geometry, material }: StaticMesh) {
  const names = Object.keys(geometry.attributes).toSorted();
  return usesUv(material) ? names : names.filter((name) => name !== "uv");
}

function collectParts(parent: Object3D, mergedMeshes: WeakSet<Object3D>) {
  const meshes: StaticMesh[] = [];
  const recursive = parent.userData["audioStaticRoot"] === true;
  const inverse = parent.matrixWorld.clone().invert();
  const transform = new Matrix4();
  const visit = (part: Object3D) => {
    for (const child of part.children) {
      if (
        !child.visible ||
        mergedMeshes.has(child) ||
        child.userData["audioStaticRoot"] === true
      ) {
        continue;
      }
      if (isStaticMesh(child)) {
        transform.multiplyMatrices(inverse, child.matrixWorld);
        // 鏡像の部品は元の親の下で結合し、表裏の判定を保つ。
        if (transform.determinant() > 0) {
          meshes.push(child);
        }
      }
      if (recursive && child.children.length > 0) {
        visit(child);
      }
    }
  };
  visit(parent);
  return meshes;
}

/** 静的な部品をまとめ、機器の移動・表示切替と質感に使うローカル座標を保つ。 */
export function createViewerMeshBatches(root: Object3D) {
  const palette = createMaterialPalette();
  const batches = new Map<Mesh, StaticMesh[]>();
  const mergedMeshes = new WeakSet<Object3D>();
  const indexedGeometries = new WeakSet<BufferGeometry>();
  let disposed = false;

  const prepareGeometry = (
    geometry: BufferGeometry,
    material: Mesh["material"]
  ) => {
    if (!indexedGeometries.has(geometry)) {
      indexAudioGeometry(geometry);
      indexedGeometries.add(geometry);
    }
    if (
      !Array.isArray(material) &&
      surfaceFinishOf(material) &&
      !geometry.hasAttribute("audioOriginalPosition")
    ) {
      // 元の部品は位置バッファを共有し、結合した形状では変換前の座標を残す。
      geometry.setAttribute(
        "audioOriginalPosition",
        geometry.getAttribute("position")
      );
    }
  };

  /** 同じ描画命令でまとめて描ける部品に、同じ鍵を返す。 */
  const batchKey = (mesh: StaticMesh) =>
    [
      (palette.find(mesh.material)?.material ?? mesh.material).uuid,
      mesh.castShadow,
      mesh.receiveShadow,
      mesh.renderOrder,
      mesh.layers.mask,
      mesh.frustumCulled,
      ...drawnAttributes(mesh),
    ].join("/");

  /** 部品の形を shapeOf から受け取り、parent を基準にした 1 つの形状へまとめる。 */
  const mergeParts = (
    originals: readonly StaticMesh[],
    parent: Object3D,
    shapeOf: (mesh: StaticMesh) => BufferGeometry
  ) => {
    const inverse = parent.matrixWorld.clone().invert();
    const shapes = originals.flatMap((mesh): MergedShape[] => {
      const geometry = shapeOf(mesh);
      const transform = inverse.clone().multiply(mesh.matrixWorld);
      const row = palette.find(mesh.material)?.row ?? 0;
      if (!isPlaced(mesh)) {
        return [{ geometry, transform, row }];
      }
      return Array.from({ length: mesh.count }, (_, index) => {
        const placement = placementOf(mesh, index);
        return {
          geometry,
          transform: transform.clone().multiply(placement),
          placement,
          row,
        };
      });
    });
    const [first] = originals;
    return mergeShapes(shapes, first ? drawnAttributes(first) : []);
  };

  const createBatch = (originals: readonly StaticMesh[], parent: Object3D) => {
    const [first] = originals;
    const shared = first && palette.find(first.material)?.material;
    // 1 つだけの部品も共有の材質で描き、材質とシェーダーの切り替えを減らす。
    if (!first || (originals.length < 2 && !shared)) {
      return;
    }
    const batch: StaticMesh = new Mesh(
      mergeParts(originals, parent, ({ geometry }) => geometry),
      shared ?? first.material
    );
    batch.name = "Batched static audio parts";
    batch.castShadow = first.castShadow;
    batch.receiveShadow = first.receiveShadow;
    batch.renderOrder = first.renderOrder;
    batch.layers.mask = first.layers.mask;
    batch.frustumCulled = first.frustumCulled;
    batch.userData["castShadow"] = first.castShadow;
    return batch;
  };

  const attachMeshBatches = (
    candidates: Map<string, StaticMesh[]>,
    parent: Object3D
  ) => {
    for (const originals of candidates.values()) {
      const mesh = createBatch(originals, parent);
      if (mesh) {
        parent.add(mesh);
        mesh.updateWorldMatrix(false, false);
        mergedMeshes.add(mesh);
        batches.set(mesh, originals);
        for (const original of originals) {
          original.visible = false;
        }
      }
    }
  };

  return {
    refresh() {
      if (disposed) {
        return;
      }
      root.updateWorldMatrix(true, true);
      const parents: Object3D[] = [];
      root.traverse((part) => {
        if (isMesh(part) && !mergedMeshes.has(part)) {
          prepareGeometry(part.geometry, part.material);
        }
        if (part.children.length > 0) {
          parents.push(part);
        }
      });
      for (const parent of parents) {
        const candidates = new Map<string, StaticMesh[]>();
        for (const child of collectParts(parent, mergedMeshes)) {
          const key = batchKey(child);
          const meshes = candidates.get(key);
          if (meshes) {
            meshes.push(child);
          } else {
            candidates.set(key, [child]);
          }
        }
        attachMeshBatches(candidates, parent);
      }
    },
    /**
     * 描画中の部品の形を、別の精度で作り直して返す。
     * 時間がかかるので、操作を受け付けられるよう元の部品 1 つごとに区切る。
     */
    *rebuild(meshes: readonly Mesh[], tolerance: number) {
      const shapes = new Map<BufferGeometry, BufferGeometry>();
      const rebuilt = new Map<Mesh, BufferGeometry>();
      const shapeOf = ({ geometry }: Mesh) => shapes.get(geometry) ?? geometry;
      for (const mesh of meshes) {
        const originals = batches.get(mesh);
        for (const { geometry, material } of originals ?? [mesh]) {
          const shape =
            shapes.get(geometry) ??
            rebuildGeometry(geometry, tolerance) ??
            geometry;
          prepareGeometry(shape, material);
          shapes.set(geometry, shape);
          yield;
        }
        const isUnchanged = (originals ?? [mesh]).every(
          (original) => shapeOf(original) === original.geometry
        );
        if (isUnchanged) {
          continue;
        }
        rebuilt.set(
          mesh,
          originals && mesh.parent
            ? mergeParts(originals, mesh.parent, shapeOf)
            : shapeOf(mesh)
        );
        yield;
      }
      return rebuilt;
    },
    dispose() {
      if (disposed) {
        return;
      }
      disposed = true;
      for (const [mesh, originals] of batches) {
        mesh.removeFromParent();
        mesh.geometry.dispose();
        for (const original of originals) {
          original.visible = true;
        }
      }
      batches.clear();
      palette.dispose();
    },
  };
}
