import {
  BackSide,
  BoxGeometry,
  Color,
  Light,
  Mesh,
  MeshBasicMaterial,
  MeshStandardMaterial,
  PMREMGenerator,
  Scene,
  ShaderMaterial,
  SphereGeometry,
  TorusKnotGeometry,
} from "three";
import type { Texture } from "three";
import { RoomEnvironment } from "three/addons/environments/RoomEnvironment.js";
import { palette } from "../../kit";
import type { DemoModule } from "../../types";

const ROUGHNESS = [0, 0.15, 0.35, 0.6, 0.9] as const;
const RADIUS = 0.36;
/** 奥の列を載せる段の高さ。手前の列に隠れないようにする。 */
const STEP = 0.72;
const ROWS = [
  { metal: true, y: RADIUS, z: 1.05, text: "金属" },
  { metal: false, y: STEP + RADIUS, z: -0.1, text: "非金属" },
] as const;
const columnX = (column: number) => -2.35 + column * 0.84;

const surroundings: Record<string, string> = {
  studio: "天井の照明パネルが、滑らかな球に四角く映る。",
  sunset: "空の青と地平線の橙が、滑らかな球にそのまま映る。",
  neon: "周りの発光パネルの色が、球の向き合う側を染める。",
};

/** 夕暮れ：空のグラデーションと太陽。 */
function sunsetScene() {
  const scene = new Scene();
  const sky = new Mesh(
    new SphereGeometry(10, 64, 32),
    new ShaderMaterial({
      side: BackSide,
      vertexShader: /* glsl */ `
        varying vec3 vDirection;
        void main() {
          vDirection = normalize(position);
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: /* glsl */ `
        varying vec3 vDirection;
        void main() {
          float y = vDirection.y;
          vec3 top = vec3(0.12, 0.2, 0.55);
          vec3 horizon = vec3(1.6, 0.7, 0.35);
          vec3 ground = vec3(0.08, 0.06, 0.07);
          vec3 color = y > 0.0 ? mix(horizon, top, pow(y, 0.5)) : mix(horizon * 0.3, ground, min(-y * 4.0, 1.0));
          float sun = pow(max(dot(vDirection, normalize(vec3(0.8, 0.12, -0.6))), 0.0), 600.0);
          color += vec3(40.0, 26.0, 12.0) * sun;
          gl_FragColor = vec4(color, 1.0);
        }
      `,
    })
  );
  scene.add(sky);
  return scene;
}

/** ネオンの夜：暗い部屋に色の付いた発光パネル。 */
function neonScene() {
  const scene = new Scene();
  scene.background = new Color("#020308");
  const panels = [
    { color: "#ff3fa4", at: [-4, 1.5, -3], size: [0.4, 4, 3] },
    { color: "#28e0ff", at: [4, 1, -2], size: [0.4, 3, 4] },
    { color: "#ffb13b", at: [0, 4.5, 0], size: [5, 0.3, 1] },
    { color: "#6f5cff", at: [0, 0.5, 5], size: [6, 1.2, 0.3] },
  ] as const;
  for (const { color, at, size } of panels) {
    const panel = new Mesh(
      new BoxGeometry(size[0], size[1], size[2]),
      new MeshBasicMaterial({ color: new Color(color).multiplyScalar(6) })
    );
    panel.position.set(at[0], at[1], at[2]);
    scene.add(panel);
  }
  return scene;
}

function describe(environment: string, intensity: number, direct: boolean) {
  if (direct) {
    return "環境マップに通常のライトを足した状態。影と小さなハイライトは、ライトのほうが受け持つ。";
  }
  if (intensity < 0.05) {
    return "環境光を 0 にすると、ほかに光源がないので、何も見えなくなる。";
  }
  return `${surroundings[environment] ?? ""}粗い球ほど、ぼかした画像を読むので、映り込みがにじむ。`;
}

export const demo: DemoModule = {
  alt: "ライトを 1 つも置かず、周囲の景色の画像（環境マップ）だけで物体を照らす環境マップ照明のデモ。スタジオ・夕暮れ・ネオンの夜を切り替えると、同じ金属の球や像が、その場の景色を映し込んで一瞬でなじむ。粗い球ほど、ぼかした環境マップを使うので映り込みがにじむ。",
  camera: { position: [0, 1.8, 6.6], target: [0, 0.9, 0] },
  controls: [
    {
      type: "select",
      key: "environment",
      label: "環境",
      value: "sunset",
      options: [
        { value: "studio", label: "スタジオ" },
        { value: "sunset", label: "夕暮れ" },
        { value: "neon", label: "ネオンの夜" },
      ],
    },
    { type: "toggle", key: "rotate", label: "環境を回す", value: true },
    {
      type: "range",
      key: "intensity",
      label: "環境光の強さ",
      min: 0,
      max: 2,
      step: 0.05,
      value: 1,
    },
    {
      type: "toggle",
      key: "direct",
      label: "直接光（ステージの照明）も使う",
      value: false,
    },
  ],
  legend: [{ color: palette.muted, label: "照明は環境マップのみ" }],
  setup(context) {
    const { scene, params, renderer } = context;
    const pmrem = new PMREMGenerator(renderer);
    const environments: Record<string, Texture> = {
      studio: context.track(
        pmrem.fromScene(new RoomEnvironment(), 0.04).texture
      ),
      sunset: context.track(pmrem.fromScene(sunsetScene(), 0.02).texture),
      neon: context.track(pmrem.fromScene(neonScene(), 0.02).texture),
    };
    pmrem.dispose();
    const previous = {
      environment: scene.environment,
      background: scene.background,
      intensity: scene.environmentIntensity,
      fog: scene.fog,
    };
    scene.fog = null;
    const lights = scene.children.filter(
      (child): child is Light => child instanceof Light
    );

    const sphere = new SphereGeometry(RADIUS, 64, 32);
    for (const { metal, y, z, text } of ROWS) {
      for (const [column, roughness] of ROUGHNESS.entries()) {
        const mesh = new Mesh(
          sphere,
          new MeshStandardMaterial({
            color: metal ? "#f2f2f2" : "#e8e4dc",
            metalness: metal ? 1 : 0,
            roughness,
          })
        );
        mesh.position.set(columnX(column), y, z);
        mesh.castShadow = true;
        mesh.receiveShadow = true;
        scene.add(mesh);
      }
      const label = context.label(text);
      label.position.set(columnX(0) - 0.8, y, z);
      scene.add(label);
    }
    for (const [column, roughness] of ROUGHNESS.entries()) {
      const label = context.label(`粗さ ${roughness}`, {
        tone: "muted",
        // 狭い画面では隣と重なるので、1 つおきに出す
        short: column % 2 === 0 ? String(roughness) : "",
      });
      label.position.set(columnX(column), STEP + RADIUS * 2 + 0.2, -0.1);
      scene.add(label);
    }
    const step = new Mesh(
      new BoxGeometry(4.5, STEP, 0.8),
      new MeshStandardMaterial({ color: "#8f8a83", roughness: 0.9 })
    );
    step.position.set(columnX(2), STEP / 2, -0.1);
    step.receiveShadow = true;
    step.castShadow = true;
    scene.add(step);
    const statue = new Mesh(
      new TorusKnotGeometry(0.56, 0.19, 256, 32),
      new MeshStandardMaterial({
        color: "#e8b86a",
        metalness: 1,
        roughness: 0.2,
      })
    );
    statue.position.set(2.7, 0.98, 0.2);
    statue.castShadow = true;
    scene.add(statue);
    let angle = 0;

    return {
      update({ dt }) {
        if (params["rotate"] === true) {
          angle += dt * 0.25;
        }
        const selected = String(params["environment"]);
        const environment =
          environments[selected] ?? environments["studio"] ?? null;
        scene.environment = environment;
        const intensity = Number(params["intensity"]);
        scene.background = environment;
        scene.backgroundBlurriness = 0.12;
        scene.backgroundIntensity = 0.4 * intensity;
        scene.environmentIntensity = intensity;
        scene.environmentRotation.y = angle;
        scene.backgroundRotation.y = angle;
        const direct = params["direct"] === true;
        for (const light of lights) {
          light.visible = direct;
        }
        statue.rotation.y = angle * 0.6;
        context.readout(
          "光源",
          direct ? "環境マップ + 直接光" : "環境マップのみ"
        );
        context.caption(describe(selected, intensity, direct));
      },
      dispose() {
        scene.environment = previous.environment;
        scene.background = previous.background;
        scene.environmentIntensity = previous.intensity;
        scene.fog = previous.fog;
        scene.backgroundBlurriness = 0;
        scene.backgroundIntensity = 1;
        scene.environmentRotation.set(0, 0, 0);
        scene.backgroundRotation.set(0, 0, 0);
        for (const light of lights) {
          light.visible = true;
        }
      },
    };
  },
};
