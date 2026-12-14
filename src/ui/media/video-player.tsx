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
import { safeArtifactUrl } from "../../eval/index.js";
import { cn } from "../cn.js";
import {
  IconAlert,
  IconChevronLeft,
  IconChevronRight,
  IconDownload,
  IconPause,
  IconPlay,
  IconVolume,
  IconVolumeMute,
} from "../icons.js";
import { IconButton } from "../primitives/icon-button.js";
import { formatMediaTime } from "./media-utils.js";

const PLAYBACK_RATES = [0.5, 1, 1.5, 2] as const;
const DEFAULT_FPS = 24;

/** Props for {@link VideoPlayer}. */
export interface VideoPlayerProps {
  /** Video source URL validated with {@link safeArtifactUrl}. */
  src: string;
  /** Optional poster image URL validated with {@link safeArtifactUrl}. */
  poster?: string;
  /** Optional clip title shown in the player header. */
  title?: string;
  /** Optional secondary subtitle shown below the title. */
  subtitle?: string;
  /** Frame rate used by `-1 frame` / `+1 frame` stepping controls. @default 24 */
  fps?: number;
  /** Optional known duration in seconds used before media metadata loads. */
  durationSec?: number;
  /** Muted state; reactive prop updates sync to the player. @default false */
  muted?: boolean;
  /** Enables native looping on the underlying `<video>` element. @default false */
  loop?: boolean;
  /** When set, renders a safe download link with this filename. */
  downloadName?: string;
  /** Called when the underlying `<video>` element fires a native `error` event. */
  onError?: () => void;
  /** Additional classes merged onto the root container. */
  class?: string;
}

function sanitizeVideoSrc(url: string): string | null {
  const safe = safeArtifactUrl(url, { allowDataUri: true });
  if (!safe) return null;
  const lower = safe.toLowerCase();
  if (lower.startsWith("data:") && !lower.startsWith("data:video/")) {
    return null;
  }
  return safe;
}

function sanitizePosterUrl(url: string | undefined): string | undefined {
  if (!url) return undefined;
  const safe = safeArtifactUrl(url, { allowDataUri: true });
  if (!safe) return undefined;
  const lower = safe.toLowerCase();
  if (lower.startsWith("data:") && !lower.startsWith("data:image/")) {
    return undefined;
  }
  return safe;
}

/**
 * Themed HTML5 video player with URL sanitization, playback rate, mute, scrub timeline, and ±1 frame stepping.
 *
 * @example
 * ```tsx
 * import { VideoPlayer } from "@pelen/kit/ui";
 *
 * export function TransitionClip() {
 *   return (
 *     <VideoPlayer
 *       src="https://example.com/media/transition-clip.mp4"
 *       poster="https://example.com/media/transition-poster.png"
 *       title="Scene 04 transition"
 *       subtitle="24 fps · 1080p"
 *       fps={24}
 *       durationSec={6}
 *       loop
 *     />
 *   );
 * }
 * ```
 */
export function VideoPlayer(props: VideoPlayerProps): JSX.Element {
  let videoEl: HTMLVideoElement | undefined;

  const [playing, setPlaying] = createSignal(false);
  const [currentTime, setCurrentTime] = createSignal(0);
  const [loadedDuration, setLoadedDuration] = createSignal(0);
  const [muted, setMuted] = createSignal(Boolean(props.muted));
  const [playbackRate, setPlaybackRate] = createSignal<number>(1);

  const safeSrc = createMemo(() => sanitizeVideoSrc(props.src));
  const safePoster = createMemo(() => sanitizePosterUrl(props.poster));
  const effectiveFps = createMemo(() =>
    props.fps !== undefined && Number.isFinite(props.fps) && props.fps > 0
      ? props.fps
      : DEFAULT_FPS,
  );

  const effectiveDuration = createMemo(() => {
    const loaded = loadedDuration();
    if (Number.isFinite(loaded) && loaded > 0) return loaded;
    const hint = props.durationSec;
    return hint !== undefined && Number.isFinite(hint) && hint > 0 ? hint : 0;
  });

  const syncVideoProps = (el: HTMLVideoElement): void => {
    const rate = playbackRate();
    el.defaultPlaybackRate = rate;
    el.playbackRate = rate;
    el.muted = muted();
  };

  createEffect(
    on(
      () => props.muted,
      (m) => {
        if (m !== undefined) {
          setMuted(m);
          if (videoEl) videoEl.muted = m;
        }
      },
      { defer: true },
    ),
  );

  createEffect(
    on(
      safeSrc,
      (src) => {
        if (videoEl) {
          try {
            videoEl.pause();
          } catch {
            // Ignore pause errors in non-media environments.
          }
          if (!src) {
            videoEl = undefined;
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
    if (!src || !videoEl) return;
    videoEl.defaultPlaybackRate = rate;
    videoEl.playbackRate = rate;
    videoEl.muted = isMuted;
  });

  onCleanup(() => {
    if (videoEl) {
      try {
        videoEl.pause();
      } catch {
        // Ignore pause errors in non-media environments.
      }
      videoEl = undefined;
    }
  });

  const syncDuration = (el: HTMLVideoElement): void => {
    if (Number.isFinite(el.duration) && el.duration > 0) {
      setLoadedDuration(el.duration);
    }
  };

  const seekTo = (nextSeconds: number): void => {
    if (!Number.isFinite(nextSeconds)) return;
    const dur = effectiveDuration();
    const clamped = dur > 0 ? Math.min(dur, Math.max(0, nextSeconds)) : Math.max(0, nextSeconds);
    setCurrentTime(clamped);
    if (!videoEl) return;
    try {
      videoEl.currentTime = clamped;
    } catch {
      // Ignore seek errors before media metadata is ready.
    }
  };

  const togglePlay = (): void => {
    if (!videoEl) return;
    if (playing()) {
      videoEl.pause();
      setPlaying(false);
      return;
    }
    setPlaying(true);
    try {
      const result = videoEl.play();
      if (result && typeof result.catch === "function") {
        result.catch(() => setPlaying(false));
      }
    } catch {
      setPlaying(false);
    }
  };

  const toggleMute = (): void => {
    const next = !muted();
    setMuted(next);
    if (videoEl) {
      videoEl.muted = next;
    }
  };

  const handleRateChange = (rawValue: string): void => {
    const parsed = Number.parseFloat(rawValue);
    if (!Number.isFinite(parsed) || parsed <= 0) return;
    setPlaybackRate(parsed);
    if (videoEl) {
      videoEl.defaultPlaybackRate = parsed;
      videoEl.playbackRate = parsed;
    }
  };

  const stepFrame = (direction: -1 | 1): void => {
    if (playing()) {
      try {
        videoEl?.pause();
      } catch {
        // Ignore pause errors in non-media environments.
      }
      setPlaying(false);
    }
    const delta = direction / effectiveFps();
    const base =
      videoEl && Number.isFinite(videoEl.currentTime) ? videoEl.currentTime : currentTime();
    seekTo(base + delta);
  };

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
          <span>Video unavailable: invalid or unsafe video source URL.</span>
        </div>
      }
    >
      {(validSrc) => (
        <div
          class={cn(
            "flex flex-col overflow-hidden rounded-xl border border-border bg-card text-card-foreground shadow-xs",
            props.class,
          )}
        >
          <Show when={props.title || props.subtitle}>
            <div class="flex min-w-0 flex-col gap-0.5 border-b border-border px-4 py-2.5">
              <Show when={props.title}>
                <span class="truncate text-sm font-semibold text-foreground">{props.title}</span>
              </Show>
              <Show when={props.subtitle}>
                <span class="truncate text-xs text-muted-foreground">{props.subtitle}</span>
              </Show>
            </div>
          </Show>

          <div class="relative bg-muted">
            <video
              ref={(el) => {
                videoEl = el;
                syncVideoProps(el);
              }}
              src={validSrc()}
              poster={safePoster()}
              loop={props.loop}
              preload="metadata"
              playsinline
              onPlay={() => setPlaying(true)}
              onPause={() => setPlaying(false)}
              onEnded={() => setPlaying(false)}
              onTimeUpdate={(e) => setCurrentTime(e.currentTarget.currentTime)}
              onLoadedMetadata={(e) => {
                syncDuration(e.currentTarget);
                syncVideoProps(e.currentTarget);
              }}
              onDurationChange={(e) => syncDuration(e.currentTarget)}
              onError={() => {
                setPlaying(false);
                props.onError?.();
              }}
              class="block max-h-96 w-full object-contain"
            />
          </div>

          <div class="flex flex-col gap-2 border-t border-border bg-card px-3.5 py-2.5">
            <div class="flex items-center gap-2.5">
              <input
                type="range"
                min={0}
                max={effectiveDuration()}
                step={1 / effectiveFps()}
                disabled={effectiveDuration() === 0}
                value={
                  effectiveDuration() > 0
                    ? Math.min(effectiveDuration(), Math.max(0, currentTime()))
                    : 0
                }
                aria-label={props.title ? `Seek ${props.title}` : "Video timeline"}
                aria-valuetext={`${formatMediaTime(currentTime())} of ${formatMediaTime(effectiveDuration())}`}
                onInput={(e) => seekTo(Number.parseFloat(e.currentTarget.value))}
                onChange={(e) => seekTo(Number.parseFloat(e.currentTarget.value))}
                class="h-1.5 min-w-0 flex-1 cursor-pointer accent-primary disabled:cursor-not-allowed disabled:opacity-50"
              />
              <span class="shrink-0 font-mono text-xs text-muted-foreground tabular-nums">
                {`${formatMediaTime(currentTime())} / ${formatMediaTime(effectiveDuration())}`}
              </span>
            </div>

            <div class="flex flex-wrap items-center justify-between gap-2">
              <div class="flex items-center gap-1.5">
                <IconButton
                  type="button"
                  variant="default"
                  size="xs"
                  label={playing() ? "Pause video" : "Play video"}
                  onClick={togglePlay}
                  class="rounded-full"
                >
                  <Show when={playing()} fallback={<IconPlay size={13} />}>
                    <IconPause size={13} />
                  </Show>
                </IconButton>

                <button
                  type="button"
                  aria-label="-1 frame"
                  title={`Previous frame (-1/${effectiveFps()}s)`}
                  onClick={() => stepFrame(-1)}
                  class="inline-flex h-7 cursor-pointer items-center gap-0.5 rounded-md border border-border bg-background px-1.5 font-mono text-xs text-foreground transition-colors hover:bg-accent hover:text-accent-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                >
                  <IconChevronLeft size={12} />
                  <span>-1f</span>
                </button>

                <button
                  type="button"
                  aria-label="+1 frame"
                  title={`Next frame (+1/${effectiveFps()}s)`}
                  onClick={() => stepFrame(1)}
                  class="inline-flex h-7 cursor-pointer items-center gap-0.5 rounded-md border border-border bg-background px-1.5 font-mono text-xs text-foreground transition-colors hover:bg-accent hover:text-accent-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                >
                  <span>+1f</span>
                  <IconChevronRight size={12} />
                </button>
              </div>

              <div class="flex items-center gap-1.5">
                <select
                  aria-label="Playback rate"
                  value={String(playbackRate())}
                  onChange={(e) => handleRateChange(e.currentTarget.value)}
                  class="h-7 cursor-pointer rounded-md border border-border bg-background px-1.5 font-mono text-xs text-foreground tabular-nums transition-colors hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                >
                  <For each={PLAYBACK_RATES}>
                    {(rate) => <option value={String(rate)}>{`${rate}x`}</option>}
                  </For>
                </select>

                <IconButton
                  type="button"
                  variant="ghost"
                  size="xs"
                  label={muted() ? "Unmute video" : "Mute video"}
                  onClick={toggleMute}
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
          </div>
        </div>
      )}
    </Show>
  );
}
