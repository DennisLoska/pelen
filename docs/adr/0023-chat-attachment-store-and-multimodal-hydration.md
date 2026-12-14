# ADR-0023: Database-Agnostic Chat Attachment Store and Multimodal Hydration

`@pelen/kit` keeps chat media bytes (images, audio, video) out of Chat Sessions, Chat Events, and tRPC JSON payloads by introducing an opt-in, principal-scoped `ChatAttachmentStore` seam in `@pelen/kit/chat/server` (with a Web-standard `memoryAttachmentStore` default and a capability-named `@pelen/kit/chat/fs` Host Entry Point `fileAttachmentStore` per ADR-0015), bounded raw-binary Fetch routes for upload/fetch/delete, and turn-time Attachment Hydration inside `ChatEngine` into existing `@pelen/kit/ai` `image` and `file` `ContentPart`s.

**Status:** accepted

**Considered Options:**
- **Inline base64 attachment bytes in `ChatRequest` and `StoredChatMessage`:** Avoids separate binary routes and keeps transcripts self-contained, but bloats JSON bodies and session rows, duplicates media on every turn and retry, breaks existing 1 MiB request caps, and couples session databases to blob storage.
- **Require host-issued public or presigned object URLs:** Offloads uploads directly to external object storage, but forces host-specific URL signing, expiry, renewal, and provider-reachable public endpoints, making a portable local, edge, and zero-config default impractical.
- **Principal-scoped `ChatAttachmentStore` with opaque `ChatAttachmentRef`s and engine-level hydration (chosen):** Preserves `ChatSessionStore`, Chat Protocol v1, and tRPC procedures without breaking changes; works identically across memory, host filesystems, object storage, and databases; enforces one principal-authorization and hydration-budget policy across Fetch and tRPC; and keeps `node:fs` strictly inside the `@pelen/kit/chat/fs` Host Entry Point.

**Consequences:**
- Existing metadata-only chat applications remain unaffected until `attachments` is explicitly configured on `createChatEngine`, `createChatHandler`, or `chatFeature`.
- Custom `ChatSessionStore` implementations require no new methods, provided they persist `StoredChatMessage.attachments` intact for multimodal replay across reloads and regenerations.
- Attachment ownership and retention are independent of Chat Session deletion so attachments can be uploaded before session creation and referenced across sessions; hosts own lifecycle cleanup for abandoned or expired assets.
- Hydrating into existing `image` and `file` `ContentPart`s preserves downstream TypeScript exhaustiveness while allowing each AI Transport (OpenAI `input_audio`, Anthropic images/PDF, and future native video providers) to declare and enforce its wire-format capabilities explicitly.
- Base64 hydration expands turn payloads by ~33% in memory; bounded metadata-first budgets (`maxFileBytes`, `maxMessageBytes`, `maxHydrationBytes`, `maxHydrationAttachments`) protect hosts from memory exhaustion while keeping Web Entry Points completely free of Node built-ins.
