import {
  CylinderGeometry,
  Group,
  Mesh,
  MeshBasicMaterial,
  RingGeometry,
  Vector3,
} from "three";
import { drone } from "../../drone";
import { flagstones } from "../../flagstones";
import { plantField } from "../../flora";
import { clamp, palette, rng, segments, standard } from "../../kit";
import { meadow } from "../../meadow";
import type { DemoModule } from "../../types";

/** ドローンの飛ぶ高さと、目標が動ける範囲（±m）。 */
const HEIGHT = 0.55;
const REACH = 4.3;
/** 次の目標は、いまの目標からこの距離以上離す（m）。 */
const MIN_JUMP = 3;
/** 目標を自動で動かす間隔（秒）。 */
const INTERVAL = 2.4;
/** 無人機の回転翼の速さ（ラジアン/秒）。 */
const ROTOR_SPEED = 26;

/** 奥の道が素朴な lerp、手前の道が指数減衰。z は 2 機の飛ぶ列。 */
const FLYERS = [
  { fps: 20, exponential: false, z: -2.35, color: palette.coral },
  { fps: 120, exponential: false, z: -1.2, color: palette.pink },
  { fps: 20, exponential: true, z: 0.95, color: palette.cyan },
  { fps: 120, exponential: true, z: 2.1, color: palette.sky },
] as const;
const PATHS = [
  { z: -1.775, name: "素朴な lerp", color: palette.coral },
  { z: 1.525, name: "指数減衰", color: palette.cyan },
] as const;

const TREES = [
  [-6.4, -3.4, 1.9],
  [-4.7, -4, 1.5],
  [5.9, -3.8, 2],
  [6.9, -2.2, 1.4],
  [2.2, -4.1, 1.3],
] as const;

/** 道の上の目標の印。2 機ぶんの幅の輪と、光の柱。 */
function beacon() {
  const ring = new Mesh(
    new RingGeometry(0.86, 0.98, 48).rotateX(-Math.PI / 2),
    standard(palette.amber, { emissive: 1 })
  );
  const light = new Mesh(
    new CylinderGeometry(0.03, 0.03, 1.5, 8).translate(0, 0.75, 0),
    new MeshBasicMaterial({ color: palette.amber })
  );
  return new Group().add(ring, light);
}

export const demo: DemoModule = {
  alt: "2 本の道の上を、左右に移る目標へ向かってドローンが飛ぶデモ。毎フレーム一定の割合で近づく素朴な書き方の道では、20fps と 120fps のドローンの追いつく速さが大きく違う。経過時間から係数を決める指数減衰の道では、フレームレートが違っても 2 機がほぼ並んで飛ぶ。",
  camera: { position: [0, 7, 7.4], target: [0, 0, 0.25] },
  studio: { floor: false },
  controls: [
    {
      type: "range",
      key: "halfLife",
      label: "半減期（距離が半分になる時間）",
      min: 0.05,
      max: 1,
      step: 0.01,
      value: 0.25,
      format: (value) => `${value.toFixed(2)} 秒`,
    },
    { type: "toggle", key: "auto", label: "目標を自動で動かす", value: true },
  ],
  legend: [
    { color: palette.coral, label: "lerp(x, 目標, 定数) @20fps" },
    { color: palette.pink, label: "同じ式 @120fps" },
    { color: palette.cyan, label: "指数減衰 @20fps" },
    { color: palette.sky, label: "指数減衰 @120fps" },
  ],
  hint: "道をクリックすると、目標をその位置へ移せます。",
  setup(context) {
    const { scene, params } = context;
    const random = rng(3);
    const trees = plantField("broadleaf", TREES.length);
    for (const [x, z, height] of TREES) {
      trees.plant(new Vector3(x, 0, z), height, x * 3);
    }
    trees.commit();
    scene.add(meadow(15, 9.6), trees);
    let goal = 2.4;
    const beacons = PATHS.map(({ z, name, color }) => {
      const path = flagstones(10.8, 2.4, { tile: 0.6 });
      path.position.set(0, 0.03, z);
      const title = context.label(name, { color });
      title.position.set(-5.4, 0.2, z - 1.45);
      const target = beacon();
      target.position.set(goal, 0.05, z);
      scene.add(path, title, target);
      return target;
    });

    const flyers = FLYERS.map((item) => {
      const craft = drone({ shell: item.color, core: item.color });
      craft.scale.setScalar(0.72);
      const gap = segments([], item.color, { width: 4 });
      const name = context.label(`${item.fps}fps`, {
        color: item.color,
        short: "",
      });
      name.position.set(5.75, 0.1, item.z);
      scene.add(craft, gap, name);
      return { ...item, craft, gap, x: -REACH, velocity: 0, rest: 0 };
    });

    let timer = 0;
    const moveGoal = (x: number) => {
      goal = clamp(x, -REACH, REACH);
      timer = 0;
      for (const target of beacons) {
        target.position.x = goal;
      }
    };
    context.onPick((point) => {
      context.setParam("auto", false);
      moveGoal(point.x);
    });
    /** 左右の、いまの目標から離れた側を選ぶ。 */
    const chooseNext = () => {
      const left = Math.max(0, goal - MIN_JUMP + REACH);
      const right = Math.max(0, REACH - goal - MIN_JUMP);
      const at = random() * (left + right);
      return at < left ? at - REACH : goal + MIN_JUMP + (at - left);
    };

    return {
      update({ dt }) {
        const halfLife = Number(params["halfLife"]);
        const lambda = Math.LN2 / halfLife;
        // 60fps のときに指数減衰と一致する「1 フレームあたりの割合」
        const naiveFactor = 1 - Math.exp(-lambda / 60);
        timer += dt;
        if (params["auto"] === true && timer > INTERVAL) {
          moveGoal(chooseNext());
        }
        for (const flyer of flyers) {
          const step = 1 / flyer.fps;
          flyer.rest += dt;
          while (flyer.rest >= step) {
            flyer.rest -= step;
            const factor = flyer.exponential
              ? 1 - Math.exp(-lambda * step)
              : naiveFactor;
            const move = (goal - flyer.x) * factor;
            flyer.x += move;
            flyer.velocity = move / step;
          }
          const { craft, gap, x, z, velocity } = flyer;
          craft.position.set(x, HEIGHT, z);
          craft.rotation.z = -clamp(velocity * 0.035, -0.5, 0.5);
          craft.spin(dt * ROTOR_SPEED);
          gap.visible = Math.abs(goal - x) > 0.02;
          if (gap.visible) {
            gap.setPoints([
              new Vector3(x, 0.07, z),
              new Vector3(goal, 0.07, z),
            ]);
          }
        }
        const [slow, fast, expSlow, expFast] = flyers;
        if (slow && fast && expSlow && expFast) {
          const left = ({ x }: { x: number }) => Math.abs(goal - x).toFixed(2);
          context.readout("lerp 20fps の残り距離", `${left(slow)} m`);
          context.readout("lerp 120fps の残り距離", `${left(fast)} m`);
          context.readout(
            "指数減衰 20/120fps の差",
            `${Math.abs(expSlow.x - expFast.x).toFixed(3)} m`
          );
        }
        context.readout("素朴な式の定数（更新ごと）", naiveFactor.toFixed(3));
        context.caption(
          "更新のたびに同じ割合で近づけると、更新が多い環境ほど速く追いつく。係数を 1 − e^(−λ·dt) にすると、追従の速さは経過時間だけで決まる。"
        );
      },
    };
  },
};
