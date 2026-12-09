import {
  AssetGrid,
  AudioPlayer,
  Badge,
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  IconButton,
  IconEye,
  IconSparkles,
  ImageViewer,
  MediaCard,
  PageHeader,
  toast,
  type ImageViewerItem,
  type MediaCardItem,
} from "@pelen/kit/ui";
import { createSignal, onCleanup, Show } from "solid-js";

const FALLBACK_PNG =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";

function createPosterPng(title: string, subtitle: string, startHex: string, endHex: string): string {
  if (typeof document === "undefined") {
    return FALLBACK_PNG;
  }
  const canvas = document.createElement("canvas");
  canvas.width = 800;
  canvas.height = 600;
  const ctx = canvas.getContext("2d");
  if (!ctx) {
    return FALLBACK_PNG;
  }
  const bg = ctx.createLinearGradient(0, 0, 800, 600);
  bg.addColorStop(0, "#0f172a");
  bg.addColorStop(1, "#1e293b");
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, 800, 600);

  const glow = ctx.createLinearGradient(80, 60, 720, 540);
  glow.addColorStop(0, startHex);
  glow.addColorStop(1, endHex);
  ctx.fillStyle = glow;
  ctx.globalAlpha = 0.28;
  ctx.beginPath();
  ctx.arc(610, 175, 165, 0, Math.PI * 2);
  ctx.fill();
  ctx.globalAlpha = 1;

  ctx.strokeStyle = "rgba(148, 163, 184, 0.16)";
  ctx.lineWidth = 1;
  for (let x = 160; x < 800; x += 160) {
    ctx.beginPath();
    ctx.moveTo(x, 0);
    ctx.lineTo(x, 600);
    ctx.stroke();
  }
  for (let y = 120; y < 600; y += 120) {
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(800, y);
    ctx.stroke();
  }

  ctx.fillStyle = startHex;
  ctx.fillRect(64, 72, 92, 6);
  ctx.fillStyle = "#f8fafc";
  ctx.font = "700 40px system-ui, -apple-system, sans-serif";
  ctx.fillText(title, 64, 152);
  ctx.fillStyle = "#cbd5e1";
  ctx.font = "400 22px system-ui, -apple-system, sans-serif";
  ctx.fillText(subtitle, 64, 198);

  ctx.strokeStyle = startHex;
  ctx.lineWidth = 2;
  ctx.strokeRect(64, 260, 672, 260);
  ctx.fillStyle = "rgba(15, 23, 42, 0.72)";
  ctx.fillRect(64, 260, 672, 260);

  const bars = [110, 154, 128, 182, 166, 204, 172, 218];
  bars.forEach((height, idx) => {
    ctx.fillStyle = idx % 2 === 0 ? startHex : endHex;
    ctx.fillRect(102 + idx * 76, 492 - height, 44, height);
  });

  return canvas.toDataURL("image/png");
}

function createSynthAudioBlobUrl(frequencies: readonly number[], durationSec = 2.4): string {
  const sampleRate = 16_000;
  const numSamples = Math.floor(durationSec * sampleRate);
  const dataSize = numSamples * 2;
  const buffer = new ArrayBuffer(44 + dataSize);
  const view = new DataView(buffer);

  const writeAscii = (offset: number, text: string): void => {
    for (let i = 0; i < text.length; i += 1) {
      view.setUint8(offset + i, text.charCodeAt(i));
    }
  };

  writeAscii(0, "RIFF");
  view.setUint32(4, 36 + dataSize, true);
  writeAscii(8, "WAVE");
  writeAscii(12, "fmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  writeAscii(36, "data");
  view.setUint32(40, dataSize, true);

  for (let i = 0; i < numSamples; i += 1) {
    const t = i / sampleRate;
    const attack = Math.min(1, t / 0.06);
    const decay = Math.exp(-t * 1.4);
    const env = attack * decay * 0.25;
    let sum = 0;
    for (const freq of frequencies) {
      sum += Math.sin(2 * Math.PI * freq * t);
    }
    const sample = Math.max(-1, Math.min(1, (sum / frequencies.length) * env));
    view.setInt16(44 + i * 2, Math.round(sample * 32_767), true);
  }

  return URL.createObjectURL(new Blob([buffer], { type: "audio/wav" }));
}

export function Assets() {
  const synthChordUrl = createSynthAudioBlobUrl([261.63, 329.63, 392.0, 523.25], 2.5);
  const pulseAudioUrl = createSynthAudioBlobUrl([293.66, 369.99, 440.0], 1.8);

  onCleanup(() => {
    URL.revokeObjectURL(synthChordUrl);
    URL.revokeObjectURL(pulseAudioUrl);
  });

  const featuredImage: MediaCardItem = {
    id: "featured-editorial",
    kind: "image",
    url: createPosterPng("Editorial Palette Study", "Nordic Ink · Stone Paper · Tokyo Night", "#7aa2f7", "#bb9af7"),
    title: "Editorial Palette Study",
    caption: "Self-contained PNG asset showcasing Pelen's theme surface hierarchy.",
    downloadName: "pelen-palette-study.png",
    meta: { format: "PNG", resolution: "800×600" },
  };

  const assets: MediaCardItem[] = [
    featuredImage,
    {
      id: "telemetry-render",
      kind: "image",
      url: createPosterPng("Telemetry Sparklines", "Real-time CPU, GPU, Memory & Disk cards", "#9ece6a", "#7dcfff"),
      title: "Telemetry Sparklines",
      caption: "Hardware telemetry visual study generated locally in the browser.",
      downloadName: "pelen-telemetry-study.png",
      meta: { format: "PNG", pipeline: "@pelen/kit/system" },
    },
    {
      id: "rpc-topology",
      kind: "image",
      url: createPosterPng("tRPC v11 Streaming Mesh", "httpBatchStreamLink · Zod v4 · Hono", "#e0af68", "#f7768e"),
      title: "tRPC v11 Streaming Mesh",
      caption: "Typed client-server streaming topology with sanitized errors.",
      downloadName: "pelen-rpc-mesh.png",
      meta: { format: "PNG", transport: "tRPC v11" },
    },
    {
      id: "studio-chime",
      kind: "audio",
      url: synthChordUrl,
      title: "Studio Ambient Chord",
      durationSec: 2.5,
      downloadName: "pelen-studio-chord.wav",
      meta: { format: "WAV", sampleRate: "16 kHz" },
    },
    {
      id: "notification-cue",
      kind: "audio",
      url: pulseAudioUrl,
      title: "Pipeline Completion Cue",
      durationSec: 1.8,
      downloadName: "pelen-completion-cue.wav",
      meta: { format: "WAV", channels: "Mono" },
    },
  ];

  const [selectedIds, setSelectedIds] = createSignal<Set<string>>(new Set());
  const [featuredViewerOpen, setFeaturedViewerOpen] = createSignal(false);

  const toggleSelect = (id: string): void => {
    setSelectedIds(previous => {
      const next = new Set(previous);
      if (next.has(id)) {
        next.delete(id);
      } else {
        next.add(id);
      }
      return next;
    });
  };

  const featuredViewerItems: ImageViewerItem[] = [
    {
      url: featuredImage.url,
      alt: featuredImage.title,
      title: featuredImage.title,
      caption: featuredImage.caption,
      downloadName: featuredImage.downloadName,
      meta: featuredImage.meta,
    },
  ];

  return (
    <div class="space-y-6">
      <PageHeader
        title="Assets"
        description="Self-contained media gallery demonstrating AssetGrid, MediaCard, ImageViewer lightbox, and AudioPlayer."
        actions={
          <div class="flex items-center gap-2">
            <Show when={selectedIds().size > 0}>
              <Badge variant="secondary">{selectedIds().size} selected</Badge>
              <Button variant="outline" size="sm" onClick={() => setSelectedIds(new Set<string>())}>
                Clear selection
              </Button>
            </Show>
            <Button size="sm" onClick={() => setFeaturedViewerOpen(true)}>
              <IconEye size={14} class="mr-1.5" />
              Open Lightbox
            </Button>
          </div>
        }
      />

      <div class="grid gap-4 lg:grid-cols-3">
        <Card class="lg:col-span-2">
          <CardHeader>
            <CardTitle>Standalone Audio Player</CardTitle>
            <CardDescription>Synthesized locally as a PCM WAV Blob — click play, scrub the waveform, or cycle speed.</CardDescription>
          </CardHeader>
          <CardContent class="space-y-3">
            <AudioPlayer
              src={synthChordUrl}
              variant="standalone"
              title="Pelen Studio Ambient Chord"
              subtitle="16 kHz PCM WAV · generated locally with zero external requests"
              durationSec={2.5}
              downloadName="pelen-studio-chord.wav"
            />
            <AudioPlayer
              src={pulseAudioUrl}
              variant="inline"
              title="Completion Cue"
              durationSec={1.8}
              downloadName="pelen-completion-cue.wav"
            />
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Featured MediaCard</CardTitle>
            <CardDescription>Standalone card with custom footer action and direct ImageViewer trigger.</CardDescription>
          </CardHeader>
          <CardContent>
            <MediaCard
              item={featuredImage}
              onOpen={() => setFeaturedViewerOpen(true)}
              actions={
                <IconButton
                  variant="ghost"
                  size="xs"
                  label="Inspect featured asset"
                  onClick={() => setFeaturedViewerOpen(true)}
                >
                  <IconSparkles size={14} />
                </IconButton>
              }
            />
          </CardContent>
        </Card>
      </div>

      <section class="space-y-3">
        <div class="flex items-center justify-between">
          <div>
            <h2 class="text-base font-semibold">Asset Grid</h2>
            <p class="text-sm text-muted-foreground">Click any image card to open the built-in multi-image lightbox, or select items with checkboxes.</p>
          </div>
        </div>
        <AssetGrid
          items={assets}
          selectedIds={selectedIds()}
          onToggleSelect={toggleSelect}
          onItemOpen={(item) => {
            if (item.kind === "audio") {
              toast({ title: item.title, description: "Use the standalone AudioPlayer above to listen and scrub.", variant: "info" });
            }
          }}
          renderActions={(item) => (
            <Button
              variant="ghost"
              size="sm"
              onClick={() => toast({ title: `Pinned "${item.title}"`, variant: "success" })}
            >
              Pin
            </Button>
          )}
        />
      </section>

      <ImageViewer
        open={featuredViewerOpen()}
        onOpenChange={setFeaturedViewerOpen}
        images={featuredViewerItems}
      />
    </div>
  );
}
