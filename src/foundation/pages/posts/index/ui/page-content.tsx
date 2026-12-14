import { SiteLayout } from "@/widgets/site-layout";
import { I18nText } from "@/shared/ui/i18n-text";
import { toLocalePath } from "@/shared/lib/routing";
import type { Locale } from "@/shared/lib/routing";

export type PostsIndexPageContentProps = {
  locale: Locale;
  slugs: string[];
};

export function PostsIndexPageContent({
  locale,
  slugs,
}: PostsIndexPageContentProps) {
  const pagePath = toLocalePath("/posts", locale);

  return (
    <SiteLayout locale={locale} path={pagePath}>
      <main className="site-main page-stack">
        <header className="page-heading">
          <div>
            <h1 className="page-title">
              <I18nText locale={locale} ja="投稿" en="Posts" />
            </h1>
          </div>
        </header>
        {slugs.length === 0 ? (
          <p className="empty-state">
            <I18nText
              locale={locale}
              ja="まだ投稿がありません。"
              en="No posts yet."
            />
          </p>
        ) : (
          <ul className="link-list">
            {slugs.map((slug) => (
              <li key={slug}>
                <a href={toLocalePath(`/posts/${slug}`, locale)}>{slug}</a>
              </li>
            ))}
          </ul>
        )}
      </main>
    </SiteLayout>
  );
}
