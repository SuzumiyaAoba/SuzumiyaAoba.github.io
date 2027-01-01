export type HtmlNode = {
  type: string;
  tagName?: string;
  value?: string;
  properties?: Record<string, unknown>;
  children?: HtmlNode[];
};

/** 連続して並ぶ文字の範囲（最初と最後）と、置き換え先の最初の文字の番号。 */
type Block = readonly [first: string, last: string, target: number];

/** Unicode の数学用英数字記号（U+1D400〜）の並び。 */
const BLOCKS: Readonly<Record<string, readonly Block[]>> = {
  bold: [
    ["A", "Z", 0x1_d4_00],
    ["a", "z", 0x1_d4_1a],
    ["0", "9", 0x1_d7_ce],
    ["Α", "Ω", 0x1_d6_a8],
    ["α", "ω", 0x1_d6_c2],
  ],
  "bold-italic": [
    ["A", "Z", 0x1_d4_68],
    ["a", "z", 0x1_d4_82],
    ["Α", "Ω", 0x1_d7_1c],
    ["α", "ω", 0x1_d7_36],
  ],
  "double-struck": [
    ["A", "Z", 0x1_d5_38],
    ["a", "z", 0x1_d5_52],
    ["0", "9", 0x1_d7_d8],
  ],
  script: [
    ["A", "Z", 0x1_d4_9c],
    ["a", "z", 0x1_d4_b6],
  ],
};

/** 先に別の場所へ登録されていて、上の並びでは欠番になっている文字。 */
const EXCEPTIONS: Readonly<Record<string, Readonly<Record<string, string>>>> = {
  "double-struck": {
    C: "ℂ",
    H: "ℍ",
    N: "ℕ",
    P: "ℙ",
    Q: "ℚ",
    R: "ℝ",
    Z: "ℤ",
  },
  script: {
    B: "ℬ",
    E: "ℰ",
    F: "ℱ",
    H: "ℋ",
    I: "ℐ",
    L: "ℒ",
    M: "ℳ",
    R: "ℛ",
    e: "ℯ",
    g: "ℊ",
    o: "ℴ",
  },
};

const styledCharacter = (character: string, variant: string): string => {
  const exception = EXCEPTIONS[variant]?.[character];
  if (exception) {
    return exception;
  }
  const block = BLOCKS[variant]?.find(
    ([first, last]) => character >= first && character <= last
  );
  if (!block) {
    return character;
  }
  const [first, , target] = block;
  const offset = (character.codePointAt(0) ?? 0) - (first.codePointAt(0) ?? 0);
  return String.fromCodePoint(target + offset);
};

const styleText = (node: HtmlNode, variant: string): void => {
  if (node.type === "text" && node.value !== undefined) {
    node.value = Array.from(node.value, (character) =>
      styledCharacter(character, variant)
    ).join("");
  }
  for (const child of node.children ?? []) {
    styleText(child, variant);
  }
};

/**
 * 数式の太字（\mathbf）・黒板太字・筆記体を、その字形の文字に置き換える rehype プラグイン。
 * KaTeX は mathvariant 属性で字形を指定するが、MathML Core に従うブラウザは normal しか解釈しないため、
 * そのままではベクトルの太字がスカラーと同じ斜体で表示される。rehypeKatex の後に置く。
 */
export function rehypeMathVariant() {
  return (tree: HtmlNode) => {
    const visit = (node: HtmlNode): void => {
      const variant = node.properties?.["mathvariant"];
      if (
        node.type === "element" &&
        node.properties &&
        typeof variant === "string" &&
        Object.hasOwn(BLOCKS, variant)
      ) {
        styleText(node, variant);
        // 1 文字の mi は自動で斜体になるので、それも止める
        node.properties["mathvariant"] = "normal";
        return;
      }
      for (const child of node.children ?? []) {
        visit(child);
      }
    };
    visit(tree);
  };
}
