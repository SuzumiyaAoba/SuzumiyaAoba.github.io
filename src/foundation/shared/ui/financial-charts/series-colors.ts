/**
 * 系列の色。サイトのグラフ用トークン（明暗対応の --chart-1..5）と墨を順に使い、
 * 一巡したら地の色に混ぜて淡くする（資産形成シミュレーターと同じ組み方）。
 * d3 では var() を確実に効かせるため、.attr ではなく .style で塗る。
 */
const BASE_SERIES_COLORS = [
  "var(--chart-1)",
  "var(--chart-2)",
  "var(--chart-3)",
  "var(--chart-4)",
  "var(--chart-5)",
  "var(--foreground)",
] as const;

/** 何巡目まで色を用意するか。これを超える系列は最初の色に戻る。 */
const SERIES_COLOR_ROUNDS = 3;

/** 巡ごとに地の色へ混ぜる量と、元の色を残す下限（%）。 */
const TINT_STEP_PERCENT = 35;
const MIN_TINT_PERCENT = 30;

const seriesColor = (index: number): string => {
  const base =
    BASE_SERIES_COLORS[index % BASE_SERIES_COLORS.length] ?? "var(--chart-1)";
  const round = Math.floor(index / BASE_SERIES_COLORS.length);
  if (round === 0) {
    return base;
  }
  const percent = Math.max(MIN_TINT_PERCENT, 100 - round * TINT_STEP_PERCENT);
  return `color-mix(in oklab, ${base} ${percent}%, var(--background))`;
};

export const DEFAULT_SERIES_COLORS: readonly string[] = Array.from(
  { length: BASE_SERIES_COLORS.length * SERIES_COLOR_ROUNDS },
  (_, index) => seriesColor(index)
);

/** 色の配列が空だったときに使う墨。 */
export const FALLBACK_SERIES_COLOR = "var(--foreground)";
