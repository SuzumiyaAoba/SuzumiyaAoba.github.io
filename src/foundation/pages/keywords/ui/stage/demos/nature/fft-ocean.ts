import {
  DataTexture,
  DataUtils,
  HalfFloatType,
  LinearFilter,
  Mesh,
  MeshBasicMaterial,
  RepeatWrapping,
  RGBAFormat,
  Shape,
  ShapeGeometry,
  Vector3,
} from "three";
import { clamp, palette, rng, segments, TAU } from "../../kit";
import {
  createOcean,
  peakWavelength,
  waveSpectrum,
  windLength,
} from "../../ocean";
import type { DemoContext, DemoModule, DemoParams } from "../../types";
import { hudCanvas } from "../../widgets";
import { waterBlock } from "../../water";

/** 1 タイルの格子の数と、一辺の長さ（m）。 */
const CELLS = 128;
const TILE = 128;
/** 画面に出す海の一辺と深さ（場面の単位）。 */
const WIDTH = 13;
const DEPTH = 2.2;
/** 水面の面積がもとのこの割合より縮んだ所に、泡が出る。 */
const FOAM_START = 0.74;
const FOAM_GAIN = 5.5;
const FOAM_SECONDS = 3;

const describe = (params: DemoParams) => {
  const peak = peakWavelength(Number(params["wind"]));
  if (params["tiles"] !== "1") {
    return "同じタイルを並べた海。端どうしがつながるので波は途切れない。枚数が多いと、くり返しの模様が目につく。";
  }
  if (Number(params["choppy"]) === 0) {
    return "横のずれを加えないと、山も谷も同じ丸さになる。水面が縮まないので、泡も出ない。";
  }
  if (peak > TILE) {
    return `この風でいちばん強い波の長さは ${Math.round(peak)} m。1 辺 ${TILE} m のタイルに入らない分だけ、実際の海より波が低くなる。`;
  }
  return "風速と風向きから、波の長さと向きごとの強さが決まる。約 8,000 本の波を、逆 FFT で一度に足し合わせている。";
};

const FIGURE_RADIUS = 134;
/** 図の中心と、いちばん外側の円が表す波の長さ（m）。 */
const LONGEST = 512;
const SHORTEST = 2;
const OCTAVES = Math.log2(LONGEST / SHORTEST);

/** 波の長さ・向きごとの強さを、中心ほど長い波になる円の図に描く。 */
function spectrumFigure(context: DemoContext) {
  const { canvas, paint } = hudCanvas(context, {
    title: "波のスペクトル（中心ほど長い波）",
    height: 300,
  });
  const centerX = canvas.width / 2;
  const centerY = canvas.height / 2;

  /** 図の 1 点の明るさ。短い波ほど弱い分（k⁴）は補って見せる。 */
  const brightness = (
    x: number,
    y: number,
    wind: number,
    direction: number
  ) => {
    const radius = Math.hypot(x, y) / FIGURE_RADIUS;
    if (radius > 1 || radius < 1e-3) {
      return 0;
    }
    const k = (TAU / LONGEST) * 2 ** (OCTAVES * radius);
    const angle = Math.atan2(y, x);
    const strength = waveSpectrum(
      k * Math.cos(angle),
      k * Math.sin(angle),
      wind,
      direction
    );
    return clamp((strength * k ** 4) / 2.6e-3);
  };
  const drawRing = (wavelength: number, dashed: boolean) => {
    if (!paint) {
      return;
    }
    const radius = (Math.log2(LONGEST / wavelength) / OCTAVES) * FIGURE_RADIUS;
    paint.setLineDash(dashed ? [7, 6] : []);
    paint.beginPath();
    paint.arc(centerX, centerY, radius, 0, TAU);
    paint.stroke();
    // 小さな円は中に文字が入らないので、下に添える
    const labelY = dashed ? centerY + radius + 24 : centerY - radius + 22;
    paint.fillText(`${wavelength} m`, centerX, labelY);
  };
  return (wind: number, direction: number) => {
    if (!paint) {
      return;
    }
    const image = paint.createImageData(canvas.width, canvas.height);
    for (let index = 0; index < canvas.width * canvas.height; index++) {
      const x = (index % canvas.width) - centerX;
      const y = Math.floor(index / canvas.width) - centerY;
      const value = brightness(x, y, wind, direction);
      image.data[index * 4] = 90;
      image.data[index * 4 + 1] = 169;
      image.data[index * 4 + 2] = 255;
      image.data[index * 4 + 3] = value * 235;
    }
    paint.putImageData(image, 0, 0);
    paint.font = "20px system-ui, sans-serif";
    paint.textAlign = "center";
    paint.fillStyle = "#e9e5df";
    paint.strokeStyle = "rgb(233 229 223 / 0.35)";
    paint.lineWidth = 2;
    drawRing(SHORTEST, false);
    drawRing(16, false);
    paint.strokeStyle = palette.amber;
    drawRing(TILE, true);
  };
}

/** 上から見た、+x を向く平たい矢印。 */
function windArrow() {
  const outline = new Shape();
  outline.moveTo(-1, -0.09);
  outline.lineTo(0.45, -0.09);
  outline.lineTo(0.45, -0.32);
  outline.lineTo(1, 0);
  outline.lineTo(0.45, 0.32);
  outline.lineTo(0.45, 0.09);
  outline.lineTo(-1, 0.09);
  const geometry = new ShapeGeometry(outline);
  geometry.rotateX(-Math.PI / 2);
  return new Mesh(geometry, new MeshBasicMaterial({ color: palette.ink }));
}

export const demo: DemoModule = {
  alt: "風の強さと向きから決まる波のスペクトルをもとに、約 8,000 本の波を逆フーリエ変換で足し合わせ、1 辺 128 m の海面を作るデモ。海は四角く切り取られ、波頭には白い泡が出ている。添えた図は、波の長さと向きごとの強さを表す。端どうしがつながっているので、同じ海面を 2×2 枚、3×3 枚と並べても、継ぎ目で波は途切れない。",
  camera: { position: [9.2, 10.2, 16], target: [0.6, 0.35, 0.4], fov: 36 },
  controls: [
    {
      type: "range",
      key: "wind",
      label: "風速",
      min: 3,
      max: 18,
      step: 0.5,
      value: 11,
      format: (value) => `${value} m/s`,
    },
    {
      type: "range",
      key: "direction",
      label: "風向き",
      min: 0,
      max: 360,
      step: 5,
      value: 30,
      format: (value) => `${value}°`,
    },
    {
      type: "range",
      key: "choppy",
      label: "横のずれ",
      min: 0,
      max: 2,
      step: 0.05,
      value: 1.3,
      format: (value) => `${value.toFixed(2)} 倍`,
      hint: "波頭を尖らせる強さ。1 倍で、水の粒が円を描く幅になります。",
    },
    {
      type: "select",
      key: "tiles",
      label: "並べる枚数",
      value: "1",
      options: [
        { value: "1", label: "1 枚" },
        { value: "2", label: "2×2 枚" },
        { value: "3", label: "3×3 枚" },
      ],
    },
    { type: "toggle", key: "seams", label: "継ぎ目を表示", value: true },
  ],
  legend: [
    {
      color: palette.amber,
      label: "1 辺 128 m のタイルのふち",
      when: [{ key: "seams", is: [true] }],
    },
  ],
  setup(context) {
    const { scene, params } = context;
    const ocean = createOcean({ cells: CELLS, size: TILE, random: rng(12) });
    const pixels = new Uint16Array(CELLS * CELLS * 4);
    const foam = new Float32Array(CELLS * CELLS);
    const surface = context.track(
      new DataTexture(pixels, CELLS, CELLS, RGBAFormat, HalfFloatType)
    );
    surface.wrapS = RepeatWrapping;
    surface.wrapT = RepeatWrapping;
    surface.minFilter = LinearFilter;
    surface.magFilter = LinearFilter;
    const tiles = { value: 1 };
    const scale = { value: WIDTH / TILE };
    const sea = waterBlock(context, {
      shape: {
        uniforms: { uSea: { value: surface }, uTiles: tiles, uScale: scale },
        glsl: /* glsl */ `
          uniform sampler2D uSea; // 横のずれ x・高さ・横のずれ z（m）と、泡の量
          uniform float uTiles;
          uniform float uScale;   // 1 m が、場面の何単位か
          vec2 seaUv(vec2 rest) {
            return (rest / ${WIDTH.toFixed(1)} + 0.5) * uTiles + ${(0.5 / CELLS).toFixed(6)};
          }
          vec3 seaOffset(vec2 rest) { return texture2D(uSea, seaUv(rest)).xyz * uScale; }
          vec3 seaNormal(vec2 rest, out float foam) {
            float e = ${(TILE / CELLS).toFixed(2)} * uScale;
            vec3 alongX = vec3(2.0 * e, 0.0, 0.0)
              + seaOffset(rest + vec2(e, 0.0)) - seaOffset(rest - vec2(e, 0.0));
            vec3 alongZ = vec3(0.0, 0.0, 2.0 * e)
              + seaOffset(rest + vec2(0.0, e)) - seaOffset(rest - vec2(0.0, e));
            foam = texture2D(uSea, seaUv(rest)).a;
            return normalize(cross(alongZ, alongX));
          }
        `,
      },
      width: WIDTH,
      length: WIDTH,
      depth: DEPTH,
      level: DEPTH,
      segments: 384,
      look: {
        absorption: [1.5, 0.62, 0.42],
        scatter: "#0f6480",
        turbidity: 2.4,
        ripple: 0.8,
        crest: 0.22,
        grain: 3,
      },
    });
    const drawSpectrum = spectrumFigure(context);

    const seams = segments([], palette.amber, { width: 2 });
    const wind = windArrow();
    wind.scale.setScalar(1.5);
    wind.position.set(-WIDTH / 2 + 0.4, DEPTH + 1.5, -WIDTH / 2 + 2.6);
    sea.overlay.add(seams, wind);
    const windLabel = context.label("風", { tone: "strong" });
    windLabel.position.copy(wind.position).add(new Vector3(0, 1.25, 0));
    scene.add(windLabel);

    const applyWind = () => {
      const direction = (Number(params["direction"]) * Math.PI) / 180;
      const speed = Number(params["wind"]);
      ocean.setWind(speed, direction);
      drawSpectrum(speed, direction);
      wind.rotation.y = -direction;
    };
    const applyTiles = () => {
      tiles.value = Number(params["tiles"]);
      scale.value = WIDTH / (TILE * tiles.value);
      sea.uniforms.uGrain.value = 3 * tiles.value;
    };

    /** 縮んだ所に泡を足し、古い泡を薄める。 */
    const updateFoam = (dt: number) => {
      const fade = Math.exp(-dt / FOAM_SECONDS);
      for (const [index, old] of foam.entries()) {
        const ratio = ocean.areaRatio(index % CELLS, Math.floor(index / CELLS));
        foam[index] = Math.max(
          old * fade,
          clamp((FOAM_START - ratio) * FOAM_GAIN)
        );
      }
    };
    const uploadSurface = () => {
      for (const [index, whiteness] of foam.entries()) {
        const at = index * 4;
        pixels[at] = DataUtils.toHalfFloat(ocean.shiftX[index] ?? 0);
        pixels[at + 1] = DataUtils.toHalfFloat(ocean.height[index] ?? 0);
        pixels[at + 2] = DataUtils.toHalfFloat(ocean.shiftZ[index] ?? 0);
        pixels[at + 3] = DataUtils.toHalfFloat(whiteness);
      }
      surface.needsUpdate = true;
    };
    let time = 0;
    const advance = (dt: number) => {
      time += dt;
      ocean.evolve(time, Number(params["choppy"]));
      updateFoam(dt);
    };

    /** 海の端から (x, z) m の所の水面を、場面の座標で返す。 */
    const surfacePoint = (x: number, z: number) =>
      new Vector3(
        x * scale.value - WIDTH / 2,
        DEPTH + ocean.surfaceHeight(x, z) * scale.value + 0.01,
        z * scale.value - WIDTH / 2
      );
    /** タイルのふちを、波の上に描く。 */
    const drawSeams = () => {
      const points: Vector3[] = [];
      const whole = TILE * tiles.value;
      const step = 2 * tiles.value;
      for (let edge = 0; edge <= whole; edge += TILE) {
        for (let at = 0; at < whole; at += step) {
          points.push(
            surfacePoint(edge, at),
            surfacePoint(edge, at + step),
            surfacePoint(at, edge),
            surfacePoint(at + step, edge)
          );
        }
      }
      seams.setPoints(points);
    };
    /** 有義波高：高い方から 3 分の 1 の波の平均。高さのばらつき（標準偏差）の約 4 倍になる。 */
    const significantHeight = () => {
      let sum = 0;
      for (const value of ocean.height) {
        sum += value * value;
      }
      return 4 * Math.sqrt(sum / ocean.height.length);
    };

    /** 少し前の時刻から計算し直し、いまの設定に合った泡の広がりにする。 */
    const settle = () => {
      foam.fill(0);
      time -= 2;
      for (let step = 0; step < 16; step++) {
        advance(1 / 8);
      }
    };
    time = 8;
    applyWind();
    applyTiles();
    settle();

    return {
      change(key) {
        if (key === "tiles") {
          applyTiles();
          return;
        }
        if (key === "seams") {
          return;
        }
        if (key !== "choppy") {
          applyWind();
        }
        settle();
      },
      update({ dt }) {
        advance(dt);
        uploadSurface();
        sea.advance(dt);
        seams.visible = params["seams"] === true;
        if (seams.visible) {
          drawSeams();
        }
        const speed = Number(params["wind"]);
        context.readout("有義波高", `${significantHeight().toFixed(1)} m`);
        context.readout(
          "いちばん強い波の長さ",
          `${Math.round(peakWavelength(speed))} m`
        );
        context.readout(
          "長さの目安 L = V²/g",
          `${windLength(speed).toFixed(1)} m`
        );
        context.caption(describe(params));
      },
    };
  },
};
