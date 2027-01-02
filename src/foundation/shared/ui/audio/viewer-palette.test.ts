import {
  Color,
  DataTexture,
  DoubleSide,
  MeshBasicMaterial,
  MeshPhysicalMaterial,
  MeshStandardMaterial,
  Texture,
} from "three";
import type { Material, MeshStandardMaterialParameters } from "three";
import { afterEach, beforeEach, expect, it, vi } from "vite-plus/test";
import { applySurfaceFinish } from "./scene/surface-finish";
import { rewriteShader } from "./scene/test-fixtures";
import { createMaterialPalette } from "./viewer-palette";

let palette: ReturnType<typeof createMaterialPalette>;

beforeEach(() => {
  palette = createMaterialPalette();
});
afterEach(() => palette.dispose());

function find(material: Material) {
  const entry = palette.find(material);
  if (!entry) {
    throw new Error("The material is not listed.");
  }
  return entry;
}

/** 共有の材質が読む表の、画素の値と大きさ。 */
function tableOf({ uniforms }: ReturnType<typeof rewriteShader>) {
  const table: unknown = uniforms["audioPalette"]?.value;
  if (!(table instanceof DataTexture)) {
    throw new Error("The palette table is missing.");
  }
  const { data, width, height } = table.image;
  return { table, values: [...(data ?? [])], stride: width * 4, height };
}

it("色や粗さだけが違う材質は 1 つの材質で描き、値を表の別の行に置く", () => {
  const red = new MeshStandardMaterial({
    color: 0xff_00_00,
    roughness: 0.25,
    metalness: 0.5,
  });
  const clear = new MeshPhysicalMaterial({
    color: 0x00_00_ff,
    ior: 1.75,
    specularIntensity: 0.5,
  });
  const first = find(red);
  const second = find(clear);
  expect(second.material).toBe(first.material);
  expect(second.row).not.toBe(first.row);
  expect(find(red)).toBe(first);
  const { values, stride } = tableOf(rewriteShader(first.material));
  const rowOf = ({ row }: typeof first) =>
    values.slice(row * stride, row * stride + 7);
  expect(rowOf(first)).toStrictEqual([1, 0, 0, 0.25, 0.5, 1.5, 1]);
  expect(rowOf(second)).toStrictEqual([0, 0, 1, 1, 0, 1.75, 0.5]);
});

it.each<[string, MeshStandardMaterialParameters]>([
  ["両面表示", { side: DoubleSide }],
  ["画像", { map: new Texture() }],
  ["発光", { emissive: new Color(0xff_ff_ff) }],
  ["アルファテスト", { alphaTest: 0.5 }],
  ["面のずらし", { polygonOffset: true }],
])("%s の設定が違う材質は分ける", (_, parameters) => {
  const plain = find(new MeshStandardMaterial());
  const special = find(new MeshStandardMaterial(parameters));
  expect(special.material).not.toBe(plain.material);
});

it("光沢の層や質感の有無で材質を分け、光沢のない物理材質は標準の材質で描く", () => {
  const plain = find(new MeshStandardMaterial());
  const coated = find(new MeshPhysicalMaterial({ clearcoat: 1 }));
  const finished = find(applySurfaceFinish(new MeshStandardMaterial()));
  const unlit = find(new MeshBasicMaterial());
  const shared = [plain, coated, finished, unlit].map(
    (entry) => entry.material
  );
  expect(new Set(shared).size).toBe(4);
  const rough = applySurfaceFinish(new MeshStandardMaterial(), {
    roughness: 0.3,
  });
  expect(find(rough).material).toBe(finished.material);
  expect(find(new MeshPhysicalMaterial()).material).toBe(plain.material);
  expect(plain.material).not.toBeInstanceOf(MeshPhysicalMaterial);
});

it("透過するガラスと専用の環境画像を持つ材質はまとめない", () => {
  const glass = new MeshPhysicalMaterial({ transmission: 1 });
  const mirror = new MeshStandardMaterial({ envMap: new Texture() });
  expect(palette.find(glass)).toBeUndefined();
  expect(palette.find(mirror)).toBeUndefined();
});

it("行が足りなくなると表を広げ、先に入れた値と参照を保つ", () => {
  const materials = Array.from(
    { length: 100 },
    (_, index) => new MeshStandardMaterial({ roughness: index / 128 })
  );
  const [first] = materials;
  if (!first) {
    throw new Error("Missing material.");
  }
  const shader = rewriteShader(find(first).material);
  const initial = tableOf(shader);
  const rows = materials.map((material) => find(material).row);
  // 先に用意したシェーダーも、広げた後の表を読む。
  const { table, values, stride, height } = tableOf(shader);
  expect(table).not.toBe(initial.table);
  expect(height).toBeGreaterThanOrEqual(100);
  expect(rows.map((row) => values[row * stride + 3])).toStrictEqual(
    materials.map(({ roughness }) => roughness)
  );
});

it("three.js のシェーダーにある値の宣言を、すべて表から引く形に替える", () => {
  const finished = applySurfaceFinish(new MeshStandardMaterial());
  const { vertexShader, fragmentShader } = rewriteShader(
    find(finished).material
  );
  for (const value of [
    "vec3 diffuse",
    "float roughness",
    "float metalness",
    "float ior",
    "float specularIntensity",
    "float audioSurfaceRoughness",
    "vec3 audioSurfaceScale",
    "float audioSurfaceRelief",
  ]) {
    expect(vertexShader).toContain(`varying ${value};`);
    expect(fragmentShader).toContain(`varying ${value};`);
    expect(fragmentShader).not.toContain(`uniform ${value};`);
  }
  expect(vertexShader).toContain("texelFetch(audioPalette");
  expect(vertexShader).toContain(
    "audioSurfacePosition = audioOriginalPosition"
  );
  expect(fragmentShader).toContain("audioSurfaceNoise(audioGrainPoint)");
  expect(fragmentShader).toContain(
    "normal = normalize(max(abs(audioSurfaceDet)"
  );
});

it("表面仕上げのない材質では、使わない値を頂点から受け渡さない", () => {
  const plain = find(new MeshStandardMaterial());
  const { vertexShader } = rewriteShader(plain.material);
  expect(vertexShader).toContain("varying float specularIntensity;");
  expect(vertexShader).not.toContain("audioSurface");
});

it("共有の材質と表を破棄し、元の材質は破棄しない", () => {
  const original = new MeshStandardMaterial();
  const { material } = find(original);
  const { table } = tableOf(rewriteShader(material));
  const disposed = vi.fn<() => void>();
  const originalDisposed = vi.fn<() => void>();
  material.addEventListener("dispose", disposed);
  table.addEventListener("dispose", disposed);
  original.addEventListener("dispose", originalDisposed);
  palette.dispose();
  expect(disposed).toHaveBeenCalledTimes(2);
  expect(originalDisposed).not.toHaveBeenCalled();
});
