import type { Vector3 } from "three";
import { Mesh, MeshBasicMaterial, RingGeometry } from "three";
import {
  actor,
  ARENA_CAMERA,
  arenaMap,
  at,
  lookAround,
  patrolOf,
  playerActor,
  randomWalkable,
  sightFan,
  strike,
} from "../../arena";
import { diagramPanel, svg } from "../../diagram";
import { palette, rng } from "../../kit";
import { cellAt, floorRing, gridView, walkable } from "../../navgrid";
import { stackTags } from "../../tags";
import type { DemoContext, DemoModule } from "../../types";
import { reserveRight } from "../../widgets";

type Status = "success" | "failure" | "running";
/** 木の先にある節。条件はすぐに答え、行動は終わるまで「実行中」を返す。 */
type Leaf = {
  kind: "condition" | "action";
  label: string;
  run: (dt: number) => Status;
  /** 途中で打ち切られたときに呼ぶ。 */
  reset?: () => void;
};
type Branch = {
  kind: "selector" | "sequence";
  label: string;
  children: readonly TreeNode[];
};
type TreeNode = Leaf | Branch;

const STATUSES: Record<Status, { mark: string; name: string; color: string }> =
  {
    success: { mark: "✓", name: "成功", color: palette.lime },
    failure: { mark: "✕", name: "失敗", color: palette.coral },
    running: { mark: "▶", name: "実行中", color: palette.amber },
  };

const VIEW_ANGLE = (110 * Math.PI) / 180;
const SIGHT_RANGE = 4.5;
/** 攻撃を始める距離と、始めたあとに続ける距離（m）。同じにすると、境目で追跡と攻撃を行き来する。 */
const NEAR = 0.75;
const STILL_NEAR = 1.2;
/** 攻撃が当たるまでの時間（秒）と、反撃で減る体力。 */
const HIT_AFTER = 0.8;
const COUNTER_DAMAGE = 25;
const LOW_HP = 30;
/** 1 秒の休みで戻る体力。 */
const HEALING = 25;
const LOOK_TIME = 3;

const condition = (label: string, test: () => boolean): Leaf => ({
  kind: "condition",
  label,
  run: () => (test() ? "success" : "failure"),
});
const action = (
  label: string,
  run: (dt: number) => Status,
  reset?: () => void
): Leaf => ({ kind: "action", label, run, ...(reset && { reset }) });
const sequence = (label: string, ...children: Leaf[]): Branch => ({
  kind: "sequence",
  label,
  children,
});

const ROW = 17.5;
const INDENT = 22;
const DIM = "#6b6660";

/** 木を、上から下への字下げした一覧で描く。 */
function treeDiagram(context: DemoContext, tree: Branch) {
  const rows: { node: TreeNode; depth: number }[] = [];
  const list = (node: TreeNode, depth: number) => {
    rows.push({ node, depth });
    if ("children" in node) {
      for (const child of node.children) {
        list(child, depth + 1);
      }
    }
  };
  list(tree, 0);
  const { root } = diagramPanel(context, {
    title: "ビヘイビアツリー（上から順に評価する）",
    width: 336,
    height: rows.length * ROW + 6,
    rem: 21,
  });
  const middle = (row: number) => 12 + row * ROW;
  const cells = rows.map(({ node, depth }, row) => {
    const x = 6 + depth * INDENT;
    // 親の行から、この行まで下ろす線
    const parent = rows.findLastIndex(
      (candidate, index) => index < row && candidate.depth === depth - 1
    );
    if (parent !== -1) {
      const left = x - INDENT + 7;
      root.append(
        svg("path", {
          d: `M${left} ${middle(parent) + 8} V${middle(row)} H${x - 3}`,
          fill: "none",
          stroke: "#4a4641",
          "stroke-width": 1.2,
        })
      );
    }
    const band = svg("rect", {
      x: x - 2,
      y: middle(row) - ROW / 2 + 0.5,
      width: 336 - x,
      height: ROW - 1,
      rx: 3,
      fill: palette.amber,
      "fill-opacity": 0.18,
    });
    const isBranch = "children" in node;
    const symbol = node.kind === "selector" ? "？" : "→";
    const mark = svg("text", {
      x: x + 7,
      y: middle(row) + 4.5,
      "text-anchor": "middle",
      "font-size": 12,
      "font-weight": 700,
    });
    const label = svg(
      "text",
      {
        x: x + 18,
        y: middle(row) + 4.5,
        "font-size": 12.5,
        "font-weight": isBranch ? 700 : 500,
      },
      isBranch ? `${symbol} ${node.label}` : node.label
    );
    const result = svg("text", {
      x: 330,
      y: middle(row) + 4.5,
      "text-anchor": "end",
      "font-size": 11.5,
    });
    root.append(band, mark, label, result);
    return { node, band, mark, label, result };
  });
  const paint = (results: ReadonlyMap<TreeNode, Status>) => {
    for (const { node, band, mark, label, result } of cells) {
      const status = results.get(node);
      const shown = status && STATUSES[status];
      band.setAttribute(
        "visibility",
        status === "running" ? "visible" : "hidden"
      );
      mark.textContent = shown?.mark ?? "·";
      mark.setAttribute("fill", shown?.color ?? DIM);
      label.setAttribute("fill", shown ? palette.ink : DIM);
      result.textContent = shown?.name ?? "調べない";
      result.setAttribute("fill", shown?.color ?? DIM);
    }
  };
  return { paint };
}

/** 物音の広がりを示す輪。 */
function noiseRing() {
  const ring = new Mesh(
    new RingGeometry(0.92, 1, 64).rotateX(-Math.PI / 2),
    new MeshBasicMaterial({
      color: palette.sky,
      transparent: true,
      depthWrite: false,
      toneMapped: false,
    })
  );
  let age = Number.POSITIVE_INFINITY;
  const start = (point: Vector3) => {
    ring.position.copy(point).setY(0.03);
    age = 0;
  };
  const update = (dt: number) => {
    age += dt;
    ring.visible = age < 1.4;
    ring.scale.setScalar(0.2 + age * 3);
    ring.material.opacity = Math.max(0, 1 - age / 1.4);
  };
  return Object.assign(ring, { start, update });
}

export const demo: DemoModule = {
  alt: "見張りの判断を、ビヘイビアツリー（行動の木）で作るデモ。根のセレクターが、補給、攻撃、追跡、調べる、巡回の枝を上から順に試し、失敗しなかった最初の枝を採る。枝の中のシーケンスは、条件を確かめてから行動を順に進める。木の一覧に、節ごとの結果（成功・失敗・実行中・調べない）が毎フレーム出る。プレイヤーが見える、物音がする、体力が減るといった変化で、実行中の枝が切り替わる。",
  camera: ARENA_CAMERA,
  controls: [
    {
      type: "select",
      key: "click",
      label: "床をクリックしたとき",
      value: "noise",
      options: [
        { value: "noise", label: "物音を立てる" },
        { value: "walk", label: "プレイヤーを歩かせる" },
      ],
    },
    {
      type: "toggle",
      key: "reactive",
      label: "毎フレーム、根から評価し直す",
      value: true,
    },
    {
      type: "toggle",
      key: "auto",
      label: "プレイヤーを自動で動かす",
      value: true,
    },
    {
      type: "toggle",
      key: "noise",
      label: "ときどき物音を立てる",
      value: true,
    },
    { type: "button", key: "hurt", label: "見張りの体力を 20 にする" },
  ],
  legend: [
    { color: palette.lime, label: "プレイヤー" },
    { color: palette.coral, label: "見張りと視界" },
    { color: palette.sky, label: "物音・気になる所" },
    { color: palette.violet, label: "回復地点" },
  ],
  hint: "床をクリックすると、そこで物音を立てるか、プレイヤーを歩かせられます。",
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
    const look = lookAround(guard);
    const healSpot = at(map, 1, 1);
    const healRing = floorRing(palette.violet, 0.3);
    healRing.position.copy(healSpot);
    const healLabel = context.label("回復地点", { color: palette.violet });
    healLabel.position.copy(healSpot).setY(0.35);
    const fan = sightFan(map);
    const noise = noiseRing();
    const clue = floorRing(palette.sky, 0.24);
    const clueLabel = context.label("気になる所", { color: palette.sky });
    scene.add(view, fan, healRing, healLabel, noise, clue, clueLabel);
    const settleTags = stackTags(
      context,
      [guard.tag, player.tag],
      [healLabel, clueLabel]
    );

    const random = rng(5);
    let hp = 100;
    /** 満タンになるまで、補給を続ける印。 */
    let recovering = false;
    let striking = 0;
    let sees = false;
    /** 音のした所か、最後に相手を見た所。調べ終えたら消す。 */
    let curious: Vector3 | null = null;
    let nextNoise = 13;

    const makeNoise = (point: Vector3) => {
      noise.start(point);
      curious = point.clone().setY(0);
      look.reset();
    };
    context.onPick((point) => {
      if (params["click"] === "walk") {
        player.walkTo(point);
      } else if (walkable(map, cellAt(map, point.x, point.z))) {
        makeNoise(point);
      }
    });

    const walkGuard = (target: Vector3, dt: number, speed: number): Status => {
      guard.goTo(target);
      guard.update(dt, speed);
      return guard.position.distanceTo(target) < 0.25 ? "success" : "running";
    };
    const heal = sequence(
      "補給",
      condition("体力が 30 未満？", () => {
        recovering ||= hp < LOW_HP;
        return recovering;
      }),
      action("回復地点へ行く", (dt) => walkGuard(healSpot, dt, 1.7)),
      action("満タンまで休む", (dt) => {
        guard.stop();
        guard.update(dt);
        hp = Math.min(100, hp + dt * HEALING);
        recovering = hp < 100;
        return recovering ? "running" : "success";
      })
    );
    const attack = sequence(
      "攻撃",
      condition("敵が近い？", () => {
        const reach = striking > 0 ? STILL_NEAR : NEAR;
        return sees && guard.position.distanceTo(player.position) < reach;
      }),
      action(
        "攻撃する",
        (dt) => {
          striking += dt;
          strike(guard, player.position, dt, striking);
          if (striking < HIT_AFTER) {
            return "running";
          }
          striking = 0;
          hp = Math.max(5, hp - COUNTER_DAMAGE);
          player.respawn([guard.position], 4);
          return "success";
        },
        () => {
          striking = 0;
        }
      )
    );
    const chase = sequence(
      "追跡",
      condition("敵が見える？", () => sees),
      action("敵へ走る", (dt) => {
        if (!sees) {
          return "failure";
        }
        curious = player.position.clone();
        look.reset();
        guard.goTo(player.position);
        guard.update(dt, 2.1);
        const reached = guard.position.distanceTo(player.position) < NEAR;
        return reached ? "success" : "running";
      })
    );
    const investigate = sequence(
      "調べる",
      condition("気になる所がある？", () => curious !== null),
      action("そこへ行く", (dt) =>
        curious && look.seconds === 0 ? walkGuard(curious, dt, 1.5) : "success"
      ),
      action("見回す", (dt) => {
        look.update(dt);
        if (look.seconds < LOOK_TIME) {
          return "running";
        }
        curious = null;
        look.reset();
        return "success";
      })
    );
    const wander = action("次の地点まで巡回する", (dt) => {
      const reached = patrol(guard);
      guard.update(dt, 1.1);
      return reached ? "success" : "running";
    });
    const tree: Branch = {
      kind: "selector",
      label: "どれか 1 つ（セレクター）",
      children: [heal, attack, chase, investigate, wander],
    };
    const diagram = treeDiagram(context, tree);

    let results = new Map<TreeNode, Status>();
    let previous = results;
    /**
     * 子を順に評価する。セレクターは「失敗」の間、シーケンスは「成功」の間だけ次の子へ進む。
     * 根から評価し直さない設定では、前回「実行中」だった子から続ける。
     */
    const tickChildren = ({ kind, children }: Branch, dt: number) => {
      const goOn: Status = kind === "selector" ? "failure" : "success";
      const resumed =
        params["reactive"] === true
          ? 0
          : children.findIndex((child) => previous.get(child) === "running");
      for (const child of children.slice(Math.max(0, resumed))) {
        const result = tick(child, dt);
        if (result !== goOn) {
          return result;
        }
      }
      return goOn;
    };
    function tick(node: TreeNode, dt: number): Status {
      const status = "children" in node ? tickChildren(node, dt) : node.run(dt);
      results.set(node, status);
      return status;
    }
    /** 前回は実行中で、今回は評価されなかった行動を、始める前の状態に戻す。 */
    const resetInterrupted = () => {
      for (const [node, status] of previous) {
        if (
          status === "running" &&
          !results.has(node) &&
          !("children" in node)
        ) {
          node.reset?.();
        }
      }
    };

    const describe = (branch: TreeNode | undefined) => {
      if (params["reactive"] !== true) {
        return "根から評価し直さないと、実行中の行動が終わるまで、上の枝の条件を見ない。見つけても、すぐには反応しない。";
      }
      if (branch === heal) {
        return "補給：いちばん上の枝なので、戦っている途中でも割り込む。満タンになるまで、ほかの枝へは移らない。";
      }
      if (branch === attack) {
        return "攻撃：「敵が近い？」が成功したので、次の「攻撃する」を実行中。当てると反撃を受け、体力が 25 減る。";
      }
      if (branch === chase) {
        return "追跡：補給と攻撃の条件が失敗し、「敵が見える？」が成功した。見失うと失敗に変わり、下の枝へ進む。";
      }
      if (branch === investigate) {
        return "調べる：物音のした所か、最後に相手を見た所へ行って見回す。途中で相手が見えると、追跡に割り込まれる。";
      }
      return "巡回：上の 4 つの枝がすべて失敗したので、最後の行動を実行している。床をクリックすると物音がする。";
    };

    return {
      update({ dt }) {
        const chasing = results.get(chase) === "running";
        const struck = results.get(attack) === "running";
        const speed = chasing ? 1.7 : 1.2;
        player.update(
          dt,
          struck ? 0.4 : speed,
          chasing ? [guard.position] : []
        );
        sees = guard.sees(player.position, {
          angle: VIEW_ANGLE,
          range: SIGHT_RANGE,
        });
        nextNoise -= dt;
        if (nextNoise <= 0) {
          nextNoise = 12 + random() * 6;
          if (params["noise"] === true) {
            makeNoise(randomWalkable(map, random));
          }
        }
        noise.update(dt);

        previous = results;
        results = new Map();
        tick(tree, dt);
        resetInterrupted();
        diagram.paint(results);

        const branch = tree.children.find(
          (child) => (results.get(child) ?? "failure") !== "failure"
        );
        const name = branch === wander ? "巡回" : (branch?.label ?? "");
        guard.tag.setText(`${name}・体力 ${Math.round(hp)}`, name);
        fan.draw(guard.position, {
          heading: guard.heading,
          angle: VIEW_ANGLE,
          range: SIGHT_RANGE,
          color: sees ? palette.coral : palette.amber,
        });
        clue.visible = curious !== null && !sees;
        if (curious) {
          clue.position.copy(curious);
          clueLabel.position.copy(curious).setY(0.35);
        }
        clueLabel.visible =
          clue.visible && guard.position.distanceTo(clue.position) > 1;
        settleTags(dt);
        context.readout("採った枝", name);
        context.readout("評価した節", `${results.size} / 16`);
        context.readout("体力", String(Math.round(hp)));
        context.caption(describe(branch));
      },
      action(key) {
        if (key === "hurt") {
          hp = 20;
        }
      },
      dispose() {
        view.dispose();
      },
    };
  },
};
