import {
  BackSide,
  BoxGeometry,
  CircleGeometry,
  Color,
  ConeGeometry,
  CylinderGeometry,
  DirectionalLight,
  Group,
  HemisphereLight,
  Mesh,
  MeshBasicMaterial,
  Scene,
  ShaderMaterial,
  SphereGeometry,
  Vector2,
  Vector3,
} from "three";
import { clamp, palette, rng, smoothstep, standard } from "../../kit";
import { fullscreenPass, fullscreenVertex, screenTarget } from "../../post";
import type { DemoModule, DemoParams } from "../../types";

const SUN_DISTANCE = 90;
const SUN_RADIUS = 4.4;
/** マスクに描く、太陽の周りの明るい空の広さ。 */
const MASK_RADIUS = 17;
const MAX_SAMPLES = 100;

const describe = (params: DemoParams, visible: number) => {
  if (params["mask"] === true) {
    return "太陽と周りの空を明るく、手前の物を黒く描いたマスク。各画素から太陽へ向かって読み、足し合わせると光の筋になる。";
  }
  if (params["rays"] !== true) {
    return "光の筋を切った状態。太陽と逆光の影はあるが、空気中に伸びる光は見えない。";
  }
  if (visible < 0.05) {
    return "太陽が画面の外や背後にあるときは、筋の向きを正しく求められない。このデモでは効果を弱めて消している。";
  }
  if (Number(params["samples"]) < 20) {
    return "サンプル数が少ないと、マスクを飛び飛びに読むことになり、柱や太陽の形が何重にもずれて見える。";
  }
  if (Number(params["decay"]) < 0.945) {
    return "減衰が速いと、太陽から離れた場所には光が届かない。筋は太陽の近くだけに短く残る。";
  }
  return "各画素から太陽へ向かう直線上でマスクを読む。隙間の先は明るく、柱や木にさえぎられた先は暗い筋になる。";
};

export const demo: DemoModule = {
  alt: "夕暮れの遺跡で、柱や木の隙間から伸びる光の筋（ゴッドレイ）を画面上の処理で描くデモ。太陽を白く、さえぎる物を黒く描いたマスクを作り、各画素から太陽の位置へ向かって何度も読んで足し合わせると、隙間から放射状に伸びる光の筋になる。",
  camera: { position: [0, 1.7, 9], target: [0, 3.1, -6], fov: 46 },
  studio: false,
  controls: [
    { type: "toggle", key: "rays", label: "光の筋", value: true },
    {
      type: "range",
      key: "exposure",
      label: "強さ",
      min: 0,
      max: 1.5,
      step: 0.01,
      value: 0.5,
    },
    {
      type: "range",
      key: "decay",
      label: "減衰（筋の長さ）",
      min: 0.9,
      max: 0.995,
      step: 0.001,
      value: 0.975,
    },
    {
      type: "range",
      key: "samples",
      label: "サンプル数",
      min: 8,
      max: MAX_SAMPLES,
      step: 1,
      value: 60,
    },
    { type: "toggle", key: "mask", label: "遮蔽マスクを表示", value: false },
    { type: "toggle", key: "move", label: "太陽を動かす", value: true },
  ],
  legend: [{ color: palette.amber, label: "太陽" }],
  setup(context) {
    const { scene, params, renderer, camera } = context;
    const random = rng(9);
    // 夕空：太陽の周りほど明るい
    const sunDirection = new Vector3();
    const dome = new Mesh(
      new SphereGeometry(150, 48, 24),
      new ShaderMaterial({
        uniforms: { uSun: { value: sunDirection } },
        side: BackSide,
        depthWrite: false,
        vertexShader: /* glsl */ `
          varying vec3 vDirection;
          void main() {
            vDirection = position;
            gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
          }
        `,
        fragmentShader: /* glsl */ `
          uniform vec3 uSun;
          varying vec3 vDirection;
          void main() {
            vec3 ray = normalize(vDirection);
            float up = max(ray.y, 0.0);
            vec3 color = mix(vec3(0.42, 0.2, 0.13), vec3(0.05, 0.065, 0.13), 1.0 - exp(-up * 3.6));
            float toward = max(dot(ray, uSun), 0.0);
            color += vec3(0.9, 0.42, 0.14) * (pow(toward, 6.0) * 0.22 + pow(toward, 60.0) * 0.5);
            gl_FragColor = vec4(color, 1.0);
          }
        `,
      })
    );
    dome.renderOrder = -10;
    const skyLight = new HemisphereLight("#8d86b8", "#4a3328", 0.9);
    const sunLight = new DirectionalLight("#ffb469", 4);
    sunLight.castShadow = true;
    sunLight.shadow.mapSize.set(2048, 2048);
    sunLight.shadow.camera.left = -16;
    sunLight.shadow.camera.right = 16;
    sunLight.shadow.camera.top = 16;
    sunLight.shadow.camera.bottom = -16;
    sunLight.shadow.camera.far = 80;
    sunLight.shadow.bias = -0.0006;
    sunLight.shadow.normalBias = 0.03;
    const ground = new Mesh(
      new CircleGeometry(120, 64),
      standard("#5b5045", { roughness: 1, metalness: 0 })
    );
    ground.rotation.x = -Math.PI / 2;
    ground.receiveShadow = true;
    scene.add(dome, skyLight, sunLight, sunLight.target, ground);

    // さえぎる物：崩れた柱と梁、木
    const ruins = new Group();
    const stone = standard("#8a7c70", { roughness: 0.95, metalness: 0 });
    const bark = standard("#3a2c24", { roughness: 1, metalness: 0 });
    const leaves = standard("#33422f", { roughness: 1, metalness: 0 });
    const add = (mesh: Mesh) => {
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      ruins.add(mesh);
    };
    const heights = [2.1, 4.6, 4.6, 3.4, 4.6, 4.6, 2.7] as const;
    for (const [index, height] of heights.entries()) {
      const x = (index - 3) * 1.95;
      const pillar = new Mesh(
        new CylinderGeometry(0.27, 0.32, height, 20),
        stone
      );
      pillar.position.set(x, height / 2, -5);
      const base = new Mesh(new BoxGeometry(0.95, 0.3, 0.95), stone);
      base.position.set(x, 0.15, -5);
      add(pillar);
      add(base);
    }
    for (const x of [-2.925, 2.925]) {
      const lintel = new Mesh(new BoxGeometry(2.9, 0.42, 0.85), stone);
      lintel.position.set(x, 4.81, -5);
      add(lintel);
    }
    for (let index = 0; index < 18; index++) {
      const side = index % 2 === 0 ? -1 : 1;
      const x = side * (4.5 + random() * 13);
      const z = -11 - random() * 12;
      const scale = 1 + random() * 1.1;
      const trunk = new Mesh(new CylinderGeometry(0.09, 0.15, 1.6, 8), bark);
      trunk.position.set(x, 0.8 * scale, z);
      trunk.scale.setScalar(scale);
      add(trunk);
      // 段になった針葉樹
      for (let layer = 0; layer < 4; layer++) {
        const crown = new Mesh(
          new ConeGeometry(1.05 - layer * 0.21, 1.35, 9),
          leaves
        );
        crown.position.set(x, (1.55 + layer * 0.72) * scale, z);
        crown.rotation.y = random() * Math.PI;
        crown.scale.setScalar(scale);
        add(crown);
      }
    }
    scene.add(ruins);

    // 太陽（空に置いた円盤）
    const sun = new Mesh(
      new CircleGeometry(SUN_RADIUS, 48),
      new MeshBasicMaterial({
        color: new Color("#ffe2b0").multiplyScalar(5),
        toneMapped: false,
      })
    );
    scene.add(sun);
    const maskScene = new Scene();
    // マスクでは、太陽の周りの明るい空も弱く描く
    const maskSun = new Mesh(
      new CircleGeometry(MASK_RADIUS, 64),
      new ShaderMaterial({
        depthTest: false,
        vertexShader: /* glsl */ `
          varying vec2 vPlane;
          void main() {
            vPlane = position.xy;
            gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
          }
        `,
        fragmentShader: /* glsl */ `
          varying vec2 vPlane;
          void main() {
            float away = length(vPlane);
            float halo = 0.3 * pow(max(1.0 - away / ${MASK_RADIUS.toFixed(1)}, 0.0), 1.6);
            float disc = 1.0 - smoothstep(${(SUN_RADIUS - 0.1).toFixed(2)}, ${SUN_RADIUS.toFixed(2)}, away);
            gl_FragColor = vec4(vec3(max(halo, disc)), 1.0);
          }
        `,
      })
    );
    maskScene.add(maskSun);
    // scene の外に置いた物は、自分で片付ける
    context.track(maskSun.geometry);
    context.track(maskSun.material);

    const sceneTarget = screenTarget(context, { depth: true });
    const maskTarget = screenTarget(context, { scale: 0.5, float: false });
    const raysTarget = screenTarget(context, { scale: 0.5 });
    const black = context.track(new MeshBasicMaterial({ color: "#000000" }));
    const rays = fullscreenPass(
      context,
      new ShaderMaterial({
        uniforms: {
          uMask: { value: maskTarget.texture },
          uSun: { value: new Vector2(0.5, 0.5) },
          uDecay: { value: 0.975 },
          uSamples: { value: 60 },
        },
        vertexShader: fullscreenVertex,
        fragmentShader: /* glsl */ `
          uniform sampler2D uMask;
          uniform vec2 uSun;
          uniform float uDecay;
          uniform float uSamples;
          varying vec2 vUv;
          float gradientNoise(vec2 p) {
            return fract(52.9829189 * fract(dot(p, vec2(0.06711056, 0.00583715))));
          }
          void main() {
            // 太陽の位置へ向かって少しずつ進みながらマスクを読み、減衰させて足す
            vec2 delta = (vUv - uSun) / uSamples;
            // 読み始めを画素ごとにずらし、読む間隔による縞を散らす
            vec2 coord = vUv - delta * gradientNoise(gl_FragCoord.xy);
            // 歩数を変えても同じ距離で同じだけ弱まるよう、60 回を基準にする
            float decay = pow(uDecay, 60.0 / uSamples);
            float illumination = 1.0;
            float sum = 0.0;
            for (int i = 0; i < ${MAX_SAMPLES}; i++) {
              if (float(i) >= uSamples) break;
              sum += texture2D(uMask, coord).r * illumination;
              illumination *= decay;
              coord -= delta;
            }
            gl_FragColor = vec4(vec3(sum / uSamples), 1.0);
          }
        `,
      })
    );
    const composite = fullscreenPass(
      context,
      new ShaderMaterial({
        uniforms: {
          uScene: { value: sceneTarget.texture },
          uMask: { value: maskTarget.texture },
          uRays: { value: raysTarget.texture },
          uTexel: { value: new Vector2() },
          uStrength: { value: 0 },
          uShowMask: { value: 0 },
        },
        vertexShader: fullscreenVertex,
        fragmentShader: /* glsl */ `
          uniform sampler2D uScene;
          uniform sampler2D uMask;
          uniform sampler2D uRays;
          uniform vec2 uTexel;
          uniform float uStrength;
          uniform float uShowMask;
          varying vec2 vUv;
          void main() {
            if (uShowMask > 0.5) {
              gl_FragColor = vec4(texture2D(uMask, vUv).rgb, 1.0);
              return;
            }
            // 半分の解像度で求めた筋を、4×4 の平均でなめらかにして足す
            float sum = 0.0;
            for (int j = 0; j < 4; j++) {
              for (int i = 0; i < 4; i++) {
                sum += texture2D(uRays, vUv + (vec2(float(i), float(j)) - 1.5) * uTexel).r;
              }
            }
            vec3 color = texture2D(uScene, vUv).rgb;
            color += sum / 16.0 * uStrength * vec3(1.0, 0.68, 0.36);
            gl_FragColor = vec4(color, 1.0);
            #include <tonemapping_fragment>
            #include <colorspace_fragment>
          }
        `,
      })
    );
    context.onResize(() => {
      const { uTexel } = composite.material.uniforms;
      if (uTexel) {
        uTexel.value = new Vector2(1 / raysTarget.width, 1 / raysTarget.height);
      }
    });

    const clearColor = new Color();
    const renderMask = () => {
      renderer.getClearColor(clearColor);
      const clearAlpha = renderer.getClearAlpha();
      const { autoClear } = renderer;
      renderer.setRenderTarget(maskTarget);
      renderer.setClearColor("#000000", 1);
      renderer.clear();
      renderer.autoClear = false;
      renderer.render(maskScene, camera);
      // さえぎる物だけを黒で重ねる
      const { background } = scene;
      scene.background = null;
      const hidden = [dome, sun];
      for (const mesh of hidden) {
        mesh.visible = false;
      }
      scene.overrideMaterial = black;
      renderer.shadowMap.autoUpdate = false;
      renderer.render(scene, camera);
      renderer.shadowMap.autoUpdate = true;
      scene.overrideMaterial = null;
      scene.background = background;
      for (const mesh of hidden) {
        mesh.visible = true;
      }
      renderer.autoClear = autoClear;
      renderer.setClearColor(clearColor, clearAlpha);
    };
    context.setRender(() => {
      renderer.setRenderTarget(sceneTarget);
      renderer.render(scene, camera);
      renderMask();
      rays.render(renderer, raysTarget);
      composite.render(renderer, null);
    });

    const forward = new Vector3();
    const projected = new Vector3();
    let time = 0;
    return {
      update({ dt }) {
        if (params["move"] === true) {
          time += dt;
        }
        sun.position.set(
          Math.sin(time * 0.13) * 26,
          17 + Math.cos(time * 0.19) * 5,
          -SUN_DISTANCE
        );
        sun.lookAt(camera.position);
        maskSun.position.copy(sun.position);
        maskSun.quaternion.copy(sun.quaternion);
        sunDirection.copy(sun.position).normalize();
        sunLight.target.position.set(0, 0, -4);
        sunLight.position
          .copy(sunDirection)
          .multiplyScalar(40)
          .add(sunLight.target.position);

        // 画面の外や背後にあるほど弱める
        camera.getWorldDirection(forward);
        projected.copy(sun.position).project(camera);
        const outside = Math.max(Math.abs(projected.x), Math.abs(projected.y));
        const ahead = forward.dot(
          projected.copy(sun.position).sub(camera.position).normalize()
        );
        const visible =
          smoothstep(0.1, 0.35, ahead) * (1 - smoothstep(1.1, 1.8, outside));
        projected.copy(sun.position).project(camera);
        const march = rays.material.uniforms;
        const samples = Number(params["samples"]);
        if (march["uSun"] && march["uDecay"] && march["uSamples"]) {
          march["uSun"].value = new Vector2(
            clamp(projected.x, -4, 4) * 0.5 + 0.5,
            clamp(projected.y, -4, 4) * 0.5 + 0.5
          );
          march["uDecay"].value = Number(params["decay"]);
          march["uSamples"].value = samples;
        }
        const { uStrength, uShowMask } = composite.material.uniforms;
        if (uStrength && uShowMask) {
          uStrength.value =
            params["rays"] === true
              ? Number(params["exposure"]) * 7 * visible
              : 0;
          uShowMask.value = params["mask"] === true ? 1 : 0;
        }
        context.readout("マスクを読む回数", `${samples} 回 / 画素`);
        context.caption(describe(params, visible));
      },
    };
  },
};
