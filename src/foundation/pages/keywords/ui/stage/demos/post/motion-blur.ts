import { Color, Matrix4, NearestFilter, ShaderMaterial, Vector2 } from "three";
import type { Object3D } from "three";
import { palette } from "../../kit";
import {
  fullscreenPass,
  fullscreenVertex,
  screenTarget,
  showcaseScene,
  withoutShadowUpdate,
} from "../../post";
import type { DemoModule, DemoParams } from "../../types";

/** ぶれの片側の最大の長さ。画面を区切る枠の一辺も同じにする（CSS ピクセル）。 */
const TILE = 40;
/** 枠の中の最大の速度を探すときの、縦横の標本数。 */
const TILE_SAMPLES = 20;
const SAMPLES = 24;

function describe(params: DemoParams) {
  if (params["vectors"] === true) {
    return "線は 1 フレームの動きの向きと長さ、点の側が進む先。止まっている物には線が出ない。";
  }
  if (Number(params["shutter"]) === 0) {
    return "シャッターの時間が 0 なので、ぶれない。速いドローンは、コマごとに飛び飛びの位置へ現れる。";
  }
  return params["spread"] === true
    ? "速い物のぶれを、動いていない背景の上まで流す。ドローンの輪郭も、進む向きに溶けて見える。"
    : "画素自身の速度だけで平均した絵。動かない背景にはぶれが乗らず、ドローンの輪郭が硬く残る。";
}

export const demo: DemoModule = {
  alt: "動いている物や、カメラを振ったときの画面の流れを、移動の向きに像を引き伸ばして表すモーションブラーのデモ。各画素が前のフレームから画面上でどれだけ動いたか（モーションベクトル）を別の画像に描き、その向きに沿って色を読んで平均する。高速で回るドローンの像が流れ、カメラを回すと床や柱が横へ流れる。",
  camera: { position: [0, 1.9, 5.8], target: [0, 1.3, -3], autoRotate: 40 },
  studio: { background: "#07090f", floor: false },
  controls: [
    {
      type: "range",
      key: "shutter",
      label: "シャッター（ぶれの長さ）",
      min: 0,
      max: 1.5,
      step: 0.05,
      value: 0.6,
      hint: "1 フレームの時間のうち、シャッターを開けておく割合。0.5 が、映画でよく使われる 180° のシャッターに当たります。",
    },
    {
      type: "range",
      key: "speed",
      label: "ドローンの速さ",
      min: 0.2,
      max: 4,
      step: 0.1,
      value: 3,
    },
    { type: "toggle", key: "pan", label: "カメラを回す", value: false },
    {
      type: "toggle",
      key: "spread",
      label: "輪郭の外まで流す",
      value: true,
    },
    {
      type: "toggle",
      key: "vectors",
      label: "モーションベクトルを表示",
      value: false,
    },
  ],
  legend: [
    {
      color: palette.lime,
      label: "モーションベクトル",
      when: [{ key: "vectors", is: [true] }],
    },
  ],
  hint: "画面の更新の速さによらず、毎秒 30 フレームの 1 フレーム分の動きをぶれにしています。",
  setup(context) {
    const { scene, renderer, camera, params } = context;
    const showcase = showcaseScene(context);
    showcase.drone.scale.setScalar(1.25);
    // 明るすぎる縁は平均しても白いまま残るので、ネオンを暗めにする
    for (const material of showcase.neonMaterials) {
      material.emissiveIntensity *= 0.4;
    }
    context.setAutoRotate(false);
    const pixelRatio = renderer.getPixelRatio();
    const colorTarget = screenTarget(context, { depth: true });
    const velocityTarget = screenTarget(context);
    const tileScale = 1 / (TILE * pixelRatio);
    const tileTarget = screenTarget(context, { scale: tileScale });
    const neighborTarget = screenTarget(context, { scale: tileScale });
    for (const target of [velocityTarget, tileTarget, neighborTarget]) {
      target.texture.minFilter = NearestFilter;
      target.texture.magFilter = NearestFilter;
    }

    // 物体ごとに前のフレームの行列を覚えておき、今の位置との差を画面上の速度として描く
    const previousModel = new WeakMap<Object3D, Matrix4>();
    const velocityUniforms = {
      uPrevModel: { value: new Matrix4() },
      uPrevViewProjection: { value: new Matrix4() },
    };
    const velocityMaterial = context.track(
      new ShaderMaterial({
        uniforms: velocityUniforms,
        vertexShader: /* glsl */ `
          uniform mat4 uPrevModel;
          uniform mat4 uPrevViewProjection;
          varying vec4 vCurrent;
          varying vec4 vPrevious;
          void main() {
            vCurrent = projectionMatrix * viewMatrix * modelMatrix * vec4(position, 1.0);
            vPrevious = uPrevViewProjection * uPrevModel * vec4(position, 1.0);
            gl_Position = vCurrent;
          }
        `,
        fragmentShader: /* glsl */ `
          varying vec4 vCurrent;
          varying vec4 vPrevious;
          void main() {
            vec2 velocity = (vCurrent.xy / vCurrent.w - vPrevious.xy / vPrevious.w) * 0.5;
            gl_FragColor = vec4(velocity, 0.0, 1.0);
          }
        `,
      })
    );
    const meshes: Object3D[] = [];
    scene.traverse((object) => {
      if (object.type === "Mesh") {
        meshes.push(object);
        previousModel.set(object, object.matrixWorld.clone());
        object.onBeforeRender = (
          _renderer,
          _scene,
          _camera,
          _geometry,
          material
        ) => {
          if (material === velocityMaterial) {
            velocityUniforms.uPrevModel.value.copy(
              previousModel.get(object) ?? object.matrixWorld
            );
            velocityMaterial.uniformsNeedUpdate = true;
          }
        };
      }
    });

    const shared = {
      uVelocity: { value: velocityTarget.texture },
      uResolution: { value: new Vector2(1, 1) },
      /** 速度を「ぶれの片側の長さ」に直す倍率。 */
      uHalf: { value: 0.3 },
      uLimit: { value: TILE * pixelRatio },
    };
    const velocityChunk = /* glsl */ `
      uniform sampler2D uVelocity;
      uniform vec2 uResolution;
      uniform float uHalf;
      uniform float uLimit;
      varying vec2 vUv;
      // その画素のぶれの、片側の向きと長さ（画素）。長すぎるものは頭打ちにする
      vec2 halfBlur(vec2 uv) {
        vec2 v = texture2D(uVelocity, uv).xy * uResolution * uHalf;
        return v * min(1.0, uLimit / max(length(v), 0.001));
      }
    `;
    const tilePass = fullscreenPass(
      context,
      new ShaderMaterial({
        uniforms: {
          ...shared,
          uTiles: { value: new Vector2(1, 1) },
        },
        vertexShader: fullscreenVertex,
        fragmentShader: /* glsl */ `
          ${velocityChunk}
          uniform vec2 uTiles;
          void main() {
            vec2 longest = vec2(0.0);
            for (int y = 0; y < ${TILE_SAMPLES}; y++)
            for (int x = 0; x < ${TILE_SAMPLES}; x++) {
              vec2 inTile = (vec2(float(x), float(y)) + 0.5) / ${TILE_SAMPLES.toFixed(1)} - 0.5;
              vec2 v = halfBlur(vUv + inTile / uTiles);
              if (dot(v, v) > dot(longest, longest)) longest = v;
            }
            gl_FragColor = vec4(longest, 0.0, 1.0);
          }
        `,
      })
    );
    const neighborPass = fullscreenPass(
      context,
      new ShaderMaterial({
        uniforms: {
          uTile: { value: tileTarget.texture },
          uTiles: { value: new Vector2(1, 1) },
        },
        vertexShader: fullscreenVertex,
        fragmentShader: /* glsl */ `
          uniform sampler2D uTile;
          uniform vec2 uTiles;
          varying vec2 vUv;
          void main() {
            vec2 longest = vec2(0.0);
            for (int y = -1; y <= 1; y++)
            for (int x = -1; x <= 1; x++) {
              vec2 v = texture2D(uTile, vUv + vec2(float(x), float(y)) / uTiles).xy;
              if (dot(v, v) > dot(longest, longest)) longest = v;
            }
            gl_FragColor = vec4(longest, 0.0, 1.0);
          }
        `,
      })
    );
    const blurUniforms = {
      ...shared,
      uColor: { value: colorTarget.texture },
      uDepth: { value: colorTarget.depthTexture },
      uNeighbor: { value: neighborTarget.texture },
      uNear: { value: camera.near },
      uFar: { value: camera.far },
      uPixelRatio: { value: pixelRatio },
      uSpread: { value: 1 },
      uShowVectors: { value: 0 },
      uVectorColor: { value: new Color(palette.lime) },
    };
    const blurPass = fullscreenPass(
      context,
      new ShaderMaterial({
        uniforms: blurUniforms,
        vertexShader: fullscreenVertex,
        fragmentShader: /* glsl */ `
          ${velocityChunk}
          uniform sampler2D uColor;
          uniform sampler2D uDepth;
          uniform sampler2D uNeighbor;
          uniform float uNear;
          uniform float uFar;
          uniform float uPixelRatio;
          uniform float uSpread;
          uniform float uShowVectors;
          uniform vec3 uVectorColor;
          const float SAMPLES = ${SAMPLES.toFixed(1)};

          float viewDistance(vec2 uv) {
            float depth = texture2D(uDepth, uv).r;
            return (uNear * uFar) / (uFar - depth * (uFar - uNear));
          }
          // 隣り合う画素で値が散らばる、細かい縞のない乱数
          float gradientNoise(vec2 p) {
            return fract(52.9829189 * fract(dot(p, vec2(0.06711056, 0.00583715))));
          }
          // 長さ len のぶれが、距離 dist の画素まで届く度合い
          float cone(float dist, float len) { return clamp(1.0 - dist / len, 0.0, 1.0); }
          float cylinder(float dist, float len) { return 1.0 - smoothstep(0.95 * len, 1.05 * len, dist); }
          // a が b より手前（または同じ距離）なら 1
          float inFront(float a, float b) { return clamp(1.0 - (a - b) / 0.1, 0.0, 1.0); }

          // 単純な方法：画素自身の速度に沿って、前後の色を平均する
          vec3 ownVelocityBlur(float jitter) {
            vec2 blur = halfBlur(vUv) / uResolution;
            vec3 sum = vec3(0.0);
            for (int i = 0; i < ${SAMPLES}; i++) {
              float t = (float(i) + jitter) / SAMPLES * 2.0 - 1.0;
              sum += texture2D(uColor, vUv + blur * t).rgb;
            }
            return sum / SAMPLES;
          }
          // 近くで最も速い動きに沿って読み、その点のぶれがこの画素に届くかを重みにする
          vec3 reconstruct(float jitter) {
            vec2 longest = texture2D(uNeighbor, vUv).xy;
            vec3 center = texture2D(uColor, vUv).rgb;
            float reach = length(longest);
            if (reach < 0.5) return center;
            float centerLength = max(length(halfBlur(vUv)), 0.5);
            float centerDistance = viewDistance(vUv);
            float total = 1.0 / centerLength;
            vec3 sum = center * total;
            for (int i = 0; i < ${SAMPLES}; i++) {
              float t = (float(i) + jitter) / SAMPLES * 2.0 - 1.0;
              vec2 uv = vUv + longest * t / uResolution;
              float dist = abs(t) * reach;
              float sampleLength = max(length(halfBlur(uv)), 0.5);
              float sampleDistance = viewDistance(uv);
              float weight =
                inFront(sampleDistance, centerDistance) * cone(dist, sampleLength) +
                inFront(centerDistance, sampleDistance) * cone(dist, centerLength) +
                2.0 * cylinder(dist, sampleLength) * cylinder(dist, centerLength);
              // 重みは、標本の間隔とぶれの長さの比に合わせる
              weight *= reach / (SAMPLES * 0.5) / max(sampleLength, 1.0);
              sum += texture2D(uColor, uv).rgb * weight;
              total += weight;
            }
            return sum / total;
          }
          // 画面を格子に区切り、中心の速度を「今の位置に点のある線」で描く
          float vectorMark() {
            float cell = 22.0 * uPixelRatio;
            vec2 center = (floor(gl_FragCoord.xy / cell) + 0.5) * cell;
            vec2 v = halfBlur(center / uResolution) * 2.0;
            float len = length(v);
            if (len < 0.75 * uPixelRatio) return 0.0;
            v *= min(1.0, cell * 0.8 / len);
            vec2 head = center + v * 0.5;
            vec2 fromHead = gl_FragCoord.xy - head;
            float along = clamp(dot(fromHead, -v) / dot(v, v), 0.0, 1.0);
            float line = 1.0 - smoothstep(0.4, 1.2, length(fromHead + v * along) / uPixelRatio);
            float tip = 1.0 - smoothstep(1.6, 2.6, length(fromHead) / uPixelRatio);
            return max(line, tip);
          }
          void main() {
            if (uShowVectors > 0.5) {
              vec3 base = min(texture2D(uColor, vUv).rgb, 1.0) * 0.2;
              gl_FragColor = vec4(mix(base, uVectorColor, vectorMark()), 1.0);
              #include <colorspace_fragment>
              return;
            }
            float jitter = gradientNoise(gl_FragCoord.xy);
            gl_FragColor = vec4(uSpread > 0.5 ? reconstruct(jitter) : ownVelocityBlur(jitter), 1.0);
            #include <tonemapping_fragment>
            #include <colorspace_fragment>
          }
        `,
      })
    );
    context.onResize(() => {
      renderer.getDrawingBufferSize(shared.uResolution.value);
      const tiles = new Vector2(tileTarget.width, tileTarget.height);
      for (const { material } of [tilePass, neighborPass]) {
        const { uTiles } = material.uniforms;
        if (uTiles) {
          uTiles.value = tiles;
        }
      }
    });

    const viewProjection = new Matrix4();
    const lastViewProjection = new Matrix4();
    // 1 フレームのあいだのカメラの動き。一時停止中は、止めた瞬間の動きを使い続ける
    const cameraStep = new Matrix4();
    let moving = false;
    let started = false;
    const updateCameraStep = () => {
      viewProjection.multiplyMatrices(
        camera.projectionMatrix,
        camera.matrixWorldInverse
      );
      if (!started) {
        lastViewProjection.copy(viewProjection);
        started = true;
      }
      if (moving) {
        cameraStep
          .copy(viewProjection)
          .invert()
          .premultiply(lastViewProjection);
      }
      lastViewProjection.copy(viewProjection);
      velocityUniforms.uPrevViewProjection.value.multiplyMatrices(
        cameraStep,
        viewProjection
      );
    };

    const clearColor = new Color();
    const renderVelocity = () => {
      const { background } = scene;
      renderer.getClearColor(clearColor);
      const clearAlpha = renderer.getClearAlpha();
      scene.background = null;
      scene.overrideMaterial = velocityMaterial;
      renderer.setRenderTarget(velocityTarget);
      // 空の画素は速度 0 とする。模様がないので、流しても見た目は変わらない
      renderer.setClearColor("#000000", 1);
      renderer.clear();
      withoutShadowUpdate(renderer, () => renderer.render(scene, camera));
      scene.overrideMaterial = null;
      scene.background = background;
      renderer.setClearColor(clearColor, clearAlpha);
    };
    context.setRender(() => {
      renderer.setRenderTarget(colorTarget);
      renderer.render(scene, camera);
      updateCameraStep();
      renderVelocity();
      tilePass.render(renderer, tileTarget);
      neighborPass.render(renderer, neighborTarget);
      blurPass.render(renderer, null);
    });

    let time = 0;
    let droneTime = 0;
    let frameScale = 2;
    return {
      update({ dt }) {
        moving = dt > 0;
        if (moving) {
          // 物を動かす前の行列が、前のフレームの位置になる
          for (const mesh of meshes) {
            previousModel.get(mesh)?.copy(mesh.matrixWorld);
          }
          // 描画の間隔によらず、毎秒 30 フレームの 1 フレーム分に換算する
          frameScale = 1 / 30 / Math.max(dt, 1 / 240);
        }
        time += dt;
        droneTime += dt * Number(params["speed"]);
        showcase.update(time, droneTime);
        context.setAutoRotate(params["pan"] === true);
        shared.uHalf.value = Number(params["shutter"]) * frameScale * 0.5;
        blurUniforms.uSpread.value = params["spread"] === true ? 1 : 0;
        blurUniforms.uShowVectors.value = params["vectors"] === true ? 1 : 0;
        context.caption(describe(params));
      },
    };
  },
};
