import {
  AdditiveBlending,
  BufferAttribute,
  Color,
  DoubleSide,
  Mesh,
  MeshBasicMaterial,
  ShaderMaterial,
  SphereGeometry,
  Sprite,
  SpriteMaterial,
  Vector3,
} from "three";
import { arrow, glowSprite, palette, polyline, TAU } from "../../kit";
import type { DemoModule, DemoParams } from "../../types";
import { hudGraph } from "../../widgets";

const LOBE_CENTER = new Vector3(-2, 1.85, 0);
/** 最も強い向きの長さ。 */
const LOBE_LENGTH = 1.5;
const BALL_CENTER = new Vector3(2.55, 1.85, 0);
const BALL_RADIUS = 0.98;
const ORBIT_RADIUS = 1.75;
const ISOTROPIC = 1 / (4 * Math.PI);

/** ヘニエイ・グリーンシュタイン位相関数。cosTheta は散乱角の余弦。 */
const henyeyGreenstein = (cosTheta: number, g: number) =>
  (1 - g * g) / (4 * Math.PI * (1 + g * g - 2 * g * cosTheta) ** 1.5);

const describe = (params: DemoParams) => {
  const g = Number(params["g"]);
  if (g > 0.15) {
    return "g が正だと、光の進む向きへ多く散らばる（前方散乱）。光源が霧の向こう側に来ると、光がこちらへ届いて明るい。";
  }
  if (g < -0.15) {
    return "g が負だと、光が来た向きへ多く跳ね返る（後方散乱）。光源が手前にあるときのほうが、霧は明るく見える。";
  }
  return "g が 0 に近いと、どの向きにも同じだけ散らばる（等方散乱）。光源の位置を変えても、散乱の強さは変わらない。";
};

export const demo: DemoModule = {
  alt: "霧や雲の粒子に当たった光が、どの方向へ散らばるかの偏りを表すヘニエイ・グリーンシュタイン位相関数のデモ。片側の立体は、横から来た光が散乱される方向ごとの強さ。g が正なら光の進む向き（前方）へ、負なら来た向き（後方）へ多く散らばる。もう片側の霧の球は、光源が球の向こう側にある逆光のとき、g が大きいほど明るく輝く。",
  camera: { position: [-0.35, 2.5, 13], target: [-0.35, 1.3, 0], fov: 28 },
  studio: { background: "#070a12", floor: false },
  bloom: { strength: 0.35, radius: 0.4, threshold: 0.9 },
  controls: [
    {
      type: "range",
      key: "g",
      label: "偏り g",
      min: -0.9,
      max: 0.95,
      step: 0.01,
      value: 0.6,
      hint: "0 で全方向に均等。雲や霧では 0.7〜0.9 がよく使われます。",
    },
    {
      type: "range",
      key: "angle",
      label: "光源の位置（0° が霧の向こう側）",
      min: 0,
      max: 360,
      step: 1,
      value: 0,
      format: (value) => `${value}°`,
    },
    { type: "toggle", key: "orbit", label: "光源を回す", value: true },
  ],
  legend: [
    { color: palette.amber, label: "入ってくる光" },
    { color: palette.sky, label: "散乱の強さ（向きごとの長さ）" },
  ],
  setup(context) {
    const { scene, camera, params } = context;
    // 位相関数の立体。中心からの距離が、その向きへの散乱の強さ
    const geometry = new SphereGeometry(1, 128, 96);
    geometry.rotateZ(-Math.PI / 2);
    const position = geometry.getAttribute("position");
    const directions = Array.from({ length: position.count }, (_, index) =>
      new Vector3().fromBufferAttribute(position, index).normalize()
    );
    const colors = new Float32Array(position.count * 3);
    const colorAttribute = new BufferAttribute(colors, 3);
    geometry.setAttribute("color", colorAttribute);
    const lobe = new Mesh(
      geometry,
      new MeshBasicMaterial({ vertexColors: true, side: DoubleSide })
    );
    lobe.position.copy(LOBE_CENTER);
    lobe.frustumCulled = false;
    const incoming = arrow(palette.amber, { radius: 0.03, emissive: 0.8 });
    incoming.set(
      LOBE_CENTER.clone().add(new Vector3(-LOBE_LENGTH - 1.7, 0, 0)),
      new Vector3(1.6, 0, 0)
    );
    const lobeLabel = context.label("向きごとの散乱の強さ", {
      size: "md",
      short: "散乱の強さ",
    });
    lobeLabel.position.copy(LOBE_CENTER).add(new Vector3(0, 1.85, 0));
    const ballLabel = context.label("霧の球", { size: "md" });
    ballLabel.position.copy(BALL_CENTER).add(new Vector3(0, 1.85, 0));
    // 光が当たる粒。立体の長さはここから測る
    const particle = new Mesh(
      new SphereGeometry(0.06, 24, 16),
      new MeshBasicMaterial({ color: palette.ink, depthTest: false })
    );
    particle.position.copy(LOBE_CENTER);
    particle.renderOrder = 2;
    scene.add(lobe, incoming, particle, lobeLabel, ballLabel);
    const low = new Color("#17357f");
    const high = new Color("#a5e4ff");
    const tint = new Color();
    const updateLobe = (g: number, peak: number) => {
      for (const [index, direction] of directions.entries()) {
        const value = henyeyGreenstein(direction.x, g) / peak;
        const radius = LOBE_LENGTH * value;
        position.setXYZ(
          index,
          direction.x * radius,
          direction.y * radius,
          direction.z * radius
        );
        tint.copy(low).lerp(high, Math.sqrt(value));
        tint.toArray(colors, index * 3);
      }
      position.needsUpdate = true;
      colorAttribute.needsUpdate = true;
    };

    // 霧の球（中で光が 1 回だけ散乱する）
    const uniforms = {
      uG: { value: 0.6 },
      uLight: { value: new Vector3() },
      uCenter: { value: BALL_CENTER },
    };
    const ball = new Mesh(
      new SphereGeometry(BALL_RADIUS, 64, 32),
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
          uniform float uG;
          uniform vec3 uLight;
          uniform vec3 uCenter;
          varying vec3 vWorld;
          const float R = ${BALL_RADIUS.toFixed(2)};
          const float SIGMA = 1.2;
          vec2 sphereHit(vec3 ro, vec3 rd) {
            vec3 oc = ro - uCenter;
            float b = dot(oc, rd);
            float c = dot(oc, oc) - R * R;
            float h = sqrt(max(b * b - c, 0.0));
            return vec2(-b - h, -b + h);
          }
          float phase(float cosTheta) {
            float g2 = uG * uG;
            return (1.0 - g2) / (4.0 * 3.14159 * pow(1.0 + g2 - 2.0 * uG * cosTheta, 1.5));
          }
          void main() {
            vec3 rd = normalize(vWorld - cameraPosition);
            vec2 hit = sphereHit(cameraPosition, rd);
            float t = max(hit.x, 0.0);
            float stepSize = (hit.y - t) / 40.0;
            float transmittance = 1.0;
            vec3 light = vec3(0.0);
            for (int i = 0; i < 40; i++) {
              vec3 p = cameraPosition + rd * (t + stepSize * (float(i) + 0.5));
              vec3 toLight = uLight - p;
              float distance = length(toLight);
              vec3 l = toLight / distance;
              // 光源から p までに通る霧の長さで、届く光を弱める
              float inside = max(sphereHit(p, l).y, 0.0);
              float reach = exp(-SIGMA * inside) * 16.0 / (distance * distance);
              // 散乱角：光の進む向き（-l）と、目へ向かう向き（-rd）のなす角
              float stepT = exp(-SIGMA * stepSize);
              light += transmittance * (1.0 - stepT) * reach * phase(dot(l, rd)) * vec3(1.0, 0.86, 0.68);
              transmittance *= stepT;
            }
            float alpha = 1.0 - transmittance;
            light += vec3(0.02, 0.026, 0.04) * alpha;
            gl_FragColor = vec4(light / max(alpha, 1e-3), alpha);
            #include <tonemapping_fragment>
            #include <colorspace_fragment>
          }
        `,
      })
    );
    ball.position.copy(BALL_CENTER);
    /** 0° は霧の球の向こう側（カメラの反対側）。 */
    const onOrbit = (angle: number, out = new Vector3()) =>
      out.set(
        BALL_CENTER.x + Math.sin(angle) * ORBIT_RADIUS,
        BALL_CENTER.y,
        BALL_CENTER.z - Math.cos(angle) * ORBIT_RADIUS
      );
    const orbit = polyline(
      Array.from({ length: 97 }, (_, index) => onOrbit((index / 96) * TAU)),
      palette.muted,
      { width: 1.5, opacity: 0.6, dashed: true, dashSize: 0.1, gapSize: 0.1 }
    );
    const bulb = new Sprite(
      new SpriteMaterial({
        map: glowSprite(),
        color: new Color("#ffcf8a").multiplyScalar(2.5),
        blending: AdditiveBlending,
        depthWrite: false,
      })
    );
    bulb.scale.setScalar(0.42);
    scene.add(orbit, ball, bulb);

    const graph = hudGraph(context, {
      title: "向きごとの散乱の強さ（最大を 1 とする）",
      xMax: 180,
      xLabel: "散乱角 180°",
    });
    const toEye = new Vector3();
    const travel = new Vector3();
    let drawnG = Number.NaN;
    let degrees = 0;

    return {
      change(key) {
        if (key === "angle") {
          context.setParam("orbit", false);
        }
        if (key === "orbit" && params["orbit"] !== true) {
          context.setParam("angle", Math.round(degrees));
        }
      },
      update({ dt }) {
        const g = Number(params["g"]);
        if (g !== drawnG) {
          drawnG = g;
          const peak = henyeyGreenstein(g < 0 ? -1 : 1, g);
          updateLobe(g, peak);
          graph.setSeries([
            {
              fn: (angle) =>
                henyeyGreenstein(Math.cos((angle / 180) * Math.PI), g) / peak,
              color: palette.sky,
              label: "点線：霧の球から目に届く向き",
            },
          ]);
        }
        degrees =
          params["orbit"] === true
            ? (degrees + dt * 24) % 360
            : Number(params["angle"]);
        onOrbit((degrees / 180) * Math.PI, uniforms.uLight.value);
        uniforms.uG.value = g;
        bulb.position.copy(uniforms.uLight.value);
        // 球の中心での散乱角：光の進む向きと、目へ向かう向きのなす角
        travel.subVectors(BALL_CENTER, uniforms.uLight.value).normalize();
        toEye.subVectors(camera.position, BALL_CENTER).normalize();
        const cosTheta = travel.dot(toEye);
        const scatterAngle = (Math.acos(cosTheta) / Math.PI) * 180;
        graph.setMarker(scatterAngle);
        context.readout("目に届く散乱角", `${Math.round(scatterAngle)}°`);
        context.readout(
          "その向きの強さ（等方散乱を 1 とする）",
          `${(henyeyGreenstein(cosTheta, g) / ISOTROPIC).toFixed(2)} 倍`
        );
        context.caption(describe(params));
      },
    };
  },
};
