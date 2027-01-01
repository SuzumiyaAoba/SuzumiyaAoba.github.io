import { z } from "zod";

const KeywordSourcesSchema = z.array(
  z.object({
    title: z.string().min(1),
    /** 著者または発行元。年が分かるものは括弧で添える。 */
    by: z.string().min(1),
    url: z.url({ protocol: /^https?$/u }),
  })
);

export type KeywordSource = z.infer<typeof KeywordSourcesSchema>[number];

/** 解説 MDX の frontmatter にある sources（参考資料）を検証する。書かれていなければ空の配列を返す。 */
export const parseKeywordSources = (value: unknown): KeywordSource[] =>
  KeywordSourcesSchema.parse(value ?? []);
