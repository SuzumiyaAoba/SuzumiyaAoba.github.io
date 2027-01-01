import { Quaternion, Vector3 } from "three";

/** 1 つの文字を何に書き換えるか。候補が複数あるときは、chance の確率で 1 つを選ぶ。 */
export type Rewrite = { to: string; chance: number };

export type Grammar = {
  axiom: string;
  rules: Readonly<Record<string, readonly Rewrite[]>>;
  /** 書き換えるたびに、1 回前の形がそのまま入る文字。 */
  seedling: string;
};

/**
 * 書き換えてできた文字列。parts は、その文字が「1 回目の書き換えでできた、何番目の
 * seedling から育ったか」。どれからも育っていない文字は -1。
 */
export type Sentence = { text: string; parts: number[] };

function choose(options: readonly Rewrite[], random: () => number) {
  let pick = options.length > 1 ? random() : 0;
  for (const option of options) {
    pick -= option.chance;
    if (pick <= 0) {
      return option.to;
    }
  }
  return options.at(-1)?.to ?? "";
}

/** 全部の文字へ同時に規則を当てはめる。isFirst は、書き換えの 1 回目か。 */
function rewriteOnce(
  { rules, seedling }: Grammar,
  sentence: Sentence,
  isFirst: boolean,
  random: () => number
): Sentence {
  const parts: number[] = [];
  let text = "";
  let index = 0;
  for (const symbol of sentence.text) {
    const options = rules[symbol];
    const piece = options ? choose(options, random) : symbol;
    const inherited = sentence.parts[index] ?? -1;
    let born = 0;
    for (const child of piece) {
      const fresh = child === seedling ? born++ : -1;
      parts.push(isFirst && options ? fresh : inherited);
    }
    text += piece;
    index++;
  }
  return { text, parts };
}

/** 文字列の書き換えを rounds 回くり返す。 */
export function rewrite(
  grammar: Grammar,
  rounds: number,
  random: () => number
): Sentence {
  let sentence: Sentence = {
    text: grammar.axiom,
    parts: Array.from(grammar.axiom, () => -1),
  };
  for (let round = 0; round < rounds; round++) {
    sentence = rewriteOnce(grammar, sentence, round === 0, random);
  }
  return sentence;
}

/** 亀が F で進んだ 1 歩。前の 1 歩（枝の付け根側）を parent で指す。 */
export type Stride = {
  from: Vector3;
  to: Vector3;
  depth: number;
  part: number;
  parent: number;
};
/** X に残った芽。stride は、芽が付いている枝。 */
export type Bud = {
  at: Vector3;
  heading: Vector3;
  part: number;
  stride: number;
};
type Pose = { at: Vector3; facing: Quaternion };

export type Trace = {
  strides: Stride[];
  buds: Bud[];
  /** 文字ごとの、読み終えたときの位置と向き。 */
  poses: Pose[];
  /** 文字ごとの、読み終えたときまでに進んだ歩数と、見つけた芽の数。 */
  walked: number[];
  budded: number[];
  /** 文字ごとの、読み終えたときに [ で覚えている位置。 */
  saved: (readonly Vector3[])[];
};

const FORWARD = new Vector3(0, 1, 0);
const RIGHT = new Vector3(1, 0, 0);
const TOWARD = new Vector3(0, 0, 1);

/** 記号「/」で、進む向きを軸に回る角度。3 回で 1 周する。 */
const ROLL = (Math.PI * 2) / 3;

/** 曲がる記号の、軸（亀から見た向き）と角度。 */
const TURNS: Readonly<
  Record<string, { axis: Vector3; amount: (angle: number) => number }>
> = {
  "+": { axis: TOWARD, amount: (angle) => angle },
  "-": { axis: TOWARD, amount: (angle) => -angle },
  "&": { axis: RIGHT, amount: (angle) => angle },
  "/": { axis: FORWARD, amount: () => ROLL },
};

/**
 * 文字列を先頭から読み、亀を動かした跡を返す。1 歩の長さは 1。
 * angle は曲がる角度、vary はそのばらつきの割合、swerve は 1 歩ごとに向きを振る幅（ラジアン）。
 */
export function trace(
  { text, parts }: Sentence,
  options: {
    angle: number;
    vary: number;
    swerve: number;
    start: Quaternion;
    random: () => number;
  }
): Trace {
  const { angle, vary, swerve, random } = options;
  const result: Trace = {
    strides: [],
    buds: [],
    poses: [],
    walked: [],
    budded: [],
    saved: [],
  };
  let at = new Vector3();
  let facing = options.start.clone();
  let last = -1;
  const stack: { at: Vector3; facing: Quaternion; last: number }[] = [];
  let remembered: readonly Vector3[] = [];
  const spread = () => (random() - 0.5) * 2;
  const twist = new Quaternion();

  const step = (part: number) => {
    const heading = facing.clone();
    if (swerve > 0) {
      heading.multiply(twist.setFromAxisAngle(TOWARD, spread() * swerve));
      heading.multiply(twist.setFromAxisAngle(RIGHT, spread() * swerve));
    }
    const next = at.clone().add(FORWARD.clone().applyQuaternion(heading));
    result.strides.push({
      from: at,
      to: next,
      depth: stack.length,
      part,
      parent: last,
    });
    last = result.strides.length - 1;
    at = next;
  };

  const recall = () => {
    const state = stack.pop();
    if (state) {
      ({ at, facing, last } = state);
    }
  };

  let index = 0;
  for (const symbol of text) {
    const part = parts[index] ?? -1;
    const turn = TURNS[symbol];
    if (turn) {
      const amount = turn.amount(angle) * (1 + spread() * vary);
      facing = facing
        .clone()
        .multiply(twist.setFromAxisAngle(turn.axis, amount));
    } else if (symbol === "F") {
      step(part);
    } else if (symbol === "X") {
      const heading = FORWARD.clone().applyQuaternion(facing);
      result.buds.push({ at, heading, part, stride: last });
    } else if (symbol === "[") {
      stack.push({ at, facing, last });
      remembered = stack.map((state) => state.at);
    } else if (symbol === "]") {
      recall();
      remembered = stack.map((state) => state.at);
    }
    result.poses.push({ at, facing });
    result.walked.push(result.strides.length);
    result.budded.push(result.buds.length);
    result.saved.push(remembered);
    index++;
  }
  return result;
}

/** 歩ごとの、その先に付いている芽の数。芽のない枝先は 1 と数える。 */
export function loads({ strides, buds }: Trace) {
  const load = strides.map(() => 0);
  for (const { stride } of buds) {
    load[stride] = (load[stride] ?? 0) + 1;
  }
  // 枝先の歩ほど後ろに並ぶので、後ろから付け根へ足し込んでいく
  for (let index = strides.length - 1; index >= 0; index--) {
    load[index] = Math.max(1, load[index] ?? 0);
    const parent = strides[index]?.parent ?? -1;
    if (parent >= 0) {
      load[parent] = (load[parent] ?? 0) + (load[index] ?? 0);
    }
  }
  return load;
}
