import {
  Color,
  DataTexture,
  FloatType,
  LatheGeometry,
  Mesh,
  NearestFilter,
  OrthographicCamera,
  PlaneGeometry,
  RGBAFormat,
  Scene,
  ShaderMaterial,
  Vector2,
  WebGLRenderTarget,
} from "three";
import type { Texture } from "three";
import { rng, standard, TAU } from "../../kit";
import type { DemoModule, DemoParams } from "../../types";

/** 画素が見える大きさになるよう、地図は粗くしてある。 */
const WIDTH = 128;
const HEIGHT = 80;
const PLANE_WIDTH = 7.2;
const PLANE_DEPTH = (PLANE_WIDTH * HEIGHT) / WIDTH;
const MAX_CITIES = 64;
const BASE_STEPS = Array.from(
  { length: Math.log2(WIDTH) },
  (_, index) => WIDTH / 2 ** (index + 1)
);
/** 再生のとき、1 パスを見せる秒数と、最後に止めておくパス数ぶんの時間。 */
const PASS_SECONDS = 0.8;
const HOLD_PASSES = 4;

/** 補正のしかたごとの、パスの歩幅の並び。 */
const schedules: Record<string, readonly number[]> = {
  none: BASE_STEPS,
  after: [...BASE_STEPS, 1],
  before: [1, ...BASE_STEPS],
};

const fullscreenVertex = /* glsl */ `
  void main() { gl_Position = vec4(position.xy, 0.0, 1.0); }
`;

/** 地図の端から空けておく画素数と、都市を 1 つ置くときに試す候補の数。 */
const MARGIN = 5;
const CANDIDATES = 6;

/** 既にある都市から最も遠い候補を選びながら、都市を置いていく。 */
function placeCities(random: () => number) {
  const cities: Vector2[] = [];
  while (cities.length < MAX_CITIES) {
    let best = new Vector2();
    let farthest = -1;
    for (let index = 0; index < CANDIDATES; index++) {
      const candidate = new Vector2(
        MARGIN + random() * (WIDTH - MARGIN * 2),
        MARGIN + random() * (HEIGHT - MARGIN * 2)
      );
      const room = Math.min(
        ...cities.map((city) => city.distanceTo(candidate))
      );
      if (room > farthest) {
        farthest = room;
        best = candidate;
      }
    }
    cities.push(best);
  }
  return cities;
}

/** ある段階の結果を総当たりと比べた画素数。 */
type Audit = { reached: number; wrong: number };

/** 読み出した結果を、総当たりで求めた最寄りの都市までの距離と比べる。 */
function auditResult(result: Float32Array, cities: readonly Vector2[]): Audit {
  const pixels = cities.map((city) => [
    Math.floor(city.x) + 0.5,
    Math.floor(city.y) + 0.5,
  ]);
  let reached = 0;
  let wrong = 0;
  for (let index = 0; index < WIDTH * HEIGHT; index++) {
    const at = index * 4;
    if ((result[at + 3] ?? -1) < 0) {
      continue;
    }
    reached++;
    const x = (index % WIDTH) + 0.5;
    const y = Math.floor(index / WIDTH) + 0.5;
    let shortest = Infinity;
    for (const [cx = 0, cy = 0] of pixels) {
      shortest = Math.min(shortest, (cx - x) ** 2 + (cy - y) ** 2);
    }
    const chosen =
      ((result[at] ?? 0) - x) ** 2 + ((result[at + 1] ?? 0) - y) ** 2;
    if (chosen > shortest + 0.5) {
      wrong++;
    }
  }
  return { reached, wrong };
}

function describe(
  params: DemoParams,
  passes: number,
  steps: readonly number[]
) {
  if (passes === 0) {
    return "都市のある画素だけが、自分の位置を知っている。ほかの画素はまだ何も知らない。";
  }
  if (params["errors"] === true) {
    return "赤は、総当たりで求めた最寄りの都市と違う画素。歩幅が小さくなるにつれて直っていく。";
  }
  if (passes < steps.length) {
    return `歩幅 ${steps[passes - 1]} 画素だけ離れた 8 画素の情報を調べ、より近い都市があれば書き写す。`;
  }
  return params["view"] === "distance"
    ? "各画素は最寄りの都市の位置を持っているので、引き算するだけで距離も求まる。"
    : `${steps.length} 回のパスで、最寄りの都市が全体に行き渡った。色の境目が国境線になる。`;
}

/** 都市を、地図の端から少し内側に収める。 */
const keepInside = (extent: number, value: number) =>
  Math.max(-extent / 2 + 0.05, Math.min(extent / 2 - 0.05, value));

export const demo: DemoModule = {
  alt: "戦略ゲームの地図で、各画素の最寄りの都市（勢力圏）を GPU で求めるジャンプフラッドのデモ。最初は都市の画素だけが自分の位置を知っている。各パスで、半分ずつ縮む歩幅だけ離れた 8 近傍の情報を見て、より近い都市があれば書き換える。7 回のパスで 128×80 画素の全体に行き渡り、総当たりの結果と違う画素はわずかしか残らない。",
  camera: { position: [0, 5.6, 5.1], target: [0, 0, 0.45] },
  controls: [
    {
      type: "range",
      key: "passes",
      label: "実行したパス数",
      min: 0,
      max: BASE_STEPS.length + 1,
      step: 1,
      value: BASE_STEPS.length + 1,
    },
    { type: "toggle", key: "auto", label: "パスを順に再生", value: true },
    {
      type: "select",
      key: "view",
      label: "表示",
      value: "territory",
      options: [
        { value: "territory", label: "勢力圏（ボロノイ図）" },
        { value: "distance", label: "最寄りの都市までの距離" },
      ],
    },
    {
      type: "toggle",
      key: "errors",
      label: "正解と違う画素を赤で表示",
      value: false,
    },
    {
      type: "select",
      key: "schedule",
      label: "誤りを減らすパス",
      value: "none",
      options: [
        { value: "none", label: "なし" },
        { value: "after", label: "最後に歩幅 1 を追加" },
        { value: "before", label: "最初に歩幅 1 を追加" },
      ],
    },
    {
      type: "range",
      key: "count",
      label: "都市の数",
      min: 4,
      max: MAX_CITIES,
      step: 1,
      value: 16,
    },
    { type: "toggle", key: "move", label: "都市を動かす", value: false },
  ],
  hint: "都市（塔）をドラッグすると、勢力圏が計算し直されます。",
  setup(context) {
    const { scene, params, renderer } = context;
    // 誤りがいくつか残る配置を選んである
    const random = rng(43);
    const cities = placeCities(random);
    const origins = cities.map((city) => city.clone());
    const drift = cities.map(() => ({
      phase: random() * TAU,
      speed: 0.3 + random() * 0.4,
    }));
    const colors = cities.map((_, index) =>
      new Color().setHSL((index * 0.618034 + 0.04) % 1, 0.42, 0.5)
    );

    // 種（都市）のある画素だけに、自分の位置と番号を書いた最初の画像
    const seedPixels = new Float32Array(WIDTH * HEIGHT * 4);
    const seedTexture = context.track(
      new DataTexture(seedPixels, WIDTH, HEIGHT, RGBAFormat, FloatType)
    );
    const writeSeeds = (count: number) => {
      seedPixels.fill(-1);
      for (const [index, city] of cities.slice(0, count).entries()) {
        const x = Math.floor(city.x);
        const y = Math.floor(city.y);
        seedPixels.set([x + 0.5, y + 0.5, index, 1], (y * WIDTH + x) * 4);
      }
      seedTexture.needsUpdate = true;
    };

    const makeTarget = () =>
      context.track(
        new WebGLRenderTarget(WIDTH, HEIGHT, {
          type: FloatType,
          format: RGBAFormat,
          minFilter: NearestFilter,
          magFilter: NearestFilter,
          depthBuffer: false,
        })
      );
    const targets = [makeTarget(), makeTarget()] as const;
    const quadScene = new Scene();
    const quadCamera = new OrthographicCamera(-1, 1, 1, -1, 0, 1);
    const floodUniforms: {
      uPrevious: { value: Texture };
      uStep: { value: number };
      uSize: { value: Vector2 };
    } = {
      uPrevious: { value: seedTexture },
      uStep: { value: 0 },
      uSize: { value: new Vector2(WIDTH, HEIGHT) },
    };
    const floodMaterial = context.track(
      new ShaderMaterial({
        uniforms: floodUniforms,
        vertexShader: fullscreenVertex,
        fragmentShader: /* glsl */ `
          uniform sampler2D uPrevious;
          uniform float uStep;
          uniform vec2 uSize;
          void main() {
            vec2 px = gl_FragCoord.xy;
            vec4 best = vec4(-1.0);
            float bestDistance = 1e20;
            // 歩幅 uStep だけ離れた 8 近傍と自分を調べ、最も近い種を受け継ぐ
            for (int y = -1; y <= 1; y++) {
              for (int x = -1; x <= 1; x++) {
                vec2 q = px + vec2(float(x), float(y)) * uStep;
                if (any(lessThan(q, vec2(0.0))) || any(greaterThanEqual(q, uSize))) continue;
                vec4 s = texture2D(uPrevious, q / uSize);
                if (s.w < 0.0) continue;
                vec2 d = s.xy - px;
                float distance = dot(d, d);
                if (distance < bestDistance) {
                  bestDistance = distance;
                  best = s;
                }
              }
            }
            gl_FragColor = best;
          }
        `,
      })
    );
    const quad = new Mesh(new PlaneGeometry(2, 2), floodMaterial);
    context.track(quad.geometry);
    quadScene.add(quad);

    const displayUniforms = {
      uResult: { value: targets[0].texture },
      uColors: { value: colors },
      uCities: { value: cities },
      uCount: { value: 16 },
      uSize: { value: new Vector2(WIDTH, HEIGHT) },
      uView: { value: 0 },
      uErrors: { value: 0 },
      uMetres: { value: PLANE_WIDTH / WIDTH },
    };
    const map = new Mesh(
      new PlaneGeometry(PLANE_WIDTH, PLANE_DEPTH),
      new ShaderMaterial({
        uniforms: displayUniforms,
        vertexShader: /* glsl */ `
          varying vec2 vUv;
          void main() {
            vUv = uv;
            gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
          }
        `,
        fragmentShader: /* glsl */ `
          uniform sampler2D uResult;
          uniform vec3 uColors[${MAX_CITIES}];
          uniform vec2 uCities[${MAX_CITIES}];
          uniform int uCount;
          uniform vec2 uSize;
          uniform float uView;
          uniform float uErrors;
          uniform float uMetres;
          varying vec2 vUv;
          vec4 at(vec2 pixel) { return texture2D(uResult, (pixel + 0.5) / uSize); }
          // 隣の画素と都市が違えば、その辺に沿って細い線を引く
          float border(vec2 pixel, vec2 direction, float id, float distance) {
            vec2 q = pixel + direction;
            if (any(lessThan(q, vec2(0.0))) || any(greaterThanEqual(q, uSize))) return 0.0;
            vec4 other = at(q);
            if (other.w < 0.0 || abs(other.z - id) < 0.5) return 0.0;
            return 1.0 - smoothstep(0.1, 0.18, distance);
          }
          void main() {
            vec2 px = vUv * uSize;
            vec2 pixel = clamp(floor(px), vec2(0.0), uSize - 1.0);
            vec2 center = pixel + 0.5;
            vec4 s = at(pixel);
            if (s.w < 0.0) {
              // まだどの都市の情報も届いていない画素
              float checker = mod(pixel.x + pixel.y, 2.0);
              gl_FragColor = vec4(vec3(0.016, 0.0145, 0.013) * (1.0 + 0.5 * checker), 1.0);
              #include <colorspace_fragment>
              return;
            }
            float distance = length(s.xy - center) * uMetres;
            vec2 f = px - pixel;
            float line = max(
              max(border(pixel, vec2(1.0, 0.0), s.z, 1.0 - f.x), border(pixel, vec2(-1.0, 0.0), s.z, f.x)),
              max(border(pixel, vec2(0.0, 1.0), s.z, 1.0 - f.y), border(pixel, vec2(0.0, -1.0), s.z, f.y)));
            vec3 result;
            if (uView < 0.5) {
              result = uColors[int(s.z + 0.5)] * (0.55 + 0.45 * exp(-distance * 0.9));
            } else {
              float bands = 0.5 + 0.5 * cos(6.2831853 * distance / 0.3);
              result = mix(vec3(0.95, 0.72, 0.35), vec3(0.08, 0.10, 0.2), smoothstep(0.0, 1.9, distance));
              result *= 0.75 + 0.25 * bands;
            }
            result = mix(result, vec3(1.0, 0.96, 0.88), line * 0.85);
            if (uErrors > 0.5) {
              float shortest = 1e9;
              for (int i = 0; i < uCount; i++) {
                vec2 d = floor(uCities[i]) + 0.5 - center;
                shortest = min(shortest, dot(d, d));
              }
              vec2 chosen = s.xy - center;
              bool wrong = dot(chosen, chosen) > shortest + 0.5;
              result = wrong ? vec3(0.9, 0.06, 0.05) : mix(vec3(dot(result, vec3(0.3, 0.6, 0.1))), result, 0.25) * 0.7;
            }
            gl_FragColor = vec4(result, 1.0);
            #include <colorspace_fragment>
          }
        `,
      })
    );
    map.rotation.x = -Math.PI / 2;
    map.position.y = 0.01;
    scene.add(map);

    // 都市（ドラッグできる塔）
    const toWorldX = (px: number) => (px / WIDTH - 0.5) * PLANE_WIDTH;
    const toWorldZ = (py: number) => (0.5 - py / HEIGHT) * PLANE_DEPTH;
    const profile = [
      [0.12, 0],
      [0.1, 0.06],
      [0.085, 0.3],
      [0.14, 0.32],
      [0, 0.52],
    ].map(([x, y]) => new Vector2(x, y));
    const tower = new LatheGeometry(profile, 16);
    const towers = cities.map((city, index) => {
      const mesh = new Mesh(
        tower,
        standard(colors[index]?.clone().multiplyScalar(1.3) ?? "#ffffff", {
          roughness: 0.45,
        })
      );
      mesh.castShadow = true;
      scene.add(mesh);
      context.draggable(mesh, {
        origin: [0, 0, 0],
        clamp: (position) =>
          position.set(
            keepInside(PLANE_WIDTH, position.x),
            0,
            keepInside(PLANE_DEPTH, position.z)
          ),
        onDrag: (position) => {
          city.set(
            (position.x / PLANE_WIDTH + 0.5) * WIDTH,
            (0.5 - position.z / PLANE_DEPTH) * HEIGHT
          );
          origins[index]?.copy(city);
        },
      });
      return mesh;
    });

    let clock = 0;
    let replay = 0;
    let shown = BASE_STEPS.length;
    let signature = "";
    let current: WebGLRenderTarget = targets[0];
    let audit: Audit | undefined;
    let reading = false;
    let stale = false;
    let disposed = false;

    /** 種を置き（歩幅 0 のパスで写し）、passes 回だけパスを実行する。 */
    const flood = (steps: readonly number[], passes: number) => {
      const previous = renderer.getRenderTarget();
      let source: Texture = seedTexture;
      let read = 0;
      for (const step of [0, ...steps.slice(0, passes)]) {
        const destination = targets[read] ?? targets[0];
        floodUniforms.uPrevious.value = source;
        floodUniforms.uStep.value = step;
        renderer.setRenderTarget(destination);
        renderer.render(quadScene, quadCamera);
        source = destination.texture;
        current = destination;
        read = 1 - read;
      }
      renderer.setRenderTarget(previous);
      displayUniforms.uResult.value = current.texture;
    };

    /** 結果を GPU から読み出し、総当たりと比べる。描画を待たせないよう、非同期に行う。 */
    const inspect = async (count: number) => {
      if (reading) {
        stale = true;
        return;
      }
      reading = true;
      stale = false;
      const snapshot = cities.slice(0, count).map((city) => city.clone());
      const buffer = new Float32Array(WIDTH * HEIGHT * 4);
      try {
        await renderer.readRenderTargetPixelsAsync(
          current,
          0,
          0,
          WIDTH,
          HEIGHT,
          buffer
        );
        if (!disposed) {
          audit = auditResult(buffer, snapshot);
        }
      } finally {
        reading = false;
      }
    };

    const animateCities = (dt: number) => {
      clock += dt;
      for (const [index, city] of cities.entries()) {
        const origin = origins[index];
        const motion = drift[index];
        if (origin && motion) {
          const angle = clock * motion.speed + motion.phase;
          city.set(
            Math.max(1, Math.min(WIDTH - 1, origin.x + Math.cos(angle) * 6)),
            Math.max(
              1,
              Math.min(HEIGHT - 1, origin.y + Math.sin(angle * 1.3) * 4)
            )
          );
        }
      }
    };

    const currentPasses = (dt: number, length: number) => {
      if (params["auto"] !== true) {
        return Math.min(length, Number(params["passes"]));
      }
      replay += dt / PASS_SECONDS;
      return Math.min(length, Math.floor(replay % (length + HOLD_PASSES)));
    };

    return {
      change(key) {
        if (key === "passes") {
          context.setParam("auto", false);
        }
        if (key === "auto") {
          replay = 0;
          context.setParam("passes", shown);
        }
      },
      update({ dt }) {
        if (params["move"] === true) {
          animateCities(dt);
        }
        const count = Number(params["count"]);
        for (const [index, mesh] of towers.entries()) {
          const city = cities[index];
          const used = index < count && city !== undefined;
          mesh.visible = used;
          // 使わない塔は、つかめない場所へどけておく
          mesh.position.set(
            toWorldX(city?.x ?? 0),
            used ? 0 : -50,
            toWorldZ(city?.y ?? 0)
          );
        }
        const steps = schedules[String(params["schedule"])] ?? BASE_STEPS;
        const passes = currentPasses(dt, steps.length);
        shown = passes;
        const next = [
          passes,
          params["schedule"],
          ...cities.slice(0, count).map((city) => city.toArray().join(":")),
        ].join("|");
        if (next !== signature) {
          signature = next;
          writeSeeds(count);
          flood(steps, passes);
          stale = true;
        }
        if (stale) {
          void inspect(count);
        }
        displayUniforms.uCount.value = count;
        displayUniforms.uView.value = params["view"] === "distance" ? 1 : 0;
        displayUniforms.uErrors.value = params["errors"] === true ? 1 : 0;
        const step = steps[passes - 1];
        context.readout("パス", `${passes} / ${steps.length}`);
        context.readout(
          "今回の歩幅",
          step === undefined ? "―" : `${step} 画素`
        );
        if (audit) {
          const share = (audit.reached / (WIDTH * HEIGHT)) * 100;
          context.readout(
            "情報が届いた画素",
            `${share.toFixed(share < 10 ? 1 : 0)}%`
          );
          context.readout("正解と違う画素", `${audit.wrong} 個`);
        }
        context.caption(describe(params, passes, steps));
      },
      dispose() {
        disposed = true;
      },
    };
  },
};
