"use client";

/* eslint-disable jsx-a11y/prefer-tag-over-role -- WebGL の描画面は画像として扱い、代替テキストを与える。img 要素では描画できない。 */

import {
  useEffect,
  useId,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { Button } from "@/shared/ui/button";
import type { Locale } from "@/shared/lib/routing";
import { loadDemo } from "./registry";
import type { StageHandle } from "./runtime";
import type {
  Condition,
  DemoControl,
  DemoModule,
  DemoParams,
  LegendItem,
} from "./types";

const motionPreference = "(prefers-reduced-motion: reduce)";
const subscribeMotion = (onChange: () => void) => {
  const query = window.matchMedia(motionPreference);
  query.addEventListener("change", onChange);
  return () => query.removeEventListener("change", onChange);
};
const getMotionPreference = () => window.matchMedia(motionPreference).matches;
const getServerMotionPreference = () => false;

const initialParams = (controls: readonly DemoControl[] = []) => {
  const params: DemoParams = {};
  for (const control of controls) {
    if (control.type !== "button") {
      params[control.key] = control.value;
    }
  }
  return params;
};

const decimals = (step: number) => {
  const text = String(step);
  const dot = text.indexOf(".");
  return dot === -1 ? 0 : text.length - dot - 1;
};

/** lost は、描いている途中で、描画面をブラウザに取り上げられたとき。 */
type Status = "loading" | "ready" | "lost" | "unavailable";

/** 描けるようになるまで、または描けないときに、描画面へ出す文。 */
const statusMessages: Record<
  Locale,
  Record<Exclude<Status, "ready">, string>
> = {
  ja: {
    loading: "デモを準備しています…",
    lost: "描画が中断されました。戻らないときは、ページを読み込み直してください。",
    unavailable: "この環境では WebGL デモを表示できませんでした。",
  },
  en: {
    loading: "Preparing the demo…",
    lost: "Rendering was interrupted. Reload the page if it does not come back.",
    unavailable: "This environment could not display the WebGL demo.",
  },
};

/** いまの設定で、条件が成り立つか。条件にした操作そのものが効かないときは、成り立たない。 */
const isMet = (
  { key, is }: Condition,
  controls: readonly DemoControl[],
  params: DemoParams
): boolean => {
  const current = params[key];
  const { when } = controls.find((control) => control.key === key) ?? {};
  return (
    current !== undefined &&
    is.includes(current) &&
    (!when || isMet(when, controls, params))
  );
};

/** 凡例。いまの設定で描いていない項目は隠し、下の部品が動かないように場所だけを末尾に残す。 */
function StageLegend({
  items,
  controls,
  params,
}: {
  items: readonly LegendItem[];
  controls: readonly DemoControl[];
  params: DemoParams;
}) {
  return (
    <ul className="flex flex-wrap gap-x-4 gap-y-1 text-xs">
      {items.map(({ color, label, when }) => {
        const isShown =
          !when || when.some((condition) => isMet(condition, controls, params));
        return (
          <li
            key={label}
            className={`flex items-center gap-1.5 ${isShown ? "" : "invisible order-last"}`}
          >
            <svg
              className="size-2.5 shrink-0"
              viewBox="0 0 10 10"
              aria-hidden="true"
            >
              <circle cx="5" cy="5" r="5" fill={color} />
            </svg>
            {label}
          </li>
        );
      })}
    </ul>
  );
}

function ControlField({
  control,
  value,
  id,
  disabled,
  onChange,
  onAction,
}: {
  control: DemoControl;
  value: number | boolean | string | undefined;
  id: string;
  disabled: boolean;
  onChange: (key: string, value: number | boolean | string) => void;
  onAction: (key: string) => void;
}) {
  const tone = disabled ? "opacity-40" : "";
  if (control.type === "button") {
    return (
      <div className="flex flex-col justify-end gap-1.5">
        <Button
          variant="outline"
          size="sm"
          disabled={disabled}
          onClick={() => onAction(control.key)}
        >
          {control.label}
        </Button>
        {control.hint && (
          <span className="text-xs text-muted-foreground">{control.hint}</span>
        )}
      </div>
    );
  }
  if (control.type === "toggle") {
    const checked = value === true;
    return (
      <div className={`flex flex-col gap-1.5 ${tone}`}>
        <button
          type="button"
          role="switch"
          disabled={disabled}
          aria-checked={checked}
          onClick={() => onChange(control.key, !checked)}
          className="flex min-h-9 items-center justify-between gap-3 rounded-md text-left text-sm focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
        >
          <span>{control.label}</span>
          <span className="keyword-stage-switch" data-checked={checked}>
            <span className="keyword-stage-switch-thumb" />
          </span>
        </button>
        {control.hint && (
          <span className="text-xs text-muted-foreground">{control.hint}</span>
        )}
      </div>
    );
  }
  if (control.type === "select") {
    return (
      <fieldset
        disabled={disabled}
        className={`flex min-w-0 flex-col gap-1.5 ${tone}`}
      >
        <legend className="mb-1.5 text-sm">{control.label}</legend>
        <div className="flex flex-wrap gap-x-4">
          {control.options.map((option) => {
            const selected = option.value === value;
            return (
              <button
                key={option.value}
                type="button"
                aria-pressed={selected}
                onClick={() => onChange(control.key, option.value)}
                className="topic-chip"
              >
                {option.label}
              </button>
            );
          })}
        </div>
        {control.hint && (
          <span className="text-xs text-muted-foreground">{control.hint}</span>
        )}
      </fieldset>
    );
  }
  const numeric = typeof value === "number" ? value : control.value;
  const text = control.format
    ? control.format(numeric)
    : numeric.toFixed(decimals(control.step));
  return (
    <div className={`flex flex-col gap-1.5 ${tone}`}>
      <label
        htmlFor={id}
        className="flex items-baseline justify-between gap-3 text-sm"
      >
        <span>{control.label}</span>
        <span className="font-mono text-xs text-muted-foreground tabular-nums">
          {text}
        </span>
      </label>
      <input
        id={id}
        type="range"
        min={control.min}
        max={control.max}
        step={control.step}
        disabled={disabled}
        value={numeric}
        aria-valuetext={text}
        onChange={(event) => onChange(control.key, Number(event.target.value))}
        className="keyword-stage-range"
      />
      {control.hint && (
        <span className="text-xs text-muted-foreground">{control.hint}</span>
      )}
    </div>
  );
}

export function KeywordStage({
  demoKey,
  title,
  locale,
}: {
  demoKey: string;
  title: string;
  locale: Locale;
}) {
  const ja = locale === "ja";
  const id = useId();
  const container = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const labelLayer = useRef<HTMLDivElement>(null);
  const graphs = useRef<HTMLDivElement>(null);
  const handle = useRef<StageHandle | null>(null);
  const reducedMotion = useSyncExternalStore(
    subscribeMotion,
    getMotionPreference,
    getServerMotionPreference
  );
  const [demo, setDemo] = useState<DemoModule | null>(null);
  const [status, setStatus] = useState<Status>("loading");
  /** 描画面を取り上げられた後で、土台を作り直した回数。 */
  const [attempt, setAttempt] = useState(0);
  const [params, setParams] = useState<DemoParams>({});
  const [readouts, setReadouts] = useState<
    readonly (readonly [string, string])[]
  >([]);
  const [caption, setCaption] = useState("");
  const [playing, setPlaying] = useState<boolean | null>(null);
  const isPlaying = playing ?? !reducedMotion;
  const playingRef = useRef(isPlaying);
  playingRef.current = isPlaying;

  useEffect(() => {
    const root = container.current;
    const surface = canvas.current;
    const layer = labelLayer.current;
    const hud = graphs.current;
    if (!(root && surface && layer && hud)) {
      return;
    }
    let disposed = false;
    let observer: IntersectionObserver | undefined;
    let visible = false;
    const updateActive = () =>
      handle.current?.setActive(visible && !document.hidden);
    const tearDown = () => {
      disposed = true;
      observer?.disconnect();
      document.removeEventListener("visibilitychange", updateActive);
      handle.current?.dispose();
      handle.current = null;
    };
    // GPU に置いた物はすべて消えている。土台ごと片付け、描画面が戻ったら初めから作り直す
    const onLost = (event: Event) => {
      // 既定の動作を止めておかないと、描画面は戻ってこない
      event.preventDefault();
      tearDown();
      setStatus("lost");
    };
    const onRestored = () => {
      setStatus("loading");
      setAttempt((count) => count + 1);
    };
    surface.addEventListener("webglcontextlost", onLost);
    surface.addEventListener("webglcontextrestored", onRestored);
    const initialize = async () => {
      try {
        const [module, runtime] = await Promise.all([
          loadDemo(demoKey),
          import("./runtime"),
        ]);
        if (disposed) {
          return;
        }
        if (!module) {
          setStatus("unavailable");
          return;
        }
        const nextParams = initialParams(module.controls);
        const stage = runtime.createStage(
          { container: root, canvas: surface, labelLayer: layer, hud },
          module,
          { ...nextParams },
          {
            onReadout: setReadouts,
            onCaption: setCaption,
            onParam: (key, value) =>
              setParams((current) => ({ ...current, [key]: value })),
          }
        );
        stage.setPlaying(playingRef.current);
        handle.current = stage;
        setDemo(module);
        setParams(nextParams);
        setStatus("ready");
        observer = new IntersectionObserver(([entry]) => {
          visible = entry?.isIntersecting ?? false;
          updateActive();
        });
        observer.observe(root);
        document.addEventListener("visibilitychange", updateActive);
      } catch (error) {
        console.error(error);
        if (!disposed) {
          setStatus("unavailable");
        }
      }
    };
    void initialize();
    return () => {
      surface.removeEventListener("webglcontextlost", onLost);
      surface.removeEventListener("webglcontextrestored", onRestored);
      tearDown();
    };
  }, [demoKey, attempt]);

  useEffect(() => {
    handle.current?.setPlaying(isPlaying);
  }, [isPlaying, status]);

  const change = (key: string, value: number | boolean | string) => {
    setParams((current) => ({ ...current, [key]: value }));
    handle.current?.setParam(key, value);
  };
  const action = (key: string) => handle.current?.action(key);
  const ready = status === "ready";
  const orbit = demo?.camera?.orbit ?? true;
  const orbitHint = ja
    ? "ドラッグか矢印キーで視点を回転、Ctrl（⌘）+ スクロールでズーム。タッチ操作は 2 本指です。"
    : "Drag or use the arrow keys to orbit, Ctrl/⌘ + scroll to zoom. Use two fingers on touch screens.";
  const hint = [demo?.hint, orbit ? orbitHint : undefined]
    .filter(Boolean)
    .join(ja ? "" : " ");

  return (
    <figure className="space-y-4" aria-labelledby={`${id}-title`}>
      <div className="keyword-stage">
        <div ref={container} className="keyword-stage-view">
          <canvas
            ref={canvas}
            className="absolute inset-0 size-full"
            role="img"
            aria-label={`${title}: ${demo?.alt ?? ""}`}
          >
            {demo?.alt}
          </canvas>
          <div
            ref={labelLayer}
            className="pointer-events-none absolute inset-0 overflow-hidden"
            aria-hidden="true"
          />
          {status !== "ready" && (
            <output className="keyword-stage-overlay">
              {statusMessages[locale][status]}
            </output>
          )}
        </div>
        <div className="keyword-stage-notes">
          <div className="space-y-2">
            <p className="keyword-stage-caption" aria-live="polite">
              {caption}
            </p>
            {demo?.legend && demo.legend.length > 0 && (
              <StageLegend
                items={demo.legend}
                controls={demo.controls ?? []}
                params={params}
              />
            )}
            <p className="text-xs keyword-stage-muted">{hint}</p>
          </div>
          <StagePlaybackControls
            setPlaying={setPlaying}
            isPlaying={isPlaying}
            ready={ready}
            ja={ja}
            handle={handle}
            orbit={orbit}
          />
        </div>
        <div className="keyword-stage-data">
          {readouts.length > 0 && (
            <dl className="keyword-stage-readouts font-mono tabular-nums">
              {readouts.map(([label, value]) => (
                <div key={label} className="contents">
                  <dt className="keyword-stage-muted">{label}</dt>
                  <dd className="text-right">{value}</dd>
                </div>
              ))}
            </dl>
          )}
          <div
            ref={graphs}
            className="keyword-stage-graphs"
            aria-hidden="true"
          />
        </div>
      </div>
      <h3 id={`${id}-title`} className="sr-only">
        {title}
      </h3>
      {demo?.controls && demo.controls.length > 0 && (
        <div className="grid gap-x-6 gap-y-5 rounded-xl border border-border bg-card p-5 sm:grid-cols-2 lg:grid-cols-3">
          {demo.controls.map((control, _, controls) => (
            <ControlField
              key={control.key}
              control={control}
              value={params[control.key]}
              id={`${id}-${control.key}`}
              disabled={
                control.when !== undefined &&
                !isMet(control.when, controls, params)
              }
              onChange={change}
              onAction={action}
            />
          ))}
        </div>
      )}
    </figure>
  );
}

function StagePlaybackControls({
  setPlaying,
  isPlaying,
  ready,
  ja,
  handle,
  orbit,
}: {
  setPlaying: (playing: boolean) => void;
  isPlaying: boolean;
  ready: boolean;
  ja: boolean;
  handle: { current: StageHandle | null };
  orbit: boolean;
}) {
  const pause = ja ? "一時停止" : "Pause";
  const play = ja ? "再生" : "Play";
  return (
    <div className="flex gap-1.5">
      <button
        type="button"
        className="keyword-stage-button min-w-18"
        onClick={() => setPlaying(!isPlaying)}
        disabled={!ready}
      >
        {isPlaying ? pause : play}
      </button>
      <button
        type="button"
        className="keyword-stage-button"
        onClick={() => handle.current?.restart()}
        disabled={!ready}
      >
        {ja ? "最初から" : "Restart"}
      </button>
      {orbit && (
        <button
          type="button"
          className="keyword-stage-button"
          onClick={() => handle.current?.resetCamera()}
          disabled={!ready}
        >
          {ja ? "視点を戻す" : "Reset view"}
        </button>
      )}
    </div>
  );
}
