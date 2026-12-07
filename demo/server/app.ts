import { Hono } from "hono";
import { PELEN_VERSION } from "pelen/ai";
import { createAiSettingsHandler, createHonoChatRoute, memorySessionStore } from "pelen/chat/server";
import { createMockSettingsHandler } from "./mock-settings.js";
import { detectProviders } from "./providers.js";
import { createOverrideStore, QUICK_PICKS } from "./settings.js";
import { tools } from "./tools.js";

export function createApp(env: Record<string, string | undefined>): Hono {
  const app = new Hono();
  const detected = detectProviders(env);
  app.onError((err, c) => {
    console.error("[demo] request failed:", err instanceof Error ? err.name : "unknown");
    return c.json({ error: { code: "internal", message: "Something went wrong.", retryable: false } }, 500);
  });
  app.get("/api/health", c => c.json({ mode: detected.mode, providers: detected.providers, version: PELEN_VERSION }));
  if (detected.router) {
    const { getOverride, setOverride } = createOverrideStore();
    const settings = createAiSettingsHandler({
      router: detected.router, getOverride, setOverride,
      quickPicks: QUICK_PICKS.filter(pick => detected.providers.includes(pick.provider)),
    });
    app.post("/api/chat", createHonoChatRoute({
      router: detected.router, store: memorySessionStore(), tools,
      system: "You are the pelen demo assistant. Use tools when helpful.",
      route: () => getOverride() ?? undefined,
      onError: err => console.error("[chat] request failed:", err instanceof Error ? err.name : "unknown"),
    }));
    app.on(["GET", "PUT", "DELETE"], "/api/ai/settings", c => settings(c.req.raw));
  } else {
    const settings = createMockSettingsHandler();
    app.post("/api/chat", c => c.json({
      error: { code: "unavailable", message: "No AI provider keys configured; the client uses mock mode.", retryable: false },
    }, 503));
    app.on(["GET", "PUT", "DELETE"], "/api/ai/settings", c => settings(c.req.raw));
  }
  return app;
}
