import { toLocalePath } from "@/shared/lib/routing";
import type { Locale } from "@/shared/lib/routing";
import { PostIndex, toPostIndexEntries } from "@/entities/blog";
import type { LocalizedBlogPostSummary } from "@/entities/blog";

type HomeWritingProps = {
  locale: Locale;
  latestPosts: LocalizedBlogPostSummary[];
  postCount: number;
};

/**
 * 新着記事。記事の一覧と同じ行の組み方で、行頭に年月日を置いて新しい順に並べる。
 */
export function HomeWriting({
  locale,
  latestPosts,
  postCount,
}: HomeWritingProps) {
  const en = locale === "en";
  const t = (ja: string, english: string) => (en ? english : ja);
  const entries = toPostIndexEntries(latestPosts, locale);

  return (
    <section
      id="writing"
      className="home-section site-container"
      aria-labelledby="writing-title"
    >
      <div className="section-heading">
        <h2 id="writing-title" className="section-title">
          {t("最新の記事", "Latest articles")}
        </h2>
        <a href={toLocalePath("/blog", locale)} className="line-link">
          {t(`記事の一覧（${postCount}）`, `Article list (${postCount})`)}
        </a>
      </div>
      {entries.length > 0 ? (
        <PostIndex
          entries={entries}
          locale={locale}
          layout="plain"
          headingLevel="h3"
        />
      ) : (
        <p className="empty-state">
          {t("記事はまだありません。", "No articles yet.")}
        </p>
      )}
    </section>
  );
}
