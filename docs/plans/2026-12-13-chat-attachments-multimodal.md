# Chat Attachments & Multimodal Pipeline Implementation Plan

> **For agentic workers:** REQUIRED SKILL: invoke the dispatch skill via the skill tool to implement this plan task-by-task. Execution is subagent-driven only: never execute inline. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Deliver opt-in, principal-scoped image, audio, and video uploads with interchangeable attachment storage, authenticated binary retrieval, bounded multimodal Chat Engine hydration, managed SolidJS uploads, and a working demo across SSE and tRPC.

**Auto-approved:** auto-approve: true

**Architecture:** Implement ADR-0021 using opaque Chat Attachment References and an injected Chat Attachment Store. Keep binary data on Fetch routes and in storage. Resolve authoritative metadata and hydrate effective user-message history into existing AI `ContentPart`s once per turn, before session mutation. Share the resolved attachment service between the Chat Engine and HTTP handlers. Isolate filesystem access in the new `@pelen/kit/chat/fs` Host Entry Point.

**Tech Stack:** Strict TypeScript, Web Crypto, Fetch, Web Streams, SolidJS, Kobalte, Tailwind v4, Zod v4, tRPC v11, Hono, OpenAI Chat, Anthropic Messages, Node filesystem APIs, Vitest, jsdom, Bun, Deno, and the existing edge runtime consumer.

**Design:** [Approved design spec](../specs/2026-12-13-chat-attachments-multimodal-design.md) · [ADR-0021](../adr/0021-chat-attachment-store-and-multimodal-hydration.md) · [Glossary](../../GLOSSARY.md)

**Risk tier:** T3. The new authenticated binary routes, Origin Guard boundary, filesystem storage, and resource limits require full verification and review.

## File Structure Map

### Storage, hydration, and HTTP

| Action | File | Responsibility |
| --- | --- | --- |
| Create | `src/chat/attachment-policy.ts` | Dependency-free MIME constants, managed ID grammar, filename validation, and common attachment limits. |
| Create | `src/chat/server/attachment-store.ts` | Chat Attachment Store interfaces, Stored Chat Attachment metadata, capacity error, principal validation, and secure ID generation. |
| Create | `src/chat/server/attachment-validation.ts` | Bounded container signature checks and authoritative metadata validation. |
| Create | `src/chat/server/attachment-bytes.ts` | Abort-aware bounded Web Stream reads and chunked base64 encoding. |
| Create | `src/chat/server/stores/memory-attachments.ts` | Principal-scoped, capacity-bounded memory persistence. |
| Create | `src/chat/fs/file-attachment-store.ts` | Atomic single-container filesystem persistence and principal digest verification. |
| Create | `src/chat/fs/index.ts` | Public filesystem Host Entry Point. |
| Create | `src/chat/server/attachments.ts` | Attachment configuration, policy resolution, canonical references, and shared service. |
| Create | `src/chat/server/attachment-hydration.ts` | Metadata-first Attachment Hydration Budget planning and unique sequential reads. |
| Create | `src/chat/server/origin-guard.ts` | Shared Web-standard origin predicate and origin configuration normalization. |
| Create | `src/chat/server/attachments-handler.ts` | Standalone Fetch handler and internal authorized attachment request dispatcher. |
| Create | `src/chat/server/attachment-range.ts` | Single-byte-range parsing and bounded stream slicing. |
| Modify | `src/chat/server/index.ts` | Explicit public attachment exports. |
| Modify | `src/chat/server/chat-engine.ts` | Resolved attachment controls, pre-mutation hydration, session locking, and per-turn adapter binding. |
| Modify | `src/chat/server/handler.ts` | Router-mode configuration forwarding, integral reference sizes, and pre-SSE errors. |
| Modify | `src/chat/server/router-adapter.ts` | Optional hydrated parts and multimodal user-message conversion. |
| Modify | `src/chat/server/error-map.ts` | Fixed capability failure messages. |
| Modify | `src/server/origin-guard.ts` | Preserve existing server API through the shared origin predicate. |
| Modify | `src/server/features/chat.ts` | Attachment route mounting, canonical base path, MIME gates, and body limits. |
| Modify | `src/ai/types.ts` | Optional audio and video input capabilities. |
| Modify | `src/ai/transports/openai-chat.ts` | WAV/MP3 wire mapping and unsupported media errors. |
| Modify | `src/rpc/schemas.ts` | Integral non-negative attachment sizes. |
| Modify | `src/rpc/server/routers/chat.ts` | Document shared-engine attachment behavior and safe setup error translation. |

### Client, UI, and demo

| Action | File | Responsibility |
| --- | --- | --- |
| Create | `src/chat/attachments.ts` | Fetch upload/delete helpers and typed client errors. |
| Modify | `src/chat/index.ts` | Public attachment helpers, MIME constants, and option types. |
| Modify | `src/chat/endpoints.ts` | Attachment collection endpoint derivation. |
| Modify | `src/chat/protocol.ts` | Clarify managed and legacy Chat Attachment Reference semantics. |
| Create | `src/ui/chat/chat-uploads.ts` | Reactive upload queue, generation ownership, cancellation, preview lifecycle, and verified reference snapshots. |
| Modify | `src/ui/chat/create-pelen-chat.ts` | Opt-in controller integration and send/reset/load/disposal behavior. |
| Modify | `src/ui/chat/chat-panel.tsx` | Managed composer binding and submission routing. |
| Modify | `src/ui/chat/chat-composer.tsx` | Send gating and retry callback forwarding. |
| Modify | `src/ui/chat/attachment-strip.tsx` | Reference, progress, error, retry, and accessible chip rendering. |
| Modify | `src/ui/chat/chat-media.tsx` | Canonical media rendering, lightbox membership, and missing-media fallback. |
| Modify | `src/ui/media/audio-player.tsx` | Forward native media load failures. |
| Modify | `src/ui/media/video-player.tsx` | Forward native media load failures. |
| Modify | `src/ui/index.ts` | Public upload option and controller types. |
| Modify | `demo/server/app.ts` | Shared principal-scoped attachment-enabled engine. |
| Modify | `demo/server/agent.ts` | Hydrated mock acknowledgements, card handling, and live adapter forwarding. |
| Modify | `demo/client/chat-context.tsx` | Managed composer, voice, send, and session integration. |
| Modify | `demo/client/attachments.ts` | Demo-specific voice-file conversion without a second upload queue or blob persistence. |

### Packaging, documentation, and tests

| Action | File | Responsibility |
| --- | --- | --- |
| Modify | `package.json` | Publish `./chat/fs`. |
| Modify | `tsconfig.web.json` | Exclude the new Host Entry Point from Web-standard compilation roots. |
| Modify | `scripts/lib/entry-points.mjs` | Declare the nineteenth Entry Point. |
| Modify | `scripts/verify-package.mjs` | Verify packed filesystem artifacts and installed host consumer behavior. |
| Modify | `scripts/consumers/runtime-smoke.mjs` | Exercise memory storage and hydration in shared runtime smoke tests. |
| Modify | `scripts/consumers/bun-consumer.mjs` | Exercise the filesystem adapter under Bun. |
| Modify | `scripts/consumers/deno-consumer.ts` | Exercise read-only filesystem fixture access under Deno. |
| Modify | `scripts/lib/runtime-consumers.mjs` | Prepare the Deno attachment fixture without broadening runtime permissions. |
| Create | `tests/chat/server/attachment-store-contract.ts` | Reusable conformance assertions for memory and filesystem storage. |
| Create | `tests/chat/server/attachment-fixtures.ts` | Valid and malformed binary fixtures for all supported MIME types. |
| Create | `tests/chat/server/attachment-store.test.ts` | Memory semantics, capacity, validation, and bounded byte utilities. |
| Create | `tests/chat/fs/file-attachment-store.test.ts` | Filesystem conformance and corruption hardening. |
| Create | `tests/ai/multimodal-attachments.test.ts` | Provider wire format and fallback regressions. |
| Modify | `tests/chat/server/error-map.test.ts` | Client-safe capability failure regressions. |
| Create | `tests/chat/server/attachment-hydration.test.ts` | Session mutation ordering, budgets, replay, and Tool Loop hydration. |
| Create | `tests/chat/server/attachments-handler.test.ts` | Standalone binary HTTP contract. |
| Create | `tests/server/chat-attachments.test.ts` | Pelen Server mounting, authorization, and body gates. |
| Create | `tests/rpc/chat-attachments.test.ts` | Schema and shared-engine tRPC integration. |
| Create | `tests/chat/upload-attachment.test.ts` | Upload/delete client behavior. |
| Modify | `tests/chat/endpoints.test.ts` | Exact updated endpoint objects. |
| Create | `tests/ui/chat-uploads.test.tsx` | Reactive queue and controller lifecycle. |
| Create | `tests/ui/chat-attachment-components.test.tsx` | Composer, chips, media rendering, and missing-media behavior. |
| Modify | `demo/tests/attachments.test.ts` | Real demo upload, send, replay, and managed client integration. |
| Modify | `tests/boundaries.test.ts` | New host area and forbidden host imports. |
| Modify | `tests/server/runtime-agnostic.test.ts` | Explicit filesystem leak regression. |
| Modify | `tests/public-api.test.ts` | New export surfaces and type assertions. |
| Modify | `tests/__snapshots__/public-api.test.ts.snap` | Reviewed public runtime export snapshot. |
| Modify | `AGENTS.md`, `README.md`, `skills/*/SKILL.md`, `src/skills/data.ts`, `site/content/*.md`, `site/content/components.json` | Docs, Entry Point counts, examples, and generated skills bundle sync. |

## Execution Order

| Task | Scope | Depends on | Worker |
| --- | --- | --- | --- |
| 1 | Attachment storage and validation | None | `implementer-deep` |
| 2 | Filesystem Host Entry Point | 1 | `implementer-deep` |
| 3 | AI multimodal transports | None | `implementer` |
| 4 | Attachment service and engine hydration | 1, 3 | `implementer-deep` |
| 5 | Standalone and mounted HTTP routes | 4 | `implementer-deep` |
| 6 | RPC integration | 5 | `implementer` |
| 7 | Client upload/delete helpers | 1 | `implementer` |
| 8 | Managed SolidJS upload controller | 7 | `implementer-deep` |
| 9 | Composer and media rendering | 8 | `implementer` |
| 10 | Demo integration | 5, 6, 9 | `implementer-deep` |
| 11 | Public API, runtime consumers, documentation, and final verification | 2–10 | `implementer-deep` |

Every new public export requires TSDoc following `docs/tsdoc-style.md`, including a compiling `@example` using public package specifiers. Keep internal helpers out of public barrels.

---

## Task 1 — Chat Attachment Store and binary validation

**Dependencies:** None.
**Worker:** `implementer-deep`.
**Glossary and seams:** Chat Attachment, Chat Attachment Store, Stored Chat Attachment, Web-standard Core. Preserve zero dependencies in `src/chat` and Web-standard APIs throughout `src/chat/server`.

**Create:** `src/chat/attachment-policy.ts`, `src/chat/server/attachment-store.ts`, `src/chat/server/attachment-validation.ts`, `src/chat/server/attachment-bytes.ts`, `src/chat/server/stores/memory-attachments.ts`, `tests/chat/server/attachment-store-contract.ts`, `tests/chat/server/attachment-fixtures.ts`, `tests/chat/server/attachment-store.test.ts`.
**Modify:** `src/chat/server/index.ts`.
**Test:** `tests/chat/server/attachment-store.test.ts`.

- [ ] **Step 1 — Write failing storage and validation tests.**

  Create `tests/chat/server/attachment-store-contract.ts` (shared async contract suite accepting `() => Promise<{ store: ChatAttachmentStore; cleanup: () => Promise<void> }>`), `tests/chat/server/attachment-fixtures.ts` (valid + malformed binary fixtures for all 10 MIME types), and `tests/chat/server/attachment-store.test.ts`:
  - `put` returns ID matching `/^att_[0-9a-f]{32}$/`, exact metadata (`name`, `mimeType`, `size === bytes.byteLength`), and injected `now()`.
  - Mutating input `Uint8Array`, returned metadata, or bytes read from one stream cannot alter subsequent reads.
  - Two independent `read()` streams can be consumed concurrently.
  - Foreign principals receive `null`, `null`, `false` from `stat`, `read`, `delete`.
  - Empty, whitespace-only, over-512-UTF-8-byte, and unpaired-surrogate principals reject. Distinct case and surrounding whitespace remain distinct principals.
  - Invalid IDs return `null`/`false` without accessing stored data.
  - Pre-aborted signals reject without mutation; aborting an active read releases the stream.
  - `delete` reclaims capacity immediately; repeated `delete` returns `false`.
  - Global `maxBytes` and `maxEntries` across principals preserve existing data on exhaustion and throw `ChatAttachmentCapacityError` (`code === "capacity_exceeded"`).
  - Invalid capacity options (0, negative, float, NaN, Infinity, unsafe int) throw `RangeError`.
  - Positive & negative signature fixtures for all 10 MIME types (`image/jpeg`, `image/png`, `image/gif`, `image/webp`, `audio/mpeg`, `audio/wav`, `audio/ogg`, `audio/webm`, `video/mp4`, `video/webm`), rejecting HTML, SVG, truncated headers, oversized ID3, reserved MPEG bits, invalid Ogg packets, missing WebM DocType, bad MP4 box sizes, unrecognized MP4 brands.
  - Filename validation (empty, control chars, NUL, `/` or `\`, `.` or `..`, > 255 UTF-8 bytes, valid multibyte names), `readAttachmentBytes` (overflow cancellation, exact-length mismatch, abort), and `encodeAttachmentBase64` (multi-chunk alignment vs known base64).

- [ ] **Step 2 — Run red tests.**

  Run: `npx vitest run tests/chat/server/attachment-store.test.ts`
  Expected: FAIL from absent modules.

- [ ] **Step 3 — Implement the Web-standard storage seam.**

  - `src/chat/attachment-policy.ts`: export `ALLOWED_ATTACHMENT_MIME_TYPES` (frozen 10-element tuple), `DEFAULT_ATTACHMENT_ACCEPT`, default limit constants (`DEFAULT_MAX_FILE_BYTES = 10_485_760`, `DEFAULT_MAX_ATTACHMENTS_PER_MESSAGE = 4`, `DEFAULT_MAX_MESSAGE_BYTES = 20_971_520`, `DEFAULT_MAX_HYDRATION_BYTES = 33_554_432`, `DEFAULT_MAX_HYDRATION_ATTACHMENTS = 16`), `isManagedAttachmentId`, `normalizeAttachmentMimeType`, `isAllowedAttachmentMimeType`, `isValidAttachmentFilename`.
  - `src/chat/server/attachment-store.ts`: export `ChatAttachmentUploadInput`, `StoredChatAttachment`, `ChatAttachmentStore`, `ChatAttachmentCapacityError`, `assertValidAttachmentPrincipal`, `generateAttachmentId` (`att_` + 16 random bytes via `crypto.getRandomValues`).
  - `src/chat/server/attachment-validation.ts`: bounded header/container signature verifier for all 10 MIME types (`validateAttachmentSignature(mimeType, bytes)`), authoritative `StoredChatAttachment` verifier.
  - `src/chat/server/attachment-bytes.ts`: `readAttachmentBytes(stream, maxBytes, signal?, expectedBytes?)` (cancels unfinished reads, releases reader lock in `finally`), `encodeAttachmentBase64(bytes)` (chunked 3-byte-aligned Web-standard encoder, zero `Buffer`, zero spread on large arrays).
  - `src/chat/server/stores/memory-attachments.ts`: `MemoryAttachmentStoreOptions`, `memoryAttachmentStore(options?)` (defaults `maxBytes = 67_108_864`, `maxEntries = 256`; synchronous accounting; cloned bytes & defensive metadata copies; empty principal bucket cleanup).
  - Re-export public types/values in `src/chat/server/index.ts` with full TSDoc and compiling `@example` blocks.

- [ ] **Step 4 — Verify.**

  Run: `npx vitest run tests/chat/server/attachment-store.test.ts && npm run typecheck`
  Expected: PASS.

- [ ] **Step 5 — Commit.**

  ```bash
  git add src/chat/attachment-policy.ts src/chat/server/attachment-store.ts src/chat/server/attachment-validation.ts src/chat/server/attachment-bytes.ts src/chat/server/stores/memory-attachments.ts src/chat/server/index.ts tests/chat/server/attachment-store-contract.ts tests/chat/server/attachment-fixtures.ts tests/chat/server/attachment-store.test.ts
  git commit -m "feat(chat): add principal-scoped attachment storage and binary validation"
  ```

---

## Task 2 — File Attachment Store and Host Entry Point (`@pelen/kit/chat/fs`)

**Dependencies:** Task 1.
**Worker:** `implementer-deep`.
**Glossary and seams:** File Attachment Store, Chat Attachment Store, Host Entry Point, Host Capability `fs`, Entry Point Manifest. Keep all `node:*` built-ins strictly inside `src/chat/fs`.

**Create:** `src/chat/fs/index.ts`, `src/chat/fs/file-attachment-store.ts`, `tests/chat/fs/file-attachment-store.test.ts`.
**Modify:** `package.json`, `tsconfig.web.json`, `scripts/lib/entry-points.mjs`, `tests/boundaries.test.ts`, `tests/server/runtime-agnostic.test.ts`.
**Test:** `tests/chat/fs/file-attachment-store.test.ts`, `tests/boundaries.test.ts`, `tests/server/runtime-agnostic.test.ts`.

- [ ] **Step 1 — Write failing host and filesystem tests.**

  - Run shared `attachment-store-contract.ts` against `fileAttachmentStore({ directory })` with fresh temp dirs.
  - Assert restart persistence (reopening store on same dir), ID-only filenames (`<id>.asset`), path traversal rejection, foreign principal isolation, fail-closed on truncated header/bad magic/version/metadata > 4096/malformed JSON/ID mismatch/bad digest/payload length mismatch, symlink & non-regular file rejection, exclusive atomic publication (`EEXIST` retry), no leftover `.tmp` files on error/abort, handle closure on stream end/cancel/error, restrictive modes (`0700` dir / `0600` file where supported).
  - Update `tests/boundaries.test.ts` and `tests/server/runtime-agnostic.test.ts` to cover `./chat/fs` (`runtime: "host"`, `capabilities: ["fs"]`) and verify `src/server` cannot import `chat/fs`.

- [ ] **Step 2 — Run red tests.**

  Run: `npx vitest run tests/chat/fs/file-attachment-store.test.ts tests/boundaries.test.ts tests/server/runtime-agnostic.test.ts`
  Expected: FAIL.

- [ ] **Step 3 — Implement atomic filesystem storage & Host Entry Point.**

  - `src/chat/fs/file-attachment-store.ts`: `FileAttachmentStoreOptions { directory: string; now?: () => number }`, `fileAttachmentStore(options): ChatAttachmentStore`.
  - Container format: 8-byte ASCII `PELENAT1` + 4-byte BE uint32 metadata length (<= 4096) + UTF-8 JSON `{ id, name, mimeType, size, createdAt, principalSha256 }` + exact raw payload bytes.
  - Write via exclusive temp file (`O_CREAT | O_EXCL | O_WRONLY`, mode `0600`) in resolved root (mkdir mode `0700`), write full buffer, sync/close, atomic `link(tmp, final)` (retrying `EEXIST` with fresh ID), `unlink(tmp)` in `finally` (never deleting published final file if tmp unlink fails).
  - Read/stat/delete: validate ID, open with `O_NOFOLLOW` where available, `fstat` regular file check, read & validate header + 4 KiB-bounded metadata + `timingSafeEqual` on SHA-256 principal digest + exact file size `=== 12 + metaLen + meta.size`; stream only payload slice from verified handle; close handle in all paths.
  - `src/chat/fs/index.ts`: `@packageDocumentation` naming Host Capability `fs`, export `fileAttachmentStore` and `type FileAttachmentStoreOptions` with compiling `@example`.
  - Add `./chat/fs` to `scripts/lib/entry-points.mjs` (immediately after `./chat/server`), `package.json#exports`, exclude `src/chat/fs/**` from `tsconfig.web.json`, add `chat/fs` to `tests/boundaries.test.ts` (`PEERS_ALLOWED: []`, `INTERNAL_ALLOWED: ["chat", "chat/server", "chat/fs"]`).

- [ ] **Step 4 — Verify.**

  Run: `npm run build && npx vitest run tests/chat/fs/file-attachment-store.test.ts tests/chat/server/attachment-store.test.ts tests/boundaries.test.ts tests/server/runtime-agnostic.test.ts && npm run typecheck`
  Expected: PASS.

- [ ] **Step 5 — Commit.**

  ```bash
  git add src/chat/fs/index.ts src/chat/fs/file-attachment-store.ts package.json tsconfig.web.json scripts/lib/entry-points.mjs tests/chat/fs/file-attachment-store.test.ts tests/boundaries.test.ts tests/server/runtime-agnostic.test.ts
  git commit -m "feat(chat): publish atomic filesystem attachment store as a host entry point"
  ```

---

## Task 3 — AI multimodal transports and safe capability errors

**Dependencies:** None.
**Worker:** `implementer`.
**Glossary and seams:** Chat Attachment, AI Transport, Model, Route, Router. Preserve `ContentPart` / `BinarySource` unions and `src/ai` boundaries.

**Create:** `tests/ai/multimodal-attachments.test.ts`.
**Modify:** `src/ai/types.ts`, `src/ai/transports/openai-chat.ts`, `src/chat/server/error-map.ts`, `tests/chat/server/error-map.test.ts`.
**Test:** `tests/ai/multimodal-attachments.test.ts`, `tests/chat/server/error-map.test.ts`.

- [ ] **Step 1 — Write failing transport and error-mapping tests.**

  - OpenAI Chat: base64 `audio/wav` -> `{ type: "input_audio", input_audio: { data, format: "wav" } }`; base64 `audio/mpeg` -> `format: "mp3"`; mixed text + image + audio + PDF preserve order; `audio/ogg`, `audio/webm`, URL-only audio, and `video/mp4`/`video/webm` throw marked non-response-format `PelenError("unsupported_capability", { route })` without issuing a fetch and without triggering structured-output downgrade; Router fallback preserves media parts intact.
  - Anthropic Messages: image & PDF preserved; audio & video throw marked `unsupported_capability`.
  - `toChatError`: direct `PelenError("unsupported_capability")` and `RoutesExhaustedError` where `attempts.length > 0` and every attempt failed with `unsupported_capability` return `{ code: "bad_request", message: "The selected model cannot process this attachment format. Choose a compatible model or start a message without it.", retryable: false }`; mixed failures / auth / rate-limit keep existing sanitization.

- [ ] **Step 2 — Run red tests.**

  Run: `npx vitest run tests/ai/multimodal-attachments.test.ts tests/chat/server/error-map.test.ts`
  Expected: FAIL.

- [ ] **Step 3 — Implement provider-local conversion and error mapping.**

  - `src/ai/types.ts`: add optional `audioInput?: boolean` and `videoInput?: boolean` to `ModelCapabilities` with TSDoc.
  - `src/ai/transports/openai-chat.ts`: in `toUserContentPart` `case "file"`, normalize `part.mediaType`: map base64 `audio/wav` / `audio/mpeg` to `input_audio`; reject other `audio/*` and all `video/*` (and URL-only audio) with `markNonResponseFormatCapabilityError(new PelenError("unsupported_capability", { route }))`; keep existing non-media file behavior intact.
  - `src/chat/server/error-map.ts`: add fixed client-safe unsupported-attachment message for direct `unsupported_capability` and all-capability `RoutesExhaustedError`.

- [ ] **Step 4 — Verify.**

  Run: `npx vitest run tests/ai/multimodal-attachments.test.ts tests/chat/server/error-map.test.ts && npm run typecheck`
  Expected: PASS.

- [ ] **Step 5 — Commit.**

  ```bash
  git add src/ai/types.ts src/ai/transports/openai-chat.ts src/chat/server/error-map.ts tests/ai/multimodal-attachments.test.ts tests/chat/server/error-map.test.ts
  git commit -m "feat(ai): support OpenAI audio input and sanitize media capability failures"
  ```

---

## Task 4 — Attachment service and turn-time hydration

**Dependencies:** Tasks 1 and 3.
**Worker:** `implementer-deep`.
**Glossary and seams:** Chat Attachment Reference, Stored Chat Attachment, Attachment Hydration, Attachment Hydration Budget, Chat Session Store, Chat Engine, Tool Loop.

**Create:** `src/chat/server/attachments.ts`, `src/chat/server/attachment-hydration.ts`, `tests/chat/server/attachment-hydration.test.ts`.
**Modify:** `src/chat/server/index.ts`, `src/chat/server/chat-engine.ts`, `src/chat/server/router-adapter.ts`, `src/chat/server/handler.ts`.
**Test:** `tests/chat/server/attachment-hydration.test.ts`.

- [ ] **Step 1 — Write failing engine and hydration tests.**

  Using instrumented `ChatAttachmentStore` and `ChatSessionStore`:
  - Disabled attachments preserve metadata-only `[Attachments: ...]` text summaries.
  - Enabled attachments without explicit `store` allocate one `memoryAttachmentStore()` per engine.
  - Limit validation rejects non-positive/float/unsafe ints, `maxFileBytes > maxMessageBytes`, `maxMessageBytes > maxHydrationBytes`, `maxAttachmentsPerMessage > 32`, empty/widened MIME allowlist, invalid `basePath`.
  - Invalid managed IDs, duplicate IDs in one message, forged `name`/`mimeType`/`size`, unsafe URLs, and mismatched canonical URLs fail (`400`, `bad_request`) before session creation or mutation.
  - Missing and foreign attachments yield identical `404` setup error with safe message `"This attachment is unavailable. It may have been removed or expired."` before session creation or mutation.
  - Input guardrail rejection performs zero attachment reads.
  - New messages, attachment-only messages (no empty text part), regenerated turns, and deduplicated `clientMessageId` resends hydrate the exact effective history.
  - Legacy non-managed references in historical messages stay text summaries; newly submitted unmanaged references fail on enabled engines.
  - Every managed occurrence counts toward `maxHydrationAttachments` and `maxHydrationBytes`; repeated IDs across turns are read once; budget overflow opens zero streams.
  - Sequential reads enforce max concurrency 1; custom-store short/oversized/corrupt/disappeared/signature-mismatched streams fail before mutation.
  - Abort during hydration cancels active reader, releases session lock, and allows subsequent turns.
  - Multiple Tool Loop steps receive the exact same `attachmentParts` map without re-reading storage; persisted rows and SSE events never contain raw bytes.

- [ ] **Step 2 — Run red tests.**

  Run: `npx vitest run tests/chat/server/attachment-hydration.test.ts`
  Expected: FAIL.

- [ ] **Step 3 — Implement attachment service, hydration, and engine/router wiring.**

  - `src/chat/server/attachments.ts`: export `ChatAttachmentLimits`, `ChatAttachmentOptions<Ctx>`, internal `ResolvedChatAttachmentService<Ctx>`, `resolveChatAttachmentService`, canonical ref builder, `AttachmentSetupError` (avoiding circular imports with `chat-engine.ts`).
  - `src/chat/server/attachment-hydration.ts`: `hydrateAttachments(service, ctx, history, incoming, signal)` implementing metadata-first planning, occurrence counting, sequential unique bounded reads + signature re-check + chunked base64 encoding -> immutable `ReadonlyMap<string, ContentPart>`.
  - `src/chat/server/chat-engine.ts`: add `attachments?: ChatAttachmentOptions<Ctx>` to `CreateChatEngineOptions<Ctx>`, expose internal `attachments` service on `chatEngineControls(engine)`, defer new-session creation until after `hydrateAttachments` succeeds, validate/hydrate inside `prepareTurn` before any `create`/`truncate`/`append`, release locks/listeners on every failure, wrap `streamAdapter` once per turn with `attachmentParts`.
  - `src/chat/server/router-adapter.ts`: add `attachmentParts?: ReadonlyMap<string, ContentPart>` to `RouterStreamInput`; update `toMessages(stored, system, attachmentParts)` to emit multimodal `ContentPart[]` for user messages with hydrated parts (omitting empty text for attachment-only messages).
  - `src/chat/server/handler.ts`: forward `attachments` in router-mode `CreateChatHandlerOptions`, tighten `size` validation to finite non-negative integer, preserve exact URL check for managed refs.
  - Export `ChatAttachmentLimits`, `ChatAttachmentOptions` in `src/chat/server/index.ts` with TSDoc.

- [ ] **Step 4 — Verify.**

  Run: `npx vitest run tests/chat/server/attachment-hydration.test.ts tests/chat/server/attachment-store.test.ts && npx vitest run tests/chat/server && npm run typecheck`
  Expected: PASS.

- [ ] **Step 5 — Commit.**

  ```bash
  git add src/chat/server/attachments.ts src/chat/server/attachment-hydration.ts src/chat/server/index.ts src/chat/server/chat-engine.ts src/chat/server/router-adapter.ts src/chat/server/handler.ts tests/chat/server/attachment-hydration.test.ts
  git commit -m "feat(chat): hydrate authorized attachments before session mutation"
  ```

---

## Task 5 — Standalone `createChatAttachmentsHandler` and Pelen Server `chatFeature` mounting

**Dependencies:** Task 4.
**Worker:** `implementer-deep`.
**Glossary and seams:** Chat Attachment, Chat Attachment Reference, Origin Guard, Pelen Server, Chat Engine, Pelen Feature. Keep `src/server` leaf-only and `src/chat/server` free of `src/server` imports.

**Create:** `src/chat/server/origin-guard.ts`, `src/chat/server/attachment-range.ts`, `src/chat/server/attachments-handler.ts`, `tests/chat/server/attachments-handler.test.ts`, `tests/server/chat-attachments.test.ts`.
**Modify:** `src/chat/server/index.ts`, `src/server/origin-guard.ts`, `src/server/features/chat.ts`.
**Test:** `tests/chat/server/attachments-handler.test.ts`, `tests/server/chat-attachments.test.ts`.

- [ ] **Step 1 — Write failing HTTP and server hardening tests.**

  - Standalone & Pelen Server construction errors: disabled engine, missing `authorize`, invalid `allowedOrigins`, mismatched engine `basePath` vs mounted `${basePath}/chat/attachments`.
  - Method check (`405` + `Allow`), Origin Guard on `POST`/`DELETE` (`403` `unauthorized` before auth/body read), `authorize` (`401` on `null`/`undefined`, forwarded `Response` with `cache-control: no-store`), single-principal open server support.
  - All 10 valid MIME fixtures -> `201 Created`, `Location`, `Cache-Control: private, no-store`, canonical JSON `ChatAttachmentRef`.
  - Disallowed MIME, spoofed container, SVG, HTML, non-identity `Content-Encoding` -> `415`.
  - Bad/oversized `X-Pelen-Filename`, zero-byte body -> `400`.
  - Invalid/oversized/mismatched `Content-Length`, streamed over-limit body -> `413` with immediate reader cancellation and zero storage writes.
  - `ChatAttachmentCapacityError` -> `503` `{ error: { code: "unavailable", message: "Attachment storage is temporarily full. Please try again later.", retryable: true } }`.
  - `GET` / `HEAD` security headers (`Content-Type`, `Content-Length`, `Content-Disposition: attachment; filename="attachment.<ext>"; filename*=UTF-8''...`, `X-Content-Type-Options: nosniff`, `Cache-Control: private, no-store`, `Content-Security-Policy: default-src 'none'; sandbox`, `Cross-Origin-Resource-Policy: same-origin`, `Accept-Ranges: bytes`).
  - `HEAD` performs zero `read()` calls and returns empty body; `DELETE` returns `204`; missing/deleted/foreign returns identical `404` `not_found`.
  - Single `Range` (`bytes=start-end`, `bytes=start-`, `bytes=-suffix`) -> `206` + `Content-Range`; malformed/multiple/reversed/unsatisfiable -> `416` + `Content-Range: bytes */<size>`.
  - Aborted download cancels underlying stream reader; `sessions: false` still mounts attachment routes; router-mode custom `basePath` derives canonical URLs; `POST /chat` retains JSON-only & 1 MiB cap.

- [ ] **Step 2 — Run red tests.**

  Run: `npx vitest run tests/chat/server/attachments-handler.test.ts tests/server/chat-attachments.test.ts`
  Expected: FAIL.

- [ ] **Step 3 — Implement shared Origin Guard leaf, Range helper, standalone handler, and `chatFeature` mounting.**

  - `src/chat/server/origin-guard.ts`: extract shared Web-standard origin guard predicate & normalization; update `src/server/origin-guard.ts` to delegate to it without changing any public export or signature.
  - `src/chat/server/attachment-range.ts`: single-byte-range parser & bounded stream slicer cancelling upstream immediately after the requested end byte.
  - `src/chat/server/attachments-handler.ts`: internal authorized request dispatcher (`handleAuthorizedAttachmentRequest`) + public `createChatAttachmentsHandler` (with `CreateChatAttachmentsHandlerOptions`, `ChatAttachmentsHandler`) applying route/method, Origin Guard, and `authorize`.
  - `src/server/features/chat.ts`: mount `POST /chat/attachments` (`contentTypes`: resolved allowlist, `maxBodyBytes`: resolved `maxFileBytes`), `GET /chat/attachments/:id`, `HEAD /chat/attachments/:id`, `DELETE /chat/attachments/:id` under `feature: "chat"` whenever attachments are enabled (importing only leaf modules of `src/chat/server/`). In router mode, default `basePath` to `${env.basePath}/chat/attachments`; in engine mode, fail fast if engine's configured `basePath` does not match `${env.basePath}/chat/attachments`.
  - Export `createChatAttachmentsHandler`, `CreateChatAttachmentsHandlerOptions`, `ChatAttachmentsHandler` from `src/chat/server/index.ts` with TSDoc.

- [ ] **Step 4 — Verify.**

  Run: `npm run build && npx vitest run tests/chat/server/attachments-handler.test.ts tests/server/chat-attachments.test.ts && npx vitest run tests/server tests/boundaries.test.ts && npm run typecheck`
  Expected: PASS.

- [ ] **Step 5 — Commit.**

  ```bash
  git add src/chat/server/origin-guard.ts src/chat/server/attachment-range.ts src/chat/server/attachments-handler.ts src/chat/server/index.ts src/server/origin-guard.ts src/server/features/chat.ts tests/chat/server/attachments-handler.test.ts tests/server/chat-attachments.test.ts
  git commit -m "feat(server): mount authenticated attachment uploads and ranged retrieval"
  ```

---

## Task 6 — Reference-only RPC integration

**Dependencies:** Task 5.
**Worker:** `implementer`.
**Glossary and seams:** Chat Attachment Reference, Chat Engine, Chat Session Store, RPC Router. Preserve Fetch-only binary boundary.

**Create:** `tests/rpc/chat-attachments.test.ts`.
**Modify:** `src/rpc/schemas.ts`, `src/rpc/server/routers/chat.ts`.
**Test:** `tests/rpc/chat-attachments.test.ts`.

- [ ] **Step 1 — Write failing schema and shared-engine integration tests.**

  - `ChatAttachmentRefSchema`, `ChatRequestSchema`, `StoredChatMessageSchema` accept 0 and positive integers for `size`, reject negative, fractional, infinite, NaN; `MAX_ATTACHMENTS = 32` preserved.
  - Shared-engine end-to-end test: upload via `createChatAttachmentsHandler`, submit ref via `createChatTrpcRouter({ engine })`, verify hydrated media reaches adapter, persisted session has canonical refs (zero bytes), reload & regenerate rehydrate, foreign principal fails with `NOT_FOUND`, forged metadata fails with `BAD_REQUEST`, safe messages survive translation.

- [ ] **Step 2 — Run red tests.**

  Run: `npx vitest run tests/rpc/chat-attachments.test.ts`
  Expected: FAIL (fractional `size` currently passes).

- [ ] **Step 3 — Tighten schema & document shared-engine attachment usage.**

  - `src/rpc/schemas.ts`: change `ChatAttachmentRefSchema.size` to `z.number().finite().int().nonnegative()`.
  - `src/rpc/server/routers/chat.ts`: verify `mapChatEngineError` preserves safe messages for attachment 400/404 errors and add TSDoc explaining shared-engine attachment upload/hydration with a compiling `@example`.

- [ ] **Step 4 — Verify.**

  Run: `npx vitest run tests/rpc/chat-attachments.test.ts && npx vitest run tests/rpc && npm run typecheck`
  Expected: PASS.

- [ ] **Step 5 — Commit.**

  ```bash
  git add src/rpc/schemas.ts src/rpc/server/routers/chat.ts tests/rpc/chat-attachments.test.ts
  git commit -m "feat(rpc): validate attachment references and exercise shared-engine hydration"
  ```

---

## Task 7 — Isomorphic upload/delete client helpers & Endpoint Helpers

**Dependencies:** Task 1.
**Worker:** `implementer`.
**Glossary and seams:** Chat Attachment Reference, API Base, Endpoint Helpers, Web-standard Core. Keep `src/chat` zero-import (no AI/server/Node/external imports).

**Create:** `src/chat/attachments.ts`, `tests/chat/upload-attachment.test.ts`.
**Modify:** `src/chat/index.ts`, `src/chat/endpoints.ts`, `src/chat/protocol.ts`, `tests/chat/endpoints.test.ts`.
**Test:** `tests/chat/upload-attachment.test.ts`, `tests/chat/endpoints.test.ts`.

- [ ] **Step 1 — Write failing client tests.**

  - `chatEndpoints` returns `{ chat, sessions, aiSettings, attachments }` across default, root, nested, trailing-slash, and absolute API bases.
  - `uploadChatAttachment(file, opts)`: sends raw `File` body, normalized MIME in `Content-Type`, single `encodeURIComponent(file.name)` in `X-Pelen-Filename`, `credentials: "same-origin"` default, `url` overriding `apiBase`, forwards `headers` and `signal`; validates `201` JSON (`id`, `name`, `mimeType`, `size`, canonical `url` matching collection path + id, rejecting `blob:`/`data:`/foreign-origin URLs); maps server `{ error: { code, message, retryable } }` into `ChatAttachmentUploadError` without leaking non-JSON bodies; propagates `AbortError` natively.
  - `deleteChatAttachment(id, opts)`: validates managed ID, issues `DELETE <collection>/<id>`, accepts `204`, handles error envelopes and aborts cleanly.

- [ ] **Step 2 — Run red tests.**

  Run: `npx vitest run tests/chat/upload-attachment.test.ts tests/chat/endpoints.test.ts`
  Expected: FAIL.

- [ ] **Step 3 — Implement dependency-free client helpers.**

  - `src/chat/endpoints.ts`: add `attachments: string` to `ChatEndpoints` (`joinApiBase(apiBase, "/chat/attachments")`).
  - `src/chat/attachments.ts`: export `UploadChatAttachmentOptions` (`url?`, `apiBase?`, `fetch?`, `headers?`, `credentials?`, `signal?`), `DeleteChatAttachmentOptions`, `ChatAttachmentUploadError` (`status`, `code`, `retryable`), `uploadChatAttachment`, `deleteChatAttachment` with full TSDoc & `@example`.
  - `src/chat/index.ts`: re-export `uploadChatAttachment`, `deleteChatAttachment`, `ChatAttachmentUploadError`, `ALLOWED_ATTACHMENT_MIME_TYPES`, `DEFAULT_ATTACHMENT_ACCEPT`, and option types.
  - `src/chat/protocol.ts`: update `ChatAttachmentRef` TSDoc clarifying server-issued managed IDs vs legacy metadata-only refs.
  - Update `tests/chat/endpoints.test.ts` expectations.

- [ ] **Step 4 — Verify.**

  Run: `npx vitest run tests/chat/upload-attachment.test.ts tests/chat/endpoints.test.ts && npm run typecheck`
  Expected: PASS.

- [ ] **Step 5 — Commit.**

  ```bash
  git add src/chat/attachments.ts src/chat/index.ts src/chat/endpoints.ts src/chat/protocol.ts tests/chat/upload-attachment.test.ts tests/chat/endpoints.test.ts
  git commit -m "feat(chat): add validated binary attachment client helpers"
  ```

---

## Task 8 — Managed SolidJS upload controller (`createPelenChat`)

**Dependencies:** Task 7.
**Worker:** `implementer-deep`.
**Glossary and seams:** Chat Attachment, Chat Attachment Reference, Chat Transport, Chat Session. Keep `src/ui` limited to client areas and UI peers.

**Create:** `src/ui/chat/chat-uploads.ts`, `tests/ui/chat-uploads.test.tsx`.
**Modify:** `src/ui/chat/create-pelen-chat.ts`, `src/ui/chat/attachment-strip.tsx`, `src/ui/index.ts`.
**Test:** `tests/ui/chat-uploads.test.tsx`.

- [ ] **Step 1 — Write failing reactive controller tests.**

  Using Solid `createRoot`, deferred fetch mocks, and `URL.createObjectURL`/`revokeObjectURL` spies:
  - `uploads` is `undefined` by default.
  - `uploads: true` resolves `apiBase` from options / API provider / `"/api"` independently of custom `transport`.
  - Default concurrency 2, FIFO queueing; pre-validates MIME, non-empty size, `maxFileBytes`, `maxAttachmentsPerMessage`, `maxMessageBytes` (invalid candidates appear as removable error chips without starting network requests).
  - Custom `upload` (with `onProgress`) and `remove` overrides work when supplied.
  - Mixed ready/queued/uploading/error queue makes `canSend()` false and blocks direct `send()`.
  - Removing queued item skips upload; removing active item aborts request and revokes preview; removing ready unsent item triggers best-effort delete; `retry(id)` uses fresh `AbortController` and generation token.
  - Stale completion after remove/retry/reset/loadSession cannot overwrite state and best-effort deletes orphaned uploaded asset.
  - Successful `send` snapshots canonical `ref`s (no `blob:` preview URLs in messages/requests), clears queue, revokes previews, does NOT delete submitted server assets; `send(text, [])` keeps draft attachments intact for text-only follow-ups.
  - `reset`, `loadSession`, and `onCleanup` abort active uploads, discard queue, and revoke previews exactly once.

- [ ] **Step 2 — Run red tests.**

  Run: `npx vitest run tests/ui/chat-uploads.test.tsx`
  Expected: FAIL.

- [ ] **Step 3 — Implement reactive queue and `createPelenChat` integration.**

  - `src/ui/chat/chat-uploads.ts`: internal queue controller implementing `ChatUploadOptions` (`url?`, `apiBase?`, `fetch?`, `headers?`, `credentials?`, `concurrency?`, `maxFileBytes?`, `maxAttachmentsPerMessage?`, `maxMessageBytes?`, `allowedMimeTypes?`, `upload?`, `remove?`) and `ChatUploads` (`attachments`, `canSend`, `accept`, `add`, `remove`, `retry`, `clear`, `readyRefs`) plus internal `consume()` / `discard()`.
  - `src/ui/chat/attachment-strip.tsx`: extend `ComposerAttachment` with optional `ref?: ChatAttachmentRef`, `progress?: number`, `error?: string`.
  - `src/ui/chat/create-pelen-chat.ts`: add `uploads?: true | ChatUploadOptions` to `CreatePelenChatOptions`, `uploads?: ChatUploads` to `PelenChat`, wire send guard/snapshot/consume and reset/loadSession/onCleanup discard.
  - `src/ui/index.ts`: export `type ChatUploadOptions`, `type ChatUploads`.

- [ ] **Step 4 — Verify.**

  Run: `npx vitest run tests/ui/chat-uploads.test.tsx && npm run typecheck`
  Expected: PASS.

- [ ] **Step 5 — Commit.**

  ```bash
  git add src/ui/chat/chat-uploads.ts src/ui/chat/create-pelen-chat.ts src/ui/chat/attachment-strip.tsx src/ui/index.ts tests/ui/chat-uploads.test.tsx
  git commit -m "feat(ui): manage attachment uploads and draft lifecycle in createPelenChat"
  ```

---

## Task 9 — Composer integration and resilient media rendering

**Dependencies:** Task 8.
**Worker:** `implementer`.
**Glossary and seams:** Chat Attachment Reference, Chat Composer, Chat Message, Chat Session. Preserve externally controlled composers and text-only renderer follow-ups.

**Create:** `tests/ui/chat-attachment-components.test.tsx`.
**Modify:** `src/ui/chat/chat-panel.tsx`, `src/ui/chat/chat-composer.tsx`, `src/ui/chat/attachment-strip.tsx`, `src/ui/chat/chat-media.tsx`, `src/ui/media/audio-player.tsx`, `src/ui/media/video-player.tsx`.
**Test:** `tests/ui/chat-attachment-components.test.tsx`.

- [ ] **Step 1 — Write failing Solid/jsdom component tests.**

  - `ChatPanel` auto-binds `chat.uploads` (`allowAttachments`, `accept`, `attachments`, `onAttach`, `onRemoveAttachment`, `onRetryAttachment`) when caller omits external attachment props; external attachment props take precedence when supplied.
  - Enter key, send button, and suggestion chips block while any attachment is queued/uploading/error; text input, remove, and retry stay interactive; attachment-only send works when all ready; canonical `att.ref` wins over local chip id/previewUrl; renderer follow-ups stay text-only and preserve pending attachments.
  - `AttachmentStrip`: indeterminate spinner vs fractional progress bar with accessible label; readable error text; `Retry <name>` and `Remove <name>` buttons.
  - `ChatMessage` / `UserAttachmentList`: image thumbnail + lightbox, `AudioPlayer`, `VideoPlayer`; native `error` events on image/audio/video replace the failed item with an accessible `Attachment unavailable` chip showing filename and exclude failed images from the lightbox index list without breaking remaining images; unsafe URLs rejected.

- [ ] **Step 2 — Run red tests.**

  Run: `npx vitest run tests/ui/chat-attachment-components.test.tsx`
  Expected: FAIL.

- [ ] **Step 3 — Bind managed uploads and resilient media error fallbacks.**

  - `src/ui/media/audio-player.tsx` & `src/ui/media/video-player.tsx`: add optional `onError?: () => void` prop forwarding native `<audio>`/`<video>` `onError`.
  - `src/ui/chat/attachment-strip.tsx`: add `onRetry?: (id: string) => void` to `AttachmentStripProps`; render fractional progress (clamped `[0, 1]`) or spinner, error text, accessible retry/remove buttons.
  - `src/ui/chat/chat-composer.tsx`: add `onRetryAttachment?: (id: string) => void`, tighten `canSend` so any `queued`/`uploading`/`error` attachment blocks Enter and send button.
  - `src/ui/chat/chat-panel.tsx`: auto-bind `chat.uploads` when external attachment props are omitted, prefer `att.ref` in `readyAttachmentRefs()`, gate suggestions on readiness, route default renderer follow-ups via `chat.send(content, [])`.
  - `src/ui/chat/chat-media.tsx`: track load failures per `(id, url)` in `UserAttachmentList` (resetting when URL changes), remove failed images from lightbox entries, render `Attachment unavailable` fallback chip.

- [ ] **Step 4 — Verify.**

  Run: `npx vitest run tests/ui/chat-attachment-components.test.tsx tests/ui/chat-uploads.test.tsx && npx vitest run tests/ui && npm run typecheck`
  Expected: PASS.

- [ ] **Step 5 — Commit.**

  ```bash
  git add src/ui/chat/chat-panel.tsx src/ui/chat/chat-composer.tsx src/ui/chat/attachment-strip.tsx src/ui/chat/chat-media.tsx src/ui/media/audio-player.tsx src/ui/media/video-player.tsx tests/ui/chat-attachment-components.test.tsx
  git commit -m "feat(ui): bind managed uploads and render resilient chat media"
  ```

---

## Task 10 — Full-stack `demo/` integration

**Dependencies:** Tasks 5, 6, and 9.
**Worker:** `implementer-deep`.
**Glossary and seams:** Chat Attachment, Chat Attachment Store, Attachment Hydration, Chat Engine, Chat Session. All demo imports MUST use public `@pelen/kit/*` specifiers.

**Modify:** `demo/server/app.ts`, `demo/server/agent.ts`, `demo/client/chat-context.tsx`, `demo/client/attachments.ts`, `demo/tests/attachments.test.ts` (and `demo/tests/chat-context.test.ts` / `demo/tests/ui-regressions.test.ts` if they referenced removed `bindSession`/`revokeSession` helpers).
**Test:** `demo/tests/attachments.test.ts`, `demo/tests/`.

- [ ] **Step 1 — Write failing end-to-end demo tests.**

  - Upload image, WAV audio, and MP4 video against `createApp({})` -> canonical managed IDs & URLs; fetch returns original bytes with security headers.
  - SSE and tRPC sends share the same attachment-enabled engine; mock mode deterministically reports received hydrated part types, MIME types, and decoded byte lengths; reload restores canonical refs without `blob:` URLs; regenerate rehydrates cleanly; live fallback forwards full `RouterStreamInput` including `attachmentParts`.
  - Session delete preserves shared attachment; attachment delete yields 404 on fetch and safe error on subsequent turn.
  - Voice recorder files enter `controller.uploads.add([file])`; client `chat-context` uses `uploads: true` without local blob retention.

- [ ] **Step 2 — Run red tests.**

  Run: `npm run build && (cd demo && npx vitest run tests/attachments.test.ts)`
  Expected: FAIL.

- [ ] **Step 3 — Wire shared engine and managed client in `demo/`.**

  - `demo/server/app.ts`: attach `attachments: { principal: () => "local-demo", store: memoryAttachmentStore() }` to shared `ChatEngine` (commenting that fixed principal is local-demo only); pass `detected.mode` to `createDemoCardStreamAdapter`.
  - `demo/server/agent.ts`: update `createDemoCardStreamAdapter(fallback, mode = "live")`: preserve card triggers and live `fallback(options)` forwarding; in mock mode, when latest user message has hydrated parts in `options.attachmentParts`, emit deterministic acknowledgement listing each part's `type`, `mediaType`, and decoded base64 byte count.
  - `demo/client/chat-context.tsx` & `demo/client/attachments.ts`: enable `createPelenChat({ ..., uploads: true })`, reduce `demo/client/attachments.ts` to `voiceAttachmentFile(blob, now?)`, remove manual blob map / `bindSession` / `revokeSession` bookkeeping while preserving draft, voice, renderer follow-ups, and session refresh. Update any stale demo unit tests referencing removed blob helpers.

- [ ] **Step 4 — Verify.**

  Run: `npm run build && (cd demo && npm run typecheck && npm run test)`
  Expected: PASS.

- [ ] **Step 5 — Commit.**

  ```bash
  git add demo/server/app.ts demo/server/agent.ts demo/client/chat-context.tsx demo/client/attachments.ts demo/tests/
  git commit -m "feat(demo): demonstrate shared attachment uploads and multimodal replay"
  ```

---

## Task 11 — Public API, packaged runtime consumers, docs, skills & site sync

**Dependencies:** Tasks 2–10.
**Worker:** `implementer-deep`.
**Glossary and seams:** Entry Point, Host Entry Point, Web-standard Core, Chat Attachment, Chat Attachment Reference, Chat Attachment Store, Stored Chat Attachment, Attachment Hydration, Attachment Hydration Budget, File Attachment Store.

**Modify:** `tests/public-api.test.ts`, `tests/__snapshots__/public-api.test.ts.snap`, `scripts/verify-package.mjs`, `scripts/consumers/runtime-smoke.mjs`, `scripts/consumers/bun-consumer.mjs`, `scripts/consumers/deno-consumer.ts`, `scripts/lib/runtime-consumers.mjs`, `AGENTS.md`, `README.md`, `skills/pelen/SKILL.md`, `skills/pelen-chat/SKILL.md`, `skills/pelen-ui/SKILL.md`, `src/skills/data.ts`, `site/content/chat.md`, `site/content/server.md`, `site/content/components.md`, `site/content/components.json`, `site/content/rpc.md`, `site/content/runtimes.md`, `site/content/index.md`.
**Test:** `tests/public-api.test.ts`, `tests/boundaries.test.ts`, `tests/server/runtime-agnostic.test.ts`, `tests/docs/`, `npm run docs:coverage`, `npm run docs:check`, `npm run verify:package`, `npm run site:build`.

- [ ] **Step 1 — Write failing public API and consumer checks.**

  - Extend `tests/public-api.test.ts` to import `@pelen/kit/chat/fs` (`fileAttachmentStore`), assert new runtime exports across `@pelen/kit/chat`, `@pelen/kit/chat/server`, `@pelen/kit/chat/fs`, and add type assertions for all new interfaces/types.
  - Update `scripts/verify-package.mjs` for the 4 `dist/chat/fs/*` artifacts and 19 Entry Points (15 web + 4 host).

- [ ] **Step 2 — Run red checks.**

  Run: `npm run build && npx vitest run tests/public-api.test.ts && npm run docs:check`
  Expected: FAIL from stale snapshot & out-of-sync docs/entry-point counts.

- [ ] **Step 3 — Synchronize runtime consumers, docs, skills, site, and snapshot.**

  - `scripts/consumers/runtime-smoke.mjs`: add Web-standard `memoryAttachmentStore` + engine hydration round-trip smoke (no `node:*`).
  - `scripts/verify-package.mjs`, `scripts/consumers/bun-consumer.mjs`, `scripts/lib/runtime-consumers.mjs`, `scripts/consumers/deno-consumer.ts`: exercise `fileAttachmentStore` in Node/Bun temp dir and Deno read-only pre-created fixture (`--deny-write` preserved).
  - Update `AGENTS.md`, `README.md`, `skills/pelen/SKILL.md`, `skills/pelen-chat/SKILL.md`, `skills/pelen-ui/SKILL.md`, `site/content/{chat,server,components,rpc,runtimes,index}.md`, `site/content/components.json` with 19 Entry Points (15 web + 4 host), attachment seam, limits, security model, provider behavior, and compiling examples using only `KNOWN_MODELS` IDs.
  - Run `npm run skills:write`, `npm run build`, and `npx vitest run tests/public-api.test.ts -u` (inspecting snapshot diff carefully to ensure zero private symbols leaked).

- [ ] **Step 4 — Complete verification gates.**

  Run:
  ```bash
  npm run typecheck
  npm run lint
  npm run build
  npm run test
  npm run docs:coverage
  npm run docs:check
  npm run verify:package
  npm run site:build
  (cd demo && npm run typecheck && npm run test)
  git diff --check
  ```
  Expected: ALL PASS.

- [ ] **Step 5 — Commit.**

  ```bash
  git add tests/public-api.test.ts tests/__snapshots__/public-api.test.ts.snap scripts/ AGENTS.md README.md skills/ src/skills/data.ts site/content/
  git commit -m "docs(chat): publish attachment guidance and verify packaged multimodal runtimes"
  ```
