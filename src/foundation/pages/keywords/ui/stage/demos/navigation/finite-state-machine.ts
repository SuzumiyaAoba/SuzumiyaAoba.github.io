import { Vector3 } from "three";
import {
  actor,
  ARENA_CAMERA,
  arenaMap,
  at,
  lookAround,
  patrolOf,
  playerActor,
  sightFan,
  strike,
} from "../../arena";
import { bentArrow, diagramPanel, svg } from "../../diagram";
import type { Bend } from "../../diagram";
import { palette } from "../../kit";
import { floorRing, gridView } from "../../navgrid";
import { stackTags } from "../../tags";
import type { DemoModule } from "../../types";
import { reserveRight } from "../../widgets";

const STATE_KEYS = ["patrol", "alert", "chase", "attack", "search"] as const;
type State = (typeof STATE_KEYS)[number];

const STATES: Record<
  State,
  { name: string; x: number; y: number; color: string; mark: string }
> = {
  patrol: { name: "巡回", x: 56, y: 122, color: palette.sky, mark: "" },
  alert: { name: "警戒", x: 176, y: 34, color: palette.amber, mark: " ？" },
  chase: { name: "追跡", x: 296, y: 122, color: palette.coral, mark: " ！" },
  attack: { name: "攻撃", x: 296, y: 250, color: palette.pink, mark: " ！" },
  search: { name: "捜索", x: 146, y: 206, color: palette.violet, mark: " ？" },
};

type Edge = {
  from: State;
  to: State;
  label: string;
  bend: Bend;
  /** 札の位置と、文字のそろえ方。 */
  at: readonly [number, number, "start" | "end"];
};
const EDGES: readonly Edge[] = [
  {
    from: "patrol",
    to: "alert",
    label: "見えた",
    bend: [54, 103, 66, 44, 136, 32],
    at: [66, 58, "end"],
  },
  {
    from: "alert",
    to: "patrol",
    label: "2 秒見えない",
    bend: [156, 53, 132, 84, 84, 103],
    at: [142, 88, "start"],
  },
  {
    from: "alert",
    to: "chase",
    label: "見え続けた",
    bend: [216, 32, 286, 44, 298, 103],
    at: [284, 58, "start"],
  },
  {
    from: "chase",
    to: "attack",
    label: "近づいた",
    bend: [288, 141, 288, 186, 288, 231],
    at: [282, 212, "end"],
  },
  {
    from: "attack",
    to: "chase",
    label: "離れた",
    bend: [306, 231, 306, 186, 306, 141],
    at: [312, 190, "start"],
  },
  {
    from: "chase",
    to: "search",
    label: "見失った",
    bend: [256, 128, 196, 138, 162, 187],
    at: [188, 146, "end"],
  },
  {
    from: "search",
    to: "chase",
    label: "見えた",
    bend: [186, 200, 242, 184, 266, 141],
    at: [186, 225, "start"],
  },
  {
    from: "search",
    to: "patrol",
    label: "探し終えた",
    bend: [106, 206, 68, 200, 56, 141],
    at: [66, 200, "end"],
  },
];

/** 視野の角度（ラジアン）。 */
const VIEW_ANGLE = (110 * Math.PI) / 180;
const PATROL_SPEED = 1.1;
const CHASE_SPEED = 2.1;
const SEARCH_SPEED = 1.4;
/** 追われている間と、つかまった間の、プレイヤーの速さ（m/s）。 */
const PLAYER_SPEEDS: Partial<Record<State, number>> = {
  chase: 1.7,
  attack: 0.4,
};
/** 攻撃を始める距離と、やめる距離（m）。同じにすると、境目で 2 つの状態を行き来する。 */
const ATTACK_RANGE = 0.75;
const LEAVE_RANGE = 1.2;
/** 見失ったとみなすまでの時間（秒）。 */
const LOST_AFTER = 0.4;
/** 攻撃が当たるまでの時間と、遠くへ戻されたプレイヤーが動き出すまでの時間（秒）。 */
const HIT_AFTER = 0.8;
const RESPAWN_WAIT = 4;
/** 帯に出す長さ（秒）。 */
const HISTORY = 30;

const DIM = "#6b6660";
const NODE_FILL = "#211f1c";

/** 状態の図と、直近の状態を並べた帯。 */
function stateDiagram(context: Parameters<DemoModule["setup"]>[0]) {
  const { root } = diagramPanel(context, {
    title: "状態の図（明るい所が今の状態）",
    width: 352,
    height: 300,
    rem: 21,
  });
  const edges = EDGES.map((edge) => {
    const arrow = bentArrow(edge.bend, DIM);
    const [x, y, anchor] = edge.at;
    const label = svg(
      "text",
      { x, y, "text-anchor": anchor, "font-size": 12 },
      edge.label
    );
    root.append(arrow.node, label);
    return { edge, arrow, label };
  });
  const nodes = STATE_KEYS.map((key) => {
    const { name, x, y, color } = STATES[key];
    const box = svg("rect", {
      x: x - 38,
      y: y - 17,
      width: 76,
      height: 34,
      rx: 6,
      stroke: color,
      "stroke-width": 1.6,
    });
    const text = svg(
      "text",
      {
        x,
        y: y + 5.5,
        "text-anchor": "middle",
        "font-size": 15,
        "font-weight": 600,
      },
      name
    );
    root.append(box, text);
    return { key, box, text };
  });
  const track = svg("g", { transform: "translate(0 284)" });
  track.append(
    svg(
      "text",
      { x: 0, y: -4, "font-size": 11, fill: palette.muted },
      `直近 ${HISTORY} 秒`
    )
  );
  root.append(track);
  const bars = Array.from({ length: 40 }, () => {
    const bar = svg("rect", { y: 2, height: 10 });
    track.append(bar);
    return bar;
  });

  const paint = (state: State, passed: Edge | null) => {
    for (const { edge, arrow, label } of edges) {
      const lit = edge === passed;
      arrow.paint(lit ? palette.ink : DIM, lit ? 3 : 1.6);
      label.setAttribute("fill", lit ? palette.ink : palette.muted);
    }
    for (const { key, box, text } of nodes) {
      const active = key === state;
      box.setAttribute("fill", active ? STATES[key].color : NODE_FILL);
      text.setAttribute("fill", active ? palette.background : palette.ink);
    }
  };
  const paintHistory = (
    history: readonly { state: State; since: number }[],
    now: number
  ) => {
    for (const [index, bar] of bars.entries()) {
      const entry = history[index];
      const from = Math.max(0, (entry?.since ?? now) - now + HISTORY);
      const until = (history[index + 1]?.since ?? now) - now + HISTORY;
      const width = ((until - from) / HISTORY) * 352;
      bar.setAttribute("visibility", entry && width > 0 ? "visible" : "hidden");
      bar.setAttribute("x", String((from / HISTORY) * 352));
      bar.setAttribute("width", String(Math.max(0, width - 1)));
      bar.setAttribute("fill", entry ? STATES[entry.state].color : DIM);
    }
  };
  return { paint, paintHistory };
}

export const demo: DemoModule = {
  alt: "見張りの行動を有限状態機械で作るデモ。見張りは、巡回・警戒・追跡・攻撃・捜索のうち、どれか 1 つの状態にいる。視界の扇形は壁で切れていて、プレイヤーが入る、見え続ける、見失う、近づくといった条件で、次の状態へ移る。状態の図では、今の状態と、直前に通った矢印が明るくなり、下の帯に直近 30 秒の状態が並ぶ。床をクリックすると、プレイヤーを歩かせられる。",
  camera: ARENA_CAMERA,
  controls: [
    {
      type: "range",
      key: "range",
      label: "視界の距離（m）",
      min: 2,
      max: 8,
      step: 0.5,
      value: 4.5,
    },
    {
      type: "range",
      key: "notice",
      label: "警戒から追跡へ移るまで（秒）",
      min: 0,
      max: 2,
      step: 0.1,
      value: 0.8,
    },
    {
      type: "range",
      key: "look",
      label: "見回して探す時間（秒）",
      min: 1,
      max: 8,
      step: 0.5,
      value: 3,
    },
    {
      type: "toggle",
      key: "auto",
      label: "プレイヤーを自動で動かす",
      value: true,
    },
  ],
  legend: [
    { color: palette.lime, label: "プレイヤー" },
    { color: palette.coral, label: "見張りの視界（今の状態の色）" },
    { color: palette.violet, label: "最後に見た位置" },
  ],
  hint: "床をクリックすると、プレイヤーがそこへ歩きます。",
  setup(context) {
    const { scene, params } = context;
    reserveRight(context, ARENA_CAMERA.fov, 370);
    const map = arenaMap();
    const view = gridView(map);
    const player = playerActor(context, map, [
      at(map, 17, 2),
      at(map, 13, 6),
      at(map, 13, 9),
      at(map, 8, 9),
      at(map, 4, 8),
      at(map, 4, 6),
      at(map, 10, 4),
      at(map, 11, 1),
    ]);
    const guard = actor(context, map, {
      accent: palette.coral,
      start: at(map, 2, 9),
    });
    const patrol = patrolOf([
      at(map, 2, 9),
      at(map, 17, 9),
      at(map, 17, 13),
      at(map, 8, 14),
      at(map, 2, 13),
    ]);
    const fan = sightFan(map);
    const memory = floorRing(palette.violet, 0.22);
    const memoryLabel = context.label("最後に見た位置", {
      color: palette.violet,
      short: "最後に見た所",
    });
    scene.add(view, fan, memory, memoryLabel);
    const settleTags = stackTags(
      context,
      [guard.tag, player.tag],
      [memoryLabel]
    );
    const diagram = stateDiagram(context);
    const look = lookAround(guard);
    context.onPick(player.walkTo);

    const lastSeen = new Vector3();
    let state: State = "patrol";
    let now = 0;
    let entered = 0;
    /** 続けて見えている時間と、続けて見えていない時間。 */
    let seenFor = 0;
    let unseenFor = 0;
    let passed: Edge | null = null;
    const history: { state: State; since: number }[] = [{ state, since: 0 }];

    const enter = (next: State) => {
      passed =
        EDGES.find(({ from, to }) => from === state && to === next) ?? null;
      state = next;
      entered = now;
      look.reset();
      history.push({ state, since: now });
      while ((history[1]?.since ?? now) < now - HISTORY) {
        history.shift();
      }
    };
    const inState = () => now - entered;

    /** 状態ごとの「いる間の行動」と「次へ移る条件」。 */
    const updates: Record<State, (dt: number) => void> = {
      patrol: (dt) => {
        patrol(guard);
        guard.update(dt, PATROL_SPEED);
        if (seenFor > 0) {
          enter("alert");
        }
      },
      alert: (dt) => {
        guard.stop();
        guard.face(lastSeen);
        guard.update(dt);
        if (seenFor >= Number(params["notice"]) && seenFor > 0) {
          enter("chase");
        } else if (unseenFor > 2) {
          enter("patrol");
        }
      },
      chase: (dt) => {
        guard.goTo(lastSeen);
        guard.update(dt, CHASE_SPEED);
        if (guard.position.distanceTo(player.position) < ATTACK_RANGE) {
          enter("attack");
        } else if (unseenFor > LOST_AFTER) {
          enter("search");
        }
      },
      attack: (dt) => {
        strike(guard, player.position, dt, inState());
        if (inState() > HIT_AFTER) {
          player.respawn([guard.position], RESPAWN_WAIT);
        }
        if (guard.position.distanceTo(player.position) > LEAVE_RANGE) {
          enter("chase");
        }
      },
      search: (dt) => {
        const arrived = guard.position.distanceTo(lastSeen) < 0.25;
        if (arrived || look.seconds > 0) {
          look.update(dt);
        } else {
          guard.goTo(lastSeen);
          guard.update(dt, SEARCH_SPEED);
        }
        if (seenFor > 0) {
          enter("chase");
        } else if (look.seconds > Number(params["look"])) {
          enter("patrol");
        }
      },
    };

    const describe = () => {
      const texts: Record<State, string> = {
        patrol:
          "巡回：決めた道を歩く。視界（扇形）にプレイヤーが入ると「警戒」へ移る。",
        alert: `警戒：立ち止まって相手を見る。${Number(params["notice"]).toFixed(1)} 秒見え続けると「追跡」、2 秒見えなければ「巡回」へ移る。`,
        chase:
          "追跡：最後に見た位置へ走る。近づけば「攻撃」、壁の陰に入られて見失えば「捜索」へ移る。",
        attack:
          "攻撃：0.8 秒で当たり、プレイヤーは遠くの地点へ戻される。相手が離れたので「追跡」へ移る。",
        search:
          "捜索：最後に見た位置まで行き、見回す。見つければ「追跡」、見つからなければ「巡回」へ移る。",
      };
      return texts[state];
    };

    return {
      update({ dt }) {
        now += dt;
        const range = Number(params["range"]);
        player.update(
          dt,
          PLAYER_SPEEDS[state] ?? 1.2,
          state === "chase" ? [guard.position] : []
        );

        const sees = guard.sees(player.position, { angle: VIEW_ANGLE, range });
        if (sees) {
          lastSeen.copy(player.position);
        }
        seenFor = sees ? seenFor + Math.max(dt, 1e-6) : 0;
        unseenFor = sees ? 0 : unseenFor + dt;
        updates[state](dt);

        const { color, name, mark } = STATES[state];
        guard.tag.setText(`${name}${mark}`);
        guard.tag.setColor(color);
        fan.draw(guard.position, {
          heading: guard.heading,
          angle: VIEW_ANGLE,
          range,
          color,
        });
        guard.ring.visible = false;
        const remembers = state === "chase" || state === "search";
        memory.visible = remembers;
        memory.position.copy(lastSeen);
        // 見張りがそばに来たら、頭の上の札と重なるので消す
        memoryLabel.visible =
          remembers && !sees && guard.position.distanceTo(lastSeen) > 1;
        memoryLabel.position.copy(lastSeen).setY(0.35);
        settleTags(dt);
        diagram.paint(state, inState() < 1.2 ? passed : null);
        diagram.paintHistory(history, now);
        context.readout("今の状態", `${name}（${inState().toFixed(1)} 秒）`);
        context.readout("プレイヤー", sees ? "見えている" : "見えていない");
        context.caption(describe());
      },
      dispose() {
        view.dispose();
      },
    };
  },
};
