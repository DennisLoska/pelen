import { describe, expect, it } from "vitest";
import {
  createEvalClient,
  createEvalSSEParser,
  encodeEvalSSE,
  EVAL_PROTOCOL_HEADER,
  EVAL_PROTOCOL_VERSION,
  EvalClientError,
  type EvalEvent,
} from "../../src/eval/index.js";

const CAP = 33_554_432;
const MIB = 1_048_576;
const OVER_CAP = "Eval SSE event exceeds the maximum size of 33554432 characters";

function collect() {
  const events: EvalEvent[] = [];
  const errors: string[] = [];
  const parser = createEvalSSEParser({
    onEvent: (event) => events.push(event),
    onError: (error) => errors.push(error.message),
  });
  return { events, errors, parser };
}

const caseStart: EvalEvent = { type: "case_start", runId: "run-1", caseId: "case-1", caseIndex: 0 };

function resultWithArtifacts(count: number): EvalEvent {
  const url = `data:image/png;base64,${"A".repeat(5 * MIB)}`;
  return {
    type: "case_result",
    runId: "run-1",
    result: {
      runId: "run-1",
      caseId: "case-1",
      status: "passed",
      score: 1,
      hardFailed: false,
      scorerResults: [],
      latencyMs: 1,
      output: {
        latencyMs: 1,
        artifacts: Array.from({ length: count }, () => ({ kind: "image" as const, url })),
      },
      completedAt: "2026-01-01T00:00:01.000Z",
    },
  };
}

describe("createEvalSSEParser event cap", () => {
  it("parses a case_result carrying several 5 MiB artifacts in small chunks", () => {
    const { events, errors, parser } = collect();
    const bytes = new TextEncoder().encode(encodeEvalSSE(resultWithArtifacts(5), 1));
    expect(bytes.byteLength).toBeGreaterThan(25 * MIB);
    for (let i = 0; i < bytes.byteLength; i += 65_536) {
      parser.feed(bytes.subarray(i, i + 65_536));
    }
    expect(errors).toEqual([]);
    expect(events).toHaveLength(1);
    expect(events[0]?.type).toBe("case_result");
  });

  it("reports an oversized event once and ignores the rest", () => {
    const { events, errors, parser } = collect();
    parser.feed(encodeEvalSSE(caseStart));
    parser.feed("data: ");
    const chunk = "a".repeat(MIB);
    for (let i = 0; i < 40; i += 1) parser.feed(chunk);
    parser.feed(`\n\n${encodeEvalSSE(caseStart)}`);
    parser.flush();
    expect(events).toEqual([caseStart]);
    expect(errors).toEqual([OVER_CAP]);
  });

  it("caps an oversized event that arrives complete, or as many data lines", () => {
    const single = collect();
    single.parser.feed(`data: ${"a".repeat(CAP)}\n\n${encodeEvalSSE(caseStart)}`);
    expect(single.events).toEqual([]);
    expect(single.errors).toEqual([OVER_CAP]);

    const lines = collect();
    const line = `data: ${"a".repeat(MIB)}\n`;
    for (let i = 0; i < 40; i += 1) lines.parser.feed(line);
    expect(lines.errors).toEqual([OVER_CAP]);
  });

  it("never trips on a long stream of small events", () => {
    const { events, errors, parser } = collect();
    const frame = encodeEvalSSE({ ...caseStart, caseId: "c".repeat(65_536) });
    for (let i = 0; i < 40; i += 1) parser.feed(frame.repeat(16));
    expect(errors).toEqual([]);
    expect(events).toHaveLength(640);
  });
});

describe("streamRun event cap", () => {
  it("yields earlier events, then rejects and cancels a stuck connection", async () => {
    let cancelled = 0;
    const chunk = new Uint8Array(MIB).fill(97);
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new TextEncoder().encode(`${encodeEvalSSE(caseStart)}data: `));
      },
      pull(controller) {
        controller.enqueue(chunk);
      },
      cancel() {
        cancelled += 1;
        return new Promise<void>(() => {});
      },
    });
    const client = createEvalClient({
      fetch: async () =>
        new Response(body, {
          headers: {
            "content-type": "text/event-stream",
            [EVAL_PROTOCOL_HEADER]: String(EVAL_PROTOCOL_VERSION),
          },
        }),
    });
    const events: EvalEvent[] = [];
    await expect(async () => {
      for await (const event of client.streamRun("run-1")) events.push(event);
    }).rejects.toThrow(OVER_CAP);
    expect(events).toEqual([caseStart]);
    expect(cancelled).toBe(1);
    expect(body.locked).toBe(false);
  });
});

describe("EvalClientError from an error body", () => {
  const FALLBACK = "Eval request failed: HTTP 502 Bad Gateway";

  async function errorFor(body: BodyInit | null, contentType?: string): Promise<EvalClientError> {
    const response = new Response(body, { status: 502, statusText: "Bad Gateway" });
    response.headers.delete("content-type");
    if (contentType !== undefined) response.headers.set("content-type", contentType);
    const error = await createEvalClient({ fetch: async () => response })
      .listDatasets()
      .catch((err: unknown) => err);
    expect(error).toBeInstanceOf(EvalClientError);
    expect((error as EvalClientError).status).toBe(502);
    return error as EvalClientError;
  }

  it("uses short single-line plain text", async () => {
    expect((await errorFor("upstream is down\n", "text/plain; charset=utf-8")).message).toBe("upstream is down");
    expect((await errorFor("upstream is down")).message).toBe("upstream is down");
    expect((await errorFor("a".repeat(200))).message).toBe("a".repeat(200));
  });

  it.each([
    ["an HTML page", "<h1>502 Bad Gateway</h1>", "text/html"],
    ["markup without a content type", "<!doctype html><p>nginx</p>", undefined],
    ["a stack trace", "Error: boom\n    at /srv/app.ts:1:1", "text/plain"],
    ["long text", "a".repeat(201), "text/plain"],
    ["control characters", "bad\u001b[31mred", "text/plain"],
    ["malformed JSON", '{"error":', "application/json"],
    ["an empty body", "", "text/plain"],
    ["blank text", " \n ", "text/plain"],
    ["no body", null, undefined],
  ])("falls back for %s", async (_name, body, contentType) => {
    expect((await errorFor(body, contentType)).message).toBe(FALLBACK);
  });

  it("keeps JSON error handling unchanged", async () => {
    const nested = await errorFor(JSON.stringify({ error: { code: "x", message: "line 1\nline 2" } }));
    expect([nested.message, nested.code]).toEqual(["line 1\nline 2", "x"]);
    expect((await errorFor(JSON.stringify({ error: "plain" }))).message).toBe("plain");
    const flat = await errorFor(JSON.stringify({ code: "y", message: "flat" }));
    expect([flat.message, flat.code]).toEqual(["flat", "y"]);
    expect((await errorFor('{"detail":"other"}')).message).toBe('{"detail":"other"}');
  });

  it("accepts a JSON body of exactly 65,536 bytes and falls back above it", async () => {
    const body = (bytes: number) => {
      const shell = JSON.stringify({ error: "" }).length;
      return JSON.stringify({ error: "a".repeat(bytes - shell) });
    };
    expect((await errorFor(body(65_536))).message).toMatch(/^a+$/);
    expect((await errorFor(body(65_537))).message).toBe(FALLBACK);
  });

  it("stops reading an endless body without waiting for a stuck cancel", async () => {
    let cancelled = 0;
    let pulls = 0;
    const body = new ReadableStream<Uint8Array>({
      pull(controller) {
        pulls += 1;
        controller.enqueue(new Uint8Array(16_384).fill(97));
      },
      cancel() {
        cancelled += 1;
        return new Promise<void>(() => {});
      },
    });
    expect((await errorFor(body)).message).toBe(FALLBACK);
    expect(cancelled).toBe(1);
    expect(pulls).toBeLessThan(10);
  });

  it("falls back when the body fails mid-read", async () => {
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.error(new Error("reset"));
      },
    });
    expect((await errorFor(body)).message).toBe(FALLBACK);
  });
});
