import { getBlogPostSummariesVariants } from "@/entities/blog";
import { getSeriesList } from "@/entities/series-item";
import { resolveLocale } from "@/shared/lib/routing";
import type { Locale } from "@/shared/lib/routing";
import { HomePageContent } from "./page-content";

/** ホームに並べる新着記事の数 */
const LATEST_POST_COUNT = 5;

type PageProps = { locale?: Locale };

export default async function Page({ locale }: PageProps) {
  const resolvedLocale = resolveLocale(locale);
  const [posts, series] = await Promise.all([
    getBlogPostSummariesVariants(),
    getSeriesList(resolvedLocale),
  ]);

  return (
    <HomePageContent
      locale={resolvedLocale}
      latestPosts={posts.slice(0, LATEST_POST_COUNT)}
      postCount={posts.length}
      series={series.filter((item) => item.posts.length > 0)}
    />
  );
}
