import {
  BoxGeometry,
  CustomBlending,
  EdgesGeometry,
  LineBasicMaterial,
  LineSegments,
  Mesh,
  MeshBasicMaterial,
  PlaneGeometry,
  ShaderMaterial,
  SrcColorFactor,
  Vector3,
  ZeroFactor,
} from "three";
import { palette } from "../../kit";
import type { DemoModule, DemoParams } from "../../types";
import { hudGraph } from "../../widgets";

/** 容器の厚み。隣は 2 倍になる。 */
const THICKNESS = [1, 2, 4, 8, 16] as const;
/** 厚み 1 あたりの、画面での長さ。 */
const DEPTH_SCALE = 0.13;
const TANK_WIDTH = 0.95;
const TANK_HEIGHT = 1.5;
const TANK_GAP = 1.42;
const WALL_Z = -2.6;
/** グラフの点線と読み値で示す厚み。隣に、その 2 倍も並べる。 */
const SAMPLE = 4;

const liquids = {
  // 純水に近い値（1/m）。赤 650 nm、緑 550 nm、青 500 nm のあたり
  water: { sigma: [0.34, 0.06, 0.02], unit: "m", name: "水" },
  tea: { sigma: [0.04, 0.17, 0.6], unit: "cm", name: "紅茶" },
  smoke: { sigma: [0.14, 0.14, 0.14], unit: "m", name: "煙" },
} as const;
type Liquid = keyof typeof liquids;
const isLiquid = (value: unknown): value is Liquid =>
  typeof value === "string" && Object.hasOwn(liquids, value);
const chosen = (params: DemoParams): Liquid =>
  isLiquid(params["liquid"]) ? params["liquid"] : "water";

const describe = (params: DemoParams) => {
  if (Number(params["density"]) < 0.05) {
    return "吸収係数が 0 なら、どれだけ厚くても光は弱まらない。後ろの壁がそのままの色で見える。";
  }
  const captions: Record<Liquid, string> = {
    water:
      "水は赤い光をよく吸収する。厚みが 2 倍になるたびに赤が先に減り、残った青と緑の色が濃くなっていく。",
    tea: "紅茶は青い光をよく吸収する。薄いところは黄色、厚いところは赤褐色になり、厚みで色あいまで変わる。",
    smoke:
      "灰色の煙は全色を同じ割合で弱める。厚くなると暗くなるだけで、色あいは変わらない。",
  };
  return captions[chosen(params)];
};

const percent = (sigma: Vector3, distance: number) =>
  `${[sigma.x, sigma.y, sigma.z]
    .map((value) => Math.round(Math.exp(-value * distance) * 100))
    .join(" / ")}%`;

export const demo: DemoModule = {
  alt: "厚みが 2 倍ずつ違う 5 つの容器を通して、後ろの白い壁を見るビール・ランバート則のデモ。光は通り抜けた距離に対して指数関数的に弱まり、色ごとに弱まり方が違うと、厚いほど色が濃くなる。水は赤を吸収するので厚いほど青く、紅茶は青を吸収するので赤褐色になる。",
  camera: { position: [3.2, 3.1, 17], target: [0.55, 0.62, -0.6], fov: 19 },
  studio: { floor: false },
  controls: [
    {
      type: "select",
      key: "liquid",
      label: "中身",
      value: "water",
      options: [
        { value: "water", label: "水" },
        { value: "tea", label: "紅茶" },
        { value: "smoke", label: "煙" },
      ],
    },
    {
      type: "range",
      key: "density",
      label: "濃さ（吸収係数の倍率）",
      min: 0,
      max: 3,
      step: 0.05,
      value: 1,
    },
  ],
  legend: [
    { color: palette.coral, label: "赤の透過率" },
    { color: palette.lime, label: "緑の透過率" },
    { color: palette.sky, label: "青の透過率" },
  ],
  setup(context) {
    const { scene, params } = context;
    // 後ろから照らされた白い壁と、同じ色の台
    const backdrop = new ShaderMaterial({
      vertexShader: /* glsl */ `
        varying vec2 vPlane;
        void main() {
          vPlane = position.xy;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: /* glsl */ `
        varying vec2 vPlane;
        void main() {
          // 奥が透けて見えることが分かるよう、細い罫を入れる
          vec2 cell = abs(fract(vPlane / 0.5 - 0.5) - 0.5) / fwidth(vPlane / 0.5);
          float rule = 1.0 - clamp(min(cell.x, cell.y) - 0.4, 0.0, 1.0);
          gl_FragColor = vec4(vec3(1.15) * (1.0 - 0.22 * rule), 1.0);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }
      `,
    });
    const wall = new Mesh(new PlaneGeometry(9, 3), backdrop);
    wall.position.set(0.4, 1.5, WALL_Z);
    const shelf = new Mesh(
      new PlaneGeometry(9, 3.6),
      new MeshBasicMaterial({ color: "#c9c6c0" })
    );
    shelf.rotation.x = -Math.PI / 2;
    shelf.position.set(0.4, 0, WALL_Z + 1.8);
    scene.add(wall, shelf);

    const sigma = new Vector3();
    const edge = new LineBasicMaterial({
      color: "#4b5560",
      transparent: true,
      opacity: 0.6,
    });
    const labels = THICKNESS.map((thickness, index) => {
      const x = (index - 2) * TANK_GAP;
      const depth = thickness * DEPTH_SCALE;
      const half = new Vector3(TANK_WIDTH / 2, TANK_HEIGHT / 2, depth / 2);
      const center = new Vector3(
        x,
        TANK_HEIGHT / 2 + 0.01,
        WALL_Z + 0.35 + depth / 2
      );
      const geometry = new BoxGeometry(TANK_WIDTH, TANK_HEIGHT, depth);
      const tank = new Mesh(
        geometry,
        new ShaderMaterial({
          uniforms: {
            uSigma: { value: sigma },
            uCenter: { value: center },
            uHalf: { value: half },
          },
          transparent: true,
          depthWrite: false,
          // 透過率を、奥にすでに描かれた色に掛ける
          blending: CustomBlending,
          blendSrc: ZeroFactor,
          blendDst: SrcColorFactor,
          vertexShader: /* glsl */ `
            varying vec3 vWorld;
            void main() {
              vec4 world = modelMatrix * vec4(position, 1.0);
              vWorld = world.xyz;
              gl_Position = projectionMatrix * viewMatrix * world;
            }
          `,
          fragmentShader: /* glsl */ `
            uniform vec3 uSigma;
            uniform vec3 uCenter;
            uniform vec3 uHalf;
            varying vec3 vWorld;
            void main() {
              // 視線が箱に入る距離と出る距離の差が、光の通り抜けた厚み
              vec3 rd = normalize(vWorld - cameraPosition);
              vec3 inv = 1.0 / rd;
              vec3 t0 = (uCenter - uHalf - cameraPosition) * inv;
              vec3 t1 = (uCenter + uHalf - cameraPosition) * inv;
              vec3 lo = min(t0, t1);
              vec3 hi = max(t0, t1);
              float enter = max(max(lo.x, lo.y), lo.z);
              float leave = min(min(hi.x, hi.y), hi.z);
              float thickness = max(leave - max(enter, 0.0), 0.0) / ${DEPTH_SCALE.toFixed(3)};
              gl_FragColor = vec4(exp(-uSigma * thickness), 1.0);
            }
          `,
        })
      );
      tank.position.copy(center);
      const frame = new LineSegments(new EdgesGeometry(geometry), edge);
      frame.position.copy(center);
      const label = context.label("", { size: "md" });
      label.position.set(x, TANK_HEIGHT + 0.2, WALL_Z + 0.35 + depth);
      scene.add(tank, frame, label);
      return { label, thickness };
    });

    const graph = hudGraph(context, {
      title: "透過率 T = e^(−σd)（横軸：厚み）",
      xMax: THICKNESS.at(-1) ?? 16,
      xLabel: "厚み 16",
    });
    let drawn = "";

    const redraw = (liquid: Liquid, density: number) => {
      const { sigma: base, unit } = liquids[liquid];
      sigma.fromArray(base).multiplyScalar(density);
      for (const { label, thickness } of labels) {
        // 狭い画面では隣と重なるので、単位はいちばん右にだけ付ける
        const isLast = thickness === THICKNESS.at(-1);
        const full = `${thickness} ${unit}`;
        label.setText(full, isLast ? full : String(thickness));
      }
      const isGray = sigma.x === sigma.y && sigma.y === sigma.z;
      const gray = {
        fn: (d: number) => Math.exp(-sigma.x * d),
        color: palette.ink,
        label: "赤・緑・青（同じ値）",
      };
      const separate = [
        {
          fn: (d: number) => Math.exp(-sigma.x * d),
          color: palette.coral,
          label: "赤",
        },
        {
          fn: (d: number) => Math.exp(-sigma.y * d),
          color: palette.lime,
          label: "緑",
        },
        {
          fn: (d: number) => Math.exp(-sigma.z * d),
          color: palette.sky,
          label: "青",
        },
      ];
      graph.setSeries(isGray ? [gray] : separate);
      graph.setMarker(SAMPLE);
      for (const other of ["m", "cm"]) {
        for (const distance of [SAMPLE, SAMPLE * 2]) {
          context.readout(
            `${distance} ${other} を通る光（R/G/B）`,
            other === unit ? percent(sigma, distance) : ""
          );
        }
      }
    };

    return {
      update() {
        const liquid = chosen(params);
        const density = Number(params["density"]);
        const key = `${liquid}:${density}`;
        if (key !== drawn) {
          drawn = key;
          redraw(liquid, density);
          context.caption(describe(params));
        }
      },
    };
  },
};
