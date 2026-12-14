import type { Benchmark } from "../model/schema";
import { SourceUpdatedAt } from "./source-updated-at";

export function BenchmarkHeader({ benchmark }: { benchmark: Benchmark }) {
  return (
    <header className="space-y-4">
      <div className="section-heading">
        <h2 id="selected-benchmark" className="section-title">
          {benchmark.name}
        </h2>
        <p className="text-sm text-muted-foreground">{benchmark.category}</p>
      </div>
      <p className="text-sm text-muted-foreground">{benchmark.description}</p>
      <p className="text-xs text-muted-foreground">
        出典:{" "}
        <a href={benchmark.sourceUrl} className="underline underline-offset-4">
          {benchmark.source} ↗
        </a>{" "}
        · 評価版 {benchmark.version} · 出典更新{" "}
        <SourceUpdatedAt value={benchmark.sourceUpdatedAt} />
      </p>
      <p className="text-sm leading-relaxed text-muted-foreground">
        {benchmark.methodology}
      </p>
      {benchmark.selection && (
        <p className="text-sm text-muted-foreground">{benchmark.selection}</p>
      )}
      {benchmark.archived && (
        <p className="text-xs text-muted-foreground">更新終了</p>
      )}
    </header>
  );
}
