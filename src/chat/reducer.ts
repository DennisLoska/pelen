import type {
  ChatAttachmentRef,
  ChatErrorCode,
  ChatEvent,
  ChatFinishReason,
  ChatRouteInfo,
  ChatUsage,
  MediaPart,
  UiMessage,
  UiMessagePart,
} from "./protocol.js";

export type ChatStatus = "idle" | "streaming" | "error";

export interface ChatState {
  sessionId?: string;
  messages: UiMessage[];
  status: ChatStatus;
  /** Id of the assistant message currently being streamed; cleared on terminal events. */
  activeMessageId?: string;
  statusLabel?: string;
  activityLabel?: string;
  route?: ChatRouteInfo;
  usage?: ChatUsage;
  finishReason?: ChatFinishReason;
  error?: { code: ChatErrorCode; message: string; retryable: boolean };
}

export type ChatAction =
  | {
      type: "user_message";
      id: string;
      content: string;
      attachments?: ChatAttachmentRef[];
      createdAt?: number;
    }
  | { type: "abort" }
  | { type: "reset" }
  | { type: "truncate_from"; messageId: string }
  | { type: "load"; sessionId?: string; messages: UiMessage[] };

function cloneMediaPart(part: MediaPart): MediaPart {
  return {
    ...part,
    ...(part.meta !== undefined ? { meta: { ...part.meta } } : {}),
  };
}

function clonePart(part: UiMessagePart): UiMessagePart {
  if (part.type === "media") {
    return cloneMediaPart(part);
  }
  return { ...part };
}

function cloneMessage(message: UiMessage): UiMessage {
  return {
    ...message,
    parts: message.parts.map(clonePart),
    ...(message.attachments !== undefined
      ? { attachments: message.attachments.map((attachment) => ({ ...attachment })) }
      : {}),
    ...(message.error !== undefined ? { error: { ...message.error } } : {}),
  };
}

export function initialChatState(init?: Partial<ChatState>): ChatState {
  if (!init) {
    return { messages: [], status: "idle" };
  }
  return {
    ...init,
    messages: init.messages ? init.messages.map(cloneMessage) : [],
    status: init.status ?? "idle",
  };
}

function failRunningTools(parts: readonly UiMessagePart[]): UiMessagePart[] {
  return parts.map((part) =>
    part.type === "tool" && part.status === "running"
      ? { ...part, status: "failed" as const }
      : part,
  );
}

function ensureStreamingAssistant(
  messages: readonly UiMessage[],
  now?: number,
): {
  messages: UiMessage[];
  target: UiMessage;
  index: number;
} {
  const lastIndex = messages.length - 1;
  const last = lastIndex >= 0 ? messages[lastIndex] : undefined;
  if (last && last.role === "assistant" && last.status === "streaming") {
    return {
      messages: messages.slice(),
      target: last,
      index: lastIndex,
    };
  }
  const synthesized: UiMessage = {
    id: `assistant-${messages.length}`,
    role: "assistant",
    parts: [],
    status: "streaming",
    createdAt: now ?? Date.now(),
  };
  return {
    messages: [...messages, synthesized],
    target: synthesized,
    index: messages.length,
  };
}

function appendStreamPart(
  state: ChatState,
  kind: "text" | "reasoning",
  text: string,
  now?: number,
): ChatState {
  const { messages, target, index } = ensureStreamingAssistant(state.messages, now);
  const lastPart = target.parts[target.parts.length - 1];
  const nextParts: UiMessagePart[] =
    lastPart && lastPart.type === kind
      ? [...target.parts.slice(0, -1), { type: kind, text: lastPart.text + text }]
      : [...target.parts, { type: kind, text }];
  messages[index] = {
    ...target,
    parts: nextParts,
  };
  const next: ChatState = {
    ...state,
    messages,
    status: "streaming",
    activeMessageId: target.id,
  };
  if (kind === "text") {
    delete next.activityLabel;
  }
  return next;
}

function withoutActive(state: ChatState): ChatState {
  const next = { ...state };
  delete next.activeMessageId;
  return next;
}

function resolveTerminalTargetIndex(state: ChatState): number {
  if (state.activeMessageId !== undefined) {
    return state.messages.findIndex((msg) => msg.id === state.activeMessageId);
  }
  return state.messages.length - 1;
}

function replaceMessageAt(
  messages: readonly UiMessage[],
  index: number,
  updated: UiMessage,
): UiMessage[] {
  return [...messages.slice(0, index), updated, ...messages.slice(index + 1)];
}

function abortCurrent(state: ChatState): ChatState {
  const targetIndex = resolveTerminalTargetIndex(state);
  const target = targetIndex >= 0 ? state.messages[targetIndex] : undefined;
  const messages =
    target && target.role === "assistant" && target.status === "streaming"
      ? replaceMessageAt(state.messages, targetIndex, {
          ...target,
          status: "aborted",
          parts: failRunningTools(target.parts),
        })
      : state.messages;
  const next: ChatState = {
    ...withoutActive(state),
    messages,
    status: "idle",
    statusLabel: undefined,
  };
  delete next.activityLabel;
  return next;
}

export function reduceChat(
  state: ChatState,
  input: ChatEvent | ChatAction,
  now?: number,
): ChatState {
  switch (input.type) {
    case "user_message": {
      const userMessage: UiMessage = {
        id: input.id,
        role: "user",
        parts: [{ type: "text", text: input.content }],
        ...(input.attachments !== undefined
          ? { attachments: input.attachments.map((attachment) => ({ ...attachment })) }
          : {}),
        status: "done",
        createdAt: input.createdAt ?? now ?? Date.now(),
      };
      const next: ChatState = {
        ...state,
        messages: [...state.messages, userMessage],
        status: "streaming",
      };
      delete next.statusLabel;
      delete next.activityLabel;
      delete next.error;
      delete next.route;
      delete next.usage;
      delete next.finishReason;
      return next;
    }

    case "session": {
      const lastIndex = state.messages.length - 1;
      const last = lastIndex >= 0 ? state.messages[lastIndex] : undefined;
      const messages =
        last && last.role === "assistant" && last.status === "streaming"
          ? [...state.messages.slice(0, lastIndex), { ...last, id: input.messageId }]
          : [
              ...state.messages,
              {
                id: input.messageId,
                role: "assistant" as const,
                parts: [],
                status: "streaming" as const,
                createdAt: now ?? Date.now(),
              },
            ];
      const next: ChatState = {
        ...state,
        sessionId: input.sessionId,
        messages,
        status: "streaming",
        activeMessageId: input.messageId,
      };
      delete next.error;
      return next;
    }

    case "delta":
      return appendStreamPart(state, "text", input.text, now);

    case "reasoning":
      return appendStreamPart(state, "reasoning", input.text, now);

    case "tool_call": {
      const { messages, target, index } = ensureStreamingAssistant(state.messages, now);
      messages[index] = {
        ...target,
        parts: [
          ...target.parts,
          {
            type: "tool",
            id: input.id,
            name: input.name,
            args: input.args,
            ...(input.activityLabel !== undefined ? { activityLabel: input.activityLabel } : {}),
            status: "running",
          },
        ],
      };
      const next: ChatState = {
        ...state,
        messages,
        status: "streaming",
        activeMessageId: target.id,
      };
      if (input.activityLabel !== undefined) {
        next.activityLabel = input.activityLabel;
      } else {
        delete next.activityLabel;
      }
      return next;
    }

    case "media": {
      const { messages, target, index } = ensureStreamingAssistant(state.messages, now);
      messages[index] = {
        ...target,
        parts: [...target.parts, cloneMediaPart(input.media)],
      };
      return {
        ...state,
        messages,
        status: "streaming",
        activeMessageId: target.id,
      };
    }

    case "tool_result": {
      for (let i = state.messages.length - 1; i >= 0; i -= 1) {
        const msg = state.messages[i];
        if (!msg || msg.role !== "assistant") {
          continue;
        }
        const partIndex = msg.parts.findIndex(
          (part) => part.type === "tool" && part.id === input.id,
        );
        if (partIndex === -1) {
          continue;
        }
        const existing = msg.parts[partIndex];
        if (!existing || existing.type !== "tool") {
          continue;
        }
        const updatedPart: UiMessagePart = {
          ...existing,
          status: input.ok ? "done" : "failed",
          ...(input.summary !== undefined ? { summary: input.summary } : {}),
          ...(input.result !== undefined ? { result: input.result } : {}),
        };
        const nextParts = [
          ...msg.parts.slice(0, partIndex),
          updatedPart,
          ...msg.parts.slice(partIndex + 1),
        ];
        const nextMessages = [
          ...state.messages.slice(0, i),
          { ...msg, parts: nextParts },
          ...state.messages.slice(i + 1),
        ];
        let nextActivityLabel: string | undefined;
        for (let p = nextParts.length - 1; p >= 0; p -= 1) {
          const part = nextParts[p];
          if (part && part.type === "tool" && part.status === "running") {
            nextActivityLabel = part.activityLabel;
            break;
          }
        }
        const next: ChatState = {
          ...state,
          messages: nextMessages,
        };
        if (nextActivityLabel !== undefined) {
          next.activityLabel = nextActivityLabel;
        } else {
          delete next.activityLabel;
        }
        return next;
      }
      return state;
    }

    case "status": {
      const label = input.label ?? input.phase;
      return {
        ...state,
        statusLabel: label,
        activityLabel: label,
      };
    }

    case "done": {
      const targetIndex = resolveTerminalTargetIndex(state);
      const target = targetIndex >= 0 ? state.messages[targetIndex] : undefined;
      const messages =
        target && target.role === "assistant" && target.status === "streaming"
          ? replaceMessageAt(state.messages, targetIndex, {
              ...target,
              status: "done",
              parts: failRunningTools(target.parts),
            })
          : state.messages;
      const next: ChatState = {
        ...withoutActive(state),
        messages,
        status: "idle",
        statusLabel: undefined,
        finishReason: input.finishReason,
      };
      delete next.activityLabel;
      if (input.route !== undefined) {
        next.route = { ...input.route };
      } else {
        delete next.route;
      }
      if (input.usage !== undefined) {
        next.usage = { ...input.usage };
      } else {
        delete next.usage;
      }
      return next;
    }

    case "aborted":
    case "abort":
      return abortCurrent(state);

    case "error": {
      const error = {
        code: input.code,
        message: input.message,
        retryable: input.retryable,
      };
      const targetIndex = resolveTerminalTargetIndex(state);
      const target = targetIndex >= 0 ? state.messages[targetIndex] : undefined;
      const messages =
        target && target.role === "assistant" && target.status !== "done"
          ? replaceMessageAt(state.messages, targetIndex, {
              ...target,
              status: "error",
              parts: failRunningTools(target.parts),
              error,
            })
          : [
              ...state.messages,
              {
                id: `assistant-${state.messages.length}`,
                role: "assistant" as const,
                parts: [],
                status: "error" as const,
                error,
                createdAt: now ?? Date.now(),
              },
            ];
      const next: ChatState = {
        ...withoutActive(state),
        messages,
        status: "error",
        statusLabel: undefined,
        error,
      };
      delete next.activityLabel;
      return next;
    }

    case "truncate_from": {
      const idx = state.messages.findIndex((msg) => msg.id === input.messageId);
      if (idx === -1) {
        return state;
      }
      const messages = state.messages.slice(0, idx);
      const next: ChatState = {
        ...state,
        messages,
        status: "idle",
      };
      delete next.statusLabel;
      delete next.activityLabel;
      delete next.error;
      if (
        next.activeMessageId !== undefined &&
        !messages.some((msg) => msg.id === next.activeMessageId)
      ) {
        delete next.activeMessageId;
      }
      return next;
    }

    case "load":
      return {
        ...(input.sessionId !== undefined ? { sessionId: input.sessionId } : {}),
        messages: input.messages.map(cloneMessage),
        status: "idle",
      };

    case "reset":
      return initialChatState();
  }
}

export function messageText(message: UiMessage): string {
  let text = "";
  for (const part of message.parts) {
    if (part.type === "text") {
      text += part.text;
    }
  }
  return text;
}
