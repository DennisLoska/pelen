import { isChatEvent, parseCustomPart, type ChatEvent } from "./protocol.js";

function getOwnDataProperty(
  value: unknown,
  key: string,
): { readonly found: true; readonly value: unknown } | { readonly found: false } {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return { found: false };
  }
  try {
    const descriptor = Object.getOwnPropertyDescriptor(value, key);
    if (!descriptor?.enumerable || !Object.hasOwn(descriptor, "value")) {
      return { found: false };
    }
    return { found: true, value: descriptor.value };
  } catch {
    return { found: false };
  }
}

type TypePropertyInspection =
  | { readonly kind: "absent" }
  | { readonly kind: "invalid" }
  | { readonly kind: "own-data"; readonly enumerable: boolean; readonly value: unknown }
  | { readonly kind: "inherited-data"; readonly value: unknown };

function inspectTypeProperty(value: unknown): TypePropertyInspection {
  if (typeof value !== "object" || value === null) {
    return { kind: "absent" };
  }
  try {
    const ownDescriptor = Object.getOwnPropertyDescriptor(value, "type");
    if (ownDescriptor !== undefined) {
      if (!Object.hasOwn(ownDescriptor, "value")) {
        return { kind: "invalid" };
      }
      return {
        kind: "own-data",
        enumerable: ownDescriptor.enumerable === true,
        value: ownDescriptor.value,
      };
    }

    const visited = new Set<object>([value]);
    let proto: unknown = Object.getPrototypeOf(value);
    while (typeof proto === "object" && proto !== null) {
      if (visited.has(proto)) {
        return { kind: "invalid" };
      }
      visited.add(proto);
      const descriptor = Object.getOwnPropertyDescriptor(proto, "type");
      if (descriptor !== undefined) {
        if (!Object.hasOwn(descriptor, "value")) {
          return { kind: "invalid" };
        }
        return { kind: "inherited-data", value: descriptor.value };
      }
      proto = Object.getPrototypeOf(proto);
    }
    return { kind: "absent" };
  } catch {
    return { kind: "invalid" };
  }
}

/**
 * SSE comment frame (`: ping`) that servers write periodically to keep idle connections open.
 *
 * @remarks
 * {@link createSSEParser} ignores comment lines, so heartbeats never surface as messages.
 */
export const SSE_HEARTBEAT = ": ping\n\n";

/** One dispatched Server-Sent Events message. */
export interface SSEMessage {
  /** Value of the frame's `id:` field, when present. */
  id?: string;
  /** Value of the frame's `event:` field, when present. */
  event?: string;
  /** Joined `data:` lines of the frame, separated by `\n`. */
  data: string;
}

/** Incremental Server-Sent Events parser created by {@link createSSEParser}. */
export interface SSEParser {
  /** Feeds a text or UTF-8 byte chunk and returns the messages it completed. */
  push(chunk: string | Uint8Array): SSEMessage[];
  /** Ends the stream, returning any final message that was not terminated by a blank line. */
  flush(): SSEMessage[];
}

/**
 * Encodes a value as one SSE frame with a JSON `data:` line and an optional `id:` line.
 *
 * For a `custom` event, only the event type and the snapshot returned by
 * {@link parseCustomPart} go on the wire. Both `type` and `part` must be own,
 * enumerable data properties.
 *
 * @param event - Value to serialize with `JSON.stringify`, usually a {@link ChatEvent}.
 * @param id - Optional event ID written as the frame's `id:` field.
 * @returns The frame text, terminated by a blank line.
 * @remarks
 * Throws a `RangeError` when a string `id` contains CR, LF or NUL characters, which would break
 * the SSE framing. Throws a `TypeError` if `type` is an accessor or cannot be inspected,
 * or if a Custom Part event fails validation. JSON serialization errors propagate.
 * @example
 * ```ts
 * import { encodeSSE } from "@pelen/kit/chat";
 *
 * const frame = encodeSSE({ type: "delta", text: "Hi" }, 1);
 * // "id: 1\ndata: {\"type\":\"delta\",\"text\":\"Hi\"}\n\n"
 * ```
 */
export function encodeSSE(event: unknown, id?: number | string): string {
  if (typeof id === "string" && /[\r\n\0]/.test(id)) {
    throw new RangeError("SSE event id must not contain CR, LF, or NUL characters.");
  }
  let wireEvent: unknown = event;
  const typeProp = inspectTypeProperty(event);
  if (typeProp.kind === "invalid") {
    throw new TypeError("Invalid custom chat event payload.");
  }
  if (
    (typeProp.kind === "own-data" || typeProp.kind === "inherited-data") &&
    typeProp.value === "custom"
  ) {
    if (typeProp.kind !== "own-data" || !typeProp.enumerable) {
      throw new TypeError("Invalid custom chat event payload.");
    }
    const partProp = getOwnDataProperty(event, "part");
    const part = partProp.found ? parseCustomPart(partProp.value) : null;
    if (part === null) {
      throw new TypeError("Invalid custom chat event payload.");
    }
    wireEvent = { type: "custom", part };
  }
  const payload = JSON.stringify(wireEvent);
  if (id !== undefined) {
    return `id: ${String(id)}\ndata: ${payload}\n\n`;
  }
  return `data: ${payload}\n\n`;
}

// Limit for one event: the pending line plus the `data:` lines collected so far.
const MAX_SSE_EVENT_CHARS = 33_554_432;

/**
 * Creates an incremental Server-Sent Events parser that accepts arbitrary chunk boundaries.
 *
 * Handles CRLF, CR and LF line endings, multi-line `data:` fields, comment lines and multi-byte
 * UTF-8 characters split across chunks.
 *
 * @returns A new {@link SSEParser} with an empty buffer.
 * @remarks One event may span at most 33,554,432 characters. A larger event makes `push` and `flush`
 * throw an `Error`; the parser then keeps throwing, so cancel the stream and discard it.
 * @example
 * ```ts
 * import { createSSEParser, parseChatEvent } from "@pelen/kit/chat";
 *
 * const parser = createSSEParser();
 * const response = await fetch("https://example.com/api/chat", {
 *   method: "POST",
 *   headers: { "content-type": "application/json" },
 *   body: JSON.stringify({ message: { content: "Hi" } }),
 * });
 * const reader = response.body!.getReader();
 *
 * for (;;) {
 *   const { value, done } = await reader.read();
 *   const messages = done ? parser.flush() : parser.push(value);
 *   for (const message of messages) {
 *     console.log(parseChatEvent(message.data));
 *   }
 *   if (done) break;
 * }
 * ```
 */
export function createSSEParser(): SSEParser {
  const decoder = new TextDecoder("utf-8");
  let buffer = "";
  let skipLeadingLf = false;
  let dataLines: string[] = [];
  let dataChars = 0;
  let overflowed = false;
  let eventName: string | undefined;
  let eventId: string | undefined;

  // Once over the cap the parser stays failed: the rest of the stream starts mid-event.
  function assertWithinCap(pendingChars: number): void {
    if (overflowed || dataChars + pendingChars > MAX_SSE_EVENT_CHARS) {
      overflowed = true;
      buffer = "";
      dataLines = [];
      throw new Error(`Chat SSE event exceeds the maximum size of ${MAX_SSE_EVENT_CHARS} characters`);
    }
  }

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
    dataChars = 0;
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
      dataChars += line.length + 1;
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
      assertWithinCap(newlineIndex - start);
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
    assertWithinCap(buffer.length);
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
      assertWithinCap(0);
      const text =
        typeof chunk === "string" ? chunk : decoder.decode(chunk, { stream: true });
      buffer += text;
      // Without a line break there is nothing to parse, so skip rescanning the pending line.
      if (!skipLeadingLf && !/[\r\n]/.test(text)) {
        assertWithinCap(buffer.length);
        return [];
      }
      const out: SSEMessage[] = [];
      drain(false, out);
      return out;
    },
    flush(): SSEMessage[] {
      assertWithinCap(0);
      buffer += decoder.decode();
      const out: SSEMessage[] = [];
      drain(true, out);
      return out;
    },
  };
}

/**
 * Parses SSE `data` as JSON and validates it as a {@link ChatEvent}.
 *
 * A `custom` event is rebuilt from its type and a fresh {@link parseCustomPart}
 * snapshot, dropping extra fields on both envelopes.
 *
 * @param data - The `data` field of one SSE message.
 * @returns The Chat Event, or `null` when `data` is not valid JSON or not a valid Chat Event.
 * @example
 * ```ts
 * import { parseChatEvent } from "@pelen/kit/chat";
 *
 * const event = parseChatEvent('{"type":"done","finishReason":"stop"}');
 * if (event?.type === "done") {
 *   console.log(event.finishReason);
 * }
 * ```
 */
export function parseChatEvent(data: string): ChatEvent | null {
  try {
    const parsed: unknown = JSON.parse(data);
    const typeProp = getOwnDataProperty(parsed, "type");
    if (typeProp.found && typeProp.value === "custom") {
      const partProp = getOwnDataProperty(parsed, "part");
      if (!partProp.found) {
        return null;
      }
      const part = parseCustomPart(partProp.value);
      return part === null ? null : { type: "custom", part };
    }
    return isChatEvent(parsed) ? parsed : null;
  } catch {
    return null;
  }
}
