import {
  AmbientLight,
  BoxGeometry,
  CylinderGeometry,
  DirectionalLight,
  DoubleSide,
  Group,
  LatheGeometry,
  Matrix4,
  Mesh,
  PlaneGeometry,
  ShaderMaterial,
  Vector2,
  Vector3,
} from "three";
import type { Texture } from "three";
import { glslSimplex } from "../../glsl";
import { palette, standard } from "../../kit";
import {
  fullscreenPass,
  fullscreenVertex,
  pavingTexture,
  screenTarget,
} from "../../post";
import type { DemoModule, DemoParams } from "../../types";

const MAX_STEPS = 96;
const WALL_X = -6;
const CEILING = 6.4;
const WINDOWS = [-4.1, -1.5, 1.1, 3.7] as const;
const WINDOW_WIDTH = 1.15;
const WINDOW_BOTTOM = 1.7;
const WINDOW_TOP = 5.3;

const describe = (params: DemoParams) => {
  const density = Number(params["density"]);
  if (density < 0.005) {
    return "霧がないと光を散らすものがなく、床に落ちた日なただけが見える。空中の光の筋は消える。";
  }
  if (params["shadow"] !== true) {
    return "影を調べないと、壁の裏側の霧まで光が当たっていることになり、広間全体が一様に光る。筋は現れない。";
  }
  if (Number(params["steps"]) <= 16) {
    return "歩数が少ないと、光の筋をまたいで進んでしまう標本が増え、筋の縁に粗い模様が出る。";
  }
  if (density > 0.2) {
    return "霧が濃いと、手前の霧の光が重なって奥が見えにくくなる。壁や柱の明暗も弱くなる。";
  }
  return "視線に沿って霧の中を進み、各地点に日差しが届くかを影のマップで調べる。届く地点の光を足すと筋になる。";
};

/** 窓のある壁：窓の間の壁、上下の壁、窓の桟。 */
function windowWall(stone: ReturnType<typeof standard>) {
  const group = new Group();
  const add = (width: number, height: number, y: number, z: number) => {
    const block = new Mesh(new BoxGeometry(0.5, height, width), stone);
    block.position.set(WALL_X, y, z);
    group.add(block);
  };
  const length = 19;
  add(length, WINDOW_BOTTOM + 0.5, (WINDOW_BOTTOM - 0.5) / 2, 0);
  add(length, CEILING - WINDOW_TOP, (CEILING + WINDOW_TOP) / 2, 0);
  const middle = (WINDOW_TOP + WINDOW_BOTTOM) / 2;
  const tall = WINDOW_TOP - WINDOW_BOTTOM;
  let from = -length / 2;
  for (const z of [...WINDOWS, Number.POSITIVE_INFINITY]) {
    const to = Math.min(length / 2, z - WINDOW_WIDTH / 2);
    add(to - from, tall, middle, (from + to) / 2);
    from = z + WINDOW_WIDTH / 2;
  }
  for (const z of WINDOWS) {
    const upright = new Mesh(new BoxGeometry(0.1, tall, 0.09), stone);
    upright.position.set(WALL_X, middle, z);
    group.add(upright);
    for (const share of [0.33, 0.66]) {
      const rail = new Mesh(new BoxGeometry(0.1, 0.09, WINDOW_WIDTH), stone);
      rail.position.set(WALL_X, WINDOW_BOTTOM + tall * share, z);
      group.add(rail);
    }
  }
  return group;
}

/** 台座に載せた壺。 */
function urn() {
  const profile = [
    [0, 0],
    [0.24, 0],
    [0.27, 0.06],
    [0.16, 0.16],
    [0.36, 0.5],
    [0.44, 0.82],
    [0.36, 1.1],
    [0.19, 1.26],
    [0.2, 1.38],
    [0.28, 1.45],
  ].map(([x, y]) => new Vector2(x, y));
  const group = new Group();
  const pedestal = new Mesh(
    new BoxGeometry(0.95, 0.9, 0.95),
    standard("#8a847b", { roughness: 0.9, metalness: 0 })
  );
  pedestal.position.y = 0.45;
  const vase = new Mesh(
    new LatheGeometry(profile, 48),
    standard("#b08a63", { roughness: 0.6, metalness: 0 })
  );
  vase.position.y = 0.9;
  group.add(pedestal, vase);
  return group;
}

export const demo: DemoModule = {
  alt: "窓の並ぶ暗い広間に日が差し込み、空間を満たす霧が光の筋として見えるボリューメトリックフォグのデモ。視線に沿って霧の中を進み、各地点に光が届くかを影のマップで調べるので、窓枠や柱の影で光の筋が区切られる。霧の濃さのむらを動かすと、光の中を霧が漂う。",
  camera: { position: [7.4, 2.5, 8.2], target: [-1.9, 2.35, -0.9], fov: 42 },
  studio: false,
  controls: [
    {
      type: "range",
      key: "density",
      label: "霧の濃さ",
      min: 0,
      max: 0.3,
      step: 0.005,
      value: 0.08,
    },
    { type: "toggle", key: "shadow", label: "影で光をさえぎる", value: true },
    {
      type: "toggle",
      key: "noise",
      label: "濃さのむら（漂う霧）",
      value: true,
    },
    {
      type: "range",
      key: "steps",
      label: "視線方向の歩数",
      min: 8,
      max: MAX_STEPS,
      step: 1,
      value: 48,
    },
    { type: "toggle", key: "sweep", label: "光を動かす", value: true },
  ],
  legend: [{ color: palette.amber, label: "窓から差し込む日差し" }],
  setup(context) {
    const { scene, params, renderer, camera } = context;
    scene.add(new AmbientLight("#9fb0cf", 0.8));
    const stone = standard("#8c857c", { roughness: 0.95, metalness: 0 });
    // 壁の付け根から光が漏れないよう、影は両面で描く
    stone.shadowSide = DoubleSide;
    const floorMaterial = standard("#8f8579", { roughness: 0.9, metalness: 0 });
    floorMaterial.map = context.track(pavingTexture(20));
    const floor = new Mesh(new PlaneGeometry(20, 20), floorMaterial);
    floor.rotation.x = -Math.PI / 2;
    floor.position.set(3, 0, 0);
    const ceiling = new Mesh(new BoxGeometry(20, 0.6, 20), stone);
    ceiling.position.set(3, CEILING + 0.3, 0);
    const back = new Mesh(new BoxGeometry(20, CEILING + 1, 0.5), stone);
    back.position.set(3, CEILING / 2, -7);
    const hall = new Group();
    hall.add(floor, ceiling, back, windowWall(stone));
    for (const z of [-4.6, -0.4, 3.8]) {
      const pillar = new Mesh(
        new CylinderGeometry(0.32, 0.36, CEILING, 32),
        stone
      );
      pillar.position.set(-2.3, CEILING / 2, z);
      const plinth = new Mesh(new BoxGeometry(1, 0.35, 1), stone);
      plinth.position.set(-2.3, 0.175, z);
      hall.add(pillar, plinth);
    }
    const vase = urn();
    vase.position.set(0.9, 0, -1.9);
    hall.add(vase);
    hall.traverse((child) => {
      child.castShadow = true;
      child.receiveShadow = true;
    });
    scene.add(hall);

    const sun = new DirectionalLight("#ffd19a", 5);
    sun.castShadow = true;
    sun.shadow.mapSize.set(2048, 2048);
    sun.shadow.camera.left = -10;
    sun.shadow.camera.right = 10;
    sun.shadow.camera.top = 9;
    sun.shadow.camera.bottom = -9;
    sun.shadow.camera.near = 1;
    sun.shadow.camera.far = 40;
    sun.shadow.bias = -0.0008;
    sun.shadow.normalBias = 0.02;
    scene.add(sun, sun.target);

    const sceneTarget = screenTarget(context, { depth: true });
    const fogTarget = screenTarget(context, { scale: 0.5 });
    const view = {
      uDepth: { value: sceneTarget.depthTexture as Texture | null },
      uProjectionInverse: { value: new Matrix4() },
      uCameraWorld: { value: new Matrix4() },
    };
    const uniforms = {
      ...view,
      uShadowMap: { value: null as Texture | null },
      uShadowMatrix: { value: new Matrix4() },
      uUseShadow: { value: 1 },
      uToSun: { value: new Vector3() },
      uDensity: { value: 0.08 },
      uNoise: { value: 1 },
      uSteps: { value: 48 },
      uTime: { value: 0 },
    };
    const depthGlsl = /* glsl */ `
      uniform sampler2D uDepth;
      uniform mat4 uProjectionInverse;
      uniform mat4 uCameraWorld;
      vec3 viewPosition(vec2 uv) {
        vec4 view = uProjectionInverse * vec4(uv * 2.0 - 1.0, texture2D(uDepth, uv).r * 2.0 - 1.0, 1.0);
        return view.xyz / view.w;
      }
    `;
    const march = fullscreenPass(
      context,
      new ShaderMaterial({
        uniforms,
        vertexShader: fullscreenVertex,
        fragmentShader: /* glsl */ `
          ${glslSimplex}
          ${depthGlsl}
          uniform sampler2DShadow uShadowMap;
          uniform mat4 uShadowMatrix;
          uniform float uUseShadow;
          uniform vec3 uToSun;
          uniform float uDensity;
          uniform float uNoise;
          uniform float uSteps;
          uniform float uTime;
          varying vec2 vUv;
          float gradientNoise(vec2 p) {
            return fract(52.9829189 * fract(dot(p, vec2(0.06711056, 0.00583715))));
          }
          float fogDensity(vec3 p) {
            if (uNoise < 0.5) return uDensity;
            float n = fbm3(p * 0.42 + vec3(uTime * 0.1, -uTime * 0.04, uTime * 0.06), 3);
            return uDensity * clamp(0.85 + 1.5 * n, 0.08, 2.4);
          }
          // その地点に日差しが届くか（届くなら 1、影なら 0）
          float sunVisibility(vec3 p) {
            if (uUseShadow < 0.5) return 1.0;
            vec4 coord = uShadowMatrix * vec4(p, 1.0);
            coord.xyz /= coord.w;
            // 影のマップの外は広間の外側にあたるので、日差しは届かないものとする
            if (any(lessThan(coord.xyz, vec3(0.0))) || any(greaterThan(coord.xyz, vec3(1.0)))) return 0.0;
            return texture(uShadowMap, vec3(coord.xy, coord.z - 0.001));
          }
          void main() {
            vec3 toSurface = (uCameraWorld * vec4(viewPosition(vUv), 1.0)).xyz - uCameraWorld[3].xyz;
            float reach = min(length(toSurface), 24.0);
            vec3 rd = normalize(toSurface);
            float stepSize = reach / uSteps;
            // 読み始めを画素ごとにずらす。残る模様は合成のときに平均する
            float t = stepSize * gradientNoise(gl_FragCoord.xy);
            // 位相関数：光の進む向き（-uToSun）と、目へ向かう向き（-rd）のなす角
            float g = 0.4;
            float phase = (1.0 - g * g) / (4.0 * 3.14159 * pow(1.0 + g * g - 2.0 * g * dot(uToSun, rd), 1.5));
            vec3 sunLight = vec3(1.0, 0.74, 0.44) * 22.0 * phase;
            vec3 ambient = vec3(0.026, 0.031, 0.045);
            float transmittance = 1.0;
            vec3 scattered = vec3(0.0);
            for (int i = 0; i < ${MAX_STEPS}; i++) {
              if (float(i) >= uSteps) break;
              vec3 p = uCameraWorld[3].xyz + rd * t;
              float stepT = exp(-fogDensity(p) * stepSize);
              scattered += transmittance * (sunLight * sunVisibility(p) + ambient) * (1.0 - stepT);
              transmittance *= stepT;
              t += stepSize;
            }
            gl_FragColor = vec4(scattered, transmittance);
          }
        `,
      })
    );
    const composite = fullscreenPass(
      context,
      new ShaderMaterial({
        uniforms: {
          ...view,
          uScene: { value: sceneTarget.texture },
          uFog: { value: fogTarget.texture },
          uTexel: { value: new Vector2() },
        },
        vertexShader: fullscreenVertex,
        fragmentShader: /* glsl */ `
          ${depthGlsl}
          uniform sampler2D uScene;
          uniform sampler2D uFog;
          uniform vec2 uTexel;
          varying vec2 vUv;
          void main() {
            // 半分の解像度の霧を 4×4 で平均する。奥行きの違う画素は混ぜない
            float here = -viewPosition(vUv).z;
            vec4 fog = vec4(0.0);
            float total = 0.0;
            for (int j = 0; j < 4; j++) {
              for (int i = 0; i < 4; i++) {
                vec2 uv = vUv + (vec2(float(i), float(j)) - 1.5) * uTexel;
                float there = -viewPosition(uv).z;
                float weight = exp(-abs(there - here) * 3.0) + 1e-4;
                fog += texture2D(uFog, uv) * weight;
                total += weight;
              }
            }
            fog /= total;
            gl_FragColor = vec4(texture2D(uScene, vUv).rgb * fog.a + fog.rgb, 1.0);
            #include <tonemapping_fragment>
            #include <colorspace_fragment>
          }
        `,
      })
    );
    context.onResize(() => {
      const { uTexel } = composite.material.uniforms;
      if (uTexel) {
        uTexel.value = new Vector2(1 / fogTarget.width, 1 / fogTarget.height);
      }
    });
    context.setRender(() => {
      renderer.setRenderTarget(sceneTarget);
      renderer.render(scene, camera);
      uniforms.uShadowMap.value = sun.shadow.map?.depthTexture ?? null;
      uniforms.uShadowMatrix.value.copy(sun.shadow.matrix);
      view.uProjectionInverse.value.copy(camera.projectionMatrixInverse);
      view.uCameraWorld.value.copy(camera.matrixWorld);
      march.render(renderer, fogTarget);
      composite.render(renderer, null);
    });

    let time = 0;
    let swing = 0;
    return {
      update({ dt }) {
        time += dt;
        if (params["sweep"] === true) {
          swing += dt;
        }
        const azimuth = -0.3 + Math.sin(swing * 0.23) * 0.22;
        const elevation = 0.6 + Math.cos(swing * 0.17) * 0.09;
        uniforms.uToSun.value.set(
          -Math.cos(elevation) * Math.cos(azimuth),
          Math.sin(elevation),
          Math.cos(elevation) * Math.sin(azimuth)
        );
        sun.target.position.set(-1.5, 2, -0.5);
        sun.position
          .copy(uniforms.uToSun.value)
          .multiplyScalar(20)
          .add(sun.target.position);
        uniforms.uTime.value = time;
        uniforms.uDensity.value = Number(params["density"]);
        uniforms.uNoise.value = params["noise"] === true ? 1 : 0;
        uniforms.uUseShadow.value = params["shadow"] === true ? 1 : 0;
        uniforms.uSteps.value = Number(params["steps"]);
        context.readout(
          "影のマップを読む回数",
          params["shadow"] === true
            ? `${uniforms.uSteps.value} 回 / 視線`
            : "0 回"
        );
        context.caption(describe(params));
      },
    };
  },
};
