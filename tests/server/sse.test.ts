import { describe, expect, it } from "vitest";
import type { RouterStreamAdapter } from "../../src/chat/server/router-adapter.js";
import { chatFeature, createPelenServer, evalFeature, systemFeature } from "../../src/server/index.js";
import { countSnapshots, fakeEvalEngine, readChunks } from "./feature-helpers.js";
import { chatPost, fakeSampler, offlineRouter, url } from "./helpers.js";

const turn = { text: "hi", reasoning: "", toolCalls: [], finish: "stop" as const };

/** Emits text only after a delay, leaving room for heartbeat frames. */
const slowAdapter: RouterStreamAdapter = async (input) => {
  await new Promise((resolve) => setTimeout(resolve, 60));
  input.onText(turn.text);
  return turn;
};

describe("SSE through the composer (in-process)", () => {
  it("forwards heartbeatMs to chat and disables it at 0", async () => {
    const on = createPelenServer({
      router: offlineRouter(),
      heartbeatMs: 10,
      chat: chatFeature({ streamAdapter: slowAdapter }),
    });
    const withHeartbeat = await (await on(chatPost())).text();
    expect(withHeartbeat).toMatch(/^:/m);

    const off = createPelenServer({
      router: offlineRouter(),
      heartbeatMs: 0,
      chat: chatFeature({ streamAdapter: slowAdapter }),
    });
    const withoutHeartbeat = await (await off(chatPost())).text();
    expect(withoutHeartbeat).not.toMatch(/^:/m);
  });

  it("aborts an in-process chat stream when the request signal aborts", async () => {
    let resolveAbort!: (value: boolean) => void;
    const sawAbort = new Promise<boolean>((resolve) => {
      resolveAbort = resolve;
    });
    const adapter: RouterStreamAdapter = async (input) => {
      await new Promise<void>((resolve) => {
        if (input.signal.aborted) {
          resolveAbort(true);
          resolve();
          return;
        }
        input.signal.addEventListener(
          "abort",
          () => {
            resolveAbort(true);
            resolve();
          },
          { once: true },
        );
      });
      throw new DOMException("Aborted", "AbortError");
    };
    const pelen = createPelenServer({ router: offlineRouter(), chat: chatFeature({ streamAdapter: adapter }) });

    const ac = new AbortController();
    const res = await pelen(chatPost("/api/chat", { signal: ac.signal }));
    const reader = res.body!.getReader();
    await reader.read();
    ac.abort();
    const timeout = new Promise<boolean>((_, reject) => setTimeout(() => reject(new Error("abort was not observed")), 1_000));
    await expect(Promise.race([sawAbort, timeout])).resolves.toBe(true);
    await reader.cancel().catch(() => {});
  });

  it("streams system snapshots and teardown on cancel is clean", async () => {
    const pelen = createPelenServer({
      heartbeatMs: 0,
      system: systemFeature({ sampler: fakeSampler(), intervalMs: 10 }),
    });
    const res = await pelen(new Request(url("/api/system/stream")));
    expect(res.headers.get("content-type")).toContain("text/event-stream");
    const { text, cancel } = await readChunks(res, (body) => countSnapshots(body) >= 2, 2_000);
    expect(countSnapshots(text)).toBeGreaterThanOrEqual(2);
    await expect(cancel()).resolves.toBeUndefined();
  });

  it("emits a system heartbeat before the next snapshot", async () => {
    const pelen = createPelenServer({
      heartbeatMs: 10,
      system: systemFeature({ sampler: fakeSampler(), intervalMs: 1_000 }),
    });
    const res = await pelen(new Request(url("/api/system/stream")));
    const { text, cancel } = await readChunks(res, (body) => /^:/m.test(body), 500);
    expect(text).toMatch(/^:/m);
    expect(countSnapshots(text)).toBe(1);
    await cancel();
  });

  it("streams eval run SSE with the Event Stream content type", async () => {
    const { engine } = fakeEvalEngine();
    const pelen = createPelenServer({ eval: evalFeature({ engine }) });
    const res = await pelen(new Request(url("/api/eval/runs/r1/stream")));
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toContain("text/event-stream");
    await res.text();
  });
});
