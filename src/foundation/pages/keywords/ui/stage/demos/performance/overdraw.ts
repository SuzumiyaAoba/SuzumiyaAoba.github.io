import {
  AdditiveBlending,
  BoxGeometry,
  CanvasTexture,
  CircleGeometry,
  Color,
  DataUtils,
  HalfFloatType,
  InstancedBufferAttribute,
  InstancedBufferGeometry,
  InstancedMesh,
  Matrix4,
  Mesh,
  PlaneGeometry,
  Quaternion,
  Scene,
  ShaderMaterial,
  Vector2,
  Vector3,
  WebGLRenderTarget,
} from "three";
import type { BufferGeometry } from "three";
import {
  TAU,
  clamp,
  fbm2,
  mix,
  palette,
  rng,
  smoothstep,
  standard,
} from "../../kit";
import { fullscreenPass, fullscreenVertex, screenTarget } from "../../post";
import type { DemoContext, DemoModule } from "../../types";
import { HUD_FONT, hudCanvas } from "../../widgets";
import { length2 } from "../../numeric";

const MAX = 900;
const LIFE = 5;
/** 煙の絵の、半径の外側はすべて透明にしておく（板の 1 辺を 1 とする）。 */
const PUFF_RADIUS = 0.45;
/** 塗った回数を数えるための、小さな描画先の大きさ。 */
const SAMPLE_COLUMNS = 160;
const SAMPLE_ROWS = 80;
/** 半分の解像度では画素の数が 4 分の 1 になる。 */
const HALF_RESOLUTION_COST = 0.25;

type Subject = "smoke" | "boxes";
/** 色の目盛り。回数 ÷ scale が 0.1 で青、0.33 で黄、1 で赤、2 で白になる。 */
const HEAT: Record<Subject, { scale: number; ticks: readonly number[] }> = {
  smoke: { scale: 60, ticks: [6, 20, 60, 120] },
  boxes: { scale: 8, ticks: [1, 3, 8, 16] },
};

const boardVertex = /* glsl */ `
  attribute vec4 iBoard; // xyz = 位置, w = 大きさ
  attribute vec2 iLook;  // x = 不透明度, y = 回した角度
  varying vec2 vUv;
  varying float vAlpha;
  void main() {
    vUv = position.xy + 0.5;
    vAlpha = iLook.x;
    float c = cos(iLook.y);
    float s = sin(iLook.y);
    vec4 view = modelViewMatrix * vec4(iBoard.xyz, 1.0);
    view.xy += mat2(c, s, -s, c) * position.xy * iBoard.w;
    gl_Position = projectionMatrix * view;
  }
`;

// 画面に直接描くときも、低い解像度の絵に描くときも同じ見た目になるよう、
// 画面に出す色のまま書く（どちらも sRGB の値どうしで混ぜる）
const smokeFragment = /* glsl */ `
  uniform sampler2D uMap;
  varying vec2 vUv;
  varying float vAlpha;
  void main() {
    vec4 puff = texture2D(uMap, vUv);
    vec3 color = mix(vec3(0.36, 0.34, 0.32), vec3(0.93, 0.91, 0.88), puff.r);
    gl_FragColor = vec4(color, puff.a * vAlpha * 0.4);
  }
`;

const boxVertex = /* glsl */ `
  void main() {
    gl_Position = projectionMatrix * modelViewMatrix * instanceMatrix
      * vec4(position, 1.0);
  }
`;

/** 画素が塗られるたびに uCost を足す。加算合成なので、描き終えると回数が残る。 */
const countMaterial = (vertexShader: string, depthTest: boolean) =>
  new ShaderMaterial({
    uniforms: { uCost: { value: 1 } },
    vertexShader,
    fragmentShader: /* glsl */ `
      uniform float uCost;
      void main() { gl_FragColor = vec4(uCost, 0.0, 0.0, 1.0); }
    `,
    blending: AdditiveBlending,
    depthTest,
    depthWrite: depthTest,
  });

const heatFragment = /* glsl */ `
  uniform sampler2D uCount;
  uniform float uScale;
  uniform float uBase;
  varying vec2 vUv;
  vec3 ramp(float t) {
    vec3 none = vec3(0.075, 0.07, 0.065);
    vec3 few = vec3(0.35, 0.65, 1.0);
    vec3 some = vec3(1.0, 0.72, 0.29);
    vec3 many = vec3(0.96, 0.44, 0.42);
    if (t < 0.1) return mix(none, few, t / 0.1);
    if (t < 0.33) return mix(few, some, (t - 0.1) / 0.23);
    if (t < 1.0) return mix(some, many, (t - 0.33) / 0.67);
    return mix(many, vec3(1.0), clamp(t - 1.0, 0.0, 1.0));
  }
  void main() {
    float count = texture2D(uCount, vUv).r + uBase;
    gl_FragColor = vec4(ramp(count / uScale), 1.0);
  }
`;
/** heatFragment の ramp と同じ色を、HUD の目盛りに使う。 */
const RAMP = [
  { t: 0, color: "#13120f" },
  { t: 0.1, color: "#59a6ff" },
  { t: 0.33, color: "#ffb84a" },
  { t: 1, color: "#f5706b" },
  { t: 2, color: "#ffffff" },
] as const;

/** 丸い煙の絵。板の角や縁の近くは完全に透明。 */
function puffTexture() {
  const size = 128;
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const paint = canvas.getContext("2d");
  if (paint) {
    const image = paint.createImageData(size, size);
    for (let i = 0; i < size * size; i++) {
      const u = ((i % size) + 0.5) / size - 0.5;
      const v = (Math.floor(i / size) + 0.5) / size - 0.5;
      const radius = length2(u, v) / PUFF_RADIUS;
      const noise = fbm2(u * 6 + 3, v * 6 + 7, 5) * 0.9 + 0.5;
      const body = 1 - smoothstep(0.15, 0.95, radius + (0.5 - noise) * 0.5);
      const alpha = body * (1 - smoothstep(0.7, 1, radius));
      // 上から光が当たったように、上の側を明るくする
      const shade = clamp(0.25 + noise * 0.55 + (0.5 - v) * 0.3 - 0.1);
      image.data.set(
        [shade * 255, shade * 255, shade * 255, alpha * 255],
        i * 4
      );
    }
    paint.putImageData(image, 0, 0);
  }
  return new CanvasTexture(canvas);
}

/** 板の形に、板ごとの位置と見た目の配列を付ける。 */
function boardGeometry(
  shape: BufferGeometry,
  board: InstancedBufferAttribute,
  look: InstancedBufferAttribute
) {
  const geometry = new InstancedBufferGeometry();
  geometry.index = shape.index;
  geometry.setAttribute("position", shape.getAttribute("position"));
  geometry.setAttribute("iBoard", board);
  geometry.setAttribute("iLook", look);
  return geometry;
}

/** 立ちのぼる煙の板。 */
function smokeColumn(context: DemoContext) {
  const board = new InstancedBufferAttribute(new Float32Array(MAX * 4), 4);
  const look = new InstancedBufferAttribute(new Float32Array(MAX * 2), 2);
  const shapes = {
    square: context.track(boardGeometry(new PlaneGeometry(1, 1), board, look)),
    // 煙の絵の丸い部分に外から接する 8 角形
    octagon: context.track(
      boardGeometry(
        new CircleGeometry(PUFF_RADIUS / Math.cos(Math.PI / 8), 8),
        board,
        look
      )
    ),
  };
  const drawing = context.track(
    new ShaderMaterial({
      uniforms: { uMap: { value: context.track(puffTexture()) } },
      vertexShader: boardVertex,
      fragmentShader: smokeFragment,
      transparent: true,
      depthTest: false,
      depthWrite: false,
    })
  );
  const counting = context.track(countMaterial(boardVertex, false));
  const mesh = new Mesh(shapes.square, drawing);
  const counted = new Mesh(shapes.square, counting);
  mesh.frustumCulled = false;
  counted.frustumCulled = false;

  const random = rng(5);
  const puffs = Array.from({ length: MAX }, () => {
    const position = new Vector3();
    const velocity = new Vector3();
    const respawn = () => {
      position.set((random() - 0.5) * 0.6, 0.3, (random() - 0.5) * 0.6);
      velocity.set(
        (random() - 0.5) * 0.55,
        0.8 + random() * 0.45,
        (random() - 0.5) * 0.55
      );
    };
    respawn();
    const age = random() * LIFE;
    position.addScaledVector(velocity, age);
    return { position, velocity, respawn, age, turn: random() * TAU };
  });

  const update = (dt: number, count: number, size: number) => {
    for (const [i, puff] of puffs.entries()) {
      puff.age += dt;
      if (puff.age > LIFE) {
        puff.age -= LIFE;
        puff.respawn();
      }
      puff.position.addScaledVector(puff.velocity, dt);
      const t = puff.age / LIFE;
      const { x, y, z } = puff.position;
      board.setXYZW(i, x, y, z, size * (0.4 + t * 1.2));
      look.setXY(i, Math.sin(Math.PI * t), puff.turn + t);
    }
    board.needsUpdate = true;
    look.needsUpdate = true;
    for (const geometry of Object.values(shapes)) {
      geometry.instanceCount = count;
    }
  };
  const setShape = (shape: keyof typeof shapes) => {
    mesh.geometry = shapes[shape];
    counted.geometry = shapes[shape];
  };
  return { mesh, counted, counting, update, setShape };
}

/** 奥まで並ぶ、不透明な箱。描く順番を並べ替えられる。 */
function boxRows(context: DemoContext) {
  const random = rng(8);
  const upright = new Quaternion();
  const boxes = Array.from({ length: 15 * 17 }, (_, i) => {
    const height = 0.6 + random() * 2.6;
    const position = new Vector3(
      (i % 15) - 7,
      height / 2,
      4 - Math.floor(i / 15)
    );
    return {
      position,
      matrix: new Matrix4().compose(
        position,
        upright,
        new Vector3(0.62, height, 0.62)
      ),
      color: new Color().setHSL(0.09, 0.12, 0.3 + random() * 0.3),
      distance: 0,
    };
  });
  const geometry = context.track(new BoxGeometry(1, 1, 1));
  const mesh = new InstancedMesh(
    geometry,
    context.track(standard("#ffffff", { roughness: 0.75 })),
    boxes.length
  );
  const counted = new InstancedMesh(
    geometry,
    context.track(countMaterial(boxVertex, true)),
    boxes.length
  );
  // 位置の配列は 2 つで共有する
  counted.instanceMatrix = mesh.instanceMatrix;
  mesh.frustumCulled = false;
  counted.frustumCulled = false;
  mesh.castShadow = true;
  mesh.receiveShadow = true;

  const sort = (eye: Vector3, nearFirst: boolean) => {
    for (const box of boxes) {
      box.distance = box.position.distanceTo(eye);
    }
    const sign = nearFirst ? 1 : -1;
    boxes.sort((a, b) => (a.distance - b.distance) * sign);
    for (const [slot, box] of boxes.entries()) {
      mesh.setMatrixAt(slot, box.matrix);
      mesh.setColorAt(slot, box.color);
    }
    mesh.instanceMatrix.needsUpdate = true;
    if (mesh.instanceColor) {
      mesh.instanceColor.needsUpdate = true;
    }
  };
  return { mesh, counted, sort };
}

/** 色と回数の対応を示す目盛り。 */
function heatScale(context: DemoContext) {
  const { canvas, paint, setVisible } = hudCanvas(context, {
    title: "1 つの画素を塗った回数",
    height: 84,
  });
  const show = (ticks: readonly number[]) => {
    if (!paint) {
      return;
    }
    const left = 16;
    const right = canvas.width - 40;
    const last = RAMP.length - 1;
    const gradient = paint.createLinearGradient(left, 0, right, 0);
    for (const [index, { color }] of RAMP.entries()) {
      gradient.addColorStop(index / last, color);
    }
    paint.clearRect(0, 0, canvas.width, canvas.height);
    paint.fillStyle = gradient;
    paint.fillRect(left, 8, right - left, 26);
    paint.fillStyle = palette.muted;
    paint.font = `20px ${HUD_FONT}`;
    paint.textAlign = "center";
    paint.fillText("0", left, 64);
    for (const [index, tick] of ticks.entries()) {
      const suffix = index === ticks.length - 1 ? "〜" : "";
      const x = mix(left, right, (index + 1) / last);
      paint.fillText(`${tick}${suffix}`, x, 64);
    }
  };
  return { show, setVisible };
}

type Totals = { mean: number; peak: number };

/** 小さな描画先に数えた回数を、描画を止めずに読み戻して集計する。 */
function countReader(context: DemoContext) {
  const target = context.track(
    new WebGLRenderTarget(SAMPLE_COLUMNS, SAMPLE_ROWS, { type: HalfFloatType })
  );
  const pixels = new Uint16Array(SAMPLE_COLUMNS * SAMPLE_ROWS * 4);
  let isPending = false;
  const totals: Totals = { mean: 0, peak: 0 };
  const read = async () => {
    isPending = true;
    try {
      await context.renderer.readRenderTargetPixelsAsync(
        target,
        0,
        0,
        SAMPLE_COLUMNS,
        SAMPLE_ROWS,
        pixels
      );
      let sum = 0;
      let peak = 0;
      for (let i = 0; i < pixels.length; i += 4) {
        const count = DataUtils.fromHalfFloat(pixels[i] ?? 0);
        sum += count;
        peak = Math.max(peak, count);
      }
      totals.mean = sum / (SAMPLE_COLUMNS * SAMPLE_ROWS);
      totals.peak = peak;
    } finally {
      isPending = false;
    }
  };
  return { target, totals, read, canRead: () => !isPending };
}

const CAPTIONS = {
  none: "煙の中心では、同じ画素を何度も塗り直している。板の角の透明な部分も、色は変わらないのに GPU は塗っている。",
  octagon:
    "煙の絵の丸い部分を囲む 8 角形に板を絞ると、透明な角を塗らずに済む。見た目は変わらず、塗る回数は 3 分の 1 ほど減る。",
  half: "縦横とも半分の解像度の絵に煙を描き、あとで画面に 1 回重ねる。煙を塗る量は 4 分の 1 になり、ぼやけた煙なら粗さも目立たない。",
  far: "奥の箱から描くと、手前の箱があとから上に重なる。隠れて見えなくなる面まで、いったん色を計算して塗っている。",
  near: "手前の箱から描くと、隠れる面は深度の比較で外れるので、ほとんどの画素を 1 回しか塗らない。見た目は同じになる。",
};
type Reduction = "none" | "octagon" | "half";
const reductionOf = (value: unknown): Reduction =>
  value === "octagon" || value === "half" ? value : "none";

export const demo: DemoModule = {
  alt: "1 フレームの間に同じ画素を何度も塗り重ねるオーバードローのデモ。立ちのぼる煙の半透明の板と、奥まで並ぶ不透明な箱について、画素ごとに塗った回数を色で示し、平均と最大を数える。煙では、板を 8 角形に絞る方法と、半分の解像度で描く方法で塗る量を減らせる。箱では、奥から描くか手前から描くかで回数が変わる。",
  camera: { position: [0, 3, 9], target: [0, 2.5, 0], fov: 45 },
  controls: [
    {
      type: "select",
      key: "subject",
      label: "描くもの",
      value: "smoke",
      options: [
        { value: "smoke", label: "煙（半透明の板）" },
        { value: "boxes", label: "箱（不透明）" },
      ],
    },
    {
      type: "select",
      key: "view",
      label: "表示",
      value: "heat",
      options: [
        { value: "heat", label: "塗った回数" },
        { value: "normal", label: "ふつうの見た目" },
      ],
    },
    {
      type: "select",
      key: "reduce",
      label: "塗る量を減らす工夫",
      value: "none",
      options: [
        { value: "none", label: "なし" },
        { value: "octagon", label: "板を 8 角形に絞る" },
        { value: "half", label: "半分の解像度で描く" },
      ],
      when: { key: "subject", is: ["smoke"] },
    },
    {
      type: "select",
      key: "order",
      label: "箱を描く順番",
      value: "far",
      options: [
        { value: "far", label: "奥から手前へ" },
        { value: "near", label: "手前から奥へ" },
      ],
      when: { key: "subject", is: ["boxes"] },
    },
    {
      type: "range",
      key: "count",
      label: "板の数",
      min: 50,
      max: MAX,
      step: 50,
      value: 300,
      when: { key: "subject", is: ["smoke"] },
    },
    {
      type: "range",
      key: "size",
      label: "板の大きさ",
      min: 0.5,
      max: 4,
      step: 0.1,
      value: 2.2,
      when: { key: "subject", is: ["smoke"] },
    },
  ],
  setup(context) {
    const { scene, params, renderer, camera } = context;
    const smoke = smokeColumn(context);
    const boxes = boxRows(context);
    scene.add(boxes.mesh);
    // 煙は不透明な物のあとに、別の場面として重ねる
    const smokeScene = new Scene();
    smokeScene.add(smoke.mesh);
    const countScene = new Scene();
    countScene.add(smoke.counted, boxes.counted);

    const heatTarget = screenTarget(context);
    const heatPass = fullscreenPass(
      context,
      new ShaderMaterial({
        uniforms: {
          uCount: { value: heatTarget.texture },
          uScale: { value: 1 },
          uBase: { value: 0 },
        },
        vertexShader: fullscreenVertex,
        fragmentShader: heatFragment,
        depthTest: false,
        depthWrite: false,
      })
    );
    const halfTarget = screenTarget(context, { scale: 0.5 });
    const overlayPass = fullscreenPass(
      context,
      new ShaderMaterial({
        uniforms: { uSmoke: { value: halfTarget.texture } },
        vertexShader: fullscreenVertex,
        fragmentShader: /* glsl */ `
          uniform sampler2D uSmoke;
          varying vec2 vUv;
          void main() { gl_FragColor = texture2D(uSmoke, vUv); }
        `,
        transparent: true,
        premultipliedAlpha: true,
        depthTest: false,
        depthWrite: false,
      })
    );
    const reader = countReader(context);
    const scale = heatScale(context);
    const bufferSize = new Vector2();
    let subject: Subject = "smoke";
    let reduction: Reduction = "none";

    const renderCounts = (target: WebGLRenderTarget) => {
      renderer.setRenderTarget(target);
      renderer.setClearColor(0, 0);
      renderer.render(countScene, camera);
    };
    const renderPicture = () => {
      renderer.setRenderTarget(null);
      renderer.render(scene, camera);
      if (subject !== "smoke") {
        return;
      }
      if (reduction === "half") {
        renderer.setRenderTarget(halfTarget);
        renderer.setClearColor(0, 0);
        renderer.render(smokeScene, camera);
      }
      // 画面に描いた物を消さずに重ねる
      renderer.autoClear = false;
      if (reduction === "half") {
        overlayPass.render(renderer, null);
      } else {
        renderer.render(smokeScene, camera);
      }
      renderer.autoClear = true;
    };
    context.setRender(() => {
      if (reader.canRead()) {
        renderCounts(reader.target);
        void reader.read();
      }
      if (params["view"] === "normal") {
        renderPicture();
        return;
      }
      renderCounts(heatTarget);
      heatPass.render(renderer, null);
    });

    return {
      update({ dt }) {
        subject = params["subject"] === "boxes" ? "boxes" : "smoke";
        reduction = reductionOf(params["reduce"]);
        const isSmoke = subject === "smoke";
        const isHalf = isSmoke && reduction === "half";
        const nearFirst = params["order"] === "near";
        smoke.update(dt, Number(params["count"]), Number(params["size"]));
        smoke.setShape(reduction === "octagon" ? "octagon" : "square");
        smoke.counting.uniforms["uCost"] = {
          value: isHalf ? HALF_RESOLUTION_COST : 1,
        };
        smoke.counted.visible = isSmoke;
        boxes.mesh.visible = !isSmoke;
        boxes.counted.visible = !isSmoke;
        if (!isSmoke) {
          boxes.sort(camera.position, nearFirst);
        }
        // 低い解像度の絵を重ねるときに、画面全体を 1 回塗る
        const base = isHalf ? 1 : 0;
        heatPass.material.uniforms["uBase"] = { value: base };
        heatPass.material.uniforms["uScale"] = { value: HEAT[subject].scale };
        scale.show(HEAT[subject].ticks);
        scale.setVisible(params["view"] !== "normal");

        renderer.getDrawingBufferSize(bufferSize);
        const mean = reader.totals.mean + base;
        const painted = (mean * bufferSize.x * bufferSize.y) / 10_000;
        context.readout("1 画素を塗った回数（平均）", `${mean.toFixed(1)} 回`);
        context.readout(
          "いちばん多く塗った画素",
          `${Math.round(reader.totals.peak + base)} 回`
        );
        context.readout(
          "1 フレームに塗った画素",
          `${Math.round(painted).toLocaleString()} 万`
        );
        const boxCaption = nearFirst ? CAPTIONS.near : CAPTIONS.far;
        context.caption(isSmoke ? CAPTIONS[reduction] : boxCaption);
      },
      dispose() {
        boxes.mesh.dispose();
        boxes.counted.dispose();
      },
    };
  },
};
