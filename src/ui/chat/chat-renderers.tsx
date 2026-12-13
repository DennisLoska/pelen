import { createContext, createMemo, useContext, type JSX } from "solid-js";
import type { ChatJsonValue, CustomPart, MediaPart, ToolPart } from "../../chat/index.js";

/** Identifies the chat message that owns a renderer. */
export interface ChatRenderIds {
  /** Current session ID, if available. */
  readonly sessionId: string | undefined;
  /** ID of the message containing the rendered part. */
  readonly messageId: string;
}

/** An application-defined action requested by a renderer. */
export interface ChatRenderAction {
  /** Action name recognized by the host. */
  readonly name: string;
  /** JSON data passed to the host with the action. @default undefined */
  readonly data?: ChatJsonValue;
}

/** Message identity and interaction methods available to a chat renderer. */
export interface ChatRenderContext extends ChatRenderIds {
  /**
   * Sends a trimmed text follow-up through the host or panel.
   * @param text - Follow-up text.
   * @returns Whether the follow-up was sent. Blank text, a busy panel, or an absent send handler resolve to false.
   * @throws If the selected send callback throws or rejects.
   */
  send(text: string): Promise<boolean>;
  /**
   * Dispatches an application-defined action with the current message IDs.
   * @param action - Action to dispatch.
   * @returns Whether an action handler was configured and completed.
   * @throws If the action handler throws or rejects.
   */
  act(action: ChatRenderAction): Promise<boolean>;
}

/**
 * Renders an inline chat part with access to message actions.
 * @typeParam Part - Part accepted by this renderer.
 * @param part - Reactive part view or sanitized media segment. Read reactive fields inside JSX or a reactive computation to observe updates.
 * @param ctx - Origin IDs and interaction hooks.
 * @returns Solid JSX for the part.
 */
export type ChatPartRenderer<Part> = (part: Part, ctx: ChatRenderContext) => JSX.Element;

/**
 * Registry of chat renderer functions keyed by custom part kind or tool name.
 * @typeParam Part - Part accepted by registry entries.
 */
export type ChatRendererMap<Part> = Readonly<Partial<Record<string, ChatPartRenderer<Part>>>>;

/** Sanitized group of images or a single video or audio item passed to a media renderer. */
export type ChatMediaSegment =
  | { readonly kind: "image"; readonly items: readonly MediaPart[] }
  | { readonly kind: "video" | "audio"; readonly item: MediaPart };

/** Renderer overrides and interactions supplied by a chat surface. */
export interface ChatRendererProps {
  /** Custom part renderers keyed by namespaced kind. @default undefined */
  renderers?: ChatRendererMap<CustomPart>;
  /** Inline tool renderers keyed by tool name. @default undefined */
  toolRenderers?: ChatRendererMap<ToolPart>;
  /** Renders sanitized media. A nullish result selects the built-in view. @default undefined */
  renderMedia?: ChatPartRenderer<ChatMediaSegment>;
  /** Handles renderer actions with their origin IDs. @default undefined */
  onAction?: (action: ChatRenderAction, ids: ChatRenderIds) => void | Promise<void>;
}

type Send = ChatRenderContext["send"];

interface RendererOptions {
  readonly renderers: ChatRendererProps["renderers"];
  readonly toolRenderers: ChatRendererProps["toolRenderers"];
  readonly renderMedia: ChatRendererProps["renderMedia"];
  readonly onAction: ChatRendererProps["onAction"];
  readonly send: Send | undefined;
}

const ChatRenderersContext = createContext<RendererOptions>();

function mergeRenderers<Part>(
  parent: ChatRendererMap<Part> | undefined,
  local: ChatRendererMap<Part> | undefined,
): ChatRendererMap<Part> | undefined {
  if (local === undefined) {
    return parent;
  }
  const merged: Record<string, ChatPartRenderer<Part> | undefined> = Object.create(null);
  for (const map of [parent, local]) {
    if (map !== undefined) {
      for (const key of Object.keys(map)) {
        merged[key] = map[key];
      }
    }
  }
  return merged;
}

export function lookupRenderer<Part>(
  map: ChatRendererMap<Part> | undefined,
  key: string,
): ChatPartRenderer<Part> | undefined {
  if (map !== undefined && Object.hasOwn(map, key)) {
    const renderer = map[key];
    if (typeof renderer === "function") {
      return renderer;
    }
  }
  return undefined;
}

export function useChatRendererOptions(
  local: ChatRendererProps,
  localSend?: () => Send | undefined,
): RendererOptions {
  const parent = useContext(ChatRenderersContext);
  const renderers = createMemo(() => mergeRenderers(parent?.renderers, local.renderers));
  const toolRenderers = createMemo(() => mergeRenderers(parent?.toolRenderers, local.toolRenderers));
  return {
    get renderers() {
      return renderers();
    },
    get toolRenderers() {
      return toolRenderers();
    },
    get renderMedia() {
      return local.renderMedia ?? parent?.renderMedia;
    },
    get onAction() {
      return local.onAction ?? parent?.onAction;
    },
    get send() {
      return localSend?.() ?? parent?.send;
    },
  };
}

export function ChatRendererScope(props: {
  options: ChatRendererProps;
  send?: Send | undefined;
  children: JSX.Element;
}): JSX.Element {
  const options = useChatRendererOptions(props.options, () => props.send);
  return (
    <ChatRenderersContext.Provider value={options}>
      {props.children}
    </ChatRenderersContext.Provider>
  );
}

export function UnsupportedChatCard(props: { kind: string }): JSX.Element {
  return (
    <div
      role="region"
      aria-label="Unsupported chat card"
      class="rounded-md border border-border bg-muted/50 px-3 py-2"
    >
      <p>Unsupported chat card</p>
      <span class="font-mono text-xs text-muted-foreground">{props.kind}</span>
    </div>
  );
}
