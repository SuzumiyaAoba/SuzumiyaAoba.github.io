import { Box3, Frustum, Matrix4, Mesh } from "three";
import type { BufferGeometry, Object3D, PerspectiveCamera } from "three";
import { advanceSlice } from "./scene/time-slices";
import { deviceOf } from "./viewer-device";
import type { createViewerMeshBatches } from "./viewer-mesh-batches";

// 曲面とそれを近似する面との隙間が、画面上でこの画素数を超えたら細かい形に替える。
const visibleGap = 0.35;
// 概観から少し近づいただけでは作り直さずに済む、最初の形の隙間(画素)。
const overviewGap = 0.25;
// 段階の境目で行き来を繰り返さないよう、粗い形へ戻すのは少し離れてからにする。
const returnMargin = 0.85;
const levelRatio = 4;
// 最大まで拡大しても見えない隙間(mm)。これより細かい段階は元の形で代える。
const finestGap = 0.002;
const nearestDistance = 0.5; // mm

type Batches = Pick<ReturnType<typeof createViewerMeshBatches>, "rebuild">;
type Device = { meshes: Mesh[]; bounds: Box3 };
type Replacement = {
  level: number;
  original: BufferGeometry;
  geometry: BufferGeometry;
};
type Job = {
  device: Device;
  level: number;
  meshes: Mesh[];
  steps: ReturnType<Batches["rebuild"]>;
  timer: ReturnType<typeof setTimeout>;
};

function isMesh(part: Object3D): part is Mesh {
  return part instanceof Mesh;
}

/** 概観で粗さが見えない、最大の許容誤差(mm)。pixelSize は 1 画素に写る長さ。 */
export function overviewTolerance(pixelSize: number) {
  return Number.isFinite(pixelSize) ? pixelSize * overviewGap : 0;
}

/** 段階ごとの許容誤差。先頭は部品を作ったときの粗さ、末尾は最も細かい形。 */
function toleranceLevels(coarsest: number) {
  const levels: number[] = [];
  for (let value = coarsest; value > finestGap; value /= levelRatio) {
    levels.push(value);
  }
  return [...levels, 0];
}

/**
 * 近づいた機器だけを細かい形に替え、離れたら粗い形へ戻す。
 * 同心の部品どうしが突き抜けないよう、1 台の機器の中では精度をそろえる。
 */
export function createViewerPrecision(
  root: Object3D,
  batches: Batches,
  coarsest: number,
  onChange: () => void
) {
  const levels = toleranceLevels(coarsest);
  const devices = new Map<Object3D, Device>();
  const replacements = new Map<Mesh, Replacement>();
  const frustum = new Frustum();
  const viewProjection = new Matrix4();
  let job: Job | undefined;

  const levelOf = (mesh: Mesh) => {
    const replacement = replacements.get(mesh);
    return replacement?.geometry === mesh.geometry ? replacement.level : 0;
  };

  /** 元の形に替えて表示していた形を捨てる。 */
  const discard = (mesh: Mesh) => {
    const replacement = replacements.get(mesh);
    if (replacement && replacement.geometry !== replacement.original) {
      replacement.geometry.dispose();
    }
    replacements.delete(mesh);
  };

  const restore = (mesh: Mesh) => {
    const replacement = replacements.get(mesh);
    if (replacement) {
      mesh.geometry = replacement.original;
      discard(mesh);
    }
  };

  const stop = () => {
    clearTimeout(job?.timer);
    job = undefined;
  };

  const advance = () => {
    const current = job;
    // 途中で失敗したときは今の形のまま描き続け、次に視点が動いたときにやり直す。
    job = undefined;
    if (!current) {
      return;
    }
    const step = advanceSlice(current.steps);
    if (!step.done) {
      job = { ...current, timer: setTimeout(advance) };
      return;
    }
    const { level, meshes } = current;
    for (const mesh of meshes) {
      const original = replacements.get(mesh)?.original ?? mesh.geometry;
      const geometry = step.value.get(mesh) ?? original;
      discard(mesh);
      mesh.geometry = geometry;
      replacements.set(mesh, { level, original, geometry });
    }
    onChange();
  };

  /** 粗さが見えない範囲で、いちばん粗い段階を選ぶ。 */
  const chooseLevel = (pixelsPerUnit: number, shown: number) =>
    levels.findIndex(
      (tolerance, level) =>
        tolerance * pixelsPerUnit <=
        visibleGap * (level < shown ? returnMargin : 1)
    );

  return {
    /** 部品の追加や遠近の切り替えの後に、機器ごとの部品と範囲を調べ直す。 */
    refresh() {
      stop();
      devices.clear();
      const shown = new Set<Mesh>();
      root.traverseVisible((part) => {
        if (!isMesh(part)) {
          return;
        }
        const key = deviceOf(part, root);
        const device = devices.get(key) ?? { meshes: [], bounds: new Box3() };
        device.meshes.push(part);
        device.bounds.expandByObject(part);
        devices.set(key, device);
        shown.add(part);
      });
      for (const [mesh, { geometry }] of replacements) {
        if (mesh.geometry !== geometry) {
          // 部品の側で形が差し替えられている。
          discard(mesh);
        } else if (!shown.has(mesh)) {
          // 選ばれていないヘッドホンなどの、見えない部品には細かい形を持たせない。
          restore(mesh);
        }
      }
    },
    /** 作りかけの形を捨てる。必要なら、次の update で始めから作り直す。 */
    stop,
    /** 視点に合わせて精度を選ぶ。細かい形は操作の合間に作り、できたら onChange を呼ぶ。 */
    update(camera: PerspectiveCamera, viewportHeight: number) {
      camera.updateMatrixWorld();
      frustum.setFromProjectionMatrix(
        viewProjection.multiplyMatrices(
          camera.projectionMatrix,
          camera.matrixWorldInverse
        )
      );
      const focalLength =
        (viewportHeight * camera.projectionMatrix.elements[5]) / 2;
      let next: Pick<Job, "device" | "level" | "meshes"> | undefined;
      let widestGap = -1;
      let restored = false;
      for (const device of devices.values()) {
        if (!frustum.intersectsBox(device.bounds)) {
          continue;
        }
        const distance = Math.max(
          device.bounds.distanceToPoint(camera.position),
          nearestDistance
        );
        const pixelsPerUnit = focalLength / distance;
        const shown = Math.max(...device.meshes.map(levelOf));
        const level = chooseLevel(pixelsPerUnit, shown);
        const meshes = device.meshes.filter((mesh) => levelOf(mesh) !== level);
        if (meshes.length === 0) {
          continue;
        }
        if (level === 0) {
          for (const mesh of meshes) {
            restore(mesh);
          }
          restored = true;
          continue;
        }
        const coarsestShown = Math.min(...meshes.map(levelOf));
        const gap = (levels[coarsestShown] ?? 0) * pixelsPerUnit;
        if (gap > widestGap) {
          widestGap = gap;
          next = { device, level, meshes };
        }
      }
      if (job?.device !== next?.device || job?.level !== next?.level) {
        stop();
        if (next) {
          const tolerance = levels[next.level] ?? 0;
          job = {
            ...next,
            steps: batches.rebuild(next.meshes, tolerance),
            timer: setTimeout(advance),
          };
        }
      }
      return restored;
    },
    dispose() {
      stop();
      for (const mesh of replacements.keys()) {
        restore(mesh);
      }
      devices.clear();
    },
  };
}
