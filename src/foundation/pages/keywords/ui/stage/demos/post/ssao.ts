import {
  DirectionalLight,
  Matrix4,
  PointLight,
  ShaderMaterial,
  Vector2,
  Vector3,
} from "three";
import type { Light } from "three";
import { fract, mix, TAU } from "../../kit";
import {
  fullscreenPass,
  fullscreenVertex,
  renderNormals,
  screenTarget,
  showcaseScene,
  withoutShadowUpdate,
} from "../../post";
import type { DemoModule, DemoParams } from "../../types";

const KERNEL = 32;

const views = { final: 0, ao: 1, off: 2 } as const;
type View = keyof typeof views;
const isView = (value: unknown): value is View =>
  typeof value === "string" && Object.hasOwn(views, value);

function describe(params: DemoParams, view: View) {
  if (view === "ao") {
    return "白いほど周囲が開け、黒いほど物に囲まれている。球が床に接する所、柱の根元、像の輪の内側が暗い。";
  }
  if (view === "off") {
    return "環境光がどこにも同じだけ届く絵。箱の下や柱の根元も明るく、物と床の境目がはっきりしない。";
  }
  if (Number(params["intensity"]) === 0) {
    return "暗さが 0 なので、遮蔽を調べても画面の色は変わらない。";
  }
  return params["ambientOnly"] === true
    ? "隅や接地部に届く環境光だけを減らす。照明が直接当たる面やネオンの明るさは変わらない。"
    : "画面の色すべてに遮蔽の量を掛けた絵。照明が直接当たる面やネオンの根元まで黒ずむ。";
}

/** 半球の中の標本点。前から何個使っても、半球全体に散らばる並びにする。 */
function hemisphereKernel() {
  return Array.from({ length: KERNEL }, (_, index) => {
    const across = fract(0.5 + 0.8191725 * index);
    const angle = TAU * fract(0.5 + 0.6710436 * index);
    const reach = fract(0.5 + 0.5497005 * index);
    // 向きは法線に近いほど多く、距離は中心に近いほど多く取る
    return new Vector3(
      Math.cos(angle) * Math.sqrt(across),
      Math.sin(angle) * Math.sqrt(across),
      Math.sqrt(1 - across)
    ).multiplyScalar(mix(0.06, 1, reach * reach));
  });
}

const depthChunk = /* glsl */ `
  uniform sampler2D uDepth;
  uniform mat4 uProjectionInverse;
  vec3 viewPosition(vec2 uv) {
    float depth = texture2D(uDepth, uv).r;
    vec4 p = uProjectionInverse * vec4(uv * 2.0 - 1.0, depth * 2.0 - 1.0, 1.0);
    return p.xyz / p.w;
  }
`;

export const demo: DemoModule = {
  alt: "物の隅や、物が床に接する部分に届く環境光が弱まる様子を、描いた画面の深度と法線から近似する SSAO のデモ。各画素の周りの半球内に標本点を散らばせ、その点が画面上の他の物の奥に隠れているかを深度で調べる。隠れた点が多いほど、周囲の光が届きにくいとみなして暗くする。",
  camera: { position: [0.8, 2.4, 6.5], target: [0, 1, -2] },
  studio: { floor: false },
  controls: [
    {
      type: "select",
      key: "view",
      label: "表示",
      value: "final",
      options: [
        { value: "final", label: "SSAO あり" },
        { value: "ao", label: "遮蔽の量だけ" },
        { value: "off", label: "SSAO なし" },
      ],
    },
    {
      type: "range",
      key: "radius",
      label: "調べる半径",
      min: 0.1,
      max: 2,
      step: 0.05,
      value: 0.7,
      format: (value) => `${value.toFixed(2)} m`,
    },
    {
      type: "range",
      key: "intensity",
      label: "暗さ",
      min: 0,
      max: 4,
      step: 0.05,
      value: 1.6,
    },
    {
      type: "range",
      key: "samples",
      label: "標本点の数",
      min: 4,
      max: KERNEL,
      step: 1,
      value: 16,
    },
    { type: "toggle", key: "blur", label: "ざらつきをぼかす", value: true },
    {
      type: "toggle",
      key: "ambientOnly",
      label: "環境光だけに掛ける",
      value: true,
    },
  ],
  setup(context) {
    const { scene, renderer, camera, params } = context;
    const showcase = showcaseScene(context);
    // 環境光の多い、曇り空の下のような明かりにする
    const direct: { light: Light; intensity: number }[] = [];
    scene.traverse((object) => {
      if (object instanceof DirectionalLight || object instanceof PointLight) {
        object.intensity *= 0.45;
        direct.push({ light: object, intensity: object.intensity });
      }
    });
    scene.environmentIntensity = 0.7;

    const colorTarget = screenTarget(context, { depth: true });
    const ambientTarget = screenTarget(context, { depth: true });
    const normalTarget = screenTarget(context, { float: false });
    const aoTarget = screenTarget(context, { scale: 0.5, float: false });
    const depthUniforms = {
      uDepth: { value: colorTarget.depthTexture },
      uProjectionInverse: { value: new Matrix4() },
    };
    const aoUniforms = {
      ...depthUniforms,
      uNormal: { value: normalTarget.texture },
      uKernel: { value: hemisphereKernel() },
      uProjection: { value: new Matrix4() },
      uRadius: { value: 0.7 },
      uSamples: { value: 16 },
    };
    const aoPass = fullscreenPass(
      context,
      new ShaderMaterial({
        uniforms: aoUniforms,
        vertexShader: fullscreenVertex,
        fragmentShader: /* glsl */ `
          ${depthChunk}
          uniform sampler2D uNormal;
          uniform vec3 uKernel[${KERNEL}];
          uniform mat4 uProjection;
          uniform float uRadius;
          uniform float uSamples;
          varying vec2 vUv;
          // 隣り合う画素で値が散らばる乱数。あとの狭いぼかしで消しやすい
          float gradientNoise(vec2 p) {
            return fract(52.9829189 * fract(dot(p, vec2(0.06711056, 0.00583715))));
          }
          void main() {
            if (texture2D(uDepth, vUv).r >= 1.0) { gl_FragColor = vec4(1.0); return; }
            vec3 p = viewPosition(vUv);
            vec3 n = normalize(texture2D(uNormal, vUv).rgb * 2.0 - 1.0);
            // 標本点の組を画素ごとに法線の周りで回し、偏りを細かいざらつきに変える
            float angle = gradientNoise(gl_FragCoord.xy) * 6.2831853;
            vec3 helper = abs(n.z) < 0.9 ? vec3(0.0, 0.0, 1.0) : vec3(1.0, 0.0, 0.0);
            vec3 t0 = normalize(cross(helper, n));
            vec3 b0 = cross(n, t0);
            vec3 t = t0 * cos(angle) + b0 * sin(angle);
            mat3 tbn = mat3(t, cross(n, t), n);
            float bias = 0.01 + 0.002 * -p.z;
            float occlusion = 0.0;
            for (int i = 0; i < ${KERNEL}; i++) {
              if (float(i) >= uSamples) break;
              vec3 samplePosition = p + tbn * uKernel[i] * uRadius;
              vec4 clip = uProjection * vec4(samplePosition, 1.0);
              float sceneZ = viewPosition(clip.xy / clip.w * 0.5 + 0.5).z;
              // 標本点より手前に物があれば遮られている。調べる半径より手前にある物は数えない
              float near = 1.0 - smoothstep(0.8 * uRadius, 1.2 * uRadius, sceneZ - p.z);
              if (sceneZ >= samplePosition.z + bias) occlusion += near;
            }
            gl_FragColor = vec4(vec3(1.0 - occlusion / uSamples), 1.0);
          }
        `,
      })
    );
    const compositeUniforms = {
      ...depthUniforms,
      uColor: { value: colorTarget.texture },
      uAmbient: { value: ambientTarget.texture },
      uAo: { value: aoTarget.texture },
      uAoSize: { value: new Vector2(1, 1) },
      uIntensity: { value: 1.6 },
      uView: { value: 0 },
      uBlur: { value: 1 },
      uAmbientOnly: { value: 1 },
    };
    const composite = fullscreenPass(
      context,
      new ShaderMaterial({
        uniforms: compositeUniforms,
        vertexShader: fullscreenVertex,
        fragmentShader: /* glsl */ `
          ${depthChunk}
          uniform sampler2D uColor;
          uniform sampler2D uAmbient;
          uniform sampler2D uAo;
          uniform vec2 uAoSize;
          uniform float uIntensity;
          uniform float uView;
          uniform float uBlur;
          uniform float uAmbientOnly;
          varying vec2 vUv;
          // 奥行きの近い点だけを混ぜるぼかし。物の輪郭をまたいでにじませない
          float smoothAo() {
            float z = viewPosition(vUv).z;
            vec2 corner = floor(vUv * uAoSize);
            float sum = 0.0;
            float total = 0.0;
            for (int y = -2; y <= 2; y++)
            for (int x = -2; x <= 2; x++) {
              vec2 uv = (corner + vec2(float(x), float(y)) + 0.5) / uAoSize;
              float weight = exp(-abs(viewPosition(uv).z - z) / (0.02 * -z)) + 0.0001;
              sum += texture2D(uAo, uv).r * weight;
              total += weight;
            }
            return sum / total;
          }
          void main() {
            float ao = uBlur > 0.5 ? smoothAo() : texture2D(uAo, vUv).r;
            ao = pow(clamp(ao, 0.0, 1.0), uIntensity);
            vec3 color = texture2D(uColor, vUv).rgb;
            if (uView < 0.5) {
              color = uAmbientOnly > 0.5
                ? max(vec3(0.0), color - texture2D(uAmbient, vUv).rgb * (1.0 - ao))
                : color * ao;
            } else if (uView < 1.5) {
              gl_FragColor = vec4(vec3(ao) * 0.8, 1.0);
              #include <colorspace_fragment>
              return;
            }
            gl_FragColor = vec4(color, 1.0);
            #include <tonemapping_fragment>
            #include <colorspace_fragment>
          }
        `,
      })
    );
    context.onResize(() => {
      compositeUniforms.uAoSize.value.set(aoTarget.width, aoTarget.height);
    });

    /** 直接の照明と発光を消し、環境光だけで場面を描く。 */
    const renderAmbient = () => {
      const glows = showcase.neonMaterials.map(
        (material) => material.emissiveIntensity
      );
      for (const { light } of direct) {
        light.intensity = 0;
      }
      for (const material of showcase.neonMaterials) {
        material.emissiveIntensity = 0;
      }
      withoutShadowUpdate(renderer, () => {
        renderer.setRenderTarget(ambientTarget);
        renderer.render(scene, camera);
      });
      for (const { light, intensity } of direct) {
        light.intensity = intensity;
      }
      for (const [index, material] of showcase.neonMaterials.entries()) {
        material.emissiveIntensity = glows[index] ?? 0;
      }
    };
    context.setRender(() => {
      renderer.setRenderTarget(colorTarget);
      renderer.render(scene, camera);
      renderAmbient();
      renderNormals(renderer, scene, camera, normalTarget);
      aoUniforms.uProjection.value.copy(camera.projectionMatrix);
      depthUniforms.uProjectionInverse.value.copy(
        camera.projectionMatrixInverse
      );
      aoPass.render(renderer, aoTarget);
      composite.render(renderer, null);
    });

    let time = 0;
    return {
      update({ dt }) {
        time += dt;
        showcase.update(time, time * 0.4);
        const view: View = isView(params["view"]) ? params["view"] : "final";
        compositeUniforms.uView.value = views[view];
        compositeUniforms.uIntensity.value = Number(params["intensity"]);
        compositeUniforms.uBlur.value = params["blur"] === true ? 1 : 0;
        compositeUniforms.uAmbientOnly.value =
          params["ambientOnly"] === true ? 1 : 0;
        aoUniforms.uRadius.value = Number(params["radius"]);
        aoUniforms.uSamples.value = Number(params["samples"]);
        context.readout("標本点", `${aoUniforms.uSamples.value} 個 / 画素`);
        context.caption(describe(params, view));
      },
    };
  },
};
