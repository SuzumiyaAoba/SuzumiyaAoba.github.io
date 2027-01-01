import {
  DoubleSide,
  Mesh,
  MeshStandardMaterial,
  PlaneGeometry,
  ShaderMaterial,
  SphereGeometry,
  Vector3,
} from "three";
import { marker, palette, polyline, segments, TAU } from "../../kit";
import { glslSdf, raymarchWorld } from "../../raymarch";
import { gradient, sdBox, sdSphere, sdTorus } from "../../sdf";
import type { DemoModule, DemoParams } from "../../types";
import { handle } from "../../widgets";

const BOX = { center: new Vector3(-0.9, 0.62, 0), half: 0.56, angle: 0.6 };
const SPHERE = { center: new Vector3(0.85, 0.75, 0.2), radius: 0.62 };
const TORUS = {
  center: new Vector3(0.1, 0.22, 1.35),
  major: 0.55,
  minor: 0.18,
};
/** 箱の角を丸める半径。 */
const ROUND = 0.12;
const cosBox = Math.cos(BOX.angle);
const sinBox = Math.sin(BOX.angle);

const sphereX = (time: number) => SPHERE.center.x + Math.sin(time * 0.7) * 0.35;

/** GLSL と同じ形を CPU でも評価する（探査点の距離表示用）。 */
function field(time: number) {
  const inner = BOX.half - ROUND;
  return (x: number, y: number, z: number) => {
    const bx = x - BOX.center.x;
    const by = y - BOX.center.y;
    const rx = cosBox * bx - sinBox * z;
    const rz = sinBox * bx + cosBox * z;
    const box = sdBox(rx, by, rz, inner, inner, inner) - ROUND;
    const sphere = sdSphere(
      x - sphereX(time),
      y - SPHERE.center.y,
      z - SPHERE.center.z,
      SPHERE.radius
    );
    const torus = sdTorus(
      x - TORUS.center.x,
      y - TORUS.center.y,
      z - TORUS.center.z,
      TORUS.major,
      TORUS.minor
    );
    return Math.min(box, sphere, torus);
  };
}

const sceneGlsl = /* glsl */ `
  ${glslSdf}
  float sceneShapes(vec3 p, out float id) {
    vec3 q = p - vec3(${BOX.center.toArray().join(", ")});
    q.xz = rot2(-${BOX.angle.toFixed(2)}) * q.xz;
    float box = sdRoundBox(q, vec3(${BOX.half}), ${ROUND});
    float sphere = sdSphere(p - vec3(${SPHERE.center.x} + sin(uTime * 0.7) * 0.35, ${SPHERE.center.y}, ${SPHERE.center.z}), ${SPHERE.radius});
    float torus = sdTorus(p - vec3(${TORUS.center.toArray().join(", ")}), vec2(${TORUS.major}, ${TORUS.minor}));
    float d = min(box, min(sphere, torus));
    id = d == box ? 0.0 : d == sphere ? 1.0 : 2.0;
    return d;
  }
`;

/** 円を線分の並びにする。u と v は円を張る単位ベクトル。 */
function circle(center: Vector3, u: Vector3, v: Vector3, radius: number) {
  const count = 48;
  const at = (index: number) => {
    const angle = (index / count) * TAU;
    return center
      .clone()
      .addScaledVector(u, Math.cos(angle) * radius)
      .addScaledVector(v, Math.sin(angle) * radius);
  };
  return Array.from({ length: count }, (_, index) => [
    at(index),
    at(index + 1),
  ]).flat();
}

const X = new Vector3(1, 0, 0);
const Y = new Vector3(0, 1, 0);
const Z = new Vector3(0, 0, 1);

/** 切り取った部分も形が分かるように、箱とトーラスの輪郭を線にする。 */
function staticOutline() {
  const u = new Vector3(cosBox, 0, -sinBox);
  const v = new Vector3(sinBox, 0, cosBox);
  const corner = (sx: number, sy: number, sz: number) =>
    BOX.center
      .clone()
      .addScaledVector(u, sx * BOX.half)
      .addScaledVector(Y, sy * BOX.half)
      .addScaledVector(v, sz * BOX.half);
  const ring = [
    [-1, -1],
    [1, -1],
    [1, 1],
    [-1, 1],
  ] as const;
  const box = ring.flatMap(([a, b], index) => {
    const [c, d] = ring[(index + 1) % 4] ?? [0, 0];
    return [
      corner(a, 1, b),
      corner(c, 1, d),
      corner(a, -1, b),
      corner(c, -1, d),
      corner(a, -1, b),
      corner(a, 1, b),
    ];
  });
  const tubes = Array.from({ length: 12 }, (_, index) => {
    const angle = (index / 12) * TAU;
    const radial = new Vector3(Math.cos(angle), 0, Math.sin(angle));
    const center = TORUS.center.clone().addScaledVector(radial, TORUS.major);
    return circle(center, radial, Y, TORUS.minor);
  });
  return [...box, ...tubes.flat()];
}

const sphereOutline = () => {
  const origin = new Vector3();
  return [
    ...circle(origin, X, Y, SPHERE.radius),
    ...circle(origin, Z, Y, SPHERE.radius),
    ...circle(origin, X, Z, SPHERE.radius),
  ];
};

function describe(params: DemoParams, distance: number) {
  if (params["probe"] !== true) {
    return "断面の各点に、最も近い表面までの距離を色で描いた。白い線が距離 0、つまり形の輪郭。";
  }
  return distance < 0
    ? "探査点が形の内側に入ったので、距離は負になる。絶対値は、最も近い表面までの長さ。"
    : "探査点の距離を半径とする球は、最も近い表面にちょうど接する。球の中にはどの形も入らない。";
}

export const demo: DemoModule = {
  alt: "角の丸い箱・球・トーラスを符号付き距離場で表したデモ。水平な断面に、各点から最も近い表面までの距離を色の縞で描いている。外側はオレンジ、内側は青で、白い線が表面（距離 0）。探査点を動かすと、その点の距離を半径とする球が、最も近い表面にちょうど接する。",
  camera: { position: [2.9, 4.1, 5.3], target: [0.05, 0.35, 0.45] },
  studio: { floor: false },
  controls: [
    {
      type: "range",
      key: "height",
      label: "断面の高さ",
      min: 0.05,
      max: 1.4,
      step: 0.01,
      value: 0.55,
      format: (value) => `${value.toFixed(2)} m`,
    },
    {
      type: "toggle",
      key: "cut",
      label: "断面より上を切り取る",
      value: true,
      hint: "切り取った部分は輪郭の線で示します。",
    },
    { type: "toggle", key: "bands", label: "等距離線を表示", value: true },
    { type: "toggle", key: "move", label: "球を動かす", value: true },
    { type: "toggle", key: "probe", label: "探査点を表示", value: true },
  ],
  legend: [
    { color: palette.amber, label: "外側（距離 > 0）" },
    { color: palette.sky, label: "内側（距離 < 0）" },
    {
      color: palette.lime,
      label: "探査点と、最も近い表面",
      when: [{ key: "probe", is: [true] }],
    },
  ],
  hint: "緑の探査点は断面の上でドラッグできます。床は距離場に含めていません。",
  setup(context) {
    const { scene, params } = context;
    const uniforms = { uTime: { value: 0 }, uCut: { value: 0.55 } };
    raymarchWorld(context, {
      uniforms,
      functions: /* glsl */ `
        ${sceneGlsl}
        float map(vec3 p) { float id; return max(sceneShapes(p, id), p.y - uCut); }
        vec4 surface(vec3 p, vec3 n) {
          float id;
          sceneShapes(p, id);
          if (id < 0.5) return vec4(0.78, 0.76, 0.72, 0.5);
          if (id < 1.5) return vec4(0.95, 0.55, 0.35, 0.3);
          return vec4(0.45, 0.8, 0.75, 0.4);
        }
      `,
    });

    const sliceUniforms = {
      uTime: uniforms.uTime,
      uBands: { value: 1 },
      uProbe: { value: new Vector3() },
      uRadius: { value: 0 },
      uShowProbe: { value: 1 },
    };
    const slice = new Mesh(
      new PlaneGeometry(6, 5),
      new ShaderMaterial({
        uniforms: sliceUniforms,
        transparent: true,
        side: DoubleSide,
        vertexShader: /* glsl */ `
          varying vec3 vWorld;
          void main() {
            vec4 world = modelMatrix * vec4(position, 1.0);
            vWorld = world.xyz;
            gl_Position = projectionMatrix * viewMatrix * world;
          }
        `,
        fragmentShader: /* glsl */ `
          uniform float uTime;
          uniform float uBands;
          uniform vec3 uProbe;
          uniform float uRadius;
          uniform float uShowProbe;
          varying vec3 vWorld;
          ${sceneGlsl}
          void main() {
            float id;
            float d = sceneShapes(vWorld, id);
            vec3 color = d > 0.0 ? vec3(0.95, 0.62, 0.28) : vec3(0.45, 0.72, 1.0);
            color *= 0.35 + 0.65 * (1.0 - exp(-4.0 * abs(d)));
            color *= mix(1.0, 0.72 + 0.28 * cos(6.2831853 * d / 0.2), uBands);
            float w = fwidth(d);
            color = mix(color, vec3(1.0), 1.0 - smoothstep(0.0, 1.5 * w, abs(d)));
            float ring = abs(length(vWorld.xz - uProbe.xz) - uRadius);
            float rw = fwidth(ring);
            color = mix(color, vec3(0.65, 0.88, 0.32), (1.0 - smoothstep(rw, 2.5 * rw, ring)) * uShowProbe);
            vec2 edge = abs(vWorld.xz - vec2(0.0, 0.3)) - vec2(2.9, 2.4);
            float fade = 1.0 - smoothstep(-0.4, 0.1, max(edge.x, edge.y));
            gl_FragColor = vec4(pow(color, vec3(2.2)), 0.93 * fade);
            #include <colorspace_fragment>
          }
        `,
      })
    );
    slice.rotation.x = -Math.PI / 2;
    slice.position.set(0, 0.55, 0.3);
    scene.add(slice);

    const outline = { width: 1.2, opacity: 0.55 };
    const fixedGhost = segments(staticOutline(), palette.base, outline);
    const movingGhost = segments(sphereOutline(), palette.base, outline);
    scene.add(fixedGhost, movingGhost);

    const probe = handle(palette.lime, 0.08);
    probe.position.set(-1.7, 0.55, 1.5);
    scene.add(probe);
    const nearest = marker(palette.lime, 0.05);
    const link = polyline([], palette.lime, { width: 2, dashed: true });
    const bubble = new Mesh(
      new SphereGeometry(1, 48, 32),
      new MeshStandardMaterial({
        color: palette.lime,
        transparent: true,
        opacity: 0.14,
        depthWrite: false,
        roughness: 0.3,
      })
    );
    scene.add(nearest, link, bubble);
    const readoutLabel = context.label("", { color: palette.lime });
    scene.add(readoutLabel);
    context.draggable(probe, {
      clamp: (position) =>
        position.set(
          Math.max(-2.6, Math.min(2.6, position.x)),
          Number(params["height"]),
          Math.max(-1.8, Math.min(2.4, position.z))
        ),
    });

    let time = 0;
    const normal = new Vector3();
    const target = new Vector3();

    return {
      update({ dt }) {
        if (params["move"] === true) {
          time += dt;
        }
        uniforms.uTime.value = time;
        const height = Number(params["height"]);
        const cut = params["cut"] === true;
        slice.position.y = height;
        uniforms.uCut.value = cut ? height - 0.004 : 99;
        fixedGhost.visible = cut;
        movingGhost.visible = cut;
        movingGhost.position.set(
          sphereX(time),
          SPHERE.center.y,
          SPHERE.center.z
        );
        probe.position.y = height;
        sliceUniforms.uBands.value = params["bands"] === true ? 1 : 0;
        const showProbe = params["probe"] === true;
        sliceUniforms.uShowProbe.value = showProbe ? 1 : 0;
        const sdf = field(time);
        const distance = sdf(probe.position.x, height, probe.position.z);
        gradient(sdf, probe.position, normal);
        target.copy(probe.position).addScaledVector(normal, -distance);
        sliceUniforms.uProbe.value.copy(probe.position);
        sliceUniforms.uRadius.value = Math.abs(distance);
        bubble.position.copy(probe.position);
        bubble.scale.setScalar(Math.max(0.001, Math.abs(distance)));
        nearest.position.copy(target);
        link.setPoints([probe.position, target]);
        readoutLabel.position.copy(probe.position);
        readoutLabel.position.y += 0.3;
        readoutLabel.setText(
          `d = ${distance >= 0 ? "+" : "−"}${Math.abs(distance).toFixed(2)}`
        );
        for (const item of [probe, nearest, link, bubble, readoutLabel]) {
          item.visible = showProbe;
        }
        context.readout(
          "探査点の距離",
          showProbe ? `${distance.toFixed(3)} m` : ""
        );
        const side = distance >= 0 ? "外側" : "内側";
        context.readout("内外", showProbe ? side : "");
        context.caption(describe(params, distance));
      },
    };
  },
};
