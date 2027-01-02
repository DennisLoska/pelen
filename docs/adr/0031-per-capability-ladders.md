# ADR-0031: Per-Capability Ladders

`@pelen/kit/ai` gives every AI Capability (`"chat" | "embedding" | "image" | "transcription"`) its own ladder, model catalog, validation and Cooldown scope on one shared Router, and adds `router.embed()` on the embedding ladder.

**Status:** accepted. The settings contract around these ladders is defined by [ADR-0032](0032-one-ladder-per-capability-and-composable-settings-blocks.md).

**Considered Options:**
- **One global ladder for every capability:** Smallest configuration, but chat steps such as Anthropic cannot embed text, and falling from one embedding model to another writes vectors that cannot be compared into the same index.
- **One Router per capability:** Isolates everything, but duplicates credentials, probes, usage ledgers and budgets, and Settings would have to merge several Routers.
- **Derive an embedding ladder from all capable providers, as transcription does:** Works without configuration, but transcripts from two models are interchangeable and vectors are not.
- **One Router with a Capability Ladder per capability and an Embedding Space rule (chosen):** Shares providers, credentials, discovery, budgets and usage, and makes unsafe embedding fallback impossible to configure.

**Consequences:**
- All steps of an embedding ladder share one Embedding Space: `space`, or the model ID when none is declared, plus `@<dimensions>` when a request sets `dimensions`. Mixed spaces throw `configuration` at build time and `invalid_request` per request and in `capabilitySettings.embedding.validateRoutes()`. Equal model IDs on two hosts share a space by default. Only the operator can know that different IDs name the same weights, so that case needs a declared `space`. Steps that declare different `dimensions` are mixed as well.
- There is no silent default across providers. Without `embedding.routes` the ladder has one step: the model in `embedding.models` marked `default`, else the first configured model, else the first registered provider with a known embedding model. A chat `defaultModel` is never embedded.
- `embed()` cools down `provider:embedding`, so a chat 429 does not block embeddings or the reverse. An explicit `quotaScope` always wins and can join both, and its cooldowns then show in chat status. `router.status()` reports chat health and leaves out the default `provider:embedding` and `provider:image` scopes. Transcription keeps its existing `provider` scope.
- The Router checks vector count, equal length, finite numbers and requested dimensions for every Transport, and fails with `invalid_output` instead of returning vectors that would corrupt an index. Tokens the provider reported for such a reply, or for the batches before a failure, are still recorded.
- One `/v1/models` probe per credential fills the chat, transcription, embedding and image buckets, which share caching, backoff and eviction when the credential changes. `lmstudio()` also reads the native `/api/v1/models`, because `/v1/models` hides models that are not loaded. A missing, failing or slow native API is ignored and does not hold up chat discovery.
- The Gemini Transport now lists every model with a generation method. Chat discovery and `listModels()` filter for `generateContent` themselves.
- `createRouter()` and `RouterBuilder.build()` return `Router & TextEmbedder`. `Router` gains only the optional `capabilitySettings`, so object-literal Router fakes keep compiling.
- Image models are cataloged, validated and reported for settings. Generating images stays with the application.
- Changing the Embedding Space of a deployment requires re-indexing. `EmbeddingResult.space` is returned so applications can store it next to an index and detect the change.
