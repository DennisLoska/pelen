import { describe, expect, it } from "vitest";

import {
  createSSEParser,
  encodeSSE,
  isChatEvent,
  parseChatEvent,
  SSE_HEARTBEAT,
} from "../../src/chat/index.js";

const encoder = new TextEncoder();
const events = [
  { type: "session", sessionId: "s1", messageId: "m1" },
  { type: "delta", text: "héllo 👋" },
  { type: "reasoning", text: "thinking" },
  { type: "tool_call", id: "t1", name: "search", args: { q: "x" } },
  { type: "tool_result", id: "t1", ok: true, summary: "found", result: [1] },
  {
    type: "done",
    route: { provider: "openai", model: "test" },
    usage: { inputTokens: 1 },
    finishReason: "stop",
  },
] as const;

describe("chat SSE codec", () => {
  it("encodes optional ids and compact JSON", () => {
    expect(encodeSSE({ type: "delta", text: "hi" }, 3)).toBe(
      'id: 3\ndata: {"type":"delta","text":"hi"}\n\n',
    );
    expect(encodeSSE({ type: "delta", text: "hi" })).toBe(
      'data: {"type":"delta","text":"hi"}\n\n',
    );
  });

  it("round trips every event at every UTF-8 byte split and ignores heartbeats", () => {
    const wire = events.map((event) => encodeSSE(event)).join(SSE_HEARTBEAT);
    const bytes = encoder.encode(wire);
    for (let split = 1; split < bytes.length; split += 1) {
      const parser = createSSEParser();
      const frames = [
        ...parser.push(bytes.slice(0, split)),
        ...parser.push(bytes.slice(split)),
        ...parser.flush(),
      ];
      expect(
        frames.flatMap((frame) => {
          const event = parseChatEvent(frame.data);
          return event === null ? [] : [event];
        }),
        `split at byte ${split}`,
      ).toEqual(events);
    }
  });

  it("parses CRLF framing when CR and LF are split across chunks", () => {
    const wire = encodeSSE(events[0]).replaceAll("\n", "\r\n");
    const bytes = encoder.encode(wire);
    for (let split = 1; split < bytes.length; split += 1) {
      const parser = createSSEParser();
      const frames = [
        ...parser.push(bytes.slice(0, split)),
        ...parser.push(bytes.slice(split)),
        ...parser.flush(),
      ];
      expect(
        frames.map((frame) => parseChatEvent(frame.data)),
        `CRLF split at byte ${split}`,
      ).toEqual([events[0]]);
    }
  });

  it("joins data lines and accepts a data field without a space", () => {
    const parser = createSSEParser();
    expect(
      parser.push(encoder.encode('data: {"type":\ndata:{"type":"aborted"}}\n\n')),
    ).toEqual([{ data: '{"type":\n{"type":"aborted"}}' }]);
  });

  it("returns null for malformed or unknown events and preserves valid done events", () => {
    expect(parseChatEvent('{"type":"nope"}')).toBeNull();
    expect(parseChatEvent("not json")).toBeNull();
    expect(parseChatEvent("null")).toBeNull();
    expect(parseChatEvent("[]")).toBeNull();
    expect(parseChatEvent('{"type":"done","finishReason":"invalid"}')).toBeNull();
    expect(parseChatEvent('{"type":"done","finishReason":"stop","route":"bad"}')).toBeNull();
    expect(parseChatEvent('{"type":"done","finishReason":"stop","usage":{"inputTokens":"bad"}}')).toBeNull();
    expect(parseChatEvent('{"type":"error","code":"nope","message":"x","retryable":true}')).toBeNull();
    expect(parseChatEvent('{"type":"status","phase":"thinking","label":"Working"}')).toEqual({
      type: "status",
      phase: "thinking",
      label: "Working",
    });
    expect(
      parseChatEvent('{"type":"error","code":"timeout","message":"Timed out","retryable":true}'),
    ).toEqual({
      type: "error",
      code: "timeout",
      message: "Timed out",
      retryable: true,
    });
    expect(parseChatEvent('{"type":"aborted"}')).toEqual({ type: "aborted" });
    expect(parseChatEvent(JSON.stringify(events[5]))).toEqual(events[5]);
  });

  it("handles lone CR line endings, id/event fields, string chunks, and trailing flush", () => {
    const parser = createSSEParser();
    const first = parser.push('id: 7\revent: custom\rdata: {"type":"aborted"}\r');
    const second = parser.push('\rdata: {"type":"delta","text":"tail"}');
    const flushed = parser.flush();
    expect([...first, ...second, ...flushed]).toEqual([
      { id: "7", event: "custom", data: '{"type":"aborted"}' },
      { data: '{"type":"delta","text":"tail"}' },
    ]);

    const trailingCr = createSSEParser();
    expect(trailingCr.push('data: {"type":"aborted"}\r')).toEqual([]);
    expect(trailingCr.flush()).toEqual([{ data: '{"type":"aborted"}' }]);
  });

  it("dispatches a CR-delimited frame at a chunk boundary immediately without flush", () => {
    const parser = createSSEParser();
    expect(parser.push('data: {"type":"aborted"}\r\r')).toEqual([
      { data: '{"type":"aborted"}' },
    ]);
    expect(parser.push('\ndata: {"type":"delta","text":"next"}\r\n\r\n')).toEqual([
      { data: '{"type":"delta","text":"next"}' },
    ]);
    expect(parser.flush()).toEqual([]);
  });
});

describe("chat SSE codec hardening", () => {
  it("rejects string ids containing CR, LF, or NUL so framing cannot be corrupted", () => {
    for (const id of ["a\nb", "a\rb", "a\0b", "\r\n"]) {
      expect(() => encodeSSE({ type: "aborted" }, id)).toThrow(RangeError);
    }
    expect(encodeSSE({ type: "aborted" }, "evt-1")).toBe('id: evt-1\ndata: {"type":"aborted"}\n\n');
  });

  it("rejects tool_call events that omit args and accepts any present args value", () => {
    expect(isChatEvent({ type: "tool_call", id: "1", name: "foo" })).toBe(false);
    expect(parseChatEvent('{"type":"tool_call","id":"1","name":"foo"}')).toBeNull();
    expect(isChatEvent({ type: "tool_call", id: "1", name: "foo", args: null })).toBe(true);
    expect(isChatEvent({ type: "tool_call", id: "1", name: "foo", args: undefined })).toBe(true);
  });
});
