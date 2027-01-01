import {
  DataUtils,
  FloatType,
  HalfFloatType,
  LinearFilter,
  Mesh,
  MeshStandardMaterial,
  NearestFilter,
  Raycaster,
  RepeatWrapping,
  ShaderMaterial,
  TorusGeometry,
  Vector2,
  WebGLRenderTarget,
} from "three";
import type { Texture } from "three";
import { fixedStep } from "../../kit";
import { fullscreenPass, fullscreenVertex } from "../../post";
import type { DemoModule, DemoParams } from "../../types";

/** ドーナツの大きさ（中心から管の中心まで、管の太さ）。 */
const RING = 1.25;
const TUBE = 0.4;
/** 1 マスが正方形に近くなるよう、縦横の比を表面の長さの比に合わせる。 */
const TEX_W = 512;
const TEX_H = 164;
const STEP = 1 / 60;
/** 種をまくかどうかを決める区切りの数（横・縦）。 */
const SEED_CELLS_X = 64;
const SEED_CELLS_Y = 20;
const METER_W = 16;
const METER_H = 8;
/** B がこれより少なければ消えた、多ければ一面に広がったとみなす（割合）。 */
const EXTINCT = 0.002;
const FLOODED = 0.97;

type Preset = { feed: number; kill: number; label: string; note: string };

const PRESETS: Record<string, Preset> = {
  coral: {
    feed: 0.0545,
    kill: 0.062,
    label: "サンゴ",
    note: "先端が伸びて枝分かれしながら、すき間を埋めていく。隣の枝とは、一定の間隔より近づかない。",
  },
  spots: {
    feed: 0.0365,
    kill: 0.0645,
    label: "増える斑点",
    note: "斑点が太ると、まん中の A が足りなくなって 2 つに割れる。割れることをくり返して広がる。",
  },
  maze: {
    feed: 0.029,
    kill: 0.057,
    label: "迷路のしま",
    note: "広がった筋がつながり、同じくらいの幅のしまが表面を覆う。落ち着くと、ほとんど動かなくなる。",
  },
  holes: {
    feed: 0.039,
    kill: 0.058,
    label: "穴の開いた膜",
    note: "B の多い所が膜のように広がり、A の残った所が穴になる。斑点とは逆の見え方になる。",
  },
};

const FEED_RANGE = [0.01, 0.08] as const;

// Gray–Scott モデル：A は餌、B は A を食べて増える物質
const simulate = /* glsl */ `
  varying vec2 vUv;
  uniform sampler2D uState;
  uniform vec2 uTexel;
  uniform float uFeed;
  uniform float uKill;
  uniform float uStretch;
  vec2 at(float x, float y) { return texture2D(uState, vUv + vec2(x, y) * uTexel).rg; }
  void main() {
    vec2 c = at(0.0, 0.0);
    vec2 across = at(1.0, 0.0) + at(-1.0, 0.0);
    vec2 along = at(0.0, 1.0) + at(0.0, -1.0);
    vec2 corners = at(1.0, 1.0) + at(-1.0, 1.0) + at(1.0, -1.0) + at(-1.0, -1.0);
    // ドーナツの内側では 1 マスの横幅が縮むので、その分だけ横へ速く広げる（uStretch = 1 のとき）
    float ring = ${RING.toFixed(3)} / (${RING.toFixed(3)} + ${TUBE.toFixed(3)} * cos(6.2831853 * vUv.y));
    float widen = mix(1.0, ring * ring, uStretch);
    // まわりとの差（ラプラシアン）。widen = 1 なら、上下左右 0.2、斜め 0.05、中心 −1 の重みになる
    vec2 lap = 0.3 * (widen * (across - 2.0 * c) + along - 2.0 * c)
      + 0.05 * widen * (corners - 2.0 * (across + along) + 4.0 * c);
    float reaction = c.r * c.g * c.g;
    float a = c.r + 0.7 * lap.r - reaction + uFeed * (1.0 - c.r);
    float b = c.g + 0.35 * lap.g + reaction - (uKill + uFeed) * c.g;
    gl_FragColor = vec4(clamp(a, 0.0, 1.0), clamp(b, 0.0, 1.0), 0.0, 1.0);
  }
`;

const plant = /* glsl */ `
  varying vec2 vUv;
  uniform sampler2D uState;
  uniform vec2 uPoint;
  uniform float uClear;
  uniform float uSeed;
  float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7)) + uSeed) * 43758.5453); }
  void main() {
    vec2 c = mix(texture2D(uState, vUv).rg, vec2(1.0, 0.0), uClear);
    // 端がつながっているので、近い方の差をとる
    vec2 d = vUv - uPoint;
    d = (d - floor(d + 0.5)) * vec2(${TEX_W}.0, ${TEX_H}.0);
    if (uClear < 0.5 && length(d) < 7.0) c.g = 1.0;
    if (uClear > 0.5 && hash(floor(vUv * vec2(${SEED_CELLS_X}.0, ${SEED_CELLS_Y}.0))) > 0.985) c.g = 1.0;
    gl_FragColor = vec4(c, 0.0, 1.0);
  }
`;

/** B のある所の割合を、粗い格子で数える（読み戻し用）。 */
const meter = /* glsl */ `
  varying vec2 vUv;
  uniform sampler2D uState;
  void main() {
    float count = 0.0;
    for (int j = 0; j < 8; j++) {
      for (int i = 0; i < 8; i++) {
        vec2 offset = (vec2(i, j) - 3.5) / 8.0 / vec2(${METER_W}.0, ${METER_H}.0);
        count += step(0.15, texture2D(uState, vUv + offset).g);
      }
    }
    gl_FragColor = vec4(count / 64.0, 0.0, 0.0, 1.0);
  }
`;

const copy = /* glsl */ `
  varying vec2 vUv;
  uniform sampler2D uState;
  void main() { gl_FragColor = texture2D(uState, vUv); }
`;

const skinCommon = /* glsl */ `
  #include <common>
  uniform sampler2D uState;
  varying vec2 vSkin;
  varying vec3 vRing;
  varying vec3 vTube;
  float swell(vec2 at) { return 0.055 * smoothstep(0.08, 0.42, texture2D(uState, at).g); }
`;

/** 模様を貼り、B の量だけ表面を盛り上げるマテリアル。 */
function patternedSkin(state: { value: Texture }) {
  const material = new MeshStandardMaterial({ roughness: 0.42 });
  material.onBeforeCompile = (shader) => {
    shader.uniforms["uState"] = state;
    shader.vertexShader = shader.vertexShader
      .replace("#include <common>", skinCommon)
      .replace(
        "#include <begin_vertex>",
        /* glsl */ `
          vSkin = uv;
          vec2 turn = uv * 6.2831853;
          vRing = normalMatrix * vec3(-sin(turn.x), cos(turn.x), 0.0);
          vTube = normalMatrix * vec3(-sin(turn.y) * cos(turn.x), -sin(turn.y) * sin(turn.x), cos(turn.y));
          vec3 transformed = position + normal * swell(uv);
        `
      );
    shader.fragmentShader = shader.fragmentShader
      .replace("#include <common>", skinCommon)
      .replace(
        "#include <normal_fragment_maps>",
        /* glsl */ `
          // 盛り上がりの傾きを、面の向きに反映する
          vec2 texel = 1.4 / vec2(${TEX_W}.0, ${TEX_H}.0);
          float ringLength = 6.2831853 * (${RING.toFixed(3)} + ${TUBE.toFixed(3)} * cos(6.2831853 * vSkin.y));
          float ringSlope = (swell(vSkin + vec2(texel.x, 0.0)) - swell(vSkin - vec2(texel.x, 0.0))) / (2.0 * texel.x * ringLength);
          float tubeSlope = (swell(vSkin + vec2(0.0, texel.y)) - swell(vSkin - vec2(0.0, texel.y))) / (2.0 * texel.y * ${(Math.PI * 2 * TUBE).toFixed(4)});
          normal = normalize(normal - normalize(vRing) * ringSlope - normalize(vTube) * tubeSlope);
        `
      )
      .replace(
        "#include <color_fragment>",
        /* glsl */ `
          #include <color_fragment>
          float grown = texture2D(uState, vSkin).g;
          vec3 skin = vec3(0.035, 0.055, 0.1);
          vec3 pattern = mix(vec3(0.78, 0.2, 0.13), vec3(0.95, 0.72, 0.42), smoothstep(0.25, 0.5, grown));
          diffuseColor.rgb = mix(skin, pattern, smoothstep(0.1, 0.26, grown));
        `
      );
  };
  material.customProgramCacheKey = () => "reaction-diffusion-skin";
  return material;
}

const describe = (params: DemoParams, coverage: number) => {
  if (coverage < EXTINCT) {
    return "B が増えるより速く消えてしまい、A だけになった。f か k を変えると、種をまき直す。";
  }
  if (coverage > FLOODED) {
    return "B が一面に広がり、濃さの差がなくなった。f か k を変えると、種をまき直す。";
  }
  const preset = PRESETS[String(params["preset"])];
  const moved =
    preset?.feed !== Number(params["feed"]) ||
    preset?.kill !== Number(params["kill"]);
  return moved
    ? "B は A を食べて増え、まわりの A を減らす。f と k を少しずらすだけで、模様の太さや種類が変わる。"
    : (preset?.note ?? "");
};

export const demo: DemoModule = {
  alt: "2 つの物質が反応しながら広がる様子から模様が育つ、反応拡散（グレイ・スコット模型）のデモ。物質 A（餌）は外から補給され、物質 B は A を食べて増え、自分も少しずつ消える。A が B より速く広がることから、斑点、しま、迷路、サンゴのような模様が生まれ、ドーナツ形の表面を覆っていく。表面をクリックすると、その場所に B を置いて模様の種をまける。",
  camera: { position: [0, 2.6, 3.9], target: [0, 0.62, 0], autoRotate: 6 },
  controls: [
    {
      type: "select",
      key: "preset",
      label: "模様",
      value: "coral",
      options: Object.entries(PRESETS).map(([value, preset]) => ({
        value,
        label: preset.label,
      })),
    },
    {
      type: "range",
      key: "feed",
      label: "補給の速さ f",
      min: FEED_RANGE[0],
      max: FEED_RANGE[1],
      step: 0.0005,
      value: 0.0545,
      format: (value) => value.toFixed(4),
    },
    {
      type: "range",
      key: "kill",
      label: "消える速さ k",
      min: 0.045,
      max: 0.07,
      step: 0.0005,
      value: 0.062,
      format: (value) => value.toFixed(4),
    },
    {
      type: "range",
      key: "speed",
      label: "計算の速さ",
      min: 60,
      max: 2400,
      step: 60,
      value: 900,
      format: (value) => `1 秒に ${value} 回`,
    },
    {
      type: "toggle",
      key: "stretch",
      label: "表面の伸びを計算に入れる",
      value: true,
      hint: "オフにすると、ただの長方形として計算した模様を貼るので、ドーナツの内側で縮んで見えます。",
    },
    { type: "button", key: "reset", label: "種をまき直す" },
  ],
  legend: [
    { color: "#e58b5c", label: "物質 B が多い所（盛り上がる）" },
    { color: "#35425a", label: "物質 A（餌）が多い所" },
  ],
  hint: "表面をクリックすると、その場所に模様の種をまけます。",
  setup(context) {
    const { scene, renderer, params, pointer, camera } = context;
    // 1 回の変化はとても小さい。16 ビットの小数では端数が切り捨てられ、
    // 消える寸前の模様（斑点など）が育たないので、使えるなら 32 ビットで計算する
    const precise = renderer.extensions.has("EXT_color_buffer_float");
    const makeTarget = (width: number, height: number, forState: boolean) =>
      context.track(
        new WebGLRenderTarget(width, height, {
          type: forState && precise ? FloatType : HalfFloatType,
          minFilter: forState ? NearestFilter : LinearFilter,
          magFilter: forState ? NearestFilter : LinearFilter,
          depthBuffer: false,
          wrapS: RepeatWrapping,
          wrapT: RepeatWrapping,
        })
      );
    let read = makeTarget(TEX_W, TEX_H, true);
    let write = makeTarget(TEX_W, TEX_H, true);
    /** 表示用の写し。32 ビットのままでは、端末によっては補間して読めない。 */
    const shown = makeTarget(TEX_W, TEX_H, false);
    const state: { value: Texture } = { value: read.texture };
    const makePass = (
      fragmentShader: string,
      uniforms: Record<string, { value: number | Vector2 | Texture }>
    ) =>
      fullscreenPass(
        context,
        new ShaderMaterial({
          vertexShader: fullscreenVertex,
          fragmentShader,
          uniforms: { ...uniforms, uState: state },
          depthTest: false,
          depthWrite: false,
        })
      );
    const settings = {
      uTexel: { value: new Vector2(1 / TEX_W, 1 / TEX_H) },
      uFeed: { value: 0 },
      uKill: { value: 0 },
      uStretch: { value: 1 },
    };
    const seeds = {
      uPoint: { value: new Vector2() },
      uClear: { value: 0 },
      uSeed: { value: 0 },
    };
    const react = makePass(simulate, settings);
    const sow = makePass(plant, seeds);
    const count = makePass(meter, {});
    const show = makePass(copy, {});
    const meterTarget = makeTarget(METER_W, METER_H, false);
    const readings = new Uint16Array(METER_W * METER_H * 4);

    /** 1 回計算して、書いた方を次に読む方にする。 */
    const pass = (from: ReturnType<typeof makePass>) => {
      from.render(renderer, write);
      [read, write] = [write, read];
      state.value = read.texture;
    };
    const offscreen = (body: () => void) => {
      const previous = renderer.getRenderTarget();
      body();
      renderer.setRenderTarget(previous);
    };
    const advance = (times: number) => {
      settings.uFeed.value = Number(params["feed"]);
      settings.uKill.value = Number(params["kill"]);
      settings.uStretch.value = params["stretch"] === true ? 1 : 0;
      offscreen(() => {
        for (let i = 0; i < times; i++) {
          pass(react);
        }
      });
    };

    // 種をまいた直後は割合が小さいので、しばらくは「消えた」と判定しない
    let coverage = 0.5;
    let age = 0;
    const reset = () => {
      seeds.uClear.value = 1;
      seeds.uSeed.value += 1;
      offscreen(() => pass(sow));
      seeds.uClear.value = 0;
      coverage = 0.5;
      age = 0;
    };
    reset();
    // 開いたときに、模様が育ち始めているところから見せる
    advance(2200);

    let measuring = false;
    const measure = async () => {
      if (measuring) {
        return;
      }
      measuring = true;
      const measuredAt = seeds.uSeed.value;
      offscreen(() => count.render(renderer, meterTarget));
      try {
        await renderer.readRenderTargetPixelsAsync(
          meterTarget,
          0,
          0,
          METER_W,
          METER_H,
          readings
        );
      } finally {
        measuring = false;
      }
      let sum = 0;
      for (let k = 0; k < readings.length; k += 4) {
        sum += DataUtils.fromHalfFloat(readings[k] ?? 0);
      }
      // 読み戻しを待つあいだに種をまき直していたら、前の結果は使わない
      if (measuredAt === seeds.uSeed.value && age > 1) {
        coverage = sum / (METER_W * METER_H);
      }
    };

    const torus = new Mesh(
      new TorusGeometry(RING, TUBE, 164, 512),
      patternedSkin({ value: shown.texture })
    );
    torus.position.y = 0.74;
    torus.rotation.x = -Math.PI / 2.35;
    torus.castShadow = true;
    scene.add(torus);

    const raycaster = new Raycaster();
    context.onPick(() => {
      raycaster.setFromCamera(pointer.ndc, camera);
      const [hit] = raycaster.intersectObject(torus);
      if (hit?.uv) {
        seeds.uPoint.value.copy(hit.uv);
        offscreen(() => pass(sow));
        coverage = Math.max(coverage, EXTINCT * 2);
        age = 0;
      }
    });

    const run = fixedStep(STEP, 3);
    let sinceMeasure = 0;
    return {
      action(key) {
        if (key === "reset") {
          reset();
        }
      },
      change(key) {
        const preset = PRESETS[String(params["preset"])];
        if (key === "preset" && preset) {
          context.setParam("feed", preset.feed);
          context.setParam("kill", preset.kill);
          reset();
        }
        const lost = coverage < EXTINCT || coverage > FLOODED;
        if ((key === "feed" || key === "kill") && lost) {
          reset();
        }
      },
      update({ dt }) {
        run(dt, () => advance(Math.round(Number(params["speed"]) * STEP)));
        age += dt;
        sinceMeasure += dt;
        if (sinceMeasure > 0.4) {
          sinceMeasure = 0;
          void measure();
        }
        offscreen(() => show.render(renderer, shown));
        context.readout("格子", `${TEX_W}×${TEX_H}`);
        context.readout(
          "B のある所の割合",
          age > 1 ? `${Math.round(coverage * 100)}%` : "—"
        );
        context.caption(describe(params, coverage));
      },
    };
  },
};
