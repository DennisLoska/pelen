import { describe, expect, it, vi } from "vitest";
import {
  aiSettingsFeature,
  chatFeature,
  createPelenServer,
  evalFeature,
} from "../../src/server/index.js";
import { fakeEvalEngine } from "./feature-helpers.js";
import { chatHeaders, offlineRouter, url } from "./helpers.js";

const jsonRequest = (path: string, method: string, body: unknown, headers: Record<string, string> = {}) =>
  new Request(url(path), {
    method,
    headers: { "content-type": "application/json", ...headers },
    body: JSON.stringify(body),
  });

describe("feature body and content-type gates", () => {
  it("gates chat content type, protocol header and declared length", async () => {
    const pelen = createPelenServer({ router: offlineRouter(), chat: chatFeature() });

    const plain = await pelen(new Request(url("/api/chat"), { method: "POST", headers: { "content-type": "text/plain" }, body: "hi" }));
    expect(plain.status).toBe(415);
    expect(await plain.json()).toEqual({
      error: { code: "bad_request", message: "Content-Type must be application/json.", retryable: false },
    });

    const noProtocol = await pelen(new Request(url("/api/chat"), { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ message: { content: "hi" } }) }));
    expect(noProtocol.status).toBe(400);
    expect(await noProtocol.json()).toEqual({
      error: { code: "bad_request", message: "Unsupported chat protocol version.", retryable: false },
    });

    const big = await pelen(
      new Request(url("/api/chat"), { method: "POST", headers: { ...chatHeaders, "content-length": "1000001" }, body: JSON.stringify({ message: { content: "hi" } }) }),
    );
    expect(big.status).toBe(413);

    const small = createPelenServer({ router: offlineRouter(), chat: chatFeature({ maxBodyBytes: 10 }) });
    const overSmall = await small(
      new Request(url("/api/chat"), { method: "POST", headers: { ...chatHeaders, "content-length": "11" }, body: JSON.stringify({ message: { content: "hi" } }) }),
    );
    expect(overSmall.status).toBe(413);
    expect(await overSmall.json()).toEqual({
      error: { code: "bad_request", message: "Request body is too large.", retryable: false },
    });
  });

  it("gates settings content type and body size, including streamed bodies", async () => {
    const pelen = createPelenServer({ router: offlineRouter(), settings: aiSettingsFeature() });

    const plain = await pelen(new Request(url("/api/ai/settings"), { method: "PUT", headers: { "content-type": "text/plain" }, body: "x" }));
    expect(plain.status).toBe(415);

    const declared = await pelen(jsonRequest("/api/ai/settings", "PUT", { provider: "offline", model: "offline-1" }, { "content-length": "16385" }));
    expect(declared.status).toBe(413);

    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new TextEncoder().encode("x".repeat(20_000)));
        controller.close();
      },
    });
    const streamed = await pelen(
      new Request(url("/api/ai/settings"), {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: stream,
        duplex: "half",
      } as RequestInit & { duplex: "half" }),
    );
    expect(streamed.status).toBe(413);
    expect(await streamed.json()).toEqual({
      error: { code: "bad_request", message: "Request body is too large.", retryable: false },
    });
  });

  it("applies the eval content-type rules per sub-route", async () => {
    const { engine, calls } = fakeEvalEngine();
    const pelen = createPelenServer({ eval: evalFeature({ engine }) });

    const plain = await pelen(new Request(url("/api/eval/datasets"), { method: "POST", headers: { "content-type": "text/plain" }, body: "{}" }));
    expect(plain.status).toBe(415);
    expect(await plain.json()).toEqual({
      error: { code: "bad_request", message: "Content-Type must be application/json.", retryable: false },
    });

    const created = await pelen(jsonRequest("/api/eval/datasets", "POST", { name: "d" }));
    expect(created.status).toBe(201);
    expect(calls.createDataset).toBe(1);

    const cancel = await pelen(new Request(url("/api/eval/runs/r1/cancel"), { method: "POST" }));
    expect(cancel.status).toBe(200);
    expect(calls.cancelRun).toBe(1);

    const jsonl = '{"input":{"prompt":"hi"}}\n';
    for (const type of ["application/x-ndjson", "application/jsonl", "text/plain", "application/json"]) {
      // application/json wraps the JSONL text as { jsonl } (the eval handler's JSON import shape).
      const body = type === "application/json" ? JSON.stringify({ jsonl }) : jsonl;
      const res = await pelen(
        new Request(url("/api/eval/datasets/d1/import.jsonl"), {
          method: "POST",
          headers: { "content-type": type },
          body,
        }),
      );
      expect(res.status, type).toBe(200);
    }

    const png = await pelen(
      new Request(url("/api/eval/datasets/d1/import.jsonl"), { method: "POST", headers: { "content-type": "image/png" }, body: "x" }),
    );
    expect(png.status).toBe(415);
    expect(await png.json()).toEqual({
      error: {
        code: "bad_request",
        message: "Content-Type must be application/json, application/x-ndjson, application/jsonl, or text/plain.",
        retryable: false,
      },
    });

    const baseline = await pelen(new Request(url("/api/eval/datasets/d1/baseline"), { method: "PUT", headers: { "content-type": "text/plain" }, body: "x" }));
    expect(baseline.status).toBe(415);

    const declared = await pelen(
      jsonRequest("/api/eval/datasets", "POST", { name: "d" }, { "content-length": "2097153" }),
    );
    expect(declared.status).toBe(413);

    const small = createPelenServer({ eval: evalFeature({ engine, maxBodyBytes: 10 }) });
    const overSmall = await small(jsonRequest("/api/eval/datasets", "POST", { name: "d" }, { "content-length": "11" }));
    expect(overSmall.status).toBe(413);
  });

  it.each(["/api/eval/runs/r1/cancel", "/api/eval/datasets/d1/import.jsonl"])(
    "rejects text/plain PUT %s before authorize",
    async (path) => {
      const authorize = vi.fn(() => "u1");
      const { engine } = fakeEvalEngine();
      const pelen = createPelenServer<string>({ authorize, eval: evalFeature({ engine }) });

      const res = await pelen(
        new Request(url(path), { method: "PUT", headers: { "content-type": "text/plain" }, body: "x" }),
      );
      expect(res.status).toBe(415);
      expect(authorize).not.toHaveBeenCalled();
    },
  );

  it("rejects cross-origin unsafe requests before authorize", async () => {
    const spy = vi.fn(() => "u1");
    const { engine } = fakeEvalEngine();
    const pelen = createPelenServer<string>({
      authorize: spy,
      router: offlineRouter(),
      chat: chatFeature(),
      settings: aiSettingsFeature(),
      eval: evalFeature({ engine }),
    });
    const crossOrigin = { origin: "http://evil.local" };

    const requests = [
      new Request(url("/api/ai/settings"), { method: "DELETE", headers: crossOrigin }),
      new Request(url("/api/chat/sessions/x"), { method: "DELETE", headers: crossOrigin }),
      new Request(url("/api/eval/datasets"), { method: "POST", headers: { "content-type": "application/json", ...crossOrigin }, body: "{}" }),
      new Request(url("/api/chat"), { method: "POST", headers: { ...chatHeaders, ...crossOrigin }, body: JSON.stringify({ message: { content: "hi" } }) }),
    ];
    for (const req of requests) {
      const res = await pelen(req);
      expect(res.status).toBe(403);
      expect(await res.json()).toEqual({
        error: { code: "unauthorized", message: "Cross-origin requests are not allowed.", retryable: false },
      });
    }
    expect(spy).not.toHaveBeenCalled();
  });
});
