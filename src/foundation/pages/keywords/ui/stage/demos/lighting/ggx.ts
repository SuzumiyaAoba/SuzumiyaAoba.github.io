import {
  BoxGeometry,
  InstancedMesh,
  Matrix4,
  Mesh,
  Quaternion,
  ShaderMaterial,
  SphereGeometry,
  Vector3,
} from "three";
import { beckmannD, blinnPhongD, ggxD } from "../../brdf";
import { arrow, palette, rng, segments, standard, TAU } from "../../kit";
import type { DemoModule } from "../../types";
import { hudGraph } from "../../widgets";

const FACETS = 22;
const FACET_SIZE = 0.13;
const PATCH_CENTER = new Vector3(-2.4, 0.35, 0);
const SPHERE_RADIUS = 0.82;
/** 「裾」の値を読む角度（度）。 */
const TAIL_DEGREES = 30;

/** 比べる分布。index はシェーダーでの番号（0 は GGX）。 */
const rivals = {
  beckmann: { index: 1, label: "Beckmann", density: beckmannD },
  phong: { index: 2, label: "Blinn-Phong", density: blinnPhongD },
} as const;
type Rival = keyof typeof rivals;
const isRival = (value: unknown): value is Rival =>
  typeof value === "string" && Object.hasOwn(rivals, value);

/** 中心の値を 1 としたとき、法線から TAIL_DEGREES ずれた向きの値（%）。 */
const tail = (
  density: (cosH: number, roughness: number) => number,
  roughness: number
) => {
  const angle = (TAIL_DEGREES * Math.PI) / 180;
  const ratio = density(Math.cos(angle), roughness) / density(1, roughness);
  return `${(ratio * 100).toFixed(ratio < 0.01 ? 4 : 1)}%`;
};

function describe(roughness: number, rival: string) {
  if (roughness < 0.2) {
    return "粗さが小さいと微小面の向きがそろい、反射が鏡の方向に集まる。ハイライトは小さく鋭い。";
  }
  if (roughness > 0.75) {
    return "粗さが大きいと微小面の向きがばらつき、反射が広い範囲に散る。ハイライトは広がって暗くなる。";
  }
  return `GGX は中心が鋭く、周りに長い裾を持つ。${rival} は裾が短く、ハイライトの縁が早く途切れる。`;
}

const sphereVertex = /* glsl */ `
  varying vec3 vNormal;
  varying vec3 vWorld;
  void main() {
    vec4 world = modelMatrix * vec4(position, 1.0);
    vWorld = world.xyz;
    vNormal = normalize(mat3(modelMatrix) * normal);
    gl_Position = projectionMatrix * viewMatrix * world;
  }
`;

export const demo: DemoModule = {
  alt: "表面を顕微鏡で見たときの小さな面（微小面）の向きのばらつきを GGX 分布で表すデモ。左は微小面の集まりで、各面が光を鏡のように反射する向きを線で示している。粗さを上げると微小面の向きがばらつき、反射が広がる。右の 2 つの球は、同じ粗さの GGX と、Beckmann または Blinn-Phong で描いたもの。GGX はハイライトの周りに長い裾を持つ。",
  camera: { position: [0, 2.6, 7], target: [0, 0.9, 0] },
  bloom: { strength: 0.25, radius: 0.4, threshold: 0.9 },
  controls: [
    {
      type: "range",
      key: "roughness",
      label: "粗さ",
      min: 0.05,
      max: 1,
      step: 0.01,
      value: 0.4,
    },
    {
      type: "select",
      key: "rival",
      label: "GGX と比べる分布",
      value: "beckmann",
      options: [
        { value: "beckmann", label: "Beckmann" },
        { value: "phong", label: "Blinn-Phong" },
      ],
    },
    {
      type: "toggle",
      key: "rays",
      label: "微小面の反射方向を表示",
      value: true,
    },
    { type: "toggle", key: "orbit", label: "光源を回す", value: true },
  ],
  legend: [
    { color: palette.amber, label: "光" },
    {
      color: palette.sky,
      label: "微小面で反射した向き",
      when: [{ key: "rays", is: [true] }],
    },
  ],
  setup(context) {
    const { scene, params } = context;
    const random = rng(4);
    const count = FACETS * FACETS;
    const seeds = Array.from(
      { length: count },
      () => [random(), random()] as const
    );
    const facets = new InstancedMesh(
      new BoxGeometry(FACET_SIZE * 0.96, 0.02, FACET_SIZE * 0.96),
      standard("#c8ced8", { metalness: 0.9, roughness: 0.25 }),
      count
    );
    facets.castShadow = true;
    const base = new Mesh(
      new BoxGeometry(
        FACETS * FACET_SIZE + 0.1,
        0.3,
        FACETS * FACET_SIZE + 0.1
      ),
      standard("#2a3240", { roughness: 0.7 })
    );
    base.position.copy(PATCH_CENTER).setY(0.15);
    const rays = segments([], palette.sky, { width: 1, opacity: 0.4 });
    const light = arrow(palette.amber, { radius: 0.03, emissive: 0.9 });
    const patchLabel = context.label("微小面の集まり（拡大図）", {
      short: "微小面",
    });
    patchLabel.position.copy(PATCH_CENTER).add(new Vector3(0, 2, 0));
    scene.add(base, facets, rays, light, patchLabel);

    const sharedLight = { value: new Vector3(0.5, 0.8, 0.4).normalize() };
    const sharedRoughness = { value: 0.4 };
    const sphereGeometry = new SphereGeometry(SPHERE_RADIUS, 96, 64);
    /** 同じ光と粗さで、分布だけが違う球。 */
    const highlightSphere = (x: number, distribution: number, text: string) => {
      const uniforms = {
        uLight: sharedLight,
        uRoughness: sharedRoughness,
        uDistribution: { value: distribution },
      };
      const material = new ShaderMaterial({
        uniforms,
        vertexShader: sphereVertex,
        fragmentShader: /* glsl */ `
          uniform vec3 uLight;
          uniform float uRoughness;
          uniform float uDistribution;
          varying vec3 vNormal;
          varying vec3 vWorld;
          const float PI = 3.14159265;
          float distribution(float nh, float roughness) {
            float a = max(roughness * roughness, 1e-3);
            float a2 = a * a;
            if (uDistribution < 0.5) {
              float d = nh * nh * (a2 - 1.0) + 1.0;
              return a2 / (PI * d * d);
            }
            if (uDistribution < 1.5) {
              float c2 = max(nh * nh, 1e-6);
              return exp((c2 - 1.0) / (c2 * a2)) / (PI * a2 * c2 * c2);
            }
            float exponent = 2.0 / a2 - 2.0;
            return (exponent + 2.0) / (2.0 * PI) * pow(max(nh, 0.0), exponent);
          }
          void main() {
            vec3 n = normalize(vNormal);
            vec3 v = normalize(cameraPosition - vWorld);
            vec3 l = normalize(uLight);
            vec3 h = normalize(l + v);
            float nl = max(dot(n, l), 0.0);
            float nv = max(dot(n, v), 1e-3);
            float nh = max(dot(n, h), 0.0);
            float k = (uRoughness + 1.0) * (uRoughness + 1.0) / 8.0;
            float g = (nl / (nl * (1.0 - k) + k)) * (nv / (nv * (1.0 - k) + k));
            float f = 0.04 + 0.96 * pow(1.0 - max(dot(h, v), 0.0), 5.0);
            float specular = distribution(nh, uRoughness) * g * f / (4.0 * max(nl, 1e-3) * nv);
            vec3 albedo = vec3(0.2, 0.26, 0.38);
            vec3 color = (albedo / PI + vec3(specular)) * nl * 3.2;
            color += albedo * 0.08;
            gl_FragColor = vec4(color, 1.0);
            #include <tonemapping_fragment>
            #include <colorspace_fragment>
          }
        `,
      });
      const sphere = new Mesh(sphereGeometry, material);
      sphere.position.set(x, SPHERE_RADIUS + 0.15, 0);
      sphere.castShadow = true;
      const label = context.label(text);
      label.position.set(x, SPHERE_RADIUS * 2 + 0.45, 0);
      scene.add(sphere, label);
      return { uniforms, label };
    };
    highlightSphere(0.9, 0, "GGX");
    const compared = highlightSphere(
      2.85,
      rivals.beckmann.index,
      rivals.beckmann.label
    );

    const graph = hudGraph(context, {
      title: "分布の形（対数目盛、中心 = 1、下端 = 1/1000）",
      xLabel: "法線とのずれ",
    });
    const drawGraph = (roughness: number, rival: Rival) => {
      const shape =
        (fn: (cosH: number, r: number) => number) => (t: number) => {
          const angle = t * (Math.PI / 3);
          const ratio = fn(Math.cos(angle), roughness) / fn(1, roughness);
          // 対数目盛：1 〜 1/1000 を 1 〜 0 に写す
          return Math.max(0, (Math.log10(Math.max(ratio, 1e-6)) + 3) / 3);
        };
      const { density, label } = rivals[rival];
      graph.setSeries([
        { fn: shape(ggxD), color: palette.amber, label: "GGX" },
        { fn: shape(density), color: palette.cyan, label },
      ]);
    };

    const matrix = new Matrix4();
    const rotation = new Quaternion();
    const up = new Vector3(0, 1, 0);
    const scale = new Vector3(1, 1, 1);
    const reflected = new Vector3();
    const toLight = new Vector3();
    const normals = Array.from({ length: count }, () => new Vector3());
    const centers = Array.from(
      { length: count },
      (_, index) =>
        new Vector3(
          PATCH_CENTER.x + ((index % FACETS) - (FACETS - 1) / 2) * FACET_SIZE,
          PATCH_CENTER.y + 0.02,
          PATCH_CENTER.z +
            (Math.floor(index / FACETS) - (FACETS - 1) / 2) * FACET_SIZE
        )
    );
    const ends = centers.map((center) => center.clone());
    const lines: Vector3[] = [];
    let tilted = -1;
    let drawn = "";
    let angle = 0.6;

    /** GGX 分布に従って、微小面の法線を選び直す。 */
    const tiltFacets = (roughness: number) => {
      const alpha = roughness * roughness;
      for (const [index, normal] of normals.entries()) {
        const [u, w] = seeds[index] ?? [0.5, 0.5];
        const theta = Math.atan(alpha * Math.sqrt(u / Math.max(1 - u, 1e-6)));
        normal.setFromSphericalCoords(1, theta, w * TAU);
        rotation.setFromUnitVectors(up, normal);
        matrix.compose(centers[index] ?? up, rotation, scale);
        facets.setMatrixAt(index, matrix);
      }
      facets.instanceMatrix.needsUpdate = true;
    };

    /** 市松に選んだ微小面で光を鏡のように反射させ、上へ返る光だけを線にする。 */
    const traceRays = () => {
      lines.length = 0;
      for (const [index, normal] of normals.entries()) {
        const center = centers[index];
        const end = ends[index];
        if (
          !(center && end) ||
          (index + Math.floor(index / FACETS)) % 2 === 1
        ) {
          continue;
        }
        reflected.copy(toLight).negate().reflect(normal);
        if (reflected.y > 0) {
          lines.push(center, end.copy(center).addScaledVector(reflected, 0.9));
        }
      }
      rays.setPoints(lines);
    };

    return {
      update({ dt }) {
        const roughness = Number(params["roughness"]);
        const rivalKey = isRival(params["rival"])
          ? params["rival"]
          : "beckmann";
        const rival = rivals[rivalKey];
        if (params["orbit"] === true) {
          angle += dt * 0.5;
        }
        toLight
          .set(Math.cos(angle) * 0.6, 0.75, Math.sin(angle) * 0.6)
          .normalize();
        sharedLight.value.copy(toLight);
        sharedRoughness.value = roughness;
        compared.uniforms.uDistribution.value = rival.index;
        compared.label.setText(rival.label);
        if (roughness !== tilted) {
          tilted = roughness;
          tiltFacets(roughness);
        }
        const graphKey = `${roughness}:${rivalKey}`;
        if (graphKey !== drawn) {
          drawn = graphKey;
          drawGraph(roughness, rivalKey);
        }
        rays.visible = params["rays"] === true;
        if (rays.visible) {
          traceRays();
        }
        light.set(
          PATCH_CENTER.clone().addScaledVector(toLight, 2),
          toLight.clone().multiplyScalar(-1.9)
        );
        context.readout("α = 粗さ²", (roughness * roughness).toFixed(3));
        context.readout(
          `${TAIL_DEGREES}° ずれた向きの値（GGX、中心比）`,
          tail(ggxD, roughness)
        );
        context.readout("同（比べる分布）", tail(rival.density, roughness));
        context.caption(describe(roughness, rival.label));
      },
    };
  },
};
