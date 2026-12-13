import { children, createMemo, For, Show, type JSX } from "solid-js";
import { safeMediaUrl } from "../../chat/index.js";
import { cn } from "../cn.js";
import { IconAlert, IconAudio, IconPlay } from "../icons.js";
import { Badge } from "../primitives/badge.js";
import { Checkbox } from "../primitives/checkbox.js";
import { buildWaveformPeaks, formatMediaTime, normalizeMetaPills } from "./media-utils.js";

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
  /** Optional action controls rendered in the card footer (evaluated once). */
  actions?: JSX.Element;
  /** Additional classes merged onto the outer card container. */
  class?: string;
}

const PREVIEW_WAVEFORM_BARS = 24;

/**
 * 4:3 asset preview card supporting image, video, and audio items with safe URL validation.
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
  const resolvedActions = children(() => props.actions);

  const safeUrl = createMemo(() =>
    safeMediaUrl(props.item.url, { allowDataImage: props.item.kind === "image" }),
  );

  const safePoster = createMemo(() =>
    props.item.posterUrl
      ? safeMediaUrl(props.item.posterUrl, { allowDataImage: true })
      : null,
  );

  const metaPills = createMemo(() => normalizeMetaPills(props.item.meta));

  const audioPeaks = createMemo(() =>
    props.item.kind === "audio"
      ? buildWaveformPeaks(
          `${props.item.id}|${props.item.url}`,
          props.item.peaks,
          PREVIEW_WAVEFORM_BARS,
        )
      : [],
  );

  const renderPreview = (): JSX.Element => (
    <Show
      when={safeUrl()}
      fallback={
        <div class="flex h-full w-full flex-col items-center justify-center gap-1.5 bg-muted/60 p-4 text-center text-xs text-muted-foreground">
          <IconAlert size={18} />
          <span>Unavailable media</span>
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
              class="h-full w-full object-cover transition-transform duration-200 group-hover:scale-[1.02]"
            />
          </Show>

          <Show when={props.item.kind === "video"}>
            <div class="relative h-full w-full bg-muted">
              <video
                src={validUrl()}
                poster={safePoster() ?? undefined}
                preload="metadata"
                muted
                playsinline
                class="h-full w-full object-cover"
              />
              <span
                aria-hidden="true"
                class="pointer-events-none absolute inset-0 flex items-center justify-center bg-black/20"
              >
                <span class="inline-flex size-10 items-center justify-center rounded-full bg-background/90 text-foreground shadow-md">
                  <IconPlay size={18} />
                </span>
              </span>
              <Show when={props.item.durationSec !== undefined}>
                <span class="pointer-events-none absolute bottom-2 right-2 rounded bg-background/85 px-1.5 py-0.5 font-mono text-[11px] font-medium text-foreground tabular-nums">
                  {formatMediaTime(props.item.durationSec ?? 0)}
                </span>
              </Show>
            </div>
          </Show>

          <Show when={props.item.kind === "audio"}>
            <div class="relative flex h-full w-full flex-col items-center justify-center gap-3 bg-muted/50 px-5 py-4">
              <div class="flex h-12 w-full items-center gap-1" aria-hidden="true">
                <For each={audioPeaks()}>
                  {(amp) => (
                    <span
                      class="flex-1 rounded-full bg-primary/70"
                      style={{ height: `${Math.round(amp * 100)}%` }}
                    />
                  )}
                </For>
              </div>
              <div class="flex items-center gap-2 text-xs text-muted-foreground">
                <IconAudio size={14} />
                <Show when={props.item.durationSec !== undefined}>
                  <span class="rounded bg-background/80 px-1.5 py-0.5 font-mono text-[11px] font-medium text-foreground tabular-nums">
                    {formatMediaTime(props.item.durationSec ?? 0)}
                  </span>
                </Show>
              </div>
            </div>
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
        "group relative flex flex-col overflow-hidden rounded-xl border bg-card text-card-foreground shadow-xs transition-colors",
        props.selected ? "border-primary ring-1 ring-primary" : "border-border",
        props.class,
      )}
    >
      <div class="relative aspect-[4/3] w-full overflow-hidden bg-muted/40">
        <Show
          when={props.onOpen}
          fallback={<div class="h-full w-full">{renderPreview()}</div>}
        >
          {(openHandler) => (
            <button
              type="button"
              aria-label={`Open ${props.item.title}`}
              onClick={() => openHandler()(props.item)}
              class="block h-full w-full cursor-pointer overflow-hidden p-0 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
            >
              {renderPreview()}
            </button>
          )}
        </Show>

        <Show when={props.selectable}>
          <div class="absolute left-2.5 top-2.5 z-10 rounded-md bg-background/85 p-1 shadow-xs backdrop-blur-xs">
            <Checkbox
              checked={props.selected ?? false}
              onChange={(next) => props.onSelectChange?.(next)}
              label={<span class="sr-only">{`Select ${props.item.title}`}</span>}
            />
          </div>
        </Show>
      </div>

      <div class="flex flex-1 flex-col gap-2 p-3">
        <div class="flex items-start justify-between gap-2">
          <h3 class="truncate text-sm font-medium text-foreground">{props.item.title}</h3>
          <Show when={resolvedActions()}>
            <div class="flex shrink-0 items-center gap-1">{resolvedActions()}</div>
          </Show>
        </div>

        <Show when={metaPills().length > 0}>
          <div class="flex flex-wrap items-center gap-1.5">
            <For each={metaPills()}>
              {(pill) => <Badge variant="secondary">{pill}</Badge>}
            </For>
          </div>
        </Show>
      </div>
    </article>
  );
}
