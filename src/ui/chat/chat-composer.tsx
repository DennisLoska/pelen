import { children, createEffect, createSignal, Show, type JSX } from "solid-js";
import { cn } from "../cn.js";
import { IconArrowUp, IconMic, IconPaperclip, IconSquare } from "../icons.js";
import { IconButton } from "../primitives/icon-button.js";
import { Spinner } from "../primitives/spinner.js";
import { AttachmentStrip, type ComposerAttachment } from "./attachment-strip.js";

/** Built-in microphone control state for {@link ChatComposer}. */
export interface ComposerVoice {
  state: "idle" | "recording" | "transcribing";
  /** Recording duration shown in the elapsed pill while recording. */
  elapsedMs?: number;
  /** Starts or stops recording. */
  onToggle: () => void;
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
  /** Built-in microphone control; replaced by `micSlot` when both are given. */
  voice?: ComposerVoice;
  /** Custom microphone control replacing all built-in voice controls. */
  micSlot?: JSX.Element;
  /** Additional classes merged onto the wrapper element. */
  class?: string;
}

const MAX_TEXTAREA_HEIGHT = 160;

/** Formats a duration in milliseconds as `m:ss`. */
export function formatElapsed(ms: number): string {
  const total = Number.isFinite(ms) && ms > 0 ? Math.floor(ms / 1000) : 0;
  const minutes = Math.floor(total / 60);
  const seconds = total % 60;
  return `${minutes}:${seconds.toString().padStart(2, "0")}`;
}

/**
 * The Chat Composer: a single-row message input combining attachment upload,
 * an auto-growing textarea, microphone input and send/stop controls.
 * Enter sends, Shift+Enter inserts a newline, Escape stops while streaming.
 */
export function ChatComposer(props: ChatComposerProps): JSX.Element {
  const [internal, setInternal] = createSignal("");
  const text = (): string => (props.value !== undefined ? props.value : internal());
  const hasReadyAttachments = (): boolean =>
    (props.attachments ?? []).some((attachment) => attachment.status === "ready");
  const canSend = (): boolean =>
    !props.streaming && !props.disabled && (text().trim().length > 0 || hasReadyAttachments());
  const micSlot = children(() => props.micSlot);
  const hasMicSlot = (): boolean => {
    const slot = micSlot();
    return slot != null && slot !== false;
  };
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
  // content and external controlled updates also autogrow.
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
      // The browser already changed the DOM; when the parent rejects or clamps
      // the change, `props.value` may be unchanged and Solid would not re-apply
      // it, so restore it here to keep what is shown equal to what is sent.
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
    <div class={cn("flex flex-col", props.class)}>
      <Show when={(props.attachments?.length ?? 0) > 0}>
        <AttachmentStrip
          attachments={props.attachments ?? []}
          {...(props.onRemoveAttachment ? { onRemove: props.onRemoveAttachment } : {})}
        />
      </Show>
      <div class="flex items-end gap-1.5 rounded-2xl border border-input bg-card px-2 py-1.5 focus-within:ring-2 focus-within:ring-ring">
        <Show when={props.allowAttachments || props.onAttach}>
          <IconButton
            label="Attach files"
            variant="ghost"
            class="h-9 w-9 shrink-0 rounded-full"
            disabled={props.disabled}
            onClick={() => fileInputEl?.click()}
          >
            <IconPaperclip />
          </IconButton>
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
        <textarea
          ref={(el) => (textareaEl = el)}
          rows={1}
          aria-label="Message"
          placeholder={props.placeholder ?? "Message…"}
          value={text()}
          disabled={props.disabled}
          onInput={onInput}
          onKeyDown={onKeyDown}
          class="flex-1 resize-none bg-transparent px-2 py-2 text-sm outline-none min-h-[40px] max-h-[160px] placeholder:text-muted-foreground disabled:cursor-not-allowed disabled:opacity-50"
        />
        <Show when={!hasMicSlot()} fallback={micSlot()}>
          <Show when={props.voice}>
            {(voice) => (
              <>
                <Show when={voice().state === "recording"}>
                  <span class="mb-2 inline-flex shrink-0 items-center gap-1.5 rounded-full bg-destructive/10 px-2 py-0.5 font-mono text-xs text-destructive">
                    <span class="size-2 animate-pulse rounded-full bg-destructive" aria-hidden="true" />
                    <span>{formatElapsed(voice().elapsedMs ?? 0)}</span>
                  </span>
                </Show>
                <Show
                  when={voice().state === "transcribing"}
                  fallback={
                    <button
                      type="button"
                      aria-label={voice().state === "recording" ? "Stop recording" : "Start voice input"}
                      aria-pressed={voice().state === "recording" ? "true" : "false"}
                      disabled={props.disabled}
                      onClick={() => voice().onToggle()}
                      class={cn(
                        "inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-full transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50",
                        voice().state === "recording"
                          ? "bg-destructive text-destructive-foreground"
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
                    aria-label="Transcribing…"
                    class="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-muted-foreground disabled:opacity-70"
                  >
                    <Spinner size={14} label="Transcribing…" aria-hidden="true" />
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
              aria-label="Send message"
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
            aria-label="Stop generating"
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
