import {
  AdditiveBlending,
  BoxGeometry,
  Group,
  InstancedMesh,
  Mesh,
  MeshBasicMaterial,
  MeshStandardMaterial,
  Object3D,
  RingGeometry,
  SphereGeometry,
  Sprite,
  SpriteMaterial,
  Vector2,
  Vector3,
} from "three";
import {
  clamp,
  glowSprite,
  mix,
  palette,
  perlin2,
  rng,
  smoothstep,
  standard,
  TAU,
} from "../../kit";
import { sideScroller } from "../../platformer-scene";
import type { DemoModule, DemoParams } from "../../types";
import { historyGraph } from "../../widgets";

const SMALL = 0.3;
const BIG = 0.9;
/** 画面の傾きの上限（ラジアン。約 4.6 度）。 */
const MAX_ROLL = 0.08;
/** 自動の爆発を繰り返す周期と、その中で爆発させる時刻・強さ。 */
const AUTO_PERIOD = 6.4;
const AUTO_BLASTS = [
  { at: 0.7, power: BIG },
  { at: 3.7, power: SMALL },
  { at: 3.95, power: SMALL },
  { at: 4.2, power: SMALL },
] as const;
const DEBRIS = 20;
const SMOKE = 8;
const BLAST_TIME = 1.3;

/** 爆発の見た目：閃光、広がる輪、飛び散る土、煙。 */
function explosion(parent: Object3D, random: () => number) {
  const group = new Group();
  group.visible = false;
  parent.add(group);
  const flash = new Sprite(
    new SpriteMaterial({
      map: glowSprite(),
      color: "#ffc277",
      blending: AdditiveBlending,
      depthWrite: false,
      toneMapped: false,
    })
  );
  const ring = new Mesh(
    new RingGeometry(0.88, 1, 56),
    new MeshBasicMaterial({
      color: "#ffe6c2",
      transparent: true,
      depthWrite: false,
      toneMapped: false,
    })
  );
  const puffs = Array.from({ length: SMOKE }, () => {
    const puff = new Mesh(
      new SphereGeometry(1, 16, 12),
      new MeshStandardMaterial({ color: "#b3a598", roughness: 1 })
    );
    group.add(puff);
    return { puff, drift: new Vector3() };
  });
  const clods = new InstancedMesh(
    new BoxGeometry(0.17, 0.17, 0.17),
    standard("#7a5c48", { roughness: 0.95 }),
    DEBRIS
  );
  clods.frustumCulled = false;
  const speeds = Array.from({ length: DEBRIS }, () => new Vector3());
  group.add(flash, ring, clods);
  const dummy = new Object3D();
  let age = BLAST_TIME;
  let size = 1;

  const trigger = (x: number, y: number, power: number) => {
    age = 0;
    size = mix(0.45, 1.5, (power - SMALL) / (BIG - SMALL));
    group.position.set(x, y, 0.4);
    for (const [index, speed] of speeds.entries()) {
      const angle = (0.1 + 0.8 * ((index + random()) / DEBRIS)) * Math.PI;
      const fast = (4 + random() * 7) * Math.sqrt(size);
      speed.set(Math.cos(angle) * fast, Math.sin(angle) * fast, random() * 2);
    }
    for (const [index, { drift }] of puffs.entries()) {
      // 1 つは真ん中に置き、残りをそのまわりに重ねる
      const angle = ((index + random()) / SMOKE) * TAU;
      const reach = index === 0 ? 0 : 0.45 + random() * 0.35;
      drift.set(
        Math.cos(angle) * reach,
        Math.sin(angle) * reach * 0.75,
        random() * 0.4
      );
    }
  };
  const update = (dt: number) => {
    age += dt;
    group.visible = age < BLAST_TIME;
    if (!group.visible) {
      return;
    }
    const life = age / BLAST_TIME;
    flash.scale.setScalar(size * mix(3, 7, clamp(age / 0.12)));
    flash.material.opacity = clamp(1 - age / 0.28) ** 1.5;
    ring.scale.setScalar(size * (0.3 + 3.2 * (1 - Math.exp(-7 * age))));
    ring.material.opacity = 0.8 * clamp(1 - age / 0.4);
    // 縮むときは互いに寄せて、離れた球の集まりに見えないようにする
    const spread = 1 - Math.exp(-4 * age);
    const fade = 1 - smoothstep(0.5, 1, life);
    for (const { puff, drift } of puffs) {
      puff.position.copy(drift).multiplyScalar(size * spread * fade);
      puff.position.y += age * 0.8;
      puff.scale.setScalar(size * (0.2 + 0.4 * spread) * fade);
    }
    for (const [index, speed] of speeds.entries()) {
      dummy.position.copy(speed).multiplyScalar(age);
      dummy.position.y -= 11 * age * age;
      dummy.rotation.set(age * speed.x, age * speed.y, 0);
      dummy.scale.setScalar(size * clamp(1.4 - 1.4 * life));
      dummy.updateMatrix();
      clods.setMatrixAt(index, dummy.matrix);
    }
    clods.instanceMatrix.needsUpdate = true;
  };
  return { trigger, update };
}

const describe = (params: DemoParams) => {
  if (params["mode"] === "random") {
    return "毎フレームの乱数でずらすと、向きが 1 フレームごとに飛び、がたがたした揺れになる。更新頻度が変わると見え方も変わる。";
  }
  if (Number(params["frequency"]) <= 5) {
    return "ノイズをゆっくり読むので、船の上のような大きくゆったりした揺れになる。衝撃というより、地面が傾くように見える。";
  }
  return "衝撃のたびにトラウマを足し、一定の速さで減らす。揺れ幅の上限はトラウマの 2 乗で、向きはなめらかなノイズで決める。";
};

export const demo: DemoModule = {
  alt: "爆発の衝撃に合わせて画面を短く揺らすカメラシェイクのデモ。衝撃のたびに「トラウマ」という値を足し、時間とともに減らす。画面のずれと傾きは、トラウマの 2 乗になめらかなノイズを掛けて決める。大きな爆発では強く揺れ、弱まると静かに収まる。毎フレームの乱数で揺らす方法とも比べられる。小窓は、遊ぶ人が実際に見る画面。",
  camera: { position: [0, 2.6, 30], target: [0, 1.9, 0], orbit: false },
  studio: { floor: false, fog: false },
  controls: [
    { type: "button", key: "small", label: "小さな衝撃" },
    { type: "button", key: "big", label: "大爆発" },
    {
      type: "toggle",
      key: "auto",
      label: "自動で爆発させる",
      value: true,
    },
    {
      type: "select",
      key: "mode",
      label: "揺らし方",
      value: "noise",
      options: [
        { value: "noise", label: "なめらかなノイズ" },
        { value: "random", label: "毎フレームの乱数" },
      ],
    },
    {
      type: "range",
      key: "amplitude",
      label: "最大のずれ",
      min: 0.1,
      max: 2,
      step: 0.05,
      value: 0.9,
      format: (value) => `${value.toFixed(2)} m`,
    },
    {
      type: "range",
      key: "frequency",
      label: "揺れの細かさ",
      min: 2,
      max: 40,
      step: 1,
      value: 15,
      hint: "ノイズを読み進める速さ。「なめらかなノイズ」にだけ効きます。",
    },
    {
      type: "range",
      key: "decay",
      label: "収まる速さ",
      min: 0.3,
      max: 3,
      step: 0.05,
      value: 1.2,
      hint: "1 秒間に減らすトラウマの量。",
    },
    {
      type: "toggle",
      key: "full",
      label: "ゲームの画面を大きく表示",
      value: false,
      hint: "描画面の全体が揺れます。揺れが苦手な場合はオフのままにしてください。",
    },
  ],
  legend: [{ color: palette.ink, label: "ゲームカメラに映る範囲" }],
  setup(context) {
    const { params } = context;
    const random = rng(8);
    const scene = sideScroller(context, { playable: false });
    const pool = Array.from({ length: 4 }, () =>
      explosion(scene.world, random)
    );
    const graph = historyGraph(context, {
      title: "トラウマと横のずれ（最大のずれを 1 とする）",
      min: -1,
      max: 1,
      seconds: 5,
      series: [
        { color: palette.coral, label: "トラウマ" },
        { color: palette.muted, label: "2 乗（揺れ幅の上限）" },
        { color: palette.sky, label: "横のずれ" },
      ],
    });

    let trauma = 0;
    let time = 0;
    let autoTime = 0;
    let blasts = 0;
    const center = new Vector2(0, 2);
    const position = new Vector2();
    /** 横・縦のずれと傾き（それぞれ −1〜1 に強さを掛けたもの）。 */
    const shake = new Vector3();

    const blast = (power: number) => {
      trauma = Math.min(1, trauma + power);
      const side = blasts % 2 === 0 ? 1 : -0.6;
      const x = position.x + side * (2.6 + random() * 1.6);
      pool[blasts % pool.length]?.trigger(x, position.y + 0.5, power);
      blasts += 1;
    };
    const runAuto = (dt: number) => {
      const before = autoTime;
      autoTime += dt;
      for (const { at, power } of AUTO_BLASTS) {
        if (before < at && autoTime >= at) {
          blast(power);
        }
      }
      if (autoTime >= AUTO_PERIOD) {
        autoTime = 0;
      }
    };
    /** なめらかなノイズ（−1〜1）。row を変えると、別の並びの値になる。 */
    const noise = (row: number) =>
      clamp(perlin2(time * Number(params["frequency"]), row) * 1.6, -1, 1);

    return {
      action(key) {
        context.setParam("auto", false);
        blast(key === "big" ? BIG : SMALL);
      },
      change(key) {
        if (key === "auto") {
          autoTime = 0;
        }
      },
      update({ dt }) {
        time += dt;
        position.copy(scene.step(dt));
        if (params["auto"] === true) {
          runAuto(dt);
        }
        trauma = Math.max(0, trauma - Number(params["decay"]) * dt);
        // 2 乗：弱い衝撃ではほとんど揺れず、強い衝撃で大きく揺れる
        const strength = trauma * trauma;
        if (dt > 0) {
          if (params["mode"] === "random") {
            shake.set(random(), random(), random());
            shake.multiplyScalar(2).subScalar(1);
          } else {
            shake.set(noise(1.3), noise(7.7), noise(13.1));
          }
          shake.multiplyScalar(strength);
          graph.push([trauma, strength, shake.x], dt);
        }
        const amplitude = Number(params["amplitude"]);
        const follow = 1 - Math.exp(-5 * dt);
        center.x += (position.x - center.x) * follow;
        center.y += (position.y + 1.5 - center.y) * follow;
        scene.look(
          center,
          dt,
          new Vector3(
            shake.x * amplitude,
            shake.y * amplitude,
            shake.z * MAX_ROLL
          )
        );
        scene.inset.setFull(params["full"] === true);
        for (const { update } of pool) {
          update(dt);
        }
        context.readout("トラウマ", trauma.toFixed(2));
        context.readout(
          "揺れ幅の上限",
          `${(strength * amplitude).toFixed(2)} m`
        );
        context.caption(describe(params));
      },
    };
  },
};
