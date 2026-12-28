# Implementation Plan: Chat Settings Component and Voice Unification

Spec: `docs/specs/2026-12-28-chat-settings-unify-design.md`

## Task 1: `createChatSettings`, `ChatSettingsProvider`, `ChatSettingsPanel`, i18n, and `ChatLauncher`/`ChatPanel` integration

- **Files to create:**
  - `src/ui/chat/chat-settings.tsx` (`DEFAULT_CHAT_SETTINGS_STORAGE_KEY`, `ChatSettingsState`, `CreateChatSettingsOptions`, `ChatSettingsController`, `createChatSettings`, `ChatSettingsProviderProps`, `ChatSettingsProvider`, `useChatSettings`)
  - `src/ui/chat/chat-settings-panel.tsx` (`ChatSettingsPanelSections`, `ChatSettingsPanelProps`, `ChatSettingsPanel`)
  - `tests/ui/chat-settings.test.tsx` (comprehensive jsdom/Solid unit tests covering defaults, `localStorage` persistence & corrupt-JSON fallback, `ChatSettingsProvider` propagation, `ChatLauncher` visibility & `--pelen-launcher-inset` cleanup, `ChatPanel` upload hiding & STT hiding + active recording cancellation, `ChatSettingsPanel` conditional `VoiceSettingsCard` rendering when STT is toggled, `sections` flags, and `PelenApiProvider` auto-fetch for server voice settings)
- **Files to modify:**
  - `src/ui/i18n/types.ts`, `src/ui/i18n/en.ts`, `src/ui/i18n/de.ts` (add `PelenUiChatSettingsMessages` under `chatSettings`)
  - `src/ui/chat/chat-launcher.tsx` (honor `useChatSettings()?.showFloatingButton()`)
  - `src/ui/chat/chat-panel.tsx` (honor `useChatSettings()?.allowAttachments()` and `useChatSettings()?.sttEnabled()`, cancelling active voice on disable)
  - `src/ui/index.ts` (export all new public symbols with complete TSDoc)
  - `tests/ui/public-api.test.tsx` and `tests/ui/__snapshots__/public-api.test.tsx.snap`
  - `tests/ui/i18n.test.tsx` (verify EN/DE `chatSettings` localization)
- **Verification:** `npx vitest run tests/ui/chat-settings.test.tsx tests/ui/chat-launcher.test.tsx tests/ui/chat-surfaces.test.tsx tests/ui/chat-attachment-components.test.tsx tests/ui/i18n.test.tsx tests/ui/public-api.test.tsx`

## Task 2: Remove embedded `VoiceSettingsCard` and voice props from `AiSettingsPanel` (Breaking Change)

- **Files to modify:**
  - `src/ui/ai/ai-settings-panel.tsx` (remove `voice` from `AiSettingsPanelSections`, remove `voiceController`, `voiceCardProps`, `voiceClient`, `onVoiceSettingsSaved` from `AiSettingsPanelProps`, remove embedded `<VoiceSettingsCard>` render and unused imports)
  - `tests/ui/ai-settings.test.tsx` (remove/update tests asserting embedded `VoiceSettingsCard` inside `AiSettingsPanel`; ensure remaining `AiSettingsPanel` tests pass)
  - `tests/ui/public-api.test.tsx` (verify exports remain consistent)
- **Verification:** `npx vitest run tests/ui/ai-settings.test.tsx tests/ui/ai-settings-usage.test.tsx tests/ui/voice/voice-settings-card.test.tsx`

## Task 3: Wire `ChatSettingsProvider` and `ChatSettingsPanel` in `demo/` and update E2E journeys

- **Files to modify:**
  - `demo/src/app.tsx` (wrap workspace chat surfaces in `<ChatSettingsProvider>`)
  - `demo/src/views/SettingsView.tsx` (add `"Chat"` tab rendering `<ChatSettingsPanel voiceController={props.voice} />`, remove `voiceController` from `<AiSettingsPanel />`)
  - `tests/e2e/settings.e2e.ts` (update voice settings journey to open the `"Chat"` tab, test toggling Floating chat button, File uploads, and Speech-to-text gating `VoiceSettingsCard`, and verify effect on `/chat` and floating launcher)
- **Verification:** `npm run typecheck && npm run lint && npx vitest run --project jsdom`

## Task 4: Synchronize `GLOSSARY.md`, `skills/`, `site/`, `templates/app/`, and Verification Matrix

- **Files to modify:**
  - `GLOSSARY.md` (document `ChatSettingsPanel`, `ChatSettingsProvider`, `createChatSettings`; update `AiSettingsPanel` and `VoiceSettingsCard` notes)
  - `skills/pelen-ui/SKILL.md` (document `ChatSettingsPanel`, `ChatSettingsProvider`, `createChatSettings`; update `AiSettingsPanel` notes)
  - `site/content/components.json`, `site/content/components.md`, `site/content/chat.md`, `site/content/ai.md`
  - `site/src/registry/previews.tsx` (add `ChatSettingsPanel` preview and update `AiSettingsPanel` preview if it uses voice props)
  - `templates/app/` (check if any file references removed `AiSettingsPanel` voice props; if changed, run `npm run template:write`)
  - `scripts/lib/verification-matrix.mjs` + `tests/scripts/verification-matrix.test.ts` (if any new paths are unclassified)
- **Verification:** `npm run build && npm run docs:coverage && npm run docs:check && npm run site:build && npm run guard && npm run lint`
