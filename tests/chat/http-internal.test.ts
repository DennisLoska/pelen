import { describe, expect, it } from "vitest";
import * as chat from "../../src/chat/index.js";
import {
  isAbortError,
  isRecord,
  readBoundedText,
  readErrorBody,
} from "../../src/chat/http-internal.js";

const encoder = new TextEncoder();

function trackedResponse(
  source: { chunks?: Uint8Array[]; error?: unknown; close?: boolean },
  headers?: HeadersInit,
) {
  const state = { cancelled: 0 };
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const chunk of source.chunks ?? []) controller.enqueue(chunk);
      if (source.error !== undefined) controller.error(source.error);
      else if (source.close === true) controller.close();
    },
    cancel() {
      state.cancelled += 1;
      return new Promise<void>(() => {});
    },
  });
  return { state, body, response: new Response(body, { status: 500, headers }) };
}

describe("readBoundedText", () => {
  it("decodes characters split across chunks and accepts a body of exactly maxBytes", async () => {
    const bytes = encoder.encode("a€b");
    const { response, body } = trackedResponse({
      chunks: [bytes.slice(0, 2), bytes.slice(2)],
      close: true,
    });
    expect(await readBoundedText(response, bytes.byteLength)).toBe("a€b");
    expect(body.locked).toBe(false);
  });

  it("returns an empty string without a body", async () => {
    expect(await readBoundedText(new Response(null), 10)).toBe("");
  });

  it("returns null over the limit and cancels without waiting for the connection", async () => {
    const { response, state, body } = trackedResponse({ chunks: [new Uint8Array(11)] });
    expect(await readBoundedText(response, 10)).toBeNull();
    expect(state.cancelled).toBe(1);
    expect(body.locked).toBe(false);
  });

  it("returns null on a connection failure but rethrows an AbortError", async () => {
    expect(await readBoundedText(trackedResponse({ error: new Error("reset") }).response, 10)).toBeNull();
    const abort = new DOMException("stop", "AbortError");
    await expect(readBoundedText(trackedResponse({ error: abort }).response, 10)).rejects.toBe(abort);
  });

  it("rejects with the abort reason before and during a read, and cancels the body", async () => {
    const reason = new Error("stopped by user");
    const before = trackedResponse({});
    await expect(readBoundedText(before.response, 10, AbortSignal.abort(reason))).rejects.toBe(reason);
    expect(before.state.cancelled).toBe(1);

    const during = trackedResponse({ chunks: [new Uint8Array(1)] });
    const controller = new AbortController();
    const pending = readBoundedText(during.response, 10, controller.signal);
    setTimeout(() => controller.abort(reason), 5);
    await expect(pending).rejects.toBe(reason);
    expect(during.state.cancelled).toBe(1);
    expect(during.body.locked).toBe(false);
  });
});

describe("readErrorBody", () => {
  const json = { "content-type": "application/problem+json; charset=utf-8" };

  it("keeps only well-typed fields", async () => {
    const read = (error: unknown) =>
      readErrorBody(new Response(JSON.stringify({ error }), { status: 500, headers: json }));
    expect(await read({ code: "x", message: "m", retryable: true, secret: "s" })).toEqual({
      code: "x",
      message: "m",
      retryable: true,
    });
    expect(await read({ code: " ", message: 1, retryable: "yes" })).toEqual({});
    expect(await read("text")).toBeNull();
  });

  it("returns null for non-JSON, malformed, empty and oversized bodies", async () => {
    const html = trackedResponse({ chunks: [encoder.encode("<html>")] }, { "content-type": "text/html" });
    expect(await readErrorBody(html.response)).toBeNull();
    expect(html.state.cancelled).toBe(1);
    expect(await readErrorBody(new Response("{", { headers: json }))).toBeNull();
    expect(await readErrorBody(new Response(" ", { headers: json }))).toBeNull();
    const body = JSON.stringify({ error: { code: "x", message: "m".repeat(16_384) } });
    expect(await readErrorBody(new Response(body, { headers: json }))).toBeNull();
  });
});

describe("guards", () => {
  it("accepts plain objects only and matches AbortError by name", () => {
    expect([{}, [], null, "x"].map(isRecord)).toEqual([true, false, false, false]);
    expect([{ name: "AbortError" }, new Error("x"), null, "AbortError"].map(isAbortError)).toEqual([
      true,
      false,
      false,
      false,
    ]);
  });

  it("stays out of the public chat Entry Point", () => {
    for (const name of ["readBoundedText", "readErrorBody", "isRecord", "isAbortError"]) {
      expect(chat).not.toHaveProperty(name);
    }
  });
});
