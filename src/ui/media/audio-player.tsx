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
import { IconAlert, IconDownload, IconPause, IconPlay, IconVolume, IconVolumeMute } from "../icons.js";
import { IconButton } from "../primitives/icon-button.js";
import { buildWaveformPeaks, formatMediaTime } from "./media-utils.js";

const PLAYBACK_RATES = [1, 1.25, 1.5, 2] as const;
const WAVEFORM_BARS = 32;

/** Props for {@link AudioPlayer}. */
export interface AudioPlayerProps {
  /** Audio source URL validated with {@link safeMediaUrl}. */
  src: string;
  /** Visual density variant. @default "standalone" */
  variant?: "inline" | "standalone";
  /** Optional track title. */
  title?: string;
  /** Optional secondary subtitle (shown in standalone variant). */
  subtitle?: string;
  /** Optional known duration in seconds used before audio metadata loads. */
  durationSec?: number;
  /** Optional normalized peak amplitudes (`0..1`). Defaults to deterministic 32-bar peaks. */
  peaks?: readonly number[];
  /** When set, renders a safe download anchor with this filename. */
  downloadName?: string;
  /** Called when the underlying `<audio>` element fires a native `error` event. */
  onError?: () => void;
  /** Additional classes merged onto the root container. */
  class?: string;
}

/**
 * Accessible waveform audio player with play/pause, scrubbing, rate cycling, and mute controls.
 *
 * @example
 * ```tsx
 * import { AudioPlayer } from "@pelen/kit/ui";
 *
 * export function VoiceClip() {
 *   return (
 *     <AudioPlayer
 *       src="https://example.com/audio/narration.wav"
 *       variant="standalone"
 *       title="Scene 01 narration"
 *       subtitle="48 kHz · stereo"
 *       durationSec={18}
 *       downloadName="narration.wav"
 *     />
 *   );
 * }
 * ```
 */
export function AudioPlayer(props: AudioPlayerProps): JSX.Element {
  let audioEl: HTMLAudioElement | undefined;
  let dragging = false;

  const [playing, setPlaying] = createSignal(false);
  const [currentTime, setCurrentTime] = createSignal(0);
  const [loadedDuration, setLoadedDuration] = createSignal(0);
  const [muted, setMuted] = createSignal(false);
  const [rateIndex, setRateIndex] = createSignal(0);

  const safeSrc = createMemo(() => safeMediaUrl(props.src));
  const variant = createMemo(() => props.variant ?? "standalone");
  const playbackRate = createMemo(() => PLAYBACK_RATES[rateIndex()] ?? 1);

  const syncAudioProps = (el: HTMLAudioElement): void => {
    const rate = playbackRate();
    el.defaultPlaybackRate = rate;
    el.playbackRate = rate;
    el.muted = muted();
  };

  createEffect(
    on(
      safeSrc,
      (src) => {
        dragging = false;
        if (audioEl) {
          try {
            audioEl.pause();
          } catch {
            // Ignore pause errors in non-media environments.
          }
          if (!src) {
            audioEl = undefined;
          }
        }
        setPlaying(false);
        setCurrentTime(0);
        setLoadedDuration(0);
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
    if (audioEl) {
      try {
        audioEl.pause();
      } catch {
        // Ignore pause errors in non-media environments.
      }
      audioEl = undefined;
    }
  });

  const effectiveDuration = createMemo(() => {
    const loaded = loadedDuration();
    if (Number.isFinite(loaded) && loaded > 0) return loaded;
    const hint = props.durationSec;
    return hint !== undefined && Number.isFinite(hint) && hint > 0 ? hint : 0;
  });

  const peaks = createMemo(() =>
    buildWaveformPeaks(`${props.src}|${props.title ?? ""}`, props.peaks, WAVEFORM_BARS),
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
      audioEl.pause();
      setPlaying(false);
      return;
    }
    setPlaying(true);
    try {
      const result = audioEl.play();
      if (result && typeof result.catch === "function") result.catch(() => setPlaying(false));
    } catch {
      setPlaying(false);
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

  const seekFromPointer = (el: HTMLDivElement, clientX: number): void => {
    const rect = el.getBoundingClientRect();
    if (rect.width <= 0) return;
    seekTo(Math.min(1, Math.max(0, (clientX - rect.left) / rect.width)) * effectiveDuration());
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

  return (
    <Show
      when={safeSrc()}
      fallback={
        <div
          role="status"
          class={cn(
            "flex items-center gap-2 rounded-lg border border-destructive/30 bg-destructive/5 px-3 py-2.5 text-xs text-destructive",
            props.class,
          )}
        >
          <IconAlert size={15} class="shrink-0" />
          <span>Audio unavailable: invalid or unsafe audio source URL.</span>
        </div>
      }
    >
      {(validSrc) => (
        <div
          data-variant={variant()}
          class={cn(
            variant() === "standalone"
              ? "flex flex-col gap-3 rounded-xl border border-border bg-card p-4 text-card-foreground shadow-xs"
              : "flex items-center gap-2.5 rounded-lg border border-border bg-muted/40 px-3 py-2 text-foreground",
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

          <Show when={variant() === "standalone" && (props.title || props.subtitle)}>
            <div class="flex min-w-0 flex-col gap-0.5">
              <Show when={props.title}>
                <span class="truncate text-sm font-semibold text-foreground">{props.title}</span>
              </Show>
              <Show when={props.subtitle}>
                <span class="truncate text-xs text-muted-foreground">{props.subtitle}</span>
              </Show>
            </div>
          </Show>

          <div class="flex min-w-0 flex-1 items-center gap-2.5">
            <IconButton
              type="button"
              variant="default"
              size={variant() === "inline" ? "xs" : "sm"}
              label={playing() ? "Pause audio" : "Play audio"}
              onClick={togglePlay}
              class="shrink-0 rounded-full"
            >
              <Show when={playing()} fallback={<IconPlay size={14} />}>
                <IconPause size={14} />
              </Show>
            </IconButton>

            <Show when={variant() === "inline" && props.title}>
              <span class="max-w-32 shrink-0 truncate text-xs font-medium text-foreground">
                {props.title}
              </span>
            </Show>

            <div
              role="slider"
              tabIndex={0}
              aria-label={props.title ? `Seek ${props.title}` : "Audio timeline"}
              aria-valuemin={0}
              aria-valuemax={Math.round(effectiveDuration())}
              aria-valuenow={Math.round(currentTime())}
              aria-valuetext={`${formatMediaTime(currentTime())} of ${formatMediaTime(effectiveDuration())}`}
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
              onPointerMove={(e) => { if (dragging) seekFromPointer(e.currentTarget, e.clientX); }}
              onPointerUp={() => { dragging = false; }}
              onPointerCancel={() => { dragging = false; }}
              onLostPointerCapture={() => { dragging = false; }}
              class={cn(
                "flex min-w-0 flex-1 cursor-pointer items-center gap-0.5 rounded px-1 py-1 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                variant() === "inline" ? "h-7" : "h-9",
              )}
            >
              <For each={peaks()}>
                {(amp, idx) => (
                  <span
                    aria-hidden="true"
                    class={cn(
                      "flex-1 rounded-full transition-colors",
                      progressRatio() > 0 && (idx() + 0.5) / WAVEFORM_BARS <= progressRatio()
                        ? "bg-primary"
                        : "bg-muted-foreground/30",
                    )}
                    style={{ height: `${Math.round(amp * 100)}%` }}
                  />
                )}
              </For>
            </div>

            <span class="shrink-0 font-mono text-xs text-muted-foreground tabular-nums">
              {`${formatMediaTime(currentTime())} / ${formatMediaTime(effectiveDuration())}`}
            </span>

            <button
              type="button"
              aria-label={`Playback rate ${playbackRate()}x`}
              onClick={cycleRate}
              class="inline-flex h-7 shrink-0 cursor-pointer items-center justify-center rounded-md border border-border bg-background px-1.5 font-mono text-xs font-medium text-foreground tabular-nums transition-colors hover:bg-accent hover:text-accent-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              {`${playbackRate()}x`}
            </button>

            <IconButton
              type="button"
              variant="ghost"
              size="xs"
              label={muted() ? "Unmute audio" : "Mute audio"}
              onClick={toggleMute}
              class="shrink-0"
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
                  aria-label={`Download ${props.title ?? fileName()}`}
                  class="inline-flex size-6 shrink-0 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-accent hover:text-accent-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                >
                  <IconDownload size={14} />
                </a>
              )}
            </Show>
          </div>
        </div>
      )}
    </Show>
  );
}
