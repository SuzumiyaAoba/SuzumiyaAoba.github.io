import {
  AdditiveBlending,
  BufferAttribute,
  BufferGeometry,
  DataTexture,
  FloatType,
  Points,
  RGBAFormat,
  ShaderMaterial,
  Vector2,
} from "three";
import type { Texture, WebGLRenderer } from "three";
import { GPUComputationRenderer } from "three/addons/misc/GPUComputationRenderer.js";
import type { Variable } from "three/addons/misc/GPUComputationRenderer.js";
import { palette, rng } from "../../kit";
import type { DemoModule } from "../../types";
import { historyGraph } from "../../widgets";
import { length3 } from "../../numeric";

/** 粒子がまとまる球の半径と、そこへ引き寄せる強さ。 */
const SHELL = 2.4;
/** 60 fps のとき、1 フレームに使える時間（ミリ秒）。 */
const FRAME_BUDGET = 1000 / 60;
const GRAPH_MAX = 30;
const SIZES = [128, 256, 512] as const;

/** 流れの場（ABC 流れ：各成分が自分の座標によらないので、発散が 0 の渦巻く流れ）と、球へ引き寄せる力。 */
const FLOW_GLSL = /* glsl */ `
  vec3 flow(vec3 p, float t) {
    vec3 f = vec3(
      sin(p.y * 1.3 + t * 0.3) + cos(p.z * 1.1 - t * 0.2),
      sin(p.z * 1.5 + t * 0.4) + cos(p.x * 1.2 + t * 0.1),
      sin(p.x * 1.4 + t * 0.5) + cos(p.y * 1.6 - t * 0.3)
    ) * 0.9;
    float r = max(length(p), 1e-3);
    return f - p / r * (r - ${SHELL}) * 1.6;
  }
`;

const velocityShader = /* glsl */ `
  uniform float uTime;
  uniform float uDt;
  ${FLOW_GLSL}
  void main() {
    vec2 uv = gl_FragCoord.xy / resolution.xy;
    vec3 p = texture2D(texturePosition, uv).xyz;
    vec3 v = texture2D(textureVelocity, uv).xyz;
    v = mix(v, flow(p, uTime), 1.0 - exp(-uDt * 2.0));
    gl_FragColor = vec4(v, 1.0);
  }
`;
const positionShader = /* glsl */ `
  uniform float uDt;
  void main() {
    vec2 uv = gl_FragCoord.xy / resolution.xy;
    vec3 p = texture2D(texturePosition, uv).xyz;
    vec3 v = texture2D(textureVelocity, uv).xyz;
    gl_FragColor = vec4(p + v * uDt, 1.0);
  }
`;

type Shown = { position: Texture; velocity: Texture };

/** 粒子 1 個を 1 画素として、位置と速度をテクスチャに持つ。GPU 版と CPU 版で受け渡せる。 */
function particleState(size: number) {
  const count = size * size;
  const random = rng(3);
  const position = new Float32Array(count * 4);
  const velocity = new Float32Array(count * 4);
  for (let i = 0; i < count; i++) {
    let point = [1, 1, 1];
    while (point.reduce((sum, value) => sum + value * value, 0) > 1) {
      point = point.map(() => random() * 2 - 1);
    }
    position.set(
      point.map((value) => value * SHELL),
      i * 4
    );
  }
  const texture = (data: Float32Array<ArrayBuffer>) => {
    const result = new DataTexture(data, size, size, RGBAFormat, FloatType);
    result.needsUpdate = true;
    return result;
  };
  const shown = { position: texture(position), velocity: texture(velocity) };

  /** velocityShader と positionShader と同じ計算を、1 個ずつ行う。 */
  const step = (dt: number, t: number) => {
    const blend = 1 - Math.exp(-dt * 2);
    for (let o = 0; o < position.length; o += 4) {
      const x = position[o] ?? 0;
      const y = position[o + 1] ?? 0;
      const z = position[o + 2] ?? 0;
      const vx = velocity[o] ?? 0;
      const vy = velocity[o + 1] ?? 0;
      const vz = velocity[o + 2] ?? 0;
      const r = Math.max(length3(x, y, z), 1e-3);
      const pull = ((r - SHELL) * 1.6) / r;
      const fx =
        (Math.sin(y * 1.3 + t * 0.3) + Math.cos(z * 1.1 - t * 0.2)) * 0.9 -
        x * pull;
      const fy =
        (Math.sin(z * 1.5 + t * 0.4) + Math.cos(x * 1.2 + t * 0.1)) * 0.9 -
        y * pull;
      const fz =
        (Math.sin(x * 1.4 + t * 0.5) + Math.cos(y * 1.6 - t * 0.3)) * 0.9 -
        z * pull;
      velocity[o] = vx + (fx - vx) * blend;
      velocity[o + 1] = vy + (fy - vy) * blend;
      velocity[o + 2] = vz + (fz - vz) * blend;
      position[o] = x + vx * dt;
      position[o + 1] = y + vy * dt;
      position[o + 2] = z + vz * dt;
    }
    // 変わった値を、次の描画のときに GPU へ送る
    shown.position.needsUpdate = true;
    shown.velocity.needsUpdate = true;
  };
  const dispose = () => {
    shown.position.dispose();
    shown.velocity.dispose();
  };
  return { size, position, velocity, shown, step, dispose };
}
type ParticleState = ReturnType<typeof particleState>;

/** 同じ計算を GPU で行う。結果は GPU のテクスチャに残る。 */
function gpuParticles(renderer: WebGLRenderer, state: ParticleState) {
  const { size } = state;
  const gpu = new GPUComputationRenderer(size, size, renderer);
  const position = gpu.addVariable(
    "texturePosition",
    positionShader,
    state.shown.position
  );
  const velocity = gpu.addVariable(
    "textureVelocity",
    velocityShader,
    state.shown.velocity
  );
  const variables = [position, velocity];
  for (const variable of variables) {
    gpu.setVariableDependencies(variable, variables);
    variable.material.uniforms["uDt"] = { value: 0 };
    variable.material.uniforms["uTime"] = { value: 0 };
  }
  const error = gpu.init();
  if (error !== null) {
    throw new Error(error);
  }
  const step = (dt: number, time: number) => {
    for (const { material } of variables) {
      material.uniforms["uDt"] = { value: dt };
      material.uniforms["uTime"] = { value: time };
    }
    gpu.compute();
  };
  const textureOf = (variable: Variable) =>
    gpu.getCurrentRenderTarget(variable).texture;
  const read = (variable: Variable, out: Float32Array) => {
    const target = gpu.getCurrentRenderTarget(variable);
    renderer.readRenderTargetPixels(target, 0, 0, size, size, out);
  };
  /** CPU の続きから計算できるように、状態を書き込む。 */
  const load = () => {
    for (const target of position.renderTargets) {
      gpu.renderTexture(state.shown.position, target);
    }
    for (const target of velocity.renderTargets) {
      gpu.renderTexture(state.shown.velocity, target);
    }
  };
  /** GPU の結果を CPU へ読み戻す。GPU の計算が終わるまで待つ。 */
  const save = () => {
    read(position, state.position);
    read(velocity, state.velocity);
    state.shown.position.needsUpdate = true;
    state.shown.velocity.needsUpdate = true;
  };
  const shown = (): Shown => ({
    position: textureOf(position),
    velocity: textureOf(velocity),
  });
  return { step, load, save, shown, dispose: () => gpu.dispose() };
}

/** 各頂点に、自分の粒子が入っている画素の位置を持たせる。 */
function particlePoints(size: number, material: ShaderMaterial) {
  const count = size * size;
  const reference = new Float32Array(count * 2);
  for (let i = 0; i < count; i++) {
    reference[i * 2] = ((i % size) + 0.5) / size;
    reference[i * 2 + 1] = (Math.floor(i / size) + 0.5) / size;
  }
  const geometry = new BufferGeometry();
  geometry.setAttribute(
    "position",
    new BufferAttribute(new Float32Array(count * 3), 3)
  );
  geometry.setAttribute("reference", new BufferAttribute(reference, 2));
  const points = new Points(geometry, material);
  points.frustumCulled = false;
  return points;
}

export const demo: DemoModule = {
  alt: "大量の粒子の位置と速度を、GPU で並列に計算するデモ。粒子 1 個ごとの計算は互いに独立しているので、多数の演算器で同時に進められる。同じ計算を CPU で 1 個ずつ行う場合と、1 フレームに CPU が使う時間を比べる。WebGL にはコンピュートシェーダーがないので、位置と速度をテクスチャに入れ、画素ごとのシェーダーで計算している。",
  camera: {
    position: [0, 2.5, 8.5],
    target: [0, 0, 0],
    fov: 45,
    autoRotate: 8,
  },
  studio: { floor: false },
  controls: [
    {
      type: "select",
      key: "device",
      label: "計算する場所",
      value: "gpu",
      options: [
        { value: "gpu", label: "GPU（並列）" },
        { value: "cpu", label: "CPU（1 個ずつ）" },
      ],
    },
    {
      type: "select",
      key: "size",
      label: "粒子の数",
      value: "256",
      options: [
        { value: "128", label: "16,384" },
        { value: "256", label: "65,536" },
        { value: "512", label: "262,144" },
      ],
    },
  ],
  legend: [
    { color: palette.sky, label: "遅い粒子" },
    { color: palette.amber, label: "速い粒子" },
  ],
  setup(context) {
    const { scene, params, renderer, camera } = context;
    const pointSize = 1.6 * renderer.getPixelRatio();
    const material = context.track(
      new ShaderMaterial({
        uniforms: {
          uPosition: { value: null as Texture | null },
          uVelocity: { value: null as Texture | null },
          uPointSize: { value: pointSize },
          uGlow: { value: 0.35 },
        },
        vertexShader: /* glsl */ `
          attribute vec2 reference;
          uniform sampler2D uPosition;
          uniform sampler2D uVelocity;
          uniform float uPointSize;
          varying float vSpeed;
          void main() {
            vec3 p = texture2D(uPosition, reference).xyz;
            vSpeed = length(texture2D(uVelocity, reference).xyz);
            gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0);
            gl_PointSize = uPointSize;
          }
        `,
        // 画面に出す色のまま足し合わせる
        fragmentShader: /* glsl */ `
          uniform float uGlow;
          varying float vSpeed;
          void main() {
            vec3 slow = vec3(0.24, 0.55, 1.0);
            vec3 fast = vec3(1.0, 0.7, 0.3);
            float t = clamp(vSpeed / 2.4, 0.0, 1.0);
            gl_FragColor = vec4(mix(slow, fast, t) * uGlow, 1.0);
          }
        `,
        transparent: true,
        depthWrite: false,
        blending: AdditiveBlending,
      })
    );
    const graph = historyGraph(context, {
      title: "CPU の時間（ミリ秒）",
      min: 0,
      max: GRAPH_MAX,
      seconds: 6,
      series: [
        { color: palette.amber, label: "計算と描画命令" },
        { color: palette.muted, label: "60 fps の 1 フレーム", dashed: true },
      ],
    });

    let state = particleState(SIZES[0]);
    let gpu = gpuParticles(renderer, state);
    let points = particlePoints(SIZES[0], material);
    let device = "gpu";
    let time = 0;
    /** 切り替えた直後の、準備の時間を含むフレームは測らない。 */
    let settling = 0;
    let stepCost = 0;
    let renderCost = 0;
    let smoothed = 0;
    let fps = 60;
    const buffer = new Vector2();

    /** 粒子の数や画面の大きさが変わっても、重なった所の明るさをそろえる。 */
    const setGlow = () => {
      renderer.getDrawingBufferSize(buffer);
      const covered = state.size ** 2 * pointSize ** 2;
      const glow = (0.1 * buffer.x * buffer.y) / covered;
      material.uniforms["uGlow"] = { value: Math.min(0.6, glow) };
    };
    const show = ({ position, velocity }: Shown) => {
      material.uniforms["uPosition"] = { value: position };
      material.uniforms["uVelocity"] = { value: velocity };
    };
    const disposeParticles = () => {
      gpu.dispose();
      state.dispose();
      points.geometry.dispose();
    };
    const settle = () => {
      settling = 3;
      graph.clear();
    };
    const rebuild = (size: number) => {
      scene.remove(points);
      disposeParticles();
      state = particleState(size);
      gpu = gpuParticles(renderer, state);
      points = particlePoints(size, material);
      scene.add(points);
      setGlow();
      settle();
    };
    scene.add(points);
    context.onResize(setGlow);
    // 送信と描画命令にかかる時間も測る（GPU が描き終わるのは待たない）
    context.setRender(() => {
      const start = performance.now();
      renderer.render(scene, camera);
      renderCost = performance.now() - start;
    });

    const switchDevice = (next: string) => {
      if (next === "cpu") {
        gpu.save();
      } else {
        gpu.load();
      }
      device = next;
      settle();
    };
    const record = (dt: number) => {
      const cost = stepCost + renderCost;
      if (settling > 0) {
        settling--;
        smoothed = cost;
        return;
      }
      smoothed += (cost - smoothed) * 0.1;
      fps += (1 / Math.max(dt, 1e-3) - fps) * 0.05;
      graph.push([smoothed, FRAME_BUDGET], dt);
    };

    return {
      update({ dt }) {
        const size = Number(params["size"]);
        if (size !== state.size && SIZES.some((item) => item === size)) {
          rebuild(size);
          device = "gpu";
        }
        const nextDevice = params["device"] === "cpu" ? "cpu" : "gpu";
        if (nextDevice !== device) {
          switchDevice(nextDevice);
        }
        if (dt > 0) {
          record(dt);
          const step = Math.min(dt, 1 / 30);
          time += step;
          const start = performance.now();
          (device === "gpu" ? gpu : state).step(step, time);
          stepCost = performance.now() - start;
        }
        show(device === "gpu" ? gpu.shown() : state.shown);
        context.readout("粒子の数", (state.size ** 2).toLocaleString());
        context.readout("CPU の時間", `${smoothed.toFixed(2)} ms`);
        context.readout("フレームレート", `${fps.toFixed(0)} fps`);
        context.caption(
          device === "gpu"
            ? "粒子ごとの計算を GPU が並列に進める。CPU は計算と描画を命じるだけなので、粒子を増やしても CPU の時間はほとんど変わらない。"
            : "同じ計算を CPU で 1 個ずつ行い、結果を毎フレーム GPU へ送る。CPU の時間は、粒子の数にほぼ比例して増える。"
        );
      },
      dispose: disposeParticles,
    };
  },
};
