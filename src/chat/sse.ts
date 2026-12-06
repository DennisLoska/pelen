import { isChatEvent, type ChatEvent } from "./protocol.js";

export const SSE_HEARTBEAT = ": ping\n\n";

export interface SSEMessage {
  id?: string;
  event?: string;
  data: string;
}

export interface SSEParser {
  push(chunk: string | Uint8Array): SSEMessage[];
  flush(): SSEMessage[];
}

export function encodeSSE(event: unknown, id?: number | string): string {
  if (typeof id === "string" && /[\r\n\0]/.test(id)) {
    throw new RangeError("SSE event id must not contain CR, LF, or NUL characters.");
  }
  const payload = JSON.stringify(event);
  if (id !== undefined) {
    return `id: ${String(id)}\ndata: ${payload}\n\n`;
  }
  return `data: ${payload}\n\n`;
}

export function createSSEParser(): SSEParser {
  const decoder = new TextDecoder("utf-8");
  let buffer = "";
  let skipLeadingLf = false;
  let dataLines: string[] = [];
  let eventName: string | undefined;
  let eventId: string | undefined;

  function dispatch(out: SSEMessage[]): void {
    if (dataLines.length > 0) {
      const message: SSEMessage = { data: dataLines.join("\n") };
      if (eventId !== undefined) {
        message.id = eventId;
      }
      if (eventName !== undefined) {
        message.event = eventName;
      }
      out.push(message);
    }
    dataLines = [];
    eventName = undefined;
    eventId = undefined;
  }

  function processLine(line: string, out: SSEMessage[]): void {
    if (line.length === 0) {
      dispatch(out);
      return;
    }
    if (line.startsWith(":")) {
      return;
    }
    const colon = line.indexOf(":");
    const field = colon === -1 ? line : line.slice(0, colon);
    let value = colon === -1 ? "" : line.slice(colon + 1);
    if (value.startsWith(" ")) {
      value = value.slice(1);
    }
    if (field === "data") {
      dataLines.push(value);
    } else if (field === "event") {
      eventName = value;
    } else if (field === "id" && !value.includes("\0")) {
      eventId = value;
    }
  }

  function drain(final: boolean, out: SSEMessage[]): void {
    let start = 0;
    if (skipLeadingLf && buffer.length > 0) {
      skipLeadingLf = false;
      if (buffer[0] === "\n") {
        start = 1;
      }
    }
    while (start < buffer.length) {
      let newlineIndex = -1;
      for (let i = start; i < buffer.length; i += 1) {
        const ch = buffer[i];
        if (ch === "\n" || ch === "\r") {
          newlineIndex = i;
          break;
        }
      }
      if (newlineIndex === -1) {
        break;
      }
      const ch = buffer[newlineIndex];
      processLine(buffer.slice(start, newlineIndex), out);
      if (ch === "\n") {
        start = newlineIndex + 1;
      } else if (newlineIndex + 1 < buffer.length) {
        start = buffer[newlineIndex + 1] === "\n" ? newlineIndex + 2 : newlineIndex + 1;
      } else {
        start = newlineIndex + 1;
        skipLeadingLf = true;
      }
    }
    if (start > 0) {
      buffer = buffer.slice(start);
    }
    if (final) {
      skipLeadingLf = false;
      if (buffer.length > 0) {
        processLine(buffer, out);
        buffer = "";
      }
      dispatch(out);
    }
  }

  return {
    push(chunk: string | Uint8Array): SSEMessage[] {
      const text =
        typeof chunk === "string" ? chunk : decoder.decode(chunk, { stream: true });
      buffer += text;
      const out: SSEMessage[] = [];
      drain(false, out);
      return out;
    },
    flush(): SSEMessage[] {
      buffer += decoder.decode();
      const out: SSEMessage[] = [];
      drain(true, out);
      return out;
    },
  };
}

export function parseChatEvent(data: string): ChatEvent | null {
  try {
    const parsed: unknown = JSON.parse(data);
    return isChatEvent(parsed) ? parsed : null;
  } catch {
    return null;
  }
}
