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

/**
 * Serializes a chat event into a Server-Sent Events (SSE) wire frame.
 *
 * When `event` has a `type` data property equal to `"custom"` (own or inherited),
 * requires `type` and `part` to be own enumerable data properties, validates `part`
 * with {@link parseCustomPart}, and serializes only the canonical `{ type: "custom", part }`
 * envelope. Rejects non-data `type` descriptors (such as getters or setters) on `event`
 * or its prototype chain without invoking them.
 *
 * @param event Event payload to serialize as compact JSON.
 * @param id Optional SSE event identifier.
 * @returns The formatted SSE frame ending with a blank line.
 * @throws {RangeError} When `id` is a string containing CR, LF, or NUL characters.
 * @throws {TypeError} When `event` has an invalid `type` descriptor or a `"custom"` event fails canonical Custom Part validation.
 * @example
 * ```ts
 * import { encodeSSE } from "@pelen/kit/chat";
 *
 * const frame = encodeSSE({ type: "delta", text: "Ready" }, 1);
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

/**
 * Parses and validates a JSON-encoded SSE `data` payload as a {@link ChatEvent}.
 *
 * For `"custom"` events, validates and clones `part` via {@link parseCustomPart}
 * and returns a fresh `{ type: "custom", part }` envelope with any extra fields stripped.
 *
 * @param data Raw JSON string from an SSE message `data` field.
 * @returns The validated {@link ChatEvent}, or `null` if parsing or validation fails.
 * @example
 * ```ts
 * import { parseChatEvent } from "@pelen/kit/chat";
 *
 * const event = parseChatEvent('{"type":"delta","text":"Ready"}');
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
