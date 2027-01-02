import {
  BufferGeometry,
  DataTexture,
  Float32BufferAttribute,
  LinearFilter,
  LinearMipmapLinearFilter,
  RedFormat,
  RepeatWrapping,
  RGFormat,
  SRGBColorSpace,
  Vector3,
} from "three";
import type { clearMgPadPerforations } from "./clear-mg-geometry";
import { createNoiseRows, createRandom } from "./value-noise";

type SurfacePoint = (u: number, v: number) => Vector3;
type Perforations = ReturnType<typeof clearMgPadPerforations>;

function fabricNoise(cells: number, size: number) {
  const random = createRandom(cells * 603);
  const samples = Float64Array.from({ length: cells * cells }, random);
  return createNoiseRows(samples, cells, size);
}

/** 起毛の濃淡・繊維の高さ・粗さを別々の色空間で扱う。 */
export function createClearMgFabricTextures() {
  const size = 512;
  const color = new Uint8Array(size * size * 4);
  const height = new Uint8Array(size * size);
  const roughness = new Uint8Array(size * size * 2);
  const readNap = fabricNoise(24, size);
  const readClump = fabricNoise(64, size);
  const naps = new Float64Array(size);
  const clumps = new Float64Array(size);
  const random = createRandom(603);
  for (let y = 0; y < size; y += 1) {
    readNap(y, naps);
    readClump(y, clumps);
    for (let x = 0; x < size; x += 1) {
      const fiber = random();
      const nap = naps[x] ?? 0;
      const clump = clumps[x] ?? 0;
      const index = y * size + x;
      const shade = 183 + nap * 38 + clump * 18 + fiber * 16;
      color[index * 4] = shade;
      color[index * 4 + 1] = shade;
      color[index * 4 + 2] = shade;
      color[index * 4 + 3] = 255;
      height[index] = 85 + clump * 48 + fiber * 100;
      roughness[index * 2 + 1] = 231 + nap * 14 + fiber * 10;
    }
  }
  const textures = {
    color: new DataTexture(color, size, size),
    // 凹凸は R、粗さは G だけが読まれる。
    height: new DataTexture(height, size, size, RedFormat),
    roughness: new DataTexture(roughness, size, size, RGFormat),
  };
  textures.color.colorSpace = SRGBColorSpace;
  for (const texture of Object.values(textures)) {
    texture.wrapS = RepeatWrapping;
    texture.wrapT = RepeatWrapping;
    texture.repeat.set(8, 2);
    texture.magFilter = LinearFilter;
    texture.minFilter = LinearMipmapLinearFilter;
    texture.generateMipmaps = true;
    texture.anisotropy = 8;
    texture.needsUpdate = true;
  }
  return textures;
}

/** 一周する座標の、近いほうの差。 */
function turnBetween(first: number, second: number) {
  const delta = Math.abs(first - second);
  return Math.min(delta, Math.PI * 2 - delta);
}

/** 穴とその縁に当たるかを調べる関数を返す。穴は段に並ぶので、近い段の穴だけを比べる。 */
function createPerforationTest(perforations: Perforations) {
  // 穴の大きさに対する、起毛を植えない範囲の二乗。
  const limit = 1.2;
  const rows = new Map<number, Perforations>();
  for (const hole of perforations) {
    const row = rows.get(hole.v) ?? [];
    row.push(hole);
    rows.set(hole.v, row);
  }
  const reach =
    Math.max(...perforations.map(({ radiusV }) => radiusV)) * Math.sqrt(limit);
  return (u: number, v: number) => {
    for (const [height, holes] of rows) {
      const dv = turnBetween(v, height);
      const isPerforated =
        dv < reach &&
        holes.some((hole) => {
          const du = turnBetween(u, hole.u);
          return (du / hole.radiusU) ** 2 + (dv / hole.radiusV) ** 2 < limit;
        });
      if (isPerforated) {
        return true;
      }
    }
    return false;
  };
}

/** 赤いクッションの短い起毛。一本ずつ向きを変え、輪郭にも柔らかさを残す。 */
export function createClearMgPile(
  pointAt: SurfacePoint,
  perforations: Perforations
) {
  const positions: number[] = [];
  const isPerforated = createPerforationTest(perforations);
  const random = createRandom(245);
  for (let fiber = 0; fiber < 6500; fiber += 1) {
    const u = random() * Math.PI * 2;
    const v = random() * Math.PI * 2;
    if (isPerforated(u, v)) {
      continue;
    }
    const point = pointAt(u, v);
    const tangent = pointAt(u + 0.001, v)
      .sub(point)
      .normalize();
    const bitangent = pointAt(u, v + 0.001)
      .sub(point)
      .normalize();
    const normal = new Vector3().crossVectors(tangent, bitangent).normalize();
    const angle = random() * Math.PI * 2;
    const direction = tangent
      .multiplyScalar(Math.cos(angle))
      .addScaledVector(bitangent, Math.sin(angle));
    const base = point.clone().addScaledVector(normal, 0.015);
    const tip = base
      .clone()
      .addScaledVector(normal, 0.08 + random() * 0.14)
      .addScaledVector(direction, 0.055);
    const left = base.clone().addScaledVector(direction, -0.025);
    const right = base.clone().addScaledVector(direction, 0.025);
    for (const vertex of [left, right, tip]) {
      positions.push(vertex.x, vertex.y, vertex.z);
    }
  }
  const geometry = new BufferGeometry();
  geometry.setAttribute("position", new Float32BufferAttribute(positions, 3));
  geometry.computeVertexNormals();
  return geometry;
}
