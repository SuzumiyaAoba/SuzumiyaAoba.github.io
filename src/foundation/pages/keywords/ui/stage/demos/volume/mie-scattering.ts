import { Color } from "three";
import { atmosphereSky, sunlightColor } from "../../atmosphere";
import { palette } from "../../kit";
import { landscape } from "../../landscape";
import type { DemoModule, DemoParams } from "../../types";

const DEGREE = Math.PI / 180;
/** 緑の光（550 nm）が 1 km で弱まる割合。空気の分子と、量 1 のときの微粒子。 */
const MOLECULES = 0.0135;
const PARTICLES = 0.0231;
/** 黒い物と空の明るさの差が 2% になる距離を視程とする（コシュミーダーの式）。 */
const VISIBILITY = 3.912;

const describe = (params: DemoParams) => {
  const haze = Number(params["haze"]);
  const g = Number(params["g"]);
  if (haze < 0.3) {
    return params["rayleigh"] === true
      ? "微粒子がないと、空気の分子による散乱だけになる。太陽の周りに光の輪はなく、遠い山は青くかすむ。"
      : "空気の分子も微粒子もない状態。光を散らすものがないので空は黒く、遠い山もかすまない。";
  }
  if (params["rayleigh"] !== true) {
    return "微粒子による散乱だけの空。色ごとの差がほとんどないので、青みのない白から灰色の空になる。";
  }
  if (g < 0.2) {
    return "散乱の向きの偏りをなくした状態。太陽の周りの光の輪が消え、空全体が同じように白くかすむ。";
  }
  if (haze >= 8) {
    return "微粒子が多いと、太陽の周りから地平線まで白く光り、10 km ほど先の山もかすみに溶け込む。";
  }
  if (g >= 0.9) {
    return "光の進む向きへの偏りが強いと、明るい部分が太陽のすぐ近くに集まり、輪の外側は暗くなる。";
  }
  if (Number(params["elevation"]) <= 5) {
    return "太陽が低いと、光は空気の中を長く通って青を失う。微粒子はその光を散乱するので、光の輪も橙に染まる。";
  }
  return "微粒子は光の進む向きに強く散乱するので、太陽の近くほど明るい。色をほとんど選ばないため、光もかすみも白っぽい。";
};

export const demo: DemoModule = {
  alt: "空気中のちりや水滴のような、光の波長と同じくらいの大きさの粒子による散乱（ミー散乱）のデモ。逆光の山並みの上に太陽があり、粒子が増えると、太陽の周りに白く明るい光の輪が広がり、遠くの山が白くかすむ。色による違いが小さく、光の進む向きに強く散乱する。",
  camera: {
    position: [0, 1.35, 0],
    target: [0, 1.95, -10],
    fov: 44,
    orbit: false,
  },
  studio: false,
  controls: [
    {
      type: "range",
      key: "haze",
      label: "微粒子の量（かすみ）",
      min: 0,
      max: 12,
      step: 0.1,
      value: 2,
    },
    {
      type: "range",
      key: "g",
      label: "前方散乱の強さ g",
      min: 0,
      max: 0.95,
      step: 0.01,
      value: 0.8,
    },
    {
      type: "range",
      key: "elevation",
      label: "太陽の高さ",
      min: 1,
      max: 45,
      step: 0.5,
      value: 14,
      format: (value) => `${value}°`,
    },
    {
      type: "toggle",
      key: "rayleigh",
      label: "レイリー散乱（青空）も含める",
      value: true,
    },
  ],
  legend: [
    { color: palette.ink, label: "ミー散乱：白っぽく、太陽の近くで明るい" },
    { color: palette.sky, label: "レイリー散乱：青く、空全体に広がる" },
  ],
  setup(context) {
    const { scene, camera, params, renderer } = context;
    const land = landscape(context, {
      offset: [11.3, 5.8],
      relief: [0.42, 0.07],
      peaks: [
        { x: 2.6, z: -7.5, height: 0.8, radius: 2.4 },
        { x: -7, z: -24, height: 1.4, radius: 6 },
      ],
    });
    const { uniforms } = atmosphereSky(context, land);
    context.setRender(() => {
      land.prepare();
      renderer.render(scene, camera);
    });
    const clearSky = new Color(0.32, 0.46, 0.72);
    const hazeSky = new Color(0.75, 0.72, 0.66);

    return {
      update() {
        const haze = Number(params["haze"]);
        const elevation = Number(params["elevation"]) * DEGREE;
        const rayleigh = params["rayleigh"] === true ? 1 : 0;
        uniforms.uSun.value
          .set(
            -0.16 * Math.cos(elevation),
            Math.sin(elevation),
            -Math.cos(elevation)
          )
          .normalize();
        uniforms.uMieScale.value = haze;
        uniforms.uRayleighScale.value = rayleigh;
        uniforms.uG.value = Number(params["g"]);
        // 山に当たる光。空からの光は、青空とかすみの色を混ぜて近似する
        sunlightColor(
          uniforms.uSun.value,
          rayleigh,
          haze,
          uniforms.uSunLight.value
        ).multiplyScalar(4);
        const airy = 1 - Math.exp(-rayleigh - haze * 0.4);
        uniforms.uSkyLight.value
          .copy(clearSky)
          .lerp(hazeSky, rayleigh === 0 ? 1 : Math.min(1, haze / 10))
          .multiplyScalar(airy * (0.35 + Math.sin(elevation)));
        const extinction = MOLECULES * rayleigh + PARTICLES * haze;
        context.readout(
          "見通せる距離（視程）",
          extinction > 0
            ? `約 ${Math.round(VISIBILITY / extinction)} km`
            : "かすみなし"
        );
        context.caption(describe(params));
      },
    };
  },
};
