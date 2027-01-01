import type { Locale } from "@/shared/lib/routing";
import type { KeywordSource } from "../model/sources";

const JAPANESE_TEXT = /[\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Han}]/u;

export function KeywordReference({
  locale,
  sources,
}: {
  locale: Locale;
  sources: KeywordSource[];
}) {
  return (
    <section aria-labelledby="source-heading">
      <div className="section-heading">
        <h2 id="source-heading" className="section-title">
          {locale === "ja" ? "参考資料" : "References"}
        </h2>
      </div>
      <ul className="link-list">
        {sources.map((source) => (
          <li key={source.url}>
            <a
              href={source.url}
              target="_blank"
              rel="noopener noreferrer"
              lang={JAPANESE_TEXT.test(source.title) ? "ja" : "en"}
            >
              <span>
                {source.title}
                <span aria-hidden="true"> ↗</span>
              </span>
              <small>{source.by}</small>
            </a>
          </li>
        ))}
      </ul>
    </section>
  );
}
