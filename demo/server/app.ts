import { createHash } from "node:crypto";
import { resolve } from "node:path";
import { Hono } from "hono";
import { fileAttachmentStore } from "@pelen/kit/chat/fs";
import { createAiSettingsService, createChatEngine, createUsageService } from "@pelen/kit/chat/server";
import { createPelenFetchHandler } from "@pelen/kit/rpc/server";
import {
  aiSettingsFeature,
  chatFeature,
  chatRoute,
  createPelenServer,
  evalFeature,
  systemFeature,
  usageFeature,
  type AiSettingsFeatureOptions,
} from "@pelen/kit/server";
import { createNativeSystemSampler } from "@pelen/kit/system/native";
import type { SystemSampler } from "@pelen/kit/system/server";
import { DEMO_SENTINEL } from "../shared/sentinel.ts";
import { createPelenlothAgent } from "./ai/agent.ts";
import { createPelenlothRouter, type AppEnv } from "./ai/router.ts";
import { renderVelocityPng } from "./artifacts/velocity-png.ts";
import { openDatabase } from "./db/database.ts";
import { createSqliteAiSettingsStore, createSqliteChatSessionStore } from "./db/pelen-stores.ts";
import { createTodoRepo } from "./db/todo-repo.ts";
import { createPelenlothEval } from "./eval/setup.ts";
import {
  buildOriginGuardConfig,
  createDemoOriginGuard,
  createOriginGuardMiddleware,
  type DemoOriginGuard,
} from "./security/origin-guard.ts";
import { createRedactor } from "./security/redact.ts";
import { detectTailscaleHosts } from "./security/tailscale.ts";
import { createAppTrpcRouter } from "./trpc.ts";

export const DEMO_BASELINE_SENTINEL = DEMO_SENTINEL;
const DEFAULT_ATTACHMENTS_DIR = resolve(import.meta.dirname, "../data/attachments");

export interface PelenlothApp {
  app: Hono;
  /** Whether the server may answer this host at all; for files served outside `/api`. */
  allowsHost: DemoOriginGuard["allowsHost"];
  close: () => void;
}

/**
 * Builds the unified Pelenloth HTTP app:
 * - GET /api/artifacts/velocity.png (pure-TS PNG velocity chart)
 * - GET/POST /api/trpc/* (typed tRPC v11 API sharing runtime services)
 * - ALL /api/* (Pelen Server: health, chat, sessions, attachments, settings, usage, system, eval, eval/copilot)
 */
export async function createApp(env: AppEnv = process.env): Promise<PelenlothApp> {
  if (!DEMO_BASELINE_SENTINEL) {
    throw new Error("Missing demo baseline sentinel.");
  }
  const redactor = createRedactor(env);
  const originGuard = buildOriginGuardConfig(env, detectTailscaleHosts(env));
  const demoOriginGuard = createDemoOriginGuard(originGuard);
  const originGuardMiddleware = createOriginGuardMiddleware(originGuard);
  const db = await openDatabase(env.PELENLOTH_DB_PATH);
  // Public health details identify the database without exposing its path. Same as `databaseId` in `scripts/lib/demo-server.mjs`.
  const dbId = createHash("sha256").update(resolve(db.filename)).digest("hex").slice(0, 12);
  try {
    const todoRepo = createTodoRepo(db, { redactor });
    const { router, mode, activeProviders, prompts, defaultJudgeRoute } = await createPelenlothRouter({
      db,
      env,
      redactor,
    });
    const agent = createPelenlothAgent({ todoRepo, router, prompts });
    const evalCtx = await createPelenlothEval({ db, router, todoRepo, prompts, defaultJudgeRoute, redactor });
    // Opens the workspace now, so its seed runs before the first request.
    await evalCtx.workspaces.for(undefined).listDatasets();

    const sessionStore = createSqliteChatSessionStore<undefined>(db, { redactor });
    const attachmentStore = fileAttachmentStore({
      directory: env.PELENLOTH_ATTACHMENTS_DIR?.trim() || DEFAULT_ATTACHMENTS_DIR,
    });
    const systemSampler = createNativeSystemSampler();

    // The demo shows every capability, although only chat and transcription follow their saved ladder.
    const aiSettings = {
      router,
      store: createSqliteAiSettingsStore<undefined>(db),
      capabilities: ["chat", "embedding", "image", "transcription"],
    } satisfies AiSettingsFeatureOptions;
    const aiSettingsService = createAiSettingsService({
      ...aiSettings,
      onCapabilityError: (err) => redactor.logError("pelen:settings", err),
    });
    const usageService = createUsageService({ router });

    const chatEngine = createChatEngine<undefined>({
      router,
      store: sessionStore,
      attachments: { store: attachmentStore, principal: () => "local", basePath: "/api/chat/attachments" },
      agent,
      maxToolSteps: 6,
      resolveLadder: (ctx) => aiSettingsService.routes(ctx, "chat"),
      onTurnStart({ emitCustomPart }) {
        emitCustomPart({
          type: "custom",
          id: "turn-status",
          kind: "pelenloth.status",
          data: { state: "thinking", mode },
        });
      },
      onError: (err) => redactor.logError("pelen:chat", err),
    });

    const evalCopilotEngine = createChatEngine({
      router,
      agent: evalCtx.copilotAgent,
      maxToolSteps: 6,
      onError: (err) => redactor.logError("pelen:eval-copilot", err),
    });

    const trpcRouter = createAppTrpcRouter({
      router,
      mode,
      activeProviders,
      prompts,
      todoRepo,
      chatEngine,
      aiSettingsService,
      usageService,
      systemSampler,
      evalWorkspaces: evalCtx.workspaces,
      ingestTodosIntoDataset: evalCtx.ingestTodosIntoDataset,
      redactor,
    });

    const trpcHandler = createPelenFetchHandler({
      router: trpcRouter,
      endpoint: "/api/trpc",
      onError: ({ path, error }) => redactor.logError(`pelen:trpc:${path ?? "unknown"}`, error),
    });

    const pelen = createPelenServer({
      basePath: "/api",
      router,
      csrf: {
        allowedOrigins: originGuard.allowedOrigins,
        ...(originGuard.allowedHosts !== undefined ? { allowedHosts: originGuard.allowedHosts } : {}),
      },
      onError: (err, info) => redactor.logError(`pelen:${info.feature}`, err),
      chat: chatFeature({ engine: chatEngine, voice: true }),
      settings: aiSettingsFeature(aiSettings),
      usage: usageFeature({ service: usageService }),
      system: systemFeature({ sampler: systemSampler }),
      eval: evalFeature({ workspaces: evalCtx.workspaces }),
      health: {
        details: () => ({
          ok: true,
          baseline: DEMO_SENTINEL,
          mode,
          activeProviders,
          dbId,
          todoCount: todoRepo.listTodos().length,
        }),
      },
      routes: [
        chatRoute({ path: "/eval/copilot", engine: evalCopilotEngine }),
        {
          method: ["GET", "POST"],
          path: "/trpc/*",
          public: true,
          contentTypes: ["application/json"],
          handler: (req) => trpcHandler(req),
        },
        {
          method: "GET",
          path: "/artifacts/velocity.png",
          public: true,
          handler: () => {
            const png = renderVelocityPng(todoRepo.getAnalytics());
            const body = new Uint8Array(png.byteLength);
            body.set(png);
            return new Response(body, {
              status: 200,
              headers: {
                "Content-Type": "image/png",
                "Cache-Control": "no-store",
                "X-Content-Type-Options": "nosniff",
              },
            });
          },
        },
      ],
    });

    const app = new Hono();

    app.onError((err, c) => {
      redactor.logError("pelen:hono", err);
      return c.json(
        { error: { code: "internal", message: "Internal server error.", retryable: false } },
        500,
      );
    });

    app.use("/api", originGuardMiddleware);
    app.use("/api/*", originGuardMiddleware);

    app.all("/api", (c) => pelen(c.req.raw));
    app.all("/api/*", (c) => pelen(c.req.raw));

    let closed = false;
    function close() {
      if (closed) return;
      closed = true;
      const disposable = systemSampler as SystemSampler & { stop?: () => void; dispose?: () => void };
      disposable.stop?.();
      disposable.dispose?.();
      db.close();
    }

    return { app, allowsHost: demoOriginGuard.allowsHost, close };
  } catch (error) {
    db.close();
    throw error;
  }
}
