import { createMemo, createSignal, For, Match, Show, Switch, type JSX } from "solid-js";
import {
  safeMediaUrl,
  type ChatAttachmentRef,
  type MediaPart,
  type ReasoningPart,
  type TextPart,
  type ToolPart,
  type UiMessagePart,
} from "../../chat/index.js";
import { cn } from "../cn.js";
import { IconFile } from "../icons.js";
import { AudioPlayer } from "../media/audio-player.js";
import { ImageViewer, type ImageViewerItem } from "../media/image-viewer.js";
import { formatBytes } from "./attachment-strip.js";

export interface SafeImageMedia {
  url: string;
  alt: string;
  title?: string;
  meta?: Record<string, string | number>;
}

export type GroupedAssistantSegment =
  | { type: "text"; part: TextPart }
  | { type: "reasoning"; part: ReasoningPart }
  | { type: "tool"; part: ToolPart }
  | { type: "image-group"; items: SafeImageMedia[] }
  | { type: "video"; part: MediaPart; src: string; poster?: string }
  | { type: "audio"; part: MediaPart; src: string };

/** Groups assistant message parts, coalescing contiguous safe image MediaParts into a gallery block. */
export function groupAssistantParts(
  parts: readonly UiMessagePart[],
  showToolDetails: boolean,
): GroupedAssistantSegment[] {
  const segments: GroupedAssistantSegment[] = [];
  for (const part of parts) {
    if (part.type === "tool") {
      if (showToolDetails) {
        segments.push({ type: "tool", part });
      }
      continue;
    }
    if (part.type === "text") {
      segments.push({ type: "text", part });
      continue;
    }
    if (part.type === "reasoning") {
      segments.push({ type: "reasoning", part });
      continue;
    }
    if (part.type === "media") {
      if (part.kind === "image") {
        const safeUrl = safeMediaUrl(part.url, { allowBlob: true, allowDataImage: true });
        if (safeUrl === null) {
          continue;
        }
        const entry: SafeImageMedia = {
          url: safeUrl,
          alt: part.alt ?? part.title ?? "",
          ...(part.title !== undefined ? { title: part.title } : {}),
          ...(part.meta !== undefined ? { meta: part.meta } : {}),
        };
        const prev = segments[segments.length - 1];
        if (prev?.type === "image-group") {
          prev.items.push(entry);
        } else {
          segments.push({ type: "image-group", items: [entry] });
        }
        continue;
      }
      if (part.kind === "video") {
        const safeUrl = safeMediaUrl(part.url, { allowBlob: true });
        if (safeUrl === null) {
          continue;
        }
        const safePoster =
          part.poster !== undefined
            ? safeMediaUrl(part.poster, { allowBlob: true, allowDataImage: true }) ?? undefined
            : undefined;
        segments.push({
          type: "video",
          part,
          src: safeUrl,
          ...(safePoster !== undefined ? { poster: safePoster } : {}),
        });
        continue;
      }
      if (part.kind === "audio") {
        const safeUrl = safeMediaUrl(part.url, { allowBlob: true });
        if (safeUrl === null) {
          continue;
        }
        segments.push({ type: "audio", part, src: safeUrl });
      }
    }
  }
  return segments;
}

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
  | { kind: "image"; att: ChatAttachmentRef; src: string; imageIndex: number }
  | { kind: "video"; att: ChatAttachmentRef; src: string }
  | { kind: "audio"; att: ChatAttachmentRef; src: string }
  | { kind: "file"; att: ChatAttachmentRef };

/** Visual renderer for user message attachments (image thumbnails + lightbox, video, inline audio, file chips). */
export function UserAttachmentList(props: { attachments: readonly ChatAttachmentRef[] }): JSX.Element {
  const [viewerOpen, setViewerOpen] = createSignal(false);
  const [viewerIndex, setViewerIndex] = createSignal(0);

  const resolved = createMemo<{
    items: ResolvedUserAttachment[];
    viewerImages: ImageViewerItem[];
  }>(() => {
    const items: ResolvedUserAttachment[] = [];
    const viewerImages: ImageViewerItem[] = [];
    for (const att of props.attachments) {
      if (att.mimeType.startsWith("image/") && att.url) {
        const src = safeMediaUrl(att.url, { allowBlob: true, allowDataImage: true });
        if (src !== null) {
          const imageIndex = viewerImages.length;
          viewerImages.push({ url: src, alt: att.name, title: att.name });
          items.push({ kind: "image", att, src, imageIndex });
          continue;
        }
      } else if (att.mimeType.startsWith("video/") && att.url) {
        const src = safeMediaUrl(att.url, { allowBlob: true });
        if (src !== null) {
          items.push({ kind: "video", att, src });
          continue;
        }
      } else if (att.mimeType.startsWith("audio/") && att.url) {
        const src = safeMediaUrl(att.url, { allowBlob: true });
        if (src !== null) {
          items.push({ kind: "audio", att, src });
          continue;
        }
      }
      items.push({ kind: "file", att });
    }
    return { items, viewerImages };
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
                      class="min-w-[220px] bg-background/95 text-foreground"
                    />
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
