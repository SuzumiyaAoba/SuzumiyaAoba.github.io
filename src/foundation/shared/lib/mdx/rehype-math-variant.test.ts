import { describe, expect, it } from "vite-plus/test";

import { rehypeMathVariant } from "./rehype-math-variant";

const styled = (value: string, mathvariant?: string) => {
  const text = { type: "text", value };
  const token = {
    type: "element",
    tagName: "mi",
    properties: mathvariant ? { mathvariant } : {},
    children: [text],
  };
  rehypeMathVariant()({ type: "root", children: [token] });
  return { value: text.value, properties: token.properties };
};

describe("rehypeMathVariant", () => {
  it.each([
    ["bold", "v", "𝐯"],
    ["bold", "P", "𝐏"],
    ["bold", "0", "𝟎"],
    ["bold", "Λ", "𝚲"],
    ["bold-italic", "ω", "𝝎"],
    ["double-struck", "R", "ℝ"],
    ["double-struck", "B", "𝔹"],
    ["script", "F", "ℱ"],
    ["script", "O", "𝒪"],
  ])("%s の %s を %s に置き換える", (variant, before, after) => {
    expect(styled(before, variant)).toStrictEqual({
      value: after,
      properties: { mathvariant: "normal" },
    });
  });

  it("字形の指定がない文字と、知らない指定は変えない", () => {
    expect(styled("v")).toStrictEqual({ value: "v", properties: {} });
    expect(styled("d", "normal")).toStrictEqual({
      value: "d",
      properties: { mathvariant: "normal" },
    });
    expect(styled("n", "sans-serif")).toStrictEqual({
      value: "n",
      properties: { mathvariant: "sans-serif" },
    });
  });

  it("対応する字形のない記号は、そのまま残す", () => {
    expect(styled("+", "bold").value).toBe("+");
  });
});
