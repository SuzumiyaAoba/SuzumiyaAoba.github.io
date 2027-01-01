import {
  AddEquation,
  CircleGeometry,
  Color,
  CustomBlending,
  DepthTexture,
  DoubleSide,
  DstAlphaFactor,
  EdgesGeometry,
  FrontSide,
  LineBasicMaterial,
  LineSegments,
  Mesh,
  NoBlending,
  OneFactor,
  OneMinusSrcAlphaFactor,
  OneMinusSrcColorFactor,
  PlaneGeometry,
  Scene,
  ShaderMaterial,
  SphereGeometry,
  SrcAlphaFactor,
  Vector2,
  ZeroFactor,
} from "three";
import type {
  BufferGeometry,
  IUniform,
  ShaderMaterialParameters,
  Texture,
  WebGLRenderTarget,
} from "three";
import { palette, standard, TAU } from "../../kit";
import { fullscreenPass, fullscreenVertex, screenTarget } from "../../post";
import type { DemoModule, DemoParams } from "../../types";

/** 3 枚の板。三角形の辺のように置き、端どうしを交差させる。 */
const PANES = ["#ff5f52", "#46c98b", "#4f8dff"] as const;
const PANE_OFFSET = 0.52;
const PANE_WIDTH = 2.7;
const PANE_HEIGHT = 1.7;
const CENTER_Y = 1.02;
const BALLS = 6;
/** 正しい重なりを求めるときに、手前からはがす層の数。 */
const PEEL_LAYERS = 8;

const captions = {
  unsorted:
    "並べ替えず、深度も書き込んで描いた状態。先に描いた手前の板が、あとから描く奥の板や球を消してしまう。",
  sorted:
    "中心が遠い物から順に重ねた状態。板どうしが交差しているので、1 枚の中で前後が入れ替わる部分は正しくならない。",
  wboit:
    "描く順序によらず、重みを付けて色を平均する。視点が回っても急に変わらないが、手前の色は正しい結果より薄い。",
  peel: "手前の層から 1 枚ずつはがして重ねた、正しい順序の結果。層の数だけ描き直すので、そのぶん重い。",
} as const;
type Mode = keyof typeof captions;
const isMode = (value: unknown): value is Mode =>
  typeof value === "string" && Object.hasOwn(captions, value);
const chosen = (params: DemoParams): Mode =>
  isMode(params["mode"]) ? params["mode"] : "wboit";

const describe = (params: DemoParams) => {
  const mode = chosen(params);
  if (mode === "wboit" && params["weight"] !== true) {
    return "重みをすべて同じにした平均。手前の物も奥の物も同じ割合で混ざるので、前後関係が読み取りにくい。";
  }
  return captions[mode];
};

/** 半透明の表面の色と、パスごとの書き出し方。 */
const glassVertex = /* glsl */ `
  varying vec3 vNormalView;
  varying float vDistance;
  void main() {
    vec4 view = modelViewMatrix * vec4(position, 1.0);
    vNormalView = normalMatrix * normal;
    vDistance = -view.z;
    gl_Position = projectionMatrix * view;
  }
`;
const glassFragment = /* glsl */ `
  uniform vec3 uColor;
  uniform float uAlpha;
  uniform float uWeighted;
  uniform sampler2D uNearer;
  uniform sampler2D uOpaqueDepth;
  uniform vec2 uTexel;
  varying vec3 vNormalView;
  varying float vDistance;
  // 重み：手前ほど、不透明度が高いほど大きくする（McGuire と Bavoil の式 8）
  float oitWeight(float z, float alpha) {
    if (uWeighted < 0.5) return alpha;
    return alpha * clamp(10.0 / (1e-5 + pow(z / 10.0, 3.0) + pow(z / 200.0, 6.0)), 1e-2, 3e3);
  }
  void main() {
    vec3 n = normalize(vNormalView) * (gl_FrontFacing ? 1.0 : -1.0);
    vec3 color = uColor * (0.72 + 0.28 * dot(n, normalize(vec3(0.3, 0.8, 0.5))));
    #if PASS == 1
      // 累積：色 × 不透明度 × 重み
      float w = oitWeight(vDistance, uAlpha);
      gl_FragColor = vec4(color * uAlpha * w, uAlpha * w);
    #elif PASS == 2
      // 透過率：(1 - 不透明度) を掛け合わせる
      gl_FragColor = vec4(uAlpha);
    #elif PASS == 3
      // 層をはがす：前の層より手前と、不透明な物の奥は捨てる
      vec2 uv = gl_FragCoord.xy * uTexel;
      if (gl_FragCoord.z <= texture2D(uNearer, uv).r + 1e-6) discard;
      if (gl_FragCoord.z >= texture2D(uOpaqueDepth, uv).r) discard;
      gl_FragColor = vec4(color * uAlpha, uAlpha);
    #else
      gl_FragColor = vec4(color, uAlpha);
    #endif
  }
`;

export const demo: DemoModule = {
  alt: "交差する 3 枚の色ガラスと半透明の球を、4 つの方法で描き比べるデモ。並べ替えなしでは手前の板が奥を消し、物体ごとの並べ替えでは交差した部分の順序が正しくならず、視点が回ると重なり方が急に入れ替わる。重み付きブレンド OIT は、描く順序に関係なく、奥行きに応じた重みで色を平均する。手前から層をはがす深度ピーリングは正しい結果になる。",
  camera: {
    position: [2.5, 2.35, 3.7],
    target: [0, 0.82, 0],
    fov: 42,
    autoRotate: 12,
  },
  studio: { background: "#4d4a46", floor: false },
  controls: [
    {
      type: "select",
      key: "mode",
      label: "半透明の描き方",
      value: "wboit",
      options: [
        { value: "unsorted", label: "並べ替えなし" },
        { value: "sorted", label: "物体ごとに並べ替え" },
        { value: "wboit", label: "重み付き OIT" },
        { value: "peel", label: "深度ピーリング（正しい結果）" },
      ],
    },
    {
      type: "range",
      key: "alpha",
      label: "不透明度",
      min: 0.1,
      max: 0.9,
      step: 0.01,
      value: 0.5,
    },
    {
      type: "toggle",
      key: "weight",
      label: "手前ほど重くする（重み付き OIT）",
      value: true,
    },
    { type: "toggle", key: "spin", label: "視点を回す", value: true },
  ],
  legend: [
    { color: palette.coral, label: "交差する 3 枚の半透明の板" },
    { color: palette.ink, label: "中央の不透明な球" },
  ],
  setup(context) {
    const { scene, params, renderer, camera } = context;
    // 不透明な物：白い台と、中央の球
    const table = new Mesh(
      new CircleGeometry(2.3, 96),
      standard("#cfcac1", { roughness: 0.9, metalness: 0 })
    );
    table.rotation.x = -Math.PI / 2;
    table.receiveShadow = true;
    const core = new Mesh(
      new SphereGeometry(0.3, 48, 32),
      standard("#f1ede5", { roughness: 0.5, metalness: 0 })
    );
    core.position.y = CENTER_Y;
    core.castShadow = true;
    scene.add(table, core);

    // 半透明の物
    const glass = new Scene();
    // scene の外に置く物なので、自分で片付ける
    const paneGeometry = context.track(
      new PlaneGeometry(PANE_WIDTH, PANE_HEIGHT)
    );
    const ballGeometry = context.track(new SphereGeometry(0.24, 48, 32));
    const edge = new LineBasicMaterial({ color: "#f4f1ea" });
    const shared = {
      uAlpha: { value: 0.5 },
      uWeighted: { value: 1 },
      uTexel: { value: new Vector2() },
      uNearer: { value: null as Texture | null },
      uOpaqueDepth: { value: null as Texture | null },
    } satisfies Record<string, IUniform>;
    /** パスごとの混ぜ方。番号はシェーダーの PASS に対応する。 */
    const passes: ShaderMaterialParameters[] = [
      {
        blending: CustomBlending,
        blendSrc: SrcAlphaFactor,
        blendDst: OneMinusSrcAlphaFactor,
      },
      {
        blending: CustomBlending,
        blendSrc: OneFactor,
        blendDst: OneFactor,
        depthWrite: false,
      },
      {
        blending: CustomBlending,
        blendSrc: ZeroFactor,
        blendDst: OneMinusSrcColorFactor,
        depthWrite: false,
      },
      { blending: NoBlending },
    ];
    const items: { mesh: Mesh; materials: ShaderMaterial[] }[] = [];
    const addGlass = (geometry: BufferGeometry, color: string) => {
      const uniforms = { ...shared, uColor: { value: new Color(color) } };
      const materials = passes.map((options, index) =>
        context.track(
          new ShaderMaterial({
            uniforms,
            defines: { PASS: index },
            vertexShader: glassVertex,
            fragmentShader: glassFragment,
            side: geometry === paneGeometry ? DoubleSide : FrontSide,
            transparent: true,
            ...options,
          })
        )
      );
      const mesh = new Mesh(geometry, materials[0]);
      glass.add(mesh);
      items.push({ mesh, materials });
      return mesh;
    };
    for (const [index, color] of PANES.entries()) {
      const angle = (index / PANES.length) * TAU + 0.4;
      const pane = addGlass(paneGeometry, color);
      pane.position.set(
        Math.cos(angle) * PANE_OFFSET,
        CENTER_Y,
        Math.sin(angle) * PANE_OFFSET
      );
      pane.rotation.y = Math.PI / 2 - angle;
      const outline = new LineSegments(new EdgesGeometry(paneGeometry), edge);
      outline.position.copy(pane.position);
      outline.rotation.copy(pane.rotation);
      scene.add(outline);
    }
    for (let index = 0; index < BALLS; index++) {
      const angle = (index / BALLS) * TAU;
      const ball = addGlass(
        ballGeometry,
        index % 2 === 0 ? "#ffc857" : "#c98bff"
      );
      ball.position.set(
        Math.cos(angle) * 1.25,
        CENTER_Y + (index % 2 === 0 ? 0.34 : -0.36),
        Math.sin(angle) * 1.25
      );
    }
    const choosePass = (index: number) => {
      for (const { mesh, materials } of items) {
        const material = materials[index];
        if (material) {
          mesh.material = material;
        }
      }
    };

    // 不透明な場面。半透明のパスは、この深度を共有して隠れる部分を省く
    const opaque = screenTarget(context, { depth: true, antialias: false });
    const accum = screenTarget(context);
    const reveal = screenTarget(context);
    accum.depthTexture = opaque.depthTexture;
    reveal.depthTexture = opaque.depthTexture;
    const layers = [
      screenTarget(context, { depth: true, antialias: false }),
      screenTarget(context, { depth: true, antialias: false }),
    ];
    const peeled = screenTarget(context);
    const none = context.track(new DepthTexture(1, 1));
    shared.uOpaqueDepth.value = opaque.depthTexture;
    context.onResize(() => {
      shared.uTexel.value.set(1 / opaque.width, 1 / opaque.height);
    });

    /** 最後の合成。すべての描き方で同じトーンマッピングを通す。 */
    const present = (body: string, textures: Record<string, IUniform>) =>
      fullscreenPass(
        context,
        new ShaderMaterial({
          uniforms: { uOpaque: { value: opaque.texture }, ...textures },
          vertexShader: fullscreenVertex,
          fragmentShader: /* glsl */ `
            uniform sampler2D uOpaque;
            uniform sampler2D uA;
            uniform sampler2D uB;
            varying vec2 vUv;
            void main() {
              vec3 behind = texture2D(uOpaque, vUv).rgb;
              vec3 color = behind;
              ${body}
              gl_FragColor = vec4(color, 1.0);
              #include <tonemapping_fragment>
              #include <colorspace_fragment>
            }
          `,
        })
      );
    const showPlain = present("", {});
    const showWeighted = present(
      /* glsl */ `
        vec4 accum = texture2D(uA, vUv);
        float reveal = texture2D(uB, vUv).r;
        // 重み付き平均の色を、残った透過率で奥の不透明な画面と合成する
        vec3 average = accum.rgb / max(accum.a, 1e-5);
        color = average * (1.0 - reveal) + behind * reveal;
      `,
      { uA: { value: accum.texture }, uB: { value: reveal.texture } }
    );
    const showPeeled = present(
      /* glsl */ `
        vec4 front = texture2D(uA, vUv);
        color = front.rgb + behind * front.a;
      `,
      { uA: { value: peeled.texture } }
    );
    /** はがした層を、すでに重ねた層の下に入れる。 */
    const layerTexture = { value: null as Texture | null };
    const under = fullscreenPass(
      context,
      new ShaderMaterial({
        uniforms: { uLayer: layerTexture },
        vertexShader: fullscreenVertex,
        fragmentShader: /* glsl */ `
          uniform sampler2D uLayer;
          varying vec2 vUv;
          void main() { gl_FragColor = texture2D(uLayer, vUv); }
        `,
        transparent: true,
        depthTest: false,
        depthWrite: false,
        blending: CustomBlending,
        blendEquation: AddEquation,
        blendSrc: DstAlphaFactor,
        blendDst: OneFactor,
        blendSrcAlpha: ZeroFactor,
        blendDstAlpha: OneMinusSrcAlphaFactor,
      })
    );

    const clearColor = new Color();
    /** 消去の色を指定して target を消し、draw があれば続けて実行する。 */
    const withClear = (
      target: WebGLRenderTarget,
      value: number,
      alpha: number,
      depth: boolean,
      draw?: () => void
    ) => {
      renderer.getClearColor(clearColor);
      const clearAlpha = renderer.getClearAlpha();
      renderer.setRenderTarget(target);
      renderer.setClearColor(new Color(value, value, value), alpha);
      renderer.clear(true, depth, false);
      renderer.setClearColor(clearColor, clearAlpha);
      draw?.();
    };
    const drawGlass = (index: number) => {
      choosePass(index);
      renderer.render(glass, camera);
    };
    const renderWeighted = () => {
      withClear(accum, 0, 0, false, () => drawGlass(1));
      withClear(reveal, 1, 1, false, () => drawGlass(2));
      showWeighted.render(renderer, null);
    };
    const renderPeeled = () => {
      withClear(peeled, 0, 1, true);
      for (let index = 0; index < PEEL_LAYERS; index++) {
        const layer = layers[index % 2];
        const nearer = layers[(index + 1) % 2];
        if (!layer) {
          break;
        }
        shared.uNearer.value =
          index === 0 ? none : (nearer?.depthTexture ?? none);
        withClear(layer, 0, 0, true, () => drawGlass(3));
        layerTexture.value = layer.texture;
        under.render(renderer, peeled);
      }
      showPeeled.render(renderer, null);
    };
    context.setRender(() => {
      const mode = chosen(params);
      renderer.setRenderTarget(opaque);
      renderer.render(scene, camera);
      const { autoClear, sortObjects } = renderer;
      renderer.autoClear = false;
      if (mode === "wboit") {
        renderWeighted();
      } else if (mode === "peel") {
        renderPeeled();
      } else {
        renderer.sortObjects = mode === "sorted";
        for (const { materials } of items) {
          const [plain] = materials;
          if (plain) {
            // 並べ替えない場合は、不透明な物と同じように深度を書き込む
            plain.depthWrite = mode === "unsorted";
          }
        }
        drawGlass(0);
        showPlain.render(renderer, null);
      }
      renderer.autoClear = autoClear;
      renderer.sortObjects = sortObjects;
    });

    return {
      update() {
        shared.uAlpha.value = Number(params["alpha"]);
        shared.uWeighted.value = params["weight"] === true ? 1 : 0;
        context.setAutoRotate(params["spin"] === true);
        const counts: Record<Mode, number> = {
          unsorted: 1,
          sorted: 1,
          wboit: 2,
          peel: PEEL_LAYERS,
        };
        context.readout(
          "半透明の物を描く回数",
          `${counts[chosen(params)]} 回 / 画面`
        );
        context.caption(describe(params));
      },
    };
  },
};
