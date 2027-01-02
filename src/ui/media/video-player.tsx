import { Popover as KobaltePopover } from "@kobalte/core/popover";
import {
  createEffect,
  createMemo,
  createSignal,
  For,
  on,
  onCleanup,
  Show,
  untrack,
  type JSX,
} from "solid-js";
import { safeMediaUrl } from "../../chat/index.js";
import { safeArtifactUrl } from "../../eval/index.js";
import { cn } from "../cn.js";
import { usePelenUi } from "../i18n/index.js";
import {
  IconAlert,
  IconCheck,
  IconDownload,
  IconMaximize,
  IconPause,
  IconPlay,
  IconSliders,
  IconVolume,
  IconVolumeMute,
} from "../icons.js";
import { formatMediaTime } from "./media-utils.js";

const PLAYBACK_RATES = [0.5, 1, 1.25, 1.5, 2] as const;
const DEFAULT_SKIP_SECONDS = 10;
const SKIP_CHOICES = [5, 10] as const;
const SETTINGS_OPTION_CLASS =
  "inline-flex cursor-pointer items-center justify-center rounded-md font-mono text-[11px] tabular-nums transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary";
const CONTROLS_IDLE_MS = 2500;
const HAVE_METADATA = 1;
const BLOB_SCHEME_RE = /^\s*blob:/i;
const CONTROL_BUTTON_CLASS =
  "inline-flex shrink-0 min-h-11 min-w-11 cursor-pointer items-center justify-center rounded-full text-white transition-colors hover:bg-white/15 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary md:min-h-0 md:min-w-0 md:size-8";
const SETTINGS_ROW_CLASS = "min-h-11 md:min-h-0 md:h-7";
const SKIP_BUTTON_CLASS = cn(CONTROL_BUTTON_CLASS, "font-mono text-[11px] tabular-nums");

/** Props for {@link VideoPlayer}. */
export interface VideoPlayerProps {
  /** Video source URL accepting `http(s):`, root-relative, or `data:video/*` URLs validated with {@link safeArtifactUrl}, or a `blob:` URL validated with {@link safeMediaUrl} (caller owns and revokes `blob:` URLs). */
  src: string;
  /** Optional poster image URL accepting `http(s):`, root-relative, or raster `data:image/*` URLs validated with {@link safeArtifactUrl}, or a `blob:` URL validated with {@link safeMediaUrl}. */
  poster?: string;
  /** Optional clip title revealed in the top hover overlay. */
  title?: string;
  /** Optional secondary subtitle shown beneath the hover title. */
  subtitle?: string;
  /**
   * Seconds the back and forward buttons and the arrow keys jump at first. The settings menu offers 5 and 10
   * seconds (plus this value) and a later change of this prop replaces the user's choice.
   * @default 10
   */
  skipSeconds?: number;
  /** Optional known duration in seconds used before media metadata loads. */
  durationSec?: number;
  /** Muted state; reactive prop updates sync to the player. @default false */
  muted?: boolean;
  /** Enables native looping on the underlying `<video>` element. @default false */
  loop?: boolean;
  /** When set, exposes a safe download link inside the settings menu. */
  downloadName?: string;
  /** CSS `max-height` of the video stage, such as `"60vh"`; ignored in fullscreen. */
  maxHeight?: string;
  /** Starts playback whenever a valid source loads, never mutes the video, and gracefully ignores autoplay-policy rejections leaving the player paused. @default false */
  autoplay?: boolean;
  /** Called with the underlying `<video>` element each time it mounts; not called on unmount. */
  ref?: (el: HTMLVideoElement) => void;
  /** Called once per source load when metadata is available. */
  onLoadedMetadata?: (el: HTMLVideoElement) => void;
  /** Called when the underlying `<video>` element fires a native `error` event. */
  onError?: () => void;
  /** Optional `data-testid` applied to `<video>`, or to the `role="status"` fallback when `src` is rejected. */
  "data-testid"?: string;
  /** Accessible name of the player group; overrides the default `"Video player: <title>"` or `"Video player"`. */
  "aria-label"?: string;
  /** Tab index of the root player group. @default 0 */
  tabIndex?: number;
  /** Additional classes merged onto the root container. */
  class?: string;
}

function sanitizeVideoSrc(url: string): string | null {
  if (BLOB_SCHEME_RE.test(url)) {
    return safeMediaUrl(url);
  }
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
  if (BLOB_SCHEME_RE.test(url)) {
    return safeMediaUrl(url) ?? undefined;
  }
  const safe = safeArtifactUrl(url, { allowDataUri: true });
  if (!safe) return undefined;
  const lower = safe.toLowerCase();
  if (lower.startsWith("data:") && !lower.startsWith("data:image/")) {
    return undefined;
  }
  return safe;
}

/**
 * Theater-style HTML5 video player with floating controls, back and forward buttons, scrub preview, volume slider, fullscreen, and a settings popover for playback speed, loop, and download.
 *
 * @remarks While playing, the controls and cursor hide after 2.5 s without pointer or key activity, unless
 * the settings menu is open or a control is keyboard focused. A touch tap on hidden controls only reveals them.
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
 *       durationSec={6}
 *       loop
 *     />
 *   );
 * }
 * ```
 */
export function VideoPlayer(props: VideoPlayerProps): JSX.Element {
  const ui = usePelenUi();
  const t = () => ui.messages().media;
  let rootEl: HTMLDivElement | undefined;
  let stageEl: HTMLDivElement | undefined;
  let controlsEl: HTMLDivElement | undefined;
  let videoEl: HTMLVideoElement | undefined;
  let skipNextVideoClick = false;
  let playRequest = 0;
  let metadataReported = false;

  const [playing, setPlaying] = createSignal(false);
  const [currentTime, setCurrentTime] = createSignal(0);
  const [loadedDuration, setLoadedDuration] = createSignal(0);
  const [muted, setMuted] = createSignal(Boolean(props.muted));
  const [volume, setVolume] = createSignal(1);
  const [looping, setLooping] = createSignal(Boolean(props.loop));
  const [playbackRate, setPlaybackRate] = createSignal<number>(1);
  const [settingsOpen, setSettingsOpen] = createSignal(false);
  const [fullscreen, setFullscreen] = createSignal(false);
  const [hoverRatio, setHoverRatio] = createSignal<number | null>(null);
  const [idle, setIdle] = createSignal(false);
  const [barFocused, setBarFocused] = createSignal(false);
  /** A touch is revealing the hidden bar and its click has not arrived yet. */
  const [tapRevealing, setTapRevealing] = createSignal(false);
  let idleTimer: ReturnType<typeof setTimeout> | undefined;
  // Focus that a pointer put in the bar must not keep the controls open, or fullscreen never clears.
  let pointerFocus = false;

  const safeSrc = createMemo(() => sanitizeVideoSrc(props.src));
  const safePoster = createMemo(() => sanitizePosterUrl(props.poster));
  const propSkipSeconds = createMemo(() =>
    props.skipSeconds !== undefined && Number.isFinite(props.skipSeconds) && props.skipSeconds > 0
      ? props.skipSeconds
      : DEFAULT_SKIP_SECONDS,
  );
  const [chosenSkip, setChosenSkip] = createSignal<number>();
  createEffect(on(propSkipSeconds, () => setChosenSkip(undefined), { defer: true }));
  const skipSeconds = (): number => chosenSkip() ?? propSkipSeconds();
  const skipChoices = createMemo(() => [...new Set([...SKIP_CHOICES, propSkipSeconds()])].sort((a, b) => a - b));

  const effectiveDuration = createMemo(() => {
    const loaded = loadedDuration();
    if (Number.isFinite(loaded) && loaded > 0) return loaded;
    const hint = props.durationSec;
    return hint !== undefined && Number.isFinite(hint) && hint > 0 ? hint : 0;
  });

  const progressPercent = createMemo(() => {
    const dur = effectiveDuration();
    if (dur <= 0) return 0;
    return Math.min(100, Math.max(0, (currentTime() / dur) * 100));
  });

  const controlsVisible = createMemo(() => !playing() || settingsOpen() || barFocused() || !idle());

  /** Shows the controls and restarts the idle countdown. */
  const wake = (): void => {
    clearTimeout(idleTimer);
    setIdle(false);
    if (untrack(playing)) idleTimer = setTimeout(() => setIdle(true), CONTROLS_IDLE_MS);
  };
  createEffect(on([playing, settingsOpen], wake));
  onCleanup(() => clearTimeout(idleTimer));

  const syncVideoProps = (el: HTMLVideoElement): void => {
    const rate = playbackRate();
    el.defaultPlaybackRate = rate;
    el.playbackRate = rate;
    el.muted = muted();
    el.volume = volume();
    el.loop = looping();
  };

  const syncDuration = (el: HTMLVideoElement): void => {
    if (Number.isFinite(el.duration) && el.duration > 0) {
      setLoadedDuration(el.duration);
    }
  };

  const reportMetadata = (el: HTMLVideoElement): void => {
    syncDuration(el);
    syncVideoProps(el);
    if (metadataReported) return;
    metadataReported = true;
    props.onLoadedMetadata?.(el);
  };

  const pausePlayback = (): void => {
    playRequest += 1;
    if (videoEl) {
      try {
        videoEl.pause();
      } catch {
        // Ignore pause errors in non-media environments.
      }
    }
    setPlaying(false);
  };

  const startPlayback = (el: HTMLVideoElement): void => {
    playRequest += 1;
    const request = playRequest;
    try {
      const result = el.play();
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

  const requestAutoplay = (el: HTMLVideoElement): void => {
    const request = playRequest;
    queueMicrotask(() => {
      if (request !== playRequest || el !== videoEl) return;
      syncVideoProps(el);
      startPlayback(el);
    });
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
      () => props.loop,
      (nextLoop) => {
        if (nextLoop !== undefined) {
          setLooping(nextLoop);
          if (videoEl) videoEl.loop = nextLoop;
        }
      },
      { defer: true },
    ),
  );

  createEffect(
    on(safeSrc, (src, previousSrc) => {
      playRequest += 1;
      metadataReported = false;
      if (previousSrc !== undefined) {
        if (previousSrc) {
          pausePlayback();
        }
        if (!src) {
          videoEl = undefined;
        }
        setCurrentTime(0);
        setLoadedDuration(0);
        setSettingsOpen(false);
      }
      const el = videoEl;
      if (!src || !el) return;
      if (el.readyState >= HAVE_METADATA) {
        reportMetadata(el);
      }
      if (props.autoplay) {
        requestAutoplay(el);
      }
    }),
  );

  createEffect(() => {
    const src = safeSrc();
    const rate = playbackRate();
    const isMuted = muted();
    const vol = volume();
    const isLoop = looping();
    if (!src || !videoEl) return;
    videoEl.defaultPlaybackRate = rate;
    videoEl.playbackRate = rate;
    videoEl.muted = isMuted;
    videoEl.volume = vol;
    videoEl.loop = isLoop;
  });

  createEffect(() => {
    if (typeof window === "undefined") return;
    const onCapturePointerDown = (event: PointerEvent): void => {
      const target = event.target as Node | null;
      // Read before the focus reset below: keyboard focus alone may be what keeps the bar on screen.
      const shown = untrack(controlsVisible);
      if (target && rootEl?.contains(target)) {
        pointerFocus = true;
        setBarFocused(false);
      }
      const revealing = event.pointerType === "touch" && !shown;
      // Tapping the picture only closes an open menu, or reveals hidden controls on touch.
      skipNextVideoClick =
        event.button === 0 &&
        (untrack(settingsOpen) || revealing) &&
        Boolean(
          stageEl &&
            target &&
            stageEl.contains(target) &&
            !(controlsEl && controlsEl.contains(target) && shown),
        );
      // The browser hit-tests a tap's click after this event has revealed the bar, so the bar stays inert until then.
      setTapRevealing(revealing && Boolean(target && rootEl?.contains(target)));
    };
    const endTap = (): void => {
      setTapRevealing(false);
    };
    window.addEventListener("pointerdown", onCapturePointerDown, { capture: true });
    window.addEventListener("pointercancel", endTap, { capture: true });
    window.addEventListener("click", endTap, { capture: true });
    onCleanup(() => {
      window.removeEventListener("pointerdown", onCapturePointerDown, { capture: true });
      window.removeEventListener("pointercancel", endTap, { capture: true });
      window.removeEventListener("click", endTap, { capture: true });
    });
  });

  createEffect(() => {
    if (typeof document === "undefined") return;
    const onFullscreenChange = (): void => {
      setFullscreen(Boolean(rootEl && document.fullscreenElement === rootEl));
    };
    document.addEventListener("fullscreenchange", onFullscreenChange);
    onCleanup(() => document.removeEventListener("fullscreenchange", onFullscreenChange));
  });

  onCleanup(() => {
    playRequest += 1;
    if (videoEl) {
      try {
        videoEl.pause();
      } catch {
        // Ignore pause errors in non-media environments.
      }
      videoEl = undefined;
    }
  });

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
      pausePlayback();
      return;
    }
    setPlaying(true);
    startPlayback(videoEl);
  };

  const toggleMute = (): void => {
    const next = !muted();
    setMuted(next);
    if (!next && volume() === 0) {
      setVolume(1);
      if (videoEl) videoEl.volume = 1;
    }
    if (videoEl) {
      videoEl.muted = next;
    }
  };

  const handleVolumeChange = (rawValue: string): void => {
    const parsed = Number.parseFloat(rawValue);
    if (!Number.isFinite(parsed)) return;
    const clamped = Math.min(1, Math.max(0, parsed));
    setVolume(clamped);
    const shouldMute = clamped === 0;
    setMuted(shouldMute);
    if (videoEl) {
      videoEl.volume = clamped;
      videoEl.muted = shouldMute;
    }
  };

  const setRate = (rate: number): void => {
    if (!Number.isFinite(rate) || rate <= 0) return;
    setPlaybackRate(rate);
    if (videoEl) {
      videoEl.defaultPlaybackRate = rate;
      videoEl.playbackRate = rate;
    }
  };

  const skip = (direction: -1 | 1): void => {
    const base =
      videoEl && Number.isFinite(videoEl.currentTime) ? videoEl.currentTime : currentTime();
    seekTo(base + direction * skipSeconds());
  };

  const toggleFullscreen = (): void => {
    if (typeof document === "undefined" || !rootEl) return;
    if (document.fullscreenElement === rootEl) {
      document.exitFullscreen?.().catch(() => {});
    } else {
      rootEl.requestFullscreen?.().catch(() => {});
    }
  };

  const handleKeyDown: JSX.EventHandler<HTMLDivElement, KeyboardEvent> = (event) => {
    pointerFocus = false;
    if (controlsEl?.contains(document.activeElement)) setBarFocused(true);
    wake();
    if (event.altKey || event.ctrlKey || event.metaKey) return;
    const target = event.target as HTMLElement | null;
    if (target && (target.tagName === "INPUT" || target.tagName === "BUTTON" || target.tagName === "A")) {
      if (event.key === "Escape" && settingsOpen()) {
        event.preventDefault();
        setSettingsOpen(false);
      }
      return;
    }
    if (event.key === " " || event.key === "k" || event.key === "K") {
      event.preventDefault();
      togglePlay();
    } else if (event.key === "m" || event.key === "M") {
      event.preventDefault();
      toggleMute();
    } else if (event.key === "f" || event.key === "F") {
      event.preventDefault();
      toggleFullscreen();
    } else if (event.key === "ArrowLeft") {
      event.preventDefault();
      skip(-1);
    } else if (event.key === "ArrowRight") {
      event.preventDefault();
      skip(1);
    } else if (event.key === "Escape" && settingsOpen()) {
      event.preventDefault();
      setSettingsOpen(false);
    }
  };

  return (
    <Show
      when={safeSrc()}
      fallback={
        <div
          role="status"
          data-testid={props["data-testid"]}
          class={cn(
            "flex items-center gap-2 rounded-xl border border-destructive/30 bg-destructive/5 px-3.5 py-3 text-xs text-destructive",
            props.class,
          )}
        >
          <IconAlert size={15} class="shrink-0" />
          <span>{t().videoUnavailable}</span>
        </div>
      }
    >
      {(validSrc) => (
        <div
          ref={(el) => {
            rootEl = el;
          }}
          role="group"
          tabIndex={props.tabIndex ?? 0}
          onKeyDown={handleKeyDown}
          onPointerMove={wake}
          onPointerDown={wake}
          onPointerLeave={(e) => {
            if (e.pointerType === "touch" || !playing()) return;
            clearTimeout(idleTimer);
            setIdle(true);
          }}
          onFocusOut={(e) => {
            if (!e.currentTarget.contains(e.relatedTarget as Node | null)) pointerFocus = false;
          }}
          data-controls={controlsVisible() ? "visible" : "hidden"}
          aria-label={props["aria-label"] || (props.title ? t().videoPlayerFor(props.title) : t().videoPlayer)}
          class={cn(
            "group/player relative flex flex-col overflow-hidden rounded-xl border border-border/80 bg-black text-white shadow-sm select-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
            props.class,
          )}
        >
          <div
            ref={(el) => {
              stageEl = el;
            }}
            style={{ "max-height": fullscreen() ? undefined : props.maxHeight }}
            onClick={() => {
              if (skipNextVideoClick) {
                skipNextVideoClick = false;
                if (settingsOpen()) setSettingsOpen(false);
                return;
              }
              if (settingsOpen()) {
                setSettingsOpen(false);
                return;
              }
              togglePlay();
            }}
            onDblClick={toggleFullscreen}
            class={cn(
              "relative flex w-full items-center justify-center bg-black",
              controlsVisible() ? "cursor-pointer" : "cursor-none",
              fullscreen() ? "h-full min-h-0 flex-1" : "aspect-video",
            )}
          >
            <video
              ref={(el) => {
                videoEl = el;
                syncVideoProps(el);
                props.ref?.(el);
              }}
              data-testid={props["data-testid"]}
              src={validSrc()}
              poster={safePoster()}
              loop={looping()}
              preload="metadata"
              playsinline
              onPlay={() => setPlaying(true)}
              onPause={() => setPlaying(false)}
              onEnded={() => setPlaying(false)}
              onEmptied={() => {
                metadataReported = false;
              }}
              onTimeUpdate={(e) => setCurrentTime(e.currentTarget.currentTime)}
              onLoadedMetadata={(e) => reportMetadata(e.currentTarget)}
              onDurationChange={(e) => syncDuration(e.currentTarget)}
              onError={() => {
                setPlaying(false);
                props.onError?.();
              }}
              class={cn("block h-full w-full object-contain", controlsVisible() ? "cursor-pointer" : "cursor-none")}
            />

            <Show when={props.title || props.subtitle}>
              <div
                class={cn(
                  "pointer-events-none absolute inset-x-0 top-0 z-10 bg-gradient-to-b from-black/75 via-black/30 to-transparent px-4 pb-8 pt-3 transition-opacity duration-200",
                  controlsVisible() ? "opacity-100" : "opacity-0",
                )}
              >
                <Show when={props.title}>
                  <div class="truncate text-sm font-medium tracking-tight text-white drop-shadow-xs">
                    {props.title}
                  </div>
                </Show>
                <Show when={props.subtitle}>
                  <div class="truncate text-xs text-white/75">{props.subtitle}</div>
                </Show>
              </div>
            </Show>

            <Show when={!playing()}>
              <span
                aria-hidden="true"
                class="pointer-events-none absolute left-1/2 top-1/2 z-10 inline-flex size-14 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full bg-black/55 text-white ring-1 ring-white/25 backdrop-blur-md shadow-lg transition-all duration-200 group-hover/player:scale-105 group-hover/player:bg-primary group-hover/player:text-primary-foreground group-hover/player:ring-primary/50"
              >
                <IconPlay size={22} class="translate-x-0.5 fill-current" />
              </span>
            </Show>

            <div
              class={cn(
                "pointer-events-none absolute inset-x-0 bottom-0 z-20 flex flex-col bg-gradient-to-t from-black/90 via-black/55 to-transparent px-3.5 pb-2.5 pt-10 transition-opacity duration-200",
                controlsVisible() ? "opacity-100" : "opacity-0",
              )}
            >
              <div
                ref={(el) => {
                  controlsEl = el;
                }}
                onClick={(e) => e.stopPropagation()}
                onDblClick={(e) => e.stopPropagation()}
                onFocusIn={() => setBarFocused(!pointerFocus)}
                onFocusOut={(e) => {
                  if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setBarFocused(false);
                }}
                class={cn(
                  "flex flex-col gap-1.5",
                  controlsVisible() && !tapRevealing() ? "pointer-events-auto" : "pointer-events-none",
                )}
              >
              <div class="flex items-center gap-2.5">
                <div
                  class="group/scrub relative flex h-4 min-w-0 flex-1 cursor-pointer items-center"
                  onPointerMove={(e) => {
                    const rect = e.currentTarget.getBoundingClientRect();
                    if (rect.width > 0) {
                      setHoverRatio(Math.min(1, Math.max(0, (e.clientX - rect.left) / rect.width)));
                    }
                  }}
                  onPointerLeave={() => setHoverRatio(null)}
                >
                  <div class="relative h-1 w-full overflow-hidden rounded-full bg-white/25 transition-all duration-150 group-hover/scrub:h-1.5 group-focus-within/scrub:ring-2 group-focus-within/scrub:ring-primary group-focus-within/scrub:ring-offset-1 group-focus-within/scrub:ring-offset-black">
                    <Show when={hoverRatio() !== null}>
                      <div
                        class="pointer-events-none absolute inset-y-0 left-0 rounded-full bg-white/30"
                        style={{ width: `${Math.round((hoverRatio() ?? 0) * 100)}%` }}
                      />
                    </Show>
                    <div
                      class="pointer-events-none absolute inset-y-0 left-0 rounded-full bg-primary"
                      style={{ width: `${progressPercent()}%` }}
                    />
                  </div>
                  <span
                    aria-hidden="true"
                    class="pointer-events-none absolute top-1/2 size-3 -translate-x-1/2 -translate-y-1/2 scale-0 rounded-full bg-white shadow-sm ring-2 ring-primary/80 transition-transform duration-150 group-hover/scrub:scale-100 group-focus-within/scrub:scale-100"
                    style={{ left: `${progressPercent()}%` }}
                  />
                  <input
                    type="range"
                    min={0}
                    max={effectiveDuration()}
                    step={0.1}
                    disabled={effectiveDuration() === 0}
                    value={
                      effectiveDuration() > 0
                        ? Math.min(effectiveDuration(), Math.max(0, currentTime()))
                        : 0
                    }
                    aria-label={props.title ? t().seekMedia(props.title) : t().videoTimeline}
                    aria-valuetext={t().timeOf(formatMediaTime(currentTime()), formatMediaTime(effectiveDuration()))}
                    onInput={(e) => seekTo(Number.parseFloat(e.currentTarget.value))}
                    onChange={(e) => seekTo(Number.parseFloat(e.currentTarget.value))}
                    class="absolute inset-0 h-full w-full cursor-pointer opacity-0 disabled:cursor-not-allowed"
                  />
                </div>
                <span class="shrink-0 font-mono text-xs text-white/90 tabular-nums">
                  {`${formatMediaTime(currentTime())} / ${formatMediaTime(effectiveDuration())}`}
                </span>
              </div>

              <div class="flex items-center justify-between gap-2">
                <div class="flex min-w-0 items-center gap-1">
                  <button
                    type="button"
                    aria-label={playing() ? t().pauseVideo : t().playVideo}
                    onClick={togglePlay}
                    class={CONTROL_BUTTON_CLASS}
                  >
                    <Show when={playing()} fallback={<IconPlay size={16} class="translate-x-0.5 fill-current" />}>
                      <IconPause size={16} class="fill-current" />
                    </Show>
                  </button>

                  <button
                    type="button"
                    aria-label={t().skipBack(skipSeconds())}
                    title={t().skipBack(skipSeconds())}
                    onClick={() => skip(-1)}
                    class={SKIP_BUTTON_CLASS}
                  >
                    {`-${skipSeconds()}`}
                  </button>
                  <button
                    type="button"
                    aria-label={t().skipForward(skipSeconds())}
                    title={t().skipForward(skipSeconds())}
                    onClick={() => skip(1)}
                    class={SKIP_BUTTON_CLASS}
                  >
                    {`+${skipSeconds()}`}
                  </button>

                  <div class="group/vol flex min-w-0 items-center gap-1">
                    <button
                      type="button"
                      aria-label={muted() ? t().unmuteVideo : t().muteVideo}
                      onClick={toggleMute}
                      class={CONTROL_BUTTON_CLASS}
                    >
                      <Show when={muted() || volume() === 0} fallback={<IconVolume size={16} />}>
                        <IconVolumeMute size={16} />
                      </Show>
                    </button>
                    <div class="flex w-0 items-center overflow-hidden transition-all duration-200 group-hover/vol:w-16 focus-within:w-16">
                      <input
                        type="range"
                        min={0}
                        max={1}
                        step={0.05}
                        value={muted() ? 0 : volume()}
                        aria-label={t().videoVolume}
                        onInput={(e) => handleVolumeChange(e.currentTarget.value)}
                        class="h-1 w-14 cursor-pointer accent-primary"
                      />
                    </div>
                  </div>

                </div>

                <div class="flex shrink-0 items-center gap-1">
                  <KobaltePopover
                    open={settingsOpen()}
                    onOpenChange={(open) => {
                      if (open) skipNextVideoClick = false;
                      setSettingsOpen(open);
                    }}
                    placement="top-end"
                    gutter={10}
                    modal={false}
                  >
                    <KobaltePopover.Trigger
                      type="button"
                      aria-label={t().videoSettings}
                      class={cn(
                        CONTROL_BUTTON_CLASS,
                        settingsOpen() && "bg-primary text-primary-foreground hover:bg-primary/90",
                      )}
                    >
                      <IconSliders size={15} />
                    </KobaltePopover.Trigger>
                    <KobaltePopover.Portal mount={fullscreen() && rootEl ? rootEl : undefined}>
                      <KobaltePopover.Content
                        aria-label={t().videoSettingsMenu}
                        onClick={(e: MouseEvent) => e.stopPropagation()}
                        class="z-50 max-h-[70dvh] w-72 overflow-y-auto rounded-xl border border-white/15 bg-neutral-950/92 p-2.5 text-xs text-white shadow-2xl backdrop-blur-md outline-none [transform-origin:var(--kb-popper-content-transform-origin)] data-[expanded]:animate-[pelen-pop-in_150ms_var(--ease-out-expo)] data-[closed]:animate-[pelen-pop-out_120ms_ease-in_forwards] md:w-60"
                      >
                        <div class="flex flex-col gap-2.5">
                          <div class="flex flex-col gap-1.5">
                            <div class="flex items-center justify-between px-1 text-[11px] font-medium text-white/65">
                              <span>{t().playbackSpeed}</span>
                              <span class="font-mono tabular-nums text-white/90">{`${playbackRate()}x`}</span>
                            </div>
                            <div class="grid grid-cols-5 gap-1">
                              <For each={PLAYBACK_RATES}>
                                {(rate) => (
                                  <button
                                    type="button"
                                    aria-pressed={playbackRate() === rate}
                                    onClick={() => setRate(rate)}
                                    class={cn(
                                      SETTINGS_OPTION_CLASS,
                                      SETTINGS_ROW_CLASS,
                                      playbackRate() === rate
                                        ? "bg-primary font-semibold text-primary-foreground"
                                        : "bg-white/8 text-white/85 hover:bg-white/15",
                                    )}
                                  >
                                    {`${rate}x`}
                                  </button>
                                )}
                              </For>
                            </div>
                          </div>

                          <div role="group" aria-label={t().skipInterval} class="flex flex-col gap-1.5">
                            <span class="px-1 text-[11px] font-medium text-white/65">{t().skipInterval}</span>
                            <div class="grid auto-cols-fr grid-flow-col gap-1">
                              <For each={skipChoices()}>
                                {(seconds) => (
                                  <button
                                    type="button"
                                    aria-label={t().skipIntervalOption(seconds)}
                                    aria-pressed={skipSeconds() === seconds}
                                    onClick={() => setChosenSkip(seconds)}
                                    class={cn(
                                      SETTINGS_OPTION_CLASS,
                                      SETTINGS_ROW_CLASS,
                                      skipSeconds() === seconds
                                        ? "bg-primary font-semibold text-primary-foreground"
                                        : "bg-white/8 text-white/85 hover:bg-white/15",
                                    )}
                                  >
                                    {`${seconds}s`}
                                  </button>
                                )}
                              </For>
                            </div>
                          </div>

                          <div class="h-px bg-white/10" />

                          <button
                            type="button"
                            aria-pressed={looping()}
                            onClick={() => {
                              const next = !looping();
                              setLooping(next);
                              if (videoEl) videoEl.loop = next;
                            }}
                            class={cn(
                              "flex w-full cursor-pointer items-center justify-between rounded-md px-1.5 text-left text-xs text-white/90 transition-colors hover:bg-white/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary",
                              SETTINGS_ROW_CLASS,
                            )}
                          >
                            <span>{t().loopVideo}</span>
                            <span
                              class={cn(
                                "inline-flex size-4 items-center justify-center rounded border transition-colors",
                                looping()
                                  ? "border-primary bg-primary text-primary-foreground"
                                  : "border-white/30 bg-transparent",
                              )}
                            >
                              <Show when={looping()}>
                                <IconCheck size={10} class="stroke-[2.75]" />
                              </Show>
                            </span>
                          </button>

                          <Show when={props.downloadName}>
                            {(fileName) => (
                              <a
                                href={validSrc()}
                                download={fileName()}
                                aria-label={t().downloadClipAria(props.title ?? fileName())}
                                class={cn(
                                  "flex w-full items-center justify-between rounded-md px-1.5 text-xs text-white/90 transition-colors hover:bg-white/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary",
                                  SETTINGS_ROW_CLASS,
                                )}
                              >
                                <span>{t().downloadClip}</span>
                                <IconDownload size={13} class="text-white/75" />
                              </a>
                            )}
                          </Show>
                        </div>
                      </KobaltePopover.Content>
                    </KobaltePopover.Portal>
                  </KobaltePopover>

                  <button
                    type="button"
                    aria-label={fullscreen() ? t().exitFullscreen : t().fullscreen}
                    onClick={toggleFullscreen}
                    class={CONTROL_BUTTON_CLASS}
                  >
                    <IconMaximize size={15} />
                  </button>
                </div>
              </div>
              </div>
            </div>
          </div>
        </div>
      )}
    </Show>
  );
}
