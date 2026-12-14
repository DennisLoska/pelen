import { createEffect, createMemo, createSignal, For, Match, Show, Switch, type JSX } from "solid-js";
import { safeMediaUrl, type ChatAttachmentRef } from "../../chat/index.js";
import { cn } from "../cn.js";
import { IconAlert, IconFile } from "../icons.js";
import { AudioPlayer } from "../media/audio-player.js";
import { ImageViewer, type ImageViewerItem } from "../media/image-viewer.js";
import {
  groupAssistantParts,
  type GroupedAssistantSegment,
  type SafeImageMedia,
} from "./assistant-segments.js";
import { formatBytes } from "./attachment-strip.js";

export { groupAssistantParts, type GroupedAssistantSegment, type SafeImageMedia };

/** Renders a grouped gallery of 1, 2, or 3+ assistant images with lightbox callback. */
export function AssistantImageGallery(props: {
  items: readonly SafeImageMedia[];
  onOpen: (images: readonly ImageViewerItem[], index: number) => void;
}): JSX.Element {
  const viewerItems = createMemo<ImageViewerItem[]>(() =>
    props.items.map((item) => ({
      url: item.url,
      alt: item.alt,
      ...(item.title !== undefined ? { title: item.title } : {}),
      ...(item.meta !== undefined ? { meta: item.meta } : {}),
    })),
  );

  const gridClass = (): string => {
    const count = props.items.length;
    if (count === 1) {
      return "max-w-md";
    }
    if (count === 2) {
      return "grid grid-cols-2 gap-2";
    }
    return "grid grid-cols-2 gap-2 sm:grid-cols-3";
  };

  return (
    <div class={gridClass()}>
      <For each={props.items}>
        {(item, index) => (
          <button
            type="button"
            aria-label={item.alt || item.title ? `View ${item.alt || item.title}` : "View image"}
            onClick={() => props.onOpen(viewerItems(), index())}
            class="group/img relative block w-full cursor-zoom-in overflow-hidden rounded-lg border border-border bg-muted/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <img
              src={item.url}
              alt={item.alt}
              loading="lazy"
              class={cn(
                "block w-full object-cover transition-transform duration-150 group-hover/img:scale-[1.02]",
                props.items.length === 1 ? "max-h-80 object-contain" : "aspect-square",
              )}
            />
          </button>
        )}
      </For>
    </div>
  );
}

type ResolvedUserAttachment =
  | { kind: "image"; att: ChatAttachmentRef; src: string; imageIndex: number; failureKey: string }
  | { kind: "video"; att: ChatAttachmentRef; src: string; failureKey: string }
  | { kind: "audio"; att: ChatAttachmentRef; src: string; failureKey: string }
  | { kind: "unavailable"; att: ChatAttachmentRef }
  | { kind: "file"; att: ChatAttachmentRef };

function mediaFailureKey(att: ChatAttachmentRef): string {
  return `${att.id}\0${att.url ?? ""}`;
}

/** Visual renderer for user message attachments (image thumbnails + lightbox, video, inline audio, file chips). */
export function UserAttachmentList(props: { attachments: readonly ChatAttachmentRef[] }): JSX.Element {
  const [viewerOpen, setViewerOpen] = createSignal(false);
  const [viewerIndex, setViewerIndex] = createSignal(0);
  const [failedKeys, setFailedKeys] = createSignal<ReadonlySet<string>>(new Set());

  createEffect(() => {
    const activeKeys = new Set(props.attachments.map((att) => mediaFailureKey(att)));
    setFailedKeys((prev) => {
      if (prev.size === 0) {
        return prev;
      }
      let changed = false;
      const next = new Set<string>();
      for (const key of prev) {
        if (activeKeys.has(key)) {
          next.add(key);
        } else {
          changed = true;
        }
      }
      return changed ? next : prev;
    });
  });

  const markFailed = (key: string): void => {
    setFailedKeys((prev) => {
      if (prev.has(key)) {
        return prev;
      }
      const next = new Set(prev);
      next.add(key);
      return next;
    });
  };

  const resolved = createMemo<{
    items: ResolvedUserAttachment[];
    viewerImages: ImageViewerItem[];
  }>(() => {
    const failed = failedKeys();
    const items: ResolvedUserAttachment[] = [];
    const viewerImages: ImageViewerItem[] = [];
    for (const att of props.attachments) {
      const failureKey = mediaFailureKey(att);
      if (att.mimeType.startsWith("image/") && att.url) {
        const src = safeMediaUrl(att.url, { allowBlob: true, allowDataImage: true });
        if (src !== null) {
          if (failed.has(failureKey)) {
            items.push({ kind: "unavailable", att });
            continue;
          }
          const imageIndex = viewerImages.length;
          viewerImages.push({ url: src, alt: att.name, title: att.name });
          items.push({ kind: "image", att, src, imageIndex, failureKey });
          continue;
        }
      } else if (att.mimeType.startsWith("video/") && att.url) {
        const src = safeMediaUrl(att.url, { allowBlob: true });
        if (src !== null) {
          if (failed.has(failureKey)) {
            items.push({ kind: "unavailable", att });
            continue;
          }
          items.push({ kind: "video", att, src, failureKey });
          continue;
        }
      } else if (att.mimeType.startsWith("audio/") && att.url) {
        const src = safeMediaUrl(att.url, { allowBlob: true });
        if (src !== null) {
          if (failed.has(failureKey)) {
            items.push({ kind: "unavailable", att });
            continue;
          }
          items.push({ kind: "audio", att, src, failureKey });
          continue;
        }
      }
      items.push({ kind: "file", att });
    }
    return { items, viewerImages };
  });

  createEffect(() => {
    const count = resolved().viewerImages.length;
    if (count === 0) {
      setViewerOpen(false);
      setViewerIndex(0);
    } else if (viewerIndex() >= count) {
      setViewerIndex(count - 1);
    }
  });

  const openImage = (index: number): void => {
    setViewerIndex(index);
    setViewerOpen(true);
  };

  return (
    <>
      <ul class="mt-1.5 flex flex-wrap items-start gap-2" aria-label="Attachments">
        <For each={resolved().items}>
          {(entry) => (
            <li class="max-w-full">
              <Switch>
                <Match when={entry.kind === "image" ? entry : undefined}>
                  {(img) => (
                    <button
                      type="button"
                      aria-label={`View ${img().att.name}`}
                      onClick={() => openImage(img().imageIndex)}
                      class="block cursor-zoom-in overflow-hidden rounded-lg border border-primary-foreground/20 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                    >
                      <img
                        src={img().src}
                        alt={img().att.name}
                        onError={() => markFailed(img().failureKey)}
                        class="h-24 w-24 object-cover"
                      />
                    </button>
                  )}
                </Match>
                <Match when={entry.kind === "video" ? entry : undefined}>
                  {(vid) => (
                    <video
                      src={vid().src}
                      controls
                      playsinline
                      preload="metadata"
                      aria-label={vid().att.name}
                      onError={() => markFailed(vid().failureKey)}
                      class="max-h-48 max-w-full rounded-lg bg-black/20"
                    />
                  )}
                </Match>
                <Match when={entry.kind === "audio" ? entry : undefined}>
                  {(aud) => (
                    <AudioPlayer
                      src={aud().src}
                      variant="inline"
                      title={aud().att.name}
                      onError={() => markFailed(aud().failureKey)}
                      class="min-w-[220px] bg-background/95 text-foreground"
                    />
                  )}
                </Match>
                <Match when={entry.kind === "unavailable" ? entry : undefined}>
                  {(item) => (
                    <span
                      role="status"
                      aria-label={`${item().att.name}: Attachment unavailable`}
                      class="inline-flex max-w-[260px] items-center gap-1.5 rounded-md border border-primary-foreground/25 bg-primary-foreground/15 px-2 py-1 text-xs"
                    >
                      <IconAlert size={12} class="shrink-0" />
                      <span class="truncate" title={item().att.name}>
                        {item().att.name}
                      </span>
                      <span class="shrink-0 opacity-85">Attachment unavailable</span>
                    </span>
                  )}
                </Match>
                <Match when={entry.kind === "file" ? entry : undefined}>
                  {(file) => {
                    const size = (): string => formatBytes(file().att.size);
                    return (
                      <span class="inline-flex max-w-[220px] items-center gap-1.5 rounded-md bg-primary-foreground/15 px-2 py-1 text-xs">
                        <IconFile size={12} class="shrink-0" />
                        <span class="truncate" title={file().att.name}>
                          {file().att.name}
                        </span>
                        <Show when={size()}>
                          {(formatted) => <span class="shrink-0 opacity-75 tabular-nums">{formatted()}</span>}
                        </Show>
                      </span>
                    );
                  }}
                </Match>
              </Switch>
            </li>
          )}
        </For>
      </ul>
      <Show when={resolved().viewerImages.length > 0}>
        <ImageViewer
          open={viewerOpen()}
          onOpenChange={setViewerOpen}
          images={resolved().viewerImages}
          index={viewerIndex()}
          onIndexChange={setViewerIndex}
        />
      </Show>
    </>
  );
}
