import { Group, Vector2 } from "three";
import { palette } from "../../kit";
import { GAME_VIEW, KEYBOARD_HINT, sideScroller } from "../../platformer-scene";
import { cameraFrame } from "../../platformer-view";
import type { DemoModule, DemoParams } from "../../types";
import { historyGraph } from "../../widgets";

/** 足元からカメラが見る点（胸の少し上）までの高さ。 */
const FOCUS_HEIGHT = 1.5;
/** ボタンを押し切ったジャンプの高さ（12.5² / (2 × 34) m）。 */
const JUMP_HEIGHT = 2.3;
/** 動いた量を合計する長さ（秒）。 */
const WINDOW = 10;

/** 直近 WINDOW 秒に上下へ動いた量の合計。 */
function travelMeter() {
  const moves: { at: number; amount: number }[] = [];
  let time = 0;
  let total = 0;
  let last: number | undefined;
  return (height: number, dt: number) => {
    // 一時停止の間は、時間が進まないので記録しない
    if (dt <= 0) {
      return total;
    }
    time += dt;
    const amount = Math.abs(height - (last ?? height));
    last = height;
    moves.push({ at: time, amount });
    total += amount;
    while (moves[0] && moves[0].at < time - WINDOW) {
      total -= moves.shift()?.amount ?? 0;
    }
    return total;
  };
}

/** 1 軸ぶん：枠（center ± half）からはみ出した分だけずらした中心を返す。 */
const follow = (center: number, focus: number, half: number) => {
  if (focus > center + half) {
    return focus - half;
  }
  return focus < center - half ? focus + half : center;
};

const describe = (params: DemoParams) => {
  if (params["mode"] === "locked") {
    return "カメラをプレイヤーに固定しているので、跳ぶたびに画面全体が上下する。グラフの 2 本の線はぴったり重なる。";
  }
  if (Number(params["smooth"]) < 4) {
    return "追いつくのが遅いので、走り続けるとプレイヤーは枠の外に出たままになり、進む先が見えにくい。";
  }
  if (Number(params["height"]) < JUMP_HEIGHT) {
    return `枠の高さがジャンプの高さ（約 ${JUMP_HEIGHT} m）に足りないので、跳ぶたびに枠からはみ出し、カメラが上下に動く。`;
  }
  if (Number(params["width"]) > 6) {
    return "枠の幅が広いので、プレイヤーは画面の前寄りまで進んでからカメラを動かす。進む先に見える範囲は狭い。";
  }
  return "黄色い枠の中にいるあいだはカメラを止め、はみ出した分だけ動かす。枠がジャンプより高いので、同じ床の上で跳び続けても画面は揺れない。";
};

export const demo: DemoModule = {
  alt: "横スクロールのゲームで、プレイヤーを追うカメラの動かし方を比べるデモ。プレイヤーを常に画面の中心に置くと、ジャンプのたびに画面が上下に揺れる。画面の中央に置いた黄色い枠（デッドゾーン）の中ではカメラを止め、はみ出した分だけ動かすと、平らな所で跳んでも画面は揺れず、段差を上るとカメラが上がる。小窓は、遊ぶ人が実際に見る画面。",
  camera: { position: [0, 2.6, 30], target: [0, 1.9, 0], orbit: false },
  studio: { floor: false, fog: false },
  controls: [
    {
      type: "select",
      key: "mode",
      label: "カメラの追い方",
      value: "deadzone",
      options: [
        { value: "locked", label: "常に中心に置く" },
        { value: "deadzone", label: "デッドゾーン" },
      ],
    },
    {
      type: "range",
      key: "width",
      label: "デッドゾーンの幅",
      min: 0.2,
      max: 8,
      step: 0.1,
      value: 3,
      format: (value) => `${value.toFixed(1)} m`,
    },
    {
      type: "range",
      key: "height",
      label: "デッドゾーンの高さ",
      min: 0.2,
      max: 6,
      step: 0.1,
      value: 3.2,
      format: (value) => `${value.toFixed(1)} m`,
    },
    {
      type: "range",
      key: "smooth",
      label: "追いつく速さ",
      min: 1,
      max: 30,
      step: 0.5,
      value: 12,
      hint: "枠からはみ出した分を、どれだけ速く取り戻すか。",
    },
  ],
  legend: [
    { color: palette.ink, label: "ゲームカメラに映る範囲" },
    { color: palette.amber, label: "デッドゾーン" },
  ],
  hint: KEYBOARD_HINT,
  setup(context) {
    const { params } = context;
    const overlay = new Group();
    const zone = cameraFrame(overlay, palette.amber);
    const scene = sideScroller(context, {
      beforeInset: (inset) => {
        zone.visible = !inset && params["mode"] === "deadzone";
      },
    });
    scene.world.add(overlay);
    const graph = historyGraph(context, {
      title: "高さの変化（直近 10 秒）",
      min: 0,
      max: 7,
      seconds: WINDOW,
      series: [
        { color: palette.muted, label: "プレイヤー" },
        { color: palette.sky, label: "カメラ" },
      ],
    });
    const cameraTravel = travelMeter();
    const playerTravel = travelMeter();
    const center = new Vector2(0, 2.2);
    return {
      dispose: scene.dispose,
      update({ dt }) {
        const position = scene.step(dt);
        const focusY = position.y + FOCUS_HEIGHT;
        const halfWidth = Number(params["width"]) / 2;
        const halfHeight = Number(params["height"]) / 2;
        if (params["mode"] === "locked") {
          center.set(position.x, focusY);
        } else {
          const k = 1 - Math.exp(-Number(params["smooth"]) * dt);
          center.x += (follow(center.x, position.x, halfWidth) - center.x) * k;
          center.y += (follow(center.y, focusY, halfHeight) - center.y) * k;
        }
        scene.look(center, dt);
        zone.set(
          center,
          Math.min(halfWidth, GAME_VIEW.halfWidth),
          Math.min(halfHeight, GAME_VIEW.halfHeight)
        );
        if (dt > 0) {
          graph.push([focusY, center.y], dt);
        }
        context.readout(
          "カメラが上下に動いた量",
          `${cameraTravel(center.y, dt).toFixed(1)} m`
        );
        context.readout(
          "プレイヤーが上下に動いた量",
          `${playerTravel(position.y, dt).toFixed(1)} m`
        );
        context.readout("操作", scene.isManual() ? "キーボード" : "自動");
        context.caption(describe(params));
      },
    };
  },
};
