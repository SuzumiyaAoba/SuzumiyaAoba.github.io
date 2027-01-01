import type { Vector3 } from "three";
import { campsite, PLACES } from "../../campsite";
import type { Place } from "../../campsite";
import { diagramPanel, svg } from "../../diagram";
import { palette } from "../../kit";
import { crouchLegs, mannequin } from "../../mannequin";
import type { Mannequin } from "../../mannequin";
import { floorRing, MinHeap, walker } from "../../navgrid";
import { stackTags } from "../../tags";
import type { DemoContext, DemoModule } from "../../types";
import { reserveRight } from "../../widgets";

/** 世界の状態。1 つの事実を 1 ビットで表す。 */
const FACTS = {
  axeThere: { bit: 1, name: "斧が切り株にある" },
  hasAxe: { bit: 2, name: "斧を持っている" },
  hasWood: { bit: 4, name: "薪を持っている" },
  hasMoney: { bit: 8, name: "お金を持っている" },
  fire: { bit: 16, name: "火がある" },
} as const;
type Fact = keyof typeof FACTS;
const FACT_KEYS = [
  "axeThere",
  "hasAxe",
  "hasWood",
  "hasMoney",
  "fire",
] as const;
const GOAL: Fact = "fire";

const holds = (state: number, fact: Fact) => (state & FACTS[fact].bit) !== 0;
const withFact = (state: number, fact: Fact, value: boolean) => {
  const { bit } = FACTS[fact];
  const cleared = state & ~bit;
  return cleared + (value ? bit : 0);
};

type Action = {
  name: string;
  place: Place;
  /** 作業にかかる時間（秒）。これがコストになる。 */
  seconds: number;
  /** 前提と効果。書いていない事実は、問わない・変えない。 */
  needs: Partial<Record<Fact, boolean>>;
  effects: Partial<Record<Fact, boolean>>;
  pose: "crouch" | "chop" | "serve";
};

const ACTIONS: readonly Action[] = [
  {
    name: "斧を拾う",
    place: "stump",
    seconds: 1,
    needs: { axeThere: true, hasAxe: false },
    effects: { axeThere: false, hasAxe: true },
    pose: "crouch",
  },
  {
    name: "木を切る",
    place: "forest",
    seconds: 3,
    needs: { hasAxe: true, hasWood: false },
    effects: { hasWood: true },
    pose: "chop",
  },
  {
    name: "枝を集める",
    place: "branches",
    seconds: 10,
    needs: { hasWood: false },
    effects: { hasWood: true },
    pose: "crouch",
  },
  {
    name: "店を手伝う",
    place: "shop",
    seconds: 8,
    needs: { hasMoney: false },
    effects: { hasMoney: true },
    pose: "serve",
  },
  {
    name: "薪を買う",
    place: "shop",
    seconds: 1,
    needs: { hasMoney: true, hasWood: false },
    effects: { hasMoney: false, hasWood: true },
    pose: "serve",
  },
  {
    name: "火を起こす",
    place: "camp",
    seconds: 1.5,
    needs: { hasWood: true, fire: false },
    effects: { hasWood: false, fire: true },
    pose: "crouch",
  },
];

const WALK_SPEED = 1.7;
/** 火が燃えている時間（秒）。消えると、目標がまた満たされなくなる。 */
const BURN_TIME = 6;
/** 見積もりに使う、行動 1 つのコストの下限。 */
const CHEAPEST = Math.min(...ACTIONS.map(({ seconds }) => seconds));

const usable = ({ needs }: Action, state: number) =>
  FACT_KEYS.every(
    (fact) => needs[fact] === undefined || needs[fact] === holds(state, fact)
  );
const apply = ({ effects }: Action, state: number) => {
  let next = state;
  for (const fact of FACT_KEYS) {
    const value = effects[fact];
    if (value !== undefined) {
      next = withFact(next, fact, value);
    }
  }
  return next;
};
const walkTime = (from: Vector3, to: Vector3) =>
  from.distanceTo(to) / WALK_SPEED;

type Step = { action: Action; walk: number; cost: number };
type Plan = { steps: readonly Step[]; cost: number };

/** 表に書く、行動の順番と名前。 */
const titleOf = (step: Step | undefined, index: number) =>
  step ? `${index + 1}. ${step.action.name}` : "";
/** 表に書く、移動のコストと作業のコスト。 */
const priceOf = (step: Step | undefined) =>
  step
    ? `${(step.cost - step.action.seconds).toFixed(1)}＋${step.action.seconds.toFixed(1)}`
    : "";

const costOf = (action: Action, from: Vector3, weight: number): Step => {
  const walk = walkTime(from, PLACES[action.place]);
  return { action, walk, cost: walk * weight + action.seconds };
};

/**
 * 世界の状態をノード、行動を辺とみなした A*。
 * 満たしていない目標が残っていれば、あと 1 つは行動が要る、というのが見積もり h。
 */
function makePlan(state: number, from: Vector3, weight: number) {
  type Node = { state: number; at: Vector3; plan: Plan };
  const nodes: Node[] = [{ state, at: from, plan: { steps: [], cost: 0 } }];
  const open = new MinHeap();
  open.push(0, 0);
  const best = new Map<string, number>();
  let expanded = 0;
  /** 手順に行動を 1 つ足す。同じ状態へもっと安く着く手順があれば、候補に加えない。 */
  const extend = (node: Node, action: Action) => {
    const step = costOf(action, node.at, weight);
    const cost = node.plan.cost + step.cost;
    const next = apply(action, node.state);
    const key = `${next}@${action.place}`;
    if (cost >= (best.get(key) ?? Number.POSITIVE_INFINITY)) {
      return;
    }
    best.set(key, cost);
    const guess = holds(next, GOAL) ? 0 : CHEAPEST;
    open.push(nodes.length, cost + guess);
    nodes.push({
      state: next,
      at: PLACES[action.place],
      plan: { steps: [...node.plan.steps, step], cost },
    });
  };
  for (let index = open.pop(); index !== undefined; index = open.pop()) {
    const node = nodes[index];
    if (!node) {
      break;
    }
    expanded++;
    if (holds(node.state, GOAL)) {
      return { plan: node.plan, expanded };
    }
    for (const action of ACTIONS.filter((one) => usable(one, node.state))) {
      extend(node, action);
    }
  }
  return { plan: null, expanded };
}

const reaches = (state: number, steps: readonly Step[]) => {
  let current = state;
  for (const { action } of steps) {
    if (!usable(action, current)) {
      return false;
    }
    current = apply(action, current);
  }
  return holds(current, GOAL);
};

/** 比べるために、目標へ届く手順を全部数え上げる。むだな行動を含む手順は除く。 */
function allPlans(state: number, from: Vector3, weight: number) {
  const plans: Plan[] = [];
  const visit = (current: number, at: Vector3, { steps, cost }: Plan) => {
    if (holds(current, GOAL)) {
      plans.push({ steps, cost });
      return;
    }
    if (steps.length === ACTIONS.length) {
      return;
    }
    for (const action of ACTIONS) {
      if (usable(action, current)) {
        const step = costOf(action, at, weight);
        visit(apply(action, current), PLACES[action.place], {
          steps: [...steps, step],
          cost: cost + step.cost,
        });
      }
    }
  };
  visit(state, from, { steps: [], cost: 0 });
  return plans
    .filter(
      ({ steps }) =>
        !steps.some((_, skipped) =>
          reaches(
            state,
            steps.filter((__, index) => index !== skipped)
          )
        )
    )
    .toSorted((a, b) => a.cost - b.cost);
}

const namesOf = ({ steps }: Plan) =>
  steps.map(({ action }) => action.name).join(" → ");

const PANEL_WIDTH = 336;
const DIM = "#6b6660";

/** 世界の状態、選んだ手順、ほかの手順を並べた図。 */
function planPanel(context: DemoContext) {
  const { root } = diagramPanel(context, {
    title: "目標「火がある」への計画",
    width: PANEL_WIDTH,
    height: 236,
    rem: 21,
  });
  const text = (x: number, y: number, size: number, anchor = "start") => {
    const element = svg("text", {
      x,
      y,
      "font-size": size,
      "text-anchor": anchor,
      fill: palette.ink,
    });
    root.append(element);
    return element;
  };
  const heading = (y: number, content: string) => {
    const element = text(0, y, 11);
    element.textContent = content;
    element.setAttribute("fill", palette.muted);
  };
  heading(12, "世界の状態");
  const facts = FACT_KEYS.map((fact, index) => {
    const x = [0, 124, 230][index % 3] ?? 0;
    const y = 20 + Math.floor(index / 3) * 19;
    const box = svg("rect", { x: x + 0.5, y: y + 0.5, width: 11, height: 11 });
    root.append(box);
    const label = text(x + 17, y + 10.5, 12);
    label.textContent = FACTS[fact].name;
    return { fact, box, label };
  });
  heading(80, "選んだ手順（移動＋作業のコスト）");
  const steps = [0, 1, 2, 3].map((index) => {
    const y = 88 + index * 19;
    const band = svg("rect", {
      x: 0,
      y,
      width: PANEL_WIDTH,
      height: 17,
      rx: 3,
      fill: palette.amber,
      "fill-opacity": 0.22,
    });
    root.append(band);
    return {
      band,
      name: text(6, y + 13, 13),
      cost: text(PANEL_WIDTH - 6, y + 13, 12, "end"),
    };
  });
  heading(184, "手順の比較（コストの合計）");
  const plans = [0, 1, 2].map((index) => ({
    name: text(6, 200 + index * 16, 11.5),
    cost: text(PANEL_WIDTH - 6, 200 + index * 16, 12, "end"),
  }));

  const paint = (state: number, plan: Plan | null, current: number) => {
    for (const { fact, box, label } of facts) {
      const on = holds(state, fact);
      const color = fact === GOAL ? palette.amber : palette.lime;
      box.setAttribute("fill", on ? color : "none");
      box.setAttribute("stroke", on ? color : DIM);
      label.setAttribute("fill", on ? palette.ink : DIM);
    }
    for (const [index, { band, name, cost }] of steps.entries()) {
      const step = plan?.steps[index];
      const isCurrent = step !== undefined && index === current;
      band.setAttribute("visibility", isCurrent ? "visible" : "hidden");
      const color = index < current ? DIM : palette.ink;
      name.setAttribute("fill", color);
      cost.setAttribute("fill", color);
      name.textContent = titleOf(step, index);
      cost.textContent = priceOf(step);
    }
  };
  const compare = (candidates: readonly Plan[]) => {
    for (const [index, { name, cost }] of plans.entries()) {
      const plan = candidates[index];
      const color = index === 0 ? palette.lime : palette.muted;
      name.textContent = plan ? namesOf(plan) : "";
      cost.textContent = plan ? plan.cost.toFixed(1) : "";
      name.setAttribute("fill", color);
      cost.setAttribute("fill", color);
    }
  };
  return { paint, compare };
}

/** 作業中の姿勢。 */
function work(man: Mannequin, pose: Action["pose"], time: number) {
  const arms = [man.upperArm.L, man.upperArm.R];
  if (pose === "chop") {
    for (const arm of arms) {
      arm.rotation.x = -1.5 + Math.sin(time * 6) * 0.9;
    }
    return;
  }
  if (pose === "crouch") {
    crouchLegs(man, 0.34);
    man.spine.rotation.x = 0.5;
  }
  for (const [index, arm] of arms.entries()) {
    arm.rotation.x = -0.9 + Math.sin(time * 7 + index * Math.PI) * 0.35;
  }
}

export const demo: DemoModule = {
  alt: "目標と行動の一覧から、手順を自動で組み立てる GOAP のデモ。野営地の村人の目標は「火がある」。行動には、前提（斧を持っている、薪を持っている、お金を持っている）と効果があり、移動と作業の時間の合計が最も小さい手順を A* で探す。斧があれば「斧を拾う、木を切る、火を起こす」、お金があれば「薪を買う、火を起こす」と、同じ行動の一覧から別の手順ができる。途中で状態が変わると、その場から計画し直す。",
  camera: { position: [0, 8.6, 7.4], target: [0, 0, 0.2], fov: 38 },
  controls: [
    { type: "toggle", key: "axe", label: "斧がある", value: true },
    { type: "toggle", key: "money", label: "お金を持っている", value: false },
    {
      type: "range",
      key: "weight",
      label: "移動のコストの倍率",
      min: 0,
      max: 3,
      step: 0.1,
      value: 1,
    },
    { type: "button", key: "douse", label: "火を消す" },
  ],
  legend: [
    { color: palette.amber, label: "村人と、実行中の行動" },
    { color: palette.lime, label: "成り立っている事実・選んだ手順" },
    { color: palette.muted, label: "ほかの手順" },
  ],
  hint: "行動の途中で「斧がある」を切り替えると、その場で計画し直します。",
  setup(context) {
    const { scene, params, camera } = context;
    reserveRight(context, camera.fov, 370);
    const site = campsite();
    const man = mannequin({ accent: palette.amber });
    const villager = walker(man, { speed: WALK_SPEED });
    man.hand.R.add(site.heldAxe);
    man.chest.add(site.bundle);
    const ring = floorRing(palette.amber, 0.26);
    const tag = context.label("", { color: palette.amber });
    scene.add(site.group, man.root, ring, tag);
    const places = (
      [
        ["stump", "切り株"],
        ["forest", "森"],
        ["branches", "落ちた枝"],
        ["shop", "薪の店"],
      ] as const
    ).map(([place, name]) => {
      const label = context.label(name, { tone: "muted" });
      label.position.copy(PLACES[place]).setY(0);
      label.position.z += 0.55;
      scene.add(label);
      return label;
    });
    const settleTags = stackTags(context, [tag], places);
    const panel = planPanel(context);

    let state = 0;
    let plan: Plan | null = null;
    let expanded = 0;
    let current = 0;
    /** 今の行動の作業を始めてからの時間。歩いている間は 0。 */
    let worked = 0;
    let burning = 0;
    let settings = "";
    let now = 0;
    let replannedAt = Number.NEGATIVE_INFINITY;
    villager.setPath([PLACES.camp]);

    const setState = (fact: Fact, value: boolean) => {
      state = withFact(state, fact, value);
    };
    const headTo = (step: Step | undefined) => {
      worked = 0;
      villager.setPath(
        step
          ? [villager.position.clone(), PLACES[step.action.place]]
          : [villager.position.clone()]
      );
    };
    const replan = () => {
      const weight = Number(params["weight"]);
      const found = makePlan(state, villager.position, weight);
      ({ plan, expanded } = found);
      current = 0;
      headTo(plan?.steps[0]);
      panel.compare(allPlans(state, villager.position, weight));
    };
    /** 設定の「斧がある」「お金を持っている」を、世界の状態に反映する。 */
    const readSettings = () => {
      const hasAxe = params["axe"] === true;
      setState("hasAxe", hasAxe && holds(state, "hasAxe"));
      setState("axeThere", hasAxe && !holds(state, "hasAxe"));
      setState("hasMoney", params["money"] === true);
    };
    const settingsNow = () =>
      [params["axe"], params["money"], params["weight"]].join("|");
    const extinguish = () => {
      setState("fire", false);
      burning = 0;
      replan();
    };

    const finish = (action: Action) => {
      state = apply(action, state);
      if (holds(state, "hasMoney") !== (params["money"] === true)) {
        context.setParam("money", holds(state, "hasMoney"));
        settings = settingsNow();
      }
      current++;
      headTo(plan?.steps[current]);
    };
    const act = (dt: number) => {
      const action = plan?.steps[current]?.action;
      if (!action) {
        villager.update(dt);
        return;
      }
      if (!usable(action, state)) {
        replan();
        return;
      }
      const { done } = villager.update(dt);
      if (!done) {
        return;
      }
      worked += dt;
      work(man, action.pose, worked);
      if (worked >= action.seconds) {
        finish(action);
      }
    };

    const describe = (action: Action | undefined) => {
      if (now - replannedAt < 2.5) {
        return "世界の状態かコストが変わったので、今いる所から計画し直した。";
      }
      if (holds(state, GOAL)) {
        return `目標を満たした。火は ${BURN_TIME} 秒で消え、目標がまた満たされなくなるので、今の状態から計画し直す。`;
      }
      if (!action) {
        return "目標に届く手順がない。";
      }
      const listOf = (facts: Action["needs"], value: boolean) =>
        FACT_KEYS.filter((fact) => facts[fact] === value)
          .map((fact) => `「${FACTS[fact].name}」`)
          .join("と");
      const needs = listOf(action.needs, true);
      return `${action.name}：前提は${needs || "なし"}。終えると${listOf(action.effects, true)}が成り立つ。`;
    };

    return {
      update({ time, dt }) {
        now += dt;
        if (settingsNow() !== settings) {
          replannedAt = settings === "" ? replannedAt : now;
          settings = settingsNow();
          readSettings();
          replan();
        }
        if (holds(state, GOAL)) {
          burning += dt;
          villager.update(0);
          if (burning > BURN_TIME) {
            extinguish();
          }
        } else {
          act(dt);
        }

        const action = plan?.steps[current]?.action;
        const lit = holds(state, GOAL);
        site.stuckAxe.visible = holds(state, "axeThere");
        site.heldAxe.visible = holds(state, "hasAxe");
        site.bundle.visible = holds(state, "hasWood");
        site.showFire(action?.place === "camp" && worked > 0, lit, time);
        ring.position.copy(villager.position);
        tag.position.copy(villager.position).setY(1.25);
        tag.setText(lit ? "火に当たる" : (action?.name ?? ""));
        settleTags(dt);
        panel.paint(state, plan, current);
        context.readout("調べた状態", String(expanded));
        context.readout(
          "見積もりの時間",
          `${(plan?.steps ?? []).reduce((sum, { walk, action: { seconds } }) => sum + walk + seconds, 0).toFixed(1)} 秒`
        );
        context.caption(describe(action));
      },
      action(key) {
        if (key === "douse" && holds(state, GOAL)) {
          extinguish();
        }
      },
    };
  },
};
