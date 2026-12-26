import { For, Match, Show, Switch, type JSX } from "solid-js";
import { safeMediaUrl, type ChatAttachmentRef } from "../../chat/index.js";
import { cn } from "../cn.js";
import { usePelenUi } from "../i18n/index.js";
import { IconAlert, IconAudio, IconPaperclip, IconRefresh, IconVideo, IconX } from "../icons.js";
import { Spinner } from "../primitives/spinner.js";

/** A file queued in the Chat Composer, shown in the {@link AttachmentStrip}. */
export interface ComposerAttachment {
  /** Stable id passed to `onRemove` when the attachment is removed. */
  id: string;
  /** File name shown in the chip (truncated, full name in the tooltip). */
  name: string;
  /** Size in bytes. */
  size: number;
  /** MIME type choosing the chip icon (`image/*` previews, `video/*`, `audio/*`). */
  mimeType: string;
  /** Upload status: `"queued"` and `"uploading"` show a spinner, `"error"` a destructive chip; only `"ready"` attachments are sent. */
  status: "queued" | "uploading" | "ready" | "error";
  /** Optional thumbnail URL (`blob:`, `data:image/…`, `http(s):`, `/…`) for image attachments. */
  previewUrl?: string;
  /** Optional persisted or remote URL preserved into sent attachment references. */
  url?: string;
  /** Canonical server-issued Chat Attachment Reference populated once the upload is `"ready"`. */
  ref?: ChatAttachmentRef;
  /** Upload progress fraction in `[0, 1]` while uploading, or `1` once `"ready"`. */
  progress?: number;
  /** Client-safe validation or upload error message when `status` is `"error"`. */
  error?: string;
  /** Whether a failed attachment can be retried; set `false` for non-retryable rejections to hide the retry button. @default true */
  retryable?: boolean;
}

/** Props for {@link AttachmentStrip}. */
export interface AttachmentStripProps {
  /** Attachments to render as removable pills, in display order. */
  attachments: ComposerAttachment[];
  /** Called with the attachment id when its remove button is pressed; omit to hide remove buttons. */
  onRemove?: (id: string) => void;
  /** Called with the attachment id when a failed attachment's retry button is pressed; omit to hide retry buttons. */
  onRetry?: (id: string) => void;
  /** Additional classes merged onto the root element. */
  class?: string;
}

/**
 * Formats a byte count as a short human-readable size (e.g. `1.0 KB`).
 *
 * @param bytes - Size in bytes.
 * @returns `"<n> B"` below 1024 bytes, otherwise a one-decimal KB/MB/GB/TB value; an empty string for negative or non-finite input.
 * @example
 * ```ts
 * import { formatBytes } from "@pelen/kit/ui";
 *
 * formatBytes(512); // "512 B"
 * formatBytes(1_572_864); // "1.5 MB"
 * ```
 */
export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) {
    return "";
  }
  if (bytes < 1024) {
    return `${bytes} B`;
  }
  const units = ["KB", "MB", "GB", "TB"];
  let value = bytes / 1024;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit += 1;
  }
  return `${value.toFixed(1)} ${units[unit]}`;
}

/** Only image previews with validated safe URLs are rendered as thumbnails. */
function safePreviewUrl(url: string | undefined, mimeType: string): string | undefined {
  if (url === undefined || !mimeType.startsWith("image/")) {
    return undefined;
  }
  return safeMediaUrl(url, { allowBlob: true, allowDataImage: true }) ?? undefined;
}

function statusTextFor(
  status: ComposerAttachment["status"],
  messages: ReturnType<typeof usePelenUi>["messages"],
): string {
  const t = messages().chat;
  switch (status) {
    case "queued":
      return t.attachmentQueued;
    case "uploading":
      return t.attachmentUploading;
    case "ready":
      return t.attachmentReady;
    case "error":
      return t.attachmentError;
  }
}

/**
 * Renders a horizontal list of attachment chips with media-type distinction, size, status and optional remove buttons.
 *
 * @remarks Thumbnails render only for `image/*` attachments whose `previewUrl` (or `url`) passes the safe media URL check.
 * @example
 * ```tsx
 * import { AttachmentStrip, type ComposerAttachment } from "@pelen/kit/ui";
 * import { createSignal } from "solid-js";
 *
 * const [files, setFiles] = createSignal<ComposerAttachment[]>([
 *   { id: "a1", name: "report.pdf", size: 48_213, mimeType: "application/pdf", status: "ready" },
 * ]);
 *
 * const view = (
 *   <AttachmentStrip
 *     attachments={files()}
 *     onRemove={(id) => setFiles((all) => all.filter((file) => file.id !== id))}
 *   />
 * );
 * ```
 */
export function AttachmentStrip(props: AttachmentStripProps): JSX.Element {
  const ui = usePelenUi();
  const t = () => ui.messages().chat;
  return (
    <ul class={cn("flex flex-wrap gap-1.5 px-1 pb-1.5", props.class)} aria-label={t().attachments}>
      <For each={props.attachments}>
        {(att) => {
          const preview = () => safePreviewUrl(att.previewUrl ?? att.url, att.mimeType);
          const progressPercent = (): number | undefined => {
            if (
              att.status !== "uploading" ||
              typeof att.progress !== "number" ||
              !Number.isFinite(att.progress)
            ) {
              return undefined;
            }
            const clamped = Math.min(1, Math.max(0, att.progress));
            return Math.round(clamped * 100);
          };
          const errorMessage = (): string | undefined => {
            const trimmed = att.error?.trim();
            return trimmed && trimmed.length > 0 ? trimmed : undefined;
          };
          return (
            <li
              class={cn(
                "flex max-w-[260px] flex-col gap-0.5 rounded-lg border border-border bg-muted px-2 py-1 text-xs",
                att.status === "error" && "border-destructive/50 text-destructive",
              )}
              data-status={att.status}
            >
              <div class="flex min-w-0 items-center gap-1.5">
                <Show
                  when={preview()}
                  fallback={
                    <Switch fallback={<IconPaperclip size={12} class="shrink-0" />}>
                      <Match when={att.status === "error"}>
                        <IconAlert size={12} class="shrink-0" />
                      </Match>
                      <Match when={att.mimeType.startsWith("video/")}>
                        <IconVideo size={13} class="shrink-0 text-muted-foreground" />
                      </Match>
                      <Match when={att.mimeType.startsWith("audio/")}>
                        <IconAudio size={13} class="shrink-0 text-muted-foreground" />
                      </Match>
                    </Switch>
                  }
                >
                  {(src) => <img src={src()} alt="" class="size-6 shrink-0 rounded object-cover" />}
                </Show>
                <span class="min-w-0 truncate" title={att.name}>
                  {att.name}
                </span>
                <span class="shrink-0 text-muted-foreground">{formatBytes(att.size)}</span>
                <Switch fallback={<span class="sr-only">{statusTextFor(att.status, ui.messages)}</span>}>
                  <Match when={progressPercent() !== undefined}>
                    <div
                      role="progressbar"
                      aria-label={t().uploadingAttachment(att.name)}
                      aria-valuemin={0}
                      aria-valuemax={100}
                      aria-valuenow={progressPercent()!}
                      class="h-1.5 w-10 shrink-0 overflow-hidden rounded-full bg-border"
                    >
                      <div
                        class="h-full rounded-full bg-primary transition-[width] duration-150"
                        style={{ width: `${progressPercent()!}%` }}
                      />
                    </div>
                  </Match>
                  <Match when={att.status === "queued" || att.status === "uploading"}>
                    <Spinner size={10} label={statusTextFor(att.status, ui.messages)} />
                  </Match>
                  <Match when={att.status === "error"}>{null}</Match>
                </Switch>
                <Show
                  when={att.status === "error" && att.retryable !== false ? props.onRetry : undefined}
                >
                  {(onRetry) => (
                    <button
                      type="button"
                      aria-label={t().retryAttachment(att.name)}
                      onClick={() => onRetry()(att.id)}
                      class="ml-0.5 rounded-sm p-0.5 text-destructive hover:bg-accent hover:text-accent-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                    >
                      <IconRefresh size={10} />
                    </button>
                  )}
                </Show>
                <Show when={props.onRemove}>
                  {(onRemove) => (
                    <button
                      type="button"
                      aria-label={t().removeAttachment(att.name)}
                      onClick={() => onRemove()(att.id)}
                      class="ml-0.5 rounded-sm p-0.5 text-muted-foreground hover:bg-accent hover:text-accent-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                    >
                      <IconX size={10} />
                    </button>
                  )}
                </Show>
              </div>
              <Show when={att.status === "error"}>
                <Show
                  when={errorMessage()}
                  fallback={
                    <span role="alert" class="sr-only">
                      {t().attachmentError}
                    </span>
                  }
                >
                  {(message) => (
                    <span
                      role="alert"
                      class="truncate text-[11px] leading-tight text-destructive"
                      title={message()}
                    >
                      {message()}
                    </span>
                  )}
                </Show>
              </Show>
            </li>
          );
        }}
      </For>
    </ul>
  );
}
