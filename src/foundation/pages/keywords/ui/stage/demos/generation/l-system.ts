import {
  Box3,
  Color,
  ConeGeometry,
  Mesh,
  MeshBasicMaterial,
  MeshStandardMaterial,
  PointLight,
  Quaternion,
  Vector3,
} from "three";
import { leafField, leafTint, limbField } from "../../branches";
import { clamp, marker, mix, palette, rng } from "../../kit";
import { loads, rewrite, trace } from "../../turtle";
import type { Grammar, Stride, Trace } from "../../turtle";
import type { DemoModule } from "../../types";
import { HUD_CODE_FONT, HUD_FONT, hudCanvas } from "../../widgets";

type Kind = "tree" | "grass" | "bolt" | "flake";
type Preset = Grammar & {
  label: string;
  /** 選んだときに合わせる、書き換えの回数・曲がる角度（度）・角度のばらつき。 */
  rounds: number;
  angle: number;
  vary: number;
  /** 書き換えの回数の上限。これより増やすと、線が細かくなりすぎる。 */
  most: number;
};

const always = (to: string) => [{ to, chance: 1 }];

const PRESETS: Record<Kind, Preset> = {
  tree: {
    label: "3D の木",
    axiom: "X",
    rules: { X: always("F[&X]/[&X]/[&X]") },
    seedling: "X",
    rounds: 6,
    angle: 27,
    vary: 0.2,
    most: 6,
  },
  grass: {
    label: "草（平面）",
    axiom: "X",
    rules: { X: always("F+[[X]-X]-F[-FX]+X"), F: always("FF") },
    seedling: "X",
    rounds: 5,
    angle: 25,
    vary: 0.1,
    most: 6,
  },
  bolt: {
    label: "稲妻（確率つき）",
    axiom: "F",
    rules: {
      F: [
        { to: "F[+F]F", chance: 0.25 },
        { to: "F[-F]F", chance: 0.25 },
        { to: "F[&F]F", chance: 0.15 },
        { to: "FF", chance: 0.35 },
      ],
    },
    seedling: "F",
    rounds: 5,
    angle: 32,
    vary: 0.2,
    most: 6,
  },
  flake: {
    label: "コッホ雪片",
    axiom: "F--F--F",
    rules: { F: always("F+F--F+F") },
    seedling: "F",
    rounds: 3,
    angle: 60,
    vary: 0,
    most: 5,
  },
};
const isKind = (value: unknown): value is Kind =>
  typeof value === "string" && value in PRESETS;

/** これより下まで伸びた枝と、そこに付いた葉は描かない（曲がる角度を大きくしたときに床を突き抜けるため）。 */
const FLOOR = -0.02;

/** 記号の働き。角度は「曲がる角度」に合わせて書き込む。 */
const MEANINGS: Readonly<Record<string, (angle: string) => string>> = {
  F: () => "前へ 1 歩進んで、線を引く",
  X: () => "芽。最後まで残った所に葉を付ける",
  "+": (angle) => `左へ ${angle} 曲がる`,
  "-": (angle) => `右へ ${angle} 曲がる`,
  "&": (angle) => `おじぎの向きに ${angle} 傾く`,
  "/": () => "進む向きを軸に 120° 回る",
  "[": () => "いまの位置と向きを覚える",
  "]": () => "最後に覚えた位置と向きへ戻る",
};

/** 1 回少ない形が入る場所ごとの色。 */
const PART_COLORS = [
  palette.cyan,
  palette.amber,
  palette.coral,
  palette.violet,
] as const;
const PLAIN_PART = "#8d877a";
const partColor = (part: number) =>
  part < 0 ? PLAIN_PART : (PART_COLORS[part % PART_COLORS.length] ?? "");

const HEIGHT = 5.1;
/** 葉の枚数と長さ。芽 1 つに、向きを散らして付ける。 */
const LEAVES_PER_BUD: Record<Kind, number> = {
  tree: 5,
  grass: 2,
  bolt: 0,
  flake: 0,
};
const MOST_STRIDES = 6500;
const MOST_LEAVES = 8500;

/** 図に書く規則。2 通り以上ある規則は、1 行に 2 つずつ並べて確率を付ける。 */
function ruleLines({ rules }: Grammar) {
  return Object.entries(rules).flatMap(([from, options]) => {
    const pieces = options.map(({ to, chance }) => ({
      text: to,
      note: options.length > 1 ? ` ${Math.round(chance * 100)}%  ` : "",
    }));
    const lines: { text: string; note: string }[][] = [];
    for (let at = 0; at < pieces.length; at += 2) {
      const lead = at === 0 ? `${from} → ` : "    ";
      lines.push([{ text: lead, note: "" }, ...pieces.slice(at, at + 2)]);
    }
    return lines;
  });
}

/** 植物の枝の色。先に付いている芽の少ない若い枝から、太い枝へ向かって変える。 */
const LIMB_COLORS = {
  tree: { twig: new Color("#7f7a4a"), stem: new Color("#6e5138") },
  grass: { twig: new Color("#8dbb55"), stem: new Color("#5b8a40") },
} as const;
const GLOW_COLORS = { bolt: "#cfe4ff", flake: "#b9d2ff" } as const;

/** 枝の色。vigor は、先に付いている芽の割合。 */
function limbTint(kind: Kind, vigor: number, out: Color) {
  if (kind === "bolt" || kind === "flake") {
    return out.set(GLOW_COLORS[kind]);
  }
  const { twig, stem } = LIMB_COLORS[kind];
  return out.copy(twig).lerp(stem, clamp(vigor / 0.03, 0, 1));
}

type Paint = CanvasRenderingContext2D;

/** 規則を上から並べて書き、次の行の高さを返す。isNest なら、入れ子になる文字を色で分ける。 */
function drawRules(paint: Paint, preset: Preset, isNest: boolean) {
  let y = 26;
  for (const line of ruleLines(preset)) {
    let x = 12;
    for (const { text: piece, note } of line) {
      let born = 0;
      const isBody = !piece.includes(" ");
      for (const symbol of piece) {
        const isCopy = isNest && isBody && symbol === preset.seedling;
        paint.fillStyle = isCopy ? partColor(born++) : palette.ink;
        paint.fillText(symbol, x, y);
        x += paint.measureText(symbol).width;
      }
      paint.fillStyle = palette.muted;
      paint.fillText(note, x, y);
      x += paint.measureText(note).width;
    }
    y += 28;
  }
  return y;
}

/** 読んでいる文字を真ん中に置いて、前後の文字列を並べる。読み終えたら、先頭の部分を見せる。 */
function drawTape(
  paint: Paint,
  text: string,
  at: { index: number; isDone: boolean; y: number }
) {
  const { index, isDone, y } = at;
  const { width } = paint.canvas;
  const cell = paint.measureText("F").width;
  const middle = width / 2 - cell / 2;
  const reach = Math.min(24, Math.floor(middle / cell) - 1);
  const center = isDone ? reach : index;
  for (let offset = -reach; offset <= reach; offset++) {
    const isHere = offset === 0 && !isDone;
    if (isHere) {
      paint.fillStyle = palette.amber;
      paint.fillRect(middle - 3, y - 19, cell + 6, 26);
    }
    const isRead = offset < 0 || isDone;
    const plain = isRead ? palette.ink : palette.faint;
    paint.fillStyle = isHere ? palette.background : plain;
    paint.fillText(text[center + offset] ?? "", middle + offset * cell, y);
  }
}

/**
 * 枝の太さ（半径）。植物は先に付いている芽の数の割合（share）から、稲妻は枝分かれの深さから
 * 決める。書き換えの回数（rounds）が少ない小さな株ほど、幹も細くする。
 */
function thickness(kind: Kind, share: number, depth: number, rounds: number) {
  if (kind === "flake") {
    return 0.018;
  }
  if (kind === "bolt") {
    return Math.max(0.006, 0.034 * 0.55 ** depth);
  }
  const thickest =
    kind === "tree" ? 0.035 + 0.016 * rounds : 0.02 + 0.006 * rounds;
  return Math.max(0.007, thickest * share ** 0.45);
}

/**
 * 枝分かれのない区間を、次に続くいちばん太い枝の太さまで少しずつ細くする。
 * 歩ごとの、始まりと終わりの太さを返す。
 */
function tapered(strides: readonly Stride[], girth: readonly number[]) {
  const starts = [...girth];
  const ends = girth.map((radius) => radius * 0.6);
  const heirs = strides.map(() => 0);
  const thickest = strides.map(() => 0);
  for (const [index, { parent }] of strides.entries()) {
    if (parent >= 0) {
      heirs[parent] = (heirs[parent] ?? 0) + 1;
      thickest[parent] = Math.max(thickest[parent] ?? 0, girth[index] ?? 0);
    }
  }
  // 区間の終わりから付け根へたどり、区間の中での位置で太さを決める
  for (const [index, radius] of girth.entries()) {
    if (heirs[index] === 1) {
      continue;
    }
    const run = [index];
    let parent = strides[index]?.parent ?? -1;
    while (parent >= 0 && heirs[parent] === 1) {
      run.push(parent);
      ({ parent } = strides[parent] ?? { parent: -1 });
    }
    const last = heirs[index] === 0 ? radius * 0.6 : (thickest[index] ?? 0);
    for (const [order, member] of run.entries()) {
      ends[member] = mix(last, radius, order / run.length);
      starts[member] = mix(last, radius, (order + 1) / run.length);
    }
  }
  return { starts, ends };
}

/**
 * できた形を画面に合わせる。木と草は根元を床に置き、稲妻は幹の終わりが床に届くように、
 * 雪片は全体が真ん中に来るようにする。
 */
function fitting(kind: Kind, strides: readonly Stride[]) {
  const box = new Box3(new Vector3(), new Vector3());
  for (const { to } of strides) {
    box.expandByPoint(to);
  }
  const size = box.getSize(new Vector3());
  const center = box.getCenter(new Vector3());
  if (kind === "bolt") {
    const end = strides.findLast(({ depth }) => depth === 0)?.to;
    const drop = Math.max(1, -(end?.y ?? -1));
    const scale = HEIGHT / drop;
    return {
      scale,
      base: new Vector3(-(end?.x ?? 0) / 2, drop, -(end?.z ?? 0) / 2),
    };
  }
  const scale = HEIGHT / Math.max(size.y, size.x * 0.75, 1);
  const rise = kind === "flake" ? 0.1 / scale - box.min.y : 0;
  // 木と草は、傾いても根元が画面から外れないように、全体の中心の半分だけ寄せる
  const shift = kind === "flake" ? 1 : 0.5;
  return {
    scale,
    base: new Vector3(-center.x * shift, rise, -center.z * shift),
  };
}

export const demo: DemoModule = {
  alt: "文字の書き換えをくり返して長い文字列を作り、それを亀の動きとして読んで木を描くデモ。F で前へ進んで枝を描き、& と / で向きを変え、[ で位置と向きを覚えて ] でそこへ戻ると、途中から枝が分かれる。草、稲妻、コッホ雪片の規則にも切り替えられる。",
  camera: { position: [0, 3.3, 10.4], target: [0, 2.62, 0], fov: 36 },
  bloom: { strength: 0.55, radius: 0.5, threshold: 1 },
  controls: [
    {
      type: "select",
      key: "kind",
      label: "規則",
      value: "tree",
      options: Object.entries(PRESETS).map(([value, { label }]) => ({
        value,
        label,
      })),
    },
    {
      type: "range",
      key: "rounds",
      label: "書き換えの回数",
      min: 1,
      max: 6,
      step: 1,
      value: PRESETS.tree.rounds,
    },
    {
      type: "range",
      key: "angle",
      label: "曲がる角度（度）",
      min: 5,
      max: 90,
      step: 1,
      value: PRESETS.tree.angle,
    },
    {
      type: "range",
      key: "vary",
      label: "角度のばらつき",
      min: 0,
      max: 0.6,
      step: 0.05,
      value: PRESETS.tree.vary,
      format: (value) => `±${Math.round(value * 100)}%`,
    },
    {
      type: "toggle",
      key: "nest",
      label: "入れ子の形を色で分ける",
      value: false,
    },
    { type: "button", key: "draw", label: "文字列の順に描く" },
    { type: "button", key: "step", label: "1 文字ずつ読む" },
    { type: "button", key: "reseed", label: "乱数を変える" },
  ],
  legend: [
    { color: palette.amber, label: "亀（読んでいる所の位置と向き）" },
    { color: palette.sky, label: "[ で覚えた位置" },
  ],
  setup(context) {
    const { scene, params } = context;
    const wood = limbField(
      MOST_STRIDES,
      new MeshStandardMaterial({ roughness: 0.85 })
    );
    const light = limbField(MOST_STRIDES, new MeshBasicMaterial());
    light.castShadow = false;
    const leaves = leafField(MOST_LEAVES, "#ffffff");
    const glare = new PointLight("#bcd8ff", 0, 14, 1.6);
    glare.position.set(0, 1.6, 0.8);
    const turtle = new Mesh(
      new ConeGeometry(0.09, 0.26, 16),
      new MeshStandardMaterial({
        color: palette.amber,
        emissive: palette.amber,
        emissiveIntensity: 0.5,
        // 枝や葉に隠れても、読んでいる所が分かるようにする
        depthTest: false,
      })
    );
    turtle.renderOrder = 5;
    // 平たくして、進む向きを軸に回ったことも見えるようにする
    turtle.geometry.scale(1, 1, 0.35);
    const pins = Array.from({ length: 8 }, () => marker(palette.sky, 0.055));
    scene.add(wood, light, leaves, glare, turtle, ...pins);

    const figure = hudCanvas(context, {
      title: "規則と、読んでいる文字",
      height: 160,
    });

    let seed = 3;
    let kind: Kind = isKind(params["kind"]) ? params["kind"] : "tree";
    let text = "";
    let drawn: Trace | undefined;
    let scale = 1;
    const base = new Vector3();
    /** 読み終えた文字の数（小数は、次の文字の途中）。goal まで、1 秒に pace 文字ずつ進む。 */
    let cursor = 0;
    let goal = 0;
    let pace = 1;
    let isStepping = false;
    /** 稲妻が落ちた直後の光。1 から 0 へ消えていく。 */
    let flash = 0;
    let painted = "";

    const rounds = () => Math.min(Number(params["rounds"]), PRESETS[kind].most);
    const place = (point: Vector3) =>
      point.clone().add(base).multiplyScalar(scale);

    const layLimbs = ({ strides }: Trace, load: readonly number[]) => {
      const total = Math.max(1, load[0] ?? 1);
      const isNest = params["nest"] === true;
      const girth = strides.map(({ depth }, index) =>
        thickness(kind, (load[index] ?? 1) / total, depth, rounds())
      );
      const { starts, ends } = tapered(strides, girth);
      const field = kind === "bolt" || kind === "flake" ? light : wood;
      const color = new Color();
      for (const [index, stride] of strides.entries()) {
        const from = place(stride.from);
        const to = place(stride.to);
        const isHidden = to.y < FLOOR;
        const radius = isHidden ? 0 : (starts[index] ?? 0);
        if (isNest) {
          color.set(partColor(stride.part));
        } else {
          limbTint(kind, (load[index] ?? 1) / total, color);
        }
        field.set(index, {
          from,
          to,
          fromRadius: radius,
          toRadius: isHidden ? 0 : (ends[index] ?? 0),
          color,
        });
      }
      field.commit();
    };

    const spread = new Vector3();
    const face = new Vector3();
    /** 葉 1 枚の向きを決める。芽の向きに乱数を足し、草の葉は手前と奥へ広がりすぎないようにする。 */
    const aimLeaf = (heading: Vector3, random: () => number) => {
      const isFlat = kind === "grass";
      spread.set(random() - 0.5, random() - 0.5, random() - 0.5);
      spread.multiplyScalar(isFlat ? 1.3 : 2.2);
      if (isFlat) {
        spread.z *= 0.35;
      }
      face.set(random() - 0.5, isFlat ? 0.2 : 1, random() * 0.6 + 0.3);
      return heading.clone().add(spread);
    };
    const layLeaves = ({ buds }: Trace) => {
      const random = rng(seed * 31 + 7);
      const each = LEAVES_PER_BUD[kind];
      const isNest = params["nest"] === true;
      const length = kind === "grass" ? 0.15 : 0.19;
      const color = new Color();
      for (const [index, bud] of buds.entries()) {
        const at = place(bud.at);
        const size = at.y < FLOOR ? 0 : length;
        for (let n = 0; n < each; n++) {
          const along = aimLeaf(bud.heading, random);
          if (isNest) {
            color.set(partColor(bud.part));
          } else {
            leafTint(random, color);
          }
          leaves.put(index * each + n, {
            at,
            along,
            face,
            length: size * (0.75 + random() * 0.5),
            color,
          });
        }
      }
      leaves.commit();
    };

    const build = () => {
      const preset = PRESETS[kind];
      const random = rng(seed);
      const sentence = rewrite(preset, rounds(), random);
      const before = rewrite(preset, rounds() - 1, rng(seed));
      ({ text } = sentence);
      const lean = { tree: 0, grass: 0, bolt: Math.PI, flake: -Math.PI / 6 };
      drawn = trace(sentence, {
        angle: (Number(params["angle"]) * Math.PI) / 180,
        vary: Number(params["vary"]),
        swerve: kind === "bolt" ? 0.45 : 0,
        start: new Quaternion().setFromAxisAngle(
          new Vector3(0, 0, 1),
          lean[kind]
        ),
        random,
      });
      const fit = fitting(kind, drawn.strides);
      ({ scale } = fit);
      base.copy(fit.base);
      const isLight = kind === "bolt" || kind === "flake";
      wood.visible = !isLight;
      light.visible = isLight;
      leaves.visible = !isLight;
      layLimbs(drawn, loads(drawn));
      layLeaves(drawn);
      context.readout("文字列の長さ", `${text.length.toLocaleString()} 文字`);
      context.readout(
        "1 回少ないときとの比",
        `${(text.length / before.text.length).toFixed(1)} 倍`
      );
      context.readout("線の数（F）", drawn.strides.length.toLocaleString());
    };

    /** すぐに完成形を見せる。稲妻だけは、上から落ちる所を短く見せる。 */
    const finish = () => {
      isStepping = false;
      goal = text.length;
      cursor = kind === "bolt" ? 0 : goal;
      pace = goal / 0.18;
      flash = kind === "bolt" ? 1 : 0;
    };

    /** 文字列を読む。from は、読み始める所の割合。 */
    const play = (from: number) => {
      isStepping = false;
      goal = text.length;
      cursor = goal * from;
      pace = goal / clamp(goal / 9, 4, 9);
    };

    const drawFigure = () => {
      const { paint } = figure;
      if (!paint) {
        return;
      }
      const index = Math.min(Math.floor(cursor), text.length - 1);
      const isDone = cursor >= text.length;
      const isNest = params["nest"] === true;
      const angle = `${Number(params["angle"])}°`;
      const key = [kind, seed, text.length, index, isDone, isNest, angle];
      if (key.join(",") === painted) {
        return;
      }
      painted = key.join(",");
      const { width, height } = figure.canvas;
      paint.clearRect(0, 0, width, height);
      paint.textAlign = "left";
      paint.font = `22px ${HUD_CODE_FONT}`;
      const rule = drawRules(paint, PRESETS[kind], isNest) - 14;
      paint.fillStyle = "rgba(233, 229, 223, 0.18)";
      paint.fillRect(12, rule, width - 24, 1);
      const y = rule + 32;
      drawTape(paint, text, { index, isDone, y });
      paint.font = `20px ${HUD_FONT}`;
      paint.textAlign = "center";
      paint.fillStyle = isDone ? palette.muted : palette.amber;
      const symbol = text[index] ?? "";
      const meaning = MEANINGS[symbol]?.(angle) ?? "";
      paint.fillText(
        isDone ? "全部読み終えた（表示は先頭の部分）" : meaning,
        width / 2,
        y + 34
      );
    };

    const describe = () => {
      const times = rounds();
      if (cursor < text.length) {
        return isStepping
          ? "「1 文字ずつ読む」を押すたびに、図の黄色い文字を 1 つ実行する。[ で覚えた位置は青い点で、] を読むとそこへ戻る。"
          : "文字列を先頭から読み、F で進んで線を引く。[ で位置と向きを覚え、] でそこへ戻るので、途中から枝を分けられる。";
      }
      const isNest = params["nest"] === true;
      if (kind === "bolt") {
        return isNest
          ? "1 回目の書き換えでできた F ごとに色を付けた。書き換え方を乱数で選ぶので、部分どうしは同じ形にならない。"
          : "F を、確率で 4 通りのどれかに書き換える。「乱数を変える」を押すたびに、枝分かれの位置と向きが変わる。";
      }
      if (kind === "flake") {
        return isNest
          ? "どの辺も、1 回少ない書き換えでできる辺を 4 つ、1/3 の大きさでつないだ形になっている。"
          : "線 F を、山が 1 つある 4 本の線に書き換える。1 回ごとに、線の数が 4 倍、全体の長さが 4/3 倍になる。";
      }
      const copies = kind === "tree" ? 3 : 4;
      if (isNest) {
        return `色の付いた ${copies} つの部分は、どれも 1 回少ない書き換えでできる形。それが向きを変えて、全体の中に入っている。`;
      }
      return times === 1
        ? `芽 X が 1 つの文字列を、1 回だけ書き換えた形。芽が ${copies} つに増え、次の回には、それぞれが同じ形に変わる。`
        : `芽 X を「${copies} つの芽が付いた枝」に書き換えることを、${times} 回くり返した形。どの枝にも、全体と同じ枝分かれがある。`;
    };

    const frameView = () => {
      const isTree = kind === "tree";
      context.setAutoRotate(isTree);
      context.setView(
        isTree ? [0, 3.3, 10.4] : [0, 2.7, 10.4],
        isTree ? [0, 2.62, 0] : [0, 2.55, 0]
      );
    };

    const pose = new Vector3();
    const showTurtle = (index: number, part: number) => {
      const next = drawn?.poses[index];
      const isReading = next !== undefined && cursor < text.length;
      turtle.visible = isReading;
      const saved = isReading ? (drawn?.saved[index] ?? []) : [];
      for (const [slot, pin] of pins.entries()) {
        const at = saved[slot];
        pin.visible = at !== undefined;
        if (at) {
          pin.position.copy(place(at));
        }
      }
      if (!next) {
        return;
      }
      const from = drawn?.poses[index - 1] ?? drawn?.poses[0] ?? next;
      pose.copy(from.at).lerp(next.at, part);
      turtle.position.copy(place(pose));
      turtle.quaternion.slerpQuaternions(from.facing, next.facing, part);
    };

    frameView();
    build();
    play(0.3);

    return {
      action(key) {
        if (key === "draw") {
          play(0);
        } else if (key === "step") {
          const isFresh = !isStepping || goal >= text.length;
          cursor = isFresh ? 0 : goal;
          goal = cursor + 1;
          pace = 3;
          isStepping = true;
        } else {
          seed++;
          build();
          finish();
        }
      },
      change(key) {
        const chosen = params["kind"];
        if (key === "kind" && isKind(chosen)) {
          kind = chosen;
          const { rounds: times, angle, vary } = PRESETS[kind];
          context.setParam("rounds", times);
          context.setParam("angle", angle);
          context.setParam("vary", vary);
          frameView();
        }
        if (Number(params["rounds"]) > rounds()) {
          context.setParam("rounds", rounds());
        }
        if (key === "nest" && drawn) {
          layLimbs(drawn, loads(drawn));
          layLeaves(drawn);
          return;
        }
        build();
        finish();
      },
      update({ dt }) {
        if (!drawn) {
          return;
        }
        cursor = Math.min(goal, cursor + pace * dt);
        const index = Math.min(Math.floor(cursor), text.length - 1);
        const part = Math.min(1, cursor - index);
        const walked = drawn.walked[index - 1] ?? 0;
        const step = (drawn.walked[index] ?? 0) - walked;
        wood.show(walked + step * part);
        light.show(walked + step * part);
        const buds = drawn.budded[cursor >= text.length ? index : index - 1];
        leaves.count = (buds ?? 0) * LEAVES_PER_BUD[kind];
        showTurtle(index, part);
        flash *= Math.exp(-3.2 * dt);
        glare.intensity = kind === "bolt" ? 6 + 90 * flash : 0;
        const glow = kind === "bolt" ? 1.5 + 5 * flash : 0.95;
        light.material.color.setRGB(glow * 0.86, glow * 0.94, glow * 1.1);
        drawFigure();
        context.caption(describe());
      },
    };
  },
};
