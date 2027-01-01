import { describe, expect, it, vi } from "vitest";
import { createChatEngine } from "../../src/chat/server/chat-engine.js";
import { memoryAiSettingsStore } from "../../src/chat/server/ai-settings-store.js";
import type { RouterStreamAdapter } from "../../src/chat/server/router-adapter.js";
import type { ChatSessionStore } from "../../src/chat/server/types.js";
import { aiSettingsFeature, chatFeature, createPelenServer, evalFeature, systemFeature } from "../../src/server/index.js";
import { fakeEvalEngine } from "./feature-helpers.js";
import { chatPost, fakeSampler, offlineRouter, url } from "./helpers.js";

const SECRET = "sk-test-SECRET";
const UPSTREAM = `{"error":{"type":"authentication_error","message":"invalid x-api-key ${SECRET}"}}`;

type UserCtx = { userId: string };
const authorize = (): UserCtx => ({ userId: "u1" });

/** Asserts a sanitized JSON error: fixed shape, no upstream text. */
async function expectSafeJsonError(res: Response): Promise<Record<string, unknown>> {
  const text = await res.text();
  expect(text).not.toContain("SECRET");
  expect(text).not.toContain("authentication_error");
  expect(text).not.toContain(UPSTREAM);
  const body = JSON.parse(text) as { error: Record<string, unknown> };
  expect(Object.keys(body.error).sort()).toEqual(["code", "message", "retryable"]);
  return body;
}

describe("uniform sanitized errors", () => {
  it("never leaks provider errors from chat SSE and reports them with feature 'chat'", async () => {
    const onError = vi.fn();
    const pelen = createPelenServer({ router: offlineRouter({ fail: UPSTREAM }), onError, chat: chatFeature() });
    const res = await pelen(chatPost());
    const text = await res.text();
    expect(text).not.toContain("SECRET");
    expect(text).not.toContain("authentication_error");
    expect(text).toMatch(/"type":"error"/);
    expect(onError).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ feature: "chat" }));
  });

  it("hands the raw (unsanitized) chat error to onError while the SSE stays sanitized", async () => {
    // The Router already replaces upstream errors with its own safe errors, so inject the raw
    // provider error below it, at the stream adapter.
    const onError = vi.fn();
    const failing: RouterStreamAdapter = async () => {
      throw new Error(UPSTREAM);
    };
    const pelen = createPelenServer({ router: offlineRouter(), onError, chat: chatFeature({ streamAdapter: failing }) });
    const text = await (await pelen(chatPost())).text();
    expect(text).not.toContain("SECRET");
    expect(text).not.toContain("authentication_error");
    expect(text).toMatch(/"type":"error"/);
    const raw = onError.mock.calls.map((c) => String((c[0] as Error)?.message ?? c[0])).join("\n");
    expect(raw).toContain(SECRET); // raw error reaches the logger
    expect(onError).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ feature: "chat" }));
  });

  it("reports settings failures with feature 'settings' and ctx", async () => {
    const onError = vi.fn();
    const pelen = createPelenServer<UserCtx>({
      authorize,
      router: offlineRouter(),
      onError,
      settings: aiSettingsFeature<UserCtx>({
        store: {
          ...memoryAiSettingsStore<UserCtx>(),
          listDisabledModels: () => {
            throw new Error(UPSTREAM);
          },
        },
      }),
    });
    const res = await pelen(new Request(url("/api/ai/settings")));
    expect(res.status).toBe(503);
    await expectSafeJsonError(res);
    expect(onError).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ feature: "settings", ctx: { userId: "u1" } }),
    );
  });

  it("reports session store failures with feature 'sessions'", async () => {
    const onError = vi.fn();
    const pelen = createPelenServer({
      onError,
      chat: chatFeature({
        engine: createChatEngine({
          router: offlineRouter(),
          store: {
            async list() {
              throw new Error(UPSTREAM);
            },
          } as unknown as ChatSessionStore,
        }),
      }),
    });
    const res = await pelen(new Request(url("/api/chat/sessions")));
    expect(res.status).toBe(500);
    await expectSafeJsonError(res);
    expect(onError).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ feature: "sessions" }));
  });

  it("reports system sampler failures with feature 'system'", async () => {
    const onError = vi.fn();
    const pelen = createPelenServer({ onError, system: systemFeature({ sampler: fakeSampler(UPSTREAM) }) });
    const res = await pelen(new Request(url("/api/system")));
    expect(res.status).toBe(500);
    await expectSafeJsonError(res);
    expect(onError).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ feature: "system" }));
  });

  it("reports eval engine failures with feature 'eval'", async () => {
    const onError = vi.fn();
    const { engine } = fakeEvalEngine({
      listDatasets: async () => {
        throw new Error(UPSTREAM);
      },
    });
    const pelen = createPelenServer({ onError, eval: evalFeature({ engine }) });
    const res = await pelen(new Request(url("/api/eval/datasets")));
    expect(res.status).toBe(500);
    await expectSafeJsonError(res);
    expect(onError).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ feature: "eval" }));
  });

  it("reports a throwing Custom Route with feature 'route'", async () => {
    const onError = vi.fn();
    const pelen = createPelenServer({
      onError,
      routes: [
        {
          method: "GET",
          path: "/boom",
          handler: () => {
            throw new Error(UPSTREAM);
          },
        },
      ],
    });
    const res = await pelen(new Request(url("/api/boom")));
    expect(res.status).toBe(500);
    await expectSafeJsonError(res);
    expect(onError).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ feature: "route" }));
  });

  it("reports a throwing health.details with feature 'server'", async () => {
    const onError = vi.fn();
    const pelen = createPelenServer({
      onError,
      health: {
        details: () => {
          throw new Error(UPSTREAM);
        },
      },
    });
    const res = await pelen(new Request(url("/api/health")));
    expect(res.status).toBe(500);
    await expectSafeJsonError(res);
    expect(onError).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ feature: "server" }));
  });
});
