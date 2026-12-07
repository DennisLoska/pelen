import { Hono } from "hono";
import { PELEN_VERSION } from "pelen/ai";
import { CHAT_PROTOCOL_HEADER, CHAT_PROTOCOL_VERSION } from "pelen/chat";
import { createAiSettingsHandler, createHonoChatRoute, memorySessionStore } from "pelen/chat/server";
import { createMockSettingsHandler } from "./mock-settings.js";
import { detectProviders } from "./providers.js";
import { createOverrideStore, QUICK_PICKS } from "./settings.js";
import { tools } from "./tools.js";

function isAllowedOrigin(origin: string, requestUrl: string, hostHeader: string | undefined): boolean {
  try {
    if (!/^https?:\/\/[^/\s?#@\\]+$/i.test(origin)) {
      return false;
    }
    const originUrl = new URL(origin);
    const targetUrl = new URL(requestUrl);
    if (
      (originUrl.protocol !== "http:" && originUrl.protocol !== "https:")
      || (targetUrl.protocol !== "http:" && targetUrl.protocol !== "https:")
      || originUrl.pathname !== "/"
      || originUrl.search !== ""
      || originUrl.hash !== ""
      || originUrl.username !== ""
      || originUrl.password !== ""
    ) {
      return false;
    }
    if (hostHeader !== undefined) {
      const host = hostHeader.trim();
      if (host.length === 0 || /[\s/?#@\\]/.test(host)) {
        return false;
      }
      const hostUrl = new URL(`${targetUrl.protocol}//${host}`);
      if (
        hostUrl.pathname !== "/"
        || hostUrl.search !== ""
        || hostUrl.hash !== ""
        || hostUrl.username !== ""
        || hostUrl.password !== ""
        || hostUrl.host !== targetUrl.host
      ) {
        return false;
      }
    }
    return originUrl.origin === targetUrl.origin;
  } catch {
    return false;
  }
}

export function createApp(env: Record<string, string | undefined>): Hono {
  const app = new Hono();
  const detected = detectProviders(env);
  app.onError((err, c) => {
    console.error("[demo] request failed:", err instanceof Error ? err.name : "unknown");
    return c.json({ error: { code: "internal", message: "Something went wrong.", retryable: false } }, 500);
  });
  app.use("/api/*", async (c, next) => {
    const chat = c.req.path === "/api/chat" && c.req.method === "POST";
    const settings = c.req.path === "/api/ai/settings" && ["PUT", "DELETE"].includes(c.req.method);
    if (chat || settings) {
      const origin = c.req.header("origin");
      if (origin !== undefined && !isAllowedOrigin(origin, c.req.url, c.req.header("host"))) {
        return c.json({ error: { code: "unauthorized", message: "Cross-origin requests are not allowed.", retryable: false } }, 403);
      }
      if (chat || c.req.method === "PUT") {
        const mediaType = c.req.header("content-type")?.split(";")[0]?.trim().toLowerCase();
        if (mediaType !== "application/json") {
          return c.json({ error: { code: "bad_request", message: "Content-Type must be application/json.", retryable: false } }, 415);
        }
      }
      if (chat && c.req.header(CHAT_PROTOCOL_HEADER) !== String(CHAT_PROTOCOL_VERSION)) {
        return c.json({ error: { code: "bad_request", message: "Unsupported chat protocol version.", retryable: false } }, 400);
      }
    }
    await next();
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
