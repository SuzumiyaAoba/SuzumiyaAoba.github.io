type HtmlNode = {
  type: string;
  tagName?: string;
  name?: string | null;
  value?: string;
  properties?: { className?: unknown; [key: string]: unknown };
  children?: HtmlNode[];
};

/** 欧文の連なりに付ける class。和文の強調は傍点、欧文の強調は斜体で組む（globals.css の .prose em）。 */
const EMPHASIS_LATIN_CLASS = "emphasis-latin";

/**
 * 半角の英字か数字で始まり、英字・数字・+・# で終わる連なり。間には半角の空白・ハイフン・en ダッシュ・
 * アポストロフィ・区切り記号を挟んでよい。前後に付いた半角の括弧・引用符・句読点も含める。
 * 英字は ASCII・ラテン 1 補助・拡張ラテン（ā・ṣ など）。
 * 全角英数字、和文の空白（U+3000）、波ダッシュ（〜）、全角ダッシュ（—・―）、和文の括弧・句読点は和文の側に残す。
 */
const LATIN_RUN =
  /[("'[“‘]*[A-Za-z\u00C0-\u00D6\u00D8-\u00F6\u00F8-\u024F\u1E00-\u1EFF0-9](?:[A-Za-z\u00C0-\u00D6\u00D8-\u00F6\u00F8-\u024F\u1E00-\u1EFF0-9 \t\n\u00A0'\u2019.,:;/&+#\-\u2010-\u2013]*[A-Za-z\u00C0-\u00D6\u00D8-\u00F6\u00F8-\u024F\u1E00-\u1EFF0-9+#])?[)"'\]”’?!.,:;]*/gu;
const LATIN_LETTER =
  /[A-Za-z\u00C0-\u00D6\u00D8-\u00F6\u00F8-\u024F\u1E00-\u1EFF]/u;
/** 中の文字を組み替えない要素（コード・数式・図） */
const SKIPPED_TAGS = new Set([
  "code",
  "pre",
  "kbd",
  "samp",
  "math",
  "svg",
  "script",
  "style",
]);

const isElementNamed = (node: HtmlNode, matches: (name: string) => boolean) =>
  (node.type === "element" && matches(node.tagName ?? "")) ||
  ((node.type === "mdxJsxTextElement" || node.type === "mdxJsxFlowElement") &&
    matches(node.name ?? ""));

const isEmphasis = (node: HtmlNode) =>
  isElementNamed(node, (name) => name === "em");
const isSkipped = (node: HtmlNode) =>
  isElementNamed(node, (name) => SKIPPED_TAGS.has(name));
/** すでに印を付けた span。二度通しても入れ子にしない。 */
const isLatinSpan = (node: HtmlNode) => {
  const className = node.properties?.className;
  return (
    node.type === "element" &&
    node.tagName === "span" &&
    Array.isArray(className) &&
    className.includes(EMPHASIS_LATIN_CLASS)
  );
};

const latinSpan = (value: string): HtmlNode => ({
  type: "element",
  tagName: "span",
  properties: { className: [EMPHASIS_LATIN_CLASS] },
  children: [{ type: "text", value }],
});

/** 英字を含む欧文の連なりだけを span で包む。数字だけの連なりは和文と同じく傍点を付ける。 */
const splitLatinRuns = (value: string): HtmlNode[] => {
  const nodes: HtmlNode[] = [];
  let cursor = 0;
  for (const match of value.matchAll(LATIN_RUN)) {
    const [run] = match;
    if (!LATIN_LETTER.test(run)) {
      continue;
    }
    if (match.index > cursor) {
      nodes.push({ type: "text", value: value.slice(cursor, match.index) });
    }
    nodes.push(latinSpan(run));
    cursor = match.index + run.length;
  }
  if (cursor === 0) {
    return [{ type: "text", value }];
  }
  if (cursor < value.length) {
    nodes.push({ type: "text", value: value.slice(cursor) });
  }
  return nodes;
};

const markLatinRuns = (node: HtmlNode): void => {
  if (!node.children) {
    return;
  }
  node.children = node.children.flatMap((child) => {
    if (child.type === "text" && typeof child.value === "string") {
      return splitLatinRuns(child.value);
    }
    if (!(isSkipped(child) || isLatinSpan(child))) {
      markLatinRuns(child);
    }
    return [child];
  });
};

/**
 * 強調（em）の中の欧文の連なりに印を付ける rehype プラグイン。
 * CSS では文字の種類を見分けられないため、和文の傍点と欧文の斜体をここで組み分ける。
 * MDX に直接書いた `<em>` は mdxJsxTextElement として届くため、それも対象にする。
 */
export function rehypeEmphasisScript() {
  return (tree: HtmlNode) => {
    const visit = (node: HtmlNode): void => {
      if (isEmphasis(node)) {
        markLatinRuns(node);
        return;
      }
      if (isSkipped(node)) {
        return;
      }
      for (const child of node.children ?? []) {
        visit(child);
      }
    };
    visit(tree);
  };
}
