import { createEffect, createMemo, createSignal, For, Match, Show, Switch, type JSX } from "solid-js";
import {
  safeArtifactUrl,
  type EvalArtifact,
  type EvalAudioArtifact,
  type EvalImageArtifact,
  type EvalJsonArtifact,
  type EvalTextArtifact,
  type EvalTraceArtifact,
  type EvalTransitionArtifact,
  type EvalVideoArtifact,
} from "../../eval/index.js";
import { cn } from "../cn.js";
import { CodeBlock } from "../code/code-block.js";
import { IconAlert, IconArrowRight } from "../icons.js";
import { AudioPlayer } from "../media/audio-player.js";
import { ImageViewer } from "../media/image-viewer.js";
import { VideoPlayer } from "../media/video-player.js";
import { Badge } from "../primitives/badge.js";

/** Props for {@link EvalArtifactPreview}. */
export interface EvalArtifactPreviewProps {
  /** Evaluation artifact to preview across any of the 7 supported modalities. */
  artifact: EvalArtifact;
  /** Compact density for tight table/card contexts. @default false */
  compact?: boolean;
  /** Additional classes merged onto the outer container. */
  class?: string;
}

function sanitizeImageUrl(url: string): string | null {
  const safe = safeArtifactUrl(url, { allowDataUri: true });
  if (!safe) return null;
  const lower = safe.toLowerCase();
  if (lower.startsWith("data:") && !lower.startsWith("data:image/")) {
    return null;
  }
  return safe;
}

function sanitizeAudioUrl(url: string): string | null {
  const safe = safeArtifactUrl(url, { allowDataUri: true });
  if (!safe) return null;
  const lower = safe.toLowerCase();
  if (lower.startsWith("data:") && !lower.startsWith("data:audio/")) {
    return null;
  }
  return safe;
}

function sanitizeVideoUrl(url: string): string | null {
  const safe = safeArtifactUrl(url, { allowDataUri: true });
  if (!safe) return null;
  const lower = safe.toLowerCase();
  if (!lower.startsWith("data:") || lower.startsWith("data:video/")) {
    return safe;
  }
  return null;
}

function formatJsonValue(value: unknown): string {
  try {
    const serialized = JSON.stringify(value, null, 2);
    return serialized ?? "null";
  } catch {
    return String(value);
  }
}

function formatDurationMs(ms: number | undefined): string | undefined {
  if (ms === undefined || !Number.isFinite(ms)) return undefined;
  return `${Math.round(ms)} ms`;
}

function ImageArtifactBody(props: { artifact: EvalImageArtifact; compact?: boolean }): JSX.Element {
  const [viewerOpen, setViewerOpen] = createSignal(false);
  const safeSrc = createMemo(() => sanitizeImageUrl(props.artifact.url));
  createEffect(() => {
    if (safeSrc() === null) {
      setViewerOpen(false);
    }
  });
  const dimensions = createMemo(() => {
    const { width, height } = props.artifact;
    if (
      width !== undefined &&
      height !== undefined &&
      Number.isFinite(width) &&
      Number.isFinite(height)
    ) {
      return `${width} × ${height}`;
    }
    return undefined;
  });

  const aspectChip = createMemo(() => {
    const ratio = props.artifact.aspectRatio;
    if (ratio !== undefined && Number.isFinite(ratio) && ratio > 0) {
      return `${ratio.toFixed(2)}:1`;
    }
    return undefined;
  });

  return (
    <div class="flex flex-col gap-2.5 rounded-xl border border-border bg-card p-3 text-card-foreground shadow-xs">
      <div class="flex flex-wrap items-center justify-between gap-2">
        <Show when={props.artifact.label}>
          {(label) => <span class="truncate text-xs font-semibold text-foreground">{label()}</span>}
        </Show>
        <div class="flex flex-wrap items-center gap-1.5">
          <Show when={dimensions()}>
            {(dim) => (
              <Badge variant="secondary" class="font-mono tabular-nums">
                {dim()}
              </Badge>
            )}
          </Show>
          <Show when={aspectChip()}>
            {(ratio) => (
              <Badge variant="outline" class="font-mono tabular-nums">
                {ratio()}
              </Badge>
            )}
          </Show>
          <Show when={props.artifact.hasTextOverlay}>
            <Badge variant="warning">Text overlay</Badge>
          </Show>
        </div>
      </div>

      <Show
        when={safeSrc()}
        fallback={
          <div
            role="status"
            class="flex items-center gap-2 rounded-lg border border-destructive/30 bg-destructive/5 px-3 py-2.5 text-xs text-destructive"
          >
            <IconAlert size={15} class="shrink-0" />
            <span>Image unavailable: invalid or unsafe image source URL.</span>
          </div>
        }
      >
        {(validUrl) => (
          <>
            <button
              type="button"
              onClick={() => setViewerOpen(true)}
              aria-label={`Inspect ${props.artifact.alt ?? props.artifact.label ?? "image"}`}
              class="group relative block w-full cursor-zoom-in overflow-hidden rounded-lg border border-border bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <img
                src={validUrl()}
                alt={props.artifact.alt ?? props.artifact.label ?? "Evaluation image artifact"}
                class={cn(
                  "block w-full object-contain transition-transform duration-150 group-hover:scale-[1.01]",
                  props.compact ? "max-h-40" : "max-h-72",
                )}
              />
            </button>
            <ImageViewer
              open={viewerOpen()}
              onOpenChange={setViewerOpen}
              images={[
                {
                  url: validUrl(),
                  alt: props.artifact.alt ?? props.artifact.label,
                  title: props.artifact.label,
                },
              ]}
            />
          </>
        )}
      </Show>
    </div>
  );
}

function AudioArtifactBody(props: { artifact: EvalAudioArtifact; compact?: boolean }): JSX.Element {
  const safeSrc = createMemo(() => sanitizeAudioUrl(props.artifact.url));
  const isDataAudio = createMemo(() => {
    const url = safeSrc();
    return url !== null && url.toLowerCase().startsWith("data:audio/");
  });

  const chips = createMemo(() => {
    const out: string[] = [];
    if (props.artifact.lufs !== undefined && Number.isFinite(props.artifact.lufs)) {
      out.push(`${props.artifact.lufs.toFixed(1)} LUFS`);
    }
    if (
      props.artifact.truePeakDbfs !== undefined &&
      Number.isFinite(props.artifact.truePeakDbfs)
    ) {
      out.push(`${props.artifact.truePeakDbfs.toFixed(1)} dBFS`);
    }
    if (props.artifact.deadAirSec !== undefined && Number.isFinite(props.artifact.deadAirSec)) {
      out.push(`Dead air ${props.artifact.deadAirSec.toFixed(2)}s`);
    }
    if (props.artifact.sampleRateHz !== undefined && Number.isFinite(props.artifact.sampleRateHz)) {
      out.push(`${(props.artifact.sampleRateHz / 1000).toFixed(1)} kHz`);
    }
    if (props.artifact.channels !== undefined && Number.isFinite(props.artifact.channels)) {
      out.push(`${props.artifact.channels}ch`);
    }
    return out;
  });

  return (
    <div class="flex flex-col gap-2">
      <Show
        when={safeSrc()}
        fallback={
          <div
            role="status"
            class="flex items-center gap-2 rounded-lg border border-destructive/30 bg-destructive/5 px-3 py-2.5 text-xs text-destructive"
          >
            <IconAlert size={15} class="shrink-0" />
            <span>Audio unavailable: invalid or unsafe audio source URL.</span>
          </div>
        }
      >
        {(validUrl) => (
          <Show
            when={isDataAudio()}
            fallback={
              <AudioPlayer
                src={validUrl()}
                title={props.artifact.label}
                durationSec={props.artifact.durationSec}
                variant={props.compact ? "inline" : "standalone"}
              />
            }
          >
            <div
              class={cn(
                props.compact
                  ? "flex flex-col gap-1.5 rounded-lg border border-border bg-muted/40 px-3 py-2 text-foreground"
                  : "flex flex-col gap-2 rounded-xl border border-border bg-card p-3.5 text-card-foreground shadow-xs",
              )}
            >
              <Show when={props.artifact.label}>
                {(label) => (
                  <span class="truncate text-xs font-semibold text-foreground">{label()}</span>
                )}
              </Show>
              <audio
                controls
                src={validUrl()}
                class="w-full"
                aria-label={props.artifact.label ?? "Evaluation audio artifact"}
              />
            </div>
          </Show>
        )}
      </Show>
      <Show when={chips().length > 0}>
        <div class="flex flex-wrap items-center gap-1.5">
          <For each={chips()}>
            {(chip) => (
              <Badge variant="secondary" class="font-mono tabular-nums">
                {chip}
              </Badge>
            )}
          </For>
        </div>
      </Show>
    </div>
  );
}

function VideoArtifactBody(props: { artifact: EvalVideoArtifact }): JSX.Element {
  const safeSrc = createMemo(() => sanitizeVideoUrl(props.artifact.url));
  const safePoster = createMemo(() =>
    props.artifact.posterUrl ? (sanitizeImageUrl(props.artifact.posterUrl) ?? undefined) : undefined,
  );
  const chips = createMemo(() => {
    const out: string[] = [];
    const { width, height, fps, durationSec, lufs, truePeakDbfs } = props.artifact;
    if (
      width !== undefined &&
      height !== undefined &&
      Number.isFinite(width) &&
      Number.isFinite(height)
    ) {
      out.push(`${width} × ${height}`);
    }
    if (fps !== undefined && Number.isFinite(fps)) {
      out.push(`${fps} fps`);
    }
    if (durationSec !== undefined && Number.isFinite(durationSec)) {
      out.push(`${durationSec.toFixed(1)}s`);
    }
    if (lufs !== undefined && Number.isFinite(lufs)) {
      out.push(`${lufs.toFixed(1)} LUFS`);
    }
    if (truePeakDbfs !== undefined && Number.isFinite(truePeakDbfs)) {
      out.push(`${truePeakDbfs.toFixed(1)} dBFS`);
    }
    return out;
  });

  return (
    <div class="flex flex-col gap-2">
      <Show
        when={safeSrc()}
        fallback={
          <div
            role="status"
            class="flex items-center gap-2 rounded-xl border border-destructive/30 bg-destructive/5 px-3.5 py-3 text-xs text-destructive"
          >
            <IconAlert size={15} class="shrink-0" />
            <span>Video unavailable: invalid or unsafe video source URL.</span>
          </div>
        }
      >
        {(validUrl) => (
          <VideoPlayer
            src={validUrl()}
            poster={safePoster()}
            title={props.artifact.label}
            fps={props.artifact.fps}
            durationSec={props.artifact.durationSec}
          />
        )}
      </Show>
      <Show when={chips().length > 0}>
        <div class="flex flex-wrap items-center gap-1.5">
          <For each={chips()}>
            {(chip) => (
              <Badge variant="secondary" class="font-mono tabular-nums">
                {chip}
              </Badge>
            )}
          </For>
        </div>
      </Show>
    </div>
  );
}

function TransitionFrame(props: { label: string; frame?: EvalImageArtifact }): JSX.Element {
  const safeSrc = createMemo(() => (props.frame ? sanitizeImageUrl(props.frame.url) : null));

  return (
    <div class="flex min-w-0 flex-col gap-1.5">
      <span class="text-[11px] font-medium uppercase tracking-wide text-muted-foreground">
        {props.label}
      </span>
      <Show
        when={props.frame}
        fallback={
          <div class="flex h-28 items-center justify-center rounded-lg border border-dashed border-border bg-muted/40 text-xs text-muted-foreground">
            No frame
          </div>
        }
      >
        {(frame) => (
          <Show
            when={safeSrc()}
            fallback={
              <div
                role="status"
                class="flex h-28 items-center justify-center gap-1.5 rounded-lg border border-destructive/30 bg-destructive/5 px-2 text-center text-xs text-destructive"
              >
                <IconAlert size={14} class="shrink-0" />
                <span>Unsafe frame URL</span>
              </div>
            }
          >
            {(validUrl) => (
              <div class="overflow-hidden rounded-lg border border-border bg-muted">
                <img
                  src={validUrl()}
                  alt={frame().alt ?? frame().label ?? props.label}
                  class="block max-h-40 w-full object-contain"
                />
              </div>
            )}
          </Show>
        )}
      </Show>
    </div>
  );
}

function TransitionArtifactBody(props: { artifact: EvalTransitionArtifact }): JSX.Element {
  const safeClipUrl = createMemo(() =>
    props.artifact.clipUrl ? sanitizeVideoUrl(props.artifact.clipUrl) : null,
  );
  const continuityChip = createMemo(() => {
    const score = props.artifact.continuityScoreHint;
    if (score === undefined || !Number.isFinite(score)) return undefined;
    return `Continuity ${score.toFixed(2)}`;
  });

  return (
    <div class="flex flex-col gap-3 rounded-xl border border-border bg-card p-3.5 text-card-foreground shadow-xs">
      <div class="flex flex-wrap items-center justify-between gap-2">
        <span class="truncate text-xs font-semibold text-foreground">
          {props.artifact.label ?? "Transition"}
        </span>
        <div class="flex flex-wrap items-center gap-1.5">
          <Badge variant="default">{props.artifact.transitionKind}</Badge>
          <Show when={formatDurationMs(props.artifact.durationMs)}>
            {(dur) => (
              <Badge variant="secondary" class="font-mono tabular-nums">
                {dur()}
              </Badge>
            )}
          </Show>
          <Show when={continuityChip()}>
            {(chip) => (
              <Badge variant="outline" class="font-mono tabular-nums">
                {chip()}
              </Badge>
            )}
          </Show>
        </div>
      </div>

      <Show when={props.artifact.fromFrame || props.artifact.toFrame}>
        <div class="grid grid-cols-[1fr_auto_1fr] items-center gap-2.5">
          <TransitionFrame label="From" frame={props.artifact.fromFrame} />
          <div
            aria-hidden="true"
            class="flex size-7 items-center justify-center rounded-full border border-border bg-muted text-muted-foreground"
          >
            <IconArrowRight size={14} />
          </div>
          <TransitionFrame label="To" frame={props.artifact.toFrame} />
        </div>
      </Show>

      <Show when={safeClipUrl()}>
        {(clipUrl) => (
          <VideoPlayer
            src={clipUrl()}
            title="Transition clip"
            durationSec={
              props.artifact.durationMs !== undefined && Number.isFinite(props.artifact.durationMs)
                ? props.artifact.durationMs / 1000
                : undefined
            }
          />
        )}
      </Show>
    </div>
  );
}

function TextArtifactBody(props: { artifact: EvalTextArtifact }): JSX.Element {
  return (
    <div class="flex flex-col gap-2 rounded-xl border border-border bg-card p-3.5 text-card-foreground shadow-xs">
      <Show when={props.artifact.label || props.artifact.mimeType}>
        <div class="flex flex-wrap items-center justify-between gap-2">
          <Show when={props.artifact.label}>
            {(label) => <span class="text-xs font-semibold text-foreground">{label()}</span>}
          </Show>
          <Show when={props.artifact.mimeType}>
            {(mime) => (
              <Badge variant="outline" class="font-mono">
                {mime()}
              </Badge>
            )}
          </Show>
        </div>
      </Show>
      <pre class="m-0 whitespace-pre-wrap break-words rounded-lg border border-border/70 bg-muted/40 p-3 font-sans text-sm leading-relaxed text-foreground">
        {props.artifact.text}
      </pre>
    </div>
  );
}

function JsonArtifactBody(props: { artifact: EvalJsonArtifact }): JSX.Element {
  const formatted = createMemo(() => formatJsonValue(props.artifact.value));
  const filename = createMemo(
    () => props.artifact.label ?? props.artifact.schemaName ?? "payload.json",
  );

  return (
    <div class="flex flex-col gap-1.5">
      <Show when={props.artifact.label && props.artifact.schemaName}>
        <div class="flex items-center justify-between gap-2">
          <span class="text-xs font-semibold text-foreground">{props.artifact.label}</span>
          <Badge variant="outline" class="font-mono">
            {props.artifact.schemaName}
          </Badge>
        </div>
      </Show>
      <CodeBlock code={formatted()} language="json" filename={filename()} maxHeight={320} />
    </div>
  );
}

function TraceArtifactBody(props: { artifact: EvalTraceArtifact }): JSX.Element {
  const totalMs = createMemo(() => {
    if (
      props.artifact.totalDurationMs !== undefined &&
      Number.isFinite(props.artifact.totalDurationMs) &&
      props.artifact.totalDurationMs > 0
    ) {
      return props.artifact.totalDurationMs;
    }
    let peak = 0;
    for (const span of props.artifact.spans) {
      const start = span.startMs !== undefined && Number.isFinite(span.startMs) ? span.startMs : 0;
      const dur =
        span.durationMs !== undefined && Number.isFinite(span.durationMs) ? span.durationMs : 0;
      peak = Math.max(peak, start + dur);
    }
    return peak > 0 ? peak : 1;
  });

  return (
    <div class="flex flex-col gap-3 rounded-xl border border-border bg-card p-3.5 text-card-foreground shadow-xs">
      <div class="flex flex-wrap items-center justify-between gap-2">
        <span class="text-xs font-semibold text-foreground">
          {props.artifact.label ?? "Execution Trace"}
        </span>
        <Show when={formatDurationMs(props.artifact.totalDurationMs)}>
          {(dur) => (
            <Badge variant="secondary" class="font-mono tabular-nums">
              {dur()}
            </Badge>
          )}
        </Show>
      </div>

      <Show
        when={props.artifact.spans.length > 0}
        fallback={<p class="text-xs text-muted-foreground">No trace spans recorded.</p>}
      >
        <ol class="flex flex-col gap-2" aria-label="Trace spans">
          <For each={props.artifact.spans}>
            {(span) => {
              const barStyle = createMemo(() => {
                const total = totalMs();
                const start =
                  span.startMs !== undefined && Number.isFinite(span.startMs)
                    ? Math.max(0, span.startMs)
                    : 0;
                const dur =
                  span.durationMs !== undefined && Number.isFinite(span.durationMs)
                    ? Math.max(0, span.durationMs)
                    : 0;
                const leftPct = Math.min(100, (start / total) * 100);
                const widthPct = Math.max(2, Math.min(100 - leftPct, (dur / total) * 100));
                return {
                  "margin-left": `${leftPct.toFixed(1)}%`,
                  width: `${widthPct.toFixed(1)}%`,
                };
              });

              const statusLabel = () => span.status ?? "ok";
              const isError = () => statusLabel() === "error";

              return (
                <li class="flex flex-col gap-1.5 rounded-lg border border-border/70 bg-muted/30 p-2.5">
                  <div class="flex flex-wrap items-center justify-between gap-2">
                    <div class="flex min-w-0 items-center gap-2">
                      <span class="truncate font-mono text-xs font-medium text-foreground">
                        {span.name}
                      </span>
                      <Show when={span.kind}>
                        {(kind) => (
                          <Badge variant="outline" class="font-mono text-[10px]">
                            {kind()}
                          </Badge>
                        )}
                      </Show>
                    </div>
                    <div class="flex shrink-0 items-center gap-1.5">
                      <Show when={formatDurationMs(span.durationMs)}>
                        {(dur) => (
                          <span class="font-mono text-xs text-muted-foreground tabular-nums">
                            {dur()}
                          </span>
                        )}
                      </Show>
                      {" "}
                      <Badge variant={isError() ? "destructive" : "success"}>
                        {statusLabel()}
                      </Badge>
                      {" "}
                    </div>
                  </div>

                  <div class="h-1.5 w-full overflow-hidden rounded-full bg-muted">
                    <div
                      class={cn(
                        "h-full rounded-full",
                        isError() ? "bg-destructive" : "bg-primary",
                      )}
                      style={barStyle()}
                    />
                  </div>

                  <Show when={span.error}>
                    {(errMsg) => (
                      <p class="text-xs text-destructive">{errMsg()}</p>
                    )}
                  </Show>
                </li>
              );
            }}
          </For>
        </ol>
      </Show>
    </div>
  );
}

/**
 * Multimodal Eval Artifact preview supporting all 7 `EvalArtifact` discriminants with safe URL enforcement.
 *
 * @remarks
 * Image, audio and video URLs pass through `safeArtifactUrl`; `data:` URIs are accepted only with a media type
 * matching the artifact kind, and rejected URLs are never handed to the media element.
 * @example
 * ```tsx
 * import type { EvalArtifact } from "@pelen/kit/eval";
 * import { EvalArtifactPreview } from "@pelen/kit/ui";
 *
 * const artifact: EvalArtifact = {
 *   kind: "image",
 *   url: "https://example.com/renders/cover.png",
 *   alt: "Generated album cover",
 * };
 *
 * const preview = <EvalArtifactPreview artifact={artifact} compact />;
 * ```
 */
export function EvalArtifactPreview(props: EvalArtifactPreviewProps): JSX.Element {
  return (
    <div class={cn("min-w-0", props.class)} data-artifact-kind={props.artifact.kind}>
      <Switch>
        <Match when={props.artifact.kind === "text" ? props.artifact : undefined}>
          {(art) => <TextArtifactBody artifact={art()} />}
        </Match>
        <Match when={props.artifact.kind === "image" ? props.artifact : undefined}>
          {(art) => <ImageArtifactBody artifact={art()} compact={props.compact} />}
        </Match>
        <Match when={props.artifact.kind === "audio" ? props.artifact : undefined}>
          {(art) => <AudioArtifactBody artifact={art()} compact={props.compact} />}
        </Match>
        <Match when={props.artifact.kind === "video" ? props.artifact : undefined}>
          {(art) => <VideoArtifactBody artifact={art()} />}
        </Match>
        <Match when={props.artifact.kind === "transition" ? props.artifact : undefined}>
          {(art) => <TransitionArtifactBody artifact={art()} />}
        </Match>
        <Match when={props.artifact.kind === "json" ? props.artifact : undefined}>
          {(art) => <JsonArtifactBody artifact={art()} />}
        </Match>
        <Match when={props.artifact.kind === "trace" ? props.artifact : undefined}>
          {(art) => <TraceArtifactBody artifact={art()} />}
        </Match>
      </Switch>
    </div>
  );
}
