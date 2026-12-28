# Chat Settings Component and Voice Unification Design

auto-approve: true ("I approve your decision go full auto mode and implement this and orchestrate all follow ups in auto mode fully autonomously")

## Purpose

Streamline chat view and side panel settings into a single dedicated `ChatSettingsPanel` component backed by reactive `createChatSettings` / `ChatSettingsProvider` state, and unify speech-to-text (STT) settings with chat settings by moving `VoiceSettingsCard` out of `AiSettingsPanel` into `ChatSettingsPanel`.

The three user-facing toggles exposed in the UI are:
1. **Floating chat button** (`showFloatingButton`): controls whether `<ChatLauncher>` is visible.
2. **File uploads** (`allowAttachments`): controls whether file attachment uploads are enabled in `<ChatPanel>` / `<ChatComposer>`.
3. **Speech-to-text** (`sttEnabled`): controls whether STT / microphone input is active in `<ChatPanel>` / `<ChatComposer>`, and conditionally renders `<VoiceSettingsCard>` when active.

## Approaches Considered

### Approach A (Chosen): Dedicated `ChatSettingsPanel` + `ChatSettingsProvider`, moving `VoiceSettingsCard` out of `AiSettingsPanel`, keeping `ChatPanel` / `ChatSidebar` / `ChatLauncher` composable
- **Pros:**
  - Clean separation of concerns: `AiSettingsPanel` owns AI providers, model override, fallback ladder, and model manager; `ChatSettingsPanel` owns chat UI preferences and STT (`VoiceSettingsCard`).
  - Apps without chat voice (like `brrrr` and `musy`) no longer need `sections={{ voice: false }}` on `AiSettingsPanel`.
  - Wrapping an app in `<ChatSettingsProvider>` automatically propagates all 3 toggles to `<ChatLauncher>`, full-page `<ChatPanel variant="page">`, and side-panel `<ChatSidebar><ChatPanel variant="drawer" /></ChatSidebar>` with zero prop drilling.
  - Preserves layout composability for apps with specialized chat surfaces (e.g. `voka`'s card-aware tutor drawer + separate full-page chat, `art-attack`'s lazy `StudioChatPanel`, `demo/`'s responsive `ChatSessionList`).
  - `VoiceSettingsCard` remains exported for standalone use while `ChatSettingsPanel` embeds it when `sttEnabled` is `true`.
- **Cons:**
  - Breaking change on `AiSettingsPanel` (removes `sections.voice`, `voiceController`, `voiceCardProps`, `voiceClient`, `onVoiceSettingsSaved`). Explicitly approved by user, with autonomous follow-up upgrades across all downstream projects.

### Approach B (Rejected): Keep `VoiceSettingsCard` inside `AiSettingsPanel` and add a separate `ChatSettingsCard`
- Splits chat and STT settings across two components/tabs and contradicts gating the STT settings card behind the STT active toggle.

### Approach C (Rejected): Merge `ChatPanel` + `ChatSidebar` + `ChatLauncher` into a single monolithic component
- Breaks apps that compose multiple drawers, route-specific full-page chat views with session sidebars, or custom launchers inside sheets.

## Architecture & Public API

### 1. `src/ui/chat/chat-settings.tsx`
- `DEFAULT_CHAT_SETTINGS_STORAGE_KEY = "pelen-chat-settings"`
- `ChatSettingsState`:
  - `showFloatingButton: boolean` (default `true`)
  - `allowAttachments: boolean` (default `true`)
  - `sttEnabled: boolean` (default `true`)
- `CreateChatSettingsOptions`: `{ defaults?: Partial<ChatSettingsState>; storageKey?: string; persist?: boolean }`
- `ChatSettingsController`:
  - Accessors: `showFloatingButton`, `allowAttachments`, `sttEnabled`, `settings`
  - Mutators: `setShowFloatingButton(enabled)`, `setAllowAttachments(enabled)`, `setSttEnabled(enabled)`, `update(patch)`, `reset()`
- `createChatSettings(options?)`: SSR-safe, `localStorage`-backed (when `persist !== false`), resilient to corrupt JSON, partial objects, and storage errors.
- `ChatSettingsProvider`: Solid context provider accepting either an explicit `settings: ChatSettingsController` or `{ defaults, storageKey, persist }` to create one internally.
- `useChatSettings()`: returns the nearest `ChatSettingsController` or `undefined`.

### 2. `src/ui/chat/chat-settings-panel.tsx`
- `ChatSettingsPanelSections`: `{ floatingButton?: boolean; attachments?: boolean; stt?: boolean }` (all default `true`).
- `ChatSettingsPanelProps`:
  - `settings?: ChatSettingsController`, `defaults?: Partial<ChatSettingsState>`, `storageKey?: string`, `persist?: boolean`
  - `sections?: ChatSettingsPanelSections`
  - `voiceController?: VoiceController`
  - `voiceSettings?: AiVoiceSettingsSnapshot`
  - `allProviders?: readonly AiProviderStatus[]`
  - `voiceClient?: AiVoiceSettingsClient | null`
  - `onVoiceSettingsSaved?: (snapshot: AiSettingsSnapshot) => void`
  - `voiceCardProps?: Omit<VoiceSettingsCardProps, "controller" | "voiceSettings" | "allProviders" | "voiceClient" | "onVoiceSettingsSaved">`
  - `endpoint?: string`, `apiBase?: string`, `fetch?: typeof fetch` (auto-loads server voice settings via `createAiSettings` using the same target precedence as `AiSettingsPanel`: explicit `voiceSettings` > `endpoint` > `apiBase` > `PelenApiProvider`)
  - `class?: string`
- Renders:
  1. A `Card` containing accessible `Switch` rows for enabled sections (`floatingButton`, `attachments`, `stt`).
  2. When `sections?.stt !== false` AND `sttEnabled()` is `true`: renders `<VoiceSettingsCard>` below the preferences card with wired voice controller and server voice settings.
  3. When `sttEnabled` is toggled from `true` to `false`: calls `props.voiceController?.cancel()` to stop any active recording/transcription immediately.

### 3. Consumer Integration
- **`ChatLauncher` (`src/ui/chat/chat-launcher.tsx`)**:
  - Reads `useChatSettings()`. Effective hidden state is `Boolean(props.hidden) || (chatSettings !== undefined && !chatSettings.showFloatingButton())`.
  - When hidden via `chatSettings`, launcher inset (`--pelen-launcher-inset`) is cleared cleanly, matching `hidden={true}`.
- **`ChatPanel` (`src/ui/chat/chat-panel.tsx`)**:
  - Reads `useChatSettings()`.
  - When `chatSettings` has `allowAttachments() === false`: forwards `allowAttachments: false` and `onAttach: undefined` to `ChatComposer` (disabling new file uploads in both managed-upload and explicit-callback modes while keeping any already-attached items removable).
  - When `chatSettings` has `sttEnabled() === false`: omits `voice` and `micSlot` from `ChatComposer` and cancels any active `props.composer?.voice?.onCancel?.()` via `createEffect`.
- **`AiSettingsPanel` (`src/ui/ai/ai-settings-panel.tsx`) [Breaking Change]**:
  - Removes `voice?: boolean` from `AiSettingsPanelSections`.
  - Removes `voiceController`, `voiceCardProps`, `voiceClient`, `onVoiceSettingsSaved` from `AiSettingsPanelProps`.
  - Removes the embedded `<VoiceSettingsCard>` block from `AiSettingsPanel`.

### 4. Localization (`src/ui/i18n/`)
- Add `PelenUiChatSettingsMessages` (`chatSettings` namespace in `PelenUiMessages`) with complete `en` and `de` translations.

### 5. Demo, Docs, Skills, Glossary, Templates
- **`demo/`**: wrap `Workspace` in `<ChatSettingsProvider>`, add a `"Chat"` tab in `SettingsView.tsx` rendering `<ChatSettingsPanel voiceController={props.voice} />`, and remove `voiceController` from `<AiSettingsPanel />`.
- **Docs & Skills**: update `GLOSSARY.md`, `skills/pelen-ui/SKILL.md`, `site/content/components.json`, `site/content/components.md`, `site/content/chat.md`, `site/content/ai.md`, `site/src/registry/previews.tsx`, and `templates/app/` if affected.

## Assumptions (auto-approved)

1. All three toggles default to `true` so existing apps keep floating button, uploads, and STT active until toggled off.
2. Breaking `AiSettingsPanel` by removing its embedded voice props/section is desired and cleaner than duplicating voice settings in two panels.
3. `VoiceSettingsCard` stays exported from `@pelen/kit/ui` for standalone use.
4. `ChatSettingsProvider` is optional: components work standalone without a provider, and automatically connect when wrapped in one.

## Verification Plan

- **V0**: `npm run guard`, `npm run lint`, `npm run build && npm run docs:check`
- **V1**: Failing-first Vitest tests (`tests/ui/chat-settings.test.tsx`, updated `tests/ui/ai-settings.test.tsx`, `tests/ui/public-api.test.tsx`, `tests/ui/i18n.test.tsx`), `npm run typecheck`, `npm run test`, `npm run docs:coverage`
- **V2 / V3**: Demo Playwright journeys (`tests/e2e/settings.e2e.ts`, `tests/e2e/chat.e2e.ts`) + `--shots --before` on affected surfaces, inspect all screenshots, publish via `npm run verify:publish-media`
- **V6**: `npx vitest run tests/site tests/skills`, `npm run site:build`, `npm run guard:bundle -- --bundle site/dist`
- **V8**: `npm run verify:package`
- **V9**: Cleanup check via `npm run verify:check`
