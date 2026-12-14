import { useState } from "react";
import { Check, ChevronDown, X } from "lucide-react";
import type { Locale } from "@/shared/lib/routing";
import { cn } from "@/shared/lib/utils";
import { Button } from "@/shared/ui/button";
import { Input } from "@/shared/ui/input";
import { Popover, PopoverContent, PopoverTrigger } from "@/shared/ui/popover";
import { PROVIDERS } from "../model/release-calendar";
import type {
  Provider,
  Release,
  ReleaseModelOption,
} from "../model/release-calendar";
import { getReleaseActivity } from "../model/release-activity";
import { ProviderIcon, providerLabel } from "./provider-identity";

export function ReleaseHighlights({
  releases,
  today,
  locale,
  onSelectDate,
}: {
  releases: Release[];
  today: string;
  locale: Locale;
  onSelectDate: (date: string, anchor: HTMLButtonElement) => void;
}) {
  const en = locale === "en";
  const { recent, change, latest } = getReleaseActivity(releases, today);
  return (
    <div className="flex flex-wrap items-center justify-between gap-x-6 border-b px-4 text-xs text-muted-foreground sm:px-6">
      <p className="py-3 tabular-nums">
        {recentActivityLabel(
          today ? { count: recent.length, change } : null,
          en
        )}
      </p>
      {latest?.date ? (
        <button
          type="button"
          onClick={(event) => onSelectDate(latest.date, event.currentTarget)}
          aria-haspopup="dialog"
          className="flex min-h-11 min-w-0 cursor-pointer items-center gap-2 text-left transition-colors hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring"
        >
          <span className="shrink-0">{en ? "Latest" : "最新"}</span>
          <ProviderIcon provider={latest.provider} className="size-4" />
          <span className="min-w-0 truncate font-medium text-foreground">
            {latest.title}
          </span>
          <time dateTime={latest.date} className="shrink-0 tabular-nums">
            {latest.date.replaceAll("-", ".")}
          </time>
        </button>
      ) : null}
    </div>
  );
}

/** 直近30日の件数と、その前の30日との差を一文で示す。日付の取得前は数を伏せる。 */
function recentActivityLabel(
  activity: { count: number; change: number } | null,
  en: boolean
) {
  if (!activity) {
    return en ? "Releases in the last 30 days: —" : "直近 30 日のリリース —";
  }
  const { count, change } = activity;
  if (en) {
    return `${count} releases in the last 30 days (${previousPeriodEn(change)})`;
  }
  return `直近 30 日のリリース ${count} 件（${previousPeriodJa(change)}）`;
}

function previousPeriodJa(change: number) {
  if (change > 0) {
    return `その前の 30 日より ${change} 件多い`;
  }
  if (change < 0) {
    return `その前の 30 日より ${Math.abs(change)} 件少ない`;
  }
  return "その前の 30 日と同数";
}

function previousPeriodEn(change: number) {
  if (change > 0) {
    return `${change} more than the previous 30 days`;
  }
  if (change < 0) {
    return `${Math.abs(change)} fewer than the previous 30 days`;
  }
  return "same as the previous 30 days";
}

export function ProviderFilters({
  releases,
  selected,
  allSelected,
  onToggle,
  onSelectAll,
  locale,
}: {
  releases: Release[];
  selected: readonly string[];
  allSelected: boolean;
  onToggle: (provider: Provider) => void;
  onSelectAll: () => void;
  locale: Locale;
}) {
  const en = locale === "en";
  const providers = PROVIDERS.filter((provider) =>
    releases.some((release) => release.provider === provider)
  );
  const selectedSet = new Set(selected);
  return (
    <fieldset
      aria-label={en ? "Filter by provider" : "提供元で絞り込み"}
      className="scrollbar-hide flex min-w-0 gap-x-5 overflow-x-auto"
    >
      <button
        type="button"
        aria-label={en ? "Show all releases" : "全件を表示"}
        aria-pressed={allSelected}
        onClick={onSelectAll}
        className="topic-chip shrink-0 whitespace-nowrap"
      >
        {en ? "All" : "全件"}
        <span className="topic-chip-count">{releases.length}</span>
      </button>
      {providers.map((provider) => {
        const count = releases.filter(
          (release) => release.provider === provider
        ).length;
        return (
          <button
            key={provider}
            type="button"
            aria-label={providerLabel(provider, locale)}
            aria-pressed={selectedSet.has(provider)}
            onClick={() => onToggle(provider)}
            className="topic-chip shrink-0 whitespace-nowrap"
          >
            <ProviderIcon provider={provider} className="size-3.5" />
            {providerLabel(provider, locale)}
            <span className="topic-chip-count">{count}</span>
          </button>
        );
      })}
    </fieldset>
  );
}

type ModelFilterLabels = {
  label: string;
  trigger: string;
  content: string;
  options: string;
  search: string;
  placeholder: string;
  empty: string;
};

/** 系列・モデル名どちらにも使う、検索付きの複数選択ポップオーバー。 */
function ModelFilterSelect({
  labels,
  options,
  selected,
  onToggle,
  locale,
}: {
  labels: ModelFilterLabels;
  options: ReleaseModelOption[];
  selected: readonly string[];
  onToggle: (name: string) => void;
  locale: Locale;
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const en = locale === "en";
  const selectedSet = new Set(selected);
  const normalizedQuery = query.trim().toLowerCase();
  const visibleOptions = normalizedQuery
    ? options.filter((option) =>
        `${option.name} ${option.provider}`
          .toLowerCase()
          .includes(normalizedQuery)
      )
    : options;
  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (!next) {
          setQuery("");
        }
      }}
    >
      <PopoverTrigger asChild>
        <Button
          type="button"
          variant="flat"
          size="xl"
          aria-label={labels.trigger}
        >
          {labels.label}
          <span className="text-xs text-muted-foreground tabular-nums">
            {selected.length > 0 ? selected.length : en ? "All" : "全件"}
          </span>
          <ChevronDown
            className="size-4 text-muted-foreground"
            aria-hidden="true"
          />
        </Button>
      </PopoverTrigger>
      <PopoverContent
        align="start"
        collisionPadding={12}
        variant="bare"
        aria-label={labels.content}
        className="flex w-80 max-w-[calc(100vw-24px)] flex-col overflow-hidden"
      >
        <div className="shrink-0 border-b p-2">
          <Input
            type="search"
            value={query}
            aria-label={labels.search}
            placeholder={labels.placeholder}
            onChange={(event) => setQuery(event.target.value)}
          />
        </div>
        <fieldset
          aria-label={labels.options}
          className="max-h-80 min-h-0 min-w-0 overflow-y-auto overscroll-contain p-1.5"
        >
          {visibleOptions.map(({ name, provider, count }) => {
            const active = selectedSet.has(name);
            return (
              <button
                key={name}
                type="button"
                aria-pressed={active}
                aria-label={`${name} · ${providerLabel(provider, locale)}`}
                onClick={() => onToggle(name)}
                className={cn(
                  "flex w-full cursor-pointer items-center gap-2 rounded-md px-2 py-2 text-left text-xs transition-colors hover:bg-muted/60 focus-visible:outline-2 focus-visible:outline-ring",
                  active && "font-medium"
                )}
              >
                <ProviderIcon provider={provider} className="size-4" />
                <span className="min-w-0 flex-1 truncate">{name}</span>
                <span className="shrink-0 text-mini text-muted-foreground tabular-nums">
                  {count}
                </span>
                {active && (
                  <Check
                    className="size-3.5 shrink-0 text-ai-accent-ink"
                    aria-hidden="true"
                  />
                )}
              </button>
            );
          })}
          {visibleOptions.length === 0 && (
            <p className="p-3 text-xs text-muted-foreground">{labels.empty}</p>
          )}
        </fieldset>
      </PopoverContent>
    </Popover>
  );
}

/** 系列は増えてもチップで潰れないよう、検索付きの一覧へ収める。選択中は解除用チップで示す。 */
export function ModelFilters({
  seriesOptions,
  titleOptions,
  selectedSeries,
  selectedTitles,
  onToggleSeries,
  onToggleTitle,
  locale,
}: {
  seriesOptions: ReleaseModelOption[];
  titleOptions: ReleaseModelOption[];
  selectedSeries: readonly string[];
  selectedTitles: readonly string[];
  onToggleSeries: (model: string) => void;
  onToggleTitle: (title: string) => void;
  locale: Locale;
}) {
  const en = locale === "en";
  if (seriesOptions.length === 0 && titleOptions.length === 0) {
    return null;
  }
  const selectedSeriesSet = new Set(selectedSeries);
  const selectedTitlesSet = new Set(selectedTitles);
  const selected = [
    ...seriesOptions
      .filter((option) => selectedSeriesSet.has(option.name))
      .map((option) => ({
        option,
        kind: "series",
        removeLabel: en
          ? `Remove the ${option.name} series filter`
          : `系列 ${option.name} の絞り込みを解除`,
        onToggle: onToggleSeries,
      })),
    ...titleOptions
      .filter((option) => selectedTitlesSet.has(option.name))
      .map((option) => ({
        option,
        kind: "model",
        removeLabel: en
          ? `Remove the ${option.name} model filter`
          : `モデル ${option.name} の絞り込みを解除`,
        onToggle: onToggleTitle,
      })),
  ];
  return (
    <fieldset
      aria-label={en ? "Filter by model" : "モデルで絞り込み"}
      className="flex min-w-0 flex-wrap items-center gap-x-4 gap-y-1.5"
    >
      {seriesOptions.length > 0 && (
        <ModelFilterSelect
          labels={seriesFilterLabels(en)}
          options={seriesOptions}
          selected={selectedSeries}
          onToggle={onToggleSeries}
          locale={locale}
        />
      )}
      {titleOptions.length > 0 && (
        <ModelFilterSelect
          labels={{
            label: en ? "Model" : "モデル",
            trigger: en ? "Filter by model name" : "モデル名で絞り込み",
            content: en ? "Model options" : "モデルの選択肢",
            options: en ? "Models" : "モデル",
            search: en ? "Filter models" : "モデル名を検索",
            placeholder: en ? "Filter models…" : "モデル名を検索…",
            empty: en ? "No matching models." : "一致するモデルがありません。",
          }}
          options={titleOptions}
          selected={selectedTitles}
          onToggle={onToggleTitle}
          locale={locale}
        />
      )}
      {selected.map(({ option, kind, removeLabel, onToggle }) => (
        <button
          key={`${kind}-${option.name}`}
          type="button"
          aria-pressed="true"
          aria-label={removeLabel}
          onClick={() => onToggle(option.name)}
          className="topic-chip shrink-0 whitespace-nowrap"
        >
          <ProviderIcon provider={option.provider} className="size-3.5" />
          {option.name}
          <X className="size-3 self-center" aria-hidden="true" />
        </button>
      ))}
    </fieldset>
  );
}

function seriesFilterLabels(en: boolean): ModelFilterLabels {
  return {
    label: en ? "Series" : "系列",
    trigger: en ? "Filter by model series" : "モデル系列で絞り込み",
    content: en ? "Model series options" : "モデル系列の選択肢",
    options: en ? "Model series" : "モデル系列",
    search: en ? "Filter model series" : "系列を検索",
    placeholder: en ? "Filter series…" : "系列を検索…",
    empty: en ? "No matching series." : "一致する系列がありません。",
  };
}
