import { readFile } from "node:fs/promises";
import path from "node:path";
import matter from "gray-matter";
import type { Nodes } from "mdast";
import { remark } from "remark";
import remarkGfm from "remark-gfm";
import remarkMath from "remark-math";
import { beforeAll, describe, expect, it } from "vite-plus/test";
import { keywordRecipes } from "../ui/keyword-recipes";
import { getKeyword, getKeywordCategories } from "./catalog";
import type { Keyword } from "./catalog";
import { parseKeywordSources } from "./sources";

/** ゲーム開発の用語の記事は、どれもこの順の節でできている。 */
const SECTIONS = [
  "ひとことで",
  "デモで試すこと",
  "ゲームでの使いどころ",
  "しくみ",
  "実装のポイント",
  "つまずきやすい点",
];

const keyOf = (keyword: Keyword) => `${keyword.subcategoryId}/${keyword.slug}`;

const loadKeywords = async () =>
  (await getKeywordCategories()).flatMap((category) =>
    category.subcategories.flatMap((subcategory) => subcategory.keywords)
  );

const parser = remark().use(remarkGfm).use(remarkMath);

/** 記事を読み、frontmatter と構文木に分ける。 */
const loadArticles = async () =>
  await Promise.all(
    (await loadKeywords()).map(async (keyword) => {
      const file = path.join(
        process.cwd(),
        "content/keywords",
        keyword.contentPath ?? "",
        "index.mdx"
      );
      const { content, data } = matter(await readFile(file, "utf-8"));
      return {
        data,
        key: keyOf(keyword),
        keyword,
        tree: parser.parse(content),
      };
    })
  );

const flatten = (node: Nodes): Nodes[] => [
  node,
  ...("children" in node ? node.children.flatMap(flatten) : []),
];

const textOf = (node: Nodes) =>
  flatten(node)
    .map((item) => (item.type === "text" ? item.value : ""))
    .join("");

/** 200 件の記事を読み込むのにかかる時間の上限（ミリ秒）。 */
const LOAD_TIMEOUT = 60_000;

describe("keyword articles", () => {
  let articles: Awaited<ReturnType<typeof loadArticles>> = [];

  beforeAll(async () => {
    articles = await loadArticles();
  }, LOAD_TIMEOUT);

  it("cites at least one source for every term", () => {
    const uncited = articles
      .filter(({ data }) => parseKeywordSources(data["sources"]).length === 0)
      .map(({ key }) => key);
    expect(uncited).toStrictEqual([]);
  });

  it("does not list the same source twice in one article", () => {
    const repeated = articles
      .filter(({ data }) => {
        const urls = parseKeywordSources(data["sources"]).map(({ url }) => url);
        return new Set(urls).size !== urls.length;
      })
      .map(({ key }) => key);
    expect(repeated).toStrictEqual([]);
  });

  it("relates every game term to other existing terms", () => {
    const known = new Set(articles.map(({ key }) => key));
    const broken = articles
      .filter(({ keyword }) => keyword.categoryId !== "programming")
      .filter(({ data, key }) => {
        const related: unknown = data["related"];
        return !(
          Array.isArray(related) &&
          related.length > 0 &&
          new Set(related).size === related.length &&
          related.every((entry) => entry !== key && known.has(String(entry)))
        );
      })
      .map(({ key }) => key);
    expect(broken).toStrictEqual([]);
  });

  it("links only to keyword pages that exist", () => {
    const pages = new Set(
      articles.map(
        ({ key, keyword }) => `/keywords/${keyword.categoryId}/${key}`
      )
    );
    const broken = articles.flatMap(({ key, tree }) =>
      flatten(tree)
        .flatMap((node) => (node.type === "link" ? [node.url] : []))
        .filter((url) => url.startsWith("/keywords/"))
        .filter((url) => !pages.has(url.replace(/\/?(?:#.*)?$/u, "")))
        .map((url) => `${key}: ${url}`)
    );
    expect(broken).toStrictEqual([]);
  });

  it("keeps the same sections in every game term", () => {
    const different = articles
      .filter(({ keyword }) => keyword.categoryId !== "programming")
      .filter(({ tree }) => {
        const headings = tree.children
          .filter((node) => node.type === "heading" && node.depth === 2)
          .map(textOf);
        return headings.join("/") !== SECTIONS.join("/");
      })
      .map(({ key }) => key);
    expect(different).toStrictEqual([]);
  });

  it("leaves no emphasis marks in the text", () => {
    // 閉じる ** の前が約物で後ろが文字だと、太字にならず記号がそのまま表示される
    const leftover = articles.flatMap(({ key, tree }) =>
      flatten(tree)
        .filter((node) => node.type === "text" && node.value.includes("**"))
        .map((node) => `${key}:${node.position?.start.line} ${textOf(node)}`)
    );
    expect(leftover).toStrictEqual([]);
  });
});

describe("keyword recipes", () => {
  it("combines terms that exist in the catalog", async () => {
    const terms = keywordRecipes.flatMap((recipe) => [...recipe.terms]);
    const unknown = await Promise.all(
      terms.map(async ([category, subcategory, slug, name]) => {
        const keyword = await getKeyword(category, subcategory, slug);
        // 作例の一覧では「フレネル・シュリック近似」を「フレネル」のように短く書いてよい
        return keyword?.name.startsWith(name) ? [] : [name];
      })
    );
    expect(unknown.flat()).toStrictEqual([]);
  });
});
