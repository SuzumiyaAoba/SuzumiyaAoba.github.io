import {
  BoxGeometry,
  DataTexture,
  LinearFilter,
  Mesh,
  PlaneGeometry,
  RGBAFormat,
  ShaderMaterial,
  Vector2,
} from "three";
import { palette, standard, TAU } from "../../kit";
import type { DemoModule, DemoParams } from "../../types";

type Point = readonly [number, number];
/** 1 つの閉じた輪郭。外周は反時計回り、穴は時計回り（左側が塗りつぶし側）。 */
type Contour = readonly Point[];

/** 文字「A」（外周と三角形の穴）。セル内の 0〜1 座標。 */
const glyphA: readonly Contour[] = [
  [
    [0.12, 0.11],
    [0.32, 0.11],
    [0.38, 0.3],
    [0.62, 0.3],
    [0.68, 0.11],
    [0.88, 0.11],
    [0.6, 0.89],
    [0.4, 0.89],
  ],
  [
    [0.435, 0.44],
    [0.5, 0.67],
    [0.565, 0.44],
  ],
];

/** 5 つの頂点を持つ星。 */
const glyphStar: readonly Contour[] = [
  Array.from({ length: 10 }, (_, index): Point => {
    const angle = Math.PI / 2 + (index / 10) * TAU;
    const radius = index % 2 === 0 ? 0.42 : 0.175;
    return [0.5 + Math.cos(angle) * radius, 0.47 + Math.sin(angle) * radius];
  }),
];

const GLYPHS = [glyphA, glyphStar] as const;
/** 0〜1 に写す距離の幅（テクセル）。輪郭から両側へ半分ずつ表せる。 */
const RANGE = 6;

/**
 * 輪郭からこれより遠いテクセル（単位はテクセル）は、輪郭の通るますに使われない。
 * ますの対角線は √2 テクセルなので、それより少し大きく取る。
 */
const FAR = 1.5;

/** チャンネルの組（R, G, B）。隣り合う辺は必ず異なる組にする。 */
const CHANNEL_SETS = [
  [true, true, false],
  [false, true, true],
  [true, false, true],
] as const;

type Edge = {
  a: Point;
  b: Point;
  channels: readonly [boolean, boolean, boolean];
};

function colorEdges(contours: readonly Contour[]) {
  const edges: Edge[] = [];
  for (const contour of contours) {
    const count = contour.length;
    const colors = Array.from({ length: count }, (_, index) => index % 3);
    // 最後の辺と最初の辺が同じ組になったら、両隣と違う組に変える
    if (count > 1 && colors[count - 1] === colors[0]) {
      colors[count - 1] =
        [0, 1, 2].find(
          (color) => color !== colors[0] && color !== colors[count - 2]
        ) ?? 0;
    }
    for (let index = 0; index < count; index++) {
      const a = contour[index];
      const b = contour[(index + 1) % count];
      const set = CHANNEL_SETS[colors[index] ?? 0];
      if (a && b && set) {
        edges.push({ a, b, channels: set });
      }
    }
  }
  return edges;
}

type Measured = {
  /** 線分までの距離。 */
  distance: number;
  /** 端の点が最寄りのとき、辺の延長方向へどれだけずれているか（0〜1）。 */
  skew: number;
  /** 辺の延長線までの符号付き距離（左側 = 内側を正）。 */
  line: number;
};

function measure(edge: Edge, x: number, y: number): Measured {
  const [ax, ay] = edge.a;
  const [bx, by] = edge.b;
  const length = Math.hypot(bx - ax, by - ay);
  const ux = (bx - ax) / length;
  const uy = (by - ay) / length;
  const along = (x - ax) * ux + (y - ay) * uy;
  const line = ux * (y - ay) - uy * (x - ax);
  const beyond = Math.max(0, -along, along - length);
  const distance = Math.hypot(line, beyond);
  return { distance, skew: distance > 0 ? beyond / distance : 0, line };
}

/**
 * 最寄りの辺を選ぶ。角では 2 本の辺までの距離が等しくなるので、
 * より正面から向き合う辺（skew の小さいほう）を採る。逆を選ぶと、内外の符号が入れ替わる。
 */
function nearestEdge(
  edges: readonly Edge[],
  x: number,
  y: number,
  channel?: number
): Measured {
  let best: Measured = { distance: Infinity, skew: 1, line: 0 };
  for (const edge of edges) {
    if (channel !== undefined && !edge.channels[channel]) {
      continue;
    }
    const candidate = measure(edge, x, y);
    const gap = candidate.distance - best.distance;
    if (gap < -1e-9 || (gap <= 1e-9 && candidate.skew < best.skew)) {
      best = candidate;
    }
  }
  return best;
}

function inside(contours: readonly Contour[], x: number, y: number) {
  let crossings = 0;
  for (const contour of contours) {
    for (let index = 0; index < contour.length; index++) {
      const a = contour[index];
      const b = contour[(index + 1) % contour.length];
      if (!a || !b) {
        continue;
      }
      if (a[1] > y !== b[1] > y) {
        const cross = a[0] + ((y - a[1]) / (b[1] - a[1])) * (b[0] - a[0]);
        if (x < cross) {
          crossings++;
        }
      }
    }
  }
  return crossings % 2 === 1;
}

const median = (r: number, g: number, b: number) =>
  Math.max(Math.min(r, g), Math.min(Math.max(r, g), b));

const COVERAGE_SAMPLES = 4;

/** 画素の中の 4×4 点のうち、形の内側に入る割合。 */
function coverage(
  contours: readonly Contour[],
  px: number,
  py: number,
  resolution: number
) {
  let covered = 0;
  for (let sy = 0; sy < COVERAGE_SAMPLES; sy++) {
    for (let sx = 0; sx < COVERAGE_SAMPLES; sx++) {
      const x = (px + (sx + 0.5) / COVERAGE_SAMPLES) / resolution;
      const y = (py + (sy + 0.5) / COVERAGE_SAMPLES) / resolution;
      covered += inside(contours, x, y) ? 1 : 0;
    }
  }
  return covered / COVERAGE_SAMPLES ** 2;
}

/** 1 文字分のテクセル。rgb = チャンネルごとの距離、a = 真の距離（どれも 0〜1、0.5 が輪郭）。 */
class GlyphField {
  readonly texels: Float32Array;

  readonly #contours: readonly Contour[];

  readonly #edges: readonly Edge[];

  readonly #resolution: number;

  constructor(contours: readonly Contour[], resolution: number) {
    this.#contours = contours;
    this.#edges = colorEdges(contours);
    this.#resolution = resolution;
    this.texels = new Float32Array(resolution * resolution * 4);
    this.#measureTexels();
    this.#fixInterpolation();
  }

  #measureTexels() {
    const size = this.#resolution;
    const encode = (distance: number) =>
      Math.max(0, Math.min(1, (distance * size) / RANGE + 0.5));
    for (let py = 0; py < size; py++) {
      for (let px = 0; px < size; px++) {
        const x = (px + 0.5) / size;
        const y = (py + 0.5) / size;
        const at = (py * size + px) * 4;
        const { distance } = nearestEdge(this.#edges, x, y);
        const solid = inside(this.#contours, x, y);
        const signed = encode(solid ? distance : -distance);
        this.texels.fill(signed, at, at + 4);
        if (distance * size > FAR) {
          // 離れた辺の延長線が混ざると点状の誤りが出るので、真の距離のままにする
          continue;
        }
        for (let channel = 0; channel < 3; channel++) {
          const { line } = nearestEdge(this.#edges, x, y, channel);
          this.texels[at + channel] = encode(line);
        }
      }
    }
  }

  /** 4 つのテクセルを補間した中央値が、輪郭から離れた場所で内外を誤るか。 */
  #isBroken(px: number, py: number, corners: readonly number[]) {
    const steps = 6;
    for (let index = 0; index < (steps + 1) ** 2; index++) {
      const u = (index % (steps + 1)) / steps;
      const v = Math.floor(index / (steps + 1)) / steps;
      const weights = [(1 - u) * (1 - v), u * (1 - v), (1 - u) * v, u * v];
      const mixed = [0, 1, 2].map((channel) =>
        corners.reduce(
          (sum, at, corner) =>
            sum + (weights[corner] ?? 0) * (this.texels[at + channel] ?? 0),
          0
        )
      );
      const x = (px + 0.5 + u) / this.#resolution;
      const y = (py + 0.5 + v) / this.#resolution;
      const drawn = median(mixed[0] ?? 0, mixed[1] ?? 0, mixed[2] ?? 0) > 0.5;
      if (
        drawn !== inside(this.#contours, x, y) &&
        nearestEdge(this.#edges, x, y).distance > 0.45 / this.#resolution
      ) {
        return true;
      }
    }
    return false;
  }

  /** 誤り補正。補間で内外を誤るますでは、値の食い違いが最も大きいテクセルを中央値にそろえる。 */
  #fixInterpolation() {
    const size = this.#resolution;
    const spread = (at: number) => {
      const rgb = this.texels.subarray(at, at + 3);
      return Math.max(...rgb) - Math.min(...rgb);
    };
    for (let py = 0; py < size - 1; py++) {
      for (let px = 0; px < size - 1; px++) {
        const first = py * size + px;
        const corners = [first, first + 1, first + size, first + size + 1].map(
          (texel) => texel * 4
        );
        if (!this.#isBroken(px, py, corners)) {
          continue;
        }
        const [worst] = corners.toSorted((a, b) => spread(b) - spread(a));
        if (worst !== undefined) {
          const [r = 0, g = 0, b = 0] = this.texels.subarray(worst, worst + 3);
          this.texels.fill(median(r, g, b), worst, worst + 3);
        }
      }
    }
  }
}

/** 低解像度のテクスチャ（ビットマップと、rgb = MSDF・a = SDF の組）を作る。 */
function buildTextures(resolution: number) {
  const width = resolution * GLYPHS.length;
  const atlas = new Uint8Array(width * resolution * 4);
  const bitmap = new Uint8Array(width * resolution * 4);
  for (const [cell, contours] of GLYPHS.entries()) {
    const { texels } = new GlyphField(contours, resolution);
    for (let py = 0; py < resolution; py++) {
      for (let px = 0; px < resolution; px++) {
        const at = (py * width + cell * resolution + px) * 4;
        const from = (py * resolution + px) * 4;
        for (let channel = 0; channel < 4; channel++) {
          atlas[at + channel] = Math.round((texels[from + channel] ?? 0) * 255);
        }
        const value = Math.round(coverage(contours, px, py, resolution) * 255);
        bitmap.set([value, value, value, 255], at);
      }
    }
  }
  const make = (data: Uint8Array<ArrayBuffer>) => {
    const texture = new DataTexture(data, width, resolution, RGBAFormat);
    texture.magFilter = LinearFilter;
    texture.minFilter = LinearFilter;
    texture.generateMipmaps = false;
    texture.needsUpdate = true;
    return texture;
  };
  return {
    atlas: make(atlas),
    bitmap: make(bitmap),
    size: new Vector2(width, resolution),
  };
}

const METHODS = [
  { title: "ビットマップ", short: "ビットマップ" },
  { title: "SDF（1 チャンネル）", short: "SDF" },
  { title: "MSDF（3 チャンネル）", short: "MSDF" },
] as const;

const GLYPH_SIZE = 1.55;
const PANEL_SPACING = 2.1;

/** これより粗いと、「A」の横棒の太さがテクセル 1 個分に近づき、形が崩れる。 */
const COARSE = 10;

function describe(params: DemoParams) {
  if (params["raw"] === true) {
    return "MSDF の赤・緑・青は、それぞれ一部の辺までの距離を持つ。角の両側の辺は、別々のチャンネルに分かれる。";
  }
  if (Number(params["resolution"]) < COARSE) {
    return "線の太さがテクセル 1 個分に近づくと、MSDF でも形が崩れる。";
  }
  if (params["effects"] === true) {
    return "距離を読めば、縁取りは「輪郭から何テクセル以内か」、光彩は「輪郭から離れるほど暗く」で描ける。";
  }
  return "同じ粗いテクスチャを拡大した結果。SDF は輪郭を保つが角が丸まり、MSDF は角まで鋭く描ける。";
}

export const demo: DemoModule = {
  alt: "1 文字あたり十数画素四方のテクスチャから、文字「A」と星のアイコンを大きく描き比べる MSDF のデモ。ビットマップはぼやけ、1 チャンネルの SDF では、輪郭ははっきりするが、角が丸くなる。3 つのチャンネルに辺ごとの距離を分けて持つ MSDF は、中央値を取ることで鋭い角まで再現する。距離の情報があるので、縁取りや光彩も同じテクスチャから描ける。",
  camera: { position: [0, 1.95, 6], target: [0, 1.83, 0] },
  controls: [
    {
      type: "range",
      key: "resolution",
      label: "テクスチャの解像度（1 文字あたり）",
      min: 8,
      max: 40,
      step: 1,
      value: 14,
      format: (value) => `${value}×${value} 画素`,
    },
    {
      type: "toggle",
      key: "effects",
      label: "縁取りと光彩",
      value: false,
      hint: "距離を持たないビットマップには付きません。",
    },
    {
      type: "toggle",
      key: "raw",
      label: "テクスチャの中身を表示",
      value: false,
    },
  ],
  legend: [
    {
      color: palette.amber,
      label: "縁取り",
      when: [{ key: "effects", is: [true] }],
    },
    {
      color: palette.cyan,
      label: "光彩",
      when: [{ key: "effects", is: [true] }],
    },
  ],
  setup(context) {
    const { scene, params } = context;
    let builtResolution = 14;
    let textures = buildTextures(builtResolution);
    const uniforms = {
      uAtlas: { value: textures.atlas },
      uBitmap: { value: textures.bitmap },
      uTexSize: { value: textures.size },
      uRaw: { value: 0 },
      uEffects: { value: 0 },
    };
    const glyphMaterial = (method: number, cell: number) =>
      new ShaderMaterial({
        uniforms: {
          ...uniforms,
          uMethod: { value: method },
          uCell: { value: cell },
        },
        vertexShader: /* glsl */ `
          varying vec2 vUv;
          void main() {
            vUv = uv;
            gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
          }
        `,
        fragmentShader: /* glsl */ `
          uniform sampler2D uAtlas;
          uniform sampler2D uBitmap;
          uniform vec2 uTexSize;
          uniform float uMethod;
          uniform float uCell;
          uniform float uRaw;
          uniform float uEffects;
          varying vec2 vUv;
          float median(vec3 c) { return max(min(c.r, c.g), min(max(c.r, c.g), c.b)); }
          void main() {
            float resolution = uTexSize.y;
            if (uRaw > 0.5) {
              // 補間せず、1 テクセルずつ表示する
              ivec2 texel = ivec2(floor((vUv + vec2(uCell, 0.0)) * resolution));
              vec4 a = texelFetch(uAtlas, texel, 0);
              vec3 raw = uMethod < 0.5 ? texelFetch(uBitmap, texel, 0).rgb : uMethod < 1.5 ? vec3(a.a) : a.rgb;
              gl_FragColor = vec4(pow(raw, vec3(2.2)), 1.0);
              #include <colorspace_fragment>
              return;
            }
            // 隣の文字が混ざらないよう、セルの内側だけを読む
            vec2 local = clamp(vUv * resolution, 0.5, resolution - 0.5);
            vec2 uv = (local + vec2(uCell * resolution, 0.0)) / uTexSize;
            vec4 t = texture2D(uAtlas, uv);
            // 画面の 1 画素が何テクセルに当たるかから、縁をぼかす幅を決める
            float pixels = 1.0 / max(fwidth(vUv.y) * resolution, 1e-5);
            float screenRange = max(${RANGE.toFixed(1)} * pixels, 1.0);
            float alpha;
            if (uMethod < 0.5) {
              alpha = texture2D(uBitmap, uv).r;
            } else {
              float sd = uMethod < 1.5 ? t.a : median(t.rgb);
              alpha = clamp(screenRange * (sd - 0.5) + 0.5, 0.0, 1.0);
            }
            vec3 color = vec3(0.075, 0.07, 0.067);
            if (uEffects > 0.5 && uMethod > 0.5) {
              // 縁取りと光彩には、真の距離（A チャンネル）を使う
              float d = (t.a - 0.5) * ${RANGE.toFixed(1)};
              float glow = exp(min(d, 0.0) * 1.2) * step(d, 0.0) * smoothstep(-3.0, -2.2, d);
              color += vec3(0.25, 0.84, 0.78) * glow * 0.8;
              float outline = clamp((d + 0.8) * pixels + 0.5, 0.0, 1.0) * (1.0 - alpha);
              color = mix(color, vec3(0.97, 0.71, 0.3), outline);
            }
            color = mix(color, vec3(0.93, 0.915, 0.89), alpha);
            gl_FragColor = vec4(pow(color, vec3(2.2)), 1.0);
            #include <colorspace_fragment>
          }
        `,
      });

    const frame = standard("#4a4641", { metalness: 0.4, roughness: 0.5 });
    const glyphPlane = new PlaneGeometry(GLYPH_SIZE, GLYPH_SIZE);
    const panel = new BoxGeometry(
      GLYPH_SIZE + 0.14,
      GLYPH_SIZE * 2 + 0.14,
      0.1
    );
    const centerY = GLYPH_SIZE + 0.07;
    for (const [method, { title, short }] of METHODS.entries()) {
      const x = (method - 1) * PANEL_SPACING;
      const back = new Mesh(panel, frame);
      back.position.set(x, centerY, 0);
      back.castShadow = true;
      scene.add(back);
      for (const cell of GLYPHS.keys()) {
        const plane = new Mesh(glyphPlane, glyphMaterial(method, cell));
        plane.position.set(x, centerY + (0.5 - cell) * GLYPH_SIZE, 0.052);
        scene.add(plane);
      }
      const label = context.label(title, { size: "md", short });
      label.position.set(x, GLYPH_SIZE * 2 + 0.42, 0);
      scene.add(label);
    }

    return {
      update() {
        const resolution = Number(params["resolution"]);
        if (resolution !== builtResolution) {
          textures.atlas.dispose();
          textures.bitmap.dispose();
          textures = buildTextures(resolution);
          builtResolution = resolution;
          uniforms.uAtlas.value = textures.atlas;
          uniforms.uBitmap.value = textures.bitmap;
          uniforms.uTexSize.value = textures.size;
        }
        uniforms.uRaw.value = params["raw"] === true ? 1 : 0;
        uniforms.uEffects.value = params["effects"] === true ? 1 : 0;
        context.readout(
          "テクスチャ",
          `${textures.size.x}×${textures.size.y} 画素`
        );
        context.readout("距離の範囲", `±${RANGE / 2} テクセル`);
        context.caption(describe(params));
      },
      dispose() {
        textures.atlas.dispose();
        textures.bitmap.dispose();
      },
    };
  },
};
