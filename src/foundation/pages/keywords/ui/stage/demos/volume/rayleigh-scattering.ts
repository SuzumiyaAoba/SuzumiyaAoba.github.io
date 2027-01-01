import {
  BoxGeometry,
  CircleGeometry,
  Color,
  ConeGeometry,
  DirectionalLight,
  DoubleSide,
  HemisphereLight,
  Mesh,
  SphereGeometry,
  Vector3,
} from "three";
import { atmosphereSky, sunlightColor } from "../../atmosphere";
import { palette, smoothstep, standard } from "../../kit";
import type { DemoModule, DemoParams } from "../../types";

const DEGREE = Math.PI / 180;
/** 太陽の方角。正面（奥）から右へ測る。 */
const AZIMUTH = 74 * DEGREE;
const LOWEST = -4;
const HIGHEST = 70;
/** 空気に混じるちりの量。視界のかすみは小さく抑えておく。 */
const DUST = 0.35;
/** 軌道から見るときの太陽の向き。地球の縁から昇る位置に置く。 */
const SPACE_SUN = new Vector3(
  Math.sin(13 * DEGREE) * Math.cos(-17.6 * DEGREE),
  Math.sin(-17.6 * DEGREE),
  -Math.cos(13 * DEGREE) * Math.cos(-17.6 * DEGREE)
);

const describe = (params: DemoParams, elevation: number) => {
  if (Number(params["air"]) < 0.05) {
    return "空気がないと光を散らすものがなく、昼でも空は黒い。月から見た空がこの状態にあたる。";
  }
  if (params["flat"] === true) {
    return "全色を同じだけ散乱させた状態。空は青くならず、太陽が低くなっても光は赤くならない。";
  }
  if (params["view"] === "space") {
    return "高度 420 km から見た日の出。大気は地球の縁を包む薄い層で、上は青く、長い距離を通った下の光は橙になる。";
  }
  if (elevation < 0) {
    return "太陽が地平線の下にある状態。1 回の散乱だけを計算しているので、実際の薄明より暗くなる。";
  }
  if (elevation < 14) {
    return "太陽が低いと、光は大気の中を長く通る。途中で青い光が横へ散らされて減り、建物には赤や橙の光が届く。";
  }
  return "空気の分子は、波長の短い青い光ほど強く散乱する。空のどこを見ても、散乱された青い光が目に届くので空は青い。";
};

export const demo: DemoModule = {
  alt: "空気の分子による光の散乱（レイリー散乱）で空の色を計算するデモ。波長の短い青い光ほど強く散乱されるので、昼の空は青い。太陽が低くなると、光は長い距離の大気を通るうちに青が散らされて減り、残った赤や橙が夕焼けになる。地上の白い建物も、届く日光の色に合わせて染まる。",
  camera: { position: [0, 1.5, 7], target: [0, 2.1, -4], fov: 48 },
  studio: false,
  controls: [
    {
      type: "range",
      key: "elevation",
      label: "太陽の高さ",
      min: LOWEST,
      max: HIGHEST,
      step: 0.5,
      value: 8,
      format: (value) => `${value}°`,
    },
    { type: "toggle", key: "cycle", label: "一日を再生", value: false },
    {
      type: "range",
      key: "air",
      label: "空気の量（倍率）",
      min: 0,
      max: 4,
      step: 0.05,
      value: 1,
    },
    {
      type: "toggle",
      key: "flat",
      label: "波長による違いをなくす",
      value: false,
      hint: "赤・緑・青を同じ割合で散乱させます。",
    },
    {
      type: "select",
      key: "view",
      label: "視点",
      value: "ground",
      options: [
        { value: "ground", label: "地上" },
        { value: "space", label: "宇宙" },
      ],
    },
  ],
  legend: [{ color: palette.sky, label: "青は赤の約 5.7 倍散乱される" }],
  setup(context) {
    const { scene, params } = context;
    const { uniforms } = atmosphereSky(context);
    const sunLight = new DirectionalLight("#ffffff", 3);
    sunLight.castShadow = true;
    sunLight.shadow.mapSize.set(2048, 2048);
    sunLight.shadow.camera.left = -9;
    sunLight.shadow.camera.right = 9;
    sunLight.shadow.camera.top = 9;
    sunLight.shadow.camera.bottom = -9;
    sunLight.shadow.camera.far = 40;
    sunLight.shadow.bias = -0.0004;
    sunLight.shadow.normalBias = 0.02;
    const skyLight = new HemisphereLight("#ffffff", "#8a8578", 0.6);
    scene.add(sunLight, skyLight);

    const groundMaterial = standard("#8d8a78", { roughness: 1, metalness: 0 });
    const ground = new Mesh(new CircleGeometry(180, 96), groundMaterial);
    ground.rotation.x = -Math.PI / 2;
    // 白い建物と球
    const white = standard("#f4f2ec", { roughness: 0.7, metalness: 0 });
    white.shadowSide = DoubleSide;
    const house = new Mesh(new BoxGeometry(1.7, 1.1, 1.4), white);
    house.position.set(-2.1, 0.55, -0.4);
    const roof = new Mesh(
      new ConeGeometry(1.42, 0.8, 4),
      standard("#c9c1b4", { roughness: 0.8, metalness: 0 })
    );
    roof.position.set(-2.1, 1.5, -0.4);
    const tower = new Mesh(new BoxGeometry(0.7, 2.7, 0.7), white);
    tower.position.set(-0.3, 1.35, -2.4);
    // 日の当たる壁が手前から見える向きに回す
    house.rotation.y = -18 * DEGREE;
    roof.rotation.y = (45 - 18) * DEGREE;
    tower.rotation.y = -26 * DEGREE;
    const ball = new Mesh(new SphereGeometry(0.62, 64, 32), white);
    ball.position.set(1.35, 0.62, 0.5);
    const groundObjects = [ground, house, roof, tower, ball];
    for (const mesh of groundObjects) {
      mesh.castShadow = mesh !== ground;
      mesh.receiveShadow = true;
      scene.add(mesh);
    }
    const sun = new Vector3();
    const color = new Color();
    const blueSky = new Color(0.36, 0.55, 1);
    const ocean = new Color(0.03, 0.06, 0.1);
    let phase = 0;
    let elevation = Number(params["elevation"]);

    return {
      change(key) {
        if (key === "elevation") {
          context.setParam("cycle", false);
        }
        if (key === "cycle") {
          if (params["cycle"] === true) {
            // いまの高さから続ける
            const level = (elevation - LOWEST) / (HIGHEST - LOWEST);
            phase = Math.asin(Math.min(1, Math.max(-1, level * 2 - 1)));
          } else {
            context.setParam("elevation", Math.round(elevation * 2) / 2);
          }
        }
      },
      update({ dt }) {
        if (params["cycle"] === true) {
          phase += dt * 0.12;
          elevation =
            LOWEST + (Math.sin(phase) * 0.5 + 0.5) * (HIGHEST - LOWEST);
        } else {
          elevation = Number(params["elevation"]);
        }
        const angle = elevation * DEGREE;
        sun.set(
          Math.sin(AZIMUTH) * Math.cos(angle),
          Math.sin(angle),
          -Math.cos(AZIMUTH) * Math.cos(angle)
        );
        const air = Number(params["air"]);
        const flat = params["flat"] === true;
        const space = params["view"] === "space";
        uniforms.uSun.value.copy(space ? SPACE_SUN : sun);
        const dust = DUST * Math.min(1, air);
        uniforms.uRayleighScale.value = air;
        uniforms.uMieScale.value = dust;
        uniforms.uFlat.value = flat ? 1 : 0;
        uniforms.uSpace.value = space ? 1 : 0;
        // 日が沈むほど露出を上げる（目やカメラの順応にあたる）
        uniforms.uExposure.value = space
          ? 1.6
          : 1 + 5 * (1 - smoothstep(LOWEST, 2, elevation));
        for (const mesh of groundObjects) {
          mesh.visible = !space;
        }
        sunlightColor(sun, air, dust, color, flat);
        // 地面の奥の端が、大気の計算が描く地平線の色とつながるようにする
        if (space) {
          uniforms.uGround.value.copy(ocean);
        } else {
          uniforms.uGround.value
            .copy(groundMaterial.color)
            .multiply(color)
            .multiplyScalar(0.47);
        }
        sunLight.color.copy(color);
        sunLight.intensity = elevation > 0 ? 4.4 : 0;
        sunLight.position.copy(sun).multiplyScalar(14);
        // 空からの光は、空気が多く太陽が高いほど明るい
        skyLight.color.copy(blueSky).lerp(color, flat ? 1 : 0.35);
        skyLight.intensity =
          (1 - Math.exp(-air * 1.5)) *
          (0.1 + 1.6 * Math.max(0, Math.sin(angle)) ** 0.5);
        context.readout("太陽の高さ", space ? "" : `${elevation.toFixed(1)}°`);
        context.readout(
          "地上に届く日光（R/G/B）",
          space
            ? ""
            : `${[color.r, color.g, color.b]
                .map((value) => Math.round(value * 100))
                .join(" / ")}%`
        );
        context.caption(describe(params, elevation));
      },
    };
  },
};
