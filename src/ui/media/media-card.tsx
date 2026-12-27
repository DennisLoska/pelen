import { children, createEffect, createMemo, createSignal, For, on, onCleanup, Show, type JSX } from "solid-js";
import { safeMediaUrl } from "../../chat/index.js";
import { cn } from "../cn.js";
import { usePelenUi } from "../i18n/index.js";
import { IconAlert, IconAudio, IconChevronDown, IconPause, IconPlay } from "../icons.js";
import { Badge } from "../primitives/badge.js";
import { Checkbox } from "../primitives/checkbox.js";
import { buildWaveformPeaks, formatMediaTime, normalizeMetaPills, waveformBarMotion } from "./media-utils.js";
import { createKeyedRows } from "./keyed-rows.js";

/** Single key/value metadata entry inside a {@link MediaCardSection}. */
export interface MediaCardSectionEntry {
  /** Metadata field label. */
  label: string;
  /** Metadata field value. */
  value: string | number;
}

/** Structured metadata or custom-content section rendered inside {@link MediaCard}. */
export interface MediaCardSection {
  /** Section heading label. */
  title: string;
  /** Optional key/value metadata rows displayed in a compact grid. */
  entries?: readonly MediaCardSectionEntry[] | Readonly<Record<string, string | number>>;
  /** Optional badge pills displayed inside the section. */
  pills?: readonly string[];
  /** Optional custom JSX content (such as dropdowns, selectors, or action buttons). */
  content?: JSX.Element;
  /** Allows expanding/collapsing this section. @default false */
  collapsible?: boolean;
  /** Initial expanded state when `collapsible` is `true`. @default true */
  defaultOpen?: boolean;
}

/** Media asset descriptor rendered by {@link MediaCard} and {@link AssetGrid}. */
export interface MediaCardItem {
  /** Stable unique identifier for the asset. */
  id: string;
  /** Asset media type. */
  kind: "image" | "video" | "audio";
  /** Primary asset URL validated with {@link safeMediaUrl}. */
  url: string;
  /** Human-readable asset title. */
  title: string;
  /** Optional secondary subtitle rendered beneath the title. */
  subtitle?: string;
  /** Optional accessible alt text (defaults to `title`). */
  alt?: string;
  /** Optional caption shown in detail/lightbox views. */
  caption?: string;
  /** Optional poster image URL for `video` items. */
  posterUrl?: string;
  /** Optional duration in seconds for `audio` or `video` items. */
  durationSec?: number;
  /** Optional download filename passed to download controls. */
  downloadName?: string;
  /** Optional normalized waveform peaks (`0..1`) for `audio` previews. */
  peaks?: readonly number[];
  /** Optional metadata badge pills as a list or key/value record. */
  meta?: readonly string[] | Readonly<Record<string, string | number>>;
  /** Optional structured metadata or interactive sections rendered inside the card body. */
  sections?: readonly MediaCardSection[];
}

/** Props for {@link MediaCard}. */
export interface MediaCardProps {
  /** Media asset descriptor to display. */
  item: MediaCardItem;
  /** Show a multi-select checkbox on the card. @default false */
  selectable?: boolean;
  /** Controlled selection state when `selectable` is `true`. */
  selected?: boolean;
  /** Called when the card selection state toggles. */
  onSelectChange?: (selected: boolean) => void;
  /** Called when the card preview is clicked. */
  onOpen?: (item: MediaCardItem) => void;
  /**
   * Called when the preview `<img>` of an `image` item fails to load.
   *
   * Not called when `safeMediaUrl` rejects the URL and renders the unavailable fallback.
   */
  onImageError?: (item: MediaCardItem, event: Event) => void;
  /** Optional action controls (e.g. buttons or a `DropdownMenu`) rendered beside the title. */
  actions?: JSX.Element;
  /** Optional structured metadata sections (overrides `item.sections` when provided). */
  sections?: readonly MediaCardSection[];
  /** Optional custom body content rendered below metadata (supports dropdowns, pickers, etc.). */
  children?: JSX.Element;
  /** Optional footer slot rendered in a separated bottom bar. */
  footer?: JSX.Element;
  /** Additional classes merged onto the outer card container. */
  class?: string;
}

const PREVIEW_WAVEFORM_BARS = 24;

function normalizeEntries(
  entries: MediaCardSection["entries"],
): readonly MediaCardSectionEntry[] {
  if (!entries) return [];
  if (Array.isArray(entries)) return entries;
  return Object.entries(entries).map(([label, value]) => ({ label, value }));
}

function CardSectionBlock(props: { section: MediaCardSection }): JSX.Element {
  const [open, setOpen] = createSignal(props.section.defaultOpen ?? true);
  const rows = createMemo(() => normalizeEntries(props.section.entries));
  const pills = createMemo(() => props.section.pills ?? []);
  const isExpanded = () => (!props.section.collapsible ? true : open());

  return (
    <div class="border-t border-border/70 pt-2.5">
      <Show
        when={props.section.collapsible}
        fallback={
          <div class="mb-1.5 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
            {props.section.title}
          </div>
        }
      >
        <button
          type="button"
          aria-expanded={open()}
          onClick={() => setOpen((v) => !v)}
          class="flex w-full cursor-pointer items-center justify-between gap-2 rounded-sm py-0.5 text-left text-[11px] font-semibold uppercase tracking-wider text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          <span class="truncate">{props.section.title}</span>
          <IconChevronDown
            size={13}
            class={cn("shrink-0 transition-transform duration-150", open() && "rotate-180")}
          />
        </button>
      </Show>

      <Show when={isExpanded()}>
        <div class={cn("flex flex-col gap-2", props.section.collapsible && "mt-2")}>
          <Show when={rows().length > 0}>
            <dl class="grid grid-cols-2 gap-x-3 gap-y-1.5 text-xs">
              <For each={rows()}>
                {(row) => (
                  <div class="flex min-w-0 flex-col">
                    <dt class="truncate text-[11px] text-muted-foreground">{row.label}</dt>
                    <dd class="truncate font-medium text-foreground">{String(row.value)}</dd>
                  </div>
                )}
              </For>
            </dl>
          </Show>

          <Show when={pills().length > 0}>
            <div class="flex flex-wrap items-center gap-1.5">
              <For each={pills()}>
                {(pill) => <Badge variant="secondary">{pill}</Badge>}
              </For>
            </div>
          </Show>

          <Show when={props.section.content}>
            <div>{props.section.content}</div>
          </Show>
        </div>
      </Show>
    </div>
  );
}

/**
 * 4:3 asset preview card supporting image, video, and audio items with safe URL validation, structured metadata sections, dropdown-safe actions/footer slots, and crisp selection controls.
 *
 * @example
 * ```tsx
 * import { createSignal } from "solid-js";
 * import { MediaCard } from "@pelen/kit/ui";
 *
 * export function RenderTile() {
 *   const [selected, setSelected] = createSignal(false);
 *   return (
 *     <MediaCard
 *       selectable
 *       selected={selected()}
 *       onSelectChange={setSelected}
 *       item={{
 *         id: "asset-1",
 *         kind: "image",
 *         url: "https://example.com/images/render-01.png",
 *         title: "Studio still 01",
 *         meta: { ratio: "4:3", format: "PNG" },
 *       }}
 *     />
 *   );
 * }
 * ```
 */
export function MediaCard(props: MediaCardProps): JSX.Element {
  const ui = usePelenUi();
  const t = () => ui.messages().media;
  const resolvedActions = children(() => props.actions);
  const resolvedBody = children(() => props.children);
  const resolvedFooter = children(() => props.footer);

  const hasBody = createMemo(() =>
    resolvedBody
      .toArray()
      .some((node) => node !== null && node !== undefined && node !== false && node !== ""),
  );
  const hasFooter = createMemo(() =>
    resolvedFooter
      .toArray()
      .some((node) => node !== null && node !== undefined && node !== false && node !== ""),
  );

  const itemKind = createMemo(() => props.item.kind);

  const safeUrl = createMemo(() =>
    safeMediaUrl(props.item.url, { allowDataImage: itemKind() === "image" }),
  );

  const safePoster = createMemo(() =>
    props.item.posterUrl
      ? safeMediaUrl(props.item.posterUrl, { allowDataImage: true })
      : null,
  );

  let videoEl: HTMLVideoElement | undefined;
  let videoPlayRequest = 0;
  const [videoPlaying, setVideoPlaying] = createSignal(false);

  const pauseCardVideo = (): void => {
    videoPlayRequest += 1;
    if (videoEl) {
      try {
        videoEl.pause();
      } catch {
        // Ignore pause errors in non-media environments.
      }
    }
    setVideoPlaying(false);
  };

  const toggleCardVideo = (): void => {
    if (!videoEl) return;
    if (videoPlaying()) {
      pauseCardVideo();
      return;
    }
    videoPlayRequest += 1;
    const request = videoPlayRequest;
    setVideoPlaying(true);
    try {
      const result = videoEl.play();
      if (result && typeof result.catch === "function") {
        result.catch(() => {
          if (request === videoPlayRequest) {
            setVideoPlaying(false);
          }
        });
      }
    } catch {
      if (request === videoPlayRequest) {
        setVideoPlaying(false);
      }
    }
  };

  let audioEl: HTMLAudioElement | undefined;
  let audioPlayRequest = 0;
  const [audioPlaying, setAudioPlaying] = createSignal(false);
  const [audioCurrentTime, setAudioCurrentTime] = createSignal(0);
  const [audioLoadedDuration, setAudioLoadedDuration] = createSignal(0);

  const pauseCardAudio = (): void => {
    audioPlayRequest += 1;
    if (audioEl) {
      try {
        audioEl.pause();
      } catch {
        // Ignore pause errors in non-media environments.
      }
    }
    setAudioPlaying(false);
  };

  const resetCardAudio = (): void => {
    pauseCardAudio();
    setAudioCurrentTime(0);
    setAudioLoadedDuration(0);
  };

  const toggleCardAudio = (): void => {
    if (!audioEl) return;
    if (audioPlaying()) {
      pauseCardAudio();
      return;
    }
    audioPlayRequest += 1;
    const request = audioPlayRequest;
    setAudioPlaying(true);
    try {
      const result = audioEl.play();
      if (result && typeof result.catch === "function") {
        result.catch(() => {
          if (request === audioPlayRequest) {
            setAudioPlaying(false);
          }
        });
      }
    } catch {
      if (request === audioPlayRequest) {
        setAudioPlaying(false);
      }
    }
  };

  createEffect(
    on(
      [itemKind, safeUrl],
      ([kind, url]) => {
        pauseCardVideo();
        if (kind !== "video" || !url) {
          videoEl = undefined;
        }
        resetCardAudio();
        if (kind !== "audio" || !url) {
          audioEl = undefined;
        }
      },
      { defer: true },
    ),
  );

  onCleanup(() => {
    pauseCardVideo();
    videoEl = undefined;
    pauseCardAudio();
    audioEl = undefined;
  });

  const metaPills = createMemo(() => normalizeMetaPills(props.item.meta));
  const sections = createMemo(() => props.sections ?? props.item.sections ?? []);
  const sectionRows = createKeyedRows(sections, (section) => section.title);

  const audioPeaks = createMemo(() =>
    props.item.kind === "audio"
      ? buildWaveformPeaks(
          `${props.item.id}|${props.item.url}`,
          props.item.peaks,
          PREVIEW_WAVEFORM_BARS,
        )
      : [],
  );

  const audioEffectiveDuration = createMemo(() => {
    const loaded = audioLoadedDuration();
    if (Number.isFinite(loaded) && loaded > 0) return loaded;
    const hint = props.item.durationSec;
    return hint !== undefined && Number.isFinite(hint) && hint > 0 ? hint : 0;
  });

  const audioProgressRatio = createMemo(() => {
    const dur = audioEffectiveDuration();
    return dur > 0 ? Math.min(1, Math.max(0, audioCurrentTime() / dur)) : 0;
  });

  const audioDurationLabel = createMemo(() => {
    const dur = audioEffectiveDuration();
    if (dur <= 0) return undefined;
    if (audioPlaying() || audioCurrentTime() > 0) {
      return `${formatMediaTime(audioCurrentTime())} / ${formatMediaTime(dur)}`;
    }
    return formatMediaTime(dur);
  });

  const renderAudioStage = (showPlayIndicator: boolean): JSX.Element => (
    <div class="relative flex h-full w-full flex-col items-center justify-center gap-3 bg-gradient-to-br from-muted/70 via-muted/40 to-primary/10 px-5 py-4">
      <div
        data-audio-waveform=""
        data-playing={audioPlaying() ? "true" : "false"}
        class="flex h-14 w-full items-center gap-[3px]"
        aria-hidden="true"
      >
        <For each={audioPeaks()}>
          {(amp, idx) => {
            const motion = waveformBarMotion(idx());
            const barPos = () => (idx() + 0.5) / PREVIEW_WAVEFORM_BARS;
            const isPlayed = () => audioProgressRatio() > 0 && barPos() <= audioProgressRatio();
            return (
              <span
                data-waveform-bar=""
                data-played={isPlayed() ? "true" : "false"}
                class={cn(
                  "block min-w-0 flex-1 origin-center rounded-full transition-colors duration-150",
                  audioPlaying() &&
                    "animate-[pelen-audio-wave_760ms_ease-in-out_infinite] motion-reduce:animate-none",
                  isPlayed()
                    ? "bg-primary"
                    : audioPlaying()
                      ? "bg-primary/35"
                      : "bg-primary/70 group-hover:bg-primary",
                )}
                style={{
                  height: `${Math.round(amp * 100)}%`,
                  "animation-duration": audioPlaying() ? `${motion.durationMs}ms` : undefined,
                  "animation-delay": audioPlaying() ? `${motion.delayMs}ms` : undefined,
                }}
              />
            );
          }}
        </For>
      </div>
      <Show when={showPlayIndicator}>
        <span
          aria-hidden="true"
          class={cn(
            "inline-flex size-9 items-center justify-center rounded-full shadow-xs transition-all duration-200",
            audioPlaying()
              ? "bg-primary text-primary-foreground shadow-sm"
              : "bg-background/90 text-foreground ring-1 ring-border/75 group-hover:scale-105 group-hover:bg-primary group-hover:text-primary-foreground group-hover:ring-primary/50",
          )}
        >
          <Show when={audioPlaying()} fallback={<IconPlay size={15} class="translate-x-0.5 fill-current" />}>
            <IconPause size={15} class="fill-current" />
          </Show>
        </span>
      </Show>
    </div>
  );

  const renderPreview = (): JSX.Element => (
    <Show
      when={safeUrl()}
      fallback={
        <div class="flex h-full w-full flex-col items-center justify-center gap-1.5 bg-muted/60 p-4 text-center text-xs text-muted-foreground">
          <IconAlert size={18} />
          <span>{t().unavailableMedia}</span>
        </div>
      }
    >
      {(validUrl) => (
        <>
          <Show when={props.item.kind === "image"}>
            <img
              src={validUrl()}
              alt={props.item.alt ?? props.item.title}
              loading="lazy"
              onError={(event) => props.onImageError?.(props.item, event)}
              class="h-full w-full object-cover transition-transform duration-300 group-hover:scale-[1.03]"
            />
          </Show>

          <Show when={props.item.kind === "video"}>
            <Show
              when={!props.onOpen}
              fallback={
                <div class="relative h-full w-full bg-black">
                  <video
                    src={validUrl()}
                    poster={safePoster() ?? undefined}
                    preload="metadata"
                    muted
                    playsinline
                    class="h-full w-full object-cover transition-transform duration-300 group-hover:scale-[1.02]"
                  />
                  <span
                    aria-hidden="true"
                    class="pointer-events-none absolute inset-0 flex items-center justify-center bg-black/20 transition-colors duration-200 group-hover:bg-black/30"
                  >
                    <span class="inline-flex size-11 items-center justify-center rounded-full bg-black/60 text-white ring-1 ring-white/25 backdrop-blur-md shadow-lg transition-transform duration-200 group-hover:scale-105 group-hover:bg-primary group-hover:text-primary-foreground">
                      <IconPlay size={18} class="translate-x-0.5 fill-current" />
                    </span>
                  </span>
                  <Show when={props.item.durationSec !== undefined}>
                    <span
                      aria-hidden="true"
                      class="pointer-events-none absolute bottom-2 right-2 rounded-md bg-black/75 px-1.5 py-0.5 font-mono text-[11px] font-medium text-white tabular-nums backdrop-blur-xs"
                    >
                      {formatMediaTime(props.item.durationSec ?? 0)}
                    </span>
                  </Show>
                </div>
              }
            >
              <div class="relative h-full w-full bg-black">
                <button
                  type="button"
                  aria-label={videoPlaying() ? t().pauseItem(props.item.title) : t().playItem(props.item.title)}
                  aria-pressed={videoPlaying()}
                  onClick={toggleCardVideo}
                  class="relative block h-full w-full cursor-pointer bg-black p-0 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
                >
                  <video
                    ref={(el) => {
                      videoEl = el;
                    }}
                    src={validUrl()}
                    poster={safePoster() ?? undefined}
                    preload="metadata"
                    muted
                    playsinline
                    onPlay={() => setVideoPlaying(true)}
                    onPause={() => setVideoPlaying(false)}
                    onEnded={() => setVideoPlaying(false)}
                    onError={() => setVideoPlaying(false)}
                    class="h-full w-full object-cover transition-transform duration-300 group-hover:scale-[1.02]"
                  />
                  <Show when={!videoPlaying()}>
                    <span
                      aria-hidden="true"
                      class="pointer-events-none absolute inset-0 flex items-center justify-center bg-black/20 transition-colors duration-200 group-hover:bg-black/30"
                    >
                      <span class="inline-flex size-11 items-center justify-center rounded-full bg-black/60 text-white ring-1 ring-white/25 backdrop-blur-md shadow-lg transition-transform duration-200 group-hover:scale-105 group-hover:bg-primary group-hover:text-primary-foreground">
                        <IconPlay size={18} class="translate-x-0.5 fill-current" />
                      </span>
                    </span>
                  </Show>
                </button>
                <Show when={props.item.durationSec !== undefined}>
                  <span
                    aria-hidden="true"
                    class="pointer-events-none absolute bottom-2 right-2 rounded-md bg-black/75 px-1.5 py-0.5 font-mono text-[11px] font-medium text-white tabular-nums backdrop-blur-xs"
                  >
                    {formatMediaTime(props.item.durationSec ?? 0)}
                  </span>
                </Show>
              </div>
            </Show>
          </Show>

          <Show when={props.item.kind === "audio"}>
            <Show
              when={!props.onOpen}
              fallback={renderAudioStage(false)}
            >
              <div class="relative h-full w-full">
                <button
                  type="button"
                  aria-label={audioPlaying() ? t().pauseItem(props.item.title) : t().playItem(props.item.title)}
                  aria-pressed={audioPlaying()}
                  onClick={toggleCardAudio}
                  class="relative block h-full w-full cursor-pointer p-0 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
                >
                  {renderAudioStage(true)}
                </button>
              </div>
            </Show>
          </Show>
        </>
      )}
    </Show>
  );

  return (
    <article
      data-kind={props.item.kind}
      data-selected={props.selected ? "true" : undefined}
      class={cn(
        "group relative flex flex-col rounded-xl border bg-card text-card-foreground shadow-xs transition-all duration-150 hover:shadow-sm",
        props.selected ? "border-primary ring-2 ring-primary/30" : "border-border/80 hover:border-border",
        props.class,
      )}
    >
      <div class="relative aspect-[4/3] w-full overflow-hidden rounded-t-[11px] bg-muted/40">
        <Show when={props.item.kind === "audio" ? safeUrl() : null}>
          {(validAudioUrl) => (
            <audio
              ref={(el) => {
                audioEl = el;
              }}
              src={validAudioUrl()}
              preload="metadata"
              onPlay={() => setAudioPlaying(true)}
              onPause={() => setAudioPlaying(false)}
              onEnded={() => setAudioPlaying(false)}
              onTimeUpdate={(e) => setAudioCurrentTime(e.currentTarget.currentTime)}
              onLoadedMetadata={(e) => {
                if (Number.isFinite(e.currentTarget.duration) && e.currentTarget.duration > 0) {
                  setAudioLoadedDuration(e.currentTarget.duration);
                }
              }}
              onDurationChange={(e) => {
                if (Number.isFinite(e.currentTarget.duration) && e.currentTarget.duration > 0) {
                  setAudioLoadedDuration(e.currentTarget.duration);
                }
              }}
              onError={() => setAudioPlaying(false)}
            />
          )}
        </Show>

        <Show
          when={props.onOpen}
          fallback={<div class="h-full w-full">{renderPreview()}</div>}
        >
          {(openHandler) => (
            <button
              type="button"
              aria-label={t().openItem(props.item.title)}
              onClick={() => openHandler()(props.item)}
              class="block h-full w-full cursor-pointer overflow-hidden p-0 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
            >
              {renderPreview()}
            </button>
          )}
        </Show>

        <Show when={props.item.kind === "audio" && safeUrl()}>
          <span
            aria-hidden="true"
            class="pointer-events-none absolute right-2.5 top-2.5 inline-flex size-7 items-center justify-center rounded-full bg-background/85 text-primary ring-1 ring-border/60 shadow-2xs backdrop-blur-xs"
          >
            <IconAudio size={13} />
          </span>
          <Show when={props.onOpen}>
            <button
              type="button"
              aria-label={audioPlaying() ? t().pauseItem(props.item.title) : t().playItem(props.item.title)}
              aria-pressed={audioPlaying()}
              onClick={(e) => {
                e.stopPropagation();
                toggleCardAudio();
              }}
              class={cn(
                "absolute bottom-2.5 left-2.5 z-10 inline-flex min-h-11 min-w-11 cursor-pointer items-center justify-center rounded-full shadow-xs transition-all duration-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring md:min-h-0 md:min-w-0 md:size-9",
                audioPlaying()
                  ? "bg-primary text-primary-foreground shadow-sm"
                  : "bg-background/90 text-foreground ring-1 ring-border/75 hover:scale-105 hover:bg-primary hover:text-primary-foreground hover:ring-primary/50",
              )}
            >
              <Show when={audioPlaying()} fallback={<IconPlay size={14} class="translate-x-0.5 fill-current" />}>
                <IconPause size={14} class="fill-current" />
              </Show>
            </button>
          </Show>
          <Show when={audioDurationLabel()}>
            {(label) => (
              <span
                aria-hidden="true"
                class="pointer-events-none absolute bottom-2.5 right-2.5 rounded-md bg-background/85 px-1.5 py-0.5 font-mono text-[11px] font-medium text-foreground tabular-nums shadow-2xs backdrop-blur-xs"
              >
                {label()}
              </span>
            )}
          </Show>
        </Show>

        <Show when={props.selectable}>
          <div
            onClick={(e) => e.stopPropagation()}
            class={cn(
              "absolute left-2.5 top-2.5 z-10 inline-flex size-7 items-center justify-center rounded-lg shadow-xs backdrop-blur-sm transition-colors",
              props.selected
                ? "bg-background/95 ring-1 ring-primary/40"
                : "bg-background/80 ring-1 ring-border/70 hover:bg-background/95",
            )}
          >
            <Checkbox
              hideLabel
              checked={props.selected ?? false}
              onChange={(next) => props.onSelectChange?.(next)}
              label={t().selectItem(props.item.title)}
            />
          </div>
        </Show>
      </div>

      <div class="flex flex-1 flex-col gap-2.5 p-3.5">
        <div class="flex items-start justify-between gap-2">
          <div class="min-w-0 flex-1">
            <h3 class="truncate text-sm font-semibold tracking-tight text-foreground">
              {props.item.title}
            </h3>
            <Show when={props.item.subtitle}>
              <p class="mt-0.5 truncate text-xs text-muted-foreground">{props.item.subtitle}</p>
            </Show>
          </div>
          <Show when={resolvedActions()}>
            <div
              onClick={(e) => e.stopPropagation()}
              class="flex shrink-0 items-center gap-1"
            >
              {resolvedActions()}
            </div>
          </Show>
        </div>

        <Show when={metaPills().length > 0}>
          <div class="flex flex-wrap items-center gap-1.5">
            <For each={metaPills()}>
              {(pill) => <Badge variant="secondary">{pill}</Badge>}
            </For>
          </div>
        </Show>

        <Show when={sectionRows.keys().length > 0}>
          <div class="flex flex-col gap-2.5">
            <For each={sectionRows.keys()}>
              {(key) => {
                const section = sectionRows.row(key);
                return <CardSectionBlock section={section()} />;
              }}
            </For>
          </div>
        </Show>

        <Show when={hasBody()}>
          <div onClick={(e) => e.stopPropagation()} class="border-t border-border/70 pt-2.5">
            {resolvedBody()}
          </div>
        </Show>
      </div>

      <Show when={hasFooter()}>
        <div
          onClick={(e) => e.stopPropagation()}
          class="flex items-center justify-between gap-2 rounded-b-[11px] border-t border-border/70 bg-muted/25 px-3.5 py-2.5"
        >
          {resolvedFooter()}
        </div>
      </Show>
    </article>
  );
}
