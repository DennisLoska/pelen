import { children, createMemo, createSignal, For, Show, type JSX } from "solid-js";
import { safeMediaUrl } from "../../chat/index.js";
import { cn } from "../cn.js";
import { EmptyState } from "../primitives/empty-state.js";
import { ImageViewer, type ImageViewerItem } from "./image-viewer.js";
import { MediaCard, type MediaCardItem } from "./media-card.js";

/** Props for {@link AssetGrid}. */
export interface AssetGridProps {
  /** Media items rendered in the responsive grid. */
  items: readonly MediaCardItem[];
  /** Controlled set of selected item IDs. */
  selectedIds?: ReadonlySet<string>;
  /** Called with an item ID when its selection checkbox toggles; enables selection checkboxes. */
  onToggleSelect?: (id: string) => void;
  /** Called when a card preview is opened. */
  onItemOpen?: (item: MediaCardItem, index: number) => void;
  /** Optional renderer for per-card action controls. */
  renderActions?: (item: MediaCardItem) => JSX.Element;
  /** Optional empty state content rendered when `items` is empty (evaluated once). */
  emptyState?: JSX.Element;
  /** Opens built-in {@link ImageViewer} when an image card is clicked. @default true */
  lightbox?: boolean;
  /** Additional classes merged onto the grid container. */
  class?: string;
}

interface LightboxEntry {
  sourceIndex: number;
  image: ImageViewerItem;
}

/** Responsive media asset grid with multi-select support and an optional built-in image lightbox. */
export function AssetGrid(props: AssetGridProps): JSX.Element {
  const resolvedEmptyState = children(() => props.emptyState);
  const [lightboxOpen, setLightboxOpen] = createSignal(false);
  const [lightboxIndex, setLightboxIndex] = createSignal(0);

  const lightboxEnabled = createMemo(() => props.lightbox !== false);
  const selectable = createMemo(() => props.onToggleSelect !== undefined);

  const lightboxEntries = createMemo<readonly LightboxEntry[]>(() => {
    if (!lightboxEnabled()) {
      return [];
    }
    const entries: LightboxEntry[] = [];
    for (let i = 0; i < props.items.length; i += 1) {
      const item = props.items[i]!;
      if (item.kind !== "image") {
        continue;
      }
      if (safeMediaUrl(item.url, { allowDataImage: true }) === null) {
        continue;
      }
      entries.push({
        sourceIndex: i,
        image: {
          url: item.url,
          alt: item.alt ?? item.title,
          title: item.title,
          caption: item.caption,
          downloadName: item.downloadName,
          meta: item.meta,
        },
      });
    }
    return entries;
  });

  const lightboxImages = createMemo(() => lightboxEntries().map((entry) => entry.image));

  const handleOpen = (item: MediaCardItem, index: number): void => {
    props.onItemOpen?.(item, index);
    if (lightboxEnabled() && item.kind === "image") {
      const idx = lightboxEntries().findIndex((entry) => entry.sourceIndex === index);
      if (idx >= 0) {
        setLightboxIndex(idx);
        setLightboxOpen(true);
      }
    }
  };

  return (
    <Show
      when={props.items.length > 0}
      fallback={
        <Show
          when={resolvedEmptyState()}
          fallback={
            <EmptyState
              title="No assets"
              description="Upload or generate media assets to see them here."
            />
          }
        >
          {resolvedEmptyState()}
        </Show>
      }
    >
      <div class={cn("grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3", props.class)}>
        <For each={props.items}>
          {(item, index) => {
            const canOpen = () =>
              props.onItemOpen !== undefined ||
              (lightboxEnabled() &&
                item.kind === "image" &&
                safeMediaUrl(item.url, { allowDataImage: true }) !== null);
            return (
              <MediaCard
                item={item}
                selectable={selectable()}
                selected={props.selectedIds?.has(item.id) ?? false}
                onSelectChange={() => props.onToggleSelect?.(item.id)}
                onOpen={canOpen() ? (opened) => handleOpen(opened, index()) : undefined}
                actions={props.renderActions?.(item)}
              />
            );
          }}
        </For>
      </div>

      <Show when={lightboxEnabled() && lightboxImages().length > 0}>
        <ImageViewer
          open={lightboxOpen()}
          onOpenChange={setLightboxOpen}
          images={lightboxImages()}
          index={lightboxIndex()}
          onIndexChange={setLightboxIndex}
        />
      </Show>
    </Show>
  );
}
