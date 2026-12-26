import { Hono } from "hono";
import { memoryAttachmentStore } from "@pelen/kit/chat/server";
import { aiSettingsFeature, chatFeature, createPelenServer } from "@pelen/kit/server";
import { createRouter, type AppEnv } from "./router.ts";

/** Builds the HTTP app: every pelen route under /api. Static files are added by server/main.ts in production. */
export function createApp(env: AppEnv): Hono {
  const { router, mode } = createRouter(env);
  const pelen = createPelenServer({
    router,
    // Open by default: every caller is allowed (server/main.ts binds 127.0.0.1). Before deploying, authenticate:
    // authorize: async (req) => (await getUserId(req)) ?? null,
    // Return a string principal (or null for 401); object principals also need
    // chatFeature({ store: memorySessionStore({ principal: (ctx) => ctx.userId }) }) from "@pelen/kit/chat/server".
    // Logs the error class only, never the message (it may echo provider responses).
    onError: (err, info) => console.error(`[pelen:${info.feature}]`, err instanceof Error ? err.name : "unknown"),
    health: { details: () => ({ mode }) },
    chat: chatFeature({
      system: "You are a concise, helpful assistant.",
      // In-memory attachment store for uploads; swap in fileAttachmentStore() from "@pelen/kit/chat/fs" for disk persistence.
      attachments: {
        principal: () => "default",
        store: memoryAttachmentStore(),
      },
    }),
    settings: aiSettingsFeature({ ladder: true }),
  });
  const app = new Hono();
  app.all("/api/*", (c) => pelen(c.req.raw));
  return app;
}
