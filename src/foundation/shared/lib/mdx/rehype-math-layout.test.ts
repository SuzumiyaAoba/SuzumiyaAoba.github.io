import { describe, expect, it } from "vite-plus/test";

import { rehypeMathLayout } from "./rehype-math-layout";
import type { HtmlNode } from "./rehype-math-variant";

const APPLY = "\u2061";

const element = (
  tagName: string,
  content: string | HtmlNode[],
  properties: Record<string, unknown> = {}
): HtmlNode => ({
  type: "element",
  tagName,
  properties,
  children:
    typeof content === "string" ? [{ type: "text", value: content }] : content,
});
const mi = (text: string) => element("mi", text);
const mo = (text: string, properties = {}) => element("mo", text, properties);

const arrange = (...children: HtmlNode[]) => {
  const row = element("mrow", children);
  rehypeMathLayout()({
    type: "root",
    children: [element("math", [row])],
  });
  return row.children ?? [];
};

/** 要素の並びを、名前と文字で短く表す。 */
const outline = (nodes: readonly HtmlNode[]) =>
  nodes
    .map(({ tagName, children }) =>
      tagName === "mspace" ? "␣" : (children?.[0]?.value ?? tagName)
    )
    .join(" ");

describe("rehypeMathLayout", () => {
  it.each(["=", "[", "(", ",", "⋅"])("%s の直後の − を符号にする", (before) => {
    const [, sign] = arrange(mo(before), mo("−"), mi("x"));
    expect(sign?.properties).toStrictEqual({ form: "prefix" });
  });

  it("空白を挟んでいても、区切りの後ろの − を符号にする", () => {
    const arranged = arrange(
      mo(","),
      element("mtext", "\u00A0"),
      mo("−"),
      element("mn", "1")
    );
    expect(arranged[2]?.properties).toStrictEqual({ form: "prefix" });
  });

  it("項の後ろの − は、引き算のまま変えない", () => {
    const [, afterTerm] = arrange(mi("a"), mo("−"), mi("b"));
    const [, afterClosing] = arrange(mo(")"), mo("−"), mi("b"));
    expect(afterTerm?.properties).toStrictEqual({});
    expect(afterClosing?.properties).toStrictEqual({});
  });

  it("添字の中の関数名に付く記号を除き、子の数を正しくする", () => {
    const [scripted] = arrange(
      element("msub", [mi("v"), mi("max"), mo(APPLY)])
    );
    expect(outline(scripted?.children ?? [])).toBe("v max");
  });

  it("絶対値とノルムの縦線を、開く側と閉じる側に分ける", () => {
    const [open, , close, minus] = arrange(
      mo("∥", { stretchy: "false" }),
      mi("v"),
      mo("∥", { stretchy: "false" }),
      mo("−"),
      mi("r")
    );
    expect(open).toStrictEqual(mo("‖", { stretchy: "false", form: "prefix" }));
    expect(close?.properties).toMatchObject({ form: "postfix" });
    expect(minus?.properties).toStrictEqual({});
  });

  it("囲みの縦線は、中身の高さまで伸ばす", () => {
    const [bar] = arrange(mo("∣", { fence: "true" }), mi("a"));
    expect(bar?.properties).toMatchObject({
      stretchy: "true",
      symmetric: "true",
    });
  });

  it("平行や整除を表す縦線は変えない", () => {
    const [, parallel] = arrange(mi("a"), mo("∥"), mi("b"));
    expect(parallel).toStrictEqual(mo("∥"));
  });

  it("関数名と項の間だけを空ける", () => {
    expect(outline(arrange(mi("r"), mi("cos"), mo(APPLY), mi("θ")))).toBe(
      `r ␣ cos ${APPLY} ␣ θ`
    );
    expect(
      outline(arrange(mo("="), mi("max"), mo(APPLY), mo("("), mi("a")))
    ).toBe(`= max ${APPLY} ( a`);
  });

  it("省略の点の前後を空けない", () => {
    const [, dots] = arrange(mo(","), mo("…"), mo(","));
    expect(dots?.properties).toStrictEqual({ lspace: "0em", rspace: "0em" });
  });

  it("2 乗の付いた関数名の後ろも空ける", () => {
    const squared = element("msup", [
      element("mrow", [mi("cos"), mo(APPLY)]),
      element("mn", "2"),
    ]);
    expect(outline(arrange(squared, mi("θ")))).toBe("msup ␣ θ");
  });

  it("ハットとチルダを、文字に重ならない字に替える", () => {
    const [hat] = arrange(element("mover", [mi("n"), mo("^")]));
    expect(hat?.children?.at(-1)).toStrictEqual(mo("ˆ", { stretchy: "false" }));
  });

  it("根号の先頭に、幅のない支柱を入れる", () => {
    const [root] = arrange(element("msqrt", [mi("u")]));
    expect(outline(root?.children ?? [])).toBe("mpadded u");
    expect(root?.children?.[0]?.properties).toMatchObject({ width: "0" });
  });

  it("数式の外の要素は変えない", () => {
    const tree = element("p", [mo("="), mo("−")]);
    rehypeMathLayout()(tree);
    expect(tree).toStrictEqual(element("p", [mo("="), mo("−")]));
  });
});
