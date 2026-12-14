import { describe, expect, it } from "vite-plus/test";

import { rehypeEmphasisScript } from "./rehype-emphasis-script";

type Node = {
  type: string;
  tagName?: string;
  name?: string;
  value?: string;
  properties?: Record<string, unknown>;
  children?: Node[];
};

const text = (value: string): Node => ({ type: "text", value });
const element = (tagName: string, children: Node[]): Node => ({
  type: "element",
  tagName,
  properties: {},
  children,
});
const run = (tree: Node): Node => {
  rehypeEmphasisScript()(tree);
  return tree;
};
const latin = (value: string): Node => ({
  type: "element",
  tagName: "span",
  properties: { className: ["emphasis-latin"] },
  children: [text(value)],
});

describe("rehypeEmphasisScript", () => {
  it("欧文だけの強調は全体を欧文の印で包む", () => {
    const em = element("em", [text("Elements of Automata Theory")]);
    run(element("p", [em]));
    expect(em.children).toStrictEqual([latin("Elements of Automata Theory")]);
  });

  it("和文と欧文が混ざる強調は欧文の連なりだけを包む", () => {
    const em = element("em", [text("think (考えて)")]);
    run(element("p", [em]));
    expect(em.children).toStrictEqual([latin("think"), text(" (考えて)")]);
  });

  it("和文と数字だけの強調は変えない", () => {
    const em = element("em", [text("2024年の東北地方で大雨警報")]);
    run(element("p", [em]));
    expect(em.children).toStrictEqual([text("2024年の東北地方で大雨警報")]);
  });

  it("ハイフンやスラッシュを含む語と拡張ラテン文字を一続きに扱う", () => {
    const em = element("em", [
      text("reading-plus-ai/mcp-server と Al-Kitāb al-jabr"),
    ]);
    run(element("p", [em]));
    expect(em.children).toStrictEqual([
      latin("reading-plus-ai/mcp-server"),
      text(" と "),
      latin("Al-Kitāb al-jabr"),
    ]);
  });

  it("MDX に直接書いた em も対象にし、強調の外とコードの中は変えない", () => {
    const code = element("code", [text("Optional")]);
    const em: Node = {
      type: "mdxJsxTextElement",
      name: "em",
      children: [text("right "), code],
    };
    const outside = text("Java の Optional");
    run(element("p", [outside, em]));
    expect(em.children).toStrictEqual([latin("right"), text(" "), code]);
    expect(code.children).toStrictEqual([text("Optional")]);
    expect(outside).toStrictEqual(text("Java の Optional"));
  });

  it("和文の空白・波ダッシュ・全角ダッシュでは区切り、全角英字は包まない", () => {
    const em = element("em", [text("Java　Python〜Go――Rust とＡＢＣ")]);
    run(element("p", [em]));
    expect(em.children).toStrictEqual([
      latin("Java"),
      text("　"),
      latin("Python"),
      text("〜"),
      latin("Go"),
      text("――"),
      latin("Rust"),
      text(" とＡＢＣ"),
    ]);
  });

  it("末尾の + と # を語に含め、二度通しても入れ子にしない", () => {
    const em = element("em", [text("C++ と C# の比較")]);
    const tree = element("p", [em]);
    run(tree);
    run(tree);
    expect(em.children).toStrictEqual([
      latin("C++"),
      text(" と "),
      latin("C#"),
      text(" の比較"),
    ]);
  });

  it("入れ子の強調とリンクの中の強調も包み、kbd の中は変えない", () => {
    const inner = element("em", [text("bar")]);
    const kbd = element("kbd", [text("Ctrl")]);
    const outer = element("em", [text("Foo "), inner, text(" と "), kbd]);
    const linked = element("em", [text("Docs")]);
    run(element("p", [outer, element("a", [linked])]));
    expect(outer.children).toStrictEqual([
      latin("Foo"),
      text(" "),
      inner,
      text(" と "),
      kbd,
    ]);
    expect(inner.children).toStrictEqual([latin("bar")]);
    expect(kbd.children).toStrictEqual([text("Ctrl")]);
    expect(linked.children).toStrictEqual([latin("Docs")]);
  });

  it("欧文の前後に付いた半角の括弧・引用符・句読点も欧文に含め、和文の括弧は含めない", () => {
    const em = element("em", [text("Why? (draft) と「Java」")]);
    run(element("p", [em]));
    expect(em.children).toStrictEqual([
      latin("Why?"),
      text(" "),
      latin("(draft)"),
      text(" と「"),
      latin("Java"),
      text("」"),
    ]);
  });

  it("和文を囲む引用符だけの連なりは包まない", () => {
    const em = element("em", [text("“日本語”と 'n' の違い")]);
    run(element("p", [em]));
    expect(em.children).toStrictEqual([
      text("“日本語”と "),
      latin("'n'"),
      text(" の違い"),
    ]);
  });
});
