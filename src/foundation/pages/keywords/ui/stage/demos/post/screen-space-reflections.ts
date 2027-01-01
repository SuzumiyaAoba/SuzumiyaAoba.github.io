import { DirectionalLight, Matrix4, ShaderMaterial, Vector2 } from "three";
import { palette } from "../../kit";
import {
  fullscreenPass,
  fullscreenVertex,
  renderNormals,
  screenTarget,
  showcaseScene,
} from "../../post";
import type { DemoModule, DemoParams } from "../../types";

const MAX_STEPS = 96;
/** 光線を伸ばす長さ（m）。 */
const RAY_LENGTH = 24;
/** 物の厚みとみなす奥行き（m）。これより奥を通る光線は、裏を抜けたものとする。 */
const THICKNESS = 0.4;

const views = { final: 0, reflection: 1, off: 2 } as const;
type View = keyof typeof views;
const isView = (value: unknown): value is View =>
  typeof value === "string" && Object.hasOwn(views, value);

function describe(params: DemoParams, view: View) {
  if (view === "off" || Number(params["strength"]) === 0) {
    return "反射のない床。柱も像も床に映らず、乾いた石畳に見える。";
  }
  if (Number(params["steps"]) < 20) {
    return "歩数が少なく、光線の 1 歩が長い。細いネオンや遠くの柱を飛び越え、映り込みがざらつく。";
  }
  if (params["fade"] !== true) {
    return "端で薄めない絵。画面の上へ出た光線は色を拾えず、柱の映り込みがそこで途切れる。";
  }
  return view === "reflection"
    ? "床から出した光線が拾った色だけの画像。画面に映っていない、柱の上端や球の裏側は拾えない。"
    : "床の画素から反射の向きへ光線を進め、深度と比べて、当たった場所の画面の色を映す。";
}

export const demo: DemoModule = {
  alt: "濡れた床にネオンや柱が映り込む様子を、描き終えた画面の情報だけで近似する画面空間反射（SSR）のデモ。床の各画素から反射方向へ光線を少しずつ進め、深度バッファと比べて画面上のどこに当たるかを探し、その画素の色を映す。画面に映っていない物は映せないので、画面の端では反射が途切れる。",
  camera: { position: [0, 3.2, 7.4], target: [0, 0, -2.2] },
  studio: { background: "#07090f", floor: false },
  controls: [
    {
      type: "select",
      key: "view",
      label: "表示",
      value: "final",
      options: [
        { value: "final", label: "SSR あり" },
        { value: "reflection", label: "反射だけ" },
        { value: "off", label: "SSR なし" },
      ],
    },
    {
      type: "range",
      key: "steps",
      label: "光線の歩数",
      min: 8,
      max: MAX_STEPS,
      step: 1,
      value: 48,
    },
    {
      type: "range",
      key: "strength",
      label: "映り込みの強さ",
      min: 0,
      max: 1,
      step: 0.01,
      value: 0.7,
    },
    {
      type: "toggle",
      key: "fade",
      label: "画面の端でなめらかに消す",
      value: true,
      hint: "オフにすると、光線が画面の外へ出る所で映り込みが途切れます。",
    },
  ],
  legend: [{ color: palette.pink, label: "床に映るネオン" }],
  setup(context) {
    const { scene, renderer, camera, params } = context;
    const showcase = showcaseScene(context);
    showcase.floor.material.roughness = 0.2;
    showcase.floor.material.color.set("#1b1d22");
    // 奥から差す光は、濡れた床で強く照り返して映り込みを隠すので消す
    scene.traverse((object) => {
      if (object instanceof DirectionalLight && object.position.z < 0) {
        object.intensity = 0;
      }
    });
    const colorTarget = screenTarget(context, { depth: true });
    const normalTarget = screenTarget(context, { float: false });
    const reflectionTarget = screenTarget(context);
    const traceUniforms = {
      uColor: { value: colorTarget.texture },
      uDepth: { value: colorTarget.depthTexture },
      uNormal: { value: normalTarget.texture },
      uProjection: { value: new Matrix4() },
      uProjectionInverse: { value: new Matrix4() },
      uViewToWorld: { value: new Matrix4() },
      uSteps: { value: 48 },
      uFade: { value: 1 },
    };
    // 反射だけを描く。アルファには、反射する床の画素かどうかを入れる
    const tracePass = fullscreenPass(
      context,
      new ShaderMaterial({
        uniforms: traceUniforms,
        vertexShader: fullscreenVertex,
        fragmentShader: /* glsl */ `
          uniform sampler2D uColor;
          uniform sampler2D uDepth;
          uniform sampler2D uNormal;
          uniform mat4 uProjection;
          uniform mat4 uProjectionInverse;
          uniform mat4 uViewToWorld;
          uniform float uSteps;
          uniform float uFade;
          varying vec2 vUv;
          vec3 viewPosition(vec2 uv) {
            float depth = texture2D(uDepth, uv).r;
            vec4 p = uProjectionInverse * vec4(uv * 2.0 - 1.0, depth * 2.0 - 1.0, 1.0);
            return p.xyz / p.w;
          }
          // 画面上の位置（xy）と、カメラからの距離の逆数（z）。どちらも画面上で直線的に変わる
          vec3 project(vec3 p) {
            vec4 clip = uProjection * vec4(p, 1.0);
            return vec3(clip.xy / clip.w * 0.5 + 0.5, 1.0 / clip.w);
          }
          float gradientNoise(vec2 p) {
            return fract(52.9829189 * fract(dot(p, vec2(0.06711056, 0.00583715))));
          }
          // 光線が物の表面より奥に入った深さ
          float depthBehind(vec3 ray) { return 1.0 / ray.z + viewPosition(ray.xy).z; }
          void main() {
            float depth = texture2D(uDepth, vUv).r;
            vec3 n = normalize(texture2D(uNormal, vUv).rgb * 2.0 - 1.0);
            vec3 worldNormal = normalize((uViewToWorld * vec4(n, 0.0)).xyz);
            vec3 worldPosition = (uViewToWorld * vec4(viewPosition(vUv), 1.0)).xyz;
            // 反射させるのは床だけ
            if (depth >= 1.0 || worldNormal.y < 0.9 || worldPosition.y > 0.05) {
              gl_FragColor = vec4(0.0);
              return;
            }
            gl_FragColor = vec4(0.0, 0.0, 0.0, 1.0);
            vec3 p = viewPosition(vUv);
            vec3 v = normalize(p);
            vec3 r = reflect(v, n);
            // カメラの後ろへ回り込む光線は、その手前で切る
            float reach = r.z > 0.0 ? min(${RAY_LENGTH.toFixed(1)}, (-0.1 - p.z) / r.z) : ${RAY_LENGTH.toFixed(1)};
            vec3 start = project(p);
            vec3 way = project(p + r * reach) - start;
            // 画面の外へ出る所までを、同じ幅の歩数に分ける
            vec2 room = mix(start.xy, 1.0 - start.xy, step(0.0, way.xy)) / max(abs(way.xy), 0.00001);
            way *= min(1.0, min(room.x, room.y));
            float jitter = gradientNoise(gl_FragCoord.xy);
            float before = 0.0;
            for (int i = 0; i < ${MAX_STEPS}; i++) {
              if (float(i) >= uSteps) return;
              float now = (float(i) + 0.2 + 0.8 * jitter) / uSteps;
              float behind = depthBehind(start + way * now);
              // 1 歩で進んだ奥行きの分も、厚みに足して調べる
              float stride = abs(1.0 / (start.z + way.z * now) - 1.0 / (start.z + way.z * before));
              if (behind > 0.0 && behind < ${THICKNESS.toFixed(1)} + stride) {
                // 当たりの直前と直後のあいだを半分ずつ狭める
                float outside = before;
                float inside = now;
                for (int j = 0; j < 6; j++) {
                  float middle = (outside + inside) * 0.5;
                  if (depthBehind(start + way * middle) > 0.0) inside = middle; else outside = middle;
                }
                vec3 hit = start + way * inside;
                if (depthBehind(hit) > ${THICKNESS.toFixed(1)}) return;
                vec2 edge = min(hit.xy, 1.0 - hit.xy);
                float screenFade = uFade > 0.5 ? smoothstep(0.0, 0.14, min(edge.x, edge.y)) : 1.0;
                float distanceFade = 1.0 - smoothstep(6.0, ${RAY_LENGTH.toFixed(1)}, distance(viewPosition(hit.xy), p));
                float fresnel = 0.25 + 0.75 * pow(1.0 - max(dot(-v, n), 0.0), 3.0);
                gl_FragColor.rgb = texture2D(uColor, hit.xy).rgb * screenFade * distanceFade * fresnel;
                return;
              }
              before = now;
            }
          }
        `,
      })
    );
    const uniforms = {
      uColor: { value: colorTarget.texture },
      uReflection: { value: reflectionTarget.texture },
      uTexel: { value: new Vector2(1, 1) },
      uStrength: { value: 0.7 },
      uView: { value: 0 },
    };
    const composite = fullscreenPass(
      context,
      new ShaderMaterial({
        uniforms,
        vertexShader: fullscreenVertex,
        fragmentShader: /* glsl */ `
          uniform sampler2D uColor;
          uniform sampler2D uReflection;
          uniform vec2 uTexel;
          uniform float uStrength;
          uniform float uView;
          varying vec2 vUv;
          // 床の画素どうしだけを混ぜる小さなぼかし。光線の開始位置をずらしたざらつきを消す
          vec3 smoothReflection() {
            vec4 sum = vec4(0.0);
            for (int y = -2; y <= 2; y++)
            for (int x = -2; x <= 2; x++) {
              vec4 texel = texture2D(uReflection, vUv + vec2(float(x), float(y)) * uTexel);
              // 極端に明るい点が周りを覆わないよう、明るさに応じて軽くする
              float weight = texel.a / (1.0 + max(texel.r, max(texel.g, texel.b)));
              sum += vec4(texel.rgb, 1.0) * weight;
            }
            return sum.rgb / max(sum.a, 0.0001);
          }
          void main() {
            vec3 color = texture2D(uColor, vUv).rgb;
            float floorMask = texture2D(uReflection, vUv).a;
            vec3 reflection = floorMask > 0.5 ? smoothReflection() * uStrength : vec3(0.0);
            if (uView < 0.5) color += reflection;
            else if (uView < 1.5) color = reflection;
            gl_FragColor = vec4(color, 1.0);
            #include <tonemapping_fragment>
            #include <colorspace_fragment>
          }
        `,
      })
    );
    context.onResize(() => {
      uniforms.uTexel.value.set(
        1 / reflectionTarget.width,
        1 / reflectionTarget.height
      );
    });
    context.setRender(() => {
      renderer.setRenderTarget(colorTarget);
      renderer.render(scene, camera);
      renderNormals(renderer, scene, camera, normalTarget);
      traceUniforms.uProjection.value.copy(camera.projectionMatrix);
      traceUniforms.uProjectionInverse.value.copy(
        camera.projectionMatrixInverse
      );
      traceUniforms.uViewToWorld.value.copy(camera.matrixWorld);
      tracePass.render(renderer, reflectionTarget);
      composite.render(renderer, null);
    });

    let time = 0;
    return {
      update({ dt }) {
        time += dt;
        showcase.update(time, time * 0.6);
        const view: View = isView(params["view"]) ? params["view"] : "final";
        uniforms.uView.value = views[view];
        uniforms.uStrength.value = Number(params["strength"]);
        traceUniforms.uSteps.value = Number(params["steps"]);
        traceUniforms.uFade.value = params["fade"] === true ? 1 : 0;
        context.caption(describe(params, view));
      },
    };
  },
};
