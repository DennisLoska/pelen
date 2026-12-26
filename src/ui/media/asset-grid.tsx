import {
  children,
  createEffect,
  createMemo,
  createSignal,
  For,
  Show,
  type JSX,
} from "solid-js";
import { safeMediaUrl } from "../../chat/index.js";
import { usePelenUi } from "../i18n/index.js";
import { EmptyState } from "../primitives/empty-state.js";
import { Grid } from "../primitives/grid.js";
import { ImageViewer, type ImageViewerItem } from "./image-viewer.js";
import { createKeyedRows, createLiveItem } from "./keyed-rows.js";
import { MediaCard, type MediaCardItem, type MediaCardSection } from "./media-card.js";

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
  /**
   * Called when the preview `<img>` of an `image` item fails to load.
   *
   * Receives the raw current item object and the DOM error event. Not called when `safeMediaUrl` rejects the URL.
   */
  onImageError?: (item: MediaCardItem, event: Event) => void;
  /**
   * Optional renderer for per-card action controls (e.g. buttons or a `DropdownMenu`).
   *
   * Receives a stable, live read-only item view per row: read fields inside JSX to update in place without remounting stateful controls, read fields in the renderer body to re-run only when those fields change, or spread `{ ...item }` for a plain snapshot.
   */
  renderActions?: (item: MediaCardItem) => JSX.Element;
  /**
   * Optional renderer for structured metadata sections per card (overrides `item.sections`).
   *
   * Receives a stable, live read-only item view per row: read fields inside JSX to update in place, read fields in the renderer body to re-run only when those fields change, or spread `{ ...item }` for a plain snapshot.
   */
  renderSections?: (item: MediaCardItem) => readonly MediaCardSection[] | undefined;
  /**
   * Optional renderer for custom card body content (dropdowns, pickers, badges).
   *
   * Receives a stable, live read-only item view per row: read fields inside JSX to update in place, read fields in the renderer body to re-run only when those fields change, or spread `{ ...item }` for a plain snapshot.
   */
  renderBody?: (item: MediaCardItem) => JSX.Element;
  /**
   * Optional renderer for a separated per-card footer bar.
   *
   * Receives a stable, live read-only item view per row: read fields inside JSX to update in place, read fields in the renderer body to re-run only when those fields change, or spread `{ ...item }` for a plain snapshot.
   */
  renderFooter?: (item: MediaCardItem) => JSX.Element;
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

function AssetGridEmptyState(props: { emptyState?: JSX.Element }): JSX.Element {
  const ui = usePelenUi();
  const resolved = children(() => props.emptyState);
  const hasCustom = createMemo(() =>
    resolved
      .toArray()
      .some((node) => node !== null && node !== undefined && node !== false && node !== ""),
  );

  return (
    <Show
      when={hasCustom()}
      fallback={
        <EmptyState
          title={ui.messages().media.noAssetsTitle}
          description={ui.messages().media.noAssetsDescription}
        />
      }
    >
      {resolved()}
    </Show>
  );
}

/**
 * Responsive media asset grid with multi-select support, structured metadata sections, dropdown-safe card slots, and an optional built-in image lightbox.
 *
 * @example
 * ```tsx
 * import { createSignal } from "solid-js";
 * import { AssetGrid, type MediaCardItem } from "@pelen/kit/ui";
 *
 * const items: MediaCardItem[] = [
 *   { id: "a1", kind: "image", url: "https://example.com/images/frame-01.png", title: "Frame 01" },
 *   { id: "a2", kind: "audio", url: "https://example.com/audio/take-01.wav", title: "Voice take", durationSec: 12 },
 * ];
 *
 * export function Gallery() {
 *   const [selected, setSelected] = createSignal<ReadonlySet<string>>(new Set());
 *   const toggle = (id: string) => {
 *     const next = new Set(selected());
 *     if (!next.delete(id)) next.add(id);
 *     setSelected(next);
 *   };
 *   return <AssetGrid items={items} selectedIds={selected()} onToggleSelect={toggle} lightbox />;
 * }
 * ```
 */
export function AssetGrid(props: AssetGridProps): JSX.Element {
  const [lightboxOpen, setLightboxOpen] = createSignal(false);
  const [lightboxIndex, setLightboxIndex] = createSignal(0);

  const lightboxEnabled = createMemo(() => props.lightbox !== false);
  const selectable = createMemo(() => props.onToggleSelect !== undefined);
  const rows = createKeyedRows(
    () => props.items,
    (item) => item.id,
  );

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

  createEffect(() => {
    if (!lightboxEnabled() || lightboxImages().length === 0) {
      setLightboxOpen(false);
    }
  });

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
      fallback={<AssetGridEmptyState emptyState={props.emptyState} />}
    >
      <Grid class={props.class}>
        <For each={rows.keys()}>
          {(key, index) => {
            const current = rows.row(key);
            const item = createLiveItem(current);
            const canOpen = createMemo(
              () =>
                props.onItemOpen !== undefined ||
                (lightboxEnabled() &&
                  item.kind === "image" &&
                  safeMediaUrl(item.url, { allowDataImage: true }) !== null),
            );
            return (
              <MediaCard
                item={item}
                selectable={selectable()}
                selected={props.selectedIds?.has(item.id) ?? false}
                onSelectChange={() => props.onToggleSelect?.(item.id)}
                onOpen={canOpen() ? () => handleOpen(current(), index()) : undefined}
                onImageError={(_item, event) => props.onImageError?.(current(), event)}
                actions={props.renderActions?.(item)}
                sections={props.renderSections?.(item)}
                footer={props.renderFooter?.(item)}
              >
                {props.renderBody?.(item)}
              </MediaCard>
            );
          }}
        </For>
      </Grid>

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
