import { safeAttachmentUrl } from "../attachment-url.js";
import { safeMediaUrl } from "../media-url.js";
import type {
  ChatAttachmentRef,
  MediaPart,
  ToolPart,
  UiMessage,
  UiMessagePart,
} from "../protocol.js";
import type { StoredChatMessage } from "./types.js";

function cloneAttachments(
  attachments: readonly ChatAttachmentRef[] | undefined,
): ChatAttachmentRef[] | undefined {
  if (attachments === undefined || attachments.length === 0) {
    return undefined;
  }
  return attachments.map((attachment) => {
    const safeUrl =
      attachment.url !== undefined
        ? safeAttachmentUrl(attachment.url, attachment.mimeType)
        : null;
    return {
      id: attachment.id,
      name: attachment.name,
      mimeType: attachment.mimeType,
      size: attachment.size,
      ...(safeUrl !== null ? { url: safeUrl } : {}),
    };
  });
}

function cloneMediaPart(part: MediaPart): MediaPart | null {
  const url = safeMediaUrl(part.url);
  if (url === null) {
    return null;
  }
  let poster: string | undefined;
  if (part.poster !== undefined) {
    const safePoster = safeMediaUrl(part.poster);
    if (safePoster !== null) {
      poster = safePoster;
    }
  }
  const copy: MediaPart = {
    type: "media",
    kind: part.kind,
    url,
  };
  if (part.id !== undefined) copy.id = part.id;
  if (part.alt !== undefined) copy.alt = part.alt;
  if (part.title !== undefined) copy.title = part.title;
  if (part.mimeType !== undefined) copy.mimeType = part.mimeType;
  if (poster !== undefined) copy.poster = poster;
  if (part.width !== undefined) copy.width = part.width;
  if (part.height !== undefined) copy.height = part.height;
  if (part.durationSec !== undefined) copy.durationSec = part.durationSec;
  if (part.meta !== undefined) copy.meta = { ...part.meta };
  return copy;
}

function cloneArgs(args: unknown): unknown {
  if (args === undefined || args === null || typeof args !== "object") {
    return args;
  }
  try {
    return structuredClone(args);
  } catch {
    return args;
  }
}

function appendAssistantParts(target: UiMessagePart[], message: StoredChatMessage): void {
  if (typeof message.reasoning === "string" && message.reasoning.length > 0) {
    target.push({ type: "reasoning", text: message.reasoning });
  }
  if (message.content.length > 0) {
    target.push({ type: "text", text: message.content });
  }
  if (message.toolCalls !== undefined) {
    for (const call of message.toolCalls) {
      const part: ToolPart = {
        type: "tool",
        id: call.id,
        name: call.name,
        args: cloneArgs(call.args),
        status: "failed",
      };
      target.push(part);
    }
  }
  if (message.media !== undefined) {
    for (const media of message.media) {
      const cloned = cloneMediaPart(media);
      if (cloned !== null) {
        target.push(cloned);
      }
    }
  }
}

function attachToolResult(messages: UiMessage[], toolMessage: StoredChatMessage): void {
  const callId = toolMessage.toolCallId;
  if (callId === undefined) {
    return;
  }
  for (let i = messages.length - 1; i >= 0; i -= 1) {
    const msg = messages[i];
    if (msg === undefined || msg.role !== "assistant") {
      continue;
    }
    for (let j = 0; j < msg.parts.length; j += 1) {
      const part = msg.parts[j];
      if (part !== undefined && part.type === "tool" && part.id === callId) {
        msg.parts[j] = {
          ...part,
          status: toolMessage.ok === false ? "failed" : "done",
          ...(toolMessage.content.length > 0 ? { summary: toolMessage.content } : {}),
        };
        return;
      }
    }
  }
}

/**
 * Converts persisted `StoredChatMessage[]` (user, assistant, tool) into client-ready
 * `UiMessage[]`, preserving reasoning, text, tool call/result status, attachments, and media.
 */
export function storedToUiMessages(messages: readonly StoredChatMessage[]): UiMessage[] {
  const result: UiMessage[] = [];
  let currentAssistant: UiMessage | null = null;
  let lastRole: StoredChatMessage["role"] | null = null;

  for (const message of messages) {
    if (message.role === "user") {
      currentAssistant = null;
      const parts: UiMessagePart[] = [];
      if (message.content.length > 0 || !message.media?.length) {
        parts.push({ type: "text", text: message.content });
      }
      if (message.media !== undefined) {
        for (const media of message.media) {
          const cloned = cloneMediaPart(media);
          if (cloned !== null) {
            parts.push(cloned);
          }
        }
      }
      const attachments = cloneAttachments(message.attachments);
      result.push({
        id: message.id,
        role: "user",
        parts,
        ...(attachments !== undefined ? { attachments } : {}),
        status: "done",
        createdAt: message.createdAt,
      });
    } else if (message.role === "assistant") {
      if (currentAssistant !== null && lastRole === "tool") {
        appendAssistantParts(currentAssistant.parts, message);
      } else {
        const parts: UiMessagePart[] = [];
        appendAssistantParts(parts, message);
        const uiMessage: UiMessage = {
          id: message.id,
          role: "assistant",
          parts,
          status: "done",
          createdAt: message.createdAt,
        };
        result.push(uiMessage);
        currentAssistant = uiMessage;
      }
    } else if (message.role === "tool") {
      attachToolResult(result, message);
    }
    lastRole = message.role;
  }

  return result;
}
