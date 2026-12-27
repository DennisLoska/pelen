import { createMemo, createSignal, For, Show } from "solid-js";
import { safeMediaUrl } from "@pelen/kit/chat";
import {
  AssetGrid,
  AudioPlayer,
  Badge,
  BarChart,
  Button,
  CompareBar,
  Divider,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuTrigger,
  Grid,
  HStack,
  IconMoreVertical,
  IconRefresh,
  IconSparkles,
  ImageViewer,
  MediaCard,
  ProgressBar,
  SequenceCard,
  VStack,
  VideoPlayer,
  type MediaCardItem,
} from "@pelen/kit/ui";
import type { AiDailyBriefingResponse, TodoStatus } from "../../shared/types.ts";
import { ActivityLog, statusLabels } from "../components/TaskDetails.tsx";
import { attempt, trpc, type Workspace } from "../lib/trpc.ts";

const countDelta = (delta: number) => delta.toLocaleString(undefined, { signDisplay: "exceptZero" });

const GALLERY_ITEMS: readonly MediaCardItem[] = [
  {
    id: "gallery-poppy",
    kind: "image",
    url: "/media/gallery-1.webp",
    title: "Poppy Meadow · Watercolor Path",
    subtitle: "Cold-press watercolor landscape",
    caption: "Loose watercolor wash on textured cold-press paper",
    downloadName: "poppy-meadow-watercolor.webp",
    meta: ["WebP", "16:9"],
    sections: [
      {
        title: "Metadata",
        collapsible: true,
        defaultOpen: false,
        entries: {
          Resolution: "960 × 540",
          Medium: "Watercolor",
          Paper: "Cold-press",
          Format: "WebP",
        },
      },
    ],
  },
  {
    id: "gallery-forest-video",
    kind: "video",
    url: "/media/demo-clip.mp4",
    posterUrl: "/media/demo-poster.webp",
    title: "Autumn Forest · Watercolor",
    subtitle: "Drifting leaves b-roll",
    caption: "5-second watercolor forest path with drifting autumn leaves",
    durationSec: 5,
    downloadName: "autumn-forest.mp4",
    meta: ["MP4", "24 fps"],
    sections: [
      {
        title: "Clip details",
        collapsible: true,
        defaultOpen: false,
        entries: {
          Codec: "H.264",
          FrameRate: "24 fps",
          Duration: "0:05",
          Audio: "AAC 96 kbps",
        },
      },
    ],
  },
  {
    id: "gallery-audio",
    kind: "audio",
    url: "/media/demo-audio.mp3",
    title: "Anchor of the Soul",
    subtitle: "Instrumental excerpt",
    durationSec: 12,
    downloadName: "anchor-of-the-soul.mp3",
    peaks: [0.22, 0.48, 0.76, 0.61, 0.89, 0.45, 0.34, 0.72, 0.94, 0.68, 0.52, 0.28, 0.64, 0.81, 0.55, 0.31],
    meta: ["MP3", "Stereo"],
    sections: [
      {
        title: "Track info",
        collapsible: true,
        defaultOpen: false,
        entries: {
          Bitrate: "112 kbps",
          Duration: "0:12",
          Channels: "Stereo",
          Mood: "Ambient",
        },
      },
    ],
  },
  {
    id: "gallery-field",
    kind: "image",
    url: "/media/gallery-2.webp",
    title: "Golden Field · Horizon Wash",
    subtitle: "Watercolor meadow study",
    caption: "Wet-on-wet sky wash over sunlit meadow brushwork",
    downloadName: "golden-field-watercolor.webp",
    meta: ["WebP", "16:9"],
  },
  {
    id: "gallery-hills",
    kind: "image",
    url: "/media/gallery-3.webp",
    title: "Rolling Hills · Ink & Wash",
    subtitle: "Pencil and watercolor study",
    caption: "Fine pencil linework with transparent sage and crimson washes",
    downloadName: "rolling-hills-watercolor.webp",
    meta: ["WebP", "16:9"],
  },
];

function MediaGallery() {
  const [selected, setSelected] = createSignal<ReadonlySet<string>>(new Set(["gallery-poppy"]));
  const [flagged, setFlagged] = createSignal<ReadonlySet<string>>(new Set());

  // Rebuilds every item, like a polled API would; the grid must keep its cards mounted.
  const galleryItems = createMemo<readonly MediaCardItem[]>(() => {
    const flags = flagged();
    return GALLERY_ITEMS.map((item) => ({
      ...item,
      ...(item.sections ? { sections: item.sections.map((section) => ({ ...section })) } : {}),
      ...(flags.has(item.id) ? { subtitle: `${item.subtitle ?? item.title} · Flagged` } : {}),
    }));
  });

  const toggleSelect = (id: string) => {
    setSelected((prev) => {
      const next = new Set(prev);
      if (!next.delete(id)) next.add(id);
      return next;
    });
  };

  const toggleFlag = (id: string) => {
    setFlagged((prev) => {
      const next = new Set(prev);
      if (!next.delete(id)) next.add(id);
      return next;
    });
  };

  return (
    <VStack as="section" gap="lg" class="panel">
      <HStack justify="between" wrap class="page-heading">
        <div>
          <h2 class="panel-heading">Media Gallery</h2>
          <p class="mt-0.5 text-xs text-muted-foreground">
            Showcase of paired video & audio players, asset grid selection, card dropdowns, and lightbox preview.
          </p>
        </div>
        <Badge variant="secondary">{`${selected().size} selected`}</Badge>
      </HStack>

      <Grid columns={{ base: 1, xl: 2 }} gap="lg" align="start">
        <VideoPlayer
          src="/media/demo-clip.mp4"
          poster="/media/demo-poster.webp"
          fps={24}
          durationSec={5}
          downloadName="autumn-forest.mp4"
          muted
        />
        <VStack gap="md">
          <AudioPlayer
            src="/media/demo-audio.mp3"
            title="Anchor of the Soul"
            subtitle="Paired soundtrack · 112 kbps stereo"
            durationSec={12}
            downloadName="anchor-of-the-soul.mp3"
          />
          <AudioPlayer
            src="/media/demo-audio.mp3"
            layout="minimal"
            title="Anchor of the Soul (Minimal)"
            subtitle="Single-row compact player · 112 kbps stereo"
            durationSec={12}
            downloadName="anchor-of-the-soul.mp3"
          />
        </VStack>
      </Grid>

      <Divider decorative />

      <AssetGrid
        items={galleryItems()}
        selectedIds={selected()}
        onToggleSelect={toggleSelect}
        renderActions={(item) => (
          <DropdownMenu placement="bottom-end">
            <DropdownMenuTrigger
              aria-label={`Actions for ${item.title}`}
              class="inline-flex size-7 cursor-pointer items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-accent hover:text-accent-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <IconMoreVertical size={15} />
            </DropdownMenuTrigger>
            <DropdownMenuContent>
              <DropdownMenuLabel>{item.kind.toUpperCase()}</DropdownMenuLabel>
              <DropdownMenuItem onSelect={() => toggleSelect(item.id)}>
                {selected().has(item.id) ? "Deselect asset" : "Select asset"}
              </DropdownMenuItem>
              <DropdownMenuItem onSelect={() => toggleFlag(item.id)}>
                {flagged().has(item.id) ? "Clear review flag" : "Flag for review"}
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        )}
        renderFooter={(item) => (
          <>
            <span class="text-xs text-muted-foreground">Status</span>
            <Badge variant={flagged().has(item.id) ? "outline" : "secondary"}>
              {flagged().has(item.id) ? "Needs review" : "Approved"}
            </Badge>
          </>
        )}
      />
    </VStack>
  );
}

interface Props {
  store: Workspace;
  inspect: (id: string) => void;
}

function Briefing(props: Props) {
  const [briefing, setBriefing] = createSignal<AiDailyBriefingResponse>();
  const [busy, setBusy] = createSignal(false);
  async function generate() {
    setBusy(true);
    const result = await attempt(() => trpc.aiActions.dailyBriefing.mutate());
    if (result) setBriefing(result);
    setBusy(false);
  }
  return (
    <section class="panel capture grid gap-4">
      <div class="page-heading">
        <h2 class="panel-heading"><IconSparkles class="text-primary" />AI Daily Briefing</h2>
        <Button onClick={generate} loading={busy()}>{briefing() ? "Refresh briefing" : "Generate briefing"}</Button>
      </div>
      <Show when={briefing()} fallback={<p class="text-sm text-muted-foreground">Choose where to start based on deadlines, priorities and available effort.</p>}>{report =>
        <div class="grid gap-4 xl:grid-cols-2">
          <div class="grid content-start gap-3">
            <h3 class="text-xl font-semibold">{report().headline}</h3>
            <p class="text-sm">{report().summary}</p>
            <For each={report().focus}>{item =>
              <button class="text-left text-sm font-medium underline underline-offset-4" onClick={() => props.inspect(item.todoId)}>
                {props.store.find(item.todoId)?.title ?? "Task unavailable"}
              </button>
            }</For>
            <For each={report().risks}>{risk => <p class="text-sm"><strong>Risk</strong> · {risk}</p>}</For>
            <For each={report().suggestions}>{suggestion => <p class="text-sm text-muted-foreground">{suggestion}</p>}</For>
          </div>
          <Show when={report().focus.length}>
            <SequenceCard orientation="vertical" snapshot={{
              title: "Focus schedule", status: "pending",
              steps: report().focus.map(item => ({
                id: item.todoId, label: props.store.find(item.todoId)?.title ?? "Task unavailable", detail: item.reason, tone: "pending",
              })),
            }} />
          </Show>
        </div>
      }</Show>
    </section>
  );
}

function Velocity() {
  const [revision, setRevision] = createSignal(0);
  const [open, setOpen] = createSignal(false);
  const image = createMemo(() => ({
    id: "velocity", kind: "image" as const, title: "Completion velocity",
    url: safeMediaUrl("/api/artifacts/velocity.png?v=" + revision(), { allowBlob: false })!,
    alt: "Tasks completed per day over the past 14 days", downloadName: "velocity.png",
  }));
  return (
    <section class="panel grid content-start gap-3">
      <div class="page-heading">
        <h2 class="panel-heading">Last 14 days</h2>
        <Button variant="outline" size="sm" onClick={() => setRevision(value => value + 1)}><IconRefresh size={14} />Refresh</Button>
      </div>
      <MediaCard item={image()} onOpen={() => setOpen(true)} />
      <ImageViewer images={[image()]} open={open()} onOpenChange={setOpen} />
    </section>
  );
}

export function InsightsView(props: Props) {
  const energy = (level: "high" | "low") => props.store.todos().filter(t =>
    t.status !== "done" && t.status !== "archived" && t.energyLevel === level).length;
  return (
    <div class="workspace">
      <header class="page-heading"><h1>Insights</h1></header>
      <Briefing {...props} />
      <Show when={props.store.analytics()}>{stats =>
        <div class="grid gap-4 xl:grid-cols-2">
          <section class="panel">
            <BarChart title="Tasks by status" barWidth={20} data={Object.entries(stats().byStatus).map(([id, value], i) => ({
              id, label: statusLabels[id as TodoStatus], value, color: "var(--chart-" + i + ")",
            }))} />
          </section>
          <section class="panel">
            <BarChart title="Tasks by priority" orientation="vertical" barWidth={34} data={Object.entries(stats().byPriority).map(([id, value], i) => ({
              id, label: id.toUpperCase(), value, color: "var(--chart-" + (i + 2) + ")",
            }))} />
          </section>
          <section class="panel grid content-start gap-5">
            <h2 class="panel-heading">Workload balance</h2>
            <CompareBar formatDelta={countDelta} label={stats().completed + " completed vs " + stats().active + " open"}
              delta={stats().completed - stats().active} maxAbsDelta={Math.max(1, stats().completed + stats().active)} />
            <CompareBar formatDelta={countDelta} label={energy("high") + " high vs " + energy("low") + " low energy tasks"}
              delta={energy("high") - energy("low")} maxAbsDelta={Math.max(1, energy("high") + energy("low"))} invertTone />
            <div class="grid gap-3 border-t border-border pt-4">
              <ProgressBar
                label="Completion progress"
                value={Math.round(stats().completionRate * 100)}
                max={100}
                valuePosition="center"
                tone="primary"
              />
              <ProgressBar
                label="Tasks completed"
                value={stats().completed}
                max={Math.max(1, stats().completed + stats().active)}
                valueFormat="fraction"
                valuePosition="center"
                tone="success"
              />
              <ProgressBar
                ariaLabel="Active workload share"
                value={stats().active}
                max={Math.max(1, stats().completed + stats().active)}
                valueFormat="fraction"
                valuePosition="center"
                size="sm"
                tone="info"
              />
            </div>
          </section>
          <Velocity />
        </div>
      }</Show>
      <MediaGallery />
      <section class="panel">
        <h2 class="panel-heading mb-2">Recent activity & AI diffs</h2>
        <ActivityLog events={props.store.activity().slice(0, 12)} />
      </section>
    </div>
  );
}
