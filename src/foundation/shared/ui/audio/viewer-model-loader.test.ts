import { Box3, Mesh } from "three";
import type { BufferGeometry, Object3D } from "three";
import { afterEach, beforeEach, expect, it, vi } from "vite-plus/test";
import { audioModels } from "./definitions/viewer";
import { rebuildGeometry, withTolerance } from "./scene/curve-detail";
import { usesUv } from "./scene/surface-uv";
import { stubCanvas, stubImage } from "./scene/test-fixtures";
import { loadAudioModel } from "./viewer-model-loader";

// 概観で使ういちばん粗い形と、近づいたときに替える細かい形の許容誤差(mm)。
const coarse = 0.1;
const fine = 0.025;

beforeEach(() => {
  stubCanvas();
  stubImage();
});
afterEach(() => vi.unstubAllGlobals());

function isMesh(part: Object3D): part is Mesh {
  return part instanceof Mesh;
}

/** 近づいたときに形を作る部品を除いた、すべての部品。 */
function meshesOf(root: Object3D) {
  const meshes: Mesh[] = [];
  root.updateMatrixWorld(true);
  root.traverse((part) => {
    if (isMesh(part) && part.geometry.hasAttribute("position")) {
      meshes.push(part);
    }
  });
  return meshes;
}

function hasValidShape({ geometry, material }: Mesh) {
  const materials = Array.isArray(material) ? material : [material];
  return (
    ["position", "normal"].every((name) =>
      geometry.getAttribute(name).array.every(Number.isFinite)
    ) &&
    (!materials.some(usesUv) || geometry.hasAttribute("uv"))
  );
}

/** 部品の外形の、6 つの端の位置。 */
function sidesOf(mesh: Mesh) {
  const { min, max } = new Box3().setFromObject(mesh);
  return [...min.toArray(), ...max.toArray()];
}

function largestGap(first: ArrayLike<number>, second: ArrayLike<number>) {
  let gap = 0;
  for (let index = 0; index < first.length; index += 1) {
    gap = Math.max(gap, Math.abs((first[index] ?? 0) - (second[index] ?? 0)));
  }
  return gap;
}

/** 頂点のつながり方が等しく、位置のずれが limit(mm)に収まるか。 */
function isSameShape(
  first: BufferGeometry,
  second: BufferGeometry,
  limit: number
) {
  const [links, otherLinks] = [first, second].map(
    ({ index }): ArrayLike<number> => index?.array ?? []
  );
  const [places, otherPlaces] = [first, second].map(
    (geometry) => geometry.getAttribute("position").array
  );
  return (
    links?.length === otherLinks?.length &&
    places?.length === otherPlaces?.length &&
    largestGap(links ?? [], otherLinks ?? []) === 0 &&
    largestGap(places ?? [], otherPlaces ?? []) <= limit
  );
}

it.each(audioModels)(
  "%s の部品は、粗く作っても外形を保ち、後から細かい形に作り直せる",
  { timeout: 30_000 },
  async (name) => {
    const build = await loadAudioModel(name);
    const detailed = withTolerance(fine, () => build());
    const simplified = withTolerance(coarse, () => build());
    const references = meshesOf(detailed.group);
    const meshes = meshesOf(simplified.group);
    expect(meshes).toHaveLength(references.length);
    const pairs = meshes.flatMap((mesh, index) => {
      const reference = references[index];
      return reference ? [{ mesh, reference }] : [];
    });
    const namesOf = (isBroken: (pair: (typeof pairs)[number]) => boolean) =>
      pairs.filter(isBroken).map(({ mesh }) => mesh.name);
    expect(namesOf(({ mesh }) => !hasValidShape(mesh))).toStrictEqual([]);
    expect(
      namesOf(
        ({ mesh, reference }) =>
          largestGap(sidesOf(mesh), sidesOf(reference)) > coarse * 2
      )
    ).toStrictEqual([]);
    // システムのケーブルは、粗い形で測ったヘッドホンの置き場所に合わせて伸びる。
    const limit = name === "system" ? coarse : 0;
    // 作り方を登録していない形は、精度によらず同じでなければならない。
    expect(
      namesOf(({ mesh: { geometry }, reference }) => {
        const rebuilt = rebuildGeometry(geometry, fine) ?? geometry;
        return !isSameShape(rebuilt, reference.geometry, limit);
      })
    ).toStrictEqual([]);
    simplified.dispose();
    detailed.dispose();
  }
);
