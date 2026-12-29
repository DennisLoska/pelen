import { describe, expect, it, vi } from "vitest";

import { PelenError } from "../../../src/ai/errors.js";
import { AnthropicMessagesTransport } from "../../../src/ai/transports/anthropic-messages.js";
import { GoogleGeminiTransport } from "../../../src/ai/transports/google-gemini.js";
import {
  hasOpenCodeGoMissingSessionEnvelope,
  withOpenCodeGoEnvelopeInspection,
} from "../../../src/ai/transports/opencode-go-envelope.js";
import { OpenAIChatTransport } from "../../../src/ai/transports/openai-chat.js";
import type { ProviderRateLimits } from "../../../src/ai/transports/rate-limits.js";
import { parseSse } from "../../../src/ai/transports/sse.js";
import type { SseEvent } from "../../../src/ai/transports/sse.js";
import type { Route, StreamEvent, Transport, TransportRequest } from "../../../src/ai/types.js";

const MAX_ERROR_BODY_BYTES = 65_536;
const MAX_SSE_EVENT_CHARS = 33_554_432;
const BASE_URL = "https://provider.invalid/v1";
const CANARY = "RAW_BODY_CANARY";
const route: Route = { provider: "custom", model: "model-1" };
const encoder = new TextEncoder();

/** A custom `fetch` may return a body whose cleanup hangs; no limit may wait for it. */
const neverSettles = (): Promise<void> => new Promise(() => undefined);

function requestFor(): TransportRequest {
  return {
    route,
    request: { messages: [{ role: "user", content: "hi" }] },
    signal: new AbortController().signal,
    headers: {},
  };
}

const caught = (promise: Promise<unknown>): Promise<unknown> =>
  promise.then(
    () => undefined,
    (error: unknown) => error,
  );

/** JSON envelope padded with a trailing field to exactly `bytes` ASCII bytes. */
function paddedEnvelope(envelope: Record<string, unknown>, bytes: number): string {
  const base = JSON.stringify({ ...envelope, pad: "" }).length;
  return JSON.stringify({ ...envelope, pad: "x".repeat(bytes - base) });
}

/** Only a cancel finishes the read cleanly; an unbounded reader hits the error far past the limit. */
function endlessBody(first: string): { body: ReadableStream<Uint8Array>; cancel: ReturnType<typeof vi.fn> } {
  const cancel = vi.fn(neverSettles);
  let bytes = 0;
  const body = new ReadableStream<Uint8Array>({
    pull(controller) {
      if (bytes > MAX_ERROR_BODY_BYTES * 4) {
        controller.error(new Error("the reader never enforced its limit"));
        return;
      }
      const chunk = encoder.encode(bytes === 0 ? first : "x".repeat(4_096));
      bytes += chunk.byteLength;
      controller.enqueue(chunk);
    },
    cancel,
  });
  return { body, cancel };
}

describe("Anthropic error body limit", () => {
  function setup(response: () => Response) {
    const reported: ProviderRateLimits[] = [];
    const fetch = vi.fn(() => Promise.resolve(response()));
    const transport = new AnthropicMessagesTransport({
      apiKey: "synthetic-key",
      baseURL: BASE_URL,
      providerKind: "opencode-go",
      onRateLimits: (limits) => reported.push(limits),
      fetch,
    });
    return { transport, fetch, reported };
  }

  it.each([
    [429, "rate_limited", 7_000],
    [503, "provider_unavailable", 7_000],
    [401, "auth", undefined],
    [400, "invalid_request", undefined],
  ])("cancels an endless HTTP %s body and classifies by status and headers", async (status, code, retryAfterMs) => {
    const { body, cancel } = endlessBody(`{"error":{"message":"${CANARY} cache_control ttl"},"pad":"`);
    const { transport, fetch, reported } = setup(
      () =>
        new Response(body, {
          status,
          headers: {
            "retry-after": "7",
            "anthropic-ratelimit-requests-limit": "10",
            "anthropic-ratelimit-requests-remaining": "0",
          },
        }),
    );

    const error = await caught(transport.complete(requestFor()));
    expect(error).toBeInstanceOf(PelenError);
    expect(error).toMatchObject({ code, status, route });
    expect((error as PelenError).retryAfterMs).toBe(retryAfterMs);
    expect(`${(error as PelenError).stack} ${JSON.stringify(error)}`).not.toContain(CANARY);
    expect(cancel).toHaveBeenCalledOnce();
    expect(fetch).toHaveBeenCalledOnce();
    expect(reported).toHaveLength(1);
  });

  it("caps error bodies while listing models", async () => {
    const { body, cancel } = endlessBody("{");
    const { transport } = setup(() => new Response(body, { status: 500 }));

    const error = await caught(transport.listModels({ signal: new AbortController().signal }));
    expect(error).toMatchObject({ code: "provider_unavailable", status: 500 });
    expect(cancel).toHaveBeenCalledOnce();
  });

  it("still reads structured details at exactly the limit, not one byte past it", async () => {
    const envelope = { type: "error", error: { type: "MissingSessionID" } };
    const atLimit = setup(() => new Response(paddedEnvelope(envelope, MAX_ERROR_BODY_BYTES), { status: 400 }));
    expect(await caught(atLimit.transport.complete(requestFor()))).toMatchObject({ code: "configuration" });

    const pastLimit = setup(() => new Response(paddedEnvelope(envelope, MAX_ERROR_BODY_BYTES + 1), { status: 400 }));
    expect(await caught(pastLimit.transport.complete(requestFor()))).toMatchObject({ code: "invalid_request" });
  });
});

describe("OpenCode Go envelope scanner limit", () => {
  const envelope = { type: "MissingSessionID", error: { message: "detail" } };

  async function inspect(text: string, chunkSize: number): Promise<{ text: string; matched: boolean }> {
    const bytes = encoder.encode(text);
    let offset = 0;
    const upstream = new ReadableStream<Uint8Array>({
      pull(controller) {
        if (offset >= bytes.length) return controller.close();
        controller.enqueue(bytes.slice(offset, offset + chunkSize));
        offset += chunkSize;
      },
    });
    const fetch = withOpenCodeGoEnvelopeInspection(() => Promise.resolve(new Response(upstream, { status: 400 })));
    const response = await fetch(`${BASE_URL}/chat/completions`, { method: "POST", body: "{}" });
    return { text: await response.text(), matched: hasOpenCodeGoMissingSessionEnvelope(response.headers) };
  }

  it.each([1_000, 1_000_000])("matches at the limit and stops past it without altering the body (chunks of %s)", async (chunkSize) => {
    const atLimit = paddedEnvelope(envelope, MAX_ERROR_BODY_BYTES);
    expect(await inspect(atLimit, chunkSize)).toEqual({ text: atLimit, matched: true });

    const pastLimit = paddedEnvelope(envelope, MAX_ERROR_BODY_BYTES + 1);
    expect(await inspect(pastLimit, chunkSize)).toEqual({ text: pastLimit, matched: false });

    const farPast = paddedEnvelope(envelope, MAX_ERROR_BODY_BYTES * 4);
    expect(await inspect(farPast, chunkSize)).toEqual({ text: farPast, matched: false });
  });

  it("does not match a short envelope that is only completed past the limit", async () => {
    const padded = `${" ".repeat(MAX_ERROR_BODY_BYTES)}${JSON.stringify(envelope)}`;
    expect(await inspect(padded, 512)).toEqual({ text: padded, matched: false });
  });

  it("keeps status, retry-after and rate limits for an oversized 400 and 429", async () => {
    for (const [status, code, retryAfterMs] of [
      [400, "invalid_request", undefined],
      [429, "rate_limited", 7_000],
    ] as const) {
      const reported: ProviderRateLimits[] = [];
      const transport = new OpenAIChatTransport({
        apiKey: "synthetic-key",
        baseURL: BASE_URL,
        providerKind: "opencode-go",
        onRateLimits: (limits) => reported.push(limits),
        fetch: () =>
          Promise.resolve(
            new Response(paddedEnvelope(envelope, MAX_ERROR_BODY_BYTES * 2), {
              status,
              headers: { "retry-after": "7", "x-ratelimit-limit-requests": "10", "x-ratelimit-remaining-requests": "0" },
            }),
          ),
      });
      const error = await caught(transport.complete(requestFor()));
      expect(error).toMatchObject({ code, status });
      expect((error as PelenError).retryAfterMs).toBe(retryAfterMs);
      expect(reported).toHaveLength(1);
    }
  });
});

/** Emits `prefix`, then `chunk` until cancelled. */
function repeating(prefix: string, chunk: string): { body: ReadableStream<Uint8Array>; cancel: ReturnType<typeof vi.fn>; chars: () => number } {
  const cancel = vi.fn(neverSettles);
  const bytes = encoder.encode(chunk);
  let first = true;
  let chars = 0;
  const body = new ReadableStream<Uint8Array>({
    pull(controller) {
      if (first) {
        first = false;
        chars += prefix.length;
        controller.enqueue(encoder.encode(prefix));
        return;
      }
      if (chars > MAX_SSE_EVENT_CHARS * 2) {
        controller.error(new Error("the reader never enforced its limit"));
        return;
      }
      chars += chunk.length;
      controller.enqueue(bytes);
    },
    cancel,
  });
  return { body, cancel, chars: () => chars };
}

async function drainSse(body: ReadableStream<Uint8Array>): Promise<{ events: SseEvent[]; error: unknown }> {
  const events: SseEvent[] = [];
  try {
    for await (const event of parseSse(body)) events.push(event);
    return { events, error: undefined };
  } catch (error) {
    return { events, error };
  }
}

const streamOf = (...parts: string[]): ReadableStream<Uint8Array> =>
  new ReadableStream<Uint8Array>({
    start(controller) {
      for (const part of parts) controller.enqueue(encoder.encode(part));
      controller.close();
    },
  });

describe("SSE event limit", () => {
  it.each([
    ["one unterminated data line", "data: ", "x".repeat(4_096)],
    ["one unterminated comment line", ": ", "x".repeat(4_096)],
    ["many data lines", "", `data: ${"x".repeat(1_000)}\n`],
    ["many empty data lines", "", "data:\n".repeat(4_096)],
  ])("cancels the reader when %s grows past the limit in small chunks", async (_name, prefix, chunk) => {
    const source = repeating(`data: ok\n\n${prefix}`, chunk);

    const { events, error } = await drainSse(source.body);
    expect(events).toEqual([{ data: "ok" }]);
    expect(error).toMatchObject({ code: "invalid_output" });
    expect(source.cancel).toHaveBeenCalledOnce();
    expect(source.body.locked).toBe(false);
  }, 30_000);

  it("yields earlier events from the chunk that carries the oversized one", async () => {
    const { events, error } = await drainSse(
      streamOf(`data: first\n\ndata: ${"x".repeat(MAX_SSE_EVENT_CHARS)}\n\ndata: never\n\n`),
    );
    expect(events).toEqual([{ data: "first" }]);
    expect(error).toMatchObject({ code: "invalid_output" });
  }, 30_000);

  it("accepts an event at exactly the limit and rejects one character more", async () => {
    const payload = "x".repeat(MAX_SSE_EVENT_CHARS - "data: ".length);
    const accepted = await drainSse(streamOf("data: ", payload, "\n\n"));
    expect(accepted.error).toBeUndefined();
    expect(accepted.events[0]?.data.length).toBe(payload.length);

    const rejected = await drainSse(streamOf("data: ", payload, "x\n\n"));
    expect(rejected.events).toEqual([]);
    expect(rejected.error).toMatchObject({ code: "invalid_output" });
  }, 30_000);

  it("counts each event separately, so a long stream of normal events passes", async () => {
    const event = `data: ${"x".repeat(MAX_SSE_EVENT_CHARS / 4)}\n\n`;
    const { events, error } = await drainSse(streamOf(...Array.from({ length: 6 }, () => event)));
    expect(error).toBeUndefined();
    expect(events).toHaveLength(6);
  }, 30_000);

  it.each([
    ["anthropic", (fetch: typeof globalThis.fetch) => new AnthropicMessagesTransport({ apiKey: "k", baseURL: BASE_URL, fetch })],
    ["gemini", (fetch: typeof globalThis.fetch) => new GoogleGeminiTransport({ apiKey: "k", baseURL: BASE_URL, fetch })],
  ] as const)("%s fails the stream with a route and no body text", async (_name, create) => {
    const source = repeating("data: ", CANARY.repeat(1_000));
    const transport: Transport = create(() => Promise.resolve(new Response(source.body, { status: 200 })));

    const events: StreamEvent[] = [];
    const error = await caught(
      (async () => {
        for await (const event of transport.stream(requestFor())) events.push(event);
      })(),
    );
    expect(events).toEqual([]);
    expect(error).toBeInstanceOf(PelenError);
    expect(error).toMatchObject({ code: "invalid_output", route });
    expect((error as PelenError).stack).not.toContain(CANARY);
    expect(source.cancel).toHaveBeenCalledOnce();
  }, 30_000);
});
