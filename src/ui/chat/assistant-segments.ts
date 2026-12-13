import { createSignal } from "solid-js";
import {
  safeMediaUrl,
  type CustomPart,
  type MediaPart,
  type ReasoningPart,
  type TextPart,
  type ToolPart,
  type UiMessagePart,
} from "../../chat/index.js";

export interface SafeImageMedia {
  url: string;
  alt: string;
  title?: string;
  meta?: Record<string, string | number>;
}

type GroupedImageMedia = SafeImageMedia & { readonly part: MediaPart };

export type GroupedAssistantSegment =
  | { type: "text"; readonly part: TextPart }
  | { type: "reasoning"; readonly part: ReasoningPart }
  | { type: "tool"; readonly part: ToolPart }
  | { readonly type: "custom"; readonly id: string; readonly part: CustomPart }
  | { type: "image-group"; readonly items: readonly GroupedImageMedia[] }
  | { type: "video"; part: MediaPart; src: string; poster?: string }
  | { type: "audio"; part: MediaPart; src: string };

interface StreamSegmentInternals<T extends TextPart | ReasoningPart> {
  type: T["type"];
  anchor: T;
  partIndex: number;
  setPart: (next: T) => void;
}

interface ToolSegmentInternals {
  type: "tool";
  anchor: ToolPart;
  toolId: string;
  setPart: (next: ToolPart) => void;
}

interface CustomSegmentInternals {
  type: "custom";
  anchor: CustomPart;
  setPart: (next: CustomPart) => void;
}

interface ImageGroupInternals {
  type: "image-group";
  anchor: MediaPart;
  itemsByPart: WeakMap<MediaPart, GroupedImageMedia>;
  lastItems: readonly GroupedImageMedia[];
  setItems: (next: readonly GroupedImageMedia[]) => void;
}

interface StaticMediaInternals {
  type: "video" | "audio";
  anchor: MediaPart;
}

type SegmentInternals =
  | StreamSegmentInternals<TextPart>
  | StreamSegmentInternals<ReasoningPart>
  | ToolSegmentInternals
  | CustomSegmentInternals
  | ImageGroupInternals
  | StaticMediaInternals;

const segmentInternals = new WeakMap<GroupedAssistantSegment, SegmentInternals>();

function toSafeMediaPart(part: MediaPart, safeUrl: string): MediaPart {
  const { poster, ...media } = part;
  const safePoster = poster === undefined
    ? null
    : safeMediaUrl(poster, { allowBlob: true, allowDataImage: true });
  return {
    ...media,
    url: safeUrl,
    ...(safePoster !== null ? { poster: safePoster } : {}),
  };
}

function toSafeImageMedia(part: MediaPart, safeUrl: string): GroupedImageMedia {
  return {
    part: toSafeMediaPart(part, safeUrl),
    url: safeUrl,
    alt: part.alt ?? part.title ?? "",
    ...(part.title !== undefined ? { title: part.title } : {}),
    ...(part.meta !== undefined ? { meta: part.meta } : {}),
  };
}

function sameItems(a: readonly SafeImageMedia[], b: readonly SafeImageMedia[]): boolean {
  if (a.length !== b.length) {
    return false;
  }
  for (let i = 0; i < a.length; i += 1) {
    if (a[i] !== b[i]) {
      return false;
    }
  }
  return true;
}

/**
 * Groups assistant message parts, coalescing contiguous safe image MediaParts into a gallery block.
 * Pass the previous segment list (e.g. from `createMemo((prev) => ...)`) to preserve wrapper object
 * identity across streaming updates so earlier media elements and open disclosures stay mounted.
 */
export function groupAssistantParts(
  parts: readonly UiMessagePart[],
  showToolDetails: boolean,
  previous?: readonly GroupedAssistantSegment[],
  hasToolRenderer?: (name: string) => boolean,
): GroupedAssistantSegment[] {
  const prevByPart = new Map<UiMessagePart, GroupedAssistantSegment>();
  const prevToolById = new Map<string, GroupedAssistantSegment>();
  const prevCustomById = new Map<string, GroupedAssistantSegment>();
  const prevStreamBySlot = new Map<string, GroupedAssistantSegment>();

  if (previous) {
    for (const seg of previous) {
      const meta = segmentInternals.get(seg);
      if (!meta) {
        continue;
      }
      prevByPart.set(meta.anchor, seg);
      if (meta.type === "tool") {
        prevToolById.set(meta.toolId, seg);
      } else if (seg.type === "custom") {
        prevCustomById.set(seg.id, seg);
      } else if (meta.type === "text" || meta.type === "reasoning") {
        prevStreamBySlot.set(`${meta.type}:${meta.partIndex}`, seg);
      }
    }
  }

  const used = new Set<GroupedAssistantSegment>();
  const claim = <T extends GroupedAssistantSegment["type"]>(
    candidate: GroupedAssistantSegment | undefined,
    expectedType: T,
  ): Extract<GroupedAssistantSegment, { type: T }> | undefined => {
    if (!candidate || candidate.type !== expectedType || used.has(candidate)) {
      return undefined;
    }
    used.add(candidate);
    return candidate as Extract<GroupedAssistantSegment, { type: T }>;
  };

  const segments: GroupedAssistantSegment[] = [];
  let pendingImages: { anchor: MediaPart; entries: Array<{ part: MediaPart; safeUrl: string }> } | null =
    null;

  const flushPendingImages = (): void => {
    if (!pendingImages) {
      return;
    }
    const { anchor, entries } = pendingImages;
    pendingImages = null;

    const existing = claim(prevByPart.get(anchor), "image-group");
    if (existing) {
      const meta = segmentInternals.get(existing);
      if (meta && meta.type === "image-group") {
        const nextItems = entries.map(({ part, safeUrl }) => {
          let cached = meta.itemsByPart.get(part);
          if (!cached) {
            cached = toSafeImageMedia(part, safeUrl);
            meta.itemsByPart.set(part, cached);
          }
          return cached;
        });
        if (!sameItems(meta.lastItems, nextItems)) {
          meta.lastItems = nextItems;
          meta.setItems(nextItems);
        }
        segments.push(existing);
        return;
      }
    }

    const itemsByPart = new WeakMap<MediaPart, GroupedImageMedia>();
    const initialItems = entries.map(({ part, safeUrl }) => {
      const item = toSafeImageMedia(part, safeUrl);
      itemsByPart.set(part, item);
      return item;
    });
    const [getItems, setItems] = createSignal<readonly GroupedImageMedia[]>(initialItems);
    const seg: GroupedAssistantSegment = {
      type: "image-group",
      get items() {
        return getItems();
      },
    };
    segmentInternals.set(seg, {
      type: "image-group",
      anchor,
      itemsByPart,
      lastItems: initialItems,
      setItems,
    });
    segments.push(seg);
  };

  const pushStreamSegment = <T extends TextPart | ReasoningPart>(
    part: T,
    partIndex: number,
  ): void => {
    flushPendingImages();
    const existing = claim(
      prevByPart.get(part) ?? prevStreamBySlot.get(`${part.type}:${partIndex}`),
      part.type,
    );
    if (existing) {
      const meta = segmentInternals.get(existing) as StreamSegmentInternals<T> | undefined;
      if (meta && meta.type === part.type) {
        meta.partIndex = partIndex;
        if (meta.anchor !== part) {
          meta.anchor = part;
          meta.setPart(part);
        }
        segments.push(existing);
        return;
      }
    }
    const [getPart, setPart] = createSignal<T>(part);
    const seg = (
      part.type === "text"
        ? {
            type: "text",
            get part() {
              return getPart() as TextPart;
            },
          }
        : {
            type: "reasoning",
            get part() {
              return getPart() as ReasoningPart;
            },
          }
    ) as GroupedAssistantSegment;
    segmentInternals.set(seg, {
      type: part.type,
      anchor: part,
      partIndex,
      setPart,
    } as SegmentInternals);
    segments.push(seg);
  };

  for (let partIndex = 0; partIndex < parts.length; partIndex += 1) {
    const part = parts[partIndex]!;
    if (part.type === "custom") {
      flushPendingImages();
      const existing = claim(prevCustomById.get(part.id), "custom");
      if (existing) {
        const meta = segmentInternals.get(existing);
        if (meta?.type === "custom") {
          if (meta.anchor !== part) {
            meta.anchor = part;
            meta.setPart(part);
          }
          segments.push(existing);
          continue;
        }
      }
      const [current, setPart] = createSignal(part);
      const reactivePart: CustomPart = {
        type: "custom",
        get id() {
          return current().id;
        },
        get kind() {
          return current().kind;
        },
        get data() {
          return current().data;
        },
      };
      const seg = { type: "custom", id: part.id, part: reactivePart } as const;
      segmentInternals.set(seg, { type: "custom", anchor: part, setPart });
      segments.push(seg);
      continue;
    }

    if (part.type === "tool") {
      if (!showToolDetails && !hasToolRenderer?.(part.name)) {
        continue;
      }
      flushPendingImages();
      const existing = claim(prevToolById.get(part.id), "tool");
      if (existing) {
        const meta = segmentInternals.get(existing);
        if (meta && meta.type === "tool") {
          if (meta.anchor !== part) {
            meta.anchor = part;
            meta.setPart(part);
          }
          segments.push(existing);
          continue;
        }
      }
      const [current, setPart] = createSignal(part);
      const reactivePart: ToolPart = {
        type: "tool",
        get id() {
          return current().id;
        },
        get name() {
          return current().name;
        },
        get args() {
          return current().args;
        },
        get status() {
          return current().status;
        },
        get summary() {
          return current().summary;
        },
        get result() {
          return current().result;
        },
        get activityLabel() {
          return current().activityLabel;
        },
      };
      const seg = { type: "tool", part: reactivePart } as const;
      segmentInternals.set(seg, { type: "tool", anchor: part, toolId: part.id, setPart });
      segments.push(seg);
      continue;
    }

    if (part.type === "text" || part.type === "reasoning") {
      pushStreamSegment(part, partIndex);
      continue;
    }

    if (part.type === "media") {
      if (part.kind === "image") {
        const safeUrl = safeMediaUrl(part.url, { allowBlob: true, allowDataImage: true });
        if (safeUrl === null) {
          continue;
        }
        if (pendingImages) {
          pendingImages.entries.push({ part, safeUrl });
        } else {
          pendingImages = { anchor: part, entries: [{ part, safeUrl }] };
        }
        continue;
      }
      if (part.kind === "video") {
        const safeUrl = safeMediaUrl(part.url, { allowBlob: true });
        if (safeUrl === null) {
          continue;
        }
        flushPendingImages();
        const existing = claim(prevByPart.get(part), "video");
        if (existing) {
          segments.push(existing);
          continue;
        }
        const media = toSafeMediaPart(part, safeUrl);
        const seg: GroupedAssistantSegment = {
          type: "video",
          part: media,
          src: safeUrl,
          ...(media.poster !== undefined ? { poster: media.poster } : {}),
        };
        segmentInternals.set(seg, { type: "video", anchor: part });
        segments.push(seg);
        continue;
      }
      if (part.kind === "audio") {
        const safeUrl = safeMediaUrl(part.url, { allowBlob: true });
        if (safeUrl === null) {
          continue;
        }
        flushPendingImages();
        const existing = claim(prevByPart.get(part), "audio");
        if (existing) {
          segments.push(existing);
          continue;
        }
        const seg: GroupedAssistantSegment = {
          type: "audio",
          part: toSafeMediaPart(part, safeUrl),
          src: safeUrl,
        };
        segmentInternals.set(seg, { type: "audio", anchor: part });
        segments.push(seg);
      }
    }
  }

  flushPendingImages();
  return segments;
}
