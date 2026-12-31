import { children, createEffect, createMemo, For, Show, type JSX } from "solid-js";
import { safeMediaUrl, type ChatAttachmentRef } from "../../chat/index.js";
import { CostBadge } from "../ai/cost-badge.js";
import { cn } from "../cn.js";
import { usePelenUi } from "../i18n/index.js";
import { ChatComposer, type ChatComposerProps } from "./chat-composer.js";
import type { ChatMessageProps } from "./chat-message.js";
import {
  ChatRendererScope,
  resolveChatUsageDisplay,
  useShowUsage,
  type ChatRendererProps,
} from "./chat-renderers.js";
import { useChatSettings } from "./chat-settings.js";
import { ChatThread } from "./chat-thread.js";
import type { PelenChat } from "./create-pelen-chat.js";

/** Props for {@link ChatPanel}. */
export interface ChatPanelProps extends ChatRendererProps {
  /** Chat state and actions, typically from `createPelenChat`. */
  chat: PelenChat;
  /**
   * Layout: `"panel"` is a bordered card, `"page"` a centered full-height column,
   * `"drawer"` fills its container (for example a `ChatSidebar`). @default "panel"
   */
  variant?: "panel" | "page" | "drawer";
  /** Title rendered in a simple header bar (ignored when `header` is given). */
  title?: JSX.Element;
  /** Custom header replacing the title bar. */
  header?: JSX.Element;
  /** Slot rendered directly above the thread (for example a quota or offline notice). */
  notice?: JSX.Element;
  /** Content shown while the conversation has no messages. */
  emptyState?: JSX.Element;
  /** Optional prompt chips shown while the conversation is empty; clicking one sends it. @default undefined */
  suggestions?: string[];
  /** Props forwarded to the {@link ChatComposer}. */
  composer?: Omit<ChatComposerProps, "onSend" | "onStop" | "streaming">;
  /**
   * Optional submit handler invoked instead of `chat.send` for the composer, suggestions, and part renderers.
   * Composer and suggestion submissions pass the message `text` and `attachments` (ready
   * attachment references or `undefined`). Renderers pass only the trimmed follow-up `text`.
   * @default undefined — use `chat.send`.
   */
  onSend?: (text: string, attachments?: ChatAttachmentRef[]) => void | Promise<void>;
  /** Custom message content renderer forwarded to each message. */
  renderContent?: ChatMessageProps["renderContent"];
  /** Forwarded to {@link ChatThread} to show raw tool call cards inline. @default false */
  showToolDetails?: boolean;
  /** Additional classes merged onto the root element. */
  class?: string;
}

const VARIANT_CLASSES: Record<NonNullable<ChatPanelProps["variant"]>, string> = {
  panel: "flex min-h-0 flex-col overflow-hidden rounded-xl border border-border bg-card",
  page: "mx-auto flex h-full min-h-0 w-full max-w-3xl flex-col",
  drawer: "flex h-full min-h-0 flex-col",
};

/**
 * Connects a {@link PelenChat} to a {@link ChatThread} and a
 * {@link ChatComposer}, with optional header, notice slot, empty state and suggestions.
 *
 * The thread inherits the panel's {@link ChatRendererProps} (including opt-in `showUsage`,
 * default `false`) and session ID. When `showUsage` resolves to `true` and `chat.sessionUsage`
 * carries usable accounting, the panel renders one compact Chat Session usage summary above
 * the composer. Renderer follow-ups skip composer attachments and return `false` while streaming.
 *
 * @example
 * ```tsx
 * import { ChatPanel, createPelenChat } from "@pelen/kit/ui";
 * import { sseTransport } from "@pelen/kit/chat";
 *
 * export function Assistant() {
 *   const chat = createPelenChat({ transport: sseTransport({ url: "https://example.com/api/chat" }) });
 *   return (
 *     <ChatPanel
 *       chat={chat}
 *       title="Assistant"
 *       renderers={{ "app.status": part => <span>{String(part.data)}</span> }}
 *       suggestions={["What can you do?"]}
 *       composer={{ placeholder: "Ask the assistant…" }}
 *     />
 *   );
 * }
 * ```
 * @example
 * Opt-in usage and estimated cost visibility
 * ```tsx
 * import { ChatPanel, createPelenChat } from "@pelen/kit/ui";
 * import type { ChatTransport } from "@pelen/kit/chat";
 *
 * declare const transport: ChatTransport;
 *
 * export function CostAwareAssistant() {
 *   const chat = createPelenChat({ transport });
 *   return <ChatPanel chat={chat} showUsage />;
 * }
 * ```
 */
export function ChatPanel(props: ChatPanelProps): JSX.Element {
  const ui = usePelenUi();
  const chatSettings = useChatSettings();
  // Read `chat` once per change: an inline `chat={createPelenChat(...)}` compiles to a
  // getter that would otherwise build a fresh chat on every access.
  const chat = createMemo(() => props.chat);
  const showUsage = useShowUsage(props);
  const attachmentsDisabledBySettings = (): boolean =>
    chatSettings !== undefined && !chatSettings.allowAttachments();
  const sttDisabledBySettings = (): boolean =>
    chatSettings !== undefined && !chatSettings.sttEnabled();
  const vadDisabledBySettings = (): boolean =>
    chatSettings !== undefined && (!chatSettings.sttEnabled() || !chatSettings.vadEnabled());

  createEffect(() => {
    if (!sttDisabledBySettings()) {
      return;
    }
    const voice = props.composer?.voice;
    if (voice !== undefined && (voice.state === "recording" || voice.state === "transcribing")) {
      voice.onCancel?.();
    }
  });
  createEffect(() => {
    if (!vadDisabledBySettings()) {
      return;
    }
    const vad = props.composer?.voice?.vad;
    if (vad !== undefined && vad.state !== "off") {
      if (vad.onStop) {
        vad.onStop();
      } else {
        vad.onToggle();
      }
    }
  });
  const streaming = (): boolean => chat().status() === "streaming";
  const sessionUsageDisplay = createMemo(() =>
    showUsage() ? resolveChatUsageDisplay(chat().sessionUsage?.()) : undefined,
  );
  const hasSuggestions = (): boolean => (props.suggestions?.length ?? 0) > 0;
  const statusLabel = (): string | undefined =>
    streaming() ? chat().statusLabel() || undefined : undefined;
  const activityLabel = (): string | undefined => {
    if (!streaming()) {
      return undefined;
    }
    const current = chat();
    const label = current.activityLabel ? current.activityLabel() : current.statusLabel();
    return label || undefined;
  };
  const hasStreamingAssistant = (): boolean =>
    chat().messages().some((m) => m.role === "assistant" && m.status === "streaming");

  const hasExternalAttachmentProps = (): boolean => {
    const composer = props.composer;
    if (composer === undefined) {
      return false;
    }
    return (
      composer.attachments !== undefined ||
      composer.onAttach !== undefined ||
      composer.onRemoveAttachment !== undefined ||
      composer.onRetryAttachment !== undefined
    );
  };
  const managedUploads = () => {
    const uploads = chat().uploads;
    return uploads !== undefined && !hasExternalAttachmentProps() ? uploads : undefined;
  };
  const attachmentsReady = (): boolean => {
    const uploads = managedUploads();
    if (uploads !== undefined) {
      return uploads.canSend();
    }
    return (props.composer?.attachments ?? []).every((attachment) => attachment.status === "ready");
  };
  const managedComposerProps = createMemo(() => {
    const uploads = managedUploads();
    if (uploads === undefined) {
      return {};
    }
    return {
      allowAttachments: props.composer?.allowAttachments ?? true,
      accept: props.composer?.accept ?? uploads.accept(),
      attachments: uploads.attachments(),
      onAttach: uploads.add,
      onRemoveAttachment: uploads.remove,
      onRetryAttachment: uploads.retry,
    };
  });

  const effectiveComposerProps = createMemo(() => {
    const merged: Omit<ChatComposerProps, "onSend" | "onStop" | "streaming"> = {
      ...(props.composer ?? {}),
      ...managedComposerProps(),
    };
    if (attachmentsDisabledBySettings()) {
      merged.allowAttachments = false;
      delete merged.onAttach;
      delete merged.onRetryAttachment;
    }
    if (sttDisabledBySettings()) {
      delete merged.voice;
      delete merged.micSlot;
    } else if (vadDisabledBySettings() && merged.voice?.vad !== undefined) {
      const nextVoice = { ...merged.voice };
      delete nextVoice.vad;
      merged.voice = nextVoice;
    }
    return merged;
  });

  const header = children(() => props.header);
  const title = children(() => (header() != null ? undefined : props.title));
  const notice = children(() => props.notice);
  const emptyState = children(() => props.emptyState);

  const emptyContent = (): JSX.Element | undefined => {
    const content = emptyState();
    if (content == null && !hasSuggestions()) {
      return undefined;
    }
    return (
      <div class="flex flex-col items-center justify-center gap-4 p-6 text-center">
        {content}
        <Show when={hasSuggestions()}>
          <ul aria-label={ui.messages().chat.suggestions} class="flex flex-wrap justify-center gap-2">
            <For each={props.suggestions}>
              {(suggestion) => (
                <li>
                  <button
                    type="button"
                    disabled={streaming() || Boolean(props.composer?.disabled) || !attachmentsReady()}
                    onClick={() => handleSend(suggestion)}
                    class="rounded-full border border-border bg-background px-3 py-1.5 text-sm text-foreground transition-colors hover:bg-accent hover:text-accent-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    {suggestion}
                  </button>
                </li>
              )}
            </For>
          </ul>
        </Show>
      </div>
    );
  };

  const readyAttachmentRefs = (): ChatAttachmentRef[] => {
    const uploads = managedUploads();
    if (uploads !== undefined) {
      return uploads.readyRefs();
    }
    return (props.composer?.attachments ?? [])
      .filter((attachment) => attachment.status === "ready")
      .map((attachment) => {
        if (attachment.ref !== undefined) {
          const safeRefUrl =
            attachment.ref.url !== undefined
              ? safeMediaUrl(attachment.ref.url, { allowBlob: false, allowDataImage: false }) ?? undefined
              : undefined;
          return {
            id: attachment.ref.id,
            name: attachment.ref.name,
            mimeType: attachment.ref.mimeType,
            size: attachment.ref.size,
            ...(safeRefUrl !== undefined ? { url: safeRefUrl } : {}),
          };
        }
        const rawUrl = attachment.url ?? attachment.previewUrl ?? "";
        const safeUrl =
          rawUrl.length > 0
            ? safeMediaUrl(rawUrl, {
                allowBlob: true,
                allowDataImage: attachment.mimeType.startsWith("image/"),
              }) ?? undefined
            : undefined;
        return {
          id: attachment.id,
          name: attachment.name,
          mimeType: attachment.mimeType,
          size: attachment.size,
          ...(safeUrl !== undefined ? { url: safeUrl } : {}),
        };
      });
  };

  const handleSend = (text: string): void => {
    if (streaming() || props.composer?.disabled || !attachmentsReady()) {
      return;
    }
    const refs = readyAttachmentRefs();
    const attachments = refs.length > 0 ? refs : undefined;
    if (props.onSend) {
      void props.onSend(text, attachments);
      return;
    }
    if (attachments === undefined) {
      if (hasExternalAttachmentProps() && chat().uploads !== undefined) {
        void chat().send(text, []);
      } else {
        void chat().send(text);
      }
    } else {
      void chat().send(text, attachments);
    }
  };

  const sendFromRenderer = async (text: string): Promise<boolean> => {
    const content = text.trim();
    if (content.length === 0 || streaming()) return false;
    const send = props.onSend;
    if (send === undefined) {
      if (chat().uploads !== undefined) {
        await chat().send(content, []);
      } else {
        await chat().send(content);
      }
    } else {
      await send(content);
    }
    return true;
  };
  return (
    <ChatRendererScope options={props} send={sendFromRenderer}>
      <div class={cn(VARIANT_CLASSES[props.variant ?? "panel"], props.class)}>
        <Show
          when={header() != null}
          fallback={
            <Show when={title() != null}>
              <div class="flex h-12 shrink-0 items-center border-b border-border px-4 text-sm font-semibold text-foreground">
                {title()}
              </div>
            </Show>
          }
        >
          {header()}
        </Show>
        {notice()}
        <ChatThread
          messages={chat().messages()}
          streaming={streaming()}
          onRetry={(id) => void chat().retry(id)}
          sessionId={chat().sessionId() ?? undefined}
          {...(props.renderContent ? { renderContent: props.renderContent } : {})}
          {...(props.showToolDetails !== undefined ? { showToolDetails: props.showToolDetails } : {})}
          {...(activityLabel() !== undefined ? { activityLabel: activityLabel() } : {})}
          emptyState={emptyContent()}
        />
        <Show when={!hasStreamingAssistant() ? statusLabel() : undefined}>
          {(label) => (
            <p role="status" class="shrink-0 px-4 pb-1 text-xs text-muted-foreground">
              {label()}
            </p>
          )}
        </Show>
        <Show when={sessionUsageDisplay()}>
          {(usage) => (
            <div
              data-chat-session-usage
              class="flex shrink-0 items-center justify-between gap-2 border-t border-border/60 px-4 py-1.5 text-xs text-muted-foreground"
            >
              <span>{ui.messages().chat.session}</span>
              <CostBadge
                {...(usage().costUsd !== undefined ? { costUsd: usage().costUsd } : {})}
                {...(usage().tokens !== undefined ? { tokens: usage().tokens } : {})}
                {...(usage().costIncomplete ? { costIncomplete: true } : {})}
              />
            </div>
          )}
        </Show>
        <div class="shrink-0 p-3">
          <ChatComposer
            {...effectiveComposerProps()}
            streaming={streaming()}
            onSend={handleSend}
            onStop={() => chat().stop()}
          />
        </div>
      </div>
    </ChatRendererScope>
  );
}
