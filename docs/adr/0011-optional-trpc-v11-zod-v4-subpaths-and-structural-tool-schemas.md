# ADR-0011: Optional tRPC v11 + Zod v4 Subpaths and Structural Tool Schemas

## Status

Accepted

## Context

Full-stack TypeScript applications want end-to-end type safety across chat streaming, session CRUD, AI settings, hardware telemetry, and tool argument validation via tRPC v11 and Zod v4. At the same time, ADR-0005 requires `openai` to remain `pelen`'s sole hard runtime dependency, and server-only or REST/SSE consumers must not be forced to install `@trpc/*` or `zod`.

## Decision

Expose `pelen/rpc` (isomorphic Zod v4 schemas + tRPC v11 client adapters) and `pelen/rpc/server` (tRPC v11 server routers + Hono/Fetch adapters) with `@trpc/client@^11`, `@trpc/server@^11`, and `zod@^4` declared as optional `peerDependencies`. Extract framework-agnostic `createChatEngine` and `createAiSettingsService` in `pelen/chat/server`, and add a zero-dependency `AiSettingsClient` seam in `pelen/chat` so `pelen/ui` never imports `@trpc/*` or `zod`. In `pelen/ai`, implement `defineTool` using structural Standard Schema v1 / Zod v4 duck-typing so Zod v4 schemas work directly without importing `zod` into `pelen/ai`.

## Considered Options

- **Make `zod` and `@trpc/*` hard dependencies:** rejected because it breaks lightweight server-only and REST/SSE consumers and violates ADR-0005.
- **Use GET `EventSource` subscriptions for tRPC chat streaming:** rejected in favor of POST `httpBatchStreamLink` async-generator mutations to avoid URL length caps and prevent prompts from leaking into server/proxy query logs.

## Consequences

- Teams adopting tRPC v11 + Zod v4 get turnkey end-to-end typed routers and clients across chat, sessions, AI settings, and hardware telemetry.
- Non-tRPC consumers pay zero bundle or install cost.
