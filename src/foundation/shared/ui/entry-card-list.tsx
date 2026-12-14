export type EntryCardItem = {
  slug: string;
  title: string;
  description?: string;
  /** 解決済みのリンク先(ロケール適用済み) */
  href: string;
  /** 題の下に添える補足（件数など）。項目全体がリンクなので「開く」のような行き先の文言は置かない。 */
  meta?: React.ReactNode;
};

export type EntryCardListProps = {
  items: EntryCardItem[];
  emptyState: React.ReactNode;
};

/**
 * 説明付きの項目を 2 列で並べる一覧。archive/index・series/index で共有する。
 * 画像は使わず、題と説明だけで選べるようにする。
 */
export function EntryCardList({ items, emptyState }: EntryCardListProps) {
  if (items.length === 0) {
    return <>{emptyState}</>;
  }

  return (
    <ul className="collection-card-list">
      {items.map((item) => (
        <li key={item.slug}>
          <article className="collection-card">
            <a href={item.href} className="collection-card-link">
              <h2 className="collection-card-title">{item.title}</h2>
              {item.description ? (
                <p className="collection-card-description">
                  {item.description}
                </p>
              ) : null}
              {item.meta === undefined ? null : (
                <p className="collection-card-footer">
                  <span className="collection-card-meta">{item.meta}</span>
                </p>
              )}
            </a>
          </article>
        </li>
      ))}
    </ul>
  );
}
