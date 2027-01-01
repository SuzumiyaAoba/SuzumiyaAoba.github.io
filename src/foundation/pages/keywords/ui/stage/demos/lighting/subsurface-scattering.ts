import {
  AdditiveBlending,
  Color,
  Sprite,
  SpriteMaterial,
  Vector3,
} from "three";
import { glowSprite, palette } from "../../kit";
import { glslSdf, raymarchWorld } from "../../raymarch";
import type { DemoModule } from "../../types";

const FLAME = new Vector3(1.25, 1.62, 0);

const presets = {
  wax: {
    albedo: [0.93, 0.86, 0.72],
    scatter: [1, 0.62, 0.3],
    sigma: [1.6, 2.8, 5],
    label: "蝋",
    glow: "黄色く",
  },
  skin: {
    albedo: [0.85, 0.6, 0.5],
    scatter: [1, 0.28, 0.16],
    sigma: [1.4, 5.5, 8],
    label: "肌",
    glow: "赤く",
  },
  jade: {
    albedo: [0.45, 0.72, 0.55],
    scatter: [0.35, 1, 0.55],
    sigma: [5, 1.6, 3.4],
    label: "翡翠",
    glow: "緑に",
  },
} as const;
type PresetKey = keyof typeof presets;
const isPreset = (value: unknown): value is PresetKey =>
  typeof value === "string" && Object.hasOwn(presets, value);

const modes = { none: 0, wrap: 1, transmit: 2, both: 3 } as const;
type Mode = keyof typeof modes;
const isMode = (value: unknown): value is Mode =>
  typeof value === "string" && Object.hasOwn(modes, value);

const describe = (mode: Mode, glow: string) => {
  if (mode === "none") {
    return "表面で反射する光だけの状態。後ろから光が当たっても、手前を向いた面は暗いまま。";
  }
  return mode === "wrap"
    ? "ラップ照明は、影の境目の先まで光を回り込ませ、そこに散乱の色を足す近似。裏からの透けは出ない。"
    : `物体の中を光源のほうへたどって厚みを測り、厚いほど光を弱める。薄い耳は${glow}透け、胴体は暗い。`;
};

export const demo: DemoModule = {
  alt: "光が物体の内部に入り込んで散らばってから出てくる表面下散乱のデモ。うさぎの置物の耳のような薄い部分は、後ろから光が当たると素材の色（肌なら赤、翡翠なら緑）に透けて光り、厚い胴体はほとんど透けない。ろうそくは炎の光が蝋の中を通って上のほうがぼんやり光る。物体の中を光の方向へたどって厚みを測り、厚いほど光を弱めている。",
  camera: { position: [0.2, 1.7, 5.4], target: [0.1, 0.9, 0] },
  studio: { floor: false },
  bloom: { strength: 0.35, radius: 0.5, threshold: 0.9 },
  controls: [
    {
      type: "select",
      key: "mode",
      label: "表現",
      value: "both",
      options: [
        { value: "none", label: "表面の反射のみ" },
        { value: "wrap", label: "ラップ照明" },
        { value: "transmit", label: "厚みで透過" },
        { value: "both", label: "両方" },
      ],
    },
    {
      type: "select",
      key: "preset",
      label: "うさぎの素材",
      value: "skin",
      options: [
        { value: "skin", label: "肌" },
        { value: "wax", label: "蝋" },
        { value: "jade", label: "翡翠" },
      ],
    },
    { type: "toggle", key: "orbit", label: "後ろの光を動かす", value: true },
    {
      type: "range",
      key: "density",
      label: "内部の濃さ",
      min: 0.3,
      max: 3,
      step: 0.05,
      value: 1,
      hint: "大きいほど光が内部で弱まり、薄い部分しか透けなくなります。",
    },
  ],
  legend: [{ color: palette.amber, label: "後ろからの光" }],
  setup(context) {
    const { scene, params } = context;
    const uniforms = {
      uTime: { value: 0 },
      uBackLight: { value: new Vector3(-1, 1.4, -1.6) },
      uFlame: { value: FLAME.clone() },
      uMode: { value: 3 },
      uDensity: { value: 1 },
      uAlbedo: { value: new Vector3() },
      uScatter: { value: new Vector3() },
      uSigma: { value: new Vector3() },
    };
    raymarchWorld(context, {
      uniforms,
      localLight: true,
      stageLight: 0.3,
      stepScale: 0.85,
      steps: 160,
      functions: /* glsl */ `
        ${glslSdf}
        const vec3 BUNNY = vec3(-0.95, 0.0, 0.0);
        const vec3 CANDLE = vec3(${FLAME.x.toFixed(2)}, 0.0, 0.0);
        float sdEllipsoid(vec3 p, vec3 r) {
          float k0 = length(p / r);
          float k1 = length(p / (r * r));
          return k0 * (k0 - 1.0) / k1;
        }
        float bunny(vec3 b) {
          vec3 m = vec3(abs(b.x), b.yz);
          float body = sdEllipsoid(b - vec3(0.0, 0.52, -0.04), vec3(0.5, 0.52, 0.46));
          float head = sdEllipsoid(b - vec3(0.0, 1.17, 0.08), vec3(0.34, 0.31, 0.32));
          float muzzle = sdEllipsoid(m - vec3(0.06, 1.09, 0.35), vec3(0.1, 0.085, 0.08));
          float feet = sdEllipsoid(m - vec3(0.24, 0.1, 0.36), vec3(0.15, 0.1, 0.24));
          vec3 e = vec3(m.x - 0.15, b.y - 1.38, b.z);
          e.xy = rot2(-0.26) * e.xy;
          float ear = sdEllipsoid(e - vec3(0.0, 0.36, 0.0), vec3(0.1, 0.42, 0.038));
          float d = smin(body, head, 0.18);
          d = smin(d, muzzle, 0.05);
          d = smin(d, feet, 0.06);
          return smin(d, ear, 0.07);
        }
        // id: 0 = うさぎ, 1 = ろうそく, 2 = 芯
        float scene(vec3 p, out float id) {
          float figure = bunny(p - BUNNY);
          vec3 c = p - CANDLE;
          float candle = sdCappedCylinder(c - vec3(0.0, 0.7, 0.0), 0.7, 0.34) - 0.02;
          candle = smax(candle, -sdSphere(c - vec3(0.0, 1.62, 0.0), 0.3), 0.06);
          float wick = sdCapsule(c, vec3(0.0, 1.35, 0.0), vec3(0.0, 1.5, 0.0), 0.018);
          float d = min(figure, min(candle, wick));
          id = d == figure ? 0.0 : d == candle ? 1.0 : 2.0;
          return d;
        }
        float map(vec3 p) { float id; return scene(p, id); }
        vec4 surface(vec3 p, vec3 n) {
          float id;
          scene(p, id);
          if (id < 0.5) {
            vec3 b = p - BUNNY;
            float eye = length(vec3(abs(b.x), b.yz) - vec3(0.17, 1.21, 0.35));
            return vec4(mix(vec3(0.06, 0.05, 0.05), uAlbedo, smoothstep(0.036, 0.042, eye)), 0.45);
          }
          if (id < 1.5) return vec4(0.93, 0.86, 0.72, 0.5);
          return vec4(0.05, 0.04, 0.03, 0.9);
        }
        // 光の方向へ物体の内部をたどり、外に出るまでの長さ（厚み）を測る
        float thickness(vec3 p, vec3 dir) {
          float t = 0.02;
          for (int i = 0; i < 28; i++) {
            float d = map(p + dir * t);
            if (d > 0.0) break;
            t += max(-d, 0.015);
          }
          return t;
        }
        vec3 pointLight(
          vec3 p, vec3 n, vec3 base, vec3 lightPosition, vec3 lightColor,
          vec3 scatter, vec3 sigma, bool isTranslucent
        ) {
          vec3 toLight = lightPosition - p;
          float squared = dot(toLight, toLight);
          vec3 l = toLight / sqrt(squared);
          vec3 received = lightColor / (squared + 0.15);
          float nl = dot(n, l);
          float direct = max(nl, 0.0);
          // 表面で反射する光。物体に遮られた所には届かない
          float shadow = direct > 0.0 ? pointShadow(p + n * 0.012, lightPosition) : 0.0;
          vec3 result = base * direct * shadow;
          if (!isTranslucent) return result * received;
          if (uMode > 0.5 && uMode != 2.0) {
            // ラップ照明：影の境目の先まで光を回り込ませ、そこに散乱の色を付ける
            float wrap = max((nl + 0.5) / 1.5, 0.0);
            result += scatter * base * max(wrap - direct, 0.0) * 0.8;
          }
          if (uMode > 1.5) {
            // 透過：光の方向の厚みで減衰させる。光源の向こう側から見たときに最も強い
            vec3 v = normalize(cameraPosition - p);
            float depth = thickness(p - n * 0.01, l);
            vec3 transmit = exp(-sigma * uDensity * depth * 4.0);
            float forward = pow(max(dot(-v, l), 0.0), 2.0) * 0.8 + 0.2;
            result += scatter * transmit * forward * (1.0 - direct) * 1.8;
          }
          return result * received;
        }
        vec3 localLight(vec3 p, vec3 n, vec3 base, bool onFloor) {
          float id;
          scene(p, id);
          bool isTranslucent = !onFloor && id < 1.5;
          vec3 scatter = id < 0.5 ? uScatter : vec3(1.0, 0.62, 0.3);
          vec3 sigma = id < 0.5 ? uSigma : vec3(1.6, 2.8, 5.0);
          return
            pointLight(p, n, base, uBackLight, vec3(1.0, 0.85, 0.65) * 3.0, scatter, sigma, isTranslucent) +
            pointLight(p, n, base, uFlame, vec3(1.0, 0.55, 0.2) * 0.9, scatter, sigma, isTranslucent);
        }
      `,
    });

    const makeGlow = (color: string, scale: number) => {
      const sprite = new Sprite(
        new SpriteMaterial({
          map: glowSprite(),
          color: new Color(color).multiplyScalar(2.5),
          blending: AdditiveBlending,
          depthWrite: false,
          transparent: true,
        })
      );
      sprite.scale.setScalar(scale);
      scene.add(sprite);
      return sprite;
    };
    const backGlow = makeGlow("#ffd9a0", 0.45);
    const flame = makeGlow("#ff9a3c", 0.28);
    flame.position.copy(FLAME).setY(FLAME.y - 0.02);
    let angle = 0.3;
    let time = 0;

    return {
      update({ dt }) {
        time += dt;
        if (params["orbit"] === true) {
          angle += dt * 0.5;
        }
        const mode: Mode = isMode(params["mode"]) ? params["mode"] : "both";
        const preset =
          presets[isPreset(params["preset"]) ? params["preset"] : "skin"];
        uniforms.uMode.value = modes[mode];
        uniforms.uDensity.value = Number(params["density"]);
        uniforms.uAlbedo.value.fromArray(preset.albedo);
        uniforms.uScatter.value.fromArray(preset.scatter);
        uniforms.uSigma.value.fromArray(preset.sigma);
        uniforms.uTime.value = time;
        // うさぎの後ろを回る光
        uniforms.uBackLight.value.set(
          -0.95 + Math.sin(angle) * 1.2,
          1.35,
          -1.1 - Math.cos(angle) * 0.4
        );
        backGlow.position.copy(uniforms.uBackLight.value);
        const flicker =
          1 + Math.sin(time * 17) * 0.05 + Math.sin(time * 7.3) * 0.04;
        flame.scale.set(0.2 * flicker, 0.34 * flicker, 1);
        context.readout("うさぎの素材", preset.label);
        context.caption(describe(mode, preset.glow));
      },
    };
  },
};
