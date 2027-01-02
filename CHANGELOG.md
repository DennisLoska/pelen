# Changelog

All notable changes to `@pelen/kit` are documented here. Releases are published from `vX.Y.Z` tags; see [GitHub Releases](https://github.com/DennisLoska/pelen/releases).

## Unreleased

### Fixes after 0.16.1

- `Markdown` renders bare `http:`, `https:` and `mailto:` URLs and `<url>` autolinks as links, without trailing punctuation or an unbalanced `)`. A link or image title is no longer part of the address.
- `Markdown` now renders what GitHub-flavored Markdown has: `_`/`__` emphasis, `~single~` strikethrough, setext headings, nested and task lists, code and quotes inside list items, indented code, lazy quote lines, `> [!NOTE]` alerts, reference links, footnotes, multi-backtick code spans, escapes of any punctuation, character references, `\` line breaks and emphasis next to Chinese or Japanese punctuation.
- `Markdown` plays a video of the page's own site inline, written as `![label](/clip.mp4)` or `[label](/clip.mp4)`. A video on another site stays a link, and no new syntax loads from another site on its own: only `![alt](https://…)` still does.
- Rendering changes to check: a line of `---` or `===` under text is now a heading, four leading spaces after a blank line are a code block, and an indented list item nests.
- `Markdown` keeps the elements of unchanged blocks while a reply streams, so a playing video or a "Copied" button outside the growing block is not reset. A new link or footnote definition still renders the whole message again.

### Fixes after 0.16.0

- `VideoPlayer`: the settings menu now offers a 5 or 10 second skip interval (plus your `skipSeconds`). New `media` messages `skipInterval` and `skipIntervalOption`; custom locale objects need them.
- `FloatingVadButton` no longer covers the `AppShell` sidebar, a pushed chat sidebar or a `ChatComposer` (it moves above it). `AppShell` publishes `--pelen-sidebar-inset`.
- Gemini speech-to-text defaults to `gemini-3.8-flash`; the retired `gemini-2.5-flash` and `-lite` entries are gone from `KNOWN_TRANSCRIPTION_MODELS`.
- A Provider HTTP 404 (unknown or retired model) now moves to the next ladder step instead of failing with `invalid_request`. A one-step ladder ends with `routes_exhausted`.
- `EvalCompareView` names unlabeled runs by date and short ID instead of the full ID.
- A GPU no longer drops out of system telemetry when `nvidia-smi` or `rocm-smi` is slow on a loaded host: the timeout is 4 s and a recent reading is repeated for up to 30 s.
- Site prop tables no longer print raw `{@link}` tags.
- Vertical single-series `BarChart` columns are as narrow as their labels allow, so two weeks of days fit a phone.
- AI settings: a saved ladder is no longer ignored as a whole when one of its providers leaves the deployment (key removed, local endpoint unset). Only that step is skipped: it stays saved, shows as unavailable, and the other steps keep your order. The deployment ladder applies only when no saved step is usable.

### Upgrading to 0.16

Upgrading from 0.15. Removed names have no aliases, so TypeScript reports every place that needs a change.

### Before you upgrade

- **Saved model choices:** AI settings no longer read saved model or voice overrides. Each user chooses the model again, as the first step of a fallback ladder. To keep the choices, save each override once as the first step of that user's ladder, followed by your other deployment steps. Do not repeat a model: a ladder with the same step twice is refused.
- **Saved chat settings:** they are stored under the new key `pelen-chat-preferences`. Users start from your `defaults` again; nothing reads `pelen-chat-settings`.
- **Settings screens:** the ready-made panels are gone. Build each screen from blocks, as in the [recipes](https://pelen.dev/recipes).
- **Node before 22.18:** importing `.ts` scorer files needs `--experimental-strip-types`.

### Breaking changes: AI settings

AI settings now have one mechanism: every AI Capability (chat, embedding, image, transcription) has one fallback ladder, and the first step is the chosen model. Pinned models, Quick Picks and settings `defaults` are gone.

**Server (`@pelen/kit/server`, `@pelen/kit/chat/server`)**

| Removed | Replacement |
| --- | --- |
| `aiSettingsFeature({ ladder, models, voice })` | `aiSettingsFeature()`; all three are on by default |
| `capabilities: { embedding: true \| { store } }` | `capabilities: ["chat", "transcription", "embedding"]` with one shared `store`. The list replaces the default `["chat", "transcription"]`, so keep `transcription` for voice |
| `getOverride`, `setOverride`, `getVoiceOverride`, `setVoiceOverride` | `store: AiSettingsStore` |
| `AiLadderStore`, `AiDisabledModelStore`, `ladderStore`, `disabledModelStore`, `capabilityLadders` | `AiSettingsStore` |
| `memoryLadderStore()`, `memoryDisabledModelStore()` | `memoryAiSettingsStore()` |
| `defaults`, `quickPicks` | The Router's deployment ladder |
| `service.ladder.resolveRouting`, chat option `resolveRouting` | `resolveLadder: (ctx) => service.routes(ctx, "chat")` |
| `service.capabilities.resolveRoutes(ctx, capability)` | `service.routes(ctx, capability)` |
| `AiChatRouting` | The `RouteLadder` that `resolveLadder` returns |
| `AiCapabilityLadderStores` | `AiSettingsStore` with `capabilities` |
| `AiCapabilitiesService`, `AiLadderService`, `AiModelsService`, `AiVoiceService` | `AiSettingsService` |
| `AiSettingsLadderHandlers`, `BuildAiSettingsSnapshotOptions`, `CreateAiSettingsServiceHandlerOptions` | `AiSettingsHandler`, `CreateAiSettingsServiceOptions`, `CreateAiSettingsHandlerOptions` |
| `service.setOverride`, `service.resetOverride`, and the nested `ladder`, `models`, `voice`, `capabilities` services | `service.saveLadder`, `service.models`, `service.setModelEnabled` |
| `createAiSettingsLadderHandlers`, `createAiSettingsModelsHandler`, `createAiSettingsVoiceHandler`, `createAiSettingsCapabilitiesHandler` | `createAiSettingsHandler({ service })` serves every route; pass `basePath` when it is not mounted at `/api/ai/settings`, because other paths get a 404 |
| `buildAiSettingsSnapshot` | `service.get(ctx)` |

**Routes (below `/api/ai/settings`)**

| Removed | Replacement |
| --- | --- |
| `PUT`, `DELETE` on the base path, `/ladder`, `/voice`, `PUT /capabilities` | `PUT /ladders` with `{ capability, expectedRevision, routes }` (`routes: null` resets) |
| `/ladder/models`, `GET`, `POST /capabilities` | `GET`, `POST /models` with `capability` and `provider` |

**Snapshot and client (`@pelen/kit/chat`)**

| Removed | Replacement |
| --- | --- |
| `snapshot.effective`, `effectiveStatus`, `catalog`, `ladderRoutes`, `ladderSettings` | `snapshot.capabilities.chat`: `effective`, `effectiveStatus`, `catalog`, `routes`, `ladder` |
| `snapshot.ladder`, `providers[].ladderIndex` | The order of `snapshot.capabilities.chat.routes` |
| `snapshot.voiceSettings` | `snapshot.capabilities.transcription` |
| `snapshot.modelSettings` | `snapshot.models` |
| `snapshot.source`, `override`, `quickPicks` | None; compare `capabilities.chat.ladder.saved` with `null` |
| `capabilityState(snapshot, capability)` | `snapshot.capabilities[capability]` |
| `AiModelOverride`, `AiVoiceOverride` | `AiRoute` |
| `AiCapabilityLadderWrite` | `AiLadderWrite`, which now names its `capability` |
| `AiCatalogModel`, `AiVoiceCatalogModel`, `AiCapabilityModelOption` | `AiCapabilityModel`, `AiProviderModelOption` |
| `AiCapabilityModels` | `AiProviderModels` |
| `AiModelInUse.usedBy` | `AiModelInUse.capability` |
| `AiLadderCapability` | `AiCapability` |
| `AiVoiceProviderStatus` | `AiCapabilityProviderStatus` |
| `AiVoiceSettingsSnapshot` | `AiCapabilityState` |
| `AiQuickPick` | None |
| `AiCapabilitiesClient`, `AiLadderClient`, `AiModelsClient`, `AiVoiceSettingsClient`, `CreateVoiceSettingsClientOptions` | `AiSettingsClient` |
| `AiSettingsLadderEndpoints` | `AiSettingsEndpoints` |
| `AiSettingsClient.save`, `reset`, `ladder`, `voice`, `capabilities`; `createVoiceSettingsClient` | `AiSettingsClient.saveLadder`, `models`, `setModelEnabled` |
| `aiSettingsLadderEndpoints`, `aiSettingsModelsEndpoint`, `aiSettingsVoiceEndpoint`, `aiSettingsCapabilitiesEndpoint` | `aiSettingsEndpoints` |

**tRPC (`@pelen/kit/rpc`, `@pelen/kit/rpc/server`)**

| Removed | Replacement |
| --- | --- |
| `aiSettings.setOverride`, `resetOverride`, `ladder.*`, `voice.*`, `capabilities.*`, `models.*` | `aiSettings.saveLadder`, `aiSettings.models`, `aiSettings.setModelEnabled` |
| `AiModelOverrideSchema` | `AiRouteSchema` |
| `AiCapabilityLadderWriteSchema`, `AiVoiceOverrideWriteSchema` | `AiLadderWriteSchema` |
| `AiVoiceOverrideSchema` | `AiRouteSchema` |
| `AiLadderCapabilitySchema` | The `capability` field of `AiLadderWriteSchema` and `AiModelsQuerySchema` |
| `AiProviderModelsInputSchema`, `AiCapabilityModelsInputSchema` | `AiModelsQuerySchema` |
| `AiCapabilityModelOptionSchema`, `AiCapabilityModelsSchema`, `AiVoiceCatalogModelSchema` | `AiProviderModelOptionSchema`, `AiProviderModelsSchema` |
| `AiVoiceProviderStatusSchema`, `AiVoiceSettingsSnapshotSchema` | `AiCapabilityStateSchema` |

### Breaking changes: UI (`@pelen/kit/ui`)

**AI settings.** Blocks read `<AiSettingsProvider>` or a `settings` prop, draw no card of their own and take a `capability` where one applies.

| Removed | Replacement |
| --- | --- |
| `AiSettingsPanel`, `AiSettingsPanelProps`, `AiSettingsPanelSections` | `<AiSettingsProvider>` with `AiSettingsAlert`, `CapabilityLabel`, `ActiveRoute`, `ModelPicker`, `FallbackLadderEditor`, `ProviderStatusList` and `ModelManager` |
| `AiCapabilityCard`, `AiCapabilityCardProps`, `AiCapabilityCardSections` | Your own `<Card>` around `CapabilityLabel`, `ActiveRoute` and `ModelPicker` |
| `SettingsCardConfig` (`title`, `description`, `headerActions`, `collapsible`, `defaultOpen`, `open`, `onOpenChange`, `contentClass`) | Your own `<Card>` or `<Collapsible>` around the blocks |
| `FallbackLadderEditor` props `state`, `routes`, `providers`, `activeOverride`, `client`, `models`, `disabled`, `onSaved`, `onReload` | `capability`, and optionally `settings` and `readOnly` |
| `ModelPicker` props `catalog`, `quickPicks`, `current`, `source`, `onSave`, `onReset`, `saving`, `discovering` | `capability`; `value` and `onSelect` to handle the choice yourself |
| `ModelManager` props `providers`, `catalog`, `modelSettings`, `models`, `showRefreshButton` | `settings` or the provider |
| `ProviderStatusList` props `providers`, `ladder`, `onRefresh`, `refreshing` | `capability`, `fields`, `settings`; refresh with `settings.refresh()` |
| `createAiSettings()`: `saving`, `save(route)`, `reset()` | `capability("chat")`: `saving()`, `use(route)`, `reset()` |
| `createAiSettings()`: `ladder`, `models`, `voice`, `capabilities`, `applySnapshot`; `AiModelsController` | `capability(id)` (`steps`, `add`, `move`, `save`, `models`, `refreshModels`) and `setModelEnabled`; writes update the snapshot |
| `createAiSettings()` options `ladderEndpoints`, `modelsEndpoint`, `voiceEndpoint`, `capabilitiesEndpoint` | `apiBase`, or `endpoint` for another mount; a `client` is passed alone |
| Message keys of `aiSettings` and `aiCapabilities` for overrides, Quick Picks, status notes and cards | The new keys of `PelenUiAiSettingsMessages` and `PelenUiAiCapabilityMessages` |

**Chat and voice settings.** The blocks follow `<ChatSettingsProvider>` or a `settings` prop, and the voice blocks take a `controller`.

| Removed | Replacement |
| --- | --- |
| `ChatSettingsPanel`, `ChatSettingsPanelProps`, `ChatSettingsPanelSections` | `ChatPreferences` (`fields`: `floatingButton`, `attachments`, `speechToText`) and the voice blocks |
| `VoiceSettingsCard`, `VoiceSettingsCardProps` | `VoiceModeSelect`, `BrowserSpeechSettings`, `LocalVoiceModels`, `VadSettings` |
| Card props `defaultMode`, `storageKey`, `persistMode`, `language`, `processLocally`, `browserEnv` | The same `createVoiceController()` options |
| Card props `mode`, `onModeChange`, `localModelId`, `onLocalModelChange`, `onLanguageChange`, `onProcessLocallyChange` | `requestedMode()`, `setMode()`, `localModelId()`, `setLocalModelId()`, `language()`, `processLocally()` on the controller |
| Card props `localModels`, `modelStore`, `downloadModel`, `detectLocalRuntime` | `createVoiceController({ localModels: { models, store, download } })`. For `detectLocalRuntime` add `localEngine: createLocalWebGpuEngine({ store, detectRuntime })`; an engine of your own must get the same `store` |
| Card prop `languages` | `BrowserSpeechSettings` prop `languages` |
| Card props `showVadSettings`, `vadEnabled`, `onVadEnabledChange`, `showFloatingVadButton`, `onShowFloatingVadButtonChange` and the other VAD props | `<VadSettings fields={...}>` and the chat settings controller |
| Card and panel server props (`voiceSettings`, `allProviders`, `voiceClient`, `voiceEndpoint`, `capabilitiesClient`, override callbacks) | `ActiveRoute`, `ModelPicker` and `FallbackLadderEditor` with `capability="transcription"` |
| Message keys `voice.title`, `voice.description` and the `voice` keys for server models and providers, and `chatSettings.description` | The `aiSettings` and `aiCapabilities` messages |

**Usage, system telemetry, media and charts.**

| Removed or changed | Replacement |
| --- | --- |
| `UsageCostPanel`, `UsageCostPanelProps` | `createUsageCost()` with `UsageRangeSelect`, `UsageAlert`, `UsageSummary`, `UsageBudget` and `UsageBreakdown`, each with `usage={usage}` |
| Message keys `usage.description`, `breakdownDescription`, `refresh`, `refreshing` | Your own heading and refresh button around `usage.refresh()` |
| `CpuCard`, `GpuCard`, `RamCard`, `DiskCard`, `CpuCardProps`, `GpuCardProps`, `RamCardProps`, `DiskCardProps` | `<SystemMetricCard metric="cpu" \| "gpu" \| "ram" \| "disk">` with `telemetry`, `snapshot`, `history`, `title` |
| `HardwareCard`, `HardwareCardProps` | `SystemMetricCard`, or your own `<Card>` |
| `VideoPlayer` prop `fps`, frame stepping, and the `media` message keys `frameStep`, `previousFrameLabel`, `previousFrameTitle`, `nextFrameLabel`, `nextFrameTitle` | Back and forward buttons with `skipSeconds` (default 10) |
| `BarChart` `barWidth` and `height` in units of a scaled 440-wide view | CSS pixels; bars are 8 px thick by default |

**Your own controllers and locales.** A hand-written object that implements one of these interfaces needs the new members: `ChatSettingsController.defaults`, `VoiceController.localModels` and `browserEnv`, `EvalLabController.changedScorerIds`, `getScorerSource` and `reviewerId`. A complete custom locale (`PelenUiMessages`) needs the new keys in `aiSettings`, `aiCapabilities`, `eval`, `media`, `system` (`throughput`) and `usage` (`budgetNone`).

### Breaking changes: evaluation

| Before | After |
| --- | --- |
| `defineCustomScorer({ source: { code, language } })` | One scorer per file, loaded with `loadScorerDir({ dir, exposeSource: true })` from `@pelen/kit/eval/fs`; or pass `sources` to `createDefaultScorerRegistry` |
| `EvalCustomScorerDescriptor.source` with `code` | Metadata only (`EvalScorerSourceInfo`); read the code with `getScorerSource(key)` |
| Your own `EvalClient` or `EvalEngine` | Also implements `getScorerSource(key)` |
| `interface X extends CreateEvalCopilotToolsOptions` (also `CreateEvalCopilotAgentOptions`, `CreateEvalTrpcRouterOptions`, `EvalFeatureOptions`) | These are now types that take `engine` or `workspaces`; use `type X = Options & { ... }` |
| An `authorize` that lists every `EvalTrpcAction` | Also covers `"getScorerSource"` |

### Added

- **Composable settings blocks (`@pelen/kit/ui`):** AI settings, voice, chat preferences and usage. Blocks for the same capability share one ladder draft.
- **`SystemMetricCard` and `SystemStatusStrip` `metrics`:** one card layout for CPU, memory, GPU and disk; the strip shows the metrics you name, in your order.
- **Real scorer source:** the Eval Lab shows the code of every scorer, read-only. New `loadScorerDir`, `loadDatasetDir`, `defineEvalDataset`, `EvalDataset.scorerIds` and `scorerVersions` on runs.
- **Eval Workspaces:** `createEvalWorkspaces` keeps eval data apart per user or team; `evalFeature`, `createEvalTrpcRouter` and the Eval Copilot take `{ workspaces }`.
- **Icons:** `IconBrain` and `IconCoins`.
- **Rates:** `DEFAULT_MODEL_PRICING` prices `muse-ember-1.1`, `deepseek-v4.1-flash` and `claude-haiku-5-5`, so their calls now count against cost budgets.

### Changed

- `SystemStatusStrip` shows the busiest GPU, not the first one, and no longer tints its background at a threshold. The GPU card badge is the temperature of that GPU.
- `VideoPlayer` hides its controls after 2.5 seconds without input, unless it is paused or a control is in use.
- `TabsList` is as wide as its tabs; add `w-full` to stretch it. The outline `Badge` has a fill, and `SheetContent` spaces its children.

### Fixed

- A microphone for Voice Activity Detection that was allowed only after it was turned off stays closed.
- `createVoiceRecorder()` starts again after `cancel()` while the permission prompt is still open.
- The VAD shortcut **Reset** returns to the shortcut in your `defaults`.
- In a shared Eval Workspace the review form shows your own review, not a colleague's.

## 0.4.0 (2026-12-25)

### Added

- **New UI primitives (`@pelen/kit/ui`) (#378, #334, #335):** Added `Combobox`, `ScrollArea` / `ScrollBar`, `RadioGroup` / `RadioGroupItem` / `RadioInput`, `Slider` / `RangeInput`, `ColorInput`, `FileInput` / `FileDropzone`, `Collapsible` / `CollapsibleTrigger` / `CollapsibleContent`, and `LanguagePicker` with full theme token alignment, accessibility, docs, and skills coverage.
- **Repeated providers on the fallback ladder (`@pelen/kit/ai`, `@pelen/kit/chat/server`, `@pelen/kit/rpc`, `@pelen/kit/ui`) (#390):** Allowed repeated provider entries with unique `(provider, model)` steps across the AI router, settings services, tRPC schemas, and `FallbackLadderEditor`. See [ADR-0029](docs/adr/0029-repeated-providers-in-route-ladder.md).
- **Transparent, tunable custom eval scorers (`@pelen/kit/eval`, `@pelen/kit/eval/server`, `@pelen/kit/rpc`, `@pelen/kit/ui`) (#380):** Added metadata, parameter schemas, and runtime tuning controls for custom deterministic scorers in `EvalScorerStudio`. See [ADR-0028](docs/adr/0028-custom-scorer-descriptors-and-typed-parameters.md).
- **Chat session three-dot actions menu, inline rename, bulk delete, and custom actions (`@pelen/kit/chat`, `@pelen/kit/chat/server`, `@pelen/kit/server`, `@pelen/kit/rpc`, `@pelen/kit/ui`) (#352, #375):** Added full-width chat session cards, hover actions menu, inline rename (`PATCH /sessions/:id`), bulk delete, custom session actions, and configurable date formatting.
- **Zero-dependency Select control test helpers (`@pelen/kit/testing`) (#376):** Added structural Playwright and DOM helpers (`chooseOption`, `expectSelected`, `listOptions`, `selectedValue`, `chooseSelectValue`) that work across Node, Bun, and Deno with zero external dependencies.
- **Dynamic provider models, disabled model settings, and `ModelManager` (#258):** Added runtime dynamic model discovery, per-model disable toggles, and the `ModelManager` UI component across AI settings endpoints and `@pelen/kit/ui`. See [ADR-0026](docs/adr/0026-disabled-models-selection-gate.md).
- **Repository Verification Matrix, PR media publishing, and root-owned demo tests (#225, #281):** Added the repository-only Verification Matrix planner, evidence checker, isolated offline demo runner, Tailscale dev access, and PR verification media publishing (`npm run verify:plan`, `npm run verify:demo`, `npm run verify:publish-media`, `npm run verify:check`, `npm run matrix:write`). See [ADR-0025](docs/adr/0025-verification-matrix.md) and [ADR-0027](docs/adr/0027-verification-media-branch.md).

### Changed

- **Core Kobalte primitive hardening & responsive touch targets (`@pelen/kit/ui`) (#377):** Hardened `Select` (reactive option rebuilds without closing, controlled `open`/`onOpenChange`, popper width clamping, `<fieldset disabled>` handling, unknown-value fallback, event-bubbling isolation), `Checkbox` (Playwright/fieldset-compatible input overlay, attribute forwarding, `labelClass`, `align="start"`), `Switch`, `Tabs` (DOM passthrough types, narrow-viewport scroll, initial `aria-controls`), `Dialog` / `Sheet` (focus restoration, `initialFocus`, `hideCloseButton`, `dismissible`), and responsive `touchTarget` sizing across form controls.
- **Media, AssetGrid, and Markdown ergonomics (`@pelen/kit/ui`) (#354, #379):** Facelifted media components and `Checkbox` (`hideLabel`), added `VideoPlayer` click/Spacebar toggle, fullscreen, `blob:` support, `maxHeight`, `autoplay`, and metadata/DOM passthroughs, added `MediaCard` `onImageError`, keyed `AssetGrid` rows by `item.id` to preserve action state across array rebuilds, and added `Markdown` heading scale, `size`, and `stripThinking`.
- **Collapsible `SidebarNav`, chat sidebar polish, and layout fixes (`@pelen/kit/ui`) (#325, #335, #344, #353):** Added collapsible `SidebarNav`, stretched `AppShell` desktop sidebar full height, removed collapsed active dot indicator, centered borderless chat empty state, and aligned composer text.

## 0.3.1 (2026-12-15)

### Added

- **Lothendil built-in editorial themes (`lothendil` & `lothendil-light`) (#218):** Added the deep pine-green and warm antique-gold dark palette (`lothendil`) and warm ivory parchment, forest-pine, and burnished-gold light palette (`lothendil-light`) to `@pelen/kit/themes` under `group: "editorial"`, expanding the built-in catalog from 18 to 20 Themes (3 core + 10 Omarchy + 7 editorial) with full WCAG AA semantic and `--syn-*` syntax token contrast and `< 800`-byte `THEME_INLINE_SCRIPT`.
- **Pelenloth Live Verification Baseline & guardrails (`demo/`) (#214):** Added the private, unpublished Pelenloth demo app (`demo/`) exercising `<AppShell>`, themes, streaming SSE chat, `<AiSettingsPanel>`, `<EvalLab>`, system telemetry, and tRPC v11 alongside static and bundle-leak guardrails (`npm run guard`, `npm run guard:bundle`). See [ADR-0024](docs/adr/0024-demo-live-verification-baseline.md).

### Fixed

- Replaced "built-in palettes" wording with "built-in themes" on the landing page (#167).

## 0.3.0 (2026-12-14)

### Added

- **Database-agnostic chat attachment uploads & multimodal hydration (#206):** Principal-scoped `ChatAttachmentStore` (`memoryAttachmentStore` in `@pelen/kit/chat/server`, atomic `fileAttachmentStore` in the new Host Entry Point `@pelen/kit/chat/fs`), Fetch-standard `createChatAttachmentsHandler` and `chatFeature({ attachments })`, client upload/delete helpers (`uploadChatAttachment`, `deleteChatAttachment`, `ChatAttachmentUploadError`), Attachment Hydration Budget limits (`ChatAttachmentLimits`), `createPelenChat` upload lifecycle and media rendering (`ChatMedia` / `VideoPlayer`), and multimodal provider serialization across OpenAI (images + `input_audio`), Anthropic (images + PDFs), and Google Gemini (images, audio, video, and files with `audioInput`/`videoInput` capability guards). The package now publishes 19 Entry Points (15 `web`, 4 `host`). See [ADR-0023](docs/adr/0023-chat-attachment-store-and-multimodal-hydration.md).
- **Usage & Cost Panel UI and scoped AI cost tracking (#156):** Scoped `UsageLedger` recording and summary aggregation across chat sessions, eval runs, and global usage, HTTP/tRPC usage reporting endpoints, and `<UsageCostPanel>` / inline cost indicators in `@pelen/kit/ui`. See [ADR-0022](docs/adr/0022-scoped-usage-accounting-and-reporting.md).
- **Native Google Gemini provider (`gemini()`) (#155):** First-class native Google Gemini transport in `@pelen/kit/ai` with streaming, tool calling, structured outputs, live model discovery, `GEMINI_API_KEY` / `GOOGLE_API_KEY` resolution, and multimodal input support. See [ADR-0021](docs/adr/0021-google-gemini-native-transport.md).
- **Editable fallback ladder & provider model discovery (#143):** Runtime-editable fallback ladder and per-provider live model discovery across `@pelen/kit/ai`, `@pelen/kit/chat/server`, `@pelen/kit/server`, `@pelen/kit/rpc`, `@pelen/kit/rpc/server`, and `<FallbackLadderEditor>` in `@pelen/kit/ui`. See [ADR-0020](docs/adr/0020-editable-fallback-ladder.md).

### Changed

- **Default dark theme (`matte-black`) & docs cleanup (#153):** Switched the default dark theme to Matte Black (`matte-black`, dark charcoal with orange/amber accent), tightened documentation copy and headings, and refreshed the live `pelen.dev` docs site (#139, #153).

### Security

- Standalone Chat, Chat Sessions, and AI Settings handlers (`createChatHandler`, `createChatSessionsHandler`, `createAiSettingsHandler`, `createAiSettingsLadderHandlers`) now reject `undefined` returned from a configured `authorize` callback with HTTP 401 (matching `null` and `createPelenServer`), while omitted `authorize` and `public: true` `chatRoute` mounts preserve open `ctx: undefined` behavior (#120).
- Added optional `csrf.allowedHosts` to `PelenCsrfOptions` and `createOriginGuard` to enforce exact `host` or `host:port` authorities across all HTTP methods (including `GET`, `HEAD`, and `OPTIONS`) for DNS rebinding protection (#123).
- Disabled Vite dev-server CORS (`server.cors: false`) in the Starter App template (`templates/app/vite.config.ts`) and regenerated `src/cli/template.ts` (#125).
- Matched Pelen Server `basePath` prefixes segment-wise on percent-decoded segments so uppercase and lowercase hex escapes match consistently while encoded path separators and malformed segments remain invalid (#126).
- Validated `createOriginGuard` options shape at runtime, rejecting `null`, arrays, primitives, functions, and non-plain instances with `TypeError` (#127).

### Fixed

- Validated external `CooldownStore.get()` results in the Router's protected cooldown wrapper so `null` or malformed entries emit `cooldown-store-error` and fall back to local cooldowns instead of throwing `TypeError` (#91).
- Isolated in-flight calls across `attemptRecorder().clear()`, preventing late pre-clear events from leaking into post-clear traces or `unattributed`, marking cross-generation overlaps `concurrent`, and rejecting retired pre-clear traces in `expectRoutes()` (#94).
- Matched production `router.status()` usage reporting in `createTestRouter()` by omitting empty provider `usage` blocks unless `usage` or `budget` is passed explicitly, while keeping `t.usage.records` populated (#95).
- Aligned `scriptedJudge` with `Router.completeObject()` by wrapping fallback-eligible `fail.*` outcomes (`rate_limited`, `provider_unavailable`, `timeout`) into `RoutesExhaustedError` carrying one failed attempt, while retaining individual errors for explicit `Error` entries, terminal failures, `invalid_output`, aborts, and request `timeoutMs` (#97).
- Reserved blocking `KNOWN_MODELS_STALE` errors in `npm run docs:check` for `--live` / weekly drift runs, emitting a non-blocking warning in default PR checks (#106).
- Reconciled overlapping `FallbackLadderEditor` saves and faster Model Override writes in `createAiSettings` so `AiSettingsPanel` and `FallbackLadderEditor` converge on the same revision without reverting newer writes (#144).
- Returned sanitized HTTP 499 (`cache-control: no-store`) and bypassed `onError` on confirmed client disconnect or already-aborted requests in AI Settings handlers, while keeping normal error handling for internal aborts on active requests (#145).
- Added provider-qualified `aria-label` attributes (`Refresh models for <provider>`) to per-provider refresh buttons in `FallbackLadderEditor` (#148).
- Stopped Anthropic `listModels` pagination before `last_id` validation when the 10-page or 1,000-model discovery cap is reached (#149).

## 0.2.0 (2026-12-13)

### Breaking changes

`@pelen/kit` is runtime-agnostic: every `web` Entry Point (the Web-standard Core) runs on Node 22+, Bun, Deno, Cloudflare Workers (no `compatibility_flags` needed) and Vercel Edge. Filesystem, OS and subprocess features moved to three Host Entry Points that run on Node, Bun and Deno. The package now publishes 18 Entry Points (15 `web`, 3 `host`). See [Runtimes](https://pelen.dev/runtimes) and [ADR-0015](docs/adr/0015-web-standard-core-and-capability-named-host-entry-points.md).

| Before | After |
| --- | --- |
| `fileCooldownStore`, type `FileCooldownStoreOptions` from `@pelen/kit/ai` | same names from `@pelen/kit/ai/fs` |
| `loadPromptFile`, `loadPromptDir`, type `LoadPromptFileOptions` from `@pelen/kit/ai` | same names from `@pelen/kit/ai/fs` |
| `opencodeGo({ authFile })` or the implicit `~/.local/share/opencode/auth.json` lookup | `opencodeGo({ credentialSource: openCodeAuthFile({ path }) })`; `openCodeAuthFile` and type `OpenCodeAuthFileOptions` (new) from `@pelen/kit/ai/fs` |
| `fileEvalStore`, type `FileEvalStoreOptions` from `@pelen/kit/eval/server` | same names from `@pelen/kit/eval/fs` |
| `createNativeSystemProbe`, types `NativeSystemProbeDeps`, `ExecFileLike`, `ExecFileOptions`, `ExecFileResult`, `StatFsResult` from `@pelen/kit/system/server` | same names from `@pelen/kit/system/native` |
| `createSystemSampler()` without a `probe` | `createNativeSystemSampler()` (options type `CreateNativeSystemSamplerOptions`, new) from `@pelen/kit/system/native`, or `createSystemSampler({ probe })` |

- The core never reads files implicitly: OpenCode Go's `auth.json` fallback is now opt-in via `credentialSource: openCodeAuthFile()`. Passing `authFile` is a type error (`never`) and is rejected at runtime with a migration message.
- `createSystemSampler` in `@pelen/kit/system/server` requires an explicit `probe`.
- `@pelen/kit/ai`, `@pelen/kit/chat/server`, `@pelen/kit/system/server`, `@pelen/kit/eval/server` and `@pelen/kit/rpc/server` are Web-standard: none imports `node:*` built-ins or references Node globals, so Cloudflare Workers no longer need `nodejs_compat`.

### Added

- Custom Parts stream via the `custom` chat event with in-place updates. Tools can return cards with `toolCustomResult`, and tools and `onTurnStart` can publish live updates with `emitCustomPart`. Sessions restore cards from `displayParts`. The tRPC layer validates cards with `CustomPartSchema` and `UiMessagePartSchema`. See [ADR-0019](docs/adr/0019-custom-chat-parts-and-renderer-registry.md).
- `ChatPanel`, `ChatThread`, `ChatMessage`, and `ChatSidebar` accept `ChatRendererProps` (`renderers`, `toolRenderers`, `renderMedia`, and `onAction`). The demo includes a job proposal with an action button and a progress card. See [ADR-0019](docs/adr/0019-custom-chat-parts-and-renderer-registry.md).
- The [Pelen Server](https://pelen.dev/server) `web` Entry Point (`@pelen/kit/server`) exports `createPelenServer`, `chatFeature`, `aiSettingsFeature`, `systemFeature`, `evalFeature` and `chatRoute` ([ADR-0017](docs/adr/0017-pelen-server-composer-entry-point.md), #84). Features and Custom Routes share `authorize`, `onError`, uniform `{ error: { code, message, retryable } }` JSON errors and a built-in Origin Guard for CSRF protection. Omitting `authorize` leaves the server open. Returning `null` or `undefined` rejects the request with HTTP 401. The `/health` and `/version` endpoints are public.
- Endpoint Helpers `chatEndpoints`, `systemEndpoints`, `evalEndpoints` and `pelenEndpoints` default to the `/api` API Base. SolidJS apps can share that base through `PelenApiProvider` and `usePelenApi` in `@pelen/kit/ui` (#84).
- The Scaffold CLI (`pelen create <dir>`) generates a Vite, SolidJS, Tailwind v4 and Hono Starter App with Offline Mode for Node, Bun and Deno. The demo server (`demo/server`) now uses `createPelenServer` (#84).
- The [TSDoc standard](docs/tsdoc-style.md) covers 100% of public exports across all 18 Entry Points. The `npm run docs:coverage` gate checks the built declarations and compiles TypeScript `@example` blocks ([ADR-0018](docs/adr/0018-built-declaration-api-model.md), #83).
- The generated [API Reference](https://pelen.dev/api) lists supported runtimes, signatures and examples for each Entry Point. Its Markdown pages also appear in [llms-full.txt](https://pelen.dev/llms-full.txt) (#83).

- `@pelen/kit/testing` runs the real router with scripted providers and a Test Clock on every supported Runtime. Inject a `Clock` into the router and share its time source with in-memory cooldown and chat session stores.

- Host Entry Points `@pelen/kit/ai/fs` (Host Capability `fs`), `@pelen/kit/eval/fs` (`fs`) and `@pelen/kit/system/native` (`os`, `fs`, `child_process`), classified in the Entry Point Manifest (`scripts/lib/entry-points.mjs`).
- Env Source: `readEnv(name, env)`, the `EnvSource` type, `RouterConfig.env`, `pelen().env(env)` and per-provider `env`. An Env Source is a record (`process.env`, `Bun.env`, Workers bindings), an object with `.get(name)` (`Deno.env`, a `Map`) or a lookup function. Without one, pelen reads `Deno.env`, then `process.env`, then `Bun.env`.
- Credential Source: lazy per-provider `credentialSource` (`CredentialSource`, `CredentialSourceContext`), consulted at request time after `apiKey` and the Env Source; `openCodeAuthFile()` in `@pelen/kit/ai/fs`.
- `PelenError.hint`: missing-key `auth` errors name the checked sources (never secret values), such as `--allow-env=OPENAI_API_KEY` on Deno.
- `createNativeSystemSampler` and `CreateNativeSystemSamplerOptions` in `@pelen/kit/system/native`.
- Runtimes docs page at https://pelen.dev/runtimes with a manifest-checked runtime matrix and per-Runtime server examples.

### Changed

- The `exports-documented` check in `npm run docs:check` now counts public exports documented in the generated API Reference (#83).

### Runtime support

- Node 22.13+, Bun 1.2+, Deno 2.1+, Cloudflare Workers and Vercel Edge for every `web` Entry Point; Node, Bun and Deno for Host Entry Points.
- `tests/boundaries.test.ts` fails on any `node:*`/built-in import or Node global in a `web` Entry Point (`src/ai/env.ts` is the sole env-global exemption).
- `npm run verify:package` installs the packed tarball into Bun-only, Deno and edge (Web-globals-only) consumers; select them with `--runtimes=bun,deno,edge`, fail on a missing binary with `--require-runtimes`, skip the standard consumers with `--runtime-only`. `npm run test:deno` and `bun --bun run test:bun` run the Node test project on Deno and Bun.
- On Bun, serve chat with `Bun.serve({ idleTimeout: 30, fetch })`: Bun's default 10-second idle timeout is shorter than the 15-second chat heartbeat.
