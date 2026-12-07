import { createSignal, For, Match, onCleanup, Show, Switch, type JSX } from "solid-js";
import { messageText, type TextPart, type UiMessage } from "../../chat/index.js";
import { cn } from "../cn.js";
import { IconAlert, IconCheck, IconCopy, IconPaperclip, IconRefresh } from "../icons.js";
import { Alert, AlertDescription } from "../primitives/alert.js";
import { Button } from "../primitives/button.js";
import { Spinner } from "../primitives/spinner.js";
import { Markdown } from "./markdown.js";
import { ToolCallPill } from "./tool-call-pill.js";

/** Props for {@link ChatMessage}. */
export interface ChatMessageProps {
  /** Chat message to render (user bubble or assistant turn with text, reasoning, and tool parts). */
  message: UiMessage;
  /** Shows a "Retry" button on retryable errors; called with the message id. */
  onRetry?: (id: string) => void;
  /** Called with the message text after "Copy message" writes it to the clipboard. */
  onCopy?: (text: string) => void;
  /** Overrides rendering of assistant text parts (defaults to {@link Markdown}). */
  renderContent?: (part: TextPart, message: UiMessage) => JSX.Element;
  /** Additional classes merged onto the root element. */
  class?: string;
}

const COPIED_RESET_MS = 1500;

function UserMessage(props: ChatMessageProps): JSX.Element {
  return (
    <div
      data-role="user"
      class={cn(
        "ml-auto w-fit max-w-[85%] rounded-2xl bg-primary px-3 py-2 text-sm text-primary-foreground",
        props.class,
      )}
    >
      <p class="whitespace-pre-wrap break-words">{messageText(props.message)}</p>
      <Show when={(props.message.attachments?.length ?? 0) > 0}>
        <ul class="mt-1.5 flex flex-wrap gap-1" aria-label="Attachments">
          <For each={props.message.attachments}>
            {(att) => (
              <li class="inline-flex max-w-[200px] items-center gap-1 rounded-md bg-primary-foreground/15 px-1.5 py-0.5 text-xs">
                <IconPaperclip size={12} />
                <span class="truncate" title={att.name}>
                  {att.name}
                </span>
              </li>
            )}
          </For>
        </ul>
      </Show>
    </div>
  );
}

function AssistantMessage(props: ChatMessageProps): JSX.Element {
  const [copied, setCopied] = createSignal(false);
  let resetTimer: ReturnType<typeof setTimeout> | undefined;
  let disposed = false;
  onCleanup(() => {
    disposed = true;
    clearTimeout(resetTimer);
  });
  const text = (): string => messageText(props.message);

  // Reports the copy and shows feedback only once the clipboard write succeeded.
  const copy = async (): Promise<void> => {
    const value = text();
    const clipboard = (globalThis as { navigator?: { clipboard?: Partial<Clipboard> } }).navigator?.clipboard;
    if (typeof clipboard?.writeText !== "function") {
      return;
    }
    try {
      await clipboard.writeText(value);
    } catch {
      // Denied, insecure context or unavailable: no success feedback.
      return;
    }
    if (disposed) {
      return;
    }
    props.onCopy?.(value);
    if (disposed) {
      return;
    }
    setCopied(true);
    clearTimeout(resetTimer);
    resetTimer = setTimeout(() => setCopied(false), COPIED_RESET_MS);
  };

  return (
    <div data-role="assistant" class={cn("flex w-full flex-col gap-1.5 text-sm text-foreground", props.class)}>
      <For each={props.message.parts}>
        {(part) => (
          <Switch>
            <Match when={part.type === "text" ? part : undefined}>
              {(textPart) =>
                props.renderContent ? (
                  props.renderContent(textPart(), props.message)
                ) : (
                  <Markdown text={textPart().text} />
                )
              }
            </Match>
            <Match when={part.type === "reasoning" ? part : undefined}>
              {(reasoning) => (
                <details class="rounded-md border border-border bg-muted/50 px-2 py-1 text-xs text-muted-foreground">
                  <summary class="cursor-pointer select-none">Reasoning</summary>
                  <p class="mt-1 whitespace-pre-wrap">{reasoning().text}</p>
                </details>
              )}
            </Match>
            <Match when={part.type === "tool" ? part : undefined}>
              {(tool) => <ToolCallPill part={tool()} />}
            </Match>
          </Switch>
        )}
      </For>
      <Show when={props.message.status === "streaming" && props.message.parts.length === 0}>
        <Spinner size={14} label="Assistant is thinking" class="self-start text-muted-foreground" />
      </Show>
      <Show when={props.message.status === "aborted"}>
        <p class="text-xs italic text-muted-foreground">Stopped</p>
      </Show>
      <Show when={props.message.error}>
        {(error) => (
          <Alert variant="destructive">
            <IconAlert />
            <AlertDescription class="flex flex-wrap items-center justify-between gap-2">
              <span>{error().message}</span>
              <Show when={error().retryable ? props.onRetry : undefined}>
                {(onRetry) => (
                  <Button size="sm" variant="outline" onClick={() => onRetry()(props.message.id)}>
                    <IconRefresh size={14} />
                    Retry
                  </Button>
                )}
              </Show>
            </AlertDescription>
          </Alert>
        )}
      </Show>
      <Show when={props.message.status !== "streaming" && text().length > 0}>
        <div class="flex items-center gap-1 text-muted-foreground">
          <button
            type="button"
            aria-label="Copy message"
            data-copied={copied() ? "true" : undefined}
            onClick={() => void copy()}
            class="inline-flex size-7 items-center justify-center rounded-md hover:bg-accent hover:text-accent-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <Show when={copied()} fallback={<IconCopy size={14} />}>
              <IconCheck size={14} />
            </Show>
          </button>
          <span class="sr-only" aria-live="polite">
            {copied() ? "Copied" : ""}
          </span>
        </div>
      </Show>
    </div>
  );
}

/** One chat turn: a right-aligned user bubble or an assistant message with markdown, reasoning, tools and errors. */
export function ChatMessage(props: ChatMessageProps): JSX.Element {
  return (
    <Show when={props.message.role === "user"} fallback={<AssistantMessage {...props} />}>
      <UserMessage {...props} />
    </Show>
  );
}
