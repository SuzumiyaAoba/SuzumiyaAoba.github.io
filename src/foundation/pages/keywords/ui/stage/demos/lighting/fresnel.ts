import {
  BackSide,
  BoxGeometry,
  Mesh,
  PlaneGeometry,
  ShaderMaterial,
  SphereGeometry,
  Vector3,
} from "three";
import { schlick } from "../../brdf";
import { palette, standard } from "../../kit";
import type { DemoModule } from "../../types";
import { hudGraph } from "../../widgets";

const WATER_Y = 0.35;
const POOL = { width: 5.2, depth: 3.6 };
const POOL_CENTER = new Vector3(-1.3, WATER_Y, 0);
const BALL_CENTER = new Vector3(2.9, 1, 0);

/** ior は屈折率。金属に入った光はすぐ吸収されるので、中は透けない（0 とする）。 */
const materials = {
  water: { f0: 0.02, ior: 1.33, label: "水" },
  glass: { f0: 0.04, ior: 1.5, label: "ガラス" },
  diamond: { f0: 0.17, ior: 2.42, label: "ダイヤモンド" },
  metal: { f0: 0.9, ior: 0, label: "金属" },
} as const;
type MaterialKey = keyof typeof materials;
const isMaterial = (value: unknown): value is MaterialKey =>
  typeof value === "string" && Object.hasOwn(materials, value);

function describe(material: MaterialKey, fresnel: boolean) {
  const { label, f0 } = materials[material];
  const front = `${Math.round(f0 * 100)}%`;
  if (material === "metal") {
    return fresnel
      ? `金属は正面からでも ${front} ほどを反射する。中に入った光はすぐ吸収されるので、底は見えない。`
      : `反射率を ${front} に固定した状態。もともと反射が強いので、見た目はほとんど変わらない。`;
  }
  return fresnel
    ? `${label}の反射率は、正面からだと ${front}。浅い角度で見るほど上がり、90° では 100% に近づく。`
    : `反射率を、どの角度でも正面と同じ ${front} に固定した状態。遠くの水面も空を映さない。`;
}

/** 空と遠景の山並み。背景にも、水面と球への映り込みにも同じものを使う。 */
const environmentGlsl = /* glsl */ `
  vec3 toLinear(vec3 color) {
    return pow(max(color, 0.0), vec3(2.2));
  }
  vec3 environment(vec3 r) {
    float angle = atan(r.z, r.x);
    float ridge = 0.045 + 0.018 * sin(angle * 7.0) + 0.012 * sin(angle * 17.0 + 1.0)
      + 0.006 * sin(angle * 41.0 + 2.0);
    vec3 sky = mix(vec3(0.95, 0.7, 0.45), vec3(0.25, 0.45, 0.85), smoothstep(0.0, 0.6, r.y));
    vec3 sun = vec3(1.0, 0.85, 0.6) * pow(max(dot(r, normalize(vec3(-0.6, 0.35, -0.7))), 0.0), 220.0) * 3.0;
    vec3 mountain = mix(vec3(0.36, 0.33, 0.37), vec3(0.2, 0.21, 0.28), smoothstep(0.0, 0.05, r.y));
    vec3 ground = mix(vec3(0.3, 0.27, 0.27), vec3(0.09, 0.085, 0.08), smoothstep(0.0, 0.18, -r.y));
    vec3 color = mix(sky + sun, mountain, 1.0 - smoothstep(ridge - 0.002, ridge + 0.002, r.y));
    color = mix(color, ground, 1.0 - smoothstep(-0.002, 0.002, r.y));
    return toLinear(color);
  }
  float reflectance(float cosTheta, float f0, float enabled) {
    return mix(f0, f0 + (1.0 - f0) * pow(1.0 - cosTheta, 5.0), enabled);
  }
`;

export const demo: DemoModule = {
  alt: "夕空の下のプールの水面と透明な球で、見る角度によって反射の強さが変わるフレネル効果を示すデモ。真上から見下ろすと水底のタイルが透けて見え、浅い角度で遠くを見ると空と山並みが映り込む。球も、正面は向こうの景色が透け、縁ほど周囲を強く映す。",
  camera: { position: [0.4, 2.1, 7.8], target: [0.2, 1.05, 0] },
  controls: [
    {
      type: "select",
      key: "material",
      label: "素材（F0 = 正面の反射率）",
      value: "water",
      options: [
        { value: "water", label: "水 2%" },
        { value: "glass", label: "ガラス 4%" },
        { value: "diamond", label: "ダイヤ 17%" },
        { value: "metal", label: "金属 90%" },
      ],
    },
    {
      type: "toggle",
      key: "fresnel",
      label: "フレネル効果",
      value: true,
      hint: "オフにすると、角度に関係なく反射率が F0 のままになります。",
    },
    { type: "toggle", key: "waves", label: "さざ波", value: true },
  ],
  legend: [{ color: palette.amber, label: "今の視線の角度での反射率" }],
  hint: "視点を上下に動かすと、水面を見下ろす角度が変わります。",
  setup(context) {
    const { scene, params, camera } = context;
    const uniforms = {
      uTime: { value: 0 },
      uF0: { value: 0.02 },
      uIor: { value: 1.33 },
      uFresnel: { value: 1 },
      uWaves: { value: 1 },
    };
    const sky = new Mesh(
      new SphereGeometry(60, 48, 32),
      new ShaderMaterial({
        side: BackSide,
        depthWrite: false,
        vertexShader: /* glsl */ `
          varying vec3 vWorld;
          void main() {
            vec4 world = modelMatrix * vec4(position, 1.0);
            vWorld = world.xyz;
            gl_Position = projectionMatrix * viewMatrix * world;
          }
        `,
        fragmentShader: /* glsl */ `
          varying vec3 vWorld;
          ${environmentGlsl}
          void main() {
            gl_FragColor = vec4(environment(normalize(vWorld - cameraPosition)), 1.0);
            #include <tonemapping_fragment>
            #include <colorspace_fragment>
          }
        `,
      })
    );
    sky.renderOrder = -2;
    scene.add(sky);
    const water = new Mesh(
      new PlaneGeometry(POOL.width, POOL.depth),
      new ShaderMaterial({
        uniforms,
        vertexShader: /* glsl */ `
          varying vec3 vWorld;
          void main() {
            vec4 world = modelMatrix * vec4(position, 1.0);
            vWorld = world.xyz;
            gl_Position = projectionMatrix * viewMatrix * world;
          }
        `,
        fragmentShader: /* glsl */ `
          uniform float uTime;
          uniform float uF0;
          uniform float uIor;
          uniform float uFresnel;
          uniform float uWaves;
          varying vec3 vWorld;
          ${environmentGlsl}
          vec3 waveNormal(vec2 p) {
            vec2 g = vec2(0.0);
            g += vec2(0.8, 0.3) * cos(dot(p, vec2(0.8, 0.3)) * 7.0 + uTime * 2.0) * 0.025;
            g += vec2(-0.4, 0.9) * cos(dot(p, vec2(-0.4, 0.9)) * 9.0 + uTime * 2.6) * 0.02;
            g += vec2(0.6, -0.7) * cos(dot(p, vec2(0.6, -0.7)) * 15.0 + uTime * 3.4) * 0.012;
            return normalize(vec3(-g.x * uWaves, 1.0, -g.y * uWaves));
          }
          vec3 poolBottom(vec3 q) {
            vec2 tile = abs(fract(q.xz * 2.5) - 0.5);
            float grout = smoothstep(0.44, 0.47, max(tile.x, tile.y));
            vec3 color = mix(vec3(0.3, 0.75, 0.85), vec3(0.9, 0.95, 0.95), grout);
            float lane = step(abs(q.z), 0.12) * step(abs(q.x - (${POOL_CENTER.x.toFixed(2)})), 2.0);
            return mix(color, vec3(0.05, 0.12, 0.3), lane * 0.8);
          }
          void main() {
            vec3 v = normalize(vWorld - cameraPosition);
            vec3 n = waveNormal(vWorld.xz);
            float fresnel = reflectance(clamp(dot(-v, n), 0.0, 1.0), uF0, uFresnel);
            vec3 reflected = environment(reflect(v, n));
            vec3 refracted = vec3(0.0);
            if (uIor > 1.0) {
              // 屈折した視線が水底（深さ 1.2 m）に当たる点のタイルの色
              vec3 t = refract(v, n, 1.0 / uIor);
              float travel = 1.2 / max(-t.y, 0.05);
              vec3 absorb = exp(-vec3(0.45, 0.12, 0.08) * travel);
              refracted = toLinear(poolBottom(vWorld + t * travel) * absorb * 0.9);
            }
            gl_FragColor = vec4(mix(refracted, reflected, fresnel), 1.0);
            #include <tonemapping_fragment>
            #include <colorspace_fragment>
          }
        `,
      })
    );
    water.rotation.x = -Math.PI / 2;
    water.position.copy(POOL_CENTER);
    scene.add(water);
    const rim = standard("#c9c3b6", { roughness: 0.7 });
    const edges = [
      {
        size: [POOL.width + 0.5, 0.45, 0.25],
        at: [0, 0, POOL.depth / 2 + 0.125],
      },
      {
        size: [POOL.width + 0.5, 0.45, 0.25],
        at: [0, 0, -POOL.depth / 2 - 0.125],
      },
      { size: [0.25, 0.45, POOL.depth], at: [POOL.width / 2 + 0.125, 0, 0] },
      { size: [0.25, 0.45, POOL.depth], at: [-POOL.width / 2 - 0.125, 0, 0] },
    ] as const;
    for (const { size, at } of edges) {
      const edge = new Mesh(new BoxGeometry(size[0], size[1], size[2]), rim);
      edge.position.set(POOL_CENTER.x + at[0], 0.225, POOL_CENTER.z + at[2]);
      edge.castShadow = true;
      edge.receiveShadow = true;
      scene.add(edge);
    }

    const ball = new Mesh(
      new SphereGeometry(0.9, 96, 64),
      new ShaderMaterial({
        uniforms,
        vertexShader: /* glsl */ `
          varying vec3 vWorld;
          varying vec3 vNormal;
          void main() {
            vec4 world = modelMatrix * vec4(position, 1.0);
            vWorld = world.xyz;
            vNormal = normalize(mat3(modelMatrix) * normal);
            gl_Position = projectionMatrix * viewMatrix * world;
          }
        `,
        fragmentShader: /* glsl */ `
          uniform float uF0;
          uniform float uIor;
          uniform float uFresnel;
          varying vec3 vWorld;
          varying vec3 vNormal;
          ${environmentGlsl}
          // 球に入るときと出るときの 2 回、屈折させて向こうの景色を見る
          vec3 through(vec3 v, vec3 n) {
            if (uIor < 1.0) return vec3(0.0);
            vec3 inside = refract(v, n, 1.0 / uIor);
            vec3 exitNormal = normalize(n - 2.0 * dot(n, inside) * inside);
            return environment(refract(inside, -exitNormal, uIor)) * vec3(0.86, 0.95, 0.97);
          }
          void main() {
            vec3 v = normalize(vWorld - cameraPosition);
            vec3 n = normalize(vNormal);
            float fresnel = reflectance(clamp(dot(-v, n), 0.0, 1.0), uF0, uFresnel);
            gl_FragColor = vec4(mix(through(v, n), environment(reflect(v, n)), fresnel), 1.0);
            #include <tonemapping_fragment>
            #include <colorspace_fragment>
          }
        `,
      })
    );
    ball.position.copy(BALL_CENTER);
    ball.castShadow = true;
    scene.add(ball);

    const graph = hudGraph(context, {
      title: "反射率（横軸：視線と法線のなす角 0°〜90°）",
      xLabel: "90°",
    });
    let drawnF0 = -1;
    let drawnFresnel = true;
    const toCamera = new Vector3();
    let time = 0;

    return {
      update({ dt }) {
        time += dt;
        const material: MaterialKey = isMaterial(params["material"])
          ? params["material"]
          : "water";
        const { f0, ior, label } = materials[material];
        const fresnel = params["fresnel"] === true;
        uniforms.uTime.value = time;
        uniforms.uF0.value = f0;
        uniforms.uIor.value = ior;
        uniforms.uFresnel.value = fresnel ? 1 : 0;
        uniforms.uWaves.value = params["waves"] === true ? 1 : 0;
        if (f0 !== drawnF0 || fresnel !== drawnFresnel) {
          drawnF0 = f0;
          drawnFresnel = fresnel;
          graph.setSeries([
            {
              fn: (t) =>
                fresnel ? schlick(Math.cos((t * Math.PI) / 2), f0) : f0,
              color: palette.amber,
              label,
            },
          ]);
        }
        // 水面の中央を見る視線の角度
        toCamera.subVectors(camera.position, POOL_CENTER).normalize();
        const angle = Math.acos(Math.max(0, Math.min(1, toCamera.y)));
        graph.setMarker(angle / (Math.PI / 2));
        const reflectance = fresnel ? schlick(Math.cos(angle), f0) : f0;
        context.readout(
          "視線の角度（水面の中央）",
          `${((angle * 180) / Math.PI).toFixed(0)}°`
        );
        context.readout(
          "その角度での反射率",
          `${(reflectance * 100).toFixed(1)}%`
        );
        context.caption(describe(material, fresnel));
      },
    };
  },
};
