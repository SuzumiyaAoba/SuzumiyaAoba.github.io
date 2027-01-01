import { PointLight, Vector3 } from "three";
import { burst } from "../../burst";
import { cannon } from "../../cannon";
import { drone } from "../../drone";
import { plantField } from "../../flora";
import { arrow, marker, palette, polyline, rng, TAU, trail } from "../../kit";
import { meadow, WASTELAND } from "../../meadow";
import { moonlight } from "../../night";
import { length2 } from "../../numeric";
import { rockColumn } from "../../rocks";
import { handle, hudGraph, shiftScene } from "../../widgets";
import type { DemoModule } from "../../types";

const HEIGHT = 0.7;
const SAMPLES = 80;
/** 矢印は接線の 1/3 の長さで描く。先端が 3 次ベジェに直したときの制御点に重なる。 */
const HANDLE_RATIO = 1 / 3;
/** これより短い接線は向きが定まらないので、矢印を隠してドラッグも受け付けない。 */
const MIN_SCALE = 0.05;
/** 無人機の回転翼の速さ（ラジアン/秒）。 */
const ROTOR_SPEED = 26;
/** 砲台と標的の間に立つ岩の柱と、弾が当たる半径（m）。 */
const PILLAR = { x: -0.1, z: -0.75, radius: 0.55 };

const h00 = (t: number) => 2 * t ** 3 - 3 * t ** 2 + 1;
const h10 = (t: number) => t ** 3 - 2 * t ** 2 + t;
const h01 = (t: number) => -2 * t ** 3 + 3 * t ** 2;
const h11 = (t: number) => t ** 3 - t ** 2;

function hermite(
  p0: Vector3,
  t0: Vector3,
  p1: Vector3,
  t1: Vector3,
  t: number,
  out: Vector3
) {
  return out
    .copy(p0)
    .multiplyScalar(h00(t))
    .addScaledVector(t0, h10(t))
    .addScaledVector(p1, h01(t))
    .addScaledVector(t1, h11(t));
}

function describe(scale: number, isBlocked: boolean) {
  if (scale < MIN_SCALE) {
    return isBlocked
      ? "接線の長さが 0 なので、P₀ から P₁ へ一直線に進み、途中の岩に当たる。"
      : "接線の長さが 0 なので、P₀ から P₁ まで一直線に進む。進み具合は smoothstep と同じで、出だしと終わりが遅い。";
  }
  if (isBlocked) {
    return "軌道が岩に当たっている。接線を長くするか向きを変えると、岩を避けて標的に届く。";
  }
  return scale > 2.2
    ? "接線が長いと、砲口の向きと標的に入る向きを長く保つので、軌道が大きく膨らむ。"
    : "位置は P₀→P₁、向きは T₀ で出て T₁ で入る。4 つの基底関数の重みで、この 4 つの量を混ぜ合わせている。";
}

/** 荒れ地の岩とサボテン。軌道の通り道は空けておく。 */
function scenery() {
  const random = rng(14);
  const rocks = plantField("rock", 14);
  const cacti = plantField("cactus", 8);
  const place = (
    field: typeof rocks,
    spots: readonly (readonly [number, number, number])[]
  ) => {
    for (const [x, z, size] of spots) {
      field.plant(new Vector3(x, 0, z), size, random() * TAU);
    }
    field.commit();
  };
  place(rocks, [
    [-0.65, -1.15, 0.42],
    [0.42, -1.25, 0.55],
    [0.3, -0.3, 0.28],
    [-5.4, -2.6, 0.9],
    [5.6, 1.8, 0.7],
    [-4.8, 2.7, 0.4],
    [1.8, -3.5, 0.8],
    [2.2, 2.9, 0.35],
    [-1.9, -3.3, 0.5],
  ]);
  place(cacti, [
    [-3.4, -3.3, 1.2],
    [4.6, -3.5, 1.5],
    [5.7, -1.6, 0.9],
    [-5.7, 0.7, 1],
    [0.1, -3.9, 0.9],
  ]);
  return [rocks, cacti];
}

export const demo: DemoModule = {
  alt: "夜の荒れ地で、砲台から標的の無人機へ、岩の柱を回り込んで光る弾が飛ぶデモ。始点と終点の位置、それぞれの接線（出る向きと入る向き）をドラッグで変えると、エルミート曲線の軌道が変わる。横のグラフは 4 つの基底関数。",
  camera: { position: [0.5, 4.7, 6.3], target: [0.5, 0.1, -0.55] },
  bloom: { strength: 0.7, radius: 0.4, threshold: 0.8 },
  studio: false,
  controls: [
    {
      type: "range",
      key: "scale",
      label: "接線の長さ（倍率）",
      min: 0,
      max: 3,
      step: 0.05,
      value: 1.6,
      hint: "長いほど、端点の向きを長く保ってから曲がります。0 にすると直線になります。",
    },
    {
      type: "range",
      key: "speed",
      label: "発射間隔",
      min: 0.5,
      max: 3,
      step: 0.1,
      value: 1.6,
      format: (value) => `${value.toFixed(1)} 秒`,
    },
    { type: "toggle", key: "tangents", label: "接線と基底関数", value: true },
  ],
  legend: [
    { color: palette.cyan, label: "始点 P₀ と接線 T₀" },
    { color: palette.coral, label: "終点 P₁ と接線 T₁" },
  ],
  hint: "光る球をドラッグすると端点、矢印の先の球で接線を動かせます。矢印は接線の 3 分の 1 の長さです。",
  setup(context) {
    const { scene, params } = context;
    // 広い画面では、手前にグラフの場所を空けてある
    shiftScene(context, {
      wide: { right: 0, down: 0 },
      narrow: { right: 0.04, down: 0.1, zoom: 1.12 },
    });
    const p0 = new Vector3(-3.2, HEIGHT, -0.9);
    const p1 = new Vector3(3, HEIGHT, -0.6);
    const t0Base = new Vector3(1.2, 0, 2.4);
    const t1Base = new Vector3(1.4, 0, -2.2);
    const { group: turret, head } = cannon(HEIGHT);
    const target = drone();
    const pillar = rockColumn([0.33, 0.5], 1.7);
    pillar.position.set(PILLAR.x, 0, PILLAR.z);
    scene.add(
      moonlight(),
      meadow(13, 9, undefined, WASTELAND),
      pillar,
      ...scenery(),
      turret,
      target
    );

    const startHandle = handle(palette.cyan);
    const endHandle = handle(palette.coral);
    const tangentStart = handle(palette.cyan, 0.08);
    const tangentEnd = handle(palette.coral, 0.08);
    const arrowStart = arrow(palette.cyan, { radius: 0.02 });
    const arrowEnd = arrow(palette.coral, { radius: 0.02 });
    scene.add(
      startHandle,
      endHandle,
      tangentStart,
      tangentEnd,
      arrowStart,
      arrowEnd
    );
    const labels = {
      p0: context.label("P₀", { color: palette.cyan }),
      p1: context.label("P₁", { color: palette.coral }),
      t0: context.label("T₀", { color: palette.cyan }),
      t1: context.label("T₁", { color: palette.coral }),
    };
    scene.add(labels.p0, labels.p1, labels.t0, labels.t1);

    const t0 = new Vector3();
    const t1 = new Vector3();
    const tangentScale = () => Number(params["scale"]);
    const clampHeight = (position: Vector3) => {
      position.y = HEIGHT;
      position.x = Math.max(-5, Math.min(5, position.x));
      position.z = Math.max(-3.5, Math.min(3.5, position.z));
    };
    const syncHandles = () => {
      startHandle.position.copy(p0);
      endHandle.position.copy(p1);
      t0.copy(t0Base).multiplyScalar(tangentScale());
      t1.copy(t1Base).multiplyScalar(tangentScale());
      tangentStart.position.copy(p0).addScaledVector(t0, HANDLE_RATIO);
      tangentEnd.position.copy(p1).addScaledVector(t1, HANDLE_RATIO);
    };
    const dragTangent = (
      tangent: Vector3,
      origin: Vector3,
      position: Vector3
    ) => {
      const scale = tangentScale();
      if (scale >= MIN_SCALE) {
        tangent
          .copy(position)
          .sub(origin)
          .divideScalar(HANDLE_RATIO * scale);
      }
    };
    syncHandles();
    context.draggable(startHandle, {
      clamp: clampHeight,
      onDrag: (position) => p0.copy(position),
    });
    context.draggable(endHandle, {
      clamp: clampHeight,
      onDrag: (position) => p1.copy(position),
    });
    context.draggable(tangentStart, {
      clamp: clampHeight,
      onDrag: (position) => dragTangent(t0Base, p0, position),
    });
    context.draggable(tangentEnd, {
      clamp: clampHeight,
      onDrag: (position) => dragTangent(t1Base, p1, position),
    });

    const path = polyline([], palette.amber, {
      width: 2,
      dashed: true,
      dashSize: 0.14,
      gapSize: 0.09,
      opacity: 0.75,
    });
    const bolt = marker("#fff1c4", 0.1);
    bolt.material.emissiveIntensity = 3;
    bolt.add(new PointLight(palette.amber, 5, 4));
    const beam = trail(26, palette.amber, { width: 5 });
    const sparks = burst(palette.amber);
    scene.add(path, bolt, beam, sparks);

    const graph = hudGraph(context, {
      title: "基底関数（t に対する重み）",
      min: -0.2,
      max: 1,
      xLabel: "t",
    });
    graph.setSeries([
      { fn: h00, color: palette.cyan, label: "h₀₀ (P₀)" },
      { fn: h10, color: "#8fe9df", label: "h₁₀ (T₀)", dashed: true },
      { fn: h01, color: palette.coral, label: "h₀₁ (P₁)" },
      { fn: h11, color: "#ffb3ad", label: "h₁₁ (T₁)", dashed: true },
    ]);

    /** 軌道を引き直し、岩に当たる t を返す。当たらなければ 1。 */
    const drawPath = () => {
      const points: Vector3[] = [];
      let hitAt = 1;
      for (let sample = 0; sample <= SAMPLES; sample++) {
        const t = sample / SAMPLES;
        const at = hermite(p0, t0, p1, t1, t, new Vector3());
        points.push(at);
        const gap = length2(at.x - PILLAR.x, at.z - PILLAR.z);
        if (hitAt === 1 && gap < PILLAR.radius) {
          hitAt = t;
        }
      }
      path.setPoints(points);
      return hitAt;
    };

    const point = new Vector3();
    const recoil = new Vector3();
    let clock = 0;
    let isFlying = true;
    let sinceHit = 1;

    return {
      update({ dt }) {
        syncHandles();
        const hitAt = drawPath();
        const isBlocked = hitAt < 1;
        const period = Number(params["speed"]);
        clock += dt;
        const t = Math.min(clock / period, hitAt);
        hermite(p0, t0, p1, t1, t, point);
        if (isFlying && t >= hitAt) {
          isFlying = false;
          sparks.start(point);
          sinceHit = isBlocked ? 1 : 0;
        }
        if (clock >= period) {
          clock %= period;
          isFlying = true;
          beam.reset();
        }
        sparks.advance(dt);
        sinceHit = Math.min(1, sinceHit + dt * 2);
        bolt.position.copy(point);
        bolt.visible = isFlying;
        beam.visible = isFlying;
        if (isFlying) {
          beam.push(point);
        }

        turret.position.set(p0.x, 0, p0.z);
        head.rotation.y = Math.atan2(-t0.z, t0.x);
        // 当たった無人機は、弾の進む向きへ押されてから戻る
        recoil
          .copy(t1)
          .setLength((1 - sinceHit) ** 2 * Math.sin(sinceHit * Math.PI) * 0.7);
        target.position.copy(p1).add(recoil);
        target.rotation.y = Math.atan2(t1.x, t1.z);
        target.spin(dt * ROTOR_SPEED);

        const scale = tangentScale();
        const showBasis = params["tangents"] === true;
        const showTangents = showBasis && scale >= MIN_SCALE;
        graph.setVisible(showBasis);
        arrowStart.set(p0, t0.clone().multiplyScalar(HANDLE_RATIO));
        arrowEnd.set(p1, t1.clone().multiplyScalar(HANDLE_RATIO));
        for (const item of [
          arrowStart,
          arrowEnd,
          tangentStart,
          tangentEnd,
          labels.t0,
          labels.t1,
        ]) {
          item.visible = showTangents;
        }
        labels.p0.position.copy(p0).add(new Vector3(-0.1, 0.5, 0));
        labels.p1.position.copy(p1).add(new Vector3(-0.5, 0.42, 0));
        labels.t0.position
          .copy(tangentStart.position)
          .add(new Vector3(-0.35, 0, 0.1));
        labels.t1.position
          .copy(tangentEnd.position)
          .add(new Vector3(0.35, 0, 0));
        graph.setMarker(t);

        context.readout("t", t.toFixed(2));
        context.readout("|T₀|", t0.length().toFixed(2));
        context.readout("|T₁|", t1.length().toFixed(2));
        context.caption(describe(scale, isBlocked));
      },
    };
  },
};
