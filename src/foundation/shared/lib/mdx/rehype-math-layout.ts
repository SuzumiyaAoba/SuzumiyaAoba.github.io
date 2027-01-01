import type { HtmlNode } from "./rehype-math-variant";

const SIGNS = new Set("−+±∓");
const OPENERS = new Set("([{⟨⌊⌈");
/** 前の項の終わりになる記号。この後ろの − は、符号ではなく引き算になる。 */
const CLOSERS = new Set(")]}⟩⌋⌉|‖!…⋯");
/** KaTeX が絶対値とノルムに使う縦線と、中身の高さまで伸びる縦線。 */
const BARS: Readonly<Record<string, string>> = { "∣": "|", "∥": "‖" };
/** 省略の点。ブラウザは演算子とみなし、前後を空けすぎる。 */
const DOTS = new Set("…⋯");
/** 文字の上の記号。KaTeX の使う字は大きく、下の文字に重なる。 */
const ACCENTS: Readonly<Record<string, string>> = { "^": "ˆ", "~": "˜" };
/** 子の数が決まっている要素。数が合わないと、ブラウザは添字や分数として組まない。 */
const CHILD_COUNTS: Readonly<Record<string, number>> = {
  mfrac: 2,
  mover: 2,
  mroot: 2,
  msub: 2,
  msubsup: 3,
  msup: 2,
  munder: 2,
  munderover: 3,
};
/** 関数の適用を表す、見えない記号。KaTeX は max や cos の後ろに置く。 */
const FUNCTION_APPLICATION = "\u2061";

const element = (
  tagName: string,
  properties: Record<string, unknown>
): HtmlNode => ({ type: "element", tagName, properties, children: [] });

const textOf = (node: HtmlNode | undefined): string =>
  node?.value ?? (node?.children ?? []).map(textOf).join("");

const isOperator = (node: HtmlNode | undefined) => node?.tagName === "mo";
const isApplication = (node: HtmlNode | undefined) =>
  isOperator(node) && textOf(node) === FUNCTION_APPLICATION;
const isBlank = (node: HtmlNode | undefined) =>
  node?.tagName === "mspace" ||
  (node?.tagName === "mtext" && textOf(node).trim() === "");

/** 添字の中の max の後ろにある見えない記号を除き、添字として組まれるようにする。 */
const dropApplications = (node: HtmlNode) => {
  const expected = CHILD_COUNTS[node.tagName ?? ""];
  const children = node.children ?? [];
  if (expected !== undefined && children.length > expected) {
    node.children = children.filter((child) => !isApplication(child));
  }
};

/** 絶対値とノルムの縦線を、開く側と閉じる側に分けて、中身との間を空けずに置く。 */
const pairBars = (siblings: readonly HtmlNode[]) => {
  // stretchy も fence もない縦線は「割り切る」「平行」の記号なので、そのままにする
  const bars = siblings.filter(
    (node) =>
      isOperator(node) &&
      BARS[textOf(node)] !== undefined &&
      (node.properties?.["stretchy"] !== undefined ||
        node.properties?.["fence"] !== undefined)
  );
  for (const [index, bar] of bars.entries()) {
    bar.properties = {
      ...bar.properties,
      form: index % 2 === 0 ? "prefix" : "postfix",
      // 大きさを自動で決める縦線は、中身の高さまで伸ばす
      ...(bar.properties?.["fence"] === "true" && {
        stretchy: "true",
        symmetric: "true",
      }),
    };
    bar.children = [{ type: "text", value: BARS[textOf(bar)] ?? "" }];
  }
};

/** 「= −1」や「[−1」の − を前置の記号にし、引き算と同じ空きが出ないようにする。 */
const markSigns = (siblings: readonly HtmlNode[]) => {
  for (const [index, node] of siblings.entries()) {
    const before = siblings.slice(0, index).findLast((it) => !isBlank(it));
    const isSign =
      isOperator(node) &&
      SIGNS.has(textOf(node)) &&
      isOperator(before) &&
      (before?.properties?.["form"] === "prefix" ||
        !CLOSERS.has(textOf(before)));
    if (isSign) {
      node.properties = { ...node.properties, form: "prefix" };
    }
  }
};

/** 「x₁, …, x₈」の点を、前後の空きのない記号にする。 */
const tightenDots = (siblings: readonly HtmlNode[]) => {
  for (const node of siblings) {
    if (isOperator(node) && DOTS.has(textOf(node))) {
      node.properties = { ...node.properties, lspace: "0em", rspace: "0em" };
    }
  }
};

/** cos² のように、関数名に添字の付いた要素か。 */
const isScriptedFunction = (node: HtmlNode | undefined) =>
  isApplication(node?.children?.[0]?.children?.at(-1));
const startsWithOpener = (node: HtmlNode | undefined): boolean =>
  isOperator(node)
    ? OPENERS.has(textOf(node))
    : node?.tagName === "mrow" && startsWithOpener(node.children?.[0]);

/** 「r cos θ」のように、関数名と前後の項の間を少し空ける。括弧の前は空けない。 */
const spaceFunctions = (siblings: readonly HtmlNode[]) =>
  siblings.flatMap((node, index) => {
    const before = siblings[index - 1];
    const isFunction =
      isApplication(siblings[index + 1]) || isScriptedFunction(node);
    const followsTerm = isOperator(before)
      ? CLOSERS.has(textOf(before))
      : before !== undefined && !isBlank(before);
    const isArgument =
      (isApplication(before) || isScriptedFunction(before)) &&
      !isOperator(node) &&
      !isBlank(node) &&
      !startsWithOpener(node);
    return (isFunction && followsTerm) || isArgument
      ? [element("mspace", { width: "0.167em" }), node]
      : [node];
  });

/** 文字の上のハットやチルダを、文字に重ならない字に替える。間の余白は globals.css で指定する。 */
const replaceAccent = ({ children }: HtmlNode) => {
  const mark = children?.at(-1);
  const accent = ACCENTS[textOf(mark)];
  if (mark && isOperator(mark) && accent) {
    mark.properties = { ...mark.properties, stretchy: "false" };
    mark.children = [{ type: "text", value: accent }];
  }
};

/**
 * 根号の先頭に、見えない支柱を入れる。中身が低いと、根号が行の下へずれるため。
 * 支柱の高さは、根号の最も小さい字形に合わせている。
 */
const propRoot = (node: HtmlNode) => {
  const strut = element("mpadded", {
    width: "0",
    height: "0.7em",
    depth: "0.2em",
  });
  node.children = [strut, ...(node.children ?? [])];
};

/**
 * KaTeX の MathML を、MathML Core に従うブラウザで正しく並ぶ形に整える rehype プラグイン。
 * rehypeKatex の後に置く。場合分けや行列の余白とそろえ方は、globals.css で指定する。
 */
export function rehypeMathLayout() {
  return (tree: HtmlNode) => {
    const visit = (node: HtmlNode, isInMath: boolean): void => {
      const isMath = isInMath || node.tagName === "math";
      for (const child of node.children ?? []) {
        visit(child, isMath);
      }
      if (!isMath || !node.children) {
        return;
      }
      dropApplications(node);
      pairBars(node.children);
      markSigns(node.children);
      tightenDots(node.children);
      if (CHILD_COUNTS[node.tagName ?? ""] === undefined) {
        node.children = spaceFunctions(node.children);
      }
      if (node.tagName === "mover") {
        replaceAccent(node);
      } else if (node.tagName === "msqrt") {
        propRoot(node);
      }
    };
    visit(tree, false);
  };
}
