import { readFile } from "node:fs/promises";
import path from "node:path";
import { beforeAll, describe, expect, it } from "vite-plus/test";
import { getKeywordCategories } from "../../model/catalog";
import { loadDemo } from "./registry";
import type { Condition, DemoControl, DemoModule } from "./types";

/** ステージそのものが持つボタン。どのデモの記事からも案内してよい。 */
const STAGE_BUTTONS = ["一時停止", "再生", "最初から", "視点を戻す"];

const loadDemos = async () => {
  const keywords = (await getKeywordCategories()).flatMap((category) =>
    category.subcategories.flatMap((subcategory) => subcategory.keywords)
  );
  const demos = await Promise.all(
    keywords.map(async ({ contentPath = "", demoKey = "" }) => ({
      contentPath,
      demo: await loadDemo(demoKey),
      key: demoKey,
    }))
  );
  return demos.flatMap(({ contentPath, demo, key }) =>
    demo ? [{ contentPath, demo, key }] : []
  );
};

/** その操作で取れる値かどうか。 */
const accepts = (
  control: DemoControl | undefined,
  value: number | boolean | string
) => {
  if (!control || control.type === "button") {
    return false;
  }
  switch (control.type) {
    case "range": {
      return (
        typeof value === "number" &&
        value >= control.min &&
        value <= control.max
      );
    }
    case "toggle": {
      return typeof value === "boolean";
    }
    case "select": {
      return control.options.some((option) => option.value === value);
    }
    // no default
  }
};

/**
 * 条件にした操作があり、条件の値をその操作で選べるか。
 * 条件元の操作にも条件が付いていれば、そこまでたどる。たどる途中で元の操作へ戻るものは、起こらない条件とみなす。
 */
const canHappen = (
  { key, is }: Condition,
  demo: DemoModule,
  visited: readonly string[] = []
): boolean => {
  const target = (demo.controls ?? []).find((control) => control.key === key);
  if (!target || visited.includes(key) || is.length === 0) {
    return false;
  }
  return (
    is.every((value) => accepts(target, value)) &&
    (!target.when || canHappen(target.when, demo, [...visited, key]))
  );
};

/** 操作部品の表示名。「（」より前だけを書いてもよい。 */
const labelsOf = ({ controls = [] }: DemoModule) =>
  controls
    .flatMap((control) => [
      control.label,
      ...(control.type === "select"
        ? control.options.map((option) => option.label)
        : []),
    ])
    .flatMap((label) => [label, label.split("（")[0] ?? label]);

/** 「」にくくってある語のうち、操作部品・選択肢・ボタンのどれの名前でもないもの。 */
const unknownNames = (text: string, demo: DemoModule) => {
  const labels = new Set([...STAGE_BUTTONS, ...labelsOf(demo)]);
  return [...text.matchAll(/「([^」]+)」/gu)]
    .map(([, name = ""]) => name)
    .filter((name) => !labels.has(name));
};

/** 200 件のデモを読み込むのにかかる時間の上限（ミリ秒）。 */
const LOAD_TIMEOUT = 180_000;

describe("keyword demos", () => {
  let demos: Awaited<ReturnType<typeof loadDemos>> = [];

  beforeAll(async () => {
    demos = await loadDemos();
  }, LOAD_TIMEOUT);

  it("covers every game term", () => {
    expect(demos).toHaveLength(200);
  });

  it("starts every control from a value it accepts", () => {
    const wrong = demos.flatMap(({ demo, key }) =>
      (demo.controls ?? [])
        .filter(
          (control) =>
            control.type !== "button" && !accepts(control, control.value)
        )
        .map((control) => `${key}: ${control.key}`)
    );
    expect(wrong).toStrictEqual([]);
  });

  it("gives every control its own key", () => {
    const repeated = demos
      .filter(({ demo }) => {
        const keys = (demo.controls ?? []).map((control) => control.key);
        return new Set(keys).size !== keys.length;
      })
      .map(({ key }) => key);
    expect(repeated).toStrictEqual([]);
  });

  it("enables controls only on conditions that can happen", () => {
    const impossible = demos.flatMap(({ demo, key }) =>
      (demo.controls ?? [])
        .filter(({ when }) => when && !canHappen(when, demo))
        .map((control) => `${key}: ${control.key}`)
    );
    expect(impossible).toStrictEqual([]);
  });

  it("shows legend items only on conditions that can happen", () => {
    const impossible = demos.flatMap(({ demo, key }) =>
      (demo.legend ?? [])
        .filter(
          ({ when }) =>
            when &&
            !(
              when.length > 0 &&
              when.every((condition) => canHappen(condition, demo))
            )
        )
        .map(({ label }) => `${key}: ${label}`)
    );
    expect(impossible).toStrictEqual([]);
  });

  it("names every legend item once", () => {
    const repeated = demos
      .filter(({ demo }) => {
        const labels = (demo.legend ?? []).map(({ label }) => label);
        return new Set(labels).size !== labels.length;
      })
      .map(({ key }) => key);
    expect(repeated).toStrictEqual([]);
  });

  it("matches the control names quoted in the hints", () => {
    const unknown = demos.flatMap(({ demo, key }) =>
      [demo.hint, ...(demo.controls ?? []).map(({ hint }) => hint)]
        .flatMap((hint = "") => unknownNames(hint, demo))
        .map((name) => `${key}: ${name}`)
    );
    expect(unknown).toStrictEqual([]);
  });

  it("matches the control names quoted in the article", async () => {
    const unknown = await Promise.all(
      demos.map(async ({ contentPath, demo, key }) => {
        const article = await readFile(
          path.join(
            process.cwd(),
            "content/keywords",
            contentPath,
            "index.mdx"
          ),
          "utf-8"
        );
        const steps = article
          .split(/^## /mu)
          .find((section) => section.startsWith("デモで試すこと"));
        return steps === undefined
          ? [`${key}: 「デモで試すこと」の節がない`]
          : unknownNames(steps, demo).map((name) => `${key}: ${name}`);
      })
    );
    expect(unknown.flat()).toStrictEqual([]);
  });
});
