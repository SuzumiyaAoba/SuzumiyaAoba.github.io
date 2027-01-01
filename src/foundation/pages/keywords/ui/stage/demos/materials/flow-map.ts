import {
  DataTexture,
  DodecahedronGeometry,
  DoubleSide,
  InstancedMesh,
  LinearFilter,
  Matrix4,
  Mesh,
  PlaneGeometry,
  Quaternion,
  RGBAFormat,
  ShaderMaterial,
  Shape,
  ShapeGeometry,
  Vector2,
  Vector3,
} from "three";
import { glslHash, glslPerlin } from "../../glsl";
import {
  arrowSegments,
  clamp,
  fract,
  palette,
  rng,
  segments,
  standard,
} from "../../kit";
import type { DemoModule, DemoParams } from "../../types";

const WIDTH = 10;
const DEPTH = 5;
const MAP_W = 128;
const MAP_H = 64;
/** 流速 1 の場所で、「流れの速さ」が 1 のときに 1 秒で進む距離（m）。 */
const METERS = 0.7;
/** 「流れの速さ」が 1 のとき、2 枚の模様を 1 秒に入れ替える回数。 */
const CYCLES = 1.6;
/** フローマップに書く前に掛ける値。岩の脇で 2 倍になる流速を ±1 に収める。 */
const ENCODE = 0.5;
const LEAVES = 70;
const PEBBLES = 150;
const up = new Vector3(0, 1, 0);

const rocks = [
  { x: -2.2, z: 0.4, r: 0.55 },
  { x: 0.8, z: -0.9, r: 0.45 },
  { x: 2.6, z: 0.9, r: 0.6 },
] as const;

/** 円柱まわりのポテンシャル流を重ね合わせて、川の流れの向きを求める。 */
function flowAt(x: number, z: number, out: Vector2) {
  let vx = 1;
  let vz = 0;
  for (const rock of rocks) {
    const dx = x - rock.x;
    const dz = z - rock.z;
    const radius2 = rock.r * rock.r;
    const distance2 = Math.max(dx * dx + dz * dz, radius2);
    vx -= (radius2 * (dx * dx - dz * dz)) / (distance2 * distance2);
    vz -= (radius2 * 2 * dx * dz) / (distance2 * distance2);
  }
  // 岸に近いほど遅い
  const bank = 1 - (Math.abs(z) / (DEPTH / 2)) ** 4;
  return out.set(vx * bank, vz * bank);
}

/** 流れの向きを RG に書いた画像と、その向きを示す矢印の線分。 */
function buildFlowMap() {
  const data = new Uint8Array(MAP_W * MAP_H * 4);
  const arrows: Vector3[] = [];
  const flow = new Vector2();
  const encode = (value: number) =>
    Math.round((clamp(value * ENCODE, -1, 1) * 0.5 + 0.5) * 255);
  for (let j = 0; j < MAP_H; j++) {
    for (let i = 0; i < MAP_W; i++) {
      const x = ((i + 0.5) / MAP_W - 0.5) * WIDTH;
      const z = ((j + 0.5) / MAP_H - 0.5) * DEPTH;
      flowAt(x, z, flow);
      data.set([encode(flow.x), encode(flow.y), 128, 255], (j * MAP_W + i) * 4);
      if (i % 7 === 3 && j % 7 === 3) {
        arrows.push(
          ...arrowSegments(
            new Vector3(x, 0.08, z),
            new Vector3(flow.x, 0, flow.y).multiplyScalar(0.36),
            up
          )
        );
      }
    }
  }
  const texture = new DataTexture(data, MAP_W, MAP_H, RGBAFormat);
  texture.magFilter = LinearFilter;
  texture.minFilter = LinearFilter;
  texture.needsUpdate = true;
  return { texture, arrows };
}

/** 先のとがった葉の形。長さ方向が +x を向く。 */
function leafGeometry() {
  const shape = new Shape();
  shape.moveTo(-0.11, 0);
  shape.quadraticCurveTo(-0.03, 0.09, 0.12, 0);
  shape.quadraticCurveTo(-0.03, -0.09, -0.11, 0);
  return new ShapeGeometry(shape, 8).rotateX(-Math.PI / 2);
}

function describe(params: DemoParams) {
  if (params["debug"] === true) {
    return "赤が横方向、緑が奥行き方向の流れ。0.5 を流れなしとして、-1〜1 の値を 0〜1 に写して書いてある。";
  }
  return params["mode"] === "flow"
    ? "流れの向きに UV をずらす。ずらし続けると模様が伸びるので、半周期ずれた 2 枚を交互に入れ替える。"
    : "ずらす向きがどこでも同じなので、模様も落ち葉も岩を突き抜けてまっすぐ流れる。";
}

export const demo: DemoModule = {
  alt: "岩の点在する川のデモ。各地点の流れの向きを書き込んだフローマップに沿って水面の模様を運ぶと、模様と落ち葉が岩の両脇へ分かれ、岩の後ろで合流する。どこでも同じ向きの UV スクロールでは、岩を突き抜けてまっすぐ流れる。",
  camera: { position: [0, 6.2, 6], target: [0, 0, 0.3] },
  controls: [
    {
      type: "select",
      key: "mode",
      label: "模様の動かし方",
      value: "flow",
      options: [
        { value: "flow", label: "フローマップ" },
        { value: "scroll", label: "一方向の UV スクロール" },
      ],
    },
    {
      type: "range",
      key: "speed",
      label: "流れの速さ",
      min: 0,
      max: 2,
      step: 0.05,
      value: 0.8,
    },
    { type: "toggle", key: "debug", label: "フローマップを表示", value: false },
  ],
  legend: [{ color: palette.amber, label: "落ち葉（流れに乗る）" }],
  setup(context) {
    const { scene, params } = context;
    const random = rng(6);
    const { texture: flowMap, arrows: arrowPoints } = buildFlowMap();
    context.track(flowMap);

    const uniforms = {
      uTime: { value: 0 },
      uFlow: { value: flowMap },
      uScroll: { value: 0 },
      uDebug: { value: 0 },
    };
    const water = new Mesh(
      new PlaneGeometry(WIDTH, DEPTH),
      new ShaderMaterial({
        uniforms,
        vertexShader: /* glsl */ `
          varying vec2 vUv;
          void main() {
            vUv = uv;
            gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
          }
        `,
        fragmentShader: /* glsl */ `
          ${glslHash}
          ${glslPerlin}
          uniform float uTime;
          uniform sampler2D uFlow;
          uniform float uScroll;
          uniform float uDebug;
          varying vec2 vUv;
          const vec2 SIZE = vec2(${WIDTH.toFixed(1)}, ${DEPTH.toFixed(1)});
          // 水面の模様。rgb = 色、a = 波の筋
          vec4 waterPattern(vec2 uv) {
            vec2 p = uv * SIZE * 1.8;
            float n = perlinFbm(p, 4, 2.0, 0.5) * 0.5 + 0.5;
            float ripple = 1.0 - smoothstep(0.0, 0.06, abs(perlin2(p * 1.3 + n * 1.5)));
            vec3 color = mix(vec3(0.06, 0.26, 0.38), vec3(0.13, 0.45, 0.56), n);
            return vec4(mix(color, vec3(0.8, 0.93, 0.98), ripple * 0.5), ripple);
          }
          void main() {
            // 画像の縦は +z（手前）向き、UV の v は奥向きなので、v と流れの y を反転する
            vec2 flow = texture2D(uFlow, vec2(vUv.x, 1.0 - vUv.y)).rg * 2.0 - 1.0;
            if (uDebug > 0.5) {
              gl_FragColor = vec4(pow(vec3(flow * 0.5 + 0.5, 0.5), vec3(2.2)), 1.0);
              #include <colorspace_fragment>
              return;
            }
            vec2 velocity = vec2(flow.x, -flow.y) * ${(METERS / ENCODE).toFixed(3)} / SIZE;
            vec4 pattern;
            if (uScroll > 0.5) {
              pattern = waterPattern(vUv - vec2(${METERS.toFixed(2)} * uTime, 0.0) / SIZE);
            } else {
              // 位相が半周期ずれた 2 枚を混ぜ、模様が伸びきる前に入れ替える
              float phase0 = fract(uTime * ${CYCLES.toFixed(2)});
              float phase1 = fract(uTime * ${CYCLES.toFixed(2)} + 0.5);
              vec4 a = waterPattern(vUv - velocity * phase0 / ${CYCLES.toFixed(2)});
              vec4 b = waterPattern(vUv - velocity * phase1 / ${CYCLES.toFixed(2)} + 0.37);
              pattern = mix(a, b, abs(phase0 - 0.5) * 2.0);
              // 流れの速い岩の脇を白く泡立てる
              float foam = smoothstep(0.62, 0.95, length(flow));
              pattern.rgb = mix(pattern.rgb, vec3(0.9, 0.97, 1.0), foam * (0.25 + 0.6 * pattern.a));
            }
            gl_FragColor = vec4(pow(pattern.rgb, vec3(2.2)), 1.0);
            #include <colorspace_fragment>
          }
        `,
      })
    );
    water.rotation.x = -Math.PI / 2;
    water.position.y = 0.02;
    scene.add(water);
    for (const rock of rocks) {
      const mesh = new Mesh(
        new DodecahedronGeometry(rock.r, 1),
        standard("#6b645b", { roughness: 0.9 })
      );
      mesh.material.flatShading = true;
      mesh.position.set(rock.x, rock.r * 0.25, rock.z);
      mesh.scale.set(1, 0.8, 1);
      mesh.castShadow = true;
      scene.add(mesh);
    }

    const matrix = new Matrix4();
    const rotation = new Quaternion();
    const scale = new Vector3(1, 1, 1);
    // 両岸と、水際の小石
    for (const side of [-1, 1]) {
      const bank = new Mesh(
        new PlaneGeometry(WIDTH, 1.4),
        standard("#3d4a33", { roughness: 1 })
      );
      bank.rotation.x = -Math.PI / 2;
      bank.position.set(0, 0.03, side * (DEPTH / 2 + 0.7));
      bank.receiveShadow = true;
      scene.add(bank);
    }
    const pebbles = new InstancedMesh(
      new DodecahedronGeometry(0.1, 0),
      standard("#77705f", { roughness: 0.95 }),
      PEBBLES
    );
    pebbles.castShadow = true;
    const pebblePosition = new Vector3();
    for (let index = 0; index < PEBBLES; index++) {
      const side = index % 2 === 0 ? 1 : -1;
      pebblePosition.set(
        (index / PEBBLES - 0.5) * WIDTH,
        0.03,
        side * (DEPTH / 2 + (random() - 0.35) * 0.35)
      );
      rotation.setFromAxisAngle(up, random() * Math.PI);
      scale.setScalar(0.5 + random() * 1.1);
      scale.y *= 0.6;
      pebbles.setMatrixAt(
        index,
        matrix.compose(pebblePosition, rotation, scale)
      );
    }
    scene.add(pebbles);

    const arrows = segments(arrowPoints, palette.ink, { width: 1.6 });
    scene.add(arrows);
    // 同じ流れに乗る落ち葉
    const leaves = new InstancedMesh(
      leafGeometry(),
      standard(palette.amber, { roughness: 0.8 }),
      LEAVES
    );
    leaves.material.side = DoubleSide;
    leaves.frustumCulled = false;
    scene.add(leaves);
    const laneOf = (value: number) => (fract(value) - 0.5) * DEPTH * 0.85;
    const leafPositions = Array.from({ length: LEAVES }, (_, index) => {
      const position = new Vector3(
        (index / LEAVES - 0.5) * WIDTH,
        0.05,
        laneOf(index * 0.618)
      );
      const inside = rocks.find(
        (rock) =>
          Math.hypot(position.x - rock.x, position.z - rock.z) < rock.r * 1.1
      );
      if (inside) {
        position.z = inside.z + inside.r * 1.3;
      }
      return position;
    });
    const flow = new Vector2();
    scale.setScalar(1);

    return {
      update({ dt }) {
        const step = dt * Number(params["speed"]);
        uniforms.uTime.value += step;
        const scroll = params["mode"] === "scroll";
        for (const [index, leaf] of leafPositions.entries()) {
          if (scroll) {
            flow.set(1, 0);
          } else {
            flowAt(leaf.x, leaf.z, flow);
          }
          leaf.x += flow.x * step * METERS;
          leaf.z += flow.y * step * METERS;
          if (leaf.x > WIDTH / 2) {
            leaf.x = -WIDTH / 2;
            leaf.z = laneOf(index * 0.618 + uniforms.uTime.value * 0.37);
          }
          rotation.setFromAxisAngle(up, Math.atan2(-flow.y, flow.x) + index);
          leaves.setMatrixAt(index, matrix.compose(leaf, rotation, scale));
        }
        leaves.instanceMatrix.needsUpdate = true;
        uniforms.uScroll.value = scroll ? 1 : 0;
        const debug = params["debug"] === true;
        uniforms.uDebug.value = debug ? 1 : 0;
        arrows.visible = debug;
        context.readout(
          "フローマップ",
          `${MAP_W} × ${MAP_H} 画素（RG = 流れの向き）`
        );
        context.caption(describe(params));
      },
    };
  },
};
