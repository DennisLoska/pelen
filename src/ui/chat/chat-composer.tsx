import { children, createEffect, createSignal, Index, onCleanup, onMount, Show, type JSX } from "solid-js";
import { cn } from "../cn.js";
import { usePelenUi } from "../i18n/index.js";
import { IconArrowUp, IconAudio, IconMic, IconPaperclip, IconSquare } from "../icons.js";
import { IconButton } from "../primitives/icon-button.js";
import { Spinner } from "../primitives/spinner.js";
import { prefersReducedMotion, sampleSimulatedLevels } from "../voice/audio-levels.js";
import type { VoiceVadState } from "../voice/types.js";
import { AttachmentStrip, type ComposerAttachment } from "./attachment-strip.js";
import { registerComposer } from "./composer-registry.js";

/** Continuous Voice Activity Detection (VAD) control state for {@link ChatComposer}. */
export interface ComposerVoiceVad {
  /** Current VAD lifecycle state (`"off"`, `"listening"`, `"speech"`, or `"transcribing"`). */
  state: VoiceVadState;
  /** Optional normalized live microphone loudness (`0..1`) while VAD is active. */
  level?: number;
  /** Starts or stops continuous voice activity detection. */
  onToggle: () => void;
  /** Optional idempotent stop callback used when VAD is disabled in settings. */
  onStop?: () => void;
}

/** Built-in microphone control state for {@link ChatComposer}. */
export interface ComposerVoice {
  /** Microphone state: `"recording"` displays a compact floating audio-waves pill above the input box and turns the mic button into a stop button; `"transcribing"` hides the pill immediately and shows an inline spinner button. */
  state: "idle" | "recording" | "transcribing";
  /** Recording duration shown in the elapsed clock while recording. */
  elapsedMs?: number;
  /** Optional normalized live amplitude bars (`0..1`) rendered as a left-to-right flowing waveform while recording. */
  levels?: readonly number[];
  /** Optional live partial transcript preview shown inside the floating recording card (for example in Browser Web Speech mode). */
  interimTranscript?: string;
  /** Optional short label identifying the active voice mode (retained for caller compatibility; not rendered in the compact recording pill). */
  modeLabel?: string;
  /** Starts or stops recording. */
  onToggle: () => void;
  /** Optional host cancellation callback (retained for caller compatibility; the composer stops recording via `onToggle`). */
  onCancel?: () => void;
  /** Optional Voice Activity Detection (VAD) toggle rendered next to the microphone button. */
  vad?: ComposerVoiceVad;
}

/** Props for {@link ChatComposer}. */
export interface ChatComposerProps {
  /** Controlled text value; omit for an uncontrolled composer. */
  value?: string;
  /** Called with the new text on every input. */
  onInput?: (v: string) => void;
  /** Called with the trimmed text on Enter or the send button. */
  onSend: (text: string) => void;
  /** Called by the stop button and Escape while `streaming`. */
  onStop?: () => void;
  /** Switches the send button to a stop button and blocks sending. */
  streaming?: boolean;
  /** Disables sending and the textarea. */
  disabled?: boolean;
  /** Placeholder text shown while the textarea is empty. @default "Message…" */
  placeholder?: string;
  /** Shows the attach button (also shown whenever `onAttach` is set). */
  allowAttachments?: boolean;
  /** `accept` attribute forwarded to the hidden file input. */
  accept?: string;
  /** Called with the selected files. */
  onAttach?: (files: File[]) => void;
  /** Attachments rendered in the strip above the input row. */
  attachments?: ComposerAttachment[];
  /** Called when an attachment's remove button is pressed. */
  onRemoveAttachment?: (id: string) => void;
  /** Called when a failed attachment's retry button is pressed. */
  onRetryAttachment?: (id: string) => void;
  /** Built-in microphone control; replaced by `micSlot` when both are given. */
  voice?: ComposerVoice;
  /** Custom microphone control replacing all built-in voice controls. */
  micSlot?: JSX.Element;
  /** Additional classes merged onto the wrapper element. */
  class?: string;
}

const MAX_TEXTAREA_HEIGHT = 160;
const DEFAULT_VOICE_BARS = 16;

/**
 * Formats a duration in milliseconds as `m:ss`.
 *
 * @param ms - Duration in milliseconds; negative or non-finite values count as zero.
 * @returns The duration as whole minutes and zero-padded seconds, e.g. `"1:05"`.
 * @example
 * ```ts
 * import { formatElapsed } from "@pelen/kit/ui";
 *
 * formatElapsed(65_000); // "1:05"
 * ```
 */
export function formatElapsed(ms: number): string {
  const total = Number.isFinite(ms) && ms > 0 ? Math.floor(ms / 1000) : 0;
  const minutes = Math.floor(total / 60);
  const seconds = total % 60;
  return `${minutes}:${seconds.toString().padStart(2, "0")}`;
}

function resolveVoiceLevels(
  levels: readonly number[] | undefined,
  elapsedMs: number,
  reducedMotion: boolean,
): readonly number[] {
  if (levels && levels.length > 0) {
    return levels.map((v) => (Number.isFinite(v) ? Math.min(1, Math.max(0, v)) : 0));
  }
  const tick = Math.floor(Math.max(0, elapsedMs) / 65);
  return sampleSimulatedLevels(DEFAULT_VOICE_BARS, tick, reducedMotion);
}

/**
 * The Chat Composer: a single-row message input combining attachment upload,
 * an auto-growing textarea, live voice waveform recording and send/stop controls.
 * Enter sends, Shift+Enter inserts a newline, Escape stops while streaming.
 *
 * @remarks The composer is uncontrolled unless `value` is set; an uncontrolled composer clears itself after sending.
 * Sending is possible only when every attachment is `"ready"` and either the trimmed text is non-empty or at least one attachment is `"ready"`.
 * @example
 * ```tsx
 * import { ChatComposer, createVoiceRecorder } from "@pelen/kit/ui";
 *
 * function Composer(props: { streaming: boolean; onStop: () => void }) {
 *   const voice = createVoiceRecorder({ onAudio: (blob) => console.log("audio", blob.size) });
 *   return (
 *     <ChatComposer
 *       streaming={props.streaming}
 *       onSend={(text) => console.log("send", text)}
 *       onStop={props.onStop}
 *       onAttach={(files) => console.log("attach", files.length)}
 *       voice={{
 *         state: voice.state(),
 *         elapsedMs: voice.elapsedMs(),
 *         levels: voice.levels(),
 *         onToggle: () => void voice.toggle(),
 *       }}
 *     />
 *   );
 * }
 * ```
 */
export function ChatComposer(props: ChatComposerProps): JSX.Element {
  const ui = usePelenUi();
  const t = () => ui.messages().chat;
  const [internal, setInternal] = createSignal("");
  const [reducedMotion, setReducedMotion] = createSignal(prefersReducedMotion());

  onMount(() => {
    if (typeof window === "undefined" || typeof window.matchMedia !== "function") {
      return;
    }
    try {
      const mq = window.matchMedia("(prefers-reduced-motion: reduce)");
      if (!mq) {
        return;
      }
      setReducedMotion(Boolean(mq.matches));
      const onChange = (event: MediaQueryListEvent): void => {
        setReducedMotion(event.matches);
      };
      if (typeof mq.addEventListener === "function") {
        mq.addEventListener("change", onChange);
        onCleanup(() => mq.removeEventListener("change", onChange));
      }
    } catch {
      // Ignore matchMedia errors in restricted or synthetic DOM environments.
    }
  });
  const text = (): string => (props.value !== undefined ? props.value : internal());
  const allAttachmentsReady = (): boolean =>
    (props.attachments ?? []).every((attachment) => attachment.status === "ready");
  const hasReadyAttachments = (): boolean =>
    (props.attachments ?? []).some((attachment) => attachment.status === "ready");
  const canSend = (): boolean =>
    !props.streaming &&
    !props.disabled &&
    allAttachmentsReady() &&
    (text().trim().length > 0 || hasReadyAttachments());
  const showAttach = (): boolean =>
    props.allowAttachments === true || (props.allowAttachments !== false && Boolean(props.onAttach));
  const micSlot = children(() => props.micSlot);
  const hasMicSlot = (): boolean => {
    const slot = micSlot();
    return slot != null && slot !== false;
  };
  const activeRecordingVoice = (): ComposerVoice | undefined =>
    !hasMicSlot() && props.voice?.state === "recording" ? props.voice : undefined;
  const activeTranscribingVoice = (): ComposerVoice | undefined =>
    !hasMicSlot() && props.voice?.state === "transcribing" ? props.voice : undefined;

  let textareaEl: HTMLTextAreaElement | undefined;
  let fileInputEl: HTMLInputElement | undefined;

  const autosize = (): void => {
    const el = textareaEl;
    if (!el) {
      return;
    }
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, MAX_TEXTAREA_HEIGHT)}px`;
  };

  // Keep the DOM value and height in sync with the effective text, so initial
  // content and external controlled updates (such as voice transcripts) autogrow.
  createEffect(() => {
    const value = text();
    if (textareaEl && textareaEl.value !== value) {
      textareaEl.value = value;
    }
    autosize();
  });

  const submit = (): void => {
    if (!canSend()) {
      return;
    }
    const trimmed = text().trim();
    props.onSend(trimmed);
    if (props.value === undefined) {
      setInternal("");
      if (textareaEl) {
        textareaEl.value = "";
      }
      autosize();
    }
  };

  const onKeyDown: JSX.EventHandler<HTMLTextAreaElement, KeyboardEvent> = (e) => {
    if (e.key === "Escape" && props.streaming) {
      e.preventDefault();
      props.onStop?.();
      return;
    }
    // keyCode 229 covers IME composition in browsers that do not set isComposing.
    if (e.key === "Enter" && !e.shiftKey && !e.isComposing && e.keyCode !== 229) {
      e.preventDefault();
      submit();
    }
  };

  const onInput: JSX.EventHandler<HTMLTextAreaElement, InputEvent> = (e) => {
    const el = e.currentTarget;
    const value = el.value;
    if (props.value === undefined) {
      setInternal(value);
      props.onInput?.(value);
    } else {
      props.onInput?.(value);
      if (el.value !== props.value) {
        el.value = props.value;
      }
    }
    autosize();
  };

  const onFileChange: JSX.EventHandler<HTMLInputElement, Event> = (e) => {
    const input = e.currentTarget;
    const files = input.files ? Array.from(input.files) : [];
    if (files.length > 0) {
      props.onAttach?.(files);
    }
    input.value = "";
  };

  return (
    <div
      ref={(el) => onCleanup(registerComposer(el))}
      data-chat-composer=""
      class={cn("relative flex flex-col", props.class)}
    >
      <Show when={activeRecordingVoice()}>
        {(voice) => (
          <div
            role="group"
            aria-label={t().voiceRecording}
            data-voice-recording-card=""
            class={cn(
              "mx-auto mb-2 flex w-fit max-w-full flex-col items-center gap-1 border border-destructive/35 bg-card/95 px-3 py-1.5 shadow-md backdrop-blur-sm animate-[pelen-slide-in-bottom_180ms_cubic-bezier(0.16,1,0.3,1)] motion-reduce:animate-none",
              voice().interimTranscript?.trim() ? "max-w-[min(100%,20rem)] rounded-2xl" : "rounded-full",
            )}
          >
            <div class="flex h-6 items-center gap-2">
              <span class="relative flex size-2 shrink-0" aria-hidden="true">
                <span class="absolute inline-flex h-full w-full rounded-full bg-destructive/60 animate-[pelen-pulse-ring_1.4s_cubic-bezier(0,0,0.2,1)_infinite] motion-reduce:animate-none" />
                <span class="relative inline-flex size-2 animate-pulse motion-reduce:animate-none rounded-full bg-destructive" />
              </span>
              <div
                data-voice-waveform=""
                class="flex h-5 w-[100px] max-w-[100px] items-center justify-start gap-[3px] overflow-hidden [mask-image:linear-gradient(to_right,black_0%,black_72%,transparent_100%)] [-webkit-mask-image:linear-gradient(to_right,black_0%,black_72%,transparent_100%)] motion-reduce:[mask-image:none] motion-reduce:[-webkit-mask-image:none]"
                aria-hidden="true"
              >
                <Index each={resolveVoiceLevels(voice().levels, voice().elapsedMs ?? 0, reducedMotion())}>
                  {(level) => (
                    <span
                      data-voice-bar=""
                      class="min-w-[2px] max-w-[3px] flex-1 rounded-full bg-destructive/85 transition-[height] duration-75 ease-out motion-reduce:transition-none"
                      style={{ height: `${Math.round(18 + level() * 82)}%` }}
                    />
                  )}
                </Index>
              </div>
              <span class="shrink-0 font-mono text-xs font-medium text-destructive tabular-nums">
                {formatElapsed(voice().elapsedMs ?? 0)}
              </span>
            </div>
            <Show when={voice().interimTranscript?.trim()}>
              {(preview) => (
                <p class="max-w-full truncate text-xs text-muted-foreground" aria-live="polite">
                  {preview()}
                </p>
              )}
            </Show>
          </div>
        )}
      </Show>
      <Show when={activeTranscribingVoice()}>
        <span role="status" aria-live="polite" class="sr-only">
          {t().transcribing}
        </span>
      </Show>
      <Show when={(props.attachments?.length ?? 0) > 0}>
        <AttachmentStrip
          attachments={props.attachments ?? []}
          {...(props.onRemoveAttachment ? { onRemove: props.onRemoveAttachment } : {})}
          {...(props.onRetryAttachment ? { onRetry: props.onRetryAttachment } : {})}
        />
      </Show>
      <div
        class={cn(
          "flex items-end gap-1.5 rounded-2xl border bg-card px-2 py-1.5 transition-colors focus-within:ring-2 focus-within:ring-ring",
          activeRecordingVoice() ? "border-destructive/50" : "border-input",
        )}
      >
        <Show when={showAttach()}>
          <input
            ref={(el) => (fileInputEl = el)}
            type="file"
            multiple
            accept={props.accept}
            class="sr-only"
            tabIndex={-1}
            aria-hidden="true"
            onChange={onFileChange}
          />
        </Show>

        <Show when={showAttach()}>
          <IconButton
            label={t().attachFiles}
            variant="ghost"
            touchTarget="compact"
            class="h-9 w-9 shrink-0 rounded-full"
            disabled={props.disabled}
            onClick={() => fileInputEl?.click()}
          >
            <IconPaperclip />
          </IconButton>
        </Show>
        <textarea
          ref={(el) => {
            textareaEl = el;
            const value = text();
            if (el.value !== value) {
              el.value = value;
            }
            autosize();
          }}
          rows={1}
          aria-label={t().messageLabel}
          placeholder={props.placeholder ?? t().messagePlaceholder}
          value={text()}
          disabled={props.disabled}
          onInput={onInput}
          onKeyDown={onKeyDown}
          class="min-h-9 max-h-[160px] flex-1 resize-none bg-transparent px-2 py-2 text-sm leading-5 outline-none placeholder:text-muted-foreground disabled:cursor-not-allowed disabled:opacity-50"
        />
        <Show when={!hasMicSlot()} fallback={micSlot()}>
          <Show when={props.voice}>
            {(voice) => (
              <>
                <Show when={voice().vad}>
                  {(vad) => (
                    <Show
                      when={vad().state === "transcribing"}
                      fallback={
                        <button
                          type="button"
                          data-vad-button=""
                          data-vad-state={vad().state}
                          aria-label={
                            vad().state === "speech"
                              ? t().vadListeningSpeech
                              : vad().state === "listening"
                                ? t().stopVad
                                : t().startVad
                          }
                          aria-pressed={vad().state !== "off" ? "true" : "false"}
                          disabled={props.disabled}
                          onClick={() => vad().onToggle()}
                          class={cn(
                            "inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-full transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50",
                            vad().state === "speech"
                              ? "bg-destructive text-destructive-foreground hover:bg-destructive/90"
                              : vad().state === "listening"
                                ? "bg-primary text-primary-foreground hover:bg-primary/90"
                                : "text-muted-foreground hover:bg-accent hover:text-accent-foreground",
                          )}
                        >
                          <IconAudio size={16} />
                        </button>
                      }
                    >
                      <button
                        type="button"
                        data-vad-button=""
                        data-vad-state="transcribing"
                        aria-label={t().transcribing}
                        aria-pressed="true"
                        disabled={props.disabled}
                        onClick={() => vad().onToggle()}
                        class="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-primary/15 text-primary transition-colors hover:bg-primary/25 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50"
                      >
                        <Spinner size={14} label="" aria-hidden="true" />
                      </button>
                    </Show>
                  )}
                </Show>
                <Show
                  when={voice().state === "transcribing"}
                  fallback={
                    <button
                      type="button"
                      aria-label={voice().state === "recording" ? t().stopRecording : t().startVoiceInput}
                      aria-pressed={voice().state === "recording" ? "true" : "false"}
                      disabled={props.disabled}
                      onClick={() => voice().onToggle()}
                      class={cn(
                        "inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-full transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50",
                        voice().state === "recording"
                          ? "bg-destructive text-destructive-foreground hover:bg-destructive/90"
                          : "text-muted-foreground hover:bg-accent hover:text-accent-foreground",
                      )}
                    >
                      <Show when={voice().state === "recording"} fallback={<IconMic />}>
                        <IconSquare size={14} />
                      </Show>
                    </button>
                  }
                >
                  <button
                    type="button"
                    disabled
                    aria-label={t().transcribing}
                    class="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-muted-foreground disabled:opacity-70"
                  >
                    <Spinner size={14} label="" aria-hidden="true" />
                  </button>
                </Show>
              </>
            )}
          </Show>
        </Show>
        <Show
          when={props.streaming}
          fallback={
            <button
              type="button"
              aria-label={t().sendMessage}
              disabled={!canSend()}
              onClick={submit}
              class="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-primary text-primary-foreground transition-opacity hover:bg-primary/90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:pointer-events-none disabled:opacity-50"
            >
              <IconArrowUp />
            </button>
          }
        >
          <button
            type="button"
            aria-label={t().stopGenerating}
            onClick={() => props.onStop?.()}
            class="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-primary text-primary-foreground transition-opacity hover:bg-primary/90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <IconSquare size={14} />
          </button>
        </Show>
      </div>
    </div>
  );
}
