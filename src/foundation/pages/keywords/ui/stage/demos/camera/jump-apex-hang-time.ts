import { Group, Vector2, Vector3 } from "three";
import { fixedStep, palette, polyline } from "../../kit";
import { Player } from "../../platformer";
import type { Block, Input, PlayerOptions } from "../../platformer";
import {
  courseView,
  duskBackdrop,
  FRONT_Z,
  playerView,
  sideView,
} from "../../platformer-view";
import type { DemoModule, DemoParams } from "../../types";
import { hudGraph } from "../../widgets";

const STEP = 1 / 120;
const FLOOR: readonly Block[] = [{ x: -26, y: -4, w: 52, h: 4 }];
/** 走る速さ（最高速に対する割合）。3 人が横に並んで収まるように抑える。 */
const MOVE = 0.6;
/** 列の中心から見た、走り出す位置。 */
const START = -2.4;
/** 跳ぶ時刻と、立ち止まる時刻・1 周の長さ（計算の中の秒）。 */
const JUMP_AT = 0.3;
const STOP_AT = 1.35;
const CYCLE = 1.7;
/** 上昇中にボタンを離したときに、重力へ掛ける倍率。 */
const RELEASE = 2.5;
/** グラフの横軸の長さ（秒）。 */
const GRAPH_SECONDS = 1;

const LANES = [
  {
    key: "constant",
    name: "重力が一定",
    short: "一定",
    color: palette.base,
    x: -6.1,
  },
  {
    key: "fall",
    name: "落ちるときだけ重い",
    short: "落下を重く",
    color: palette.sky,
    x: 0,
  },
  {
    key: "hang",
    name: "頂点で軽く、落ちるときは重い",
    short: "頂点を軽く",
    color: palette.amber,
    x: 6.1,
  },
] as const;

type LaneKey = (typeof LANES)[number]["key"];

/** 列ごとの重力の調整と、ボタンを押している長さ。 */
const settings = (key: LaneKey, params: DemoParams) => {
  if (key === "constant") {
    return { options: { fallMultiplier: 1 }, hold: Number.POSITIVE_INFINITY };
  }
  const options: PlayerOptions = {
    fallMultiplier: Number(params["fall"]),
    variableJump: RELEASE,
  };
  if (key === "hang") {
    options.apexHang = Number(params["hang"]);
    options.apexThreshold = Number(params["threshold"]);
  }
  return { options, hold: Number(params["hold"]) };
};

/** clock 秒の時点の入力。 */
const inputAt = (clock: number, hold: number): Input => ({
  move: clock < STOP_AT ? MOVE : 0,
  jumpPressed: clock >= JUMP_AT && clock - STEP < JUMP_AT,
  jumpHeld: clock >= JUMP_AT && clock - JUMP_AT < hold,
});

const startPosition = (x: number) => new Vector2(x + START, 1e-4);

/** 1 回の跳躍を先に最後まで計算して、道すじと時間を調べる。 */
function rehearse(key: LaneKey, x: number, params: DemoParams) {
  const threshold = Number(params["threshold"]);
  const { options, hold } = settings(key, params);
  const player = new Player(FLOOR, startPosition(x));
  player.onGround = true;
  const points: Vector3[] = [];
  const apex: Vector3[] = [];
  const heights: number[] = [];
  let nearApex = 0;
  for (let clock = STEP; clock < STOP_AT; clock += STEP) {
    player.update(STEP, inputAt(clock, hold), options);
    if (clock < JUMP_AT) {
      continue;
    }
    heights.push(player.position.y);
    if (player.onGround) {
      continue;
    }
    const point = new Vector3(player.position.x, player.position.y, FRONT_Z);
    points.push(point);
    if (Math.abs(player.velocity.y) < threshold) {
      nearApex += STEP;
      apex.push(point);
    }
  }
  const heightAt = (time: number) => heights[Math.round(time / STEP)] ?? 0;
  return { points, apex, nearApex, heightAt };
}

const describe = (params: DemoParams, times: Record<LaneKey, number>) => {
  if (Number(params["hold"]) < 0.34) {
    return "ボタンを早く離したので、青と黄は上昇を打ち切って低く跳ぶ。灰は、押す長さによらず同じ高さまで上がる。";
  }
  if (Number(params["hang"]) > 0.95) {
    return "頂点付近の重力を弱めていないので、黄は青と同じ跳び方になる。";
  }
  if (Number(params["hang"]) < 0.25 || Number(params["threshold"]) > 4.5) {
    return "頂点付近の重力を弱めすぎている。黄は宙に浮いたまま流れるように見え、着地のタイミングをつかみにくい。";
  }
  if (Number(params["fall"]) < 1.15) {
    return "落ちるときの重力をほとんど強めていないので、青は灰と同じ形で跳ぶ。黄は、着地するまでの時間が長く延びる。";
  }
  return `黄は頂点付近（緑の線）で重力を弱めて ${times.hang.toFixed(2)} 秒とどまり、そのあとすばやく降りる。灰は同じ範囲を ${times.constant.toFixed(2)} 秒で通り過ぎる。`;
};

export const demo: DemoModule = {
  alt: "ジャンプの頂点付近だけ重力を弱めて、少しのあいだとどまらせる調整のデモ。3 人が同じ速さで走り、同時に跳ぶ。1 人目は重力が一定で、上りと下りが同じ形の放物線になる。2 人目は落ちるときだけ重力を強めて、すばやく着地する。3 人目はさらに頂点付近の重力を弱めるので、一番高いところに長くとどまる。緑の線が、頂点付近にいるあいだに通ったところ。",
  camera: sideView([0, 1.6], 5.2),
  studio: { floor: false, fog: false },
  controls: [
    {
      type: "range",
      key: "hang",
      label: "頂点付近の重力（黄）",
      min: 0.15,
      max: 1,
      step: 0.05,
      value: 0.4,
      format: (value) => `${Math.round(value * 100)}%`,
    },
    {
      type: "range",
      key: "threshold",
      label: "頂点付近とみなす上下の速さ",
      min: 0.5,
      max: 6,
      step: 0.1,
      value: 3,
      format: (value) => `${value.toFixed(1)} m/s 未満`,
    },
    {
      type: "range",
      key: "fall",
      label: "落ちるときの重力（青・黄）",
      min: 1,
      max: 2.5,
      step: 0.05,
      value: 1.7,
      format: (value) => `${Math.round(value * 100)}%`,
    },
    {
      type: "range",
      key: "hold",
      label: "ボタンを押している長さ（青・黄）",
      min: 0.05,
      max: 0.6,
      step: 0.01,
      value: 0.6,
      format: (value) => `${Math.round(value * 1000)} ms`,
      hint: "上昇中に離すと、重力を 2.5 倍にして上昇を打ち切ります。",
    },
    {
      type: "range",
      key: "speed",
      label: "再生の速さ",
      min: 0.1,
      max: 1,
      step: 0.05,
      value: 0.6,
      format: (value) => `${Math.round(value * 100)}%`,
    },
  ],
  legend: [
    ...LANES.map(({ color, name }) => ({ color, label: name })),
    { color: palette.lime, label: "頂点付近にいるあいだ" },
  ],
  setup(context) {
    const { scene, params } = context;
    const world = new Group();
    scene.add(world);
    duskBackdrop(context, world);
    courseView(context, FLOOR, world);
    // 高さの目安
    for (const height of [1, 2, 3]) {
      world.add(
        polyline(
          [new Vector3(-26, height, FRONT_Z), new Vector3(26, height, FRONT_Z)],
          palette.ink,
          { width: 1, opacity: 0.22 }
        )
      );
      const mark = context.label(`${height} m`, { tone: "muted", short: "" });
      mark.position.set(-8.6, height + 0.2, FRONT_Z);
      scene.add(mark);
    }
    const graph = hudGraph(context, {
      title: "跳んでからの高さ（m）",
      min: 0,
      max: 4,
      xMax: GRAPH_SECONDS,
      xLabel: "1 秒",
    });
    const lanes = LANES.map((lane) => {
      const avatar = playerView(lane.color);
      const arc = polyline([], lane.color, { width: 2.5, opacity: 0.8 });
      const crest = polyline([], palette.lime, { width: 6 });
      world.add(avatar, arc, crest);
      const label = context.label(lane.name, {
        color: lane.color,
        short: lane.short,
      });
      label.position.set(lane.x, 5.2, 0);
      scene.add(label);
      return {
        ...lane,
        avatar,
        arc,
        crest,
        player: new Player(FLOOR, new Vector2()),
      };
    });

    const run = fixedStep(STEP);
    const times: Record<LaneKey, number> = { constant: 0, fall: 0, hang: 0 };
    let clock = 0;
    const restart = () => {
      clock = 0;
      for (const lane of lanes) {
        lane.player = new Player(FLOOR, startPosition(lane.x));
        lane.player.onGround = true;
      }
    };
    const rebuild = () => {
      const plans = lanes.map((lane) => {
        const plan = rehearse(lane.key, lane.x, params);
        lane.arc.setPoints(plan.points);
        lane.crest.setPoints(plan.apex);
        times[lane.key] = plan.nearApex;
        return { color: lane.color, fn: plan.heightAt };
      });
      graph.setSeries(plans);
    };
    rebuild();
    restart();

    const advance = () => {
      clock += STEP;
      if (clock >= CYCLE) {
        restart();
        return;
      }
      for (const { key, player } of lanes) {
        const { options, hold } = settings(key, params);
        player.update(STEP, inputAt(clock, hold), options);
      }
    };
    return {
      change(key) {
        if (key !== "speed") {
          rebuild();
          restart();
        }
      },
      update({ dt }) {
        const elapsed = dt * Number(params["speed"]);
        const alpha = run(elapsed, advance);
        for (const { avatar, player } of lanes) {
          avatar.update(player, elapsed, alpha);
        }
        graph.setMarker(clock - JUMP_AT);
        for (const { key, short } of lanes) {
          context.readout(
            `頂点付近の時間（${short}）`,
            `${times[key].toFixed(2)} 秒`
          );
        }
        context.caption(describe(params, times));
      },
    };
  },
};
