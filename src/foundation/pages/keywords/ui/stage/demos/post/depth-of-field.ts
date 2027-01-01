import {
  Color,
  InstancedMesh,
  LinearMipmapLinearFilter,
  Matrix4,
  MeshBasicMaterial,
  Raycaster,
  ShaderMaterial,
  SphereGeometry,
  Vector2,
  Vector3,
} from "three";
import type { Scene } from "three";
import { marker, palette, polyline } from "../../kit";
import {
  fullscreenPass,
  fullscreenVertex,
  screenTarget,
  showcaseScene,
} from "../../post";
import type { DemoContext, DemoModule, DemoParams } from "../../types";

const SAMPLES = 96;
/** 最大のぼけの半径。画面の高さに対する割合。 */
const MAX_RADIUS = 0.033;
/** ぼかす計算をする画面の倍率。ぼけた像は粗くても目立たない。 */
const BLUR_SCALE = 1 / 2;
/** 周囲のぼけがどこまで届くかを調べる画面の倍率。 */
const REACH_SCALE = 1 / 8;
const FOCUS_RANGE = { min: 2, max: 25 };
const BULBS_PER_STRING = 9;
const BULB_STRINGS = [-3.6, -6.8, -10, -13.2, -16.4];

function describe(params: DemoParams) {
  if (params["coc"] === true) {
    return "青はピントより手前、橙は奥。色が濃いほど大きくぼけ、暗いままの帯にピントが合っている。";
  }
  if (Number(params["aperture"]) === 0) {
    return "絞りの開きが 0 なので、どの距離もぼけない。ふつうの描画と同じ、全体にピントの合った絵になる。";
  }
  return params["follow"] === true
    ? "ドローンまでの距離にピントを合わせ続ける。ドローンが奥へ回ると、手前の球や像がぼける。"
    : "ぼけの大きさの円の中を読んで平均する。ピントから外れた電球は、円い光の玉に広がる。";
}

/** 柱のあいだに渡した電球。小さくて明るい点は、ぼけの形がそのまま見える。 */
function addBulbs(scene: Scene, context: DemoContext) {
  const material = context.track(new MeshBasicMaterial({ color: "#ffffff" }));
  // 1 を大きく超える明るさにしておくと、広い円にならしても明るさが残る
  material.color = new Color("#ffc27a").multiplyScalar(9);
  const bulbs = new InstancedMesh(
    new SphereGeometry(0.045, 12, 8),
    material,
    BULB_STRINGS.length * BULBS_PER_STRING
  );
  const matrix = new Matrix4();
  for (const [row, z] of BULB_STRINGS.entries()) {
    const points = Array.from({ length: BULBS_PER_STRING }, (_, index) => {
      const across = ((index + 0.5) / BULBS_PER_STRING) * 2 - 1;
      return new Vector3(across * 3.1, 3.3 + across * across * 0.6, z);
    });
    for (const [index, point] of points.entries()) {
      bulbs.setMatrixAt(
        row * BULBS_PER_STRING + index,
        matrix.makeTranslation(point.x, point.y, point.z)
      );
    }
    scene.add(polyline(points, palette.faint));
  }
  scene.add(bulbs);
}

const cocChunk = /* glsl */ `
  uniform sampler2D uDepth;
  uniform float uFocus;
  uniform float uAperture;
  uniform float uNear;
  uniform float uFar;
  uniform vec2 uResolution;
  varying vec2 vUv;
  float viewDistance(vec2 uv) {
    float depth = texture2D(uDepth, uv).r;
    return (uNear * uFar) / (uFar - depth * (uFar - uNear));
  }
  // 錯乱円の大きさ。負 = 手前、正 = 奥。±1 が最大の半径
  float coc(vec2 uv) {
    float d = viewDistance(uv);
    return clamp((d - uFocus) / d * uAperture * 4.0, -1.0, 1.0);
  }
  float maxRadius() { return uResolution.y * ${MAX_RADIUS}; }
`;

/** 円盤の中を読む。黄金角で並べた点は、偏りなく円を埋める。 */
const discChunk = /* glsl */ `
  uniform sampler2D uScene;
  const float SAMPLES = ${SAMPLES.toFixed(1)};
  vec2 discPoint(int index) {
    float i = float(index) + 0.5;
    return vec2(cos(i * 2.39996), sin(i * 2.39996)) * sqrt(i / SAMPLES);
  }
  // 点と点のすき間を埋めるため、広くぼかすときは縮小版（ミップマップ）を読む
  vec3 sceneColor(vec2 uv, float search, float radius) {
    float spacing = 2.2 * search / sqrt(SAMPLES);
    return textureLod(uScene, uv, log2(max(1.0, min(spacing, radius)))).rgb;
  }
`;

export const demo: DemoModule = {
  alt: "ピントの合った距離から外れるほど像をぼかす被写界深度のデモ。深度から画素ごとのぼけの大きさ（錯乱円）を求め、その大きさの円の範囲を読んで平均する。柱のあいだに渡した電球のような小さく明るい点は、円い光の玉（ボケ）になって広がる。画面をクリックすると、そこにある物へピントが合う。",
  camera: { position: [0, 1.6, 6.5], target: [0, 1.6, -4] },
  studio: { background: "#07090f", floor: false },
  controls: [
    {
      type: "range",
      key: "focus",
      label: "ピントの距離",
      min: FOCUS_RANGE.min,
      max: FOCUS_RANGE.max,
      step: 0.1,
      value: 8,
      format: (value) => `${value.toFixed(1)} m`,
    },
    {
      type: "range",
      key: "aperture",
      label: "ぼけの強さ（絞りの開き）",
      min: 0,
      max: 1,
      step: 0.01,
      value: 0.55,
    },
    {
      type: "toggle",
      key: "follow",
      label: "ドローンを追いかけてピント合わせ",
      value: false,
    },
    {
      type: "toggle",
      key: "coc",
      label: "ぼけの大きさを色で表示",
      value: false,
    },
  ],
  legend: [
    {
      color: palette.sky,
      label: "手前のぼけ",
      when: [{ key: "coc", is: [true] }],
    },
    {
      color: palette.amber,
      label: "奥のぼけ",
      when: [{ key: "coc", is: [true] }],
    },
  ],
  hint: "画面の中の物をクリックすると、その距離にピントを合わせます。",
  setup(context) {
    const { scene, renderer, camera, params } = context;
    const showcase = showcaseScene(context);
    addBulbs(scene, context);
    const sceneTarget = screenTarget(context, { depth: true });
    // 広くぼかすときは縮小版を読み、標本点のすき間を埋める
    sceneTarget.texture.generateMipmaps = true;
    sceneTarget.texture.minFilter = LinearMipmapLinearFilter;
    const reachTarget = screenTarget(context, { scale: REACH_SCALE });
    const backTarget = screenTarget(context, { scale: BLUR_SCALE });
    const frontTarget = screenTarget(context, { scale: BLUR_SCALE });
    const lens = {
      uDepth: { value: sceneTarget.depthTexture },
      uFocus: { value: 8 },
      uAperture: { value: 0.55 },
      uNear: { value: camera.near },
      uFar: { value: camera.far },
      uResolution: { value: new Vector2(1, 1) },
    };
    // ぼけは物の輪郭の外へはみ出すので、この画素まで届く最大の大きさを先に求める（R = 手前、G = 奥）
    const reachPass = fullscreenPass(
      context,
      new ShaderMaterial({
        uniforms: lens,
        vertexShader: fullscreenVertex,
        fragmentShader: /* glsl */ `
          ${cocChunk}
          void main() {
            float radius = maxRadius();
            vec2 reached = vec2(0.0);
            for (int y = -9; y <= 9; y++)
            for (int x = -9; x <= 9; x++) {
              vec2 offset = vec2(float(x), float(y)) / 9.0 * (radius + 8.0);
              float c = coc(vUv + offset / uResolution);
              if (length(offset) <= abs(c) * radius + 8.0) reached = max(reached, vec2(-c, c));
            }
            gl_FragColor = vec4(reached, 0.0, 1.0);
          }
        `,
      })
    );
    // 奥の層。結果のアルファには、合成のときに使う錯乱円の大きさを入れる。
    // 手前の物の画素では、透けて見えるはずの背景を周りの奥の点から補う
    const backPass = fullscreenPass(
      context,
      new ShaderMaterial({
        uniforms: {
          ...lens,
          uScene: { value: sceneTarget.texture },
          uReach: { value: reachTarget.texture },
        },
        vertexShader: fullscreenVertex,
        fragmentShader: /* glsl */ `
          ${cocChunk}
          ${discChunk}
          uniform sampler2D uReach;
          void main() {
            float limit = maxRadius();
            float centerCoc = coc(vUv);
            float search = abs(centerCoc) * limit;
            // ピントの合った物の上へは広げない。自分もぼけている画素には、さらに奥のぼけも届く
            if (centerCoc > 0.0) {
              search = mix(search, max(search, texture2D(uReach, vUv).g * limit), smoothstep(1.0, 4.0, search));
            }
            vec4 sum = vec4(textureLod(uScene, vUv, 0.0).rgb, 1.0) * 0.0001;
            for (int i = 0; i < ${SAMPLES}; i++) {
              if (search < 0.5) break;
              vec2 offset = discPoint(i) * search;
              vec2 uv = vUv + offset / uResolution;
              float sampleCoc = coc(uv);
              if (sampleCoc < 0.0) continue;
              if (centerCoc < 0.0) {
                sum += vec4(sceneColor(uv, search, search), 1.0) / (1.0 + dot(offset, offset));
                continue;
              }
              // その点のぼけの円が届くなら、円の面積で薄めて加える
              float radius = max(sampleCoc * limit, 0.5);
              float reach = min(radius, search);
              float cover = 1.0 - smoothstep(reach - 1.0, reach + 1.0, length(offset));
              sum += vec4(sceneColor(uv, search, radius), 1.0) * cover / (radius * radius);
            }
            gl_FragColor = vec4(sum.rgb / sum.a, centerCoc);
          }
        `,
      })
    );
    // 手前の層。輪郭の外では背景が透けるので、アルファに透け具合を入れる
    const frontPass = fullscreenPass(
      context,
      new ShaderMaterial({
        uniforms: {
          ...lens,
          uScene: { value: sceneTarget.texture },
          uReach: { value: reachTarget.texture },
        },
        vertexShader: fullscreenVertex,
        fragmentShader: /* glsl */ `
          ${cocChunk}
          ${discChunk}
          uniform sampler2D uReach;
          void main() {
            float limit = maxRadius();
            float search = texture2D(uReach, vUv).r * limit;
            vec4 sum = vec4(0.0);
            for (int i = 0; i < ${SAMPLES}; i++) {
              if (search < 0.5) break;
              vec2 offset = discPoint(i) * search;
              vec2 uv = vUv + offset / uResolution;
              float sampleCoc = coc(uv);
              if (sampleCoc >= 0.0) continue;
              float radius = max(-sampleCoc * limit, 0.5);
              float cover = 1.0 - smoothstep(radius - 1.0, radius + 1.0, length(offset));
              sum += vec4(sceneColor(uv, search, radius), 1.0) * cover / (radius * radius);
            }
            float alpha = min(1.0, sum.a * search * search / SAMPLES * 1.1);
            gl_FragColor = vec4(sum.rgb / max(sum.a, 0.00001) * alpha, alpha);
          }
        `,
      })
    );
    const uniforms = {
      ...lens,
      uScene: { value: sceneTarget.texture },
      uBack: { value: backTarget.texture },
      uFront: { value: frontTarget.texture },
      uBlurSize: { value: new Vector2(1, 1) },
      uShowCoc: { value: 0 },
    };
    const composite = fullscreenPass(
      context,
      new ShaderMaterial({
        uniforms,
        vertexShader: fullscreenVertex,
        fragmentShader: /* glsl */ `
          ${cocChunk}
          uniform sampler2D uScene;
          uniform sampler2D uBack;
          uniform sampler2D uFront;
          uniform vec2 uBlurSize;
          uniform float uShowCoc;
          // 半分の解像度の結果を引き伸ばす。ぼけの大きさが違う隣の点は混ぜない
          vec3 upsampledBack(float centerCoc) {
            vec2 position = vUv * uBlurSize - 0.5;
            vec2 corner = floor(position);
            vec2 f = position - corner;
            vec4 sum = vec4(0.0);
            for (int y = 0; y <= 1; y++)
            for (int x = 0; x <= 1; x++) {
              vec2 cell = vec2(float(x), float(y));
              vec4 texel = texture2D(uBack, (corner + cell + 0.5) / uBlurSize);
              vec2 linear = mix(1.0 - f, f, cell);
              float weight = (linear.x * linear.y + 0.001) / (0.01 + abs(texel.a - centerCoc));
              sum += vec4(texel.rgb, 1.0) * weight;
            }
            return sum.rgb / sum.a;
          }
          void main() {
            float centerCoc = coc(vUv);
            vec3 color = textureLod(uScene, vUv, 0.0).rgb;
            if (uShowCoc > 0.5) {
              vec3 tint = centerCoc < 0.0 ? vec3(0.1, 0.4, 1.0) : vec3(0.93, 0.47, 0.07);
              gl_FragColor = vec4(min(color, 1.0) * 0.15 + tint * abs(centerCoc), 1.0);
              #include <colorspace_fragment>
              return;
            }
            float radius = abs(centerCoc) * maxRadius();
            color = mix(color, upsampledBack(centerCoc), smoothstep(0.6, 2.0, radius));
            vec4 front = texture2D(uFront, vUv);
            gl_FragColor = vec4(color * (1.0 - front.a) + front.rgb, 1.0);
            #include <tonemapping_fragment>
            #include <colorspace_fragment>
          }
        `,
      })
    );
    context.onResize(() => {
      renderer.getDrawingBufferSize(lens.uResolution.value);
      uniforms.uBlurSize.value.set(backTarget.width, backTarget.height);
    });
    context.setRender(() => {
      renderer.setRenderTarget(sceneTarget);
      renderer.render(scene, camera);
      reachPass.render(renderer, reachTarget);
      backPass.render(renderer, backTarget);
      frontPass.render(renderer, frontTarget);
      composite.render(renderer, null);
    });

    const focusMark = marker(palette.lime, 0.05);
    focusMark.visible = false;
    scene.add(focusMark);
    const toPoint = new Vector3();
    const forward = new Vector3();
    /** カメラの向きに沿って測った距離。 */
    const distanceTo = (point: Vector3) => {
      camera.getWorldDirection(forward);
      return toPoint.subVectors(point, camera.position).dot(forward);
    };
    const raycaster = new Raycaster();
    const pick = (point: Vector3) => {
      toPoint.subVectors(point, camera.position).normalize();
      raycaster.set(camera.position, toPoint);
      const [nearest] = raycaster.intersectObject(showcase.root, true);
      if (!nearest) {
        return;
      }
      context.setParam("follow", false);
      context.setParam(
        "focus",
        Math.min(
          FOCUS_RANGE.max,
          Math.max(FOCUS_RANGE.min, distanceTo(nearest.point))
        )
      );
      focusMark.position.copy(nearest.point);
      focusMark.visible = true;
    };
    // クリックした方向を知るための平面。どちらを向いていても、2 枚のどちらかに当たる
    context.onPick(pick, { normal: [0, 0, 1], origin: [0, 0, -30] });
    context.onPick(pick, { normal: [0, 0, 1], origin: [0, 0, 30] });

    let time = 0;
    return {
      update({ dt }) {
        time += dt;
        showcase.update(time, time * 0.6);
        if (params["follow"] === true) {
          const distance = distanceTo(showcase.drone.position);
          lens.uFocus.value +=
            (distance - lens.uFocus.value) * (1 - Math.exp(-4 * dt));
        } else {
          lens.uFocus.value = Number(params["focus"]);
        }
        lens.uAperture.value = Number(params["aperture"]);
        uniforms.uShowCoc.value = params["coc"] === true ? 1 : 0;
        context.readout("ピントの距離", `${lens.uFocus.value.toFixed(1)} m`);
        context.caption(describe(params));
      },
      change(key) {
        if (key === "focus") {
          context.setParam("follow", false);
          focusMark.visible = false;
        }
        if (key === "follow") {
          focusMark.visible = false;
          if (params["follow"] !== true) {
            context.setParam("focus", lens.uFocus.value);
          }
        }
      },
    };
  },
};
