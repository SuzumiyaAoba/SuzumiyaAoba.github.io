import {
  Color,
  DataTexture,
  FloatType,
  MeshBasicMaterial,
  MeshPhysicalMaterial,
  MeshStandardMaterial,
  Texture,
} from "three";
import type { Material, WebGLProgramParametersWithUniforms } from "three";
import { addSurfaceFinish, surfaceFinishOf } from "./scene/surface-finish";

type ListedMaterial = MeshBasicMaterial | MeshStandardMaterial;
type Entry = {
  /** 表から値を引く、共有の材質。 */
  material: Material;
  row: number;
};

/** 1 行に使う画素の数。1 画素に 4 つの値が入る。 */
const rowPixels = 3;
const rowValues = rowPixels * 4;
const initialRows = 64;

// 表から引く値と、その置き場所。uniform の宣言だけを差し替え、three.js の計算式は
// そのまま使う。
const listedValues = [
  { type: "vec3", name: "diffuse", source: "audioRowStart.rgb" },
  { type: "float", name: "roughness", source: "audioRowStart.a" },
  { type: "float", name: "metalness", source: "audioRowMiddle.r" },
  { type: "float", name: "ior", source: "audioRowMiddle.g" },
  { type: "float", name: "specularIntensity", source: "audioRowMiddle.b" },
  { type: "float", name: "audioSurfaceRoughness", source: "audioRowMiddle.a" },
  { type: "vec3", name: "audioSurfaceScale", source: "audioRowEnd.rgb" },
  { type: "float", name: "audioSurfaceRelief", source: "audioRowEnd.a" },
];

const ignoredKeys = new Set([
  // 表に入れる値
  "color",
  "roughness",
  "metalness",
  "ior",
  "specularIntensity",
  // 描画結果に関わらない値。質感の処理は surfaceFinishOf で見分ける。
  "_listeners",
  "uuid",
  "name",
  "type",
  "defines",
  "userData",
  "onBeforeCompile",
  "customProgramCacheKey",
  // 場面全体の環境光を使うので、材質ごとの強さは効かない。
  "envMapIntensity",
]);

function describe(value: unknown) {
  if (value instanceof Texture) {
    return value.uuid;
  }
  return JSON.stringify(value instanceof Color ? value.toArray() : value);
}

const standardKeys = new Set(Object.keys(new MeshStandardMaterial()));
const defaults = new Map(
  Object.entries(new MeshPhysicalMaterial()).map(([key, value]) => [
    key,
    describe(value),
  ])
);

/** 表に入れる値のほかに、既定値から変えた項目。 */
function changedEntries(material: ListedMaterial) {
  return Object.entries(material).flatMap(([key, value]) => {
    const description = ignoredKeys.has(key) ? undefined : describe(value);
    return description === undefined || description === defaults.get(key)
      ? []
      : [{ key, description }];
  });
}

function isListed(material: Material): material is ListedMaterial {
  return (
    (material instanceof MeshStandardMaterial ||
      material instanceof MeshBasicMaterial) &&
    material.envMap === null &&
    !(material instanceof MeshPhysicalMaterial && material.transmission > 0)
  );
}

function rowOf(material: ListedMaterial) {
  const isStandard = material instanceof MeshStandardMaterial;
  const isPhysical = material instanceof MeshPhysicalMaterial;
  const finish = surfaceFinishOf(material);
  return [
    ...material.color.toArray(),
    isStandard ? material.roughness : 1,
    isStandard ? material.metalness : 0,
    isPhysical ? material.ior : 1.5,
    isPhysical ? material.specularIntensity : 1,
    finish?.roughness ?? 0,
    ...(finish?.scale ?? [0, 0, 0]),
    finish?.relief ?? 0,
  ];
}

/** 頂点の持つ行番号で表を引き、材質ごとの uniform の代わりに渡す。 */
function readRow(
  shader: WebGLProgramParametersWithUniforms,
  table: { value: DataTexture }
) {
  // 表面仕上げのない材質などでは、計算に使わない値を受け渡さない。
  const values = listedValues.filter(({ type, name }) =>
    shader.fragmentShader.includes(`uniform ${type} ${name};`)
  );
  shader.uniforms["audioPalette"] = table;
  shader.vertexShader = shader.vertexShader
    .replace(
      "#include <common>",
      `#include <common>
attribute float audioMaterial;
uniform sampler2D audioPalette;
${values.map(({ type, name }) => `varying ${type} ${name};`).join("\n")}`
    )
    .replace(
      "#include <begin_vertex>",
      `#include <begin_vertex>
int audioRow = int(audioMaterial);
vec4 audioRowStart = texelFetch(audioPalette, ivec2(0, audioRow), 0);
vec4 audioRowMiddle = texelFetch(audioPalette, ivec2(1, audioRow), 0);
vec4 audioRowEnd = texelFetch(audioPalette, ivec2(2, audioRow), 0);
${values.map(({ name, source }) => `${name} = ${source};`).join("\n")}`
    );
  for (const { type, name } of values) {
    shader.fragmentShader = shader.fragmentShader.replace(
      `uniform ${type} ${name};`,
      `varying ${type} ${name};`
    );
  }
}

function createTable(values: Float32Array<ArrayBuffer>) {
  const rows = values.length / rowValues;
  return new DataTexture(values, rowPixels, rows, undefined, FloatType);
}

/**
 * 色や粗さの値だけが違う材質を、1 つの材質で描けるようにする。
 * 値は表に並べ、頂点の audioMaterial 属性に行番号を持たせて引く。
 */
export function createMaterialPalette() {
  const entries = new Map<Material, Entry>();
  const families = new Map<string, Material>();
  let values = new Float32Array(initialRows * rowValues);
  const table = { value: createTable(values) };

  const shareMaterial = (material: ListedMaterial) => {
    const finish = surfaceFinishOf(material);
    const changes = changedEntries(material);
    // 光沢の層などを使わない物理材質は、標準の材質と同じ計算になる。
    const isPlain =
      material instanceof MeshStandardMaterial &&
      changes.every(({ key }) => standardKeys.has(key));
    const family = JSON.stringify([
      isPlain ? "plain" : material.type,
      finish !== undefined,
      changes,
    ]);
    const known = families.get(family);
    if (known) {
      return known;
    }
    const shared = isPlain
      ? new MeshStandardMaterial().copy(material)
      : material.clone();
    if (isPlain) {
      // ior と specularIntensity を使う計算を有効にする。
      shared.defines = { STANDARD: "", PHYSICAL: "" };
    }
    shared.customProgramCacheKey = () =>
      finish ? "audio-palette-finish" : "audio-palette";
    shared.onBeforeCompile = (shader) => {
      if (finish) {
        addSurfaceFinish(shader, finish);
      }
      readRow(shader, table);
    };
    families.set(family, shared);
    return shared;
  };

  const addRow = (material: ListedMaterial) => {
    const row = entries.size;
    if (row * rowValues >= values.length) {
      const larger = new Float32Array(values.length * 2);
      larger.set(values);
      values = larger;
      table.value.dispose();
      table.value = createTable(values);
    }
    values.set(rowOf(material), row * rowValues);
    table.value.needsUpdate = true;
    return row;
  };

  return {
    /** 共有の材質と行番号。まとめられない材質では undefined を返す。 */
    find(material: Material) {
      const known = entries.get(material);
      if (known || !isListed(material)) {
        return known;
      }
      const entry = {
        material: shareMaterial(material),
        row: addRow(material),
      };
      entries.set(material, entry);
      return entry;
    },
    dispose() {
      for (const material of families.values()) {
        material.dispose();
      }
      table.value.dispose();
      families.clear();
      entries.clear();
    },
  };
}
