import { Mesh, MeshBasicMaterial, RingGeometry, Vector2, Vector3 } from "three";
import { palette, segments } from "../../kit";
import { PLAYER } from "../../platformer";
import { GAME_VIEW, KEYBOARD_HINT, sideScroller } from "../../platformer-scene";
import { FRONT_Z } from "../../platformer-view";
import type { DemoModule, DemoParams } from "../../types";
import { historyGraph } from "../../widgets";

const FOCUS_HEIGHT = 1.5;
/** 立ち止まる位置。止まったときの、2 つの方法の違いを見せる。 */
const STOPS = [6, 37, 56] as const;

const describe = (params: DemoParams) => {
  const mode = String(params["mode"]);
  if (mode === "none" || Number(params["distance"]) === 0) {
    return "プレイヤーが画面の真ん中にいるので、進む先は画面の半分（約 9 m）しか見えない。残りの半分は、通り過ぎた場所に使っている。";
  }
  if (mode === "facing") {
    return "向いている方向へ一定の距離だけずらす。止まっていても前が広く見えるが、振り向くと画面が反対側へ大きく流れる。";
  }
  return "速さに比例して、注視点（赤い輪）を前へずらす。走ると進む先が広く見え、止まるとプレイヤーの位置へ戻る。";
};

export const demo: DemoModule = {
  alt: "カメラの注視点を、プレイヤーの進む方向へ少し先にずらす先読み追従のデモ。プレイヤーを画面の真ん中に置くと、進む先は画面の半分しか見えない。向いている方向や走る速さに応じて注視点を前へずらすと、進む先が広く見える。向きを変えたときに画面が急に振られないように、ずれはなめらかに変える。小窓は、遊ぶ人が実際に見る画面。",
  camera: { position: [0, 2.6, 30], target: [0, 1.9, 0], orbit: false },
  studio: { floor: false, fog: false },
  controls: [
    {
      type: "select",
      key: "mode",
      label: "先読みの方法",
      value: "velocity",
      options: [
        { value: "none", label: "先読みなし（中心に置く）" },
        { value: "facing", label: "向いている方向へ" },
        { value: "velocity", label: "速さに応じて" },
      ],
    },
    {
      type: "range",
      key: "distance",
      label: "先読みの距離",
      min: 0,
      max: 7,
      step: 0.1,
      value: 4,
      format: (value) => `${value.toFixed(1)} m`,
    },
    {
      type: "range",
      key: "smooth",
      label: "ずれを変える速さ",
      min: 0.5,
      max: 20,
      step: 0.5,
      value: 2.5,
      hint: "小さいほど、向きや速さが変わったときに画面がゆっくり動きます。",
    },
  ],
  legend: [
    { color: palette.ink, label: "ゲームカメラに映る範囲" },
    { color: palette.coral, label: "カメラの注視点" },
    { color: palette.sky, label: "進む先に見えている距離" },
  ],
  hint: KEYBOARD_HINT,
  setup(context) {
    const { params } = context;
    const ring = new Mesh(
      new RingGeometry(0.26, 0.4, 40),
      new MeshBasicMaterial({ color: palette.coral, toneMapped: false })
    );
    const ruler = segments([], palette.sky, { width: 3 });
    const scene = sideScroller(context, {
      route: { rest: 1.2, stops: STOPS },
      beforeInset: (inset) => {
        ring.visible = !inset;
        ruler.visible = !inset;
      },
    });
    const length = context.label("", { color: palette.sky });
    scene.world.add(ring, ruler, length);
    const graph = historyGraph(context, {
      title: "進む先に見えている距離（m）",
      min: 0,
      max: 16,
      seconds: 10,
      series: [{ color: palette.sky }],
    });

    let offset = 0;
    const center = new Vector2(0, 2);
    return {
      dispose: scene.dispose,
      update({ dt }) {
        const position = scene.step(dt);
        const { player } = scene;
        const mode = String(params["mode"]);
        const distance = Number(params["distance"]);
        // 先読みのずれ：向き、または速さに比例して前へ
        let wanted = 0;
        if (mode === "facing") {
          wanted = player.facing * distance;
        } else if (mode === "velocity") {
          wanted = (player.velocity.x / PLAYER.run) * distance;
        }
        offset +=
          (wanted - offset) * (1 - Math.exp(-Number(params["smooth"]) * dt));
        center.x = position.x + offset;
        center.y +=
          (position.y + FOCUS_HEIGHT - center.y) * (1 - Math.exp(-6 * dt));
        scene.look(center, dt);
        ring.position.set(center.x, center.y, FRONT_Z);

        const edge = center.x + player.facing * GAME_VIEW.halfWidth;
        const ahead = Math.abs(edge - position.x);
        const y = position.y + PLAYER.height / 2;
        const from = position.x + (player.facing * PLAYER.width) / 2;
        ruler.setPoints([
          new Vector3(from, y, FRONT_Z),
          new Vector3(edge, y, FRONT_Z),
          new Vector3(edge, y - 0.3, FRONT_Z),
          new Vector3(edge, y + 0.3, FRONT_Z),
        ]);
        length.setText(`${ahead.toFixed(0)} m`);
        length.position.set((from + edge) / 2, y + 0.75, FRONT_Z);
        if (dt > 0) {
          graph.push([ahead], dt);
        }
        context.readout("進む先に見えている距離", `${ahead.toFixed(1)} m`);
        context.readout("操作", scene.isManual() ? "キーボード" : "自動");
        context.caption(describe(params));
      },
    };
  },
};
