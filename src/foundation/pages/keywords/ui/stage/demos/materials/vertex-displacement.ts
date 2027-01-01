import {
  Color,
  CylinderGeometry,
  DoubleSide,
  InstancedMesh,
  Matrix4,
  Mesh,
  MeshDepthMaterial,
  MeshStandardMaterial,
  PlaneGeometry,
  Quaternion,
  SphereGeometry,
  Vector3,
} from "three";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
import { palette, rng, standard } from "../../kit";
import type { DemoModule, DemoParams } from "../../types";

const BLADES = 4200;
const BLADE_HEIGHT = 0.55;
const FLAG_LENGTH = 1.8;

const windChunk = /* glsl */ `
  uniform float uTime;
  uniform float uWind;
  uniform float uEnabled;
  float gust(vec2 p) {
    return 0.6 + 0.4 * sin(p.x * 0.35 - uTime * 1.3) * sin(p.y * 0.27 + uTime * 0.7);
  }
`;

const flagChunk = /* glsl */ `
  uniform float uWind;
  uniform float uEnabled;
  uniform float uFlagPhase;
  // x = 前後のずれ、y と z = 横方向と縦方向の傾き（法線を作り直すのに使う）
  vec3 flagWave(vec2 p) {
    float grow = 0.22 / ${FLAG_LENGTH.toFixed(1)} * uWind * uEnabled;
    float amplitude = grow * p.x;
    float a = p.x * 3.2 - uFlagPhase;
    float b = a * 2.1 + p.y * 3.0;
    float ripple = sin(a) + 0.35 * sin(b);
    return vec3(
      amplitude * ripple,
      grow * ripple + amplitude * (3.2 * cos(a) + 0.35 * 6.72 * cos(b)),
      amplitude * 0.35 * 3.0 * cos(b)
    );
  }
`;

function grassGeometry() {
  const blades = [0, Math.PI / 2].map((angle) => {
    const plane = new PlaneGeometry(0.07, BLADE_HEIGHT, 1, 5);
    plane.translate(0, BLADE_HEIGHT / 2, 0);
    const position = plane.getAttribute("position");
    for (let index = 0; index < position.count; index++) {
      const y = position.getY(index);
      position.setX(
        index,
        position.getX(index) * Math.max(0, 1 - y / BLADE_HEIGHT) ** 0.8
      );
    }
    plane.rotateY(angle);
    return plane;
  });
  const merged = mergeGeometries(blades);
  // 草は薄い板なので、裏表で明暗が割れないよう法線をすべて上向きにする
  const normal = merged.getAttribute("normal");
  for (let index = 0; index < normal.count; index++) {
    normal.setXYZ(index, 0, 1, 0);
  }
  return merged;
}

function describe(params: DemoParams) {
  if (params["enabled"] !== true) {
    return "頂点変位を止めると、草も旗も作ったときの形のまま動かない。";
  }
  if (Number(params["wind"]) === 0) {
    return "風の強さが 0 なので、足す変位も 0 になる。旗は自重の分だけ垂れている。";
  }
  return "CPU は頂点を書き換えていない。頂点シェーダーが、時間・位置・揺れの重みから毎フレーム変位を足している。";
}

export const demo: DemoModule = {
  alt: "風にそよぐ草原と、はためく旗のデモ。草も旗もメッシュの形は固定で、頂点シェーダーの中で頂点の位置を時間と場所に応じてずらしている。草は根元を固定して先端ほど大きく、旗は竿から遠いほど大きく揺らす。変位を止めると、ただの静止したメッシュに戻る。",
  camera: { position: [3.8, 2.3, 5.6], target: [-0.1, 1.45, 0] },
  controls: [
    { type: "toggle", key: "enabled", label: "頂点変位", value: true },
    {
      type: "range",
      key: "wind",
      label: "風の強さ",
      min: 0,
      max: 2,
      step: 0.05,
      value: 1,
    },
    {
      type: "toggle",
      key: "wire",
      label: "旗の頂点（ワイヤーフレーム）",
      value: false,
    },
  ],
  legend: [
    { color: palette.lime, label: "草（先端ほど大きく変位）" },
    { color: palette.coral, label: "旗（竿から遠いほど大きく変位）" },
  ],
  setup(context) {
    const { scene, params } = context;
    const random = rng(14);
    const uniforms = {
      uTime: { value: 0 },
      uWind: { value: 1 },
      uEnabled: { value: 1 },
      uFlagPhase: { value: 0 },
    };

    const ground = new Mesh(
      new PlaneGeometry(14, 14),
      standard("#2d3a22", { roughness: 1 })
    );
    ground.rotation.x = -Math.PI / 2;
    ground.receiveShadow = true;
    scene.add(ground);

    const grassMaterial = new MeshStandardMaterial({
      roughness: 0.8,
      side: DoubleSide,
    });
    grassMaterial.onBeforeCompile = (shader) => {
      Object.assign(shader.uniforms, uniforms);
      shader.vertexShader = shader.vertexShader
        .replace(
          "#include <common>",
          `#include <common>\n${windChunk}\nvarying float vTip;`
        )
        .replace(
          "#include <begin_vertex>",
          `#include <begin_vertex>
          vec3 root = (instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0)).xyz;
          float tip = clamp(position.y / ${BLADE_HEIGHT.toFixed(2)}, 0.0, 1.0);
          vTip = tip;
          float bend = tip * tip * uWind * uEnabled;
          float sway = sin(uTime * 2.4 + root.x * 1.3 + root.z * 0.7) * 0.35 + gust(root.xz) * 0.8;
          transformed.x += bend * sway * 0.35;
          transformed.z += bend * sin(uTime * 1.9 + root.x) * 0.1;
          transformed.y -= bend * abs(sway) * 0.08;`
        );
      shader.fragmentShader = shader.fragmentShader
        .replace("#include <common>", "#include <common>\nvarying float vTip;")
        .replace(
          "#include <color_fragment>",
          `#include <color_fragment>
          diffuseColor.rgb *= mix(vec3(0.18, 0.26, 0.09), vec3(0.8, 0.95, 0.5), vTip);`
        );
    };
    grassMaterial.customProgramCacheKey = () => "wind-grass";
    const grass = new InstancedMesh(grassGeometry(), grassMaterial, BLADES);
    const matrix = new Matrix4();
    const tint = new Color();
    for (let index = 0; index < BLADES; index++) {
      const angle = random() * Math.PI * 2;
      const radius = Math.sqrt(random()) * 5.5;
      const scale = 0.6 + random() * 0.8;
      matrix.compose(
        new Vector3(Math.cos(angle) * radius, 0, Math.sin(angle) * radius),
        new Quaternion().setFromAxisAngle(new Vector3(0, 1, 0), random() * 0.6),
        new Vector3(1, scale, 1)
      );
      grass.setMatrixAt(index, matrix);
      grass.setColorAt(
        index,
        tint.setHSL(0.21 + random() * 0.08, 0.5, 0.26 + random() * 0.16)
      );
    }
    grass.receiveShadow = true;
    scene.add(grass);

    const metal = standard("#b9c0cc", { metalness: 0.8, roughness: 0.3 });
    const pole = new Mesh(new CylinderGeometry(0.04, 0.05, 3.2, 16), metal);
    pole.position.set(-1.2, 1.6, -0.6);
    pole.castShadow = true;
    const knob = new Mesh(new SphereGeometry(0.075, 20, 14), metal);
    knob.position.set(-1.2, 3.24, -0.6);
    scene.add(pole, knob);

    /** 旗の頂点をずらす。影の描画にも同じものを使う。 */
    const wave: MeshStandardMaterial["onBeforeCompile"] = (shader) => {
      Object.assign(shader.uniforms, uniforms);
      shader.vertexShader = shader.vertexShader
        .replace("#include <common>", `#include <common>\n${flagChunk}`)
        .replace(
          "#include <begin_vertex>",
          `vec3 transformed = position;
          transformed.z += flagWave(position.xy).x;
          float along = position.x / ${FLAG_LENGTH.toFixed(1)};
          transformed.y -= along * along * 0.12 * (1.0 - min(uWind, 1.0)) * uEnabled;`
        );
    };
    const flagGeometry = new PlaneGeometry(FLAG_LENGTH, 1.1, 40, 24);
    flagGeometry.translate(FLAG_LENGTH / 2, 0, 0);
    const makeFlagMaterial = (wireframe: boolean) => {
      const material = new MeshStandardMaterial({
        color: wireframe ? "#ffffff" : palette.coral,
        roughness: 0.7,
        side: DoubleSide,
        wireframe,
      });
      material.onBeforeCompile = (shader, renderer) => {
        wave(shader, renderer);
        // 傾きから法線を作り直す（元の法線のままだと、揺れても陰影が変わらない）
        shader.vertexShader = shader.vertexShader.replace(
          "#include <beginnormal_vertex>",
          "vec3 objectNormal = normalize(vec3(-flagWave(position.xy).yz, 1.0));"
        );
      };
      material.customProgramCacheKey = () => `wind-flag-${wireframe}`;
      return material;
    };
    const flag = new Mesh(flagGeometry, makeFlagMaterial(false));
    flag.position.set(-1.17, 2.6, -0.6);
    flag.castShadow = true;
    const flagDepth = new MeshDepthMaterial();
    flagDepth.onBeforeCompile = wave;
    flagDepth.customProgramCacheKey = () => "wind-flag-depth";
    flag.customDepthMaterial = context.track(flagDepth);
    const wire = new Mesh(flagGeometry, makeFlagMaterial(true));
    wire.position.copy(flag.position);
    wire.position.z += 0.002;
    scene.add(flag, wire);

    return {
      update({ dt }) {
        const wind = Number(params["wind"]);
        uniforms.uTime.value += dt;
        // 風の強さで波の進む速さも変わるので、位相は積み上げて求める
        uniforms.uFlagPhase.value += dt * 7 * (0.5 + wind * 0.5);
        uniforms.uWind.value = wind;
        uniforms.uEnabled.value = params["enabled"] === true ? 1 : 0;
        wire.visible = params["wire"] === true;
        context.readout(
          "草",
          `${BLADES.toLocaleString("ja-JP")} 本（1 回の描画）`
        );
        context.readout(
          "旗の頂点",
          `${flagGeometry.getAttribute("position").count.toLocaleString("ja-JP")} 個`
        );
        context.caption(describe(params));
      },
    };
  },
};
