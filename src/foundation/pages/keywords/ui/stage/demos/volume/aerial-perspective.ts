import { ShaderMaterial, Vector3 } from "three";
import { glslHash, glslPerlin } from "../../glsl";
import { palette } from "../../kit";
import { glslLandscape, glslViewRay, landscape } from "../../landscape";
import { fullscreenPass, fullscreenVertex } from "../../post";
import type { DemoModule, DemoParams } from "../../types";

/** 濃さ 1 倍のときに 1 km で弱まる割合（赤・緑・青）。空気の分子と、少しのちり。 */
const EXTINCTION = [0.0138, 0.0215, 0.0411] as const;
const AVERAGE = (EXTINCTION[0] + EXTINCTION[1] + EXTINCTION[2]) / 3;

/** 距離を示す 3 つの山。単位は km。 */
const PEAKS = [
  { name: "手前の山", x: -1.55, z: -4.4, height: 0.75, radius: 1.7, top: 1.52 },
  { name: "中ほどの山", x: 4.3, z: -13.5, height: 1.7, radius: 4.2, top: 3 },
  { name: "奥の山", x: -5.2, z: -34, height: 2.6, radius: 8, top: 5.8 },
] as const;

const times = {
  day: {
    zenith: [0.08, 0.22, 0.62],
    horizon: [0.46, 0.62, 0.8],
    glow: [0.5, 0.45, 0.35],
    sunLight: [4.6, 4.1, 3.4],
    skyLight: [0.5, 0.72, 1.1],
    sunDirection: [-0.72, 0.52, 0.3],
  },
  dusk: {
    zenith: [0.07, 0.11, 0.27],
    horizon: [0.62, 0.36, 0.3],
    glow: [1.7, 0.72, 0.2],
    sunLight: [3.4, 1.4, 0.5],
    skyLight: [0.42, 0.4, 0.55],
    sunDirection: [0.3, 0.12, -1],
  },
} as const;
type TimeKey = keyof typeof times;
const isTime = (value: unknown): value is TimeKey =>
  typeof value === "string" && Object.hasOwn(times, value);

const describe = (params: DemoParams) => {
  const density = Number(params["density"]);
  if (params["enabled"] !== true) {
    return "空気の効果を切った状態。30 km 以上先の山も手前の山と同じ濃さで描かれ、どちらが遠いかを色から判断できない。";
  }
  if (params["chromatic"] !== true) {
    return "全色を同じ割合で散乱させた状態。遠い山は青くならず、霧の中のように白っぽくかすむ。";
  }
  if (density >= 3.5) {
    return "空気が濃いと、数 km 先の山も空の色に溶け込む。奥の山は見えなくなり、見渡せる範囲が狭くなる。";
  }
  if (density <= 0.5) {
    return "空気が薄いと、奥の山まで元の色に近いまま届く。距離の違いが色に表れにくくなる。";
  }
  if (params["time"] === "dusk") {
    return "太陽の方向では空気が橙に光り、遠い山ほどその色に近づく。太陽から離れた側の山は、青みがかった色にかすむ。";
  }
  return "遠い山の光は空気の中で弱まり、代わりに空気が散乱した光が加わる。青い光ほど散乱しやすいので、遠い山は青くかすむ。";
};

/** 視線方向の空の色。空の描画と、遠景に混ぜる空気の色で共有する。 */
const skyGlsl = /* glsl */ `
  uniform vec3 uZenith;
  uniform vec3 uHorizon;
  uniform vec3 uGlow;
  uniform vec3 uSunDirection;
  vec3 skyColor(vec3 ray) {
    float up = max(ray.y, 0.0);
    vec3 color = mix(uHorizon, uZenith, 1.0 - exp(-up * 4.5));
    float toward = max(dot(ray, uSunDirection), 0.0);
    return color + uGlow * (pow(toward, 7.0) * 0.22 + pow(toward, 60.0) * 0.55);
  }
`;

export const demo: DemoModule = {
  alt: "奥へ 30 km 以上続く山並みで、遠くの山ほど空気の色に近づく空気遠近法のデモ。山から届く光は空気の中を長く通るほど弱まり、代わりに空気が散乱した光が加わる。青い光ほど強く散乱するので、遠くの山は青くかすむ。効果を切ると、奥の山も手前と同じ濃さになる。",
  camera: {
    position: [0, 1.35, 0],
    target: [0, 0.98, -10],
    fov: 34,
    orbit: false,
  },
  studio: false,
  controls: [
    { type: "toggle", key: "enabled", label: "空気遠近法", value: true },
    {
      type: "range",
      key: "density",
      label: "空気の濃さ（倍率）",
      min: 0,
      max: 8,
      step: 0.1,
      value: 1,
    },
    {
      type: "toggle",
      key: "chromatic",
      label: "色ごとに散乱を変える（遠くが青くなる）",
      value: true,
    },
    {
      type: "select",
      key: "time",
      label: "時間帯",
      value: "day",
      options: [
        { value: "day", label: "昼" },
        { value: "dusk", label: "夕方" },
      ],
    },
  ],
  legend: [{ color: palette.sky, label: "遠い山ほど空の色に近づく" }],
  setup(context) {
    const { params, renderer } = context;
    const land = landscape(context, {
      offset: [3.7, 1.2],
      relief: [0.5, 0.11],
      peaks: PEAKS,
    });
    const uniforms = {
      ...land.view,
      uLandscape: { value: land.texture },
      uZenith: { value: new Vector3() },
      uHorizon: { value: new Vector3() },
      uGlow: { value: new Vector3() },
      uSunDirection: { value: new Vector3() },
      uSunLight: { value: new Vector3() },
      uSkyLight: { value: new Vector3() },
      uExtinction: { value: new Vector3() },
    };
    const composite = fullscreenPass(
      context,
      new ShaderMaterial({
        uniforms,
        depthTest: false,
        depthWrite: false,
        vertexShader: fullscreenVertex,
        fragmentShader: /* glsl */ `
          ${glslHash}
          ${glslPerlin}
          ${glslViewRay}
          ${glslLandscape}
          ${skyGlsl}
          uniform sampler2D uLandscape;
          uniform vec3 uSunLight;
          uniform vec3 uSkyLight;
          uniform vec3 uExtinction;
          varying vec2 vUv;
          const int SAMPLES = ${land.samplesPerAxis};
          void main() {
            vec3 ray = viewRay(vUv);
            vec3 air = skyColor(ray);
            float disc = smoothstep(0.99985, 0.99993, dot(ray, uSunDirection));
            vec3 sum = vec3(0.0);
            ivec2 corner = ivec2(gl_FragCoord.xy) * SAMPLES;
            for (int j = 0; j < SAMPLES; j++) {
              for (int i = 0; i < SAMPLES; i++) {
                vec4 land = texelFetch(uLandscape, corner + ivec2(i, j), 0);
                if (land.a <= 0.0) {
                  sum += air + uGlow * disc * 6.0;
                  continue;
                }
                vec3 p = uCameraWorld[3].xyz + ray * land.a;
                vec3 color = landscapeColor(p, land.xyz, land.a, uSunDirection, uSunLight, uSkyLight);
                // 届く光を弱め、その分だけ空気の色を加える
                vec3 transmittance = exp(-uExtinction * land.a);
                sum += color * transmittance + air * (1.0 - transmittance);
              }
            }
            gl_FragColor = vec4(sum / float(SAMPLES * SAMPLES), 1.0);
            #include <tonemapping_fragment>
            #include <colorspace_fragment>
          }
        `,
      })
    );
    context.setRender(() => {
      land.prepare();
      composite.render(renderer, null);
    });
    for (const { name, x, z, top } of PEAKS) {
      const distance = Math.hypot(x, z);
      const label = context.label(`${name} ${distance.toFixed(1)} km`, {
        size: "md",
        short: `${Math.round(distance)} km`,
      });
      label.position.set(x, top, z);
      context.scene.add(label);
    }

    return {
      update() {
        const time: TimeKey = isTime(params["time"]) ? params["time"] : "day";
        const preset = times[time];
        uniforms.uZenith.value.fromArray(preset.zenith);
        uniforms.uHorizon.value.fromArray(preset.horizon);
        uniforms.uGlow.value.fromArray(preset.glow);
        uniforms.uSunLight.value.fromArray(preset.sunLight);
        uniforms.uSkyLight.value.fromArray(preset.skyLight);
        uniforms.uSunDirection.value.fromArray(preset.sunDirection).normalize();
        const density =
          params["enabled"] === true ? Number(params["density"]) : 0;
        const extinction = EXTINCTION.map(
          (value) => density * (params["chromatic"] === true ? value : AVERAGE)
        );
        uniforms.uExtinction.value.fromArray(extinction);
        for (const { name, x, z } of PEAKS) {
          const distance = Math.hypot(x, z);
          const arriving = extinction.map((value) =>
            Math.round(Math.exp(-value * distance) * 100)
          );
          context.readout(
            `${name}の光が届く割合（R/G/B）`,
            `${arriving.join(" / ")}%`
          );
        }
        context.caption(describe(params));
      },
    };
  },
};
