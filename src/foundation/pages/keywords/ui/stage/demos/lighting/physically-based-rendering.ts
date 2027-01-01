import {
  BoxGeometry,
  CircleGeometry,
  Group,
  Mesh,
  MeshStandardMaterial,
  SphereGeometry,
  TorusGeometry,
  Vector3,
} from "three";
import { cookTorrance, lobeMesh, reflectedFraction } from "../../brdf";
import { arrow, palette, standard } from "../../kit";
import type { DemoModule } from "../../types";
import { isHudOverStage, shiftScene } from "../../widgets";

const ROUGHNESS = [0.05, 0.25, 0.5, 0.75, 1] as const;
const RADIUS = 0.4;
const ALBEDO = 0.8;
/** 奥の列を載せる段の高さ。手前の列に隠れないようにする。 */
const STEP = 0.78;
const ROWS = [
  { metal: false, y: 0, z: 0.75, text: "非金属" },
  { metal: true, y: STEP, z: -0.45, text: "金属" },
] as const;
const columnX = (column: number) => -3.4 + column * 0.9;
const DEGREE = Math.PI / 180;

/** BRDF の図の置き場所。広い画面では球の右、狭い画面では球の手前に置いて、球を大きく見せる。 */
const LAYOUTS = {
  wide: {
    position: [0.2, 3.2, 7.8],
    target: [0.2, 0.62, 0],
    chart: new Vector3(2.9, 0.02, 0),
    scale: 1,
    label: new Vector3(0, 1.8, 0),
  },
  narrow: {
    position: [-1.93, 5, 9.6],
    target: [-1.93, 0.25, 1.3],
    chart: new Vector3(-1.5, 0.02, 2.75),
    scale: 0.9,
    label: new Vector3(-2.35, 0, -0.35),
  },
} as const;

function describe(metal: boolean, part: string) {
  if (part === "diffuse") {
    return metal
      ? "金属に入った光はすぐ吸収されるので、拡散反射はない。"
      : "拡散反射は、中に入った光が散らばって出てくる成分。どの方向へもほぼ均等に返る。";
  }
  if (part === "specular") {
    return "鏡面反射は、表面で跳ね返る成分。鏡の反射方向（水色）の周りに集まり、粗いほど広がる。";
  }
  return metal
    ? "金属は拡散反射がなく、鏡面反射に金属自身の色が付く。粗いほど反射の山は低く広がる。"
    : "非金属は表面で数 % を鏡面反射し、残りを内部で散らして返す。合計が入ってきた光を超えることはない。";
}

export const demo: DemoModule = {
  alt: "粗さと金属度を変えた球を同じ照明の下に並べた PBR のデモ。右側には、ある向きから光が当たったときに、表面がどの方向へどれだけ光を返すか（BRDF）を立体の形で表示している。粗いほど反射は広く弱く、滑らかなほど鏡のような向きに鋭く集まる。金属は拡散反射を持たず、反射に自分の色が付く。",
  camera: LAYOUTS.wide,
  controls: [
    {
      type: "range",
      key: "roughness",
      label: "粗さ（右の BRDF）",
      min: 0.05,
      max: 1,
      step: 0.01,
      value: 0.35,
    },
    { type: "toggle", key: "metal", label: "金属", value: false },
    {
      type: "range",
      key: "incidence",
      label: "光の入射角",
      min: 0,
      max: 80,
      step: 1,
      value: 45,
      format: (value) => `${value}°`,
    },
    {
      type: "select",
      key: "part",
      label: "BRDF の成分",
      value: "both",
      options: [
        { value: "both", label: "合計" },
        { value: "diffuse", label: "拡散のみ" },
        { value: "specular", label: "鏡面のみ" },
      ],
    },
    {
      type: "toggle",
      key: "ibl",
      label: "周囲の映り込み（環境光）",
      value: true,
    },
  ],
  legend: [
    { color: palette.amber, label: "入射する光" },
    { color: palette.lime, label: "選んだ設定に対応する球" },
  ],
  setup(context) {
    const { scene, params } = context;
    const balls: { mesh: Mesh; roughness: number; metal: boolean }[] = [];
    const geometry = new SphereGeometry(RADIUS, 64, 32);
    for (const { metal, y, z, text } of ROWS) {
      for (const [column, roughness] of ROUGHNESS.entries()) {
        const mesh = new Mesh(
          geometry,
          new MeshStandardMaterial({
            color: metal ? "#e6b86a" : "#d4553a",
            roughness,
            metalness: metal ? 1 : 0,
          })
        );
        mesh.position.set(columnX(column), y + RADIUS, z);
        mesh.castShadow = true;
        scene.add(mesh);
        balls.push({ mesh, roughness, metal });
      }
      const label = context.label(text);
      label.position.set(columnX(0) - 0.9, y + RADIUS, z);
      scene.add(label);
    }
    for (const [column, roughness] of ROUGHNESS.entries()) {
      const label = context.label(`粗さ ${roughness}`, {
        tone: "muted",
        // 狭い画面では隣と重なるので、1 つおきに出す
        short: column % 2 === 0 ? String(roughness) : "",
      });
      label.position.set(columnX(column), STEP + RADIUS * 2 + 0.22, -0.45);
      scene.add(label);
    }
    const step = new Mesh(
      new BoxGeometry(4.9, STEP, 1),
      standard("#2c2926", { roughness: 0.9 })
    );
    step.position.set(columnX(2), STEP / 2, -0.45);
    step.castShadow = true;
    step.receiveShadow = true;
    scene.add(step);
    const marker = new Mesh(
      new TorusGeometry(0.5, 0.025, 12, 64),
      standard(palette.lime, { emissive: 0.8 })
    );
    marker.rotation.x = Math.PI / 2;
    scene.add(marker);

    // BRDF の立体表示。中心を原点とする
    const chart = new Group();
    const patch = new Mesh(
      new CircleGeometry(1.5, 64),
      standard("#2a3342", { roughness: 0.8 })
    );
    patch.rotation.x = -Math.PI / 2;
    const lobe = lobeMesh({ radius: 1.35 });
    lobe.position.y = 0.01;
    const incoming = arrow(palette.amber, { radius: 0.03, emissive: 0.8 });
    const mirror = arrow(palette.sky, { radius: 0.015, emissive: 0.5 });
    const lobeLabel = context.label("BRDF：反射の分布", { size: "md" });
    chart.add(patch, lobe, incoming, mirror, lobeLabel);
    scene.add(chart);
    shiftScene(context, {
      wide: { right: 0, down: 0 },
      narrow: { right: 0, down: 0, zoom: 1.95 },
    });
    let layout: (typeof LAYOUTS)[keyof typeof LAYOUTS] | null = null;
    context.onResize(() => {
      const next = LAYOUTS[isHudOverStage() ? "wide" : "narrow"];
      if (next === layout) {
        return;
      }
      layout = next;
      chart.position.copy(next.chart);
      chart.scale.setScalar(next.scale);
      lobeLabel.position.copy(next.label);
      context.setView(next.position, next.target);
    });
    const normal = new Vector3(0, 1, 0);
    const light = new Vector3();
    const start = new Vector3();
    let signature = "";

    return {
      update() {
        const roughness = Number(params["roughness"]);
        const metal = params["metal"] === true;
        const incidence = Number(params["incidence"]) * DEGREE;
        const part = String(params["part"]);
        scene.environmentIntensity = params["ibl"] === true ? 0.9 : 0;
        light.set(-Math.sin(incidence), Math.cos(incidence), 0);
        const key = [roughness, metal, incidence, part].join(",");
        if (key !== signature) {
          signature = key;
          const surface = {
            roughness,
            metalness: metal ? 1 : 0,
            albedo: ALBEDO,
            diffuse: part !== "specular",
            specular: part !== "diffuse",
          };
          lobe.update((view) => cookTorrance(normal, light, view, surface));
          lobe.visible = !(metal && part === "diffuse");
          context.readout(
            "返る光の割合（全方向の合計）",
            `${(reflectedFraction(light.y, surface) * 100).toFixed(0)}%`
          );
        }
        start.copy(light).multiplyScalar(1.9);
        incoming.set(start, light.clone().multiplyScalar(-1.85));
        mirror.set(
          lobe.position,
          new Vector3(
            Math.sin(incidence),
            Math.cos(incidence),
            0
          ).multiplyScalar(1.7)
        );
        // 選んだ設定に最も近い球に印を付ける
        let [nearest] = balls;
        for (const ball of balls) {
          if (
            ball.metal === metal &&
            (!nearest ||
              nearest.metal !== metal ||
              Math.abs(ball.roughness - roughness) <
                Math.abs(nearest.roughness - roughness))
          ) {
            nearest = ball;
          }
        }
        if (nearest) {
          marker.position.copy(nearest.mesh.position);
          marker.position.y -= RADIUS - 0.03;
        }
        context.readout("粗さ", roughness.toFixed(2));
        context.readout("金属度", metal ? "1（金属）" : "0（非金属）");
        context.caption(describe(metal, part));
      },
    };
  },
};
