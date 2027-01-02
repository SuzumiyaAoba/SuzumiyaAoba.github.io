import {
  BoxGeometry,
  Group,
  Mesh,
  MeshBasicMaterial,
  PerspectiveCamera,
  Vector3,
} from "three";
import type { BufferGeometry } from "three";
import { afterEach, beforeEach, expect, it, vi } from "vite-plus/test";
import { createViewerPrecision, overviewTolerance } from "./viewer-precision";

const coarsest = 0.04; // mm
const viewportHeight = 1000;
const material = new MeshBasicMaterial();
const onChange = vi.fn<() => void>();
const requests: { meshes: readonly Mesh[]; tolerance: number }[] = [];
const disposed = vi.fn<() => void>();
let isFailing = false;
let root: Group;
let precision: ReturnType<typeof createViewerPrecision> | undefined;

/** 部品 1 つごとに区切って、別の形を返す。 */
function* rebuild(meshes: readonly Mesh[], tolerance: number) {
  requests.push({ meshes, tolerance });
  const rebuilt = new Map<Mesh, BufferGeometry>();
  for (const mesh of meshes) {
    const geometry = new BoxGeometry(tolerance, 1, 1);
    geometry.addEventListener("dispose", disposed);
    rebuilt.set(mesh, geometry);
    yield;
    if (isFailing) {
      throw new Error("Out of memory");
    }
  }
  return rebuilt;
}

function device(x: number) {
  const group = new Group();
  group.userData["audioStaticRoot"] = true;
  group.position.x = x;
  const meshes = [0, 1].map(
    (index) => new Mesh(new BoxGeometry(10, 10 - index, 10), material)
  );
  group.add(...meshes);
  root.add(group);
  return meshes;
}

function cameraAt(x: number, distance: number) {
  const camera = new PerspectiveCamera(35, 1, 0.5, 20_000);
  camera.position.set(x, 0, distance + 5);
  return camera;
}

/** 隙間が画面上で pixels 画素に見える距離。 */
function distanceFor(pixels: number, tolerance = coarsest) {
  const focalLength = viewportHeight / 2 / Math.tan((35 * Math.PI) / 360);
  return (tolerance * focalLength) / pixels;
}

function start() {
  root.updateMatrixWorld(true);
  const created = createViewerPrecision(root, { rebuild }, coarsest, onChange);
  created.refresh();
  precision = created;
  return created;
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.clearAllMocks();
  requests.length = 0;
  isFailing = false;
  root = new Group();
});
afterEach(() => {
  precision?.dispose();
  precision = undefined;
  vi.useRealTimers();
});

it("概観の 1 画素の大きさから、粗さの見えない許容誤差を決める", () => {
  expect(overviewTolerance(0.2)).toBeCloseTo(0.05);
  // 大きさの分からない画面では、いちばん細かい形を使う。
  expect(overviewTolerance(Infinity)).toBe(0);
  expect(overviewTolerance(Number.NaN)).toBe(0);
});

it("近づいた機器だけを細かい形に替え、離れると元の形へ戻す", () => {
  const near = device(0);
  const far = device(4000);
  const originals = near.map((mesh) => mesh.geometry);
  const viewer = start();
  viewer.update(cameraAt(0, distanceFor(0.3)), viewportHeight);
  vi.runAllTimers();
  expect(requests).toHaveLength(0);

  viewer.update(cameraAt(0, distanceFor(0.4)), viewportHeight);
  // 作り終えるまでは、今の形のまま表示する。
  expect(near.map((mesh) => mesh.geometry)).toStrictEqual(originals);
  expect(onChange).not.toHaveBeenCalled();
  vi.runAllTimers();
  expect(requests).toStrictEqual([{ meshes: near, tolerance: coarsest / 4 }]);
  expect(onChange).toHaveBeenCalledTimes(1);
  expect(near[0]?.geometry).not.toBe(originals[0]);
  expect(far.every((mesh) => !requests[0]?.meshes.includes(mesh))).toBe(true);

  // 境目のすぐ外では行き来せず、少し離れてから戻す。
  expect(viewer.update(cameraAt(0, distanceFor(0.32)), viewportHeight)).toBe(
    false
  );
  expect(viewer.update(cameraAt(0, distanceFor(0.25)), viewportHeight)).toBe(
    true
  );
  expect(near.map((mesh) => mesh.geometry)).toStrictEqual(originals);
  expect(disposed).toHaveBeenCalledTimes(2);
});

it("いちばん近づいたときは、許容誤差 0 の元の形にする", () => {
  device(0);
  const viewer = start();
  viewer.update(cameraAt(0, 0.5), viewportHeight);
  vi.runAllTimers();
  expect(requests.at(-1)?.tolerance).toBe(0);
});

it("作っている間に視点が離れると、途中の形を使わずにやめる", () => {
  const meshes = device(0);
  const originals = meshes.map((mesh) => mesh.geometry);
  const viewer = start();
  viewer.update(cameraAt(0, distanceFor(0.4)), viewportHeight);
  viewer.update(cameraAt(0, distanceFor(0.1)), viewportHeight);
  vi.runAllTimers();
  expect(meshes.map((mesh) => mesh.geometry)).toStrictEqual(originals);
  expect(onChange).not.toHaveBeenCalled();
});

it("途中で止めた作り直しは使わず、次に視点を見たときに始めからやり直す", () => {
  const meshes = device(0);
  const originals = meshes.map((mesh) => mesh.geometry);
  const viewer = start();
  const camera = cameraAt(0, distanceFor(0.4));
  // 部品を 1 つ作るたびに、一度に働ける時間を使い切るようにする。
  let now = 0;
  const clock = vi.spyOn(performance, "now").mockImplementation(() => {
    now += 100;
    return now;
  });
  viewer.update(camera, viewportHeight);
  vi.runOnlyPendingTimers();
  expect(requests).toHaveLength(1);
  viewer.stop();
  vi.runAllTimers();
  expect(meshes.map((mesh) => mesh.geometry)).toStrictEqual(originals);
  expect(onChange).not.toHaveBeenCalled();
  viewer.update(camera, viewportHeight);
  vi.runAllTimers();
  expect(requests).toHaveLength(2);
  expect(onChange).toHaveBeenCalledTimes(1);
  clock.mockRestore();
});

it("作り直しに失敗しても今の形で表示を続け、次に視点を見たときにやり直す", () => {
  const meshes = device(0);
  const originals = meshes.map((mesh) => mesh.geometry);
  const viewer = start();
  const camera = cameraAt(0, distanceFor(0.4));
  isFailing = true;
  viewer.update(camera, viewportHeight);
  expect(() => vi.runAllTimers()).toThrow("Out of memory");
  expect(meshes.map((mesh) => mesh.geometry)).toStrictEqual(originals);
  isFailing = false;
  viewer.update(camera, viewportHeight);
  vi.runAllTimers();
  expect(onChange).toHaveBeenCalledTimes(1);
  expect(meshes[0]?.geometry).not.toBe(originals[0]);
});

it("見えなくなった部品は元の形へ戻し、細かい形を手放す", () => {
  const hidden = device(0);
  const shown = device(30);
  const originals = hidden.map((mesh) => mesh.geometry);
  const viewer = start();
  const camera = cameraAt(15, distanceFor(0.4));
  for (let index = 0; index < 2; index += 1) {
    viewer.update(camera, viewportHeight);
    vi.runAllTimers();
  }
  const detailed = shown.map((mesh) => mesh.geometry);
  expect(hidden[0]?.geometry).not.toBe(originals[0]);
  for (const mesh of hidden) {
    mesh.visible = false;
  }
  viewer.refresh();
  expect(hidden.map((mesh) => mesh.geometry)).toStrictEqual(originals);
  expect(disposed).toHaveBeenCalledTimes(2);
  // 表示している部品の形は替えない。
  expect(shown.map((mesh) => mesh.geometry)).toStrictEqual(detailed);
});

it("画面の外にある機器は作り直さない", () => {
  device(0);
  const viewer = start();
  const camera = cameraAt(0, distanceFor(1));
  camera.lookAt(new Vector3(0, 0, 1000));
  viewer.update(camera, viewportHeight);
  vi.runAllTimers();
  expect(requests).toHaveLength(0);
});

it("破棄すると元の形へ戻し、作り直した形だけを手放す", () => {
  const meshes = device(0);
  const originals = meshes.map((mesh) => mesh.geometry);
  const originalDisposed = vi.fn<() => void>();
  originals[0]?.addEventListener("dispose", originalDisposed);
  const viewer = start();
  viewer.update(cameraAt(0, distanceFor(0.4)), viewportHeight);
  vi.runAllTimers();
  viewer.dispose();
  expect(meshes.map((mesh) => mesh.geometry)).toStrictEqual(originals);
  expect(disposed).toHaveBeenCalledTimes(2);
  expect(originalDisposed).not.toHaveBeenCalled();
});
