# Design Spec: Database-Agnostic Chat Asset Uploads & Multimodal Pipeline

- **Date:** 2026-12-13
- **Branch:** `feat/chat-attachments-multimodal`
- **Status:** `auto-approve: true` ("full auto / full approval mode")
- **Risk tier:** `T3` (escalated from `T2` at Phase 1 intake: new HTTP upload/fetch routes with principal authorization, Origin Guard CSRF boundary, and new Host Entry Point)
- **ADR:** [ADR-0023](../adr/0023-chat-attachment-store-and-multimodal-hydration.md)

## Overview

Add full-stack, opt-in, principal-scoped support for uploading and using media assets (images, audio, and video) in `@pelen/kit` chat, following 12-Factor App and database-agnostic principles. Attachment bytes stay out of Chat Sessions, Chat Events, and tRPC payloads behind an injected `ChatAttachmentStore` seam, with a Web-standard `memoryAttachmentStore` in `@pelen/kit/chat/server` and a filesystem `fileAttachmentStore` in the new `@pelen/kit/chat/fs` Host Entry Point (ADR-0015). Uploaded `ChatAttachmentRef`s persist in any existing `ChatSessionStore`, hydrate into multimodal `@pelen/kit/ai` `ContentPart`s (`BinarySource`) at the start of every turn (including reloads and regenerations), and wire end-to-end through `chatFeature`, standalone Fetch handlers, `chatEndpoints`, `uploadChatAttachment`, `createPelenChat`, `ChatPanel`, `ChatComposer`, `AttachmentStrip`, `ChatMessage`, and `demo/`.

## Assumptions

Derived from the request under `auto-approve: true`:

1. Attachment storage and multimodal hydration are strictly opt-in via `attachments` configuration; existing applications retain metadata-only attachment behavior until they configure a store.
2. Attachments are owned by a principal (`principal: (ctx: Ctx) => string`) rather than a single session. An attachment may be uploaded before a session exists and referenced across multiple messages or sessions belonging to the same principal.
3. The host authenticates the principal via `authorize` (Pelen Server / standalone Fetch handler) or trusted tRPC context (`resolveServiceContext(ctx)`). Local single-principal demos can supply an explicit fixed principal resolver (`() => "local-demo"`).
4. Binary upload/fetch/delete use Fetch HTTP routes (one raw binary `POST` per file); chat message submission continues to carry JSON `ChatAttachmentRef`s over SSE or tRPC.
5. Initial built-in MIME allowlist: `image/jpeg`, `image/png`, `image/gif`, `image/webp`, `audio/mpeg`, `audio/wav`, `audio/ogg`, `audio/webm`, `video/mp4`, `video/webm`. Hosts may narrow this list, never widen it to unsafe scriptable types (e.g., SVG/HTML).
6. Default limits: `maxFileBytes = 10 MiB`, `maxAttachmentsPerMessage = 4`, `maxMessageBytes = 20 MiB`, `maxHydrationBytes = 32 MiB`, `maxHydrationAttachments = 16`, memory store `maxBytes = 64 MiB`, `maxEntries = 256`.
7. Upload acceptance and model capability are decoupled: a model/provider that does not support a given attachment MIME (e.g., Anthropic for audio/video, OpenAI Chat for video or Ogg/WebM audio) fails cleanly with a client-safe `bad_request` message rather than silently stripping media or leaking raw upstream errors.
8. Out of scope: server-side transcoding, video frame extraction, presigned S3/GCS/R2 URL protocols, public unauthenticated asset URLs, or ORM/database coupling.
9. Deleting a Chat Session does not automatically delete attachments (since attachments may be shared across sessions); storage retention and cleanup remain separate operations.
10. Adding `@pelen/kit/chat/fs` brings the Entry Point Manifest to 19 Entry Points (15 `web` + 4 `host`), synchronized across `package.json`, `scripts/lib/entry-points.mjs`, `tests/boundaries.test.ts`, `tests/public-api.test.ts`, `scripts/verify-package.mjs`, `AGENTS.md`, `README.md`, `GLOSSARY.md`, `skills/`, and `site/content/`.
11. Multimodal `ContentPart` representation reuses existing `image` and `file` discriminants with authoritative MIME types and `base64` `BinarySource`, remaining forward-compatible with parallel provider branches (such as native Gemini multimodal support).

## Approaches Considered

_Section status: auto-approved._

| Approach | Benefits | Trade-offs |
| --- | --- | --- |
| **A. Inline base64 in `ChatRequest` and `StoredChatMessage`** | No separate upload route; self-contained transcripts. | Bloats JSON payloads and session rows; duplicates bytes on every retry/turn; blows past 1 MiB JSON limits; couples session DB to blob storage. |
| **B. Host-issued public or presigned object URLs** | Direct browser-to-object-storage uploads at large scale. | Requires host-specific signing, expiry, URL renewal, and external provider reachability; cannot offer a uniform local/edge default. |
| **C. Principal-scoped `ChatAttachmentStore` with opaque refs & Fetch binary routes (Recommended)** | Database- and storage-agnostic (memory, disk, S3/R2/GCS, DB blobs); zero breaking changes to `ChatSessionStore`, `ChatProtocol`, or tRPC; uniform principal authorization and bounded hydration; works across Node, Bun, Deno, and edge Runtimes. | Adds binary HTTP routes, a storage lifecycle, and explicit turn-level hydration budgeting. |

**Chosen approach:** **Approach C**. It enforces a single authorization, validation, and budgeting policy across Fetch, tRPC, local disk, memory, and custom host adapters, while keeping Web-standard Core completely free of host built-ins.

## Architecture & Deep Module Design

_Section status: auto-approved._

### 1. Module Map

| Module | Interface | Implementation / Adapter | Depth, Leverage & Locality |
| --- | --- | --- | --- |
| Attachment persistence (`@pelen/kit/chat/server`, `@pelen/kit/chat/fs`) | `ChatAttachmentStore` | `memoryAttachmentStore` (web), `fileAttachmentStore` (host `fs`), custom host adapters | Hides storage layout, ownership enforcement, atomic writes, and stream lifecycle behind 4 async methods. |
| Attachment service (`src/chat/server/attachments.ts`) | `ChatAttachmentOptions`, internal `ResolvedChatAttachmentService` | MIME/signature validation, canonical ref construction, principal resolution, limits, hydration | Single source of truth for policy shared by HTTP routes, Chat Engine, and tRPC. |
| Binary HTTP handler (`src/chat/server/attachments-handler.ts`, `src/server/features/chat.ts`) | `createChatAttachmentsHandler`, `chatFeature` attachment mount | Raw binary streaming upload, hardened `GET`/`HEAD`/`DELETE`, Range support, Origin Guard | Keeps HTTP/range/header security local to the handler; reuses engine controls. |
| Model hydration (`src/chat/server/attachment-hydration.ts`, `router-adapter.ts`) | Internal `hydrateAttachments`, additive `RouterStreamInput.attachmentParts` | Metadata-first budget plan, bounded sequential reads, base64 encoding, `toMessages` mapping | Hydrates once per turn, reused across Tool Loop steps; zero stored-message mutation. |
| AI transports (`src/ai/types.ts`, `openai-chat.ts`, `anthropic-messages.ts`) | Existing `ContentPart`/`BinarySource`, additive `ModelCapabilities.audioInput`/`videoInput` | OpenAI `input_audio` (WAV/MP3), explicit `unsupported_capability` for unsupported audio/video | Keeps provider wire formats local to AI transports without breaking `ContentPart` exhaustiveness. |
| Client upload (`src/chat/attachments.ts`, `src/chat/endpoints.ts`) | `uploadChatAttachment`, `deleteChatAttachment`, `ChatAttachmentUploadError`, `chatEndpoints().attachments` | Fetch-standard binary upload/delete with response validation | Framework-free, isomorphic (`@pelen/kit/chat`), works with both SSE and tRPC chats. |
| Managed UI uploads (`src/ui/chat/create-pelen-chat.ts`, `chat-panel.tsx`, `chat-composer.tsx`, `attachment-strip.tsx`, `chat-media.tsx`) | `PelenChat.uploads`, `ChatUploadOptions`, `ComposerAttachment` extensions | Solid signals, bounded concurrency queue, abort/retry/remove, preview URL lifecycle, missing-media fallback | Eliminates ad-hoc client blob bookkeeping across panels and apps (`demo/`). |

### 2. Persistence Seam (`@pelen/kit/chat/server`)

Exported from `@pelen/kit/chat/server` (Web-standard Core, zero `node:*` imports or Node globals):

```ts
export interface ChatAttachmentUploadInput {
  readonly name: string;
  readonly mimeType: string;
  readonly bytes: Uint8Array;
}

export interface StoredChatAttachment {
  readonly id: string;
  readonly name: string;
  readonly mimeType: string;
  readonly size: number;
  readonly createdAt: number;
}

export interface ChatAttachmentStore {
  put(
    principal: string,
    input: ChatAttachmentUploadInput,
    signal?: AbortSignal,
  ): Promise<StoredChatAttachment>;
  stat(
    principal: string,
    id: string,
    signal?: AbortSignal,
  ): Promise<StoredChatAttachment | null>;
  read(
    principal: string,
    id: string,
    signal?: AbortSignal,
  ): Promise<ReadableStream<Uint8Array> | null>;
  delete(
    principal: string,
    id: string,
    signal?: AbortSignal,
  ): Promise<boolean>;
}

export interface ChatAttachmentLimits {
  maxFileBytes?: number;
  maxAttachmentsPerMessage?: number;
  maxMessageBytes?: number;
  maxHydrationBytes?: number;
  maxHydrationAttachments?: number;
  allowedMimeTypes?: readonly string[];
}

export interface ChatAttachmentOptions<Ctx = undefined> {
  principal: (ctx: Ctx) => string;
  store?: ChatAttachmentStore;
  limits?: ChatAttachmentLimits;
  basePath?: string;
}

export interface MemoryAttachmentStoreOptions {
  maxBytes?: number;
  maxEntries?: number;
  now?: () => number;
}

export class ChatAttachmentCapacityError extends Error {
  readonly code = "capacity_exceeded" as const;
}

export function memoryAttachmentStore(
  options?: MemoryAttachmentStoreOptions,
): ChatAttachmentStore;
```

**Invariants:**
- Managed attachment IDs match `/^att_[0-9a-f]{32}$/` (128 bits of cryptographic randomness via `crypto.getRandomValues`). Both built-in and custom stores must conform to this grammar on all operations.
- Principals are exact non-empty, non-whitespace-only UTF-8 strings bounded to 512 UTF-8 bytes (never trimmed or case-folded).
- Every operation scopes strictly by `(principal, id)`: foreign `stat`/`read` returns `null`; foreign `delete` returns `false`.
- `put` clones input bytes (never retains caller views), commits atomically (never overwrites an existing ID or exposes partial data), and returns authoritative metadata where `size === input.bytes.byteLength`.
- `read` returns an independent `ReadableStream<Uint8Array>` per call and respects `AbortSignal`.
- `memoryAttachmentStore` defaults to `maxBytes = 64 * 1024 * 1024` (64 MiB) and `maxEntries = 256`, throws `ChatAttachmentCapacityError` on exhaustion (no silent eviction of referenced attachments), reclaims capacity synchronously on `delete`, and removes empty principal buckets.

### 3. Filesystem Host Entry Point (`@pelen/kit/chat/fs`)

Following ADR-0015, add Host Entry Point `@pelen/kit/chat/fs` (`runtime: "host"`, `capabilities: ["fs"]`) in `src/chat/fs/`:

```ts
export interface FileAttachmentStoreOptions {
  directory: string;
  now?: () => number;
}

export function fileAttachmentStore(
  options: FileAttachmentStoreOptions,
): ChatAttachmentStore;
```

- Imports `ChatAttachmentStore`, `ChatAttachmentUploadInput`, `StoredChatAttachment`, and ID/principal validators from `../server/` leaf modules (type-only or web-safe helpers); keeps all `node:fs`, `node:path`, `node:crypto` imports exclusively under `src/chat/fs/`.
- Single-file binary container per asset `<directory>/<id>.asset` (atomic write via exclusive temp file `.<random>.tmp` in same directory, flush/close, `link(tmp, final)` + `unlink(tmp)`, mode `0600` files / `0700` dir where supported, retrying on `EEXIST` ID collision):
  1. 8-byte magic + version header (`PELENAT1`)
  2. 4-byte big-endian unsigned metadata length (max `4096` bytes)
  3. UTF-8 JSON metadata `{ id, name, mimeType, size, createdAt, principalSha256 }`
  4. Raw payload bytes (verified exact byte length on read)
- Security: resolves configured root once (documented trusted-root assumption outside web root); derives paths strictly from validated `/^att_[0-9a-f]{32}$/` IDs (never original filenames); rejects symlinks and non-regular files (`O_NOFOLLOW` where available + `fstat` regular-file check); bounds metadata read to 4 KiB; verifies SHA-256 principal digest using constant-time comparison (`crypto.timingSafeEqual`) before returning metadata, streaming payload bytes, or deleting; cleans up owned temp files on error/abort.

### 4. Engine, Standalone Handler, Pelen Server, and Endpoints

- `CreateChatEngineOptions<Ctx>` and router-mode `CreateChatHandlerOptions<Ctx>` gain optional `attachments?: ChatAttachmentOptions<Ctx>`. When configured without `store`, the engine allocates one `memoryAttachmentStore()`.
- Extend internal `chatEngineControls(engine)` to expose the resolved `ResolvedChatAttachmentService<Ctx>` so `createChatAttachmentsHandler` and `chatFeature` share the exact same store, limits, principal resolver, and canonical `basePath`.
- Standalone Fetch handler exported from `@pelen/kit/chat/server`:

```ts
export interface CreateChatAttachmentsHandlerOptions<Ctx = undefined> {
  engine: ChatEngine<Ctx>;
  authorize: (
    request: Request,
  ) => Ctx | Response | null | Promise<Ctx | Response | null>;
  basePath?: string;
  allowedOrigins?: readonly string[];
  onError?: (error: unknown, ctx: Ctx | undefined) => void;
}

export type ChatAttachmentsHandler = (request: Request) => Promise<Response>;

export function createChatAttachmentsHandler<Ctx = undefined>(
  options: CreateChatAttachmentsHandlerOptions<Ctx>,
): ChatAttachmentsHandler;
```

- `createChatAttachmentsHandler` validates at construction that `engine` was created with `attachments` enabled and that `authorize` is provided. `basePath` defaults to the engine's configured attachment `basePath` (default `"/api/chat/attachments"`). Standalone unsafe methods (`POST`, `DELETE`) apply Origin Guard checks via a shared Web-standard origin-predicate helper (no `src/chat/server -> src/server` import; `src/server/origin-guard.ts` may wrap or share the leaf helper while preserving its exact public API).
- **Pelen Server (`chatFeature`)**:
  - Router mode accepts `attachments?: ChatAttachmentOptions<Ctx>` and defaults its `basePath` to `${normalizedServerBasePath}/chat/attachments`.
  - Engine mode mounts attachment routes automatically whenever the engine has attachments enabled (independently of `sessions`), and fails fast at mount time if the engine's configured attachment `basePath` disagrees with the mounted `${normalizedServerBasePath}/chat/attachments` path.
  - Routes mounted under `chatFeature`: `POST /chat/attachments` (`contentTypes`: resolved MIME allowlist, `maxBodyBytes`: resolved `maxFileBytes`), `GET /chat/attachments/:id`, `HEAD /chat/attachments/:id`, `DELETE /chat/attachments/:id`.
  - `POST /chat` retains its existing JSON-only `contentTypes`, protocol header, and 1 MiB body cap.
  - `src/server/features/chat.ts` imports only leaf modules of `src/chat/server/` (never barrels or host modules).
- **Endpoint Helpers (`@pelen/kit/chat`)**:
  - `ChatEndpoints` gains `attachments: string` (`chatEndpoints("/api").attachments === "/api/chat/attachments"`).

### 5. Binary HTTP Contract, Validation & Security Headers

| Method & Path | Request | Success |
| --- | --- | --- |
| `POST /api/chat/attachments` | Raw media body, allowed `Content-Type`, `X-Pelen-Filename` (`encodeURIComponent(name)`) | `201 Created`, `Location: <canonical url>`, JSON `ChatAttachmentRef` |
| `GET /api/chat/attachments/:id` | Optional single `Range: bytes=...` header | `200 OK` or `206 Partial Content` with raw media bytes |
| `HEAD /api/chat/attachments/:id` | Empty body | `200 OK`, full headers, empty body |
| `DELETE /api/chat/attachments/:id` | Empty body | `204 No Content` |

**Upload validation sequence:**
1. Route + method match (`405` with `Allow` on wrong method).
2. Origin Guard on `POST` / `DELETE` (`403` `unauthorized`).
3. Authorize principal (`401` `unauthorized` on `null`/`undefined`; forwarded `Response` with `cache-control: no-store`).
4. Validate `Content-Type`: single lowercase media type (parameters stripped if benign or rejected if conflicting/malformed), must be in resolved MIME allowlist (`415` `bad_request`). Reject non-identity `Content-Encoding` (`415` `bad_request`).
5. Validate `X-Pelen-Filename`: encoded header bounded to 1024 ASCII bytes, single `decodeURIComponent`, non-empty, no NUL/control chars, no `/` or `\`, not `.` or `..`, decoded UTF-8 length <= 255 bytes (`400` `bad_request`).
6. Check declared `Content-Length`: reject invalid/negative or `> maxFileBytes` (`413` `bad_request`) before reading body.
7. Stream `request.body` via `ReadableStreamDefaultReader` with a hard byte counter: abort & cancel reader immediately if cumulative bytes exceed `maxFileBytes` (`413` `bad_request`) or `Content-Length` mismatch; reject 0-byte bodies (`400` `bad_request`). Never call `request.arrayBuffer()` on unbounded input.
8. Verify magic-byte / container signature against declared MIME (`415` `bad_request`):
   - `image/png`: PNG signature (`89 50 4E 47 0D 0A 1A 0A`) + valid `IHDR` chunk length/type
   - `image/jpeg`: `FF D8 FF` + valid marker byte
   - `image/gif`: `GIF87a` or `GIF89a`
   - `image/webp`: `RIFF` + `WEBP` + `VP8 ` / `VP8L` / `VP8X`
   - `audio/wav`: `RIFF` + `WAVE` + plausible chunk header
   - `audio/mpeg`: optional bounded `ID3` tag skip + valid MPEG audio frame sync header (excluding reserved layer/bitrate/sample-rate values)
   - `audio/ogg`: `OggS` page + recognized audio codec packet header (`OpusHead`, `\x01vorbis`, `\x7fFLAC`, `Speex   `)
   - `audio/webm` / `video/webm`: EBML header (`1A 45 DF A3`) with `webm` DocType within bounded header window (note: WebM container signature verifies container type, not internal track composition)
   - `video/mp4`: ISO-BMFF `ftyp` box with recognized MP4 major/compatible brand (`isom`, `iso2`, `iso3`, `iso4`, `iso5`, `iso6`, `mp41`, `mp42`, `avc1`, `M4V `, `qt  `, `dash`, `msdh`, `msix`)
9. Call `store.put(principal, { name, mimeType, bytes }, signal)`; catch `ChatAttachmentCapacityError` -> `503` `{ error: { code: "unavailable", message: "Attachment storage is temporarily full. Please try again later.", retryable: true } }`.
10. Return `201` with `Cache-Control: private, no-store`, `Location`, and canonical `ChatAttachmentRef` `{ id, name, mimeType, size, url: "${basePath}/${id}" }`.

**Fetch (`GET`/`HEAD`) security headers & Range support:**
- `Content-Type: <stored.mimeType>`
- `Content-Length: <length>`
- `Content-Disposition: attachment; filename="attachment.<ext>"; filename*=UTF-8''<rfc5987(stored.name)>`
- `X-Content-Type-Options: nosniff`
- `Cache-Control: private, no-store`
- `Content-Security-Policy: default-src 'none'; sandbox`
- `Cross-Origin-Resource-Policy: same-origin`
- `Accept-Ranges: bytes`
- Single byte-range parsing (`bytes=start-end`, `bytes=start-`, `bytes=-suffix`) -> `206 Partial Content` with `Content-Range: bytes <start>-<end>/<size>`; multi-range, malformed, or unsatisfiable ranges -> `416` with `Content-Range: bytes */<size>` and `{ error: { code: "bad_request", message: "...", retryable: false } }`.
- Missing or foreign-principal `GET`/`HEAD`/`DELETE` return identical `404` `{ error: { code: "not_found", message: "This attachment is unavailable. It may have been removed or expired.", retryable: false } }`.

### 6. Limits, Session Integration & Multimodal Hydration

| Limit | Default | Enforcement |
| --- | ---: | --- |
| `maxFileBytes` | `10_485_760` (10 MiB) | Upload header/stream, store stat, hydration bounded reader |
| `maxAttachmentsPerMessage` | `4` | Engine validation & client queue (must be `<= 32`) |
| `maxMessageBytes` | `20_971_520` (20 MiB) | Sum of authoritative sizes per user message |
| `maxHydrationBytes` | `33_554_432` (32 MiB) | Sum of raw byte occurrences across effective model history |
| `maxHydrationAttachments` | `16` | Total attachment occurrences across effective model history |
| `MemoryAttachmentStoreOptions.maxBytes` | `67_108_864` (64 MiB) | Memory store retention ceiling |
| `MemoryAttachmentStoreOptions.maxEntries` | `256` | Memory store entry ceiling |

Limits are validated at construction as positive safe integers with `maxFileBytes <= maxMessageBytes <= maxHydrationBytes` and `maxAttachmentsPerMessage <= 32`.

**Session persistence:**
- `ChatSessionStore` interface is unchanged; `StoredChatMessage.attachments?: ChatAttachmentRef[]` continues to store canonical refs (`{ id, name, mimeType, size, url }`).
- When `attachments` is enabled on `ChatEngine`:
  - Submitted references on a new message MUST use managed IDs (`att_<32 hex>`), have no duplicate IDs within the message, resolve via `store.stat(principal, id)`, match authoritative `name`/`mimeType`/`size`, and (if `url` is supplied) match canonical `${basePath}/${id}`. Any mismatch fails with `400` `bad_request` before mutating the session; missing/foreign fails with `404` `bad_request` (pre-SSE error envelope) before mutating the session.
  - Pre-existing historical references without managed IDs remain metadata-only text summaries; historical managed references are re-authorized and hydrated under the current principal on every turn (including reload and regenerate).
- **Hydration (`src/chat/server/attachment-hydration.ts`):**
  1. Runs inside `prepareTurn` (after input guardrails, session lock acquisition, and effective history determination, and BEFORE creating a new session or mutating/truncating an existing session).
  2. Plans all managed attachment occurrences across effective user messages first via `store.stat(principal, id)`; enforces `maxHydrationAttachments` and `maxHydrationBytes` (counting repeated occurrences toward the turn budget) before opening any stream.
  3. Reads each unique managed ID once sequentially via bounded stream reading (verifying exact byte count `=== stat.size`, honoring `AbortSignal`, re-checking MIME signature on bytes returned by custom stores), encodes to base64 via a Web-standard chunked encoder (no `Buffer`, no spread of large arrays), and constructs immutable `ContentPart`s:
     - `image/*` -> `{ type: "image", mediaType, source: { type: "base64", data } }`
     - `audio/*` / `video/*` -> `{ type: "file", mediaType, filename: name, source: { type: "base64", data } }`
  4. Passes `attachmentParts?: ReadonlyMap<string, ContentPart>` via `RouterStreamInput` to the Tool Loop (wrapped once per turn; reused across all tool steps without re-reading; released when the turn finishes).
  5. `toMessages(stored, system, attachmentParts)` builds multimodal user messages (`ContentPart[]` with optional text part followed by hydrated parts in original order; attachment-only messages omit empty text parts).

### 7. AI Multimodal Transports & Error Mapping (`@pelen/kit/ai`, `@pelen/kit/chat/server`)

- Retain existing `ContentPart` union (`text | image | file`) and `BinarySource` (`base64 | url`).
- Add optional `audioInput?: boolean` and `videoInput?: boolean` to `ModelCapabilities` in `src/ai/types.ts`.
- **OpenAI Chat (`src/ai/transports/openai-chat.ts`)**:
  - In `toUserContentPart` `case "file"`, normalize `part.mediaType`:
    - `audio/wav` or `audio/mpeg` (with `source.type === "base64"`): map to `{ type: "input_audio", input_audio: { data: part.source.data, format: mediaType === "audio/wav" ? "wav" : "mp3" } }`.
    - URL-only audio, unsupported audio (`audio/ogg`, `audio/webm`, etc.), or any `video/*`: throw marked non-response-format `PelenError("unsupported_capability", { route })` so Router fallback can try another route without stripping media or downgrading response format.
    - Existing non-audio/non-video files (e.g., PDF) retain existing `{ type: "file", file: { file_data, filename } }` behavior.
- **Anthropic Messages (`src/ai/transports/anthropic-messages.ts`)**:
  - Images continue mapping to Anthropic image blocks; PDFs continue mapping to `document` blocks; audio and video (`file` with non-PDF MIME) throw `PelenError("unsupported_capability", { route })` with consistent clear messaging and regression tests.
- **Chat error mapping (`src/chat/server/error-map.ts`)**:
  - When `toChatError` receives a direct `PelenError("unsupported_capability")` or a `RoutesExhaustedError` whose attempts all failed with `unsupported_capability`, return `{ code: "bad_request", message: "The selected model cannot process this attachment format. Choose a compatible model or start a message without it.", retryable: false }`.

### 8. RPC Integration (`@pelen/kit/rpc`, `@pelen/kit/rpc/server`)

- Binary upload/fetch/delete stay on Fetch routes (never base64 blobs over tRPC JSON).
- `ChatAttachmentRefSchema`, `ChatRequestSchema`, `StoredChatMessageSchema`, and `createChatTrpcRouter` procedures remain backward-compatible (`size` tightened to finite non-negative integer; `MAX_ATTACHMENTS = 32` preserved as protocol structural ceiling while engine enforces configured `maxAttachmentsPerMessage`).
- `createChatTrpcRouter` shares the same `ChatEngine` instance as `chatFeature` / `createChatAttachmentsHandler`, resolving principal through `resolveServiceContext(ctx)` and mapping attachment setup `ChatEngineError`s cleanly through `mapChatEngineError` with their safe client messages intact.

### 9. Client Upload Helper (`@pelen/kit/chat`) & SolidJS UI (`@pelen/kit/ui`)

- Export from `@pelen/kit/chat`:
  - `uploadChatAttachment(file: File, options?: UploadChatAttachmentOptions): Promise<ChatAttachmentRef>`
  - `deleteChatAttachment(id: string, options?: DeleteChatAttachmentOptions): Promise<void>`
  - `ChatAttachmentUploadError` (`status`, `code`, `retryable`)
  - `DEFAULT_ATTACHMENT_ACCEPT` / `ALLOWED_ATTACHMENT_MIME_TYPES` (or shared MIME constants)
  - Updated `chatEndpoints(apiBase?)` returning `{ chat, sessions, aiSettings, attachments }`.
- Export/extend in `@pelen/kit/ui`:
  - `CreatePelenChatOptions.uploads?: true | ChatUploadOptions` and `PelenChat.uploads?: ChatUploads` (`attachments`, `canSend`, `accept`, `add`, `remove`, `retry`, `clear`, `readyRefs`).
  - `ComposerAttachment` gains optional `ref?: ChatAttachmentRef`, `progress?: number`, `error?: string`.
  - `ChatComposerProps` gains optional `onRetryAttachment?: (id: string) => void`; `AttachmentStripProps` gains optional `onRetry?: (id: string) => void`.
  - Managed queue (`concurrency = 2` default): pre-validates MIME/file size/count/message size; creates transient `URL.createObjectURL` preview only for local display (never persisted/sent); tracks `queued -> uploading -> ready | error`; blocks sending (Enter, button, suggestions, direct send) whenever any attachment is `queued`, `uploading`, or `error`; removing an uploading item aborts it and revokes its preview; removing an unsent ready item triggers best-effort `deleteChatAttachment`; retrying re-runs with a fresh `AbortController` and generation token; sending snapshots verified `ref`s, clears the queue, and revokes local previews; `reset`, `loadSession`, and `onCleanup` abort in-flight uploads, invalidate generations, and revoke all previews.
  - `ChatPanel` auto-binds `chat.uploads` when enabled and external attachment props are omitted, uses `att.ref` in `readyAttachmentRefs()`, and preserves renderer follow-ups as text-only actions.
  - `AttachmentStrip` renders indeterminate or fractional uploading state, accessible status/error labels, retry button on error chips, and remove button.
  - `ChatMessage` / `UserAttachmentList` renders uploaded images (lightbox via `ImageViewer`), audio (`AudioPlayer`), and video (`VideoPlayer`) from canonical URLs across optimistic turns and reloaded sessions, with a graceful missing-media fallback chip ("Attachment unavailable") if a fetch returns `404` or fails to load.

### 10. Demo Integration (`demo/`)

- `demo/server/app.ts`: attach `memoryAttachmentStore()` with `principal: () => "local-demo"` to the shared `ChatEngine` used by both `chatFeature({ engine })` and `createChatTrpcRouter({ engine })`.
- Ensure demo's custom stream/card adapter forwards full `RouterStreamInput` (including `attachmentParts`); in mock mode, deterministically acknowledge received hydrated media part types and byte sizes so tests and interactive runs prove end-to-end multimodal hydration.
- `demo/client/chat-context.tsx` & `demo/client/attachments.ts`: enable `createPelenChat({ ..., uploads: true })` and migrate off local blob-only persistence so attachments upload to `/api/chat/attachments`, hydrate on send, and survive session reloads cleanly.

### 11. Entry Points, Packaging, Docs & Skills

- Add `./chat/fs` (`srcDir: "chat/fs"`, `runtime: "host"`, `capabilities: ["fs"]`) to `scripts/lib/entry-points.mjs` and `package.json#exports`.
- Update `tests/boundaries.test.ts`, `tests/public-api.test.ts` snapshot, `scripts/verify-package.mjs` / runtime consumer checks (web consumers exercise `memoryAttachmentStore` + hydration; host consumers exercise `fileAttachmentStore`).
- Update `AGENTS.md`, `README.md`, `GLOSSARY.md`, `skills/pelen-chat/SKILL.md`, `skills/pelen-ui/SKILL.md`, `skills/pelen-server/SKILL.md` (if present), `skills/pelen/SKILL.md` + regenerate `src/skills/data.ts`, and `site/content/{chat,server,components,rpc,runtimes,index}.md` (and any numeric count claims for 19 Entry Points / 4 Host Entry Points).
- Full TSDoc with compiling `@example` blocks on every new public export (`npm run docs:coverage` + `npm run docs:check` green).

## Testing Plan

_Section status: auto-approved._

1. **Store conformance & memory capacity** (`tests/chat/server/attachment-store.test.ts`): shared contract suite for `memoryAttachmentStore` and `fileAttachmentStore`, principal isolation, atomic writes, independent streams, abort handling, capacity limits, deletion reclamation.
2. **Filesystem hardening** (`tests/chat/fs/file-attachment-store.test.ts`): restart persistence, invalid IDs, path traversal rejection, symlink rejection, corrupted/truncated container detection, temp file cleanup.
3. **MIME signature & binary HTTP handler + Pelen Server hardening** (`tests/chat/server/attachments-handler.test.ts`, `tests/server/chat-attachments.test.ts`): all 10 MIME formats, spoofed MIME/SVG/HTML rejection, filename validation, declared & streamed 413 overflow with reader cancellation, Origin Guard CSRF, auth 401 & cross-principal 404 equality, security headers, `HEAD`, single `Range` (`206` / `416`), `503` capacity error, engine-mode `basePath` mismatch fail-fast.
4. **Chat Engine hydration & budgets** (`tests/chat/server/attachment-hydration.test.ts`): canonical ref verification, forged metadata/URL rejection, foreign attachment 404 before mutation, attachment-only messages, multi-turn & regenerate hydration, metadata-first budget enforcement, repeated ID occurrence counting, sequential bounded reads, single hydration shared across Tool Loop steps.
5. **AI multimodal transports & error mapping** (`tests/ai/multimodal-attachments.test.ts`, `tests/chat/server/error-map.test.ts`): OpenAI `input_audio` (WAV/MP3), unsupported audio/video `unsupported_capability` without response-format downgrade, Anthropic image/PDF preserved & audio/video rejected cleanly, `toChatError` client-safe capability error message.
6. **RPC integration** (`tests/rpc/chat-attachments.test.ts`): shared-engine upload -> tRPC send -> reload, principal isolation, error translation.
7. **Client upload & SolidJS UI** (`tests/chat/upload-attachment.test.ts`, `tests/ui/chat-uploads.test.tsx`): `uploadChatAttachment`/`deleteChatAttachment` validation & error handling; `createPelenChat` queue, concurrency, progress, retry, abort-on-remove, mixed-state send blocking, session switch/reset cleanup, `ChatPanel`/`ChatComposer`/`AttachmentStrip`/`UserAttachmentList` image/audio/video rendering & missing-media fallback.
8. **Demo end-to-end** (`demo/tests/`): server upload/fetch/hydration + client upload & session reload tests.
9. **Boundaries, packaging & docs gates**: `npm run typecheck`, `npm run lint`, `npm run build`, `npm run test`, `npm run docs:coverage`, `npm run docs:check`, `npm run verify:package`, `npm run site:build`, and `demo` tests.
