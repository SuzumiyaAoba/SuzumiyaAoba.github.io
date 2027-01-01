import {
  Matrix4,
  NearestFilter,
  ShaderMaterial,
  Vector2,
  Vector4,
} from "three";
import { glslHash, glslPerlin } from "./glsl";
import { fullscreenPass, fullscreenVertex, screenTarget } from "./post";
import type { DemoContext } from "./types";

/**
 * 遠景の山並み（1 単位 = 1 km）。
 * 地形の形は 1 度だけレイマーチングで求めて画像に残し（法線と距離）、
 * 日差しと空気の効果は、その画像を読むシェーダーが毎フレーム計算する。
 * 視点は固定（camera.orbit を false）にして使う。
 */

/** 雑音の山とは別に、決まった場所に置く山。 */
export type Peak = { x: number; z: number; height: number; radius: number };

const MAX_PEAKS = 4;
/** 地形を作る範囲（カメラからの距離、km）。 */
const REACH = 60;

/** 画素の座標から視線の向きを求める。uProjectionInverse と uCameraWorld を使う。 */
export const glslViewRay = /* glsl */ `
  uniform mat4 uProjectionInverse;
  uniform mat4 uCameraWorld;
  vec3 viewRay(vec2 uv) {
    vec4 view = uProjectionInverse * vec4(uv * 2.0 - 1.0, 1.0, 1.0);
    return normalize((uCameraWorld * vec4(view.xyz / view.w, 0.0)).xyz);
  }
`;

/** 地形の色と日差しの計算。先に glslHash と glslPerlin を読み込む。 */
export const glslLandscape = /* glsl */ `
  // 標高（p.y、km）と傾き（n.y）から、森・草地・岩・雪を塗り分ける
  vec3 landscapeAlbedo(vec3 p, vec3 n, float away) {
    float patches = perlin2(p.xz * 1.7) * 0.7 + perlin2(p.xz * 6.1) * 0.4;
    vec3 color = mix(vec3(0.03, 0.052, 0.02), vec3(0.075, 0.095, 0.034), clamp(patches + 0.5, 0.0, 1.0));
    vec3 rock = vec3(0.19, 0.17, 0.15) * (0.9 + patches * 0.6);
    // 近くの急な面は木の側面なので、岩にしない
    float cliff = (1.0 - smoothstep(0.58, 0.78, n.y)) * smoothstep(2.4, 4.0, away);
    float bare = max(cliff, smoothstep(1.7, 2.5, p.y + patches * 0.8));
    color = mix(color, rock, bare);
    float snow = smoothstep(2.5, 3.1, p.y + patches * 0.9) * smoothstep(0.45, 0.7, n.y);
    return mix(color, vec3(0.8, 0.84, 0.88), snow);
  }
  // away：視点からの距離、sunLight：日差しの色、skyLight：空全体から届く光の色
  vec3 landscapeColor(vec3 p, vec3 n, float away, vec3 sunDirection, vec3 sunLight, vec3 skyLight) {
    float sun = max(dot(n, sunDirection), 0.0);
    float open = 0.35 + 0.65 * n.y * n.y;
    return landscapeAlbedo(p, n, away) * (sunLight * sun + skyLight * open);
  }
`;

export function landscape(
  context: DemoContext,
  options: {
    /** 雑音の読み出し位置。デモごとに変えると別の地形になる。 */
    offset: readonly [number, number];
    /** 山の高さ（km）。手前の高さと、1 km 離れるごとの増え方。 */
    relief: readonly [number, number];
    peaks: readonly Peak[];
  }
) {
  const { renderer, camera } = context;
  // 画素の粗い画面では 2×2 の標本を取り、合成のときに平均する
  const samplesPerAxis = renderer.getPixelRatio() < 2 ? 2 : 1;
  const target = screenTarget(context, { scale: samplesPerAxis });
  target.texture.minFilter = NearestFilter;
  target.texture.magFilter = NearestFilter;
  /** 画面から視線を求めるための行列。合成側のマテリアルと共有する。 */
  const view = {
    uProjectionInverse: { value: new Matrix4() },
    uCameraWorld: { value: new Matrix4() },
  };
  const uniforms = {
    ...view,
    uOffset: { value: new Vector2(...options.offset) },
    uRelief: { value: new Vector2(...options.relief) },
    uPeaks: {
      value: Array.from({ length: MAX_PEAKS }, (_, index) => {
        const peak = options.peaks[index];
        return peak
          ? new Vector4(peak.x, peak.z, peak.height, peak.radius)
          : new Vector4(0, 0, 0, 1);
      }),
    },
  };
  const pass = fullscreenPass(
    context,
    new ShaderMaterial({
      uniforms,
      depthTest: false,
      depthWrite: false,
      vertexShader: fullscreenVertex,
      fragmentShader: /* glsl */ `
        ${glslHash}
        ${glslPerlin}
        ${glslViewRay}
        uniform vec2 uOffset;
        uniform vec2 uRelief;
        uniform vec4 uPeaks[${MAX_PEAKS}];
        varying vec2 vUv;
        const float REACH = ${REACH.toFixed(1)};
        const float CELL = 0.014;
        // 尾根が立った雑音（0〜1 程度）
        float ridged(vec2 p, int octaves) {
          float sum = 0.0;
          float amplitude = 0.55;
          float carry = 1.0;
          for (int i = 0; i < 11; i++) {
            if (i >= octaves) break;
            float n = 1.0 - min(abs(perlin2(p)) * 1.9, 1.0);
            n *= n;
            sum += n * amplitude * carry;
            carry = clamp(n * 1.5, 0.0, 1.0);
            p = mat2(1.62, 1.18, -1.18, 1.62) * p + vec2(7.3, 2.1);
            amplitude *= 0.5;
          }
          return sum;
        }
        // 近くの斜面に、14 m ごとに 1 本ずつ針葉樹を立てる
        float forest(vec2 p) {
          vec2 q = p / CELL;
          vec2 cell = floor(q);
          float top = 0.0;
          for (int j = -1; j <= 1; j++) {
            for (int i = -1; i <= 1; i++) {
              vec2 id = cell + vec2(float(i), float(j));
              vec2 random = hash22(id);
              float height = 0.011 + 0.012 * random.x;
              float away = length(q - id - 0.2 - 0.6 * random) * CELL;
              top = max(top, height * (1.0 - away / (height * 0.36)));
            }
          }
          return top;
        }
        float terrain(vec2 p, vec2 eye, int octaves) {
          float away = length(p - eye);
          float relief = (uRelief.x + uRelief.y * away) * (1.0 - smoothstep(42.0, 58.0, away));
          // 遠くの高い山ほど、尾根の間隔も広くする
          float wide = smoothstep(5.0, 20.0, away);
          float height = 0.0;
          if (wide < 1.0) height += (1.0 - wide) * ridged(p * 0.2 + uOffset, octaves);
          if (wide > 0.0) height += wide * ridged(p * 0.085 + uOffset, octaves);
          height *= relief;
          for (int i = 0; i < ${MAX_PEAKS}; i++) {
            float slope = max(1.0 - length(p - uPeaks[i].xy) / uPeaks[i].w, 0.0);
            height += uPeaks[i].z * pow(slope, 1.4);
          }
          if (away < 4.0) height += forest(p) * (1.0 - smoothstep(2.4, 4.0, away));
          return height;
        }
        void main() {
          vec3 origin = uCameraWorld[3].xyz;
          vec3 ray = viewRay(vUv);
          float t = 0.2;
          float before = 0.2;
          bool hit = false;
          for (int i = 0; i < 420; i++) {
            vec3 p = origin + ray * t;
            if (t > REACH || (ray.y > 0.0 && p.y > 7.0)) break;
            float gap = p.y - terrain(p.xz, origin.xz, 8);
            if (gap < 0.0) {
              hit = true;
              break;
            }
            before = t;
            t += max(gap * 0.35, 0.0009 * t);
          }
          if (!hit) {
            gl_FragColor = vec4(0.0);
            return;
          }
          // 地面をまたいだ区間を 2 分して、交点を詰める
          for (int i = 0; i < 6; i++) {
            float middle = 0.5 * (before + t);
            vec3 p = origin + ray * middle;
            if (p.y < terrain(p.xz, origin.xz, 8)) t = middle;
            else before = middle;
          }
          vec3 p = origin + ray * t;
          vec2 e = vec2(max(0.0007 * t, 0.0004), 0.0);
          float dx = terrain(p.xz + e.xy, origin.xz, 10) - terrain(p.xz - e.xy, origin.xz, 10);
          float dz = terrain(p.xz + e.yx, origin.xz, 10) - terrain(p.xz - e.yx, origin.xz, 10);
          gl_FragColor = vec4(normalize(vec3(-dx, 2.0 * e.x, -dz)), t);
        }
      `,
    })
  );
  let stale = true;
  context.onResize(() => {
    stale = true;
  });
  return {
    /** rgb = 法線、a = 視点からの距離（km）。a が 0 の画素は空。 */
    texture: target.texture,
    /** 1 画素に含まれる標本の数（縦横それぞれ）。 */
    samplesPerAxis,
    view,
    /** 描画の前に毎フレーム呼ぶ。大きさが変わったときだけ描き直す。 */
    prepare() {
      if (!stale) {
        return;
      }
      stale = false;
      camera.updateMatrixWorld();
      view.uProjectionInverse.value.copy(camera.projectionMatrixInverse);
      view.uCameraWorld.value.copy(camera.matrixWorld);
      pass.render(renderer, target);
      renderer.setRenderTarget(null);
    },
  };
}
