import { Hono } from "hono";
import { PELEN_VERSION } from "@pelen/kit/ai";
import { CHAT_PROTOCOL_HEADER, CHAT_PROTOCOL_VERSION } from "@pelen/kit/chat";
import {
  createAiSettingsHandler,
  createAiSettingsService,
  createChatEngine,
  createChatSessionsHandler,
  createHonoChatRoute,
  memorySessionStore,
  type AiSettingsService,
  type ChatEngine,
} from "@pelen/kit/chat/server";
import {
  createEvalHandler,
  type EvalEngine,
} from "@pelen/kit/eval/server";
import {
  createAiSettingsTrpcRouter,
  createChatTrpcRouter,
  createEvalTrpcRouter,
  createHonoTrpcRoute,
  createPelenRouter,
  createSystemTrpcRouter,
} from "@pelen/kit/rpc/server";
import {
  createNativeSystemProbe,
  createSystemHandler,
  createSystemSampler,
  createSystemSSEHandler,
  type SystemSampler,
} from "@pelen/kit/system/server";
import { createDemoAgent } from "./agent.js";
import { getDemoAsset } from "./demo-assets.js";
import { createDemoEvalSetup } from "./eval/setup.js";
import { detectProviders } from "./providers.js";
import { createOverrideStore, MOCK_QUICK_PICKS, QUICK_PICKS } from "./settings.js";

const MAX_SETTINGS_BODY_BYTES = 16_384;
const TOO_LARGE = Symbol("too-large");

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

async function readBoundedBody(req: Request, maxBytes: number): Promise<Uint8Array | typeof TOO_LARGE> {
  const declared = req.headers.get("content-length");
  if (declared !== null && /^\d+$/.test(declared.trim()) && Number(declared) > maxBytes) {
    if (req.body !== null) {
      try {
        void req.body.cancel().catch(() => {});
      } catch {
        // Stream may already be locked or disturbed.
      }
    }
    return TOO_LARGE;
  }
  if (req.body === null) {
    return new Uint8Array(0);
  }
  const reader = req.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  let complete = false;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) {
        complete = true;
        break;
      }
      total += value.byteLength;
      if (total > maxBytes) {
        return TOO_LARGE;
      }
      chunks.push(value);
    }
  } finally {
    if (!complete) {
      try {
        void reader.cancel().catch(() => {});
      } catch {
        // Ignore cancel errors during cleanup.
      }
    }
    try {
      reader.releaseLock();
    } catch {
      // Lock already released.
    }
  }
  const combined = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    combined.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return combined;
}

function createDemoPelenRouter(
  chatEngine: ChatEngine<undefined>,
  aiSettingsService: AiSettingsService<undefined>,
  systemSampler: SystemSampler,
  evalEngine: EvalEngine,
) {
  return createPelenRouter({
    chat: createChatTrpcRouter({ engine: chatEngine }),
    aiSettings: createAiSettingsTrpcRouter({ service: aiSettingsService }),
    system: createSystemTrpcRouter({ sampler: systemSampler }),
    eval: createEvalTrpcRouter({ engine: evalEngine }),
  });
}

export type DemoPelenRouter = ReturnType<typeof createDemoPelenRouter>;

export function createApp(env: Record<string, string | undefined>): Hono {
  const app = new Hono();
  const detected = detectProviders(env);
  const store = memorySessionStore<undefined>();
  const sampler = createSystemSampler({ probe: createNativeSystemProbe(), minIntervalMs: 1_000 });
  const agent = createDemoAgent({ liveMode: detected.mode === "live", sampler });
  const { getOverride, setOverride } = createOverrideStore();
  const quickPicks = detected.mode === "live"
    ? QUICK_PICKS.filter(pick => detected.providers.includes(pick.provider))
    : MOCK_QUICK_PICKS;

  const logError = (scope: string) => (err: unknown) => {
    console.error(`[${scope}] request failed:`, err instanceof Error ? err.name : "unknown");
  };

  app.onError((err, c) => {
    console.error("[demo] request failed:", err instanceof Error ? err.name : "unknown");
    return c.json({ error: { code: "internal", message: "Something went wrong.", retryable: false } }, 500);
  });

  app.use("/api/*", async (c, next) => {
    const isChatPost = (c.req.path === "/api/chat" || c.req.path === "/api/eval/copilot") && c.req.method === "POST";
    const isSettingsMutation = c.req.path === "/api/ai/settings" && (c.req.method === "PUT" || c.req.method === "DELETE");
    const isSessionDelete = (c.req.path === "/api/chat/sessions" || c.req.path.startsWith("/api/chat/sessions/")) && c.req.method === "DELETE";
    const isEvalMutation = c.req.path.startsWith("/api/eval/")
      && c.req.path !== "/api/eval/copilot"
      && !["GET", "HEAD", "OPTIONS"].includes(c.req.method);
    const isTrpcMutation = c.req.path.startsWith("/api/trpc/") && !["GET", "HEAD", "OPTIONS"].includes(c.req.method);

    if (isChatPost || isSettingsMutation || isSessionDelete || isEvalMutation || isTrpcMutation) {
      const origin = c.req.header("origin");
      if (origin !== undefined && !isAllowedOrigin(origin, c.req.url, c.req.header("host"))) {
        return c.json(
          { error: { code: "unauthorized", message: "Cross-origin requests are not allowed.", retryable: false } },
          403,
        );
      }
      const isEvalRunCancel = isEvalMutation
        && c.req.method === "POST"
        && /^\/api\/eval\/runs\/[^/]+\/cancel$/.test(c.req.path);
      const isEvalImportJsonl = isEvalMutation
        && c.req.method === "POST"
        && /^\/api\/eval\/datasets\/[^/]+\/import\.jsonl$/.test(c.req.path);
      const isEvalJsonMutation = isEvalMutation
        && (c.req.method === "POST" || c.req.method === "PUT")
        && !isEvalRunCancel
        && !isEvalImportJsonl;
      const mediaType = c.req.header("content-type")?.split(";")[0]?.trim().toLowerCase();

      if (
        isChatPost
        || isTrpcMutation
        || isEvalJsonMutation
        || (c.req.path === "/api/ai/settings" && c.req.method === "PUT")
      ) {
        if (mediaType !== "application/json") {
          return c.json(
            { error: { code: "bad_request", message: "Content-Type must be application/json.", retryable: false } },
            415,
          );
        }
      } else if (
        isEvalImportJsonl
        && mediaType !== "application/json"
        && mediaType !== "application/x-ndjson"
        && mediaType !== "application/jsonl"
        && mediaType !== "text/plain"
      ) {
        return c.json(
          { error: { code: "bad_request", message: "Content-Type must be application/json, application/x-ndjson, application/jsonl, or text/plain.", retryable: false } },
          415,
        );
      }
      if (isChatPost && c.req.header(CHAT_PROTOCOL_HEADER) !== String(CHAT_PROTOCOL_VERSION)) {
        return c.json(
          { error: { code: "bad_request", message: "Unsupported chat protocol version.", retryable: false } },
          400,
        );
      }
    }
    await next();
  });

  const evalSetup = createDemoEvalSetup({
    router: detected.router,
    mode: detected.mode,
    onError: logError("eval"),
  });

  const chatEngine = createChatEngine({
    router: detected.router,
    agent,
    store,
    route: () => getOverride() ?? undefined,
    onError: logError("chat"),
  });

  const aiSettingsService = createAiSettingsService({
    router: detected.router,
    getOverride,
    setOverride,
    quickPicks,
  });

  const settingsHandler = createAiSettingsHandler({
    router: detected.router,
    getOverride,
    setOverride,
    quickPicks,
  });

  const sessionsHandler = createChatSessionsHandler({
    store,
    basePath: "/api/chat/sessions",
    onError: logError("sessions"),
  });

  const systemHandler = createSystemHandler({ sampler, onError: logError("system") });
  const systemSseHandler = createSystemSSEHandler({ sampler, intervalMs: 2_000, onError: logError("system-sse") });
  const evalHandler = createEvalHandler({
    engine: evalSetup.engine,
    basePath: "/api/eval",
    onError: logError("eval"),
  });
  const evalCopilotRoute = createHonoChatRoute({
    engine: evalSetup.copilotChatEngine,
    onError: logError("eval-copilot"),
  });

  const pelenRouter = createDemoPelenRouter(
    chatEngine,
    aiSettingsService,
    sampler,
    evalSetup.engine,
  );
  const trpcRoute = createHonoTrpcRoute({
    router: pelenRouter,
    endpoint: "/api/trpc",
    onError: ({ error }) => logError("trpc")(error),
  });

  app.get("/api/health", c => c.json({ mode: detected.mode, providers: detected.providers, version: PELEN_VERSION }));

  app.post("/api/chat", createHonoChatRoute({
    engine: chatEngine,
    onError: logError("chat"),
  }));

  app.on(["GET", "DELETE"], "/api/chat/sessions", c => sessionsHandler(c.req.raw));
  app.on(["GET", "DELETE"], "/api/chat/sessions/:id", c => sessionsHandler(c.req.raw));

  app.on(["GET", "PUT", "DELETE"], "/api/ai/settings", async c => {
    if (c.req.method === "PUT") {
      const body = await readBoundedBody(c.req.raw, MAX_SETTINGS_BODY_BYTES);
      if (body === TOO_LARGE) {
        return c.json(
          { error: { code: "bad_request", message: "Request body too large.", retryable: false } },
          413,
        );
      }
      const headers = new Headers(c.req.raw.headers);
      headers.set("content-length", String(body.byteLength));
      headers.delete("transfer-encoding");
      return settingsHandler(new Request(c.req.raw.url, {
        method: c.req.raw.method,
        headers,
        body: new Uint8Array(body),
        signal: c.req.raw.signal,
      }));
    }
    return settingsHandler(c.req.raw);
  });

  app.get("/api/system", c => systemHandler(c.req.raw));
  app.get("/api/system/stream", c => systemSseHandler(c.req.raw));

  app.get("/api/demo-assets/:name", c => {
    const asset = getDemoAsset(c.req.param("name"));
    if (!asset) {
      return c.json({ error: { code: "not_found", message: "Asset not found.", retryable: false } }, 404);
    }
    const payload = typeof asset.body === "string" ? asset.body : new Uint8Array(asset.body);
    return new Response(payload, {
      status: 200,
      headers: {
        "content-type": asset.contentType,
        ...asset.headers,
      },
    });
  });

  app.post("/api/eval/copilot", async c => {
    await evalSetup.ready();
    return evalCopilotRoute(c);
  });

  app.all("/api/eval/*", async c => {
    await evalSetup.ready();
    return evalHandler(c.req.raw);
  });

  app.all("/api/trpc/*", async c => {
    if (c.req.path.includes("eval.")) {
      await evalSetup.ready();
    }
    return trpcRoute(c);
  });

  return app;
}
