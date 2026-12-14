import { toLocalePath } from "@/shared/lib/routing";
import type { Locale } from "@/shared/lib/routing";
import type { SeriesDefinition } from "@/entities/series-item";

type HomeSeriesProps = {
  locale: Locale;
  series: SeriesDefinition[];
};

const SERIES_LIMIT = 4;

/**
 * 連載。連載名と回数だけを 1 列に並べ、各回の一覧は連載のページに任せる。
 */
export function HomeSeries({ locale, series }: HomeSeriesProps) {
  const en = locale === "en";
  const t = (ja: string, english: string) => (en ? english : ja);
  if (series.length === 0) {
    return null;
  }

  return (
    <section
      className="home-section site-container"
      aria-labelledby="series-title"
    >
      <div className="section-heading">
        <h2 id="series-title" className="section-title">
          {t("連載", "Series")}
        </h2>
        <a href={toLocalePath("/series", locale)} className="line-link">
          {t("連載の一覧", "Series list")}
        </a>
      </div>
      <ul className="link-list">
        {series.slice(0, SERIES_LIMIT).map((item) => (
          <li key={item.slug}>
            <a href={toLocalePath(`/series/${item.slug}`, locale)}>
              <span>{item.name}</span>
              <small>
                {t(`全 ${item.posts.length} 回`, `${item.posts.length} parts`)}
              </small>
            </a>
          </li>
        ))}
      </ul>
    </section>
  );
}
