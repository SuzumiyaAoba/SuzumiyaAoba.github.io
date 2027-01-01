import {
  AdditiveBlending,
  BoxGeometry,
  Color,
  EdgesGeometry,
  LineBasicMaterial,
  LineSegments,
  Mesh,
  ShaderMaterial,
  Sprite,
  SpriteMaterial,
  Vector3,
} from "three";
import { cloudNoise } from "../../cloud-noise";
import { glowSprite, marker, palette, pointCloud, polyline } from "../../kit";
import type { DemoModule, DemoParams } from "../../types";
import { hudGraph } from "../../widgets";

const HALF = new Vector3(2.5, 1.25, 1.6);
const CENTER = new Vector3(0, 1.75, 0);
const MAX_STEPS = 96;
/** 太陽の方向へ進む歩数と歩幅。 */
const SHADOW_STEPS = 6;
const SHADOW_STRIDE = 0.22;
/** 横から雲を貫く視線。雲の手前寄りを、左から右へ進む。 */
const PROBE_START = new Vector3(-3.35, CENTER.y - 0.22, 0.35);
const PROBE_LENGTH = HALF.x * 2;
const PROBE_FROM = CENTER.x - HALF.x;
/** これより透過率が下がったら、奥はもう見えないので打ち切る。 */
const CUTOFF = 0.01;

const describe = (params: DemoParams) => {
  const steps = Number(params["steps"]);
  if (steps <= 16) {
    return params["jitter"] === true
      ? "歩幅が粗いまま、読み始めの位置を画素ごとにずらした状態。縞の代わりに細かいざらつきが出る。"
      : "歩幅が粗く、どの画素も同じ深さで密度を読む。標本の間の変化を取りこぼし、雲に縞模様が出る。";
  }
  if (params["shadow"] !== true) {
    return "太陽の方向へ進まず、途中の雲にさえぎられる分を無視した状態。どこも同じ明るさになり、厚みが感じられない。";
  }
  if (Number(params["density"]) >= 2.4) {
    return "雲が濃いと、視線は少し進んだだけで透過率が 0 に近づき、残りの歩みは打ち切られる。奥の様子は見えない。";
  }
  return "視線を一定の歩幅で進み、各地点の密度から、散乱されて目に届く光と、奥の光がさえぎられる割合を積み重ねる。";
};

export const demo: DemoModule = {
  alt: "雲のような密度の場を、視線に沿って少しずつ進みながら描くボリュームレイマーチングのデモ。各地点で密度を調べ、太陽の方向へも短く進んで、途中の雲にさえぎられる光（自己影）を求める。雲を横から貫く 1 本の視線には、密度を調べた位置の点が並び、グラフがその密度と透過率を示す。歩数を減らすと縞模様が出る。",
  camera: { position: [1.2, 1.9, 10.5], target: [0.1, 1.32, 0], fov: 30 },
  studio: { background: "#2f4a70", floor: false },
  controls: [
    {
      type: "range",
      key: "steps",
      label: "視線方向の歩数",
      min: 6,
      max: MAX_STEPS,
      step: 1,
      value: 48,
    },
    {
      type: "toggle",
      key: "jitter",
      label: "開始位置を画素ごとにずらす",
      value: true,
      hint: "歩数が少ないときの縞模様を、細かいざらつきに変えます。",
    },
    { type: "toggle", key: "shadow", label: "太陽方向の自己影", value: true },
    {
      type: "range",
      key: "density",
      label: "雲の濃さ",
      min: 0.2,
      max: 3,
      step: 0.05,
      value: 1.2,
    },
    {
      type: "toggle",
      key: "probe",
      label: "横からの視線を表示",
      value: true,
    },
  ],
  legend: [
    { color: palette.amber, label: "太陽" },
    {
      color: palette.cyan,
      label: "横からの視線で密度を読んだ位置",
      when: [{ key: "probe", is: [true] }],
    },
  ],
  setup(context) {
    const { scene, params } = context;
    const noise = cloudNoise();
    context.track(noise.texture);
    const uniforms = {
      uNoise: { value: noise.texture },
      uDrift: { value: new Vector3() },
      uSteps: { value: 48 },
      uJitter: { value: 1 },
      uShadow: { value: 1 },
      uDensity: { value: 1.2 },
      uSun: { value: new Vector3(0.6, 0.6, -0.5).normalize() },
      uHalf: { value: HALF },
      uCenter: { value: CENTER },
    };
    /** シェーダーの density() と同じ計算。横からの視線の標本に使う。 */
    const densityAt = (x: number, y: number, z: number) => {
      const drift = uniforms.uDrift.value;
      const qx = (x - CENTER.x) / HALF.x;
      const qy = (y - CENTER.y) / HALF.y;
      const qz = (z - CENTER.z) / HALF.z;
      const body = 1 - Math.hypot(qx, qy < 0 ? qy * 1.7 : qy * 1.08, qz);
      const large = noise.sample(
        x * 0.2 + drift.x,
        y * 0.2 + drift.y,
        z * 0.2 + drift.z
      );
      const small = noise.sample(
        x * 0.62 + drift.x * 2,
        y * 0.62 + drift.y * 2,
        z * 0.62 + drift.z * 2
      );
      const shape = body * (body < 0 ? 3.4 : 1.5);
      const value = shape + (large - 0.52) * 4.2 + (small - 0.55) * 1.1;
      return Math.max(value, 0) * uniforms.uDensity.value * 2.4;
    };
    const cloud = new Mesh(
      new BoxGeometry(HALF.x * 2, HALF.y * 2, HALF.z * 2),
      new ShaderMaterial({
        uniforms,
        transparent: true,
        depthWrite: false,
        vertexShader: /* glsl */ `
          varying vec3 vWorld;
          void main() {
            vec4 world = modelMatrix * vec4(position, 1.0);
            vWorld = world.xyz;
            gl_Position = projectionMatrix * viewMatrix * world;
          }
        `,
        fragmentShader: /* glsl */ `
          precision highp sampler3D;
          uniform sampler3D uNoise;
          uniform vec3 uDrift;
          uniform float uSteps;
          uniform float uJitter;
          uniform float uShadow;
          uniform float uDensity;
          uniform vec3 uSun;
          uniform vec3 uHalf;
          uniform vec3 uCenter;
          varying vec3 vWorld;
          float gradientNoise(vec2 p) {
            return fract(52.9829189 * fract(dot(p, vec2(0.06711056, 0.00583715))));
          }
          // 底が平らで上が盛り上がった形に、大小の雑音で凹凸を付ける
          float density(vec3 p) {
            vec3 q = (p - uCenter) / uHalf;
            float body = 1.0 - length(vec3(q.x, q.y < 0.0 ? q.y * 1.7 : q.y * 1.08, q.z));
            if (body < -0.6) return 0.0;
            // 箱の端に届く前に消えるよう、外側では急に薄くする
            float shape = body * (body < 0.0 ? 3.4 : 1.5);
            float large = texture(uNoise, p * 0.2 + uDrift).r;
            float small = texture(uNoise, p * 0.62 + uDrift * 2.0).r;
            return max(shape + (large - 0.52) * 4.2 + (small - 0.55) * 1.1, 0.0) * uDensity * 2.4;
          }
          vec2 boxHit(vec3 ro, vec3 rd) {
            vec3 inv = 1.0 / rd;
            vec3 t0 = (uCenter - uHalf - ro) * inv;
            vec3 t1 = (uCenter + uHalf - ro) * inv;
            vec3 lo = min(t0, t1);
            vec3 hi = max(t0, t1);
            return vec2(max(max(lo.x, lo.y), lo.z), min(min(hi.x, hi.y), hi.z));
          }
          float phase(float cosTheta, float g) {
            return (1.0 - g * g) / (4.0 * 3.14159 * pow(1.0 + g * g - 2.0 * g * cosTheta, 1.5));
          }
          void main() {
            vec3 ro = cameraPosition;
            vec3 rd = normalize(vWorld - cameraPosition);
            vec2 hit = boxHit(ro, rd);
            float t = max(hit.x, 0.0);
            float stepSize = (hit.y - t) / uSteps;
            t += stepSize * (uJitter > 0.5 ? gradientNoise(gl_FragCoord.xy) : 0.5);
            float transmittance = 1.0;
            vec3 light = vec3(0.0);
            float cosTheta = dot(rd, uSun);
            // 前方散乱と弱い後方散乱を混ぜる
            float scatter = mix(phase(cosTheta, 0.55), phase(cosTheta, -0.2), 0.35);
            for (int i = 0; i < ${MAX_STEPS}; i++) {
              if (float(i) >= uSteps || transmittance < ${CUTOFF}) break;
              vec3 p = ro + rd * t;
              float d = density(p);
              if (d > 0.001) {
                // 太陽の方向へ短く進み、途中の雲の量から届く光を求める
                float shadow = 0.0;
                if (uShadow > 0.5) {
                  for (int j = 1; j <= ${SHADOW_STEPS}; j++) {
                    shadow += density(p + uSun * float(j) * ${SHADOW_STRIDE}) * ${SHADOW_STRIDE};
                  }
                }
                // 雲の中で何度も散乱した光は、弱まり方の小さい項で近似する
                float reach = exp(-shadow) + 0.35 * exp(-shadow * 0.2);
                vec3 sunLight = vec3(1.0, 0.88, 0.72) * 15.0 * reach * scatter;
                float up = clamp((p.y - uCenter.y) / uHalf.y * 0.5 + 0.5, 0.0, 1.0);
                vec3 ambient = mix(vec3(0.07, 0.09, 0.14), vec3(0.2, 0.27, 0.4), up);
                float stepT = exp(-d * stepSize);
                // この区間で散乱されて視線に入る光（区間内で積分した形）
                light += transmittance * (sunLight + ambient) * (1.0 - stepT);
                transmittance *= stepT;
              }
              t += stepSize;
            }
            float alpha = 1.0 - transmittance;
            if (alpha < 0.003) discard;
            gl_FragColor = vec4(light / max(alpha, 1e-3), alpha);
            #include <tonemapping_fragment>
            #include <colorspace_fragment>
          }
        `,
      })
    );
    cloud.position.copy(CENTER);
    const frame = new LineSegments(
      new EdgesGeometry(cloud.geometry),
      new LineBasicMaterial({
        color: palette.ink,
        transparent: true,
        opacity: 0.22,
      })
    );
    frame.position.copy(CENTER);
    const sun = new Sprite(
      new SpriteMaterial({
        map: glowSprite(),
        color: new Color("#ffd28a").multiplyScalar(3),
        blending: AdditiveBlending,
        depthWrite: false,
      })
    );
    sun.scale.setScalar(0.9);
    scene.add(cloud, frame, sun);

    // 横から雲を貫く 1 本の視線
    const eye = marker(palette.cyan, 0.09);
    eye.position.copy(PROBE_START);
    const eyeLabel = context.label("横からの視線", { short: "" });
    eyeLabel.position.copy(PROBE_START).add(new Vector3(0, 0.3, 0));
    const ray = polyline(
      [PROBE_START, PROBE_START.clone().setX(PROBE_FROM + PROBE_LENGTH + 0.6)],
      palette.cyan,
      { width: 1.2, opacity: 0.45 }
    );
    const samples = pointCloud(MAX_STEPS, { size: 9, color: palette.cyan });
    samples.renderOrder = 5;
    ray.renderOrder = 4;
    const probe = [eye, eyeLabel, ray, samples];
    scene.add(...probe);
    const graph = hudGraph(context, {
      title: "横からの視線に沿った値",
      xMax: PROBE_LENGTH,
      xLabel: "箱の右端",
    });
    const densities = new Float32Array(MAX_STEPS);
    const transmittances = new Float32Array(MAX_STEPS + 1);
    const bright = new Color(palette.cyan);
    const faint = new Color("#5b6b80");
    const tint = new Color();

    /** 標本ごとの密度と透過率を求め、点の色と大きさに反映する。 */
    const updateProbe = (steps: number) => {
      const stride = PROBE_LENGTH / steps;
      transmittances[0] = 1;
      let peak = 0.001;
      for (let index = 0; index < MAX_STEPS; index++) {
        const x = PROBE_FROM + (index + 0.5) * stride;
        const before = transmittances[index] ?? 1;
        const reads = index < steps && before >= CUTOFF;
        const density = reads ? densityAt(x, PROBE_START.y, PROBE_START.z) : 0;
        densities[index] = density;
        transmittances[index + 1] = before * Math.exp(-density * stride);
        peak = Math.max(peak, density);
        // 読まなかった標本は、目の位置に重ねて隠す
        samples.positions.set(
          [reads ? x : PROBE_START.x, PROBE_START.y, PROBE_START.z],
          index * 3
        );
        // 目に届く光が多い標本ほど大きく描く
        const share = before - (transmittances[index + 1] ?? 0);
        samples.sizes[index] = reads ? 0.7 + Math.min(1.6, share * 9) : 0;
        tint.copy(faint).lerp(bright, density > 0.001 ? 1 : 0);
        tint.toArray(samples.colors, index * 3);
      }
      samples.commit();
      const indexAt = (distance: number) =>
        Math.min(steps - 1, Math.floor(distance / stride));
      graph.setSeries([
        {
          fn: (distance) => (densities[indexAt(distance)] ?? 0) / peak,
          color: palette.cyan,
          label: "読んだ密度（最大を 1）",
        },
        {
          fn: (distance) => transmittances[indexAt(distance) + 1] ?? 0,
          color: palette.ink,
          label: "透過率 T",
        },
      ]);
    };

    let angle = 0.6;
    let time = 0;

    return {
      update({ dt }) {
        time += dt;
        angle += dt * 0.16;
        const steps = Number(params["steps"]);
        const shadow = params["shadow"] === true;
        uniforms.uDrift.value.set(time * 0.008, 0, time * 0.004);
        uniforms.uSteps.value = steps;
        uniforms.uJitter.value = params["jitter"] === true ? 1 : 0;
        uniforms.uShadow.value = shadow ? 1 : 0;
        uniforms.uDensity.value = Number(params["density"]);
        // 雲の後ろを、左右に往復する
        const azimuth = Math.cos(angle) * 1.15;
        uniforms.uSun.value
          .set(Math.sin(azimuth), 0.42, -Math.cos(azimuth) * 0.8)
          .normalize();
        sun.position.copy(CENTER).addScaledVector(uniforms.uSun.value, 3.6);
        const showProbe = params["probe"] === true;
        for (const object of probe) {
          object.visible = showProbe;
        }
        graph.setVisible(showProbe);
        if (showProbe) {
          updateProbe(steps);
        }
        context.readout(
          "1 画素で密度を読む回数",
          `最大 ${steps * (shadow ? 1 + SHADOW_STEPS : 1)} 回`
        );
        context.caption(describe(params));
      },
    };
  },
};
