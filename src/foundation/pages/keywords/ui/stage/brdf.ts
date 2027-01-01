import {
  BufferAttribute,
  Color,
  DoubleSide,
  Mesh,
  MeshBasicMaterial,
  SphereGeometry,
  Vector3,
} from "three";
import { clamp } from "./kit";

/**
 * CPU 側で反射モデルを評価する関数群（グラフや反射分布の立体表示に使う）。
 * 角度はすべてラジアン、粗さ roughness は見た目の粗さ（α = roughness²）。
 */

/** GGX（Trowbridge–Reitz）の法線分布関数 D。 */
export function ggxD(cosH: number, roughness: number) {
  const alpha = Math.max(roughness * roughness, 1e-3);
  const a2 = alpha * alpha;
  const d = cosH * cosH * (a2 - 1) + 1;
  return a2 / (Math.PI * d * d);
}

/** Beckmann 分布。 */
export function beckmannD(cosH: number, roughness: number) {
  const alpha = Math.max(roughness * roughness, 1e-3);
  const c2 = Math.max(cosH * cosH, 1e-6);
  const tan2 = (1 - c2) / c2;
  return (
    Math.exp(-tan2 / (alpha * alpha)) / (Math.PI * alpha * alpha * c2 * c2)
  );
}

/** 正規化した Blinn-Phong 分布（粗さから指数を決める一般的な対応）。 */
export function blinnPhongD(cosH: number, roughness: number) {
  const alpha = Math.max(roughness * roughness, 1e-3);
  const exponent = 2 / (alpha * alpha) - 2;
  return ((exponent + 2) / (2 * Math.PI)) * Math.max(cosH, 0) ** exponent;
}

/** Smith の幾何減衰（GGX 用、高さ相関なしの近似）。 */
function smithG(cosL: number, cosV: number, roughness: number) {
  const k = ((roughness + 1) * (roughness + 1)) / 8;
  const g1 = (c: number) => c / (c * (1 - k) + k);
  return g1(Math.max(cosL, 1e-4)) * g1(Math.max(cosV, 1e-4));
}

/** Schlick のフレネル近似。 */
export const schlick = (cosTheta: number, f0: number) =>
  f0 + (1 - f0) * (1 - clamp(cosTheta)) ** 5;

/** 物理ベースの BRDF（Cook-Torrance の鏡面 + Lambert の拡散）を 1 チャンネルで評価する。 */
export function cookTorrance(
  normal: Vector3,
  light: Vector3,
  view: Vector3,
  options: {
    roughness: number;
    metalness: number;
    albedo: number;
    diffuse?: boolean;
    specular?: boolean;
  }
) {
  const cosL = normal.dot(light);
  const rawV = normal.dot(view);
  if (cosL <= 0 || rawV <= 0) {
    return 0;
  }
  const cosV = Math.max(rawV, 0.02);
  const half = light.clone().add(view).normalize();
  const cosH = Math.max(normal.dot(half), 0);
  const cosVH = Math.max(view.dot(half), 0);
  const f0 =
    options.metalness * options.albedo + (1 - options.metalness) * 0.04;
  const fresnel = schlick(cosVH, f0);
  const specular =
    (ggxD(cosH, options.roughness) *
      smithG(cosL, cosV, options.roughness) *
      fresnel) /
    (4 * cosL * cosV);
  const diffuse =
    ((1 - fresnel) * (1 - options.metalness) * options.albedo) / Math.PI;
  return (
    (options.diffuse === false ? 0 : diffuse) +
    (options.specular === false ? 0 : specular)
  );
}

/** 反射率を積分するときの標本数（縦横それぞれ）。 */
const ALBEDO_SAMPLES = 24;

/**
 * 入射した光のうち、鏡面と拡散を合わせて何割が返るか（反射率を半球で積分した値）。
 * 鏡面は GGX、拡散は余弦に比例した向きを選んで平均する。
 */
export function reflectedFraction(
  cosL: number,
  options: {
    roughness: number;
    metalness: number;
    albedo: number;
    diffuse?: boolean;
    specular?: boolean;
  }
) {
  const alpha = Math.max(options.roughness * options.roughness, 1e-3);
  const f0 =
    options.metalness * options.albedo + (1 - options.metalness) * 0.04;
  const light = new Vector3(
    Math.sqrt(Math.max(0, 1 - cosL * cosL)),
    Math.max(cosL, 1e-3),
    0
  );
  const half = new Vector3();
  const out = new Vector3();
  let specular = 0;
  let diffuse = 0;
  for (let i = 0; i < ALBEDO_SAMPLES; i++) {
    for (let j = 0; j < ALBEDO_SAMPLES; j++) {
      const u = (i + 0.5) / ALBEDO_SAMPLES;
      const phi = ((j + 0.5) / ALBEDO_SAMPLES) * Math.PI * 2;
      const theta = Math.atan(alpha * Math.sqrt(u / (1 - u)));
      half.setFromSphericalCoords(1, theta, phi);
      const cosLH = Math.max(light.dot(half), 0);
      out
        .copy(half)
        .multiplyScalar(2 * cosLH)
        .sub(light);
      if (out.y > 0) {
        specular +=
          (smithG(light.y, out.y, options.roughness) *
            schlick(cosLH, f0) *
            cosLH) /
          (half.y * light.y);
      }
      out.setFromSphericalCoords(1, Math.asin(Math.sqrt(u)), phi);
      half.copy(out).add(light).normalize();
      diffuse +=
        (1 - schlick(light.dot(half), f0)) *
        (1 - options.metalness) *
        options.albedo;
    }
  }
  const count = ALBEDO_SAMPLES * ALBEDO_SAMPLES;
  return (
    ((options.specular === false ? 0 : specular) +
      (options.diffuse === false ? 0 : diffuse)) /
    count
  );
}

/**
 * 反射分布（ローブ）を半球の変形で表す立体。
 * update(value) に出射方向 → 値の関数を渡すと、各方向の半径をその値に合わせる。
 */
export function lobeMesh(options: { radius?: number; segments?: number } = {}) {
  const segments = options.segments ?? 64;
  const geometry = new SphereGeometry(
    1,
    segments,
    segments / 2,
    0,
    Math.PI * 2,
    0,
    Math.PI / 2
  );
  const position = geometry.getAttribute("position");
  const directions = Array.from({ length: position.count }, (_, index) =>
    new Vector3(
      position.getX(index),
      position.getY(index),
      position.getZ(index)
    ).normalize()
  );
  const colors = new Float32Array(position.count * 3);
  geometry.setAttribute("color", new BufferAttribute(colors, 3));
  const mesh = new Mesh(
    geometry,
    new MeshBasicMaterial({
      vertexColors: true,
      transparent: true,
      opacity: 0.82,
      side: DoubleSide,
      depthWrite: false,
    })
  );
  const low = new Color("#1d3b8f");
  const high = new Color("#ffd27a");
  const tint = new Color();
  const scale = options.radius ?? 1;
  const update = (value: (direction: Vector3) => number) => {
    let max = 1e-6;
    const values = directions.map((direction) => {
      const v = Math.max(0, value(direction));
      max = Math.max(max, v);
      return v;
    });
    for (const [index, direction] of directions.entries()) {
      const v = values[index] ?? 0;
      const radius = scale * Math.sqrt(v / max);
      position.setXYZ(
        index,
        direction.x * radius,
        direction.y * radius,
        direction.z * radius
      );
      tint.copy(low).lerp(high, Math.sqrt(v / max));
      colors[index * 3] = tint.r;
      colors[index * 3 + 1] = tint.g;
      colors[index * 3 + 2] = tint.b;
    }
    position.needsUpdate = true;
    const color = geometry.getAttribute("color");
    color.needsUpdate = true;
    geometry.computeBoundingSphere();
    return max;
  };
  return Object.assign(mesh, { update });
}
