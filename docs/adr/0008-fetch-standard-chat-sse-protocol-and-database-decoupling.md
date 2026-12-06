# ADR-0008: Fetch-Standard Chat SSE Protocol and Database-Agnostic Seams

## Status

Accepted

## Context

`pelen` targets open-source adoption across diverse backends (Hono, SolidStart, Bun, Workers, Node) and diverse storage engines (SQLite/Drizzle, Postgres, in-memory). Coupling `pelen/chat/server` to a specific web framework or database (such as SQLite) would block adopters who bring their own server or schema, while duplicating SSE framing, tool loops, and state reduction across apps causes subtle streaming bugs.

## Decision

Define Chat Protocol v1 (`x-pelen-chat: 1`) as JSON-in-`data:` SSE frames with periodic `: ping` heartbeats, an isomorphic `pelen/chat` client package (parser, encoder, `sseTransport`, `scriptedTransport`, pure `reduceChat` reducer), and a Fetch-standard `pelen/chat/server` package (`createChatHandler`, `createAiSettingsHandler`, `createSSEResponse`, plus a thin structural Hono route adapter with zero Hono runtime dependency). Persistence for chat sessions (`ChatSessionStore<Ctx>`) and AI model overrides stays behind injected callback/store interfaces with in-memory defaults.

## Considered Options

- **Hono-coupled `pelen/server` package with built-in SQLite schema:** rejected because apps have divergent auth, database schemas, and runtimes, and open-source adopters expect framework-agnostic web primitives.
- **WebSockets instead of POST SSE:** rejected because POST SSE works through standard HTTP proxies/auth cookies, maps directly to request/response turns, and matches existing `lothendil`/`telos` conventions.

## Consequences

- Any Fetch-compatible runtime integrates `pelen/chat/server` in one line with zero extra framework dependencies.
- `reduceChat` works identically in SolidJS (`createPelenChat`), React, and headless Node unit tests.
- Future database adapters (e.g., an optional SQLite adapter) can implement `ChatSessionStore` without changing the core protocol or handler.
