import {
  CylinderGeometry,
  DataTexture,
  ExtrudeGeometry,
  Group,
  Mesh,
  MeshPhysicalMaterial,
  PointLight,
  RepeatWrapping,
  RGBAFormat,
  Shape,
  SphereGeometry,
  Vector2,
} from "three";
import type { Material } from "three";
import { RoundedBoxGeometry } from "three/addons/geometries/RoundedBoxGeometry.js";
import { toCreasedNormals } from "three/addons/utils/BufferGeometryUtils.js";
import { marker, palette, perlin2, rng, standard } from "../../kit";
import type { DemoModule } from "../../types";

const SIZE = 256;

/** メタリック塗装の粒子（ランダムな向きの小さな鏡）を表す法線マップ。 */
function flakeNormals() {
  const random = rng(8);
  const data = new Uint8Array(SIZE * SIZE * 4);
  for (let index = 0; index < SIZE * SIZE; index++) {
    const x = (random() - 0.5) * 1.2;
    const y = (random() - 0.5) * 1.2;
    const z = Math.sqrt(Math.max(0, 1 - x * x - y * y));
    data[index * 4] = (x * 0.5 + 0.5) * 255;
    data[index * 4 + 1] = (y * 0.5 + 0.5) * 255;
    data[index * 4 + 2] = (z * 0.5 + 0.5) * 255;
    data[index * 4 + 3] = 255;
  }
  const texture = new DataTexture(data, SIZE, SIZE, RGBAFormat);
  texture.wrapS = RepeatWrapping;
  texture.wrapT = RepeatWrapping;
  texture.repeat.set(6, 6);
  texture.needsUpdate = true;
  return texture;
}

/** 塗膜表面のゆるやかなうねり（ゆず肌）。 */
function orangePeel() {
  const data = new Uint8Array(SIZE * SIZE * 4);
  const height = (x: number, y: number) =>
    perlin2((x / SIZE) * 24, (y / SIZE) * 24) +
    perlin2((x / SIZE) * 48, (y / SIZE) * 48) * 0.5;
  for (let y = 0; y < SIZE; y++) {
    for (let x = 0; x < SIZE; x++) {
      const dx = (height(x + 1, y) - height(x - 1, y)) * 3;
      const dy = (height(x, y + 1) - height(x, y - 1)) * 3;
      const length = Math.hypot(dx, dy, 1);
      const index = (y * SIZE + x) * 4;
      data[index] = ((-dx / length) * 0.5 + 0.5) * 255;
      data[index + 1] = ((-dy / length) * 0.5 + 0.5) * 255;
      data[index + 2] = ((1 / length) * 0.5 + 0.5) * 255;
      data[index + 3] = 255;
    }
  }
  const texture = new DataTexture(data, SIZE, SIZE, RGBAFormat);
  texture.wrapS = RepeatWrapping;
  texture.wrapT = RepeatWrapping;
  texture.repeat.set(2, 2);
  texture.needsUpdate = true;
  return texture;
}

const WHEEL_X = 0.98;
const WHEEL_RADIUS = 0.3;

/** 横から見た輪郭を車幅の方向へ押し出し、角を丸める。 */
function extruded(shape: Shape, width: number, bevel: number) {
  const geometry = new ExtrudeGeometry(shape, {
    depth: width - bevel * 2,
    bevelThickness: bevel,
    bevelSize: bevel,
    bevelOffset: -bevel,
    bevelSegments: 8,
    curveSegments: 32,
  });
  geometry.translate(0, 0, bevel - width / 2);
  return toCreasedNormals(geometry, Math.PI / 5);
}

/** 車体の下半分。ホイールアーチを切り欠き、ボンネットとトランクに丸みを付ける。 */
function lowerBody() {
  const bottom = 0.26;
  const arch = WHEEL_RADIUS + 0.08;
  const shape = new Shape();
  shape.moveTo(-1.6, bottom);
  shape.lineTo(-WHEEL_X - arch, bottom);
  shape.absarc(-WHEEL_X, bottom, arch, Math.PI, 0, true);
  shape.lineTo(WHEEL_X - arch, bottom);
  shape.absarc(WHEEL_X, bottom, arch, Math.PI, 0, true);
  shape.lineTo(1.62, bottom);
  shape.quadraticCurveTo(1.78, 0.42, 1.68, 0.58);
  shape.quadraticCurveTo(1.35, 0.8, 0.66, 0.86);
  shape.lineTo(-1.15, 0.9);
  shape.quadraticCurveTo(-1.66, 0.88, -1.7, 0.66);
  shape.quadraticCurveTo(-1.74, 0.4, -1.6, bottom);
  return extruded(shape, 1.36, 0.1);
}

/** 窓の部分。前後のガラスを寝かせる。 */
function greenhouse() {
  const shape = new Shape();
  shape.moveTo(0.78, 0.8);
  shape.quadraticCurveTo(0.42, 1.18, 0.12, 1.26);
  shape.quadraticCurveTo(-0.35, 1.34, -0.72, 1.24);
  shape.quadraticCurveTo(-1.1, 1.08, -1.34, 0.8);
  shape.lineTo(0.78, 0.8);
  return extruded(shape, 1.12, 0.08);
}

/** 屋根。窓の上にかぶせる薄い板。 */
function roof() {
  const shape = new Shape();
  shape.moveTo(0.26, 1.2);
  shape.quadraticCurveTo(0.2, 1.28, 0.1, 1.3);
  shape.quadraticCurveTo(-0.35, 1.385, -0.73, 1.285);
  shape.quadraticCurveTo(-0.9, 1.23, -0.98, 1.12);
  shape.lineTo(-0.9, 1.08);
  shape.quadraticCurveTo(-0.35, 1.28, 0.2, 1.17);
  shape.lineTo(0.26, 1.2);
  return extruded(shape, 1.17, 0.025);
}

const colors = {
  red: "#b3131b",
  blue: "#0f3d8c",
  green: "#1c5e3a",
  black: "#141518",
} as const;
type ColorKey = keyof typeof colors;
const isColor = (value: unknown): value is ColorKey =>
  typeof value === "string" && Object.hasOwn(colors, value);

function describe(coat: number, coatRoughness: number) {
  if (coat < 0.05) {
    return "車体を塗装だけにした状態。メタリックの下地は粗いので、ハイライトが広くぼんやりして艶がない。";
  }
  return coatRoughness > 0.35
    ? "塗膜まで粗くすると、くっきりした反射がにじむ。下地のハイライトと重なり、2 層の違いが見えなくなる。"
    : "透明な塗膜がくっきり反射し、塗膜を通り抜けた光が下地で広くぼんやり反射する。2 層の反射の足し算が艶になる。";
}

export const demo: DemoModule = {
  alt: "車の塗装を題材にしたクリアコートのデモ。下地のメタリック塗装は粗く、細かな粒子がきらめく広いハイライトを作る。その上に透明で滑らかな塗膜を 1 層重ねると、鏡のようにくっきりしたハイライトと映り込みが加わり、深い艶が出る。手前の 3 つの球で、塗装のみ・クリアコート・ゆず肌（塗膜のうねり）を比べられる。",
  camera: { position: [3.2, 2.2, 5.4], target: [0.1, 0.55, 0.3] },
  controls: [
    {
      type: "range",
      key: "clearcoat",
      label: "クリアコートの強さ（車体）",
      min: 0,
      max: 1,
      step: 0.01,
      value: 1,
    },
    {
      type: "range",
      key: "coatRoughness",
      label: "塗膜の粗さ",
      min: 0,
      max: 0.6,
      step: 0.01,
      value: 0.04,
    },
    {
      type: "select",
      key: "color",
      label: "塗装の色",
      value: "red",
      options: [
        { value: "red", label: "赤" },
        { value: "blue", label: "青" },
        { value: "green", label: "緑" },
        { value: "black", label: "黒" },
      ],
    },
    { type: "toggle", key: "flakes", label: "メタリックの粒子", value: true },
    { type: "toggle", key: "orbit", label: "光を動かす", value: true },
  ],
  legend: [{ color: palette.amber, label: "点光源" }],
  setup(context) {
    const { scene, params } = context;
    scene.environmentIntensity = 0.6;
    const flakes = context.track(flakeNormals());
    const peel = context.track(orangePeel());
    const paint = () =>
      new MeshPhysicalMaterial({
        color: colors.red,
        metalness: 0.55,
        roughness: 0.45,
        normalMap: flakes,
        normalScale: new Vector2(0.25, 0.25),
        clearcoat: 1,
        clearcoatRoughness: 0.04,
      });
    const carPaint = paint();

    const car = new Group();
    const glass = new MeshPhysicalMaterial({
      color: "#0b0f16",
      metalness: 0,
      roughness: 0.05,
      clearcoat: 1,
    });
    car.add(
      new Mesh(lowerBody(), carPaint),
      new Mesh(greenhouse(), glass),
      new Mesh(roof(), carPaint)
    );
    const tire = standard("#141414", { roughness: 0.9 });
    const hub = standard("#9aa3ad", { metalness: 0.9, roughness: 0.3 });
    const rubber = new CylinderGeometry(WHEEL_RADIUS, WHEEL_RADIUS, 0.2, 40);
    const cap = new CylinderGeometry(0.19, 0.19, 0.215, 32);
    const lampGeometry = new RoundedBoxGeometry(0.06, 0.09, 0.26, 4, 0.03);
    const add = (
      geometry: CylinderGeometry | RoundedBoxGeometry,
      material: Material,
      at: readonly [number, number, number]
    ) => {
      const mesh = new Mesh(geometry, material);
      mesh.position.set(at[0], at[1], at[2]);
      car.add(mesh);
      return mesh;
    };
    const headlight = standard("#fff3d6", { emissive: 0.9 });
    const taillight = standard("#ff3b30", { emissive: 0.7 });
    for (const side of [-1, 1]) {
      for (const x of [-WHEEL_X, WHEEL_X]) {
        add(rubber, tire, [x, WHEEL_RADIUS, side * 0.57]).rotation.x =
          Math.PI / 2;
        add(cap, hub, [x, WHEEL_RADIUS, side * 0.57]).rotation.x = Math.PI / 2;
      }
      add(lampGeometry, headlight, [1.66, 0.6, side * 0.46]).rotation.z = 0.7;
      add(lampGeometry, taillight, [-1.71, 0.68, side * 0.46]);
    }
    car.traverse((object) => {
      object.castShadow = true;
    });
    car.position.set(0, 0, -0.6);
    scene.add(car);

    // 比較用の球
    const baseOnly = paint();
    baseOnly.clearcoat = 0;
    const coated = paint();
    const peeled = paint();
    peeled.clearcoatNormalMap = peel;
    peeled.clearcoatNormalScale = new Vector2(0.22, 0.22);
    const swatches = [
      { material: baseOnly, label: "塗装のみ", short: "塗装" },
      { material: coated, label: "クリアコート", short: "塗膜" },
      { material: peeled, label: "ゆず肌の塗膜", short: "ゆず肌" },
    ];
    const sphere = new SphereGeometry(0.34, 96, 64);
    for (const [index, swatch] of swatches.entries()) {
      const mesh = new Mesh(sphere, swatch.material);
      mesh.position.set(-1.3 + index * 1.2, 0.34, 1.5);
      mesh.castShadow = true;
      // 車体に重ならないよう、球の手前の床に置く
      const label = context.label(swatch.label, {
        tone: "muted",
        short: swatch.short,
      });
      label.position.set(-1.3 + index * 1.2, 0, 2.1);
      scene.add(mesh, label);
    }

    const light = new PointLight("#fff4e0", 9, 10, 1.5);
    const bulb = marker(palette.amber, 0.06);
    scene.add(light, bulb);
    let angle = 0.4;

    return {
      update({ dt }) {
        if (params["orbit"] === true) {
          angle += dt * 0.5;
        }
        light.position.set(
          Math.cos(angle) * 3,
          2.3,
          Math.sin(angle) * 2.4 + 0.4
        );
        bulb.position.copy(light.position);
        const color =
          colors[isColor(params["color"]) ? params["color"] : "red"];
        const coat = Number(params["clearcoat"]);
        const coatRoughness = Number(params["coatRoughness"]);
        const flakeScale = params["flakes"] === true ? 0.14 : 0;
        for (const material of [carPaint, baseOnly, coated, peeled]) {
          material.color.set(color);
          material.normalScale.setScalar(flakeScale);
          material.clearcoatRoughness = coatRoughness;
        }
        carPaint.clearcoat = coat;
        context.readout("車体のクリアコート", coat.toFixed(2));
        context.readout("塗膜の粗さ", coatRoughness.toFixed(2));
        context.caption(describe(coat, coatRoughness));
      },
    };
  },
};
