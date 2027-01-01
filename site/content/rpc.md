# RPC (tRPC + Zod)

`@pelen/kit/rpc` and `@pelen/kit/rpc/server` provide an optional, end-to-end typed tRPC v11 + Zod v4 bridge over Pelen's chat, AI settings, usage, telemetry, and evaluation services. Core packages stay free of tRPC and Zod; only [`@pelen/kit/media`](media.md) also uses Zod.

## When to use RPC

Reach for `@pelen/kit/rpc` when your app already uses tRPC and wants shared procedure types across every Pelen service. If you prefer standard HTTP and SSE endpoints with zero extra peer dependencies, use [`@pelen/kit/server`](server.md) instead.

## Optional peer dependencies

Install the RPC peers only when opting into `@pelen/kit/rpc`:

```bash
npm install zod@^4 @trpc/server@^11 @trpc/client@^11
```

## Server setup

Define the router in `server/router.ts` (exporting `AppRouter`) and consume that type on the client. Build sub-routers around Pelen's transport-agnostic services, compose them with `createPelenRouter`, and expose them via Fetch or Hono:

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
  csrf: {}, // opt-in Origin Guard for standalone mounts
});

// Or mount directly inside Hono with zero Hono runtime dependency:
// app.all("/api/trpc/*", createHonoTrpcRoute({ router: appRouter, endpoint: "/api/trpc" }));
```

- **Built-in hardening:** `createPelenFetchHandler` enforces `maxBodyBytes` (default 1 MiB), sets `cache-control: no-store`, and sanitizes Zod validation errors without leaking stack traces or provider secrets.
- **Opt-in Origin Guard:** pass `csrf: {}` (or `{ allowedOrigins, allowedHosts }`) to `createPelenFetchHandler` or `createHonoTrpcRoute` to answer cross-origin mutations with a `403` `FORBIDDEN` tRPC error before `createContext` runs. Omitted means no guard. Leave it unset when the handler is a Custom Route of `createPelenServer`, which already applies [its own guard](server.md#standalone-handlers).
- **Authenticated principals:** when using a typed context (`Ctx`), pass `createContext` to `createPelenFetchHandler` and create a shared instance with `createPelenTrpc<PelenTrpcContext<Ctx>>`. Pass that `trpc` instance to `createUsageTrpcRouter({ service, trpc })` so `UsageService.resolveQuery(ctx, query)` receives the authenticated principal.

## Client adapters

In `client/index.ts`, import `AppRouter` as a type from `../server/router`. `createPelenClient` automatically splits streaming procedures (`chat.send`, `system.stream`, `eval.stream`) over `httpBatchStreamLink` and standard queries/mutations over `httpBatchLink`:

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

Every adapter (`trpcChatTransport`, `trpcAiSettingsClient`, `trpcUsageClient`, `trpcSystemTelemetryClient`, and `trpcEvalClient(trpc.eval)`) implements the exact same interface as Pelen's SSE/HTTP transports, so `<ChatPanel>`, `<AiSettingsPanel>`, `<UsageCostPanel>`, `<SystemStatusStrip>`, and `<EvalLab>` work unchanged.

### AI settings voice procedures

`createAiSettingsTrpcRouter` preserves `voiceSettings` on every returned `AiSettingsSnapshot` and exposes nested server-side voice transcription override procedures:

- `aiSettings.voice.setOverride` (mutation): validates `{ provider, model }` with `AiVoiceOverrideWriteSchema`, persists the override via `createAiSettingsService({ getVoiceOverride, setVoiceOverride })`, and returns the updated `AiSettingsSnapshot`.
- `aiSettings.voice.resetOverride` (mutation): clears the persisted voice override back to the default STT fallback routes and returns the updated `AiSettingsSnapshot`.
- `trpcAiSettingsClient(trpc)` adapts these procedures onto `aiSettingsClient.voice.save(override, signal)` and `aiSettingsClient.voice.reset(signal)` when `aiSettings.voice` is present on the client.
- When the service has no editable voice settings (`setVoiceOverride` omitted or the Router has no `transcriptionSettings`), both procedures fail with `NOT_FOUND`; selecting a provider or model without STT support (such as Anthropic) fails `aiSettings.voice.setOverride` with `BAD_REQUEST`. Binary audio uploads for transcription (`/api/chat/transcribe`) stay on Fetch HTTP alongside chat attachments.

### AI settings capability procedures

With `createAiSettingsService({ capabilityLadders })`, the router also edits the embedding, image and transcription ladders:

- `aiSettings.capabilities.save` (mutation): validates `{ capability, expectedRevision, routes }` with `AiCapabilityLadderWriteSchema` and returns the updated `AiSettingsSnapshot`. A stale revision fails with `CONFLICT`, mixed Embedding Spaces and unknown models with `BAD_REQUEST`.
- `aiSettings.capabilities.models` (query) and `aiSettings.capabilities.refreshModels` (mutation): return the `AiCapabilityModels` of `{ capability, provider }`.
- `trpcAiSettingsClient(trpc)` exposes them as `aiSettingsClient.capabilities.save(input, signal)`, `.models(capability, provider, signal)` and `.refreshModels(capability, provider, signal)`.
- A capability without a store fails with `NOT_FOUND`. Chat keeps its own `aiSettings.ladder` procedures.

## Chat attachments with tRPC

Keep binary file transfers on HTTP while chat turns stay over tRPC:

- **Dedicated binary routes:** uploads, ranged downloads, and deletions stay on Fetch attachment routes (`/api/chat/attachments` and `/api/chat/attachments/:id`) instead of base64-encoding blobs in tRPC JSON payloads.
- **One shared `ChatEngine`:** configure `attachments` once on the engine shared between `createChatTrpcRouter({ engine })` and either `chatFeature({ engine })` or `createChatAttachmentsHandler({ engine, authorize })`.
- **Compact refs on the wire:** clients upload via `uploadChatAttachment` (or `createPelenChat({ transport: trpcChatTransport(trpc), uploads: true })`) and send canonical `ChatAttachmentRef`s through `chat.send`; the engine verifies principal ownership and hydrates multimodal inputs identically across tRPC and SSE.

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

Exported from `@pelen/kit/rpc/server`, `zodChatTool` turns a Zod v4 input schema into a `DefinedTool`, generating Draft-07 JSON Schema via `z.toJSONSchema` and validating arguments via `safeParse`:

```ts
import { z } from "zod";
import { zodChatTool } from "@pelen/kit/rpc/server";

export const lookupTicket = zodChatTool({
  name: "lookup_ticket",
  description: "Fetch a support ticket by id.",
  input: z.object({
    ticketId: z.string().min(1),
  }),
  activityLabel: ({ ticketId }) => `Looking up ${ticketId}...`,
  execute: async ({ ticketId }) => ({ ticketId, status: "open" }),
  summarize: (res) => `${res.ticketId} (${res.status})`,
});
```

### `zodStructuredSchema`

Exported from `@pelen/kit/rpc`, `zodStructuredSchema` wraps any Zod v4 schema as a `@pelen/kit/ai`-compatible `StructuredSchema<T>` for `router.completeObject(...)`:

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

`@pelen/kit/rpc` exports reusable Zod v4 schemas for every core Pelen contract. See the [RPC API reference](/api/rpc) for the complete list and types:

| Domain | Representative schemas |
| --- | --- |
| Chat | `ChatRequestSchema`, `ChatEventSchema`, `ChatUsageSchema`, `ChatAttachmentRefSchema`, `UiMessageSchema`, `MediaPartSchema` |
| AI Settings | `AiSettingsSnapshotSchema`, `AiModelSettingsSchema`, `AiLadderStateSchema`, `AiLadderWriteSchema`, `AiProviderModelsSchema`, `AiVoiceSettingsSnapshotSchema`, `AiVoiceOverrideWriteSchema`, `AiCapabilityStateSchema`, `AiCapabilityLadderWriteSchema` |
| Usage | `UsageSnapshotQuerySchema`, `UsageSnapshotSchema`, `UsageSnapshotTotalsSchema`, `UsageSnapshotBudgetSchema` |
| System | `SystemSnapshotSchema` |
| Evaluation | `EvalDatasetSchema`, `EvalCaseSchema`, `EvalScorerSpecSchema`, `EvalRunSchema`, `EvalUsageMetricsSchema`, `EvalEventSchema` |
| Themes | `ThemeIdSchema` |
