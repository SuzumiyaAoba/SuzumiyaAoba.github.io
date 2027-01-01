import {
  Color,
  Matrix4,
  Mesh,
  PlaneGeometry,
  ShaderMaterial,
  Vector3,
} from "three";
import { glslHash, glslPerlin } from "./glsl";
import { glslLandscape } from "./landscape";
import type { landscape } from "./landscape";
import type { DemoContext } from "./types";

/** 地球の大気の値（単位 km）。 */
const PLANET_RADIUS = 6360;
const ATMOSPHERE_RADIUS = 6420;
const RAYLEIGH_HEIGHT = 8;
const MIE_HEIGHT = 1.2;
/** 波長 680 / 550 / 440 nm のレイリー散乱係数（1/km）。 */
const RAYLEIGH = new Vector3(5.8e-3, 13.5e-3, 33.1e-3);
const MIE = 21e-3;

/** 山並みの画像を読み、視点から山までの空気だけを積分する部分。 */
const landscapeGlsl = /* glsl */ `
  ${glslHash}
  ${glslPerlin}
  ${glslLandscape}
  uniform sampler2D uLandscape;
  uniform vec3 uSunLight;
  uniform vec3 uSkyLight;
`;

/**
 * 大気の単一散乱を画面全体に描く（Nishita 型の数値積分）。
 * uniforms: uSun（太陽の向き）, uRayleighScale, uMieScale, uG, uSpace（宇宙から見るか）
 * land を渡すと、山並みも同じ空気を通して描く（1 単位 = 1 km）。
 */
export function atmosphereSky(
  context: DemoContext,
  land?: ReturnType<typeof landscape>
) {
  const uniforms = {
    uSun: { value: new Vector3(0, 0.1, -1).normalize() },
    uRayleighScale: { value: 1 },
    uMieScale: { value: 1 },
    uG: { value: 0.76 },
    uSpace: { value: 0 },
    uExposure: { value: 1 },
    uFlat: { value: 0 },
    /** 地面（惑星の表面）の色。 */
    uGround: { value: new Color(0.03, 0.06, 0.1) },
    uLandscape: { value: land?.texture ?? null },
    /** 山に当たる日差しの色と、空全体から届く光の色。 */
    uSunLight: { value: new Color(1, 1, 1) },
    uSkyLight: { value: new Color(0.2, 0.2, 0.2) },
    uCameraWorld: { value: new Matrix4() },
    uProjectionInverse: { value: new Matrix4() },
  };
  const material = new ShaderMaterial({
    uniforms,
    defines: land ? { LANDSCAPE: land.samplesPerAxis } : {},
    depthWrite: false,
    depthTest: false,
    vertexShader: /* glsl */ `
      varying vec2 vNdc;
      void main() {
        vNdc = position.xy;
        gl_Position = vec4(position.xy, 1.0, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform vec3 uSun;
      uniform float uRayleighScale;
      uniform float uMieScale;
      uniform float uG;
      uniform float uSpace;
      uniform float uExposure;
      uniform float uFlat;
      uniform vec3 uGround;
      uniform mat4 uCameraWorld;
      uniform mat4 uProjectionInverse;
      varying vec2 vNdc;
      const float RP = ${PLANET_RADIUS.toFixed(1)};
      const float RA = ${ATMOSPHERE_RADIUS.toFixed(1)};
      const float HR = ${RAYLEIGH_HEIGHT.toFixed(1)};
      const float HM = ${MIE_HEIGHT.toFixed(1)};
      const vec3 BETA_R = vec3(${RAYLEIGH.x}, ${RAYLEIGH.y}, ${RAYLEIGH.z});
      const float BETA_M = ${MIE};
      const float PI = 3.14159265;
      vec2 sphere(vec3 ro, vec3 rd, float r) {
        float b = dot(ro, rd);
        float c = dot(ro, ro) - r * r;
        float h = b * b - c;
        if (h < 0.0) return vec2(1e9, -1e9);
        h = sqrt(h);
        return vec2(-b - h, -b + h);
      }
      // 惑星に当たるか（すれ違う場合と、後ろ側にある場合は当たらない）
      bool hitsPlanet(vec3 ro, vec3 rd) {
        float b = dot(ro, rd);
        return b < 0.0 && b * b >= dot(ro, ro) - RP * RP;
      }
      #ifdef LANDSCAPE
      ${landscapeGlsl}
      #endif
      // ro から rd の方向へ、from〜to の区間で散乱されて届く光。弱まる割合も返す
      vec3 scatter(vec3 ro, vec3 rd, float from, float to, out vec3 transmittance) {
        // uFlat = 1 のとき、波長による違いをなくす（全色を同じだけ散乱）
        vec3 betaR = mix(BETA_R, vec3(dot(BETA_R, vec3(1.0 / 3.0))), uFlat) * uRayleighScale;
        float betaM = BETA_M * uMieScale;
        float opticalR = 0.0;
        float opticalM = 0.0;
        vec3 sumR = vec3(0.0);
        vec3 sumM = vec3(0.0);
        const int STEPS = 24;
        const int LIGHT_STEPS = 8;
        // 大気の中から見るときは、空気の濃い近くほど細かく刻む
        float power = uSpace > 0.5 ? 1.0 : 2.0;
        float reach = max(to - from, 0.0);
        for (int i = 0; i < STEPS; i++) {
          float near = pow(float(i) / float(STEPS), power) * reach;
          float far = pow(float(i + 1) / float(STEPS), power) * reach;
          float stepSize = far - near;
          vec3 p = ro + rd * (from + 0.5 * (near + far));
          float height = length(p) - RP;
          float hr = exp(-height / HR) * stepSize;
          float hm = exp(-height / HM) * stepSize;
          opticalR += hr;
          opticalM += hm;
          // 太陽から p までの大気の厚み
          vec2 toSun = sphere(p, uSun, RA);
          if (hitsPlanet(p, uSun)) continue;
          float lightR = 0.0;
          float lightM = 0.0;
          for (int j = 0; j < LIGHT_STEPS; j++) {
            float a = float(j) / float(LIGHT_STEPS);
            float b = float(j + 1) / float(LIGHT_STEPS);
            float lightStep = (b * b - a * a) * toSun.y;
            vec3 q = p + uSun * (0.5 * (a * a + b * b) * toSun.y);
            float h = length(q) - RP;
            lightR += exp(-h / HR) * lightStep;
            lightM += exp(-h / HM) * lightStep;
          }
          vec3 tau = betaR * (opticalR + lightR) + betaM * 1.1 * (opticalM + lightM);
          vec3 attenuation = exp(-tau);
          sumR += attenuation * hr;
          sumM += attenuation * hm;
        }
        transmittance = exp(-(betaR * opticalR + betaM * 1.1 * opticalM));
        float mu = dot(rd, uSun);
        float phaseR = 3.0 / (16.0 * PI) * (1.0 + mu * mu);
        float g = uG;
        float phaseM = 3.0 / (8.0 * PI) * ((1.0 - g * g) * (1.0 + mu * mu)) / ((2.0 + g * g) * pow(1.0 + g * g - 2.0 * g * mu, 1.5));
        return 20.0 * (sumR * betaR * phaseR + sumM * betaM * phaseM);
      }
      vec3 skyAt(vec3 ro, vec3 rd) {
        vec2 atmosphere = sphere(ro, rd, RA);
        float from = max(atmosphere.x, 0.0);
        float to = atmosphere.y;
        bool hitGround = hitsPlanet(ro, rd);
        if (hitGround) to = sphere(ro, rd, RP).x;
        vec3 transmittance = vec3(1.0);
        vec3 color = to > from ? scatter(ro, rd, from, to, transmittance) : vec3(0.0);
        if (hitGround) {
          // 惑星の表面：太陽の当たり具合と、手前の大気による減衰
          float sunlit = max(dot(normalize(ro + rd * to), uSun), 0.0);
          return color + uGround * sunlit * 3.0 * transmittance;
        }
        // 太陽の円盤
        return color + smoothstep(0.99985, 0.99993, dot(rd, uSun)) * 40.0 * transmittance;
      }
      void main() {
        vec4 view = uProjectionInverse * vec4(vNdc, 1.0, 1.0);
        vec3 rd = normalize((uCameraWorld * vec4(view.xyz / view.w, 0.0)).xyz);
        vec3 color = vec3(0.0);
        #ifdef LANDSCAPE
        // 画素に含まれる標本のうち、山に当たったものの色と距離を平均する
        vec3 eye = uCameraWorld[3].xyz;
        vec3 ro = vec3(0.0, RP + eye.y, 0.0);
        vec3 surface = vec3(0.0);
        float away = 0.0;
        float covered = 0.0;
        ivec2 corner = ivec2(gl_FragCoord.xy) * LANDSCAPE;
        for (int j = 0; j < LANDSCAPE; j++) {
          for (int i = 0; i < LANDSCAPE; i++) {
            vec4 land = texelFetch(uLandscape, corner + ivec2(i, j), 0);
            if (land.a <= 0.0) continue;
            surface += landscapeColor(eye + rd * land.a, land.xyz, land.a, uSun, uSunLight, uSkyLight);
            away += land.a;
            covered += 1.0;
          }
        }
        float share = covered / float(LANDSCAPE * LANDSCAPE);
        if (covered > 0.0) {
          vec3 transmittance;
          vec3 air = scatter(ro, rd, 0.0, away / covered, transmittance);
          color += (surface / covered * transmittance + air) * share;
        }
        if (share < 1.0) color += skyAt(ro, rd) * (1.0 - share);
        #else
        if (uSpace > 0.5) {
          // 高度 420 km の軌道から、地球の縁を見下ろす
          vec3 zoomed = normalize((uCameraWorld * vec4(view.xy / view.w * 0.6, view.z / view.w, 0.0)).xyz);
          const float TILT = 0.41;
          rd = vec3(
            zoomed.x,
            zoomed.y * cos(TILT) + zoomed.z * sin(TILT),
            zoomed.z * cos(TILT) - zoomed.y * sin(TILT)
          );
          color = skyAt(vec3(0.0, RP + 420.0, 0.0), rd);
        } else {
          color = skyAt(vec3(0.0, RP + 0.2, 0.0), rd);
        }
        #endif
        gl_FragColor = vec4(color * uExposure, 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }
    `,
  });
  const mesh = new Mesh(new PlaneGeometry(2, 2), material);
  mesh.frustumCulled = false;
  mesh.renderOrder = -100;
  mesh.onBeforeRender = (_renderer, _scene, camera) => {
    uniforms.uCameraWorld.value.copy(camera.matrixWorld);
    uniforms.uProjectionInverse.value.copy(camera.projectionMatrixInverse);
  };
  context.scene.add(mesh);
  return Object.assign(mesh, { uniforms });
}

/** 地上に届く太陽光の色（大気を通り抜けた後の透過率）。 */
export function sunlightColor(
  sun: Vector3,
  rayleighScale: number,
  mieScale: number,
  out = new Color(),
  flat = false
) {
  const origin = new Vector3(0, PLANET_RADIUS + 0.2, 0);
  const b = origin.dot(sun);
  const c = origin.lengthSq() - ATMOSPHERE_RADIUS * ATMOSPHERE_RADIUS;
  const length = -b + Math.sqrt(Math.max(b * b - c, 0));
  const steps = 24;
  let opticalR = 0;
  let opticalM = 0;
  const point = new Vector3();
  for (let index = 0; index < steps; index++) {
    // 空気の濃い近くほど細かく刻む
    const near = (index / steps) ** 2 * length;
    const far = ((index + 1) / steps) ** 2 * length;
    point.copy(origin).addScaledVector(sun, (near + far) / 2);
    const height = point.length() - PLANET_RADIUS;
    if (height < 0) {
      return out.setRGB(0, 0, 0);
    }
    opticalR += Math.exp(-height / RAYLEIGH_HEIGHT) * (far - near);
    opticalM += Math.exp(-height / MIE_HEIGHT) * (far - near);
  }
  const average = (RAYLEIGH.x + RAYLEIGH.y + RAYLEIGH.z) / 3;
  const tau = (beta: number) =>
    (flat ? average : beta) * rayleighScale * opticalR +
    MIE * mieScale * 1.1 * opticalM;
  return out.setRGB(
    Math.exp(-tau(RAYLEIGH.x)),
    Math.exp(-tau(RAYLEIGH.y)),
    Math.exp(-tau(RAYLEIGH.z))
  );
}
