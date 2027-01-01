import {
  Color,
  DataUtils,
  HalfFloatType,
  LinearFilter,
  Mesh,
  OrthographicCamera,
  PlaneGeometry,
  Scene,
  ShaderMaterial,
  Vector2,
  WebGLRenderTarget,
} from "three";
import type { IUniform, Texture } from "three";
import { palette } from "./kit";
import type { DemoContext, Vec3 } from "./types";

const vertex = /* glsl */ `
  varying vec2 vUv;
  void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }
`;

/** 近傍の 4 点も読む計算用の共通部分。 */
const neighbors = /* glsl */ `
  varying vec2 vUv;
  uniform vec2 uTexel;
  vec2 L() { return vUv - vec2(uTexel.x, 0.0); }
  vec2 R() { return vUv + vec2(uTexel.x, 0.0); }
  vec2 B() { return vUv - vec2(0.0, uTexel.y); }
  vec2 T() { return vUv + vec2(0.0, uTexel.y); }
`;

/** 圧力の 4 近傍。壁の向こうは自分と同じ（テクスチャの端の値）、開いた上端の外は 0。 */
const pressureNeighbors = /* glsl */ `
  uniform sampler2D uPressure;
  uniform float uOpenTop;
  vec4 around() {
    float t = uOpenTop > 0.5 && T().y > 1.0 ? 0.0 : texture2D(uPressure, T()).x;
    return vec4(
      texture2D(uPressure, L()).x,
      texture2D(uPressure, R()).x,
      texture2D(uPressure, B()).x,
      t
    );
  }
`;

const shaders = {
  // 浮力：煙の濃さに比例した上向きの力
  buoyancy: /* glsl */ `
    varying vec2 vUv;
    uniform sampler2D uVelocity;
    uniform sampler2D uDye;
    uniform float uLift;
    uniform float uDt;
    void main() {
      vec3 dye = texture2D(uDye, vUv).rgb;
      float density = min(1.5, max(dye.r, max(dye.g, dye.b)));
      vec2 velocity = texture2D(uVelocity, vUv).xy + vec2(0.0, uLift * density * uDt);
      gl_FragColor = vec4(velocity, 0.0, 1.0);
    }
  `,
  // 半ラグランジュ移流：速度を逆向きにたどった場所の値を持ってくる
  advect: /* glsl */ `
    varying vec2 vUv;
    uniform sampler2D uVelocity;
    uniform sampler2D uSource;
    uniform vec2 uTexel;
    uniform float uDt;
    uniform float uDissipation;
    uniform float uFresh;
    void main() {
      vec2 coord = vUv - uDt * texture2D(uVelocity, vUv).xy * uTexel;
      // 上端の外からは、煙のない空気が入ってくる
      float inside = uFresh > 0.5 && coord.y > 1.0 ? 0.0 : 1.0;
      gl_FragColor = texture2D(uSource, coord) * inside / (1.0 + uDissipation * uDt);
    }
  `,
  // 発散：その場所から流れ出す量（壁の向こうは反対向きの速度とみなして、通り抜けを防ぐ）
  divergence: /* glsl */ `
    ${neighbors}
    uniform sampler2D uVelocity;
    uniform float uOpenTop;
    void main() {
      vec2 c = texture2D(uVelocity, vUv).xy;
      float l = texture2D(uVelocity, L()).x;
      float r = texture2D(uVelocity, R()).x;
      float b = texture2D(uVelocity, B()).y;
      float t = texture2D(uVelocity, T()).y;
      if (L().x < 0.0) l = -c.x;
      if (R().x > 1.0) r = -c.x;
      if (B().y < 0.0) b = -c.y;
      if (T().y > 1.0) t = uOpenTop > 0.5 ? c.y : -c.y;
      gl_FragColor = vec4(0.5 * (r - l + t - b), 0.0, 0.0, 1.0);
    }
  `,
  // 渦度：反時計回りなら正、時計回りなら負
  curl: /* glsl */ `
    ${neighbors}
    uniform sampler2D uVelocity;
    void main() {
      float l = texture2D(uVelocity, L()).y;
      float r = texture2D(uVelocity, R()).y;
      float b = texture2D(uVelocity, B()).x;
      float t = texture2D(uVelocity, T()).x;
      gl_FragColor = vec4(0.5 * ((r - l) - (t - b)), 0.0, 0.0, 1.0);
    }
  `,
  // 渦度閉じ込め：渦の強い所へ向かう向き N と直角に、回転を強める力を足す
  vorticity: /* glsl */ `
    ${neighbors}
    uniform sampler2D uVelocity;
    uniform sampler2D uCurl;
    uniform float uStrength;
    uniform float uDt;
    void main() {
      float l = abs(texture2D(uCurl, L()).x);
      float r = abs(texture2D(uCurl, R()).x);
      float b = abs(texture2D(uCurl, B()).x);
      float t = abs(texture2D(uCurl, T()).x);
      vec2 n = 0.5 * vec2(r - l, t - b);
      n /= length(n) + 1e-4;
      vec2 force = uStrength * texture2D(uCurl, vUv).x * vec2(n.y, -n.x);
      vec2 velocity = texture2D(uVelocity, vUv).xy + force * uDt;
      gl_FragColor = vec4(clamp(velocity, -1000.0, 1000.0), 0.0, 1.0);
    }
  `,
  // 圧力のポアソン方程式 ∇²p = ∇·u をヤコビ法で 1 回解く
  pressure: /* glsl */ `
    ${neighbors}
    ${pressureNeighbors}
    uniform sampler2D uDivergence;
    void main() {
      vec4 p = around();
      float divergence = texture2D(uDivergence, vUv).x;
      gl_FragColor = vec4((p.x + p.y + p.z + p.w - divergence) * 0.25, 0.0, 0.0, 1.0);
    }
  `,
  // 圧力の傾きを引いて、発散のない速度にする（圧力投影）
  gradient: /* glsl */ `
    ${neighbors}
    ${pressureNeighbors}
    uniform sampler2D uVelocity;
    void main() {
      vec4 p = around();
      vec2 velocity = texture2D(uVelocity, vUv).xy - 0.5 * vec2(p.y - p.x, p.w - p.z);
      // 開いた上端から逆流すると流れが際限なく速くなるので、出ていく向きだけを許す
      if (uOpenTop > 0.5 && vUv.y > 1.0 - 2.0 * uTexel.y) velocity.y = max(0.0, velocity.y);
      gl_FragColor = vec4(velocity, 0.0, 1.0);
    }
  `,
  scale: /* glsl */ `
    varying vec2 vUv;
    uniform sampler2D uSource;
    uniform float uValue;
    void main() { gl_FragColor = texture2D(uSource, vUv) * uValue; }
  `,
  // 円形の範囲を、uBlend = 1 なら値に近づけ（速度）、0 なら値を足す（煙）
  splat: /* glsl */ `
    varying vec2 vUv;
    uniform sampler2D uSource;
    uniform vec2 uPoint;
    uniform vec3 uValue;
    uniform float uRadius;
    uniform float uAspect;
    uniform float uBlend;
    void main() {
      vec2 p = (vUv - uPoint) * vec2(uAspect, 1.0) / uRadius;
      float weight = exp(-dot(p, p));
      vec3 source = texture2D(uSource, vUv).xyz;
      gl_FragColor = vec4(source * (1.0 - uBlend * weight) + uValue * weight, 1.0);
    }
  `,
  // 渦度の 2 乗を 4×4 マスずつ平均する（読み戻し用）
  meter: /* glsl */ `
    varying vec2 vUv;
    uniform sampler2D uCurl;
    uniform vec2 uTexel;
    void main() {
      float sum = 0.0;
      for (int j = 0; j < 4; j++) {
        for (int i = 0; i < 4; i++) {
          float curl = texture2D(uCurl, vUv + (vec2(i, j) - 1.5) * uTexel).x;
          sum += curl * curl;
        }
      }
      gl_FragColor = vec4(sum / 16.0, 0.0, 0.0, 1.0);
    }
  `,
} as const;

type PassName = keyof typeof shaders;

/** 計算の途中や結果を置くテクスチャ。マスの中心で読めば補間されないので、線形補間のままで正確に読める。 */
const single = (width: number, height: number) =>
  new WebGLRenderTarget(width, height, {
    type: HalfFloatType,
    minFilter: LinearFilter,
    magFilter: LinearFilter,
    depthBuffer: false,
  });

/** 読む側と書く側を入れ替えながら使う 2 枚組。 */
function doubleTarget({ x, y }: Vector2) {
  let read = single(x, y);
  let write = single(x, y);
  return {
    get read() {
      return read;
    },
    get write() {
      return write;
    },
    swap() {
      [read, write] = [write, read];
    },
    dispose() {
      read.dispose();
      write.dispose();
    },
  };
}

export type FluidOptions = {
  /** 速度・圧力の格子の横幅（縦は aspect から決める）。 */
  simWidth?: number;
  /** 煙（染料）の格子の横幅。 */
  dyeWidth?: number;
  aspect?: number;
  /** 上端を壁にせず、煙が抜けていくようにする。 */
  openTop?: boolean;
};

export type FluidStepOptions = {
  dt: number;
  pressureIterations: number;
  /** 渦度閉じ込めの強さ ε。 */
  vorticity: number;
  /** 煙の濃さ 1 あたりの上向きの加速（マス/秒²）。 */
  buoyancy: number;
  velocityDissipation: number;
  dyeDissipation: number;
};

export type FluidSplat = {
  /** 中心（左下が 0、右上が 1）。 */
  x: number;
  y: number;
  /** その場所の流れの速さ（マス/秒）。 */
  velocity: readonly [number, number];
  /** 足す煙の色と濃さ。 */
  color: Color;
  /** 広がり（画面の高さを 1 とする）。 */
  radius: number;
};

export type Fluid = ReturnType<typeof gpuFluid>;

const NO_COLOR = new Color(0, 0, 0);

/**
 * GPU で動く 2 次元の格子流体（安定流体法）。
 * 外力（splat と浮力）→ 速度の移流 → 渦度閉じ込め → 圧力投影 → 煙の移流 の順に、
 * テクスチャを往復させて更新する。
 */
export function gpuFluid(context: DemoContext, options: FluidOptions = {}) {
  const { renderer } = context;
  const aspect = options.aspect ?? 1;
  const simWidth = options.simWidth ?? 192;
  const dyeWidth = options.dyeWidth ?? 512;
  const openTop = options.openTop === true ? 1 : 0;
  const simSize = new Vector2(simWidth, Math.round(simWidth / aspect));
  const dyeSize = new Vector2(dyeWidth, Math.round(dyeWidth / aspect));
  const velocity = context.track(doubleTarget(simSize));
  const dye = context.track(doubleTarget(dyeSize));
  const pressure = context.track(doubleTarget(simSize));
  const divergence = context.track(single(simSize.x, simSize.y));
  const curl = context.track(single(simSize.x, simSize.y));

  const scene = new Scene();
  const camera = new OrthographicCamera(-1, 1, 1, -1, 0, 1);
  const quad = new Mesh(context.track(new PlaneGeometry(2, 2)));
  quad.frustumCulled = false;
  scene.add(quad);
  const makeMaterial = (name: PassName) =>
    context.track(
      new ShaderMaterial({
        vertexShader: vertex,
        fragmentShader: shaders[name],
        uniforms: {},
        depthTest: false,
        depthWrite: false,
      })
    );
  const materials: Record<PassName, ShaderMaterial> = {
    buoyancy: makeMaterial("buoyancy"),
    advect: makeMaterial("advect"),
    divergence: makeMaterial("divergence"),
    curl: makeMaterial("curl"),
    vorticity: makeMaterial("vorticity"),
    pressure: makeMaterial("pressure"),
    gradient: makeMaterial("gradient"),
    scale: makeMaterial("scale"),
    splat: makeMaterial("splat"),
    meter: makeMaterial("meter"),
  };

  const run = (
    name: PassName,
    uniforms: Record<string, unknown>,
    target: WebGLRenderTarget
  ) => {
    const material = materials[name];
    for (const [key, value] of Object.entries(uniforms)) {
      const uniform: IUniform | undefined = material.uniforms[key];
      if (uniform) {
        uniform.value = value;
      } else {
        material.uniforms[key] = { value };
      }
    }
    quad.material = material;
    renderer.setRenderTarget(target);
    renderer.render(scene, camera);
  };

  const simTexel = new Vector2(1 / simSize.x, 1 / simSize.y);
  const point = new Vector2();
  const flow = new Color();

  const withTarget = (body: () => void) => {
    const previous = renderer.getRenderTarget();
    const { autoClear } = renderer;
    renderer.autoClear = false;
    body();
    renderer.autoClear = autoClear;
    renderer.setRenderTarget(previous);
  };

  /** 円形の範囲の流れを指定の速さにし、煙を足す。 */
  const splat = ({ x, y, velocity: speed, color, radius }: FluidSplat) => {
    point.set(x, y);
    const shared = { uPoint: point, uRadius: radius, uAspect: aspect };
    withTarget(() => {
      run(
        "splat",
        {
          ...shared,
          uSource: velocity.read.texture,
          uValue: flow.setRGB(speed[0], speed[1], 0),
          uBlend: 1,
        },
        velocity.write
      );
      velocity.swap();
      if (color.equals(NO_COLOR)) {
        return;
      }
      run(
        "splat",
        { ...shared, uSource: dye.read.texture, uValue: color, uBlend: 0 },
        dye.write
      );
      dye.swap();
    });
  };

  const advect = (
    field: ReturnType<typeof doubleTarget>,
    dt: number,
    dissipation: number,
    fresh: number
  ) => {
    run(
      "advect",
      {
        uVelocity: velocity.read.texture,
        uSource: field.read.texture,
        uTexel: simTexel,
        uDt: dt,
        uDissipation: dissipation,
        uFresh: fresh,
      },
      field.write
    );
    field.swap();
  };

  const computeCurl = () =>
    run("curl", { uVelocity: velocity.read.texture, uTexel: simTexel }, curl);

  const confineVorticity = (strength: number, dt: number) => {
    computeCurl();
    run(
      "vorticity",
      {
        uVelocity: velocity.read.texture,
        uCurl: curl.texture,
        uStrength: strength,
        uDt: dt,
        uTexel: simTexel,
      },
      velocity.write
    );
    velocity.swap();
  };

  /** 圧力投影：流れが湧き出したり吸い込まれたりしないよう速度を直す。 */
  const project = (iterations: number) => {
    // 前のステップの圧力を少し弱めて、解き始めの値にする（反復 0 なら消しておく）
    run(
      "scale",
      { uSource: pressure.read.texture, uValue: iterations > 0 ? 0.8 : 0 },
      pressure.write
    );
    pressure.swap();
    if (iterations === 0) {
      return;
    }
    run(
      "divergence",
      {
        uVelocity: velocity.read.texture,
        uTexel: simTexel,
        uOpenTop: openTop,
      },
      divergence
    );
    for (let i = 0; i < iterations; i++) {
      run(
        "pressure",
        {
          uPressure: pressure.read.texture,
          uDivergence: divergence.texture,
          uTexel: simTexel,
          uOpenTop: openTop,
        },
        pressure.write
      );
      pressure.swap();
    }
    run(
      "gradient",
      {
        uPressure: pressure.read.texture,
        uVelocity: velocity.read.texture,
        uTexel: simTexel,
        uOpenTop: openTop,
      },
      velocity.write
    );
    velocity.swap();
  };

  const step = (settings: FluidStepOptions) => {
    const { dt } = settings;
    withTarget(() => {
      run(
        "buoyancy",
        {
          uVelocity: velocity.read.texture,
          uDye: dye.read.texture,
          uLift: settings.buoyancy,
          uDt: dt,
        },
        velocity.write
      );
      velocity.swap();
      advect(velocity, dt, settings.velocityDissipation, 0);
      if (settings.vorticity > 0) {
        confineVorticity(settings.vorticity, dt);
      }
      project(settings.pressureIterations);
      advect(dye, dt, settings.dyeDissipation, openTop);
    });
  };

  const clear = () => {
    withTarget(() => {
      for (const target of [velocity, dye, pressure]) {
        run("scale", { uSource: target.read.texture, uValue: 0 }, target.write);
        target.swap();
      }
    });
  };

  /** 表示用の現在のテクスチャ。 */
  const textures = {
    get dye(): Texture {
      return dye.read.texture;
    },
    get velocity(): Texture {
      return velocity.read.texture;
    },
    get pressure(): Texture {
      return pressure.read.texture;
    },
    get curl(): Texture {
      return curl.texture;
    },
  };

  /**
   * 渦の強さ（渦度の二乗平均平方根、1/秒）を測る。
   * 描画を待たせないよう非同期に読み戻すので、値は数フレーム遅れて変わる。
   */
  const vortexMeter = () => {
    const width = Math.ceil(simSize.x / 4);
    const height = Math.ceil(simSize.y / 4);
    const target = context.track(single(width, height));
    const pixels = new Uint16Array(width * height * 4);
    let reading = false;
    let strength = 0;
    const measure = async () => {
      if (reading) {
        return;
      }
      reading = true;
      withTarget(() => {
        computeCurl();
        run("meter", { uCurl: curl.texture, uTexel: simTexel }, target);
      });
      try {
        await renderer.readRenderTargetPixelsAsync(
          target,
          0,
          0,
          width,
          height,
          pixels
        );
        let sum = 0;
        for (let k = 0; k < pixels.length; k += 4) {
          sum += DataUtils.fromHalfFloat(pixels[k] ?? 0);
        }
        strength = Math.sqrt(sum / (width * height));
      } finally {
        reading = false;
      }
    };
    return {
      measure,
      get strength() {
        return strength;
      },
    };
  };

  return {
    splat,
    step,
    clear,
    textures,
    simSize,
    dyeSize,
    vortexMeter,
    updateCurl: () => withTarget(computeCurl),
  };
}

const FLUID_VIEWS = ["dye", "velocity", "pressure", "curl"];

const displayFragment = /* glsl */ `
  varying vec2 vUv;
  uniform sampler2D uDye;
  uniform sampler2D uVelocity;
  uniform sampler2D uPressure;
  uniform sampler2D uCurl;
  uniform int uView;
  uniform vec2 uDyeTexel;
  uniform float uAspect;
  uniform vec2 uArrows;
  uniform vec3 uFull;
  uniform vec3 uGround;
  uniform vec3 uInk;
  uniform vec3 uHot;
  uniform vec3 uCold;

  float density(vec2 uv) {
    vec3 dye = texture2D(uDye, uv).rgb;
    return max(dye.r, max(dye.g, dye.b));
  }

  // 左上からの光で照らした煙。光の来る方へたどり、途中の煙の分だけ暗くする
  vec3 smoke(vec2 uv) {
    vec3 dye = texture2D(uDye, uv).rgb;
    float d = max(dye.r, max(dye.g, dye.b));
    if (d < 0.001) return uGround;
    vec2 toLight = normalize(vec2(-0.55, 0.85));
    vec2 across = toLight / vec2(uAspect, 1.0);
    float blocked = 0.0;
    float travelled = 0.0;
    for (int i = 0; i < 16; i++) {
      float stride = 0.005 + 0.0028 * float(i);
      travelled += stride;
      blocked += density(uv + across * travelled) * stride;
    }
    vec2 e = uDyeTexel * 1.5;
    vec2 slope = vec2(
      density(uv + vec2(e.x, 0.0)) - density(uv - vec2(e.x, 0.0)),
      density(uv + vec2(0.0, e.y)) - density(uv - vec2(0.0, e.y))
    );
    vec3 normal = normalize(vec3(-slope * 5.0, 0.4));
    float facing = 0.55 + 0.45 * dot(normal, normalize(vec3(toLight, 0.7)));
    float lit = exp(-7.0 * blocked) * facing;
    vec3 color = dye / d * (vec3(0.13, 0.14, 0.17) + vec3(1.25, 1.18, 1.08) * lit);
    return mix(uGround, color, 1.0 - exp(-4.0 * d));
  }

  vec3 signed(float value) {
    return mix(uGround, value > 0.0 ? uHot : uCold, smoothstep(0.0, 1.0, abs(value)));
  }

  // マスごとに、その場所の流れの向きと速さを矢印で描く
  float arrow(vec2 uv) {
    vec2 grid = uv * uArrows;
    vec2 cell = floor(grid);
    vec2 p = grid - cell - 0.5;
    vec2 v = texture2D(uVelocity, (cell + 0.5) / uArrows).xy / uFull.x;
    float speed = length(v);
    vec2 direction = v / max(speed, 1e-5);
    float reach = 0.47 * min(speed, 1.0);
    float along = dot(p, direction);
    float across = abs(dot(p, vec2(-direction.y, direction.x)));
    float tip = min(0.24, reach);
    float shaft = max(across - 0.035, max(-reach - along, along - (reach - tip)));
    float head = max(across - (reach - along) * 0.55, (reach - tip) - along);
    float edge = fwidth(grid.y);
    return (1.0 - smoothstep(-edge, edge, min(shaft, head))) * smoothstep(0.03, 0.2, speed);
  }

  void main() {
    vec3 color;
    if (uView == 0) {
      color = smoke(vUv);
    } else if (uView == 1) {
      color = mix(mix(uGround, smoke(vUv), 0.35), uInk, arrow(vUv));
    } else if (uView == 2) {
      color = signed(texture2D(uPressure, vUv).x / uFull.y);
    } else {
      color = signed(texture2D(uCurl, vUv).x / uFull.z);
    }
    // 上端で切れて見えないよう、地の色へなじませる
    color = mix(uGround, color, smoothstep(0.0, 0.07, 1.0 - vUv.y));
    gl_FragColor = vec4(color, 1.0);
    #include <colorspace_fragment>
  }
`;

/**
 * 計算の結果を見せる板。view は FLUID_VIEWS の順（煙、速度の矢印、圧力、渦の回転）。
 * full には、矢印がいちばん長くなる速さ、色がいちばん濃くなる圧力と渦度を渡す。
 */
export function fluidScreen(
  context: DemoContext,
  fluid: Fluid,
  options: {
    width: number;
    height: number;
    position: Vec3;
    /** 横に並べる矢印の数。 */
    arrows: number;
    full: { speed: number; pressure: number; curl: number };
  }
) {
  const { width, height, full } = options;
  const uniforms = {
    uDye: { value: fluid.textures.dye },
    uVelocity: { value: fluid.textures.velocity },
    uPressure: { value: fluid.textures.pressure },
    uCurl: { value: fluid.textures.curl },
    uView: { value: 0 },
    uDyeTexel: { value: new Vector2(1 / fluid.dyeSize.x, 1 / fluid.dyeSize.y) },
    uAspect: { value: width / height },
    uArrows: {
      value: new Vector2(
        options.arrows,
        Math.round((options.arrows * height) / width)
      ),
    },
    uFull: { value: [full.speed, full.pressure, full.curl] },
    uGround: { value: new Color("#1b1a18") },
    uInk: { value: new Color(palette.ink) },
    uHot: { value: new Color(palette.coral) },
    uCold: { value: new Color(palette.sky) },
  };
  const screen = new Mesh(
    new PlaneGeometry(width, height),
    new ShaderMaterial({
      uniforms,
      vertexShader:
        "varying vec2 vUv; void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }",
      fragmentShader: displayFragment,
    })
  );
  screen.position.set(...options.position);
  context.scene.add(screen);
  return {
    screen,
    /** 最新の結果を表示する。渦の表示では、渦度を計算し直してから見せる。 */
    show(view: string) {
      const index = Math.max(0, FLUID_VIEWS.indexOf(view));
      if (view === "curl") {
        fluid.updateCurl();
      }
      uniforms.uView.value = index;
      uniforms.uDye.value = fluid.textures.dye;
      uniforms.uVelocity.value = fluid.textures.velocity;
      uniforms.uPressure.value = fluid.textures.pressure;
      uniforms.uCurl.value = fluid.textures.curl;
    },
  };
}
