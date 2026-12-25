# RPC (tRPC + Zod)

`@pelen/kit/rpc` and `@pelen/kit/rpc/server` provide an optional, end-to-end typed tRPC v11 + Zod v4 bridge over Pelen's chat engine, AI settings service, usage service, hardware telemetry sampler, and evaluation engine — keeping `@pelen/kit/ai`, `@pelen/kit/chat`, `@pelen/kit/eval`, and `@pelen/kit/ui` free of tRPC and Zod dependencies.

## Optional peer dependencies

Install the RPC peers only when your app opts into `@pelen/kit/rpc`:

```bash
npm install zod@^4 @trpc/server@^11 @trpc/client@^11
```

## Server setup

Keep the server router in `server/router.ts` (exporting `AppRouter`) and consume that type in `client/index.ts`. Build sub-routers around Pelen's transport-agnostic services (`createChatEngine`, `createAiSettingsService`, `createUsageService`, `createSystemSampler`, `createEvalEngine`), compose them with `createPelenRouter`, and expose them through Fetch or Hono:

```ts
import { anthropic, memoryUsageLedger, openai, pelen } from "@pelen/kit/ai";
import {
  createAiSettingsService,
  createChatEngine,
  createUsageService,
  memoryLadderStore,
  memorySessionStore,
} from "@pelen/kit/chat/server";
import { createEvalEngine, memoryEvalStore } from "@pelen/kit/eval/server";
import {
  createAiSettingsTrpcRouter,
  createChatTrpcRouter,
  createEvalTrpcRouter,
  createHonoTrpcRoute,
  createPelenFetchHandler,
  createPelenRouter,
  createSystemTrpcRouter,
  createUsageTrpcRouter,
} from "@pelen/kit/rpc/server";
import { createNativeSystemSampler } from "@pelen/kit/system/native";

const router = pelen()
  .use(anthropic({ defaultModel: "claude-sonnet-5-5" }))
  .use(openai({ defaultModel: "gpt-6-luna" }))
  .fallback("anthropic", "openai")
  .usage(memoryUsageLedger())
  .build();

const aiSettingsService = createAiSettingsService({ router, ladderStore: memoryLadderStore() });
const usageService = createUsageService({ router });
const chatEngine = createChatEngine({
  router,
  store: memorySessionStore(),
  resolveRouting: aiSettingsService.ladder!.resolveRouting,
});
const systemSampler = createNativeSystemSampler();
const evalEngine = createEvalEngine({ store: memoryEvalStore(), router });

export const appRouter = createPelenRouter({
  chat: createChatTrpcRouter({ engine: chatEngine }),
  aiSettings: createAiSettingsTrpcRouter({ service: aiSettingsService }),
  usage: createUsageTrpcRouter({ service: usageService }),
  system: createSystemTrpcRouter({ sampler: systemSampler, intervalMs: 2000 }),
  eval: createEvalTrpcRouter({ engine: evalEngine }),
});

export type AppRouter = typeof appRouter;

// Standard Fetch handler (Bun, Node, Deno)
export const handleTrpc = createPelenFetchHandler({
  router: appRouter,
  endpoint: "/api/trpc",
  maxBodyBytes: 1024 * 1024,
});

// Or mount directly inside Hono with zero Hono runtime dependency:
// app.all("/api/trpc/*", createHonoTrpcRoute({ router: appRouter, endpoint: "/api/trpc" }));
```

`createPelenFetchHandler` enforces a request body cap (`maxBodyBytes`, default 1 MiB), attaches `cache-control: no-store`, and sanitizes Zod validation errors without leaking stack traces or provider secrets. When using a typed principal context (`Ctx`), pass `createContext` to `createPelenFetchHandler` and a shared `trpc` instance (`createPelenTrpc<PelenTrpcContext<Ctx>>`) to `createUsageTrpcRouter({ service, trpc })` so `UsageService.resolveQuery(ctx, query)` receives the authenticated principal.

## Client adapters

In `client/index.ts`, import `AppRouter` as a type from `../server/router`. `createPelenClient` routes streaming procedures (`chat.send`, `system.stream`, `eval.stream`) over `httpBatchStreamLink` and standard queries and mutations over `httpBatchLink`:

```ts no-check: imports AppRouter from reader's server module
import {
  createPelenClient,
  trpcAiSettingsClient,
  trpcChatTransport,
  trpcEvalClient,
  trpcSystemTelemetryClient,
  trpcUsageClient,
} from "@pelen/kit/rpc";
import type { AppRouter } from "../server/router";

export const trpc = createPelenClient<AppRouter>({
  url: "/api/trpc",
});

// Plug directly into @pelen/kit/ui controllers:
export const chatTransport = trpcChatTransport(trpc);
export const aiSettingsClient = trpcAiSettingsClient(trpc);
export const usageClient = trpcUsageClient(trpc);
export const systemClient = trpcSystemTelemetryClient(trpc);
export const evalClient = trpcEvalClient(trpc.eval);

// Forward AbortSignal on usage queries (for example from createUsageCost):
const controller = new AbortController();
const usageSnapshot = await usageClient.get({ scope: "chat" }, { signal: controller.signal });
void usageSnapshot;
```

`trpcChatTransport`, `trpcAiSettingsClient` (exposing `ladder.save`, `ladder.models`, `ladder.refreshModels`, `models.list`, `models.refresh`, and `models.setEnabled`), `trpcUsageClient`, `trpcSystemTelemetryClient`, and `trpcEvalClient` implement the same interfaces as Pelen's SSE/HTTP transports, so `<ChatPanel>`, `<AiSettingsPanel>` (including `<FallbackLadderEditor>` and `<ModelManager>`), `<UsageCostPanel>`, `<SystemStatusStrip>`, and `<EvalLab>` work unchanged.

## Chat attachments with tRPC

Binary uploads, ranged downloads, and deletions always stay on the Fetch attachment routes (`/api/chat/attachments` and `/api/chat/attachments/:id`) rather than embedding base64 blobs inside tRPC JSON payloads. Configure `attachments` once on the shared `ChatEngine` used by `createChatTrpcRouter({ engine })` and either `chatFeature({ engine })` or `createChatAttachmentsHandler({ engine, authorize })`. Clients upload files through `uploadChatAttachment` (or `createPelenChat({ transport: trpcChatTransport(trpc), uploads: true })`) and send only the compact canonical `ChatAttachmentRef`s through `chat.send`; the shared engine verifies principal ownership and hydrates multimodal model inputs identically across tRPC and SSE.

```ts
import type { Router } from "@pelen/kit/ai";
import {
  createChatAttachmentsHandler,
  createChatEngine,
  memoryAttachmentStore,
  memorySessionStore,
} from "@pelen/kit/chat/server";
import { createChatTrpcRouter, createPelenRouter } from "@pelen/kit/rpc/server";

type Principal = { userId: string };
declare const router: Router;
declare function verifySession(req: Request): Promise<Principal | null>;

const sharedEngine = createChatEngine<Principal>({
  router,
  store: memorySessionStore({ principal: (ctx) => ctx.userId }),
  attachments: {
    principal: (ctx) => ctx.userId,
    store: memoryAttachmentStore(),
  },
});

export const handleChatAttachments = createChatAttachmentsHandler<Principal>({
  engine: sharedEngine,
  authorize: verifySession,
});

export const rpcRouter = createPelenRouter({
  chat: createChatTrpcRouter<Principal>({ engine: sharedEngine }),
});
```

## Zod helpers

### `zodChatTool`

Exported from `@pelen/kit/rpc/server`, `zodChatTool` creates a `DefinedTool` backed by a Zod v4 schema — generating Draft-07 JSON Schema via `z.toJSONSchema` and validating arguments via `safeParse`:

```ts
import { z } from "zod";
import { zodChatTool } from "@pelen/kit/rpc/server";

export const lookupTicket = zodChatTool({
  name: "lookup_ticket",
  description: "Fetch a support ticket by id.",
  input: z.object({
    ticketId: z.string().min(1),
  }),
  activityLabel: ({ ticketId }) => `Looking up ${ticketId}…`,
  execute: async ({ ticketId }) => ({ ticketId, status: "open" }),
  summarize: (res) => `${res.ticketId} (${res.status})`,
});
```

### `zodStructuredSchema`

Exported from `@pelen/kit/rpc`, `zodStructuredSchema` converts any Zod v4 schema into a `@pelen/kit/ai`-compatible `StructuredSchema<T>` for `router.completeObject(...)`:

```ts
import { z } from "zod";
import { zodStructuredSchema } from "@pelen/kit/rpc";

const ReleaseNotes = zodStructuredSchema(
  z.object({
    version: z.string(),
    highlights: z.array(z.string()),
  }),
  "ReleaseNotes",
);

// const result = await router.completeObject({ schema: ReleaseNotes, messages });
```

## Shared Zod schemas

`@pelen/kit/rpc` exports reusable Zod v4 schemas for every core contract:

- `ChatRequestSchema`, `ChatEventSchema`, `ChatUsageSchema`, `ChatAttachmentRefSchema`, `ChatSessionSummarySchema`, `StoredChatMessageSchema`, `UiMessageSchema`, `MediaPartSchema`
- `AiModelOverrideSchema`, `AiSettingsSnapshotSchema`, `AiModelInUseSchema`, `AiModelSettingsSchema`, `AiModelEnabledWriteSchema`, `AiLadderRouteStatusSchema`, `AiLadderStateSchema`, `AiLadderWriteSchema`, `AiProviderModelsInputSchema`, `AiProviderModelOptionSchema`, `AiProviderModelsSchema`, `AiProviderModelSourceSchema`, `AiProviderModelDiscoveryIssueSchema`
- `UsageSnapshotQuerySchema`, `UsageSnapshotTotalsSchema`, `UsageSnapshotRowSchema`, `UsageSnapshotCapSchema`, `UsageSnapshotBudgetSchema`, `UsageSnapshotSchema`
- `SystemSnapshotSchema`
- `EvalDatasetSchema`, `EvalCaseSchema`, `EvalArtifactSchema`, `EvalScorerSpecSchema`, `EvalRunSchema`, `EvalUsageMetricsSchema`, `EvalEventSchema`, `EvalHumanReviewSchema`, and procedure input schemas
- `ThemeIdSchema`
