import {
  Color,
  CylinderGeometry,
  InstancedMesh,
  Matrix4,
  MeshBasicMaterial,
  Quaternion,
  Vector3,
} from "three";
import {
  actor,
  ARENA_CAMERA,
  arenaMap,
  at,
  playerActor,
  sightFan,
} from "../../arena";
import { diagramPanel, svg } from "../../diagram";
import { clamp, palette, ramp, TAU } from "../../kit";
import { crouchLegs } from "../../mannequin";
import {
  cellAt,
  cellCenter,
  floorRing,
  gridSearch,
  gridView,
  lineOfSight,
  walkable,
} from "../../navgrid";
import type { GridMap } from "../../navgrid";
import { stackTags } from "../../tags";
import type { DemoContext, DemoModule } from "../../types";
import { reserveRight } from "../../widgets";

/** 候補の 1 点。near と range は 0〜1 の点数。 */
type Candidate = {
  position: Vector3;
  near: number;
  range: number;
  score: number;
  /** ふるいを通ったか。 */
  kept: boolean;
};
type Weights = { near: number; range: number; stay: number };

/** 敵との間に取りたい距離（m）。 */
const KEEP = 4;
/** クエリをやり直す間隔（秒）。 */
const INTERVAL = 0.4;
/** 歩く距離が、探す半径のこの倍を超える候補は、遠回りとして捨てる。 */
const DETOUR = 1.6;
const RUN_SPEED = 2.2;
/** 候補が「今の行き先」と同じだとみなす距離（m）。 */
const SAME_SPOT = 0.3;

const SCORE_COLORS = ["#4d5a35", "#8fb848", "#e2ffa3"] as const;
const REJECTED = "#5a544d";

/** 兵士の周りの歩ける地点を、候補として並べる。 */
function generate(
  map: GridMap,
  from: Vector3,
  enemy: Vector3,
  radius: number
): (Candidate & { walk: number })[] {
  // 歩く距離は、兵士の位置から 1 回だけ広げて、全部の候補でまとめて使う。
  // この地図は平地だけなので、コストは通ったセルの数（斜めは √2）と同じになる
  const { g } = gridSearch(map, [cellAt(map, from.x, from.z)], -1, {
    mode: "dijkstra",
    diagonal: true,
  });
  const found: (Candidate & { walk: number })[] = [];
  for (const cell of map.blocked.keys()) {
    const position = cellCenter(map, cell);
    if (!walkable(map, cell) || position.distanceTo(from) > radius) {
      continue;
    }
    const walk = (g[cell] ?? Number.POSITIVE_INFINITY) * map.cell;
    const away = position.distanceTo(enemy);
    found.push({
      position,
      walk,
      near: clamp(1 - walk / (radius * DETOUR), 0, 1),
      range: clamp(1 - Math.abs(away - KEEP) / KEEP, 0, 1),
      score: 0,
      kept: true,
    });
  }
  return found;
}

/** 重みつきの平均。重みが全部 0 なら、どの候補も同じ点にする。 */
const averageOf = (candidate: Candidate, weights: Weights) => {
  const total = weights.near + weights.range;
  return total === 0
    ? 0
    : (candidate.near * weights.near + candidate.range * weights.range) / total;
};

/** 候補の点。得点が高いほど明るく大きい。捨てた候補は小さな灰色の点。 */
function candidateDots(capacity: number) {
  const dots = new InstancedMesh(
    new CylinderGeometry(0.16, 0.16, 0.03, 20),
    new MeshBasicMaterial({ toneMapped: false }),
    capacity
  );
  dots.frustumCulled = false;
  const matrix = new Matrix4();
  const size = new Vector3();
  const upright = new Quaternion();
  const place = new Vector3();
  const gray = new Color(REJECTED);
  const paint = (
    candidates: readonly Candidate[],
    valueOf: (candidate: Candidate) => number
  ) => {
    for (const [index, candidate] of candidates.entries()) {
      const value = clamp(valueOf(candidate), 0, 1);
      const scale = candidate.kept ? 0.45 + 0.55 * value : 0.28;
      matrix.compose(
        place.copy(candidate.position).setY(0.02),
        upright,
        size.set(scale, 1, scale)
      );
      dots.setMatrixAt(index, matrix);
      dots.setColorAt(
        index,
        candidate.kept ? ramp(value, [...SCORE_COLORS]) : gray
      );
    }
    dots.count = candidates.length;
    dots.instanceMatrix.needsUpdate = true;
    if (dots.instanceColor) {
      dots.instanceColor.needsUpdate = true;
    }
  };
  return Object.assign(dots, { paint });
}

const PANEL = { width: 336, height: 160 };
const BAR = { x: 100, width: 150 };

/** ふるいで残った数と、選んだ地点の得点の内訳。 */
function queryPanel(context: DemoContext) {
  const { root } = diagramPanel(context, {
    title: "クエリの結果",
    ...PANEL,
    rem: 21,
  });
  const row = (y: number, label: string, color: string) => {
    const name = svg("text", { x: 0, y: y + 11, "font-size": 12.5 }, label);
    name.setAttribute("fill", palette.ink);
    const track = svg("rect", {
      x: BAR.x,
      y: y + 2,
      width: BAR.width,
      height: 9,
      rx: 1.5,
      fill: "#35322e",
    });
    const bar = svg("rect", {
      x: BAR.x,
      y: y + 2,
      width: 0,
      height: 9,
      rx: 1.5,
      fill: color,
    });
    const value = svg("text", {
      x: PANEL.width,
      y: y + 11,
      "text-anchor": "end",
      "font-size": 12.5,
      fill: palette.ink,
    });
    root.append(name, track, bar, value);
    return (ratio: number, text: string) => {
      bar.setAttribute("width", String(clamp(ratio, 0, 1) * BAR.width));
      value.textContent = text;
    };
  };
  const heading = (y: number, text: string) => {
    root.append(
      svg("text", { x: 0, y, "font-size": 11, fill: palette.muted }, text)
    );
  };
  const rows = {
    all: row(4, "並べた候補", palette.muted),
    kept: row(23, "残った候補", SCORE_COLORS[1]),
  };
  heading(60, "選んだ地点の点数 × 重み");
  const scores = {
    near: row(66, "自分から近い", SCORE_COLORS[1]),
    range: row(85, `敵から ${KEEP} m`, SCORE_COLORS[1]),
    stay: row(104, "今の行き先", palette.sky),
    total: row(131, "平均＋加点", SCORE_COLORS[2]),
  };
  return { ...rows, ...scores };
}

export const demo: DemoModule = {
  alt: "周りの候補地点を評価して、隠れる場所を選ぶ環境クエリのデモ。兵士の周りの床に候補の点を並べ、敵から見える地点をふるいで捨て、残りに「自分から近い」「敵から 4 m くらい離れる」の得点を付ける。得点が高い点ほど明るく大きく、いちばん高い地点に白い輪が付く。敵が歩いて見える範囲が変わるたびに選び直し、兵士は次の物陰へ走る。得点の内訳と、残った候補の数を図で示す。",
  camera: ARENA_CAMERA,
  controls: [
    {
      type: "toggle",
      key: "hidden",
      label: "敵から見える候補を捨てる",
      value: true,
    },
    {
      type: "range",
      key: "near",
      label: "重み：自分から近い",
      min: 0,
      max: 2,
      step: 0.1,
      value: 1,
    },
    {
      type: "range",
      key: "range",
      label: `重み：敵から ${KEEP} m くらい離れる`,
      min: 0,
      max: 2,
      step: 0.1,
      value: 1,
    },
    {
      type: "range",
      key: "stay",
      label: "今の行き先への加点",
      min: 0,
      max: 0.4,
      step: 0.05,
      value: 0.1,
    },
    {
      type: "range",
      key: "radius",
      label: "候補を並べる半径（m）",
      min: 1.5,
      max: 7,
      step: 0.5,
      value: 4,
    },
    {
      type: "select",
      key: "view",
      label: "点の明るさと大きさ",
      value: "total",
      options: [
        { value: "total", label: "合計の得点" },
        { value: "near", label: "自分から近い" },
        { value: "range", label: "敵との距離" },
      ],
    },
    {
      type: "toggle",
      key: "auto",
      label: "敵を自動で動かす",
      value: true,
    },
  ],
  legend: [
    { color: palette.sky, label: "兵士" },
    { color: palette.coral, label: "敵と、敵から見える範囲" },
    { color: SCORE_COLORS[1], label: "候補（得点が高いほど明るく大きい）" },
    { color: REJECTED, label: "ふるいで捨てた候補" },
    { color: palette.ink, label: "選んだ地点" },
  ],
  hint: "床をクリックすると、敵がそこへ歩きます。",
  setup(context) {
    const { scene, params } = context;
    reserveRight(context, ARENA_CAMERA.fov, 370);
    const map = arenaMap();
    const view = gridView(map);
    const enemy = playerActor(
      context,
      map,
      [
        at(map, 16, 9),
        at(map, 17, 13),
        at(map, 13, 13),
        at(map, 12, 9),
        at(map, 8, 9),
        at(map, 8, 13),
        at(map, 2, 13),
        at(map, 2, 9),
        at(map, 8, 8),
        at(map, 12, 6),
        at(map, 17, 5),
        at(map, 12, 6),
      ],
      { accent: palette.coral, name: "敵" }
    );
    const soldier = actor(context, map, {
      accent: palette.sky,
      start: at(map, 9, 10),
    });
    const fan = sightFan(map, 0.3);
    const dots = candidateDots(map.blocked.length);
    const chosenRing = floorRing(palette.ink, 0.27);
    const chosenLabel = context.label("");
    scene.add(view, fan, dots, chosenRing, chosenLabel);
    const settleTags = stackTags(
      context,
      [soldier.tag, enemy.tag],
      [chosenLabel]
    );
    context.onPick(enemy.walkTo);
    const panel = queryPanel(context);

    let candidates: Candidate[] = [];
    let chosen: Candidate | null = null;
    let elapsed = 0;
    let settings = "";
    let watched = 0;
    let exposed = 0;

    const weightsNow = (): Weights => ({
      near: Number(params["near"]),
      range: Number(params["range"]),
      stay: Number(params["stay"]),
    });
    const isCurrent = (candidate: Candidate) =>
      chosen !== null &&
      chosen.position.distanceTo(candidate.position) < SAME_SPOT;

    const report = (best: Candidate | null, weights: Weights) => {
      const kept = candidates.filter((candidate) => candidate.kept).length;
      panel.all(1, String(candidates.length));
      panel.kept(kept / Math.max(1, candidates.length), String(kept));
      const near = best?.near ?? 0;
      const range = best?.range ?? 0;
      const bonus = best && isCurrent(best) ? weights.stay : 0;
      panel.near(near, `${near.toFixed(2)} × ${weights.near.toFixed(1)}`);
      panel.range(range, `${range.toFixed(2)} × ${weights.range.toFixed(1)}`);
      panel.stay(bonus, bonus > 0 ? `＋${bonus.toFixed(2)}` : "—");
      panel.total((best?.score ?? 0) / 1.4, best ? best.score.toFixed(2) : "—");
    };

    /** 並べる → ふるう → 得点を付ける → いちばん高い地点を選ぶ。 */
    const query = () => {
      const radius = Number(params["radius"]);
      const weights = weightsNow();
      const found = generate(map, soldier.position, enemy.position, radius);
      let best: Candidate | null = null;
      for (const candidate of found) {
        const seen = lineOfSight(map, enemy.position, candidate.position);
        candidate.kept =
          candidate.walk < radius * DETOUR &&
          !(seen && params["hidden"] === true);
        candidate.score =
          averageOf(candidate, weights) +
          (isCurrent(candidate) ? weights.stay : 0);
        if (candidate.kept && (!best || candidate.score > best.score)) {
          best = candidate;
        }
      }
      candidates = found;
      if (best) {
        soldier.goTo(best.position);
      }
      report(best, weights);
      chosen = best;
    };

    const describe = (hidden: boolean) => {
      if (params["hidden"] !== true) {
        return "敵から見えるかを調べないので、得点が高ければ、丸見えの場所でも選んでしまう。";
      }
      if (chosen === null) {
        return "ふるいを通った候補が 1 つもない。半径を広げるか、条件をゆるめて探し直す必要がある。";
      }
      if (weightsNow().stay === 0) {
        return "今の行き先への加点がないと、点数の近い地点が入れ替わるたびに、行き先が変わる。";
      }
      return hidden
        ? "選んだ地点に隠れている。敵が動くと見える範囲が変わるので、0.4 秒ごとに選び直す。"
        : "敵から見える地点を捨て、残りでいちばん得点の高い地点（白い輪）へ走っている。";
    };

    return {
      update({ dt }) {
        enemy.update(dt, 1);
        const next = JSON.stringify([
          params["hidden"],
          weightsNow(),
          params["radius"],
        ]);
        elapsed += dt;
        if (next !== settings) {
          settings = next;
          elapsed = INTERVAL;
          watched = 0;
          exposed = 0;
        }
        if (elapsed >= INTERVAL) {
          elapsed = 0;
          query();
        }
        soldier.update(dt, RUN_SPEED);
        const seen = lineOfSight(map, enemy.position, soldier.position);
        watched += dt;
        exposed += seen ? dt : 0;
        if (soldier.arrived) {
          soldier.face(enemy.position);
          crouchLegs(soldier.man, seen ? 0 : 0.3);
        }

        const views: Record<string, (candidate: Candidate) => number> = {
          near: (candidate) => candidate.near,
          range: (candidate) => candidate.range,
        };
        dots.paint(
          candidates,
          views[String(params["view"])] ?? ((candidate) => candidate.score)
        );
        fan.draw(enemy.position, {
          heading: 0,
          angle: TAU,
          range: 9,
          color: palette.coral,
        });
        soldier.tag.setText(seen ? "兵士（見えている）" : "兵士", "兵士");
        chosenRing.visible = chosen !== null;
        const arrived =
          chosen !== null && soldier.position.distanceTo(chosen.position) < 0.8;
        chosenLabel.visible = chosen !== null && !arrived;
        if (chosen) {
          chosenRing.position.copy(chosen.position);
          chosenLabel.position.copy(chosen.position).setY(0.3);
          chosenLabel.setText(`得点 ${chosen.score.toFixed(2)}`);
        }
        settleTags(dt);
        context.readout("兵士", seen ? "敵から見えている" : "隠れている");
        context.readout(
          "見えていた時間",
          `${Math.round((exposed / Math.max(1e-6, watched)) * 100)}%`
        );
        context.caption(describe(!seen && soldier.arrived));
      },
      dispose() {
        view.dispose();
        dots.dispose();
      },
    };
  },
};
