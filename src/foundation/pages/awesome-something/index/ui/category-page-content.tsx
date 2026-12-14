import { ChevronDown } from "lucide-react";
import type { AwesomeItem } from "../model/awesome-item";
import {
  getAwesomeCatalog,
  selectAwesomeItems,
} from "../model/awesome-catalog";
import { getAwesomePath } from "../model/awesome-categories";
import type { AwesomeSelection } from "../model/awesome-categories";
import { SiteLayout } from "@/widgets/site-layout";
import {
  buildBreadcrumbList,
  buildListBreadcrumbItems,
  toLocalePath,
} from "@/shared/lib/routing";
import type { Locale } from "@/shared/lib/routing";
import { Breadcrumbs } from "@/shared/ui/breadcrumbs";
import { JsonLd } from "@/shared/ui/seo";
import { AwesomeList } from "./awesome-list";

function SubcategoryNavigation({
  locale,
  category,
  subcategoryId,
}: {
  locale: Locale;
  category: ReturnType<typeof getAwesomeCatalog>[number];
  subcategoryId: string | undefined;
}) {
  const isEnglish = locale === "en";
  const links = (
    <nav
      aria-label={isEnglish ? "Subcategories" : "サブカテゴリ"}
      className="flex flex-wrap gap-x-5"
    >
      {[
        {
          id: undefined,
          name: {
            ja: "全件",
            en: "All",
          },
          count: category.count,
        },
        ...category.subcategories,
      ].map((entry) => (
        <a
          key={entry.id ?? "all"}
          href={toLocalePath(getAwesomePath(category.id, entry.id), locale)}
          aria-current={entry.id === subcategoryId ? "page" : undefined}
          className="topic-chip"
        >
          {entry.name[locale]}
          <span className="topic-chip-count">{entry.count}</span>
        </a>
      ))}
    </nav>
  );
  return (
    <>
      <details className="group border-y border-border sm:hidden">
        <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between gap-3 py-2 text-sm focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none">
          {isEnglish ? "Switch subcategory" : "サブカテゴリを切り替える"}
          <ChevronDown
            className="size-4 shrink-0 transition-transform group-open:rotate-180"
            aria-hidden="true"
          />
        </summary>
        <div className="pt-1 pb-3">{links}</div>
      </details>
      <div className="hidden sm:block">{links}</div>
    </>
  );
}

export function AwesomeCategoryPageContent({
  locale,
  items,
  selection,
}: {
  locale: Locale;
  items: AwesomeItem[];
  selection: AwesomeSelection;
}) {
  const { category, subcategory } = selection;
  const isEnglish = locale === "en";
  const title =
    subcategory?.name[locale] ??
    category?.name[locale] ??
    (isEnglish ? "All items" : "全項目");
  const path = getAwesomePath(category?.id ?? "all", subcategory?.id);
  const selectedItems = selectAwesomeItems(items, selection);
  const catalogCategory = getAwesomeCatalog(items).find(
    (entry) => entry.id === category?.id
  );
  const breadcrumbs = buildListBreadcrumbItems(locale, {
    name: "Awesome Something",
    path: "/awesome-something",
  });
  if (category && subcategory) {
    breadcrumbs.push({
      name: category.name[locale],
      path: toLocalePath(getAwesomePath(category.id), locale),
    });
  }
  breadcrumbs.push({ name: title, path: toLocalePath(path, locale) });

  return (
    <SiteLayout locale={locale} path={toLocalePath(path, locale)}>
      <JsonLd data={buildBreadcrumbList(breadcrumbs)} />
      <main className="site-main page-stack">
        <Breadcrumbs items={breadcrumbs} />
        <header className="page-heading">
          <div>
            <h1 className="page-title">{title}</h1>
          </div>
          <p className="page-count">
            {isEnglish
              ? `${selectedItems.length} items`
              : `${selectedItems.length} 件`}
          </p>
        </header>
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-2">
            <a
              href={toLocalePath("/awesome-something", locale)}
              className="line-link"
            >
              {isEnglish ? "Categories" : "カテゴリの一覧"}
            </a>
            {category && (
              <a
                href={toLocalePath(getAwesomePath("all"), locale)}
                className="line-link"
              >
                {isEnglish ? "All items" : "全項目"}
              </a>
            )}
          </div>
          {catalogCategory && (
            <SubcategoryNavigation
              key={path}
              locale={locale}
              category={catalogCategory}
              subcategoryId={subcategory?.id}
            />
          )}
        </div>
        <AwesomeList
          key={path}
          locale={locale}
          items={selectedItems}
          groupBy={category ? "subcategory" : "category"}
          showCategoryFilters={!category}
        />
      </main>
    </SiteLayout>
  );
}
