import { describe, expect, it } from "vitest";
import {
  CHAT_PROTOCOL_HEADER,
  CHAT_PROTOCOL_VERSION,
  createSSEParser,
  encodeSSE,
  sseTransport,
  streamChat,
  type ChatEvent,
} from "../../src/chat/index.js";

const CAP = 33_554_432;
const MIB = 1_048_576;
const OVER_CAP = /exceeds the maximum size of 33554432 characters/;

/** Endless `data:` line whose `cancel()` never settles, like a stuck connection. */
function endlessLine(prefix = "") {
  const state = { cancelled: 0, pulls: 0 };
  const chunk = new Uint8Array(MIB).fill(97);
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(new TextEncoder().encode(`${prefix}data: `));
    },
    pull(controller) {
      state.pulls += 1;
      controller.enqueue(chunk);
    },
    cancel() {
      state.cancelled += 1;
      return new Promise<void>(() => {});
    },
  });
  return { state, body };
}

function transportFor(body: ReadableStream<Uint8Array>) {
  return sseTransport({
    fetch: async () =>
      new Response(body, {
        headers: { [CHAT_PROTOCOL_HEADER]: String(CHAT_PROTOCOL_VERSION) },
      }),
  });
}

const INTERRUPTED: ChatEvent = {
  type: "error",
  code: "unavailable",
  message: "The chat stream connection was interrupted.",
  retryable: true,
};

describe("createSSEParser event cap", () => {
  it("accepts an event that fills the cap and rejects one character more", () => {
    const line = `data: ${"a".repeat(CAP - "data: ".length - 1)}`;
    const [message] = createSSEParser().push(`${line}\n\n`);
    expect(message?.data.length).toBe(CAP - "data: ".length - 1);
    expect(() => createSSEParser().push(`${line}a\n\n`)).toThrow(OVER_CAP);
  });

  it("throws on a line that never ends, then stays failed", () => {
    const parser = createSSEParser();
    const chunk = "a".repeat(MIB);
    parser.push("data: ");
    for (let i = 0; i < 31; i += 1) {
      expect(parser.push(chunk)).toEqual([]);
    }
    expect(() => parser.push(chunk)).toThrow(OVER_CAP);
    expect(() => parser.push("\n\ndata: next\n\n")).toThrow(OVER_CAP);
    expect(() => parser.flush()).toThrow(OVER_CAP);
  });

  it("counts collected data lines, including empty ones", () => {
    const long = createSSEParser();
    const line = `data: ${"a".repeat(MIB)}\n`;
    expect(() => {
      for (let i = 0; i < 33; i += 1) long.push(line);
    }).toThrow(OVER_CAP);

    const empty = createSSEParser();
    const emptyLines = "data:\n".repeat(200_000);
    expect(() => {
      for (let i = 0; i < 40; i += 1) empty.push(emptyLines);
    }).toThrow(OVER_CAP);
  }, 20_000); // Parses millions of lines, which is slow under V8 coverage.

  it("never trips on a long stream of small events or comments", () => {
    const parser = createSSEParser();
    const event = `data: ${"a".repeat(65_536)}\n\n`;
    let events = 0;
    for (let i = 0; i < 40; i += 1) {
      events += parser.push(event.repeat(16)).length;
    }
    expect(events).toBe(640);

    const comments = `: ${"a".repeat(1_021)}\n`.repeat(1_024);
    for (let i = 0; i < 40; i += 1) {
      expect(parser.push(comments)).toEqual([]);
    }
    expect(parser.push("data: ok\n\n")).toEqual([{ data: "ok" }]);
  });

  it("keeps one chunk of many events intact when the chunk itself is over the cap", () => {
    const event = `data: ${"a".repeat(MIB)}\n\n`;
    expect(createSSEParser().push(event.repeat(34))).toHaveLength(34);
  });

  it("still joins lines and CRLF pairs split across chunks without line breaks", () => {
    const parser = createSSEParser();
    const out = ["data: a", "b", "c\r", "", "\ndata: d\r", "\n", "\r", "\n", "data: e"].flatMap((c) =>
      parser.push(c),
    );
    expect([...out, ...parser.flush()]).toEqual([{ data: "abc\nd" }, { data: "e" }]);
  });
});

describe("sseTransport event cap", () => {
  it("yields earlier events, then its interrupted error, and cancels a stuck connection", async () => {
    const { state, body } = endlessLine(encodeSSE({ type: "delta", text: "Hi" }));
    const events: ChatEvent[] = [];
    for await (const event of transportFor(body)(
      { message: { content: "Hi" } },
      new AbortController().signal,
    )) {
      events.push(event);
    }
    expect(events).toEqual([{ type: "delta", text: "Hi" }, INTERRUPTED]);
    expect(state.cancelled).toBe(1);
    expect(state.pulls).toBeLessThan(40);
    expect(body.locked).toBe(false);
  });

  it("has cancelled the connection by the time the error event arrives", async () => {
    const { state, body } = endlessLine();
    const iterator = transportFor(body)(
      { message: { content: "Hi" } },
      new AbortController().signal,
    )[Symbol.asyncIterator]();
    expect((await iterator.next()).value).toEqual(INTERRUPTED);
    expect(state.cancelled).toBe(1);
  });

  it("ends streamChat with exactly one terminal error", async () => {
    const { state, body } = endlessLine();
    const events: ChatEvent[] = [];
    for await (const event of streamChat(
      { message: { content: "Hi" } },
      { transport: transportFor(body), signal: new AbortController().signal },
    )) {
      events.push(event);
    }
    expect(events).toEqual([INTERRUPTED]);
    expect(state.cancelled).toBe(1);
  });
});
