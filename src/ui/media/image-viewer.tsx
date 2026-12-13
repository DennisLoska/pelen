import { Dialog as KobalteDialog } from "@kobalte/core/dialog";
import {
  createEffect,
  createMemo,
  createSignal,
  For,
  on,
  onCleanup,
  Show,
  type JSX,
} from "solid-js";
import { safeMediaUrl } from "../../chat/index.js";
import { cn } from "../cn.js";
import {
  IconChevronLeft,
  IconChevronRight,
  IconDownload,
  IconX,
  IconZoomIn,
  IconZoomOut,
} from "../icons.js";
import { Badge } from "../primitives/badge.js";
import { IconButton } from "../primitives/icon-button.js";
import { normalizeMetaPills } from "./media-utils.js";

/** Single image descriptor consumed by {@link ImageViewer}. */
export interface ImageViewerItem {
  /** Image URL validated with {@link safeMediaUrl}. */
  url: string;
  /** Accessible alt text for the image. */
  alt?: string;
  /** Optional image title shown in the viewer header. */
  title?: string;
  /** Optional caption shown in the viewer footer bar. */
  caption?: string;
  /** Optional download filename for the download anchor. */
  downloadName?: string;
  /** Optional metadata pills rendered in the footer bar. */
  meta?: readonly string[] | Readonly<Record<string, string | number>>;
}

/** Props for {@link ImageViewer}. */
export interface ImageViewerProps {
  /** Controlled open state of the lightbox dialog. */
  open: boolean;
  /** Called when the lightbox opens or closes. */
  onOpenChange: (open: boolean) => void;
  /** Images to browse inside the lightbox. Unsafe URLs are filtered out automatically. */
  images: readonly ImageViewerItem[];
  /** Controlled active image index. */
  index?: number;
  /** Called when the active image index changes. */
  onIndexChange?: (index: number) => void;
  /** Initial active image index in uncontrolled mode. @default 0 */
  initialIndex?: number;
  /** Additional classes merged onto the dialog content surface. */
  class?: string;
}

interface SafeImageEntry {
  item: ImageViewerItem;
  safeUrl: string;
}

function clampIndex(raw: number, length: number): number {
  if (length <= 0 || !Number.isFinite(raw)) {
    return 0;
  }
  return Math.min(Math.max(0, Math.trunc(raw)), length - 1);
}

/**
 * Accessible modal image lightbox with keyboard navigation, 1x/2x zoom, and safe URL filtering.
 *
 * @example
 * ```tsx
 * import { createSignal } from "solid-js";
 * import { Button, ImageViewer } from "@pelen/kit/ui";
 *
 * export function LightboxDemo() {
 *   const [open, setOpen] = createSignal(false);
 *   return (
 *     <>
 *       <Button variant="outline" onClick={() => setOpen(true)}>Open viewer</Button>
 *       <ImageViewer
 *         open={open()}
 *         onOpenChange={setOpen}
 *         images={[
 *           { url: "https://example.com/images/render-01.png", title: "Key frame 01", meta: ["16:9", "PNG"] },
 *           { url: "https://example.com/images/render-02.png", title: "Key frame 02" },
 *         ]}
 *       />
 *     </>
 *   );
 * }
 * ```
 */
export function ImageViewer(props: ImageViewerProps): JSX.Element {
  const [internalIndex, setInternalIndex] = createSignal(props.initialIndex ?? 0);
  const [zoomed, setZoomed] = createSignal(false);

  const safeImages = createMemo<readonly SafeImageEntry[]>(() => {
    const out: SafeImageEntry[] = [];
    for (const item of props.images) {
      const safeUrl = safeMediaUrl(item.url, { allowDataImage: true });
      if (safeUrl !== null) {
        out.push({ item, safeUrl });
      }
    }
    return out;
  });

  const activeIndex = createMemo(() =>
    clampIndex(props.index ?? internalIndex(), safeImages().length),
  );

  const current = createMemo<SafeImageEntry | undefined>(() => safeImages()[activeIndex()]);

  const metaPills = createMemo(() => normalizeMetaPills(current()?.item.meta));

  createEffect(() => {
    const len = safeImages().length;
    setInternalIndex((prev) => clampIndex(prev, len));
  });

  createEffect(
    on(
      () => props.open,
      (isOpen, prevOpen) => {
        if (!isOpen) {
          setZoomed(false);
          return;
        }
        if (prevOpen === false && props.index === undefined) {
          setInternalIndex(clampIndex(props.initialIndex ?? 0, safeImages().length));
        }
      },
    ),
  );

  createEffect(
    on(
      activeIndex,
      () => {
        setZoomed(false);
      },
      { defer: true },
    ),
  );

  const updateIndex = (next: number): void => {
    const clamped = clampIndex(next, safeImages().length);
    if (props.index === undefined) {
      setInternalIndex(clamped);
    }
    props.onIndexChange?.(clamped);
  };

  const goPrev = (): void => {
    const len = safeImages().length;
    if (len <= 1) {
      return;
    }
    updateIndex((activeIndex() - 1 + len) % len);
  };

  const goNext = (): void => {
    const len = safeImages().length;
    if (len <= 1) {
      return;
    }
    updateIndex((activeIndex() + 1) % len);
  };

  createEffect(() => {
    if (!props.open || typeof window === "undefined") {
      return;
    }
    const onKeyDown = (event: KeyboardEvent): void => {
      if (
        event.defaultPrevented ||
        event.altKey ||
        event.ctrlKey ||
        event.metaKey ||
        event.shiftKey ||
        safeImages().length <= 1
      ) {
        return;
      }
      if (event.key === "ArrowRight") {
        event.preventDefault();
        goNext();
      } else if (event.key === "ArrowLeft") {
        event.preventDefault();
        goPrev();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    onCleanup(() => {
      window.removeEventListener("keydown", onKeyDown);
    });
  });

  const resolveImageLabel = (item: ImageViewerItem | undefined, fallback: string): string => {
    const title = item?.title?.trim();
    if (title) return title;
    const alt = item?.alt?.trim();
    if (alt) return alt;
    return fallback;
  };

  const headingTitle = createMemo(() => resolveImageLabel(current()?.item, "Image viewer"));

  return (
    <KobalteDialog open={props.open} onOpenChange={props.onOpenChange} modal>
      <KobalteDialog.Portal>
        <KobalteDialog.Overlay class="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm data-[expanded]:animate-[pelen-fade-in_150ms_ease-out] data-[closed]:animate-[pelen-fade-out_120ms_ease-in_forwards]" />
        <KobalteDialog.Content
          class={cn(
            "fixed inset-4 z-50 mx-auto flex max-w-5xl flex-col overflow-hidden rounded-xl border border-border bg-popover text-popover-foreground shadow-2xl focus:outline-none sm:inset-8",
            props.class,
          )}
        >
          <div class="flex items-center justify-between gap-3 border-b border-border px-4 py-2.5">
            <div class="flex min-w-0 items-center gap-2.5">
              <KobalteDialog.Title class="truncate text-sm font-semibold text-foreground">
                {headingTitle()}
              </KobalteDialog.Title>
              <Show when={safeImages().length > 0}>
                <span class="shrink-0 rounded-full bg-secondary px-2 py-0.5 font-mono text-xs text-secondary-foreground tabular-nums">
                  {`${activeIndex() + 1} / ${safeImages().length}`}
                </span>
              </Show>
            </div>

            <div class="flex shrink-0 items-center gap-1">
              <Show when={current()}>
                {(entry) => (
                  <>
                    <IconButton
                      type="button"
                      variant="ghost"
                      size="sm"
                      label={zoomed() ? "Zoom out" : "Zoom in"}
                      onClick={() => setZoomed((z) => !z)}
                    >
                      <Show when={zoomed()} fallback={<IconZoomIn size={16} />}>
                        <IconZoomOut size={16} />
                      </Show>
                    </IconButton>
                    <a
                      href={entry().safeUrl}
                      download={entry().item.downloadName ?? ""}
                      aria-label={`Download ${resolveImageLabel(entry().item, "image")}`}
                      class="inline-flex size-8 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-accent hover:text-accent-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                    >
                      <IconDownload size={16} />
                    </a>
                  </>
                )}
              </Show>
              <KobalteDialog.CloseButton
                as={IconButton}
                variant="ghost"
                size="sm"
                label="Close image viewer"
              >
                <IconX size={16} />
              </KobalteDialog.CloseButton>
            </div>
          </div>

          <div class="relative flex min-h-0 flex-1 bg-background/60">
            <div class="flex min-h-0 flex-1 overflow-auto p-4">
              <Show
                when={current()}
                fallback={
                  <p class="m-auto text-sm text-muted-foreground">
                    No displayable images available.
                  </p>
                }
              >
                {(entry) => (
                  <img
                    src={entry().safeUrl}
                    alt={entry().item.alt ?? entry().item.title ?? ""}
                    data-zoom={zoomed() ? "2" : "1"}
                    data-zoomed={zoomed() ? "true" : "false"}
                    onClick={() => setZoomed((z) => !z)}
                    style={zoomed() ? { width: "200%", height: "auto" } : undefined}
                    class={cn(
                      "m-auto rounded-md object-contain",
                      zoomed()
                        ? "max-h-none max-w-none shrink-0 cursor-zoom-out"
                        : "max-h-full max-w-full cursor-zoom-in",
                    )}
                  />
                )}
              </Show>
            </div>

            <Show when={safeImages().length > 1}>
              <IconButton
                type="button"
                variant="secondary"
                size="sm"
                label="Previous image"
                onClick={goPrev}
                class="absolute left-3 top-1/2 z-10 -translate-y-1/2 rounded-full shadow-md"
              >
                <IconChevronLeft size={18} />
              </IconButton>
              <IconButton
                type="button"
                variant="secondary"
                size="sm"
                label="Next image"
                onClick={goNext}
                class="absolute right-3 top-1/2 z-10 -translate-y-1/2 rounded-full shadow-md"
              >
                <IconChevronRight size={18} />
              </IconButton>
            </Show>
          </div>

          <Show when={current()?.item.caption || metaPills().length > 0}>
            <div class="flex flex-wrap items-center justify-between gap-2 border-t border-border px-4 py-2.5">
              <Show when={current()?.item.caption}>
                {(caption) => <p class="text-sm text-foreground">{caption()}</p>}
              </Show>
              <Show when={metaPills().length > 0}>
                <div class="flex flex-wrap items-center gap-1.5">
                  <For each={metaPills()}>
                    {(pill) => <Badge variant="secondary">{pill}</Badge>}
                  </For>
                </div>
              </Show>
            </div>
          </Show>
        </KobalteDialog.Content>
      </KobalteDialog.Portal>
    </KobalteDialog>
  );
}
