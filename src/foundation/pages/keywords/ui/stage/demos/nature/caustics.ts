import {
  CanvasTexture,
  Mesh,
  RepeatWrapping,
  SphereGeometry,
  SRGBColorSpace,
  Vector3,
} from "three";
import { causticMap, refractDown } from "../../caustics";
import { palette, segments, standard } from "../../kit";
import { cutawayPool, poolSun } from "../../pool";
import type { DemoModule, DemoParams } from "../../types";
import { waterBlock } from "../../water";
import {
  gerstnerPoint,
  gerstnerShape,
  waveSet,
  waveUniforms,
} from "../../waves";

const WIDTH = 9;
const LENGTH = 6.4;
/** プールの底の高さと、水面から上に出る壁の高さ。 */
const FLOOR = 0.2;
const RIM = 0.3;
const RAY_COUNT = 34;

/** プールのタイル。1 枚の画像で 8×8 枚。 */
function tileTexture() {
  const canvas = document.createElement("canvas");
  canvas.width = 512;
  canvas.height = 512;
  const paint = canvas.getContext("2d");
  if (paint) {
    paint.fillStyle = "#7d9ba3";
    paint.fillRect(0, 0, 512, 512);
    for (let index = 0; index < 64; index++) {
      const shade = ((index * 37) % 11) - 5;
      paint.fillStyle = `hsl(193 38% ${78 + shade * 0.7}%)`;
      paint.fillRect(
        (index % 8) * 64 + 2,
        Math.floor(index / 8) * 64 + 2,
        60,
        60
      );
    }
  }
  const texture = new CanvasTexture(canvas);
  texture.colorSpace = SRGBColorSpace;
  texture.wrapS = RepeatWrapping;
  texture.wrapT = RepeatWrapping;
  texture.anisotropy = 8;
  return texture;
}

const describe = (params: DemoParams, focus: number) => {
  if (params["method"] === "scroll") {
    return "網目の模様を 2 枚ずらして流し、暗い方を取って底に重ねている。水面の波や水深とは連動しない。";
  }
  if (params["method"] === "none") {
    return "太陽の光をそのまま当てた状態。底は一様に明るく、水があるようには見えにくい。";
  }
  const depth = Number(params["depth"]);
  if (Number(params["height"]) === 0) {
    return "水面が平らだと、光はどこも同じだけ曲がる。束の広さが変わらないので、模様は出ない。";
  }
  if (depth < focus * 0.55) {
    return "光が集まりきる前に底へ届くので、明暗はぼんやりしている。深くするか、波を高くすると鋭くなる。";
  }
  if (depth > focus * 1.35) {
    return "いったん集まった光が、交差して広がりながら底に届く。網目が重なり合い、明暗の差は弱くなる。";
  }
  return "波の山がレンズのように光を集め、ちょうど底の近くで束が細くなる。集まった所が明るい網目になる。";
};

export const demo: DemoModule = {
  alt: "手前を切り取ったプールの底に、揺れる光の網目模様（コースティクス）ができる様子を見せるデモ。太陽の光は波打つ水面で曲がり、切り口に描いた光の経路が寄り集まった所で、底が明るく光る。光は底のボールや壁にも落ちている。模様の画像を流すだけの方法や、コースティクスなしの場合とも切り替えて比べられる。",
  camera: { position: [4.2, 6.3, 11.4], target: [0, 1.2, 0], fov: 35 },
  controls: [
    {
      type: "select",
      key: "method",
      label: "コースティクスの作り方",
      value: "refract",
      options: [
        { value: "refract", label: "屈折を計算する" },
        { value: "scroll", label: "模様を流す" },
        { value: "none", label: "なし" },
      ],
    },
    {
      type: "range",
      key: "height",
      label: "波の高さ",
      min: 0,
      max: 2,
      step: 0.05,
      value: 1,
      format: (value) => `${value.toFixed(2)} 倍`,
    },
    {
      type: "range",
      key: "depth",
      label: "水深",
      min: 0.6,
      max: 3.6,
      step: 0.05,
      value: 2.2,
      format: (value) => `${value.toFixed(2)} m`,
    },
    {
      type: "range",
      key: "sun",
      label: "太陽の高さ",
      min: 30,
      max: 90,
      step: 1,
      value: 72,
      format: (value) => `${value}°`,
    },
    { type: "toggle", key: "rays", label: "光の経路を表示", value: true },
    { type: "toggle", key: "surface", label: "水を表示", value: true },
  ],
  legend: [
    {
      color: palette.amber,
      label: "太陽の光の経路",
      when: [{ key: "rays", is: [true] }],
    },
  ],
  setup(context) {
    const { scene, params } = context;
    const waves = waveSet({
      seed: 11,
      wavelength: 1.6,
      amplitude: 0.04,
      spread: Math.PI,
    });
    const state = waveUniforms(waves);
    state.uWaveCount.value = 8;
    state.uSway.value = 0;
    const shape = gerstnerShape(state);
    const pool = waterBlock(context, {
      shape,
      width: WIDTH,
      length: LENGTH,
      depth: 1,
      level: FLOOR + 1,
      segments: 260,
      look: {
        absorption: [0.22, 0.05, 0.035],
        scatter: "#3aa7bd",
        turbidity: 0.05,
        ripple: 0,
        crest: 0.2,
      },
    });
    const caustics = causticMap(context, {
      shape,
      width: WIDTH,
      length: LENGTH,
      floor: FLOOR,
    });

    const { setWallTop } = cutawayPool(context, {
      width: WIDTH,
      length: LENGTH,
      floor: FLOOR,
      texture: context.track(tileTexture()),
      textureWidth: 2,
      caustics,
    });
    const ball = new Mesh(
      new SphereGeometry(0.55, 48, 32),
      caustics.receive(standard("#e9695f", { roughness: 0.45 }))
    );
    ball.position.set(2.6, FLOOR + 0.55, 1.5);
    ball.castShadow = true;
    ball.receiveShadow = true;
    scene.add(ball);

    const rays = segments([], palette.amber, { width: 1.4, opacity: 0.8 });
    pool.overlay.add(rays);
    const aimSun = poolSun(context, caustics, pool);
    const surfaceNormal = (x: number, z: number) => {
      const e = 0.01;
      const heightAt = (px: number, pz: number) =>
        gerstnerPoint(state, px, pz).y;
      return new Vector3(
        heightAt(x - e, z) - heightAt(x + e, z),
        2 * e,
        heightAt(x, z - e) - heightAt(x, z + e)
      ).normalize();
    };
    /** 切り口の近くの水面に等間隔で入る光を、底まで追う。 */
    const drawRays = (light: Vector3, depth: number) => {
      const level = FLOOR + depth;
      const points: Vector3[] = [];
      // 平らな水面なら、底に着くまでに横へ進む長さ
      const along = caustics.uniforms.uInside.value;
      const driftX = (along.x / -along.y) * depth;
      const driftZ = (along.z / -along.y) * depth;
      const z = LENGTH / 2 - 0.05 - driftZ;
      for (let index = 0; index < RAY_COUNT; index++) {
        const x =
          -WIDTH / 2 +
          0.3 +
          ((index + 0.5) / RAY_COUNT) * (WIDTH - 0.6 - driftX);
        const entry = new Vector3(x, level + gerstnerPoint(state, x, z).y, z);
        const inside = refractDown(light, surfaceNormal(x, z));
        points.push(
          entry.clone().addScaledVector(light, -0.9),
          entry,
          entry,
          entry.clone().addScaledVector(inside, (FLOOR - entry.y) / inside.y)
        );
      }
      rays.setPoints(points);
    };
    /**
     * 光がいちばん集まる深さの目安。水面の曲がり方（曲率）が強いほど浅い。
     * 係数は、同じ波で底の明暗の差を水深ごとに計算し、最大になる深さに合わせた。
     */
    const focusDepth = () => {
      let sum = 0;
      for (const wave of state.uWaves.value.slice(0, state.uWaveCount.value)) {
        const bend = wave.w * state.uAmplitudeScale.value * wave.z ** 2;
        sum += (bend * bend) / 2;
      }
      return 4.9 / Math.max(Math.sqrt(sum), 1e-3);
    };

    const methods: Readonly<Record<string, number>> = {
      refract: 0,
      scroll: 1,
      none: 2,
    };
    return {
      update({ dt }) {
        state.uTime.value += dt;
        state.uAmplitudeScale.value = Number(params["height"]);
        const depth = Number(params["depth"]);
        pool.setDepth(depth);
        setWallTop(FLOOR + depth + RIM);
        const light = aimSun(Number(params["sun"]), depth);
        const method = String(params["method"]);
        caustics.uniforms.uMethod.value = methods[method] ?? 0;
        caustics.uniforms.uClock.value += dt;
        if (method === "refract") {
          caustics.render();
        }
        pool.mesh.visible = params["surface"] === true;
        pool.advance(dt);
        rays.visible = params["rays"] === true;
        if (rays.visible) {
          drawRays(light, depth);
        }
        const focus = focusDepth();
        const flat = Number(params["height"]) === 0;
        context.readout("水深", `${depth.toFixed(1)} m`);
        context.readout(
          "光がいちばん集まる深さ",
          flat ? "なし（平ら）" : `約 ${focus.toFixed(1)} m`
        );
        context.caption(describe(params, focus));
      },
    };
  },
};
