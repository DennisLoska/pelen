import {
  createEffect,
  createMemo,
  createSignal,
  For,
  on,
  onCleanup,
  Show,
  type JSX,
} from "solid-js";
import { safeMediaUrl } from "../../chat/index.js";
import { cn } from "../cn.js";
import { usePelenUi } from "../i18n/index.js";
import {
  IconAlert,
  IconAudio,
  IconDownload,
  IconPause,
  IconPlay,
  IconVolume,
  IconVolumeMute,
} from "../icons.js";
import { IconButton } from "../primitives/icon-button.js";
import { buildWaveformPeaks, formatMediaTime, waveformBarMotion } from "./media-utils.js";

const PLAYBACK_RATES = [1, 1.25, 1.5, 2] as const;
const WAVEFORM_BARS = 32;
const MINIMAL_WAVEFORM_BARS = 20;

/** Layout mode for {@link AudioPlayer}. */
export type AudioPlayerLayout = "default" | "minimal";

/** Props for {@link AudioPlayer}. */
export interface AudioPlayerProps {
  /** Audio source URL validated with {@link safeMediaUrl}. */
  src: string;
  /** Visual density variant. @default "standalone" */
  variant?: "inline" | "standalone";
  /**
   * Player layout geometry.
   *
   * `"default"` renders the standard `variant` layout (multi-row card for `"standalone"`, inline strip with title and time for `"inline"`).
   * `"minimal"` renders a strictly single-row layout with play/pause on the left, interactive waveform bars in the middle, and secondary controls on the right, exposing `title` and `subtitle` via accessible labels and tooltip without adding a second row.
   *
   * @default "default"
   */
  layout?: AudioPlayerLayout;
  /** Optional track title. */
  title?: string;
  /** Optional secondary subtitle (shown in standalone default layout and tooltip in minimal layout). */
  subtitle?: string;
  /** Optional known duration in seconds used before audio metadata loads. */
  durationSec?: number;
  /** Optional normalized peak amplitudes (`0..1`). Defaults to deterministic peaks (32 bars in default layout, 20 bars in minimal layout). */
  peaks?: readonly number[];
  /** When set, renders a safe download anchor with this filename. */
  downloadName?: string;
  /** Called when the underlying `<audio>` element fires a native `error` event. */
  onError?: () => void;
  /** Additional classes merged onto the root container. */
  class?: string;
}

/**
 * Accessible waveform audio player styled as a visual sibling to {@link VideoPlayer}, with play/pause, hover-preview scrubbing, animated playback waves, rate cycling, mute, download controls, and an optional minimal single-row layout.
 *
 * @example
 * ```tsx
 * import { AudioPlayer } from "@pelen/kit/ui";
 *
 * export function VoiceClip() {
 *   return (
 *     <>
 *       <AudioPlayer
 *         src="https://example.com/audio/narration.wav"
 *         variant="standalone"
 *         title="Scene 01 narration"
 *         subtitle="48 kHz · stereo"
 *         durationSec={18}
 *         downloadName="narration.wav"
 *       />
 *       <AudioPlayer
 *         src="https://example.com/audio/narration.wav"
 *         layout="minimal"
 *         title="Scene 01 narration"
 *         durationSec={18}
 *         downloadName="narration.wav"
 *       />
 *     </>
 *   );
 * }
 * ```
 */
export function AudioPlayer(props: AudioPlayerProps): JSX.Element {
  const ui = usePelenUi();
  const t = () => ui.messages().media;
  let audioEl: HTMLAudioElement | undefined;
  let dragging = false;
  let playRequest = 0;

  const [playing, setPlaying] = createSignal(false);
  const [currentTime, setCurrentTime] = createSignal(0);
  const [loadedDuration, setLoadedDuration] = createSignal(0);
  const [muted, setMuted] = createSignal(false);
  const [rateIndex, setRateIndex] = createSignal(0);
  const [hoverRatio, setHoverRatio] = createSignal<number | null>(null);

  const safeSrc = createMemo(() => safeMediaUrl(props.src));
  const variant = createMemo(() => props.variant ?? "standalone");
  const layout = createMemo<AudioPlayerLayout>(() => props.layout ?? "default");
  const playbackRate = createMemo(() => PLAYBACK_RATES[rateIndex()] ?? 1);
  const trimmedTitle = createMemo(() => props.title?.trim() || undefined);
  const waveformBarCount = createMemo(() =>
    layout() === "minimal" ? MINIMAL_WAVEFORM_BARS : WAVEFORM_BARS,
  );

  const groupLabel = createMemo(() => {
    const title = trimmedTitle();
    if (title) {
      return t().audioPlayerFor ? t().audioPlayerFor!(title) : `Audio player: ${title}`;
    }
    return t().audioPlayer ?? "Audio player";
  });

  const minimalTooltip = createMemo(() => {
    const parts = [trimmedTitle(), props.subtitle?.trim()].filter(
      (part): part is string => Boolean(part),
    );
    return parts.length > 0 ? parts.join(" · ") : undefined;
  });

  const syncAudioProps = (el: HTMLAudioElement): void => {
    const rate = playbackRate();
    el.defaultPlaybackRate = rate;
    el.playbackRate = rate;
    el.muted = muted();
  };

  const pauseAudio = (): void => {
    playRequest += 1;
    if (audioEl) {
      try {
        audioEl.pause();
      } catch {
        // Ignore pause errors in non-media environments.
      }
    }
    setPlaying(false);
  };

  createEffect(
    on(
      safeSrc,
      (src) => {
        dragging = false;
        pauseAudio();
        if (!src) {
          audioEl = undefined;
        }
        setCurrentTime(0);
        setLoadedDuration(0);
      },
      { defer: true },
    ),
  );

  createEffect(
    on(
      [layout, variant],
      () => {
        dragging = false;
        setHoverRatio(null);
      },
      { defer: true },
    ),
  );

  createEffect(() => {
    const src = safeSrc();
    const rate = playbackRate();
    const isMuted = muted();
    if (!src || !audioEl) return;
    audioEl.defaultPlaybackRate = rate;
    audioEl.playbackRate = rate;
    audioEl.muted = isMuted;
  });

  onCleanup(() => {
    pauseAudio();
    audioEl = undefined;
  });

  const effectiveDuration = createMemo(() => {
    const loaded = loadedDuration();
    if (Number.isFinite(loaded) && loaded > 0) return loaded;
    const hint = props.durationSec;
    return hint !== undefined && Number.isFinite(hint) && hint > 0 ? hint : 0;
  });

  const peaks = createMemo(() =>
    buildWaveformPeaks(`${props.src}|${props.title ?? ""}`, props.peaks, waveformBarCount()),
  );
  const progressRatio = createMemo(() => {
    const dur = effectiveDuration();
    return dur > 0 ? Math.min(1, Math.max(0, currentTime() / dur)) : 0;
  });

  const syncDuration = (el: HTMLAudioElement): void => {
    if (Number.isFinite(el.duration) && el.duration > 0) setLoadedDuration(el.duration);
  };

  const seekTo = (nextSeconds: number): void => {
    const max = effectiveDuration();
    const clamped = max > 0 ? Math.min(max, Math.max(0, nextSeconds)) : 0;
    setCurrentTime(clamped);
    if (!audioEl) return;
    try {
      audioEl.currentTime = clamped;
    } catch {
      // Ignore seek errors before media metadata is ready.
    }
  };

  const togglePlay = (): void => {
    if (!audioEl) return;
    if (playing()) {
      pauseAudio();
      return;
    }
    playRequest += 1;
    const request = playRequest;
    setPlaying(true);
    try {
      const result = audioEl.play();
      if (result && typeof result.catch === "function") {
        result.catch(() => {
          if (request === playRequest) {
            setPlaying(false);
          }
        });
      }
    } catch {
      if (request === playRequest) {
        setPlaying(false);
      }
    }
  };

  const toggleMute = (): void => {
    const next = !muted();
    setMuted(next);
    if (audioEl) audioEl.muted = next;
  };

  const cycleRate = (): void => {
    const nextIndex = (rateIndex() + 1) % PLAYBACK_RATES.length;
    setRateIndex(nextIndex);
    const nextRate = PLAYBACK_RATES[nextIndex] ?? 1;
    if (audioEl) {
      audioEl.defaultPlaybackRate = nextRate;
      audioEl.playbackRate = nextRate;
    }
  };

  const ratioFromPointer = (el: HTMLDivElement, clientX: number): number | null => {
    const rect = el.getBoundingClientRect();
    if (rect.width <= 0) return null;
    return Math.min(1, Math.max(0, (clientX - rect.left) / rect.width));
  };

  const seekFromPointer = (el: HTMLDivElement, clientX: number): void => {
    const ratio = ratioFromPointer(el, clientX);
    if (ratio === null) return;
    seekTo(ratio * effectiveDuration());
  };

  const handleSliderKeyDown: JSX.EventHandler<HTMLDivElement, KeyboardEvent> = (event) => {
    if (event.altKey || event.ctrlKey || event.metaKey) return;
    const dur = effectiveDuration();
    const step = Math.max(1, Math.min(5, dur > 0 ? Math.round(dur / 12) : 5));
    const targets: Record<string, number> = {
      ArrowRight: currentTime() + step,
      ArrowUp: currentTime() + step,
      ArrowLeft: currentTime() - step,
      ArrowDown: currentTime() - step,
      PageUp: currentTime() + step * 2,
      PageDown: currentTime() - step * 2,
      Home: 0,
      End: dur,
    };
    const next = targets[event.key];
    if (next !== undefined) {
      event.preventDefault();
      seekTo(next);
    }
  };

  const renderWaveform = (density: "tall" | "inline" | "minimal"): JSX.Element => (
    <div
      role="slider"
      tabIndex={0}
      data-audio-waveform=""
      data-playing={playing() ? "true" : "false"}
      aria-label={trimmedTitle() ? t().seekMedia(trimmedTitle()!) : t().audioTimeline}
      aria-valuemin={0}
      aria-valuemax={Math.round(effectiveDuration())}
      aria-valuenow={Math.round(currentTime())}
      aria-valuetext={t().timeOf(formatMediaTime(currentTime()), formatMediaTime(effectiveDuration()))}
      onKeyDown={handleSliderKeyDown}
      onPointerDown={(e) => {
        if (e.button !== 0) return;
        try {
          e.currentTarget.setPointerCapture?.(e.pointerId);
        } catch {
          // Ignore capture errors on synthetic or unsupported pointer events.
        }
        dragging = true;
        seekFromPointer(e.currentTarget, e.clientX);
      }}
      onPointerMove={(e) => {
        setHoverRatio(ratioFromPointer(e.currentTarget, e.clientX));
        if (dragging) seekFromPointer(e.currentTarget, e.clientX);
      }}
      onPointerLeave={() => setHoverRatio(null)}
      onPointerUp={() => {
        dragging = false;
      }}
      onPointerCancel={() => {
        dragging = false;
      }}
      onLostPointerCapture={() => {
        dragging = false;
      }}
      class={cn(
        "relative flex min-w-0 flex-1 cursor-pointer items-center rounded-md px-1 py-1 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
        density === "tall"
          ? "h-12"
          : density === "minimal"
            ? "h-8"
            : "h-7",
      )}
    >
      <div
        class={cn(
          "flex h-full min-w-0 flex-1 items-center overflow-hidden",
          density === "minimal" ? "gap-[2px]" : "gap-[3px]",
        )}
      >
        <For each={peaks()}>
          {(amp, idx) => {
            const motion = waveformBarMotion(idx());
            const barPos = () => (idx() + 0.5) / waveformBarCount();
            const isPlayed = () => progressRatio() > 0 && barPos() <= progressRatio();
            const isHovered = () => {
              const h = hoverRatio();
              return h !== null && barPos() <= h && !isPlayed();
            };
            return (
              <span
                aria-hidden="true"
                data-waveform-bar=""
                data-played={isPlayed() ? "true" : "false"}
                class={cn(
                  "block min-w-0 flex-1 origin-center rounded-full transition-colors duration-150",
                  playing() &&
                    "animate-[pelen-audio-wave_760ms_ease-in-out_infinite] motion-reduce:animate-none",
                  isPlayed()
                    ? "bg-primary"
                    : isHovered()
                      ? "bg-primary/45"
                      : "bg-muted-foreground/25",
                )}
                style={{
                  height: `${Math.round(amp * 100)}%`,
                  "animation-duration": playing() ? `${motion.durationMs}ms` : undefined,
                  "animation-delay": playing() ? `${motion.delayMs}ms` : undefined,
                }}
              />
            );
          }}
        </For>
      </div>
      <Show when={progressRatio() > 0}>
        <span
          aria-hidden="true"
          class="pointer-events-none absolute inset-y-1 w-0.5 -translate-x-1/2 rounded-full bg-primary shadow-xs"
          style={{ left: `${progressRatio() * 100}%` }}
        />
      </Show>
    </div>
  );

  return (
    <Show
      when={safeSrc()}
      fallback={
        <div
          role="status"
          class={cn(
            "flex items-center gap-2 rounded-xl border border-destructive/30 bg-destructive/5 px-3.5 py-3 text-xs text-destructive",
            props.class,
          )}
        >
          <IconAlert size={15} class="shrink-0" />
          <span>{t().audioUnavailable}</span>
        </div>
      }
    >
      {(validSrc) => (
        <div
          role={layout() === "minimal" ? "group" : undefined}
          aria-label={layout() === "minimal" ? groupLabel() : undefined}
          title={layout() === "minimal" ? minimalTooltip() : undefined}
          data-variant={variant()}
          data-layout={layout()}
          data-playing={playing() ? "true" : "false"}
          class={cn(
            layout() === "minimal"
              ? cn(
                  "flex min-w-0 flex-nowrap items-center gap-2 rounded-xl border",
                  variant() === "standalone"
                    ? "border-border/80 bg-card px-3 py-2 text-card-foreground shadow-sm"
                    : "border-border/75 bg-muted/40 px-2.5 py-1.5 text-foreground",
                )
              : variant() === "standalone"
                ? "flex flex-col gap-3 rounded-xl border border-border/80 bg-card p-4 text-card-foreground shadow-sm"
                : "flex items-center gap-2.5 rounded-xl border border-border/75 bg-muted/40 px-3 py-2 text-foreground",
            props.class,
          )}
        >
          <audio
            ref={(el) => {
              audioEl = el;
              syncAudioProps(el);
            }}
            src={validSrc()}
            preload="metadata"
            onPlay={() => setPlaying(true)}
            onPause={() => setPlaying(false)}
            onEnded={() => setPlaying(false)}
            onTimeUpdate={(e) => setCurrentTime(e.currentTarget.currentTime)}
            onLoadedMetadata={(e) => {
              syncDuration(e.currentTarget);
              syncAudioProps(e.currentTarget);
            }}
            onDurationChange={(e) => syncDuration(e.currentTarget)}
            onError={() => {
              setPlaying(false);
              props.onError?.();
            }}
          />

          <Show
            when={layout() === "minimal"}
            fallback={
              <Show
                when={variant() === "standalone"}
                fallback={
                  <div class="flex min-w-0 flex-1 items-center gap-2.5">
                    <IconButton
                      type="button"
                      variant="default"
                      size="xs"
                      label={playing() ? t().pauseAudio : t().playAudio}
                      onClick={togglePlay}
                      class="shrink-0 rounded-full shadow-xs"
                    >
                      <Show when={playing()} fallback={<IconPlay size={13} class="translate-x-0.5 fill-current" />}>
                        <IconPause size={13} class="fill-current" />
                      </Show>
                    </IconButton>

                    <Show when={props.title}>
                      <span class="max-w-32 shrink-0 truncate text-xs font-medium text-foreground">
                        {props.title}
                      </span>
                    </Show>

                    {renderWaveform("inline")}

                    <span class="shrink-0 font-mono text-xs text-muted-foreground tabular-nums">
                      {`${formatMediaTime(currentTime())} / ${formatMediaTime(effectiveDuration())}`}
                    </span>

                    <button
                      type="button"
                      aria-label={t().playbackRateAria(playbackRate())}
                      onClick={cycleRate}
                      class="inline-flex h-6 shrink-0 cursor-pointer items-center justify-center rounded-full border border-border/80 bg-background/80 px-2 font-mono text-[11px] font-medium text-foreground tabular-nums transition-colors hover:bg-accent hover:text-accent-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                    >
                      {`${playbackRate()}x`}
                    </button>

                    <IconButton
                      type="button"
                      variant="ghost"
                      size="xs"
                      label={muted() ? t().unmuteAudio : t().muteAudio}
                      onClick={toggleMute}
                      class="shrink-0 rounded-full"
                    >
                      <Show when={muted()} fallback={<IconVolume size={15} />}>
                        <IconVolumeMute size={15} />
                      </Show>
                    </IconButton>

                    <Show when={props.downloadName}>
                      {(fileName) => (
                        <a
                          href={validSrc()}
                          download={fileName()}
                          aria-label={t().download(trimmedTitle() ?? fileName())}
                          class="inline-flex size-6 shrink-0 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-accent hover:text-accent-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                        >
                          <IconDownload size={14} />
                        </a>
                      )}
                    </Show>
                  </div>
                }
              >
                <Show when={props.title || props.subtitle}>
                  <div class="flex items-start justify-between gap-3">
                    <div class="flex min-w-0 flex-col gap-0.5">
                      <Show when={props.title}>
                        <span class="truncate text-sm font-semibold tracking-tight text-foreground">
                          {props.title}
                        </span>
                      </Show>
                      <Show when={props.subtitle}>
                        <span class="truncate text-xs text-muted-foreground">{props.subtitle}</span>
                      </Show>
                    </div>
                    <span
                      aria-hidden="true"
                      class="inline-flex size-8 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-primary"
                    >
                      <IconAudio size={15} />
                    </span>
                  </div>
                </Show>

                <div class="flex items-center rounded-lg bg-muted/40 px-2.5 py-2 ring-1 ring-inset ring-border/50">
                  {renderWaveform("tall")}
                </div>

                <div class="flex items-center justify-between gap-2">
                  <div class="flex items-center gap-2.5">
                    <IconButton
                      type="button"
                      variant="default"
                      size="sm"
                      label={playing() ? t().pauseAudio : t().playAudio}
                      onClick={togglePlay}
                      class="shrink-0 rounded-full shadow-xs"
                    >
                      <Show when={playing()} fallback={<IconPlay size={14} class="translate-x-0.5 fill-current" />}>
                        <IconPause size={14} class="fill-current" />
                      </Show>
                    </IconButton>

                    <span class="font-mono text-xs text-muted-foreground tabular-nums">
                      {`${formatMediaTime(currentTime())} / ${formatMediaTime(effectiveDuration())}`}
                    </span>
                  </div>

                  <div class="flex items-center gap-1.5">
                    <button
                      type="button"
                      aria-label={t().playbackRateAria(playbackRate())}
                      onClick={cycleRate}
                      class="inline-flex h-7 shrink-0 cursor-pointer items-center justify-center rounded-full border border-border/80 bg-muted/40 px-2.5 font-mono text-xs font-medium text-foreground tabular-nums transition-colors hover:bg-accent hover:text-accent-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                    >
                      {`${playbackRate()}x`}
                    </button>

                    <IconButton
                      type="button"
                      variant="ghost"
                      size="xs"
                      label={muted() ? t().unmuteAudio : t().muteAudio}
                      onClick={toggleMute}
                      class="shrink-0 rounded-full"
                    >
                      <Show when={muted()} fallback={<IconVolume size={15} />}>
                        <IconVolumeMute size={15} />
                      </Show>
                    </IconButton>

                    <Show when={props.downloadName}>
                      {(fileName) => (
                        <a
                          href={validSrc()}
                          download={fileName()}
                          aria-label={t().download(trimmedTitle() ?? fileName())}
                          class="inline-flex size-7 shrink-0 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-accent hover:text-accent-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                        >
                          <IconDownload size={14} />
                        </a>
                      )}
                    </Show>
                  </div>
                </div>
              </Show>
            }
          >
            <IconButton
              type="button"
              variant="default"
              size="sm"
              touchTarget="compact"
              label={playing() ? t().pauseAudio : t().playAudio}
              onClick={togglePlay}
              class="shrink-0 rounded-full shadow-xs"
            >
              <Show when={playing()} fallback={<IconPlay size={14} class="translate-x-0.5 fill-current" />}>
                <IconPause size={14} class="fill-current" />
              </Show>
            </IconButton>

            {renderWaveform("minimal")}

            <div class="flex shrink-0 items-center gap-1">
              <button
                type="button"
                aria-label={t().playbackRateAria(playbackRate())}
                onClick={cycleRate}
                class="inline-flex h-7 shrink-0 cursor-pointer items-center justify-center rounded-full border border-border/80 bg-muted/40 px-2 font-mono text-[11px] font-medium text-foreground tabular-nums transition-colors hover:bg-accent hover:text-accent-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                {`${playbackRate()}x`}
              </button>

              <IconButton
                type="button"
                variant="ghost"
                size="xs"
                label={muted() ? t().unmuteAudio : t().muteAudio}
                onClick={toggleMute}
                class="size-7 shrink-0 rounded-full"
              >
                <Show when={muted()} fallback={<IconVolume size={15} />}>
                  <IconVolumeMute size={15} />
                </Show>
              </IconButton>

              <Show when={props.downloadName}>
                {(fileName) => (
                  <a
                    href={validSrc()}
                    download={fileName()}
                    aria-label={t().download(trimmedTitle() ?? fileName())}
                    class="inline-flex size-7 shrink-0 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-accent hover:text-accent-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  >
                    <IconDownload size={14} />
                  </a>
                )}
              </Show>
            </div>
          </Show>
        </div>
      )}
    </Show>
  );
}
