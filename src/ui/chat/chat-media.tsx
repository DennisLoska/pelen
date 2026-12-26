import { createEffect, createMemo, createSignal, For, Match, Show, Switch, type JSX } from "solid-js";
import { safeMediaUrl, type ChatAttachmentRef } from "../../chat/index.js";
import { cn } from "../cn.js";
import { usePelenUi } from "../i18n/index.js";
import { IconAlert, IconFile } from "../icons.js";
import { AudioPlayer } from "../media/audio-player.js";
import { ImageViewer, type ImageViewerItem } from "../media/image-viewer.js";
import { VideoPlayer } from "../media/video-player.js";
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
  const ui = usePelenUi();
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
            aria-label={(() => {
              const label = item.alt || item.title;
              return label ? ui.messages().chat.viewAttachment(label) : ui.messages().chat.viewImage;
            })()}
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

type ClassifiedAttachmentMedia =
  | { kind: "image"; src: string }
  | { kind: "video"; src: string }
  | { kind: "blob-video"; src: string }
  | { kind: "audio"; src: string }
  | { kind: "file" };

function mediaFailureKey(att: ChatAttachmentRef): string {
  return `${att.id}\0${att.url ?? ""}`;
}

function mediaViewerKey(failureKey: string, index: number): string {
  return `${failureKey}\0${index}`;
}

function isSameClassifiedMedia(
  prev: ClassifiedAttachmentMedia,
  next: ClassifiedAttachmentMedia,
): boolean {
  if (prev.kind !== next.kind) {
    return false;
  }
  if (prev.kind === "file" || next.kind === "file") {
    return true;
  }
  return prev.src === next.src;
}

function classifyAttachmentMedia(att: ChatAttachmentRef): ClassifiedAttachmentMedia {
  if (att.url) {
    if (att.mimeType.startsWith("image/")) {
      const src = safeMediaUrl(att.url, { allowBlob: true, allowDataImage: true });
      if (src !== null) {
        return { kind: "image", src };
      }
    } else if (att.mimeType.startsWith("video/")) {
      const src = safeMediaUrl(att.url, { allowBlob: true });
      if (src !== null && !src.includes("\\")) {
        return src.toLowerCase().startsWith("blob:")
          ? { kind: "blob-video", src }
          : { kind: "video", src };
      }
    } else if (att.mimeType.startsWith("audio/")) {
      const src = safeMediaUrl(att.url, { allowBlob: true });
      if (src !== null) {
        return { kind: "audio", src };
      }
    }
  }
  return { kind: "file" };
}

/** Visual renderer for user message attachments (image thumbnails + lightbox, VideoPlayer, inline AudioPlayer, file chips). */
export function UserAttachmentList(props: { attachments: readonly ChatAttachmentRef[] }): JSX.Element {
  const ui = usePelenUi();
  const t = () => ui.messages().chat;
  const [activeViewerKey, setActiveViewerKey] = createSignal<string | null>(null);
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

  const viewerState = createMemo<{
    images: ImageViewerItem[];
    keys: string[];
    indexByKey: ReadonlyMap<string, number>;
  }>(() => {
    const failed = failedKeys();
    const images: ImageViewerItem[] = [];
    const keys: string[] = [];
    const indexByKey = new Map<string, number>();
    for (
      let attachmentIndex = 0;
      attachmentIndex < props.attachments.length;
      attachmentIndex += 1
    ) {
      const att = props.attachments[attachmentIndex]!;
      const media = classifyAttachmentMedia(att);
      if (media.kind !== "image") {
        continue;
      }
      const failKey = mediaFailureKey(att);
      if (failed.has(failKey)) {
        continue;
      }
      const viewerKey = mediaViewerKey(failKey, attachmentIndex);
      const index = images.length;
      images.push({ url: media.src, alt: att.name, title: att.name });
      keys.push(viewerKey);
      indexByKey.set(viewerKey, index);
    }
    return { images, keys, indexByKey };
  });

  const viewerIndex = createMemo(() => {
    const key = activeViewerKey();
    if (key === null) {
      return -1;
    }
    return viewerState().indexByKey.get(key) ?? -1;
  });

  const viewerOpen = (): boolean => viewerIndex() >= 0;

  createEffect(() => {
    if (activeViewerKey() !== null && viewerIndex() === -1) {
      setActiveViewerKey(null);
    }
  });

  const openImage = (key: string): void => {
    if (viewerState().indexByKey.has(key)) {
      setActiveViewerKey(key);
    }
  };

  const handleViewerOpenChange = (open: boolean): void => {
    if (!open) {
      setActiveViewerKey(null);
    }
  };

  const handleViewerIndexChange = (nextIndex: number): void => {
    const nextKey = viewerState().keys[nextIndex];
    if (nextKey !== undefined) {
      setActiveViewerKey(nextKey);
    }
  };

  return (
    <>
      <ul class="mt-1.5 flex flex-wrap items-start gap-2" aria-label={t().attachments}>
        <For each={props.attachments}>
          {(att, index) => {
            const failureKey = createMemo(() => mediaFailureKey(att));
            const viewerKey = createMemo(() => mediaViewerKey(failureKey(), index()));
            const media = createMemo(
              () => classifyAttachmentMedia(att),
              undefined,
              { equals: isSameClassifiedMedia },
            );
            const isFailed = createMemo(
              () => media().kind !== "file" && failedKeys().has(failureKey()),
            );
            const size = createMemo(() => formatBytes(att.size));
            const imageSrc = () => {
              const current = media();
              return current.kind === "image" ? current.src : undefined;
            };
            const videoSrc = () => {
              const current = media();
              return current.kind === "video" ? current.src : undefined;
            };
            const blobVideoSrc = () => {
              const current = media();
              return current.kind === "blob-video" ? current.src : undefined;
            };
            const audioSrc = () => {
              const current = media();
              return current.kind === "audio" ? current.src : undefined;
            };

            return (
              <li class="max-w-full">
                <Show
                  when={!isFailed()}
                  fallback={
                    <span
                      role="status"
                      aria-label={`${att.name}: ${t().attachmentUnavailable}`}
                      class="inline-flex max-w-[260px] items-center gap-1.5 rounded-md border border-primary-foreground/25 bg-primary-foreground/15 px-2 py-1 text-xs"
                    >
                      <IconAlert size={12} class="shrink-0" />
                      <span class="truncate" title={att.name}>
                        {att.name}
                      </span>
                      <span class="shrink-0 opacity-85">{t().attachmentUnavailable}</span>
                    </span>
                  }
                >
                  <Switch>
                    <Match when={imageSrc()}>
                      {(src) => (
                        <button
                          type="button"
                          aria-label={t().viewAttachment(att.name)}
                          onClick={() => openImage(viewerKey())}
                          class="block cursor-zoom-in overflow-hidden rounded-lg border border-primary-foreground/20 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                        >
                          <img
                            src={src()}
                            alt={att.name}
                            onError={() => markFailed(failureKey())}
                            class="h-24 w-24 object-cover"
                          />
                        </button>
                      )}
                    </Match>
                    <Match when={videoSrc()}>
                      {(src) => (
                        <VideoPlayer
                          src={src()}
                          title={att.name}
                          onError={() => markFailed(failureKey())}
                          class="w-full max-w-sm [&_video]:max-h-48"
                        />
                      )}
                    </Match>
                    <Match when={blobVideoSrc()}>
                      {(src) => (
                        <video
                          src={src()}
                          controls
                          playsinline
                          preload="metadata"
                          aria-label={att.name}
                          onError={() => markFailed(failureKey())}
                          class="max-h-48 max-w-full rounded-lg bg-black/20"
                        />
                      )}
                    </Match>
                    <Match when={audioSrc()}>
                      {(src) => (
                        <AudioPlayer
                          src={src()}
                          variant="inline"
                          title={att.name}
                          onError={() => markFailed(failureKey())}
                          class="min-w-[220px] bg-background/95 text-foreground"
                        />
                      )}
                    </Match>
                    <Match when={media().kind === "file"}>
                      <span class="inline-flex max-w-[220px] items-center gap-1.5 rounded-md bg-primary-foreground/15 px-2 py-1 text-xs">
                        <IconFile size={12} class="shrink-0" />
                        <span class="truncate" title={att.name}>
                          {att.name}
                        </span>
                        <Show when={size()}>
                          {(formatted) => (
                            <span class="shrink-0 opacity-75 tabular-nums">{formatted()}</span>
                          )}
                        </Show>
                      </span>
                    </Match>
                  </Switch>
                </Show>
              </li>
            );
          }}
        </For>
      </ul>
      <Show when={viewerState().images.length > 0}>
        <ImageViewer
          open={viewerOpen()}
          onOpenChange={handleViewerOpenChange}
          images={viewerState().images}
          index={viewerIndex() >= 0 ? viewerIndex() : 0}
          onIndexChange={handleViewerIndexChange}
        />
      </Show>
    </>
  );
}
