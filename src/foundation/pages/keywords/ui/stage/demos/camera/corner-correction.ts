import {
  Group,
  Mesh,
  MeshBasicMaterial,
  PlaneGeometry,
  Vector2,
  Vector3,
} from "three";
import { fixedStep, palette, polyline } from "../../kit";
import { PLAYER, Player } from "../../platformer";
import type { Block } from "../../platformer";
import {
  courseView,
  duskBackdrop,
  FRONT_Z,
  hitboxFrame,
  playerView,
  sideView,
} from "../../platformer-view";
import type { DemoModule, DemoParams } from "../../types";
import { isHudOverStage } from "../../widgets";

const STEP = 1 / 200;
/** 頭の上にある足場の左端と下端。 */
const LEDGE_X = 0.8;
const LEDGE_Y = 1.5;
const LEDGE_HEIGHT = 0.45;
const BLOCKS: readonly Block[] = [
  { x: -2.6, y: -3, w: 7, h: 3 },
  { x: LEDGE_X, y: LEDGE_Y, w: 2.9, h: LEDGE_HEIGHT },
];
/** 2 つの列の中心の間隔。 */
const LANE_GAP = 8;
/** 列の中心に置く、床の真ん中の x。 */
const LANE_CENTER = 0.9;
/** ジャンプを押す時刻・右へ走り出す時刻・結果を見せ始める時刻（計算の中の秒）。 */
const JUMP_AT = 0.12;
const RUN_AT = JUMP_AT + 0.22;
const RESULT_AT = 1.2;
/** 走るのをやめる位置。 */
const STOP_X = LEDGE_X + 1.2;
/** 結果を見せてから、次を始めるまでの秒数。 */
const PAUSE = 1.4;

const centimeters = (value: number) => `${Math.round(value * 100)} cm`;

const describe = (params: DemoParams) => {
  const overlap = Number(params["overlap"]);
  const corner = Number(params["corner"]);
  if (corner === 0) {
    return "補正する最大の幅が 0 なので、どちらの列も同じように頭を打って落ちる。";
  }
  if (overlap > corner) {
    return "重なりが補正する最大の幅より大きいので、右の列も頭を打つ。大きくずらすと、足場をすり抜けたように見えてしまう。";
  }
  return `頭が角に ${centimeters(overlap)} だけ重なる。右の列は体を左へ ${centimeters(overlap)} ずらして上昇を続け、左の列は頭を打って落ちる。`;
};

const cornerPoint = (position: Vector2) =>
  new Vector3(
    position.x + PLAYER.width / 2,
    position.y + PLAYER.height,
    FRONT_Z
  );

export const demo: DemoModule = {
  alt: "ジャンプした頭が、上の足場の角にわずかにぶつかったとき、体を横へずらして通すコーナー補正のデモ。同じ位置から跳ぶ 2 つの列を並べている。補正のない左の列は、わずかに重なっただけで頭を打って落ちる。補正のある右の列は、体が横へ押し出されて上昇を続け、上の足場に乗る。",
  camera: sideView([0, 2], 4.7),
  studio: { floor: false, fog: false },
  controls: [
    {
      type: "range",
      key: "overlap",
      label: "頭と角の重なり",
      min: 0.02,
      max: 0.5,
      step: 0.01,
      value: 0.14,
      format: centimeters,
    },
    {
      type: "range",
      key: "corner",
      label: "補正する最大の幅（右の列）",
      min: 0,
      max: 0.4,
      step: 0.01,
      value: 0.25,
      format: centimeters,
    },
    {
      type: "range",
      key: "speed",
      label: "再生の速さ",
      min: 0.1,
      max: 1,
      step: 0.05,
      value: 0.4,
      format: (value) => `${Math.round(value * 100)}%`,
    },
  ],
  legend: [
    { color: palette.ink, label: "当たり判定の箱" },
    { color: palette.coral, label: "頭と角が重なっている幅" },
    { color: palette.sky, label: "箱の右上の角が通った道すじ" },
  ],
  setup(context) {
    const { scene, params } = context;
    const world = new Group();
    scene.add(world);
    duskBackdrop(context, world);
    const lanes = [
      { name: "補正なし", corrected: false, x: -LANE_GAP / 2 },
      { name: "補正あり", corrected: true, x: LANE_GAP / 2 },
    ].map((lane) => {
      const group = new Group();
      group.position.x = lane.x - LANE_CENTER;
      scene.add(group);
      courseView(context, BLOCKS, group);
      const avatar = playerView(palette.amber);
      const path = polyline([], palette.sky, { width: 3, opacity: 0.85 });
      const band = new Mesh(
        new PlaneGeometry(1, LEDGE_Y - PLAYER.height),
        new MeshBasicMaterial({
          color: palette.coral,
          transparent: true,
          opacity: 0.75,
          toneMapped: false,
        })
      );
      group.add(avatar, path, band);
      const name = context.label(lane.name, { size: "md" });
      context.onResize(() => {
        // 狭い画面では、すぐ下の結果の札と重ならない高さまで離す
        name.position.set(lane.x, isHudOverStage() ? 4.8 : 5.4, 0);
      });
      const result = context.label("", { size: "sm" });
      result.position.set(lane.x, 4.05, 0);
      scene.add(name, result);
      return {
        corrected: lane.corrected,
        avatar,
        path,
        band,
        result,
        box: hitboxFrame(group),
        player: new Player(BLOCKS, new Vector2()),
        points: [] as Vector3[],
        shown: new Vector2(),
      };
    });
    type Lane = (typeof lanes)[number];

    const run = fixedStep(STEP);
    let clock = 0;
    let rest = 0;
    const restart = () => {
      clock = 0;
      rest = 0;
      // 体の右端が、足場の左端より overlap だけ内側に入る位置
      const start = LEDGE_X + Number(params["overlap"]) - PLAYER.width / 2;
      for (const lane of lanes) {
        lane.player = new Player(BLOCKS, new Vector2(start, 1e-4));
        lane.player.onGround = true;
        lane.points.length = 0;
      }
    };
    restart();

    const advanceLane = (lane: Lane) => {
      const { player } = lane;
      player.update(
        STEP,
        {
          move: clock >= RUN_AT && player.position.x < STOP_X ? 1 : 0,
          jumpPressed: clock >= JUMP_AT && clock - STEP < JUMP_AT,
          jumpHeld: true,
        },
        { corner: lane.corrected ? Number(params["corner"]) : 0 }
      );
      if (clock >= JUMP_AT) {
        lane.points.push(cornerPoint(player.position));
      }
    };
    const resultText = ({ player }: Lane) => {
      if (clock >= RESULT_AT) {
        return player.position.y > 1 ? "上の足場に乗れた" : "頭を打って落ちた";
      }
      return player.events.some((event) => event.kind === "corner")
        ? "左へずらして上昇を続けた"
        : "";
    };

    return {
      change(key) {
        if (key !== "speed") {
          restart();
        }
      },
      update({ dt }) {
        const alpha = run(dt * Number(params["speed"]), () => {
          if (clock < RESULT_AT) {
            clock += STEP;
            for (const lane of lanes) {
              advanceLane(lane);
            }
          }
        });
        if (clock >= RESULT_AT) {
          rest += dt;
          if (rest > PAUSE) {
            restart();
          }
        }
        const overlap = Number(params["overlap"]);
        for (const lane of lanes) {
          lane.player.at(alpha, lane.shown);
          lane.avatar.update(lane.player, dt * Number(params["speed"]), alpha);
          lane.box.follow(lane.shown);
          lane.path.setPoints(lane.points);
          lane.band.visible = clock < JUMP_AT + 0.06;
          lane.band.scale.x = overlap;
          lane.band.position.set(
            LEDGE_X + overlap / 2,
            (PLAYER.height + LEDGE_Y) / 2,
            FRONT_Z
          );
          lane.result.setText(resultText(lane));
        }
        context.readout("頭と角の重なり", centimeters(overlap));
        context.readout(
          "右の列の補正",
          overlap <= Number(params["corner"]) ? "はたらく" : "はたらかない"
        );
        context.caption(describe(params));
      },
    };
  },
};
