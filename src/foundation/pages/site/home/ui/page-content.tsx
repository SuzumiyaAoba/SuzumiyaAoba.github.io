import { SiteLayout } from "@/widgets/site-layout";
import type { LocalizedBlogPostSummary } from "@/entities/blog";
import type { SeriesDefinition } from "@/entities/series-item";
import { JsonLd } from "@/shared/ui/seo";
import { buildBreadcrumbList, toLocalePath } from "@/shared/lib/routing";
import type { Locale } from "@/shared/lib/routing";
import { SITE_TITLE } from "@/shared/lib/site";
import { HomeWriting } from "./home-writing";
import { HomeSeries } from "./home-series";

export type HomePageContentProps = {
  locale: Locale;
  latestPosts: LocalizedBlogPostSummary[];
  postCount?: number;
  series?: SeriesDefinition[];
};

const EMPTY_SERIES: SeriesDefinition[] = [];

/**
 * トップページ。サイト名を大きく掲げる冒頭や件数の目次は置かず、最新の記事から始める。
 * ロゴはヘッダーにあるため、ページの h1 は読み上げ用にだけ置く。
 */
export function HomePageContent({
  locale,
  latestPosts,
  postCount = latestPosts.length,
  series = EMPTY_SERIES,
}: HomePageContentProps) {
  const pagePath = toLocalePath("/", locale);

  return (
    <SiteLayout locale={locale} path={pagePath}>
      <JsonLd data={buildBreadcrumbList([{ name: "Home", path: pagePath }])} />
      <main className="home-main">
        <h1 className="sr-only">{SITE_TITLE}</h1>
        <HomeWriting
          locale={locale}
          latestPosts={latestPosts}
          postCount={postCount}
        />
        <HomeSeries locale={locale} series={series} />
      </main>
    </SiteLayout>
  );
}
