import { useMemo } from "react";
import type { BenchmarkDataset } from "../model/schema";
import type { ResultFilters } from "../model/comparison";
import { createResultFilter } from "../model/comparison";
import { createScoresOverview } from "../model/overview";
import { formatScore } from "../model/score";

/** 上位 3 位は地の色ではなく、順位の文字と太字で示す。 */
const RANK_LABELS = ["1位", "2位", "3位"] as const;

export function ScoresOverview({
  dataset,
  filters,
}: {
  dataset: BenchmarkDataset;
  filters: ResultFilters;
}) {
  const overview = useMemo(
    () => createScoresOverview(dataset.benchmarks),
    [dataset.benchmarks]
  );
  const matches = createResultFilter(filters);
  const rows = overview.rows.filter(({ model }) => matches(model));

  return (
    <details className="border-y">
      <summary className="cursor-pointer py-4 text-sm font-medium">
        ベンチマーク横断のスコア一覧（{rows.length} モデル）
      </summary>
      <section
        className="benchmark-table-scroll pb-4 focus-visible:outline-2 focus-visible:outline-ring"
        aria-label="ベンチマーク横断のスコア一覧"
        // oxlint-disable-next-line jsx-a11y/no-noninteractive-tabindex -- 表をキーボードでも縦横にスクロールできるようにする。
        tabIndex={0}
      >
        <table className="w-full text-left text-xs">
          <caption className="sr-only">
            モデルごとのベンチマークスコアと Effort
          </caption>
          <thead className="sticky top-0 z-20 border-y bg-surface text-muted-foreground">
            <tr>
              <th
                scope="col"
                className="sticky left-0 z-30 min-w-52 border-r bg-surface px-3 py-3 font-medium"
              >
                モデル
              </th>
              {dataset.benchmarks.map((benchmark) => (
                <th
                  key={benchmark.id}
                  scope="col"
                  className="min-w-36 px-3 py-3 text-right font-medium"
                >
                  <a
                    href={benchmark.sourceUrl}
                    className="underline underline-offset-4"
                  >
                    {benchmark.name} ↗
                  </a>
                  <span className="mt-1 block font-normal">
                    {benchmark.scoreLabel}
                  </span>
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y">
            {rows.map(({ model, results }) => (
              <tr key={model.id}>
                <th
                  scope="row"
                  className="sticky left-0 z-10 border-r bg-background px-3 py-3 font-normal"
                >
                  <span className="font-medium">{model.model}</span>
                  <span className="mt-1 block text-muted-foreground">
                    {model.provider}
                  </span>
                </th>
                {dataset.benchmarks.map((benchmark) => {
                  const result = results.get(benchmark.id);
                  const rank =
                    result === undefined
                      ? undefined
                      : overview.ranksByBenchmark
                          .get(benchmark.id)
                          ?.get(result.score);
                  const rankLabel =
                    rank === undefined ? undefined : RANK_LABELS[rank - 1];
                  return (
                    <td
                      key={benchmark.id}
                      className="px-3 py-3 text-right font-mono tabular-nums"
                    >
                      {result === undefined ? (
                        <span className="text-muted-foreground">未掲載</span>
                      ) : (
                        <>
                          <span className="flex items-baseline justify-end gap-2">
                            {rankLabel && (
                              <span className="font-sans text-mini font-medium">
                                {rankLabel}
                              </span>
                            )}
                            <span
                              className={
                                rankLabel ? "font-semibold" : undefined
                              }
                            >
                              {formatScore(result.score, benchmark.scoreType)}
                            </span>
                          </span>
                          <span className="mt-1 block text-mini text-foreground/80">
                            Effort: {result.effort ?? "未公表"}
                          </span>
                          {result.configuration && (
                            <span className="mt-1 block text-mini text-foreground/80">
                              {result.configuration}
                            </span>
                          )}
                        </>
                      )}
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </section>
    </details>
  );
}
