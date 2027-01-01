import {
  AdditiveBlending,
  BoxGeometry,
  CylinderGeometry,
  DodecahedronGeometry,
  DoubleSide,
  Mesh,
  OctahedronGeometry,
  PlaneGeometry,
  ShaderMaterial,
} from "three";
import { glslHash, glslPerlin, glslSimplex } from "../../glsl";
import { palette, standard } from "../../kit";
import type { DemoModule, DemoParams } from "../../types";

const plainVertex = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

const debugChunk = /* glsl */ `
  vec3 uvDebug(vec2 uv) {
    vec2 f = fract(uv);
    vec3 color = vec3(f.x, f.y, 0.25) * 0.85;
    vec2 grid = abs(fract(uv * 4.0 - 0.5) - 0.5) / fwidth(uv * 4.0);
    float line = 1.0 - min(min(grid.x, grid.y), 1.0);
    return mix(color, vec3(0.9), line * 0.5);
  }
`;

const waterfallFragment = /* glsl */ `
  ${glslHash}
  ${glslPerlin}
  ${debugChunk}
  uniform float uTime;
  uniform float uLayers;
  uniform float uDebug;
  varying vec2 vUv;
  // 縦に長い筋の模様
  float streaks(vec2 uv) {
    return perlinFbm(vec2(uv.x * 9.0, uv.y * 1.2), 4, 2.0, 0.5) * 0.5 + 0.5;
  }
  void main() {
    // v を増やすと、模様は v の小さいほう（下）へ流れて見える
    vec2 uv1 = vUv + vec2(0.0, uTime);
    vec2 uv2 = vUv * 1.7 + vec2(0.3, uTime * 2.6);
    if (uDebug > 0.5) {
      gl_FragColor = vec4(uvDebug(uv1), 1.0);
      #include <colorspace_fragment>
      return;
    }
    float a = streaks(uv1);
    float b = uLayers > 0.5 ? streaks(uv2) : a;
    float water = (a + b) * 0.5;
    vec3 color = mix(vec3(0.12, 0.38, 0.55), vec3(0.66, 0.87, 0.96), smoothstep(0.34, 0.66, water));
    color = mix(color, vec3(1.0), smoothstep(0.58, 0.76, water));
    // 滝つぼに近いところは泡で白くする
    color = mix(color, vec3(0.95, 0.99, 1.0), 1.0 - smoothstep(0.02, 0.24, vUv.y + (water - 0.5) * 0.5));
    float ragged = (water - 0.5) * 0.12;
    float edge = smoothstep(0.0, 0.05, vUv.x + ragged) * (1.0 - smoothstep(0.95, 1.0, vUv.x - ragged));
    gl_FragColor = vec4(pow(color, vec3(2.2)), 0.95 * edge);
    #include <colorspace_fragment>
  }
`;

const poolFragment = /* glsl */ `
  ${glslHash}
  ${glslPerlin}
  uniform float uTime;
  varying vec2 vUv;
  void main() {
    vec2 uv = vUv * vec2(4.0, 2.0) + vec2(0.0, uTime * 0.7);
    float n = perlinFbm(uv * vec2(1.6, 2.4), 4, 2.0, 0.5) * 0.5 + 0.5;
    vec3 color = mix(vec3(0.07, 0.24, 0.34), vec3(0.16, 0.42, 0.53), n);
    // 滝が落ちる場所を中心に、泡が広がる
    float r = length((vUv - vec2(0.5, 0.6)) * vec2(4.0, 2.0) / vec2(1.25, 0.7));
    color = mix(color, vec3(0.9, 0.97, 1.0), 1.0 - smoothstep(0.35, 1.0, r + (0.5 - n) * 1.1));
    gl_FragColor = vec4(pow(color, vec3(2.2)), 1.0);
    #include <colorspace_fragment>
  }
`;

const beltFragment = /* glsl */ `
  ${debugChunk}
  uniform float uTime;
  uniform float uDebug;
  varying vec2 vUv;
  void main() {
    vec2 uv = vec2(vUv.x * 6.0 - uTime * 1.5, vUv.y);
    if (uDebug > 0.5) {
      gl_FragColor = vec4(uvDebug(uv), 1.0);
      #include <colorspace_fragment>
      return;
    }
    float slat = step(0.12, fract(uv.x));
    float chevron = step(0.5, fract(uv.x * 2.0 + abs(vUv.y - 0.5)));
    vec3 color = mix(vec3(0.05), mix(vec3(0.17, 0.17, 0.18), vec3(0.95, 0.72, 0.3), chevron * 0.45), slat);
    gl_FragColor = vec4(pow(color, vec3(2.2)), 1.0);
    #include <colorspace_fragment>
  }
`;

const shieldFragment = /* glsl */ `
  ${glslSimplex}
  ${debugChunk}
  uniform float uTime;
  uniform float uLayers;
  uniform float uDebug;
  varying vec2 vUv;
  varying float vFacing;
  // 六角形の格子。縁で 1、中心で 0
  float hexagon(vec2 p) {
    const vec2 size = vec2(1.0, 1.7320508);
    vec2 a = mod(p, size) - size * 0.5;
    vec2 b = mod(p - size * 0.5, size) - size * 0.5;
    vec2 q = abs(dot(a, a) < dot(b, b) ? a : b);
    return 2.0 * max(dot(q, size * 0.5), q.x);
  }
  void main() {
    // 円周に模様がちょうど 16 個並ぶので、u の 0 と 1 がつながる
    vec2 uv1 = vUv * vec2(16.0, 6.8) + vec2(uTime * 1.2, 0.0);
    if (uDebug > 0.5) {
      gl_FragColor = vec4(uvDebug(uv1 * 0.25) * 0.3, 1.0);
      #include <colorspace_fragment>
      return;
    }
    float line = smoothstep(0.84, 0.98, hexagon(uv1));
    float flow = 0.35;
    if (uLayers > 0.5) {
      // 逆向きに流れる明るさのむら。円周に沿って読むので継ぎ目が出ない
      float angle = (vUv.x - uTime * 0.12) * 6.2831853;
      float n = snoise(vec3(cos(angle), sin(angle), vUv.y * 1.6 - uTime * 0.3) * 1.5) * 0.5 + 0.5;
      flow = n * n;
    }
    float rim = pow(1.0 - abs(vFacing), 2.0);
    float fade = smoothstep(0.0, 0.12, vUv.y) * (1.0 - smoothstep(0.7, 1.0, vUv.y));
    vec3 color = vec3(0.1, 0.72, 0.66) * (line * (0.18 + flow) + flow * 0.16 + rim * 0.3) * fade;
    gl_FragColor = vec4(color, 1.0);
  }
`;

function describe(params: DemoParams) {
  if (params["debug"] === true) {
    return "赤が u、緑が v の小数部分。形は止まったまま、読み取る座標だけが流れている。";
  }
  if (Number(params["speed"]) === 0) {
    return "速さが 0 なので UV に足す値が変わらず、模様も止まる。";
  }
  return params["layers"] === true
    ? "時間で変えているのは、模様を読む座標 (u, v) だけ。形を動かさずに、水やベルトが流れて見える。"
    : "1 層だけにすると、同じ模様がそのまま滑っていく。滝の筋を目で追うと、形が変わらないことが分かる。";
}

export const demo: DemoModule = {
  alt: "岩壁を流れ落ちる滝、ベルトコンベア、回転するエネルギーシールドのデモ。どれも形は動いておらず、模様を読む UV 座標を時間でずらすだけで流れを表している。UV を色で表示すると、座標そのものが流れている様子が分かる。",
  camera: { position: [0.6, 3.1, 7.6], target: [0.15, 1.7, 0] },
  bloom: { strength: 0.3, radius: 0.4, threshold: 0.85 },
  controls: [
    {
      type: "range",
      key: "speed",
      label: "スクロールの速さ",
      min: 0,
      max: 2,
      step: 0.05,
      value: 0.6,
    },
    {
      type: "toggle",
      key: "layers",
      label: "速さの違う 2 層を重ねる",
      value: true,
      hint: "滝とシールドに効きます。",
    },
    { type: "toggle", key: "debug", label: "UV 座標を色で表示", value: false },
  ],
  legend: [
    { color: palette.sky, label: "滝（下へスクロール）" },
    { color: palette.amber, label: "ベルト（右へスクロール）" },
    { color: palette.cyan, label: "シールド（横へスクロール）" },
  ],
  setup(context) {
    const { scene, params } = context;
    const uniforms = {
      uTime: { value: 0 },
      uLayers: { value: 1 },
      uDebug: { value: 0 },
    };
    const rock = standard("#4a453d", { roughness: 0.95 });
    rock.flatShading = true;
    const cliff = new Mesh(new BoxGeometry(3.2, 3.6, 1), rock);
    cliff.position.set(-1.6, 1.8, -0.8);
    cliff.castShadow = true;
    scene.add(cliff);
    // 滝の両脇と滝つぼの縁に置く岩
    for (const [x, y, z, radius] of [
      [-2.75, 3.3, -0.3, 0.42],
      [-0.5, 3.35, -0.3, 0.36],
      [-2.95, 1.7, -0.3, 0.48],
      [-0.35, 1.5, -0.3, 0.42],
      [-3.1, 0.12, 0.35, 0.5],
      [-0.15, 0.1, 0.3, 0.42],
      [-2.9, 0.05, 1.5, 0.3],
      [-0.4, 0.05, 1.6, 0.26],
    ] as const) {
      const boulder = new Mesh(new DodecahedronGeometry(radius, 0), rock);
      boulder.position.set(x, y, z);
      boulder.rotation.set(x * 3, y * 2, z * 5);
      boulder.castShadow = true;
      scene.add(boulder);
    }
    const pool = new Mesh(
      new PlaneGeometry(4, 2),
      new ShaderMaterial({
        uniforms,
        vertexShader: plainVertex,
        fragmentShader: poolFragment,
      })
    );
    pool.rotation.x = -Math.PI / 2;
    pool.position.set(-1.6, 0.03, 0.8);
    const waterfall = new Mesh(
      new PlaneGeometry(1.7, 3.6, 1, 24),
      new ShaderMaterial({
        uniforms,
        transparent: true,
        side: DoubleSide,
        vertexShader: /* glsl */ `
          varying vec2 vUv;
          void main() {
            vUv = uv;
            // 下へ行くほど手前に張り出す形。時間では変わらない
            vec3 p = position;
            p.z += (1.0 - uv.y) * (1.0 - uv.y) * 0.9;
            gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0);
          }
        `,
        fragmentShader: waterfallFragment,
      })
    );
    waterfall.position.set(-1.6, 1.83, -0.28);
    scene.add(pool, waterfall);

    const belt = new Mesh(
      new PlaneGeometry(3, 0.9),
      new ShaderMaterial({
        uniforms,
        vertexShader: plainVertex,
        fragmentShader: beltFragment,
      })
    );
    belt.rotation.x = -Math.PI / 2;
    belt.position.set(2.2, 0.42, 1.2);
    const beltBase = new Mesh(
      new BoxGeometry(3.2, 0.4, 1),
      standard("#35332f", { metalness: 0.5, roughness: 0.5 })
    );
    beltBase.position.set(2.2, 0.2, 1.2);
    beltBase.castShadow = true;
    scene.add(beltBase, belt);

    const shield = new Mesh(
      new CylinderGeometry(0.95, 0.95, 2.4, 96, 1, true),
      new ShaderMaterial({
        uniforms,
        transparent: true,
        side: DoubleSide,
        depthWrite: false,
        blending: AdditiveBlending,
        vertexShader: /* glsl */ `
          varying vec2 vUv;
          varying float vFacing;
          void main() {
            vUv = uv;
            vec4 view = modelViewMatrix * vec4(position, 1.0);
            vFacing = dot(normalize(normalMatrix * normal), normalize(-view.xyz));
            gl_Position = projectionMatrix * view;
          }
        `,
        fragmentShader: shieldFragment,
      })
    );
    shield.position.set(2.2, 1.36, -0.8);
    const emitter = new Mesh(
      new CylinderGeometry(1, 1.08, 0.14, 64),
      standard("#57534b", { metalness: 0.7, roughness: 0.35 })
    );
    emitter.position.set(2.2, 0.07, -0.8);
    emitter.castShadow = true;
    const crystal = new Mesh(
      new OctahedronGeometry(0.36),
      standard("#d8d2c6", { roughness: 0.25, metalness: 0.1 })
    );
    crystal.scale.y = 1.5;
    crystal.position.set(2.2, 1.05, -0.8);
    crystal.castShadow = true;
    scene.add(emitter, crystal, shield);

    return {
      update({ dt }) {
        uniforms.uTime.value += dt * Number(params["speed"]);
        uniforms.uLayers.value = params["layers"] === true ? 1 : 0;
        uniforms.uDebug.value = params["debug"] === true ? 1 : 0;
        context.readout(
          "UV のずらし量（滝）",
          `v + ${(uniforms.uTime.value % 1).toFixed(2)}`
        );
        context.readout("時間で動く頂点", "0 個");
        context.caption(describe(params));
      },
    };
  },
};
