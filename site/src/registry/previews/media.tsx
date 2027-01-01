import {
  AssetGrid,
  AudioPlayer,
  Badge,
  Button,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  IconMoreVertical,
  ImageViewer,
  MediaCard,
  VideoPlayer,
} from "@pelen/kit/ui";
import { For, createSignal, type Component } from "solid-js";
import { PreviewPortalTheme, usePreviewTheme } from "../../docs/theme-strip.js";
import { assetUrl } from "../../lib/site.js";
import { demoImageItems, demoMediaItems } from "../demo-data.js";
import { usePreviewToast } from "./shared.js";

function AudioPlayerPreview() {
  const samplePeaks = [0.24, 0.42, 0.68, 0.85, 0.74, 0.52, 0.64, 0.92, 0.79, 0.58, 0.46, 0.71, 0.88, 0.62, 0.49, 0.35];
  return (
    <div class="flex w-full max-w-lg flex-col gap-3">
      <AudioPlayer
        class="w-full"
        src={assetUrl("media/demo-audio.mp3")}
        title="Anchor of the Soul"
        subtitle="Instrumental · 112 kbps stereo"
        durationSec={12}
        downloadName="anchor-of-the-soul.mp3"
        peaks={samplePeaks}
      />
      <AudioPlayer
        class="w-full"
        src={assetUrl("media/demo-audio.mp3")}
        layout="minimal"
        title="Anchor of the Soul (Minimal)"
        subtitle="Single-row compact layout"
        durationSec={12}
        downloadName="anchor-of-the-soul.mp3"
        peaks={samplePeaks}
      />
    </div>
  );
}

function ImageViewerPreview() {
  const [open, setOpen] = createSignal(false);
  const [index, setIndex] = createSignal(0);
  return (
    <div class="flex w-full max-w-lg flex-col gap-3">
      <div class="grid grid-cols-3 gap-2.5">
        <For each={demoImageItems}>
          {(img, idx) => (
            <button
              type="button"
              onClick={() => {
                setIndex(idx());
                setOpen(true);
              }}
              class="group relative aspect-video cursor-pointer overflow-hidden rounded-lg border border-border/80 bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <img
                src={img.url}
                alt={img.alt ?? img.title ?? ""}
                class="h-full w-full object-cover transition-transform duration-200 group-hover:scale-105"
              />
            </button>
          )}
        </For>
      </div>
      <div>
        <Button variant="outline" size="sm" onClick={() => { setIndex(0); setOpen(true); }}>
          Open lightbox ({demoImageItems.length} images)
        </Button>
      </div>
      <ImageViewer
        open={open()}
        onOpenChange={setOpen}
        images={demoImageItems}
        index={index()}
        onIndexChange={setIndex}
      />
    </div>
  );
}

function MediaCardPreview() {
  const showToast = usePreviewToast();
  const [selected, setSelected] = createSignal(false);
  const [status, setStatus] = createSignal("Approved");
  return (
    <div class="w-full max-w-xs">
      <MediaCard
        item={demoMediaItems[0]!}
        selectable
        selected={selected()}
        onSelectChange={setSelected}
        onOpen={(item) => showToast({ title: item.title, description: item.caption })}
        actions={
          <DropdownMenu placement="bottom-end">
            <DropdownMenuTrigger
              aria-label="Asset actions"
              class="inline-flex size-7 cursor-pointer items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-accent hover:text-accent-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <IconMoreVertical size={15} />
            </DropdownMenuTrigger>
            <DropdownMenuContent>
              <PreviewPortalTheme>
                <DropdownMenuLabel>Asset</DropdownMenuLabel>
                <DropdownMenuItem onSelect={() => showToast({ title: "Copied link" })}>
                  Copy URL
                </DropdownMenuItem>
                <DropdownMenuItem onSelect={() => setStatus("Approved")}>
                  Mark approved
                </DropdownMenuItem>
                <DropdownMenuSeparator />
                <DropdownMenuItem onSelect={() => setStatus("Needs review")}>
                  Flag for review
                </DropdownMenuItem>
              </PreviewPortalTheme>
            </DropdownMenuContent>
          </DropdownMenu>
        }
        footer={
          <>
            <span class="text-xs text-muted-foreground">Status</span>
            <Badge variant={status() === "Approved" ? "secondary" : "outline"}>{status()}</Badge>
          </>
        }
      />
    </div>
  );
}

function AssetGridPreview() {
  const showToast = usePreviewToast();
  const inThemeStrip = usePreviewTheme() !== undefined;
  const [selected, setSelected] = createSignal<ReadonlySet<string>>(new Set(["asset-1"]));
  const toggle = (id: string) => {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };
  return (
    <AssetGrid
      class={inThemeStrip ? "w-full sm:grid-cols-1 lg:grid-cols-1" : "w-full"}
      items={demoMediaItems}
      selectedIds={selected()}
      onToggleSelect={toggle}
      renderActions={(item) => (
        <DropdownMenu placement="bottom-end">
          <DropdownMenuTrigger
            aria-label={`Actions for ${item.title}`}
            class="inline-flex size-7 cursor-pointer items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-accent hover:text-accent-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <IconMoreVertical size={15} />
          </DropdownMenuTrigger>
          <DropdownMenuContent>
            <PreviewPortalTheme>
              <DropdownMenuLabel>{item.kind.toUpperCase()}</DropdownMenuLabel>
              <DropdownMenuItem onSelect={() => showToast({ title: item.title, description: "Copied asset URL" })}>
                Copy URL
              </DropdownMenuItem>
              <DropdownMenuItem onSelect={() => toggle(item.id)}>
                {selected().has(item.id) ? "Deselect" : "Select"}
              </DropdownMenuItem>
            </PreviewPortalTheme>
          </DropdownMenuContent>
        </DropdownMenu>
      )}
    />
  );
}

function VideoPlayerPreview() {
  return (
    <div class="flex w-full max-w-xl flex-col gap-3">
      <VideoPlayer
        class="w-full"
        src={assetUrl("media/demo-clip.mp4")}
        poster={assetUrl("media/demo-poster.webp")}
        fps={24}
        durationSec={5}
        downloadName="autumn-forest.mp4"
        muted
      />
      <AudioPlayer
        class="w-full"
        src={assetUrl("media/demo-audio.mp3")}
        title="Anchor of the Soul"
        subtitle="Paired soundtrack · 112 kbps"
        durationSec={12}
        downloadName="anchor-of-the-soul.mp3"
      />
    </div>
  );
}

export const mediaPreviews: Record<string, Component> = {
  "audio-player": AudioPlayerPreview,
  "image-viewer": ImageViewerPreview,
  "media-card": MediaCardPreview,
  "asset-grid": AssetGridPreview,
  "video-player": VideoPlayerPreview,
};
