import { vi } from "vitest";
import type {
  AiCapability,
  AiCapabilityState,
  AiRoute,
  AiSettingsClient,
  AiSettingsSnapshot,
} from "../../../src/chat/index.js";

const deployment: AiRoute[] = [
  { provider: "anthropic", model: "claude-x" },
  { provider: "openai", model: "gpt-x" },
  { provider: "opencode-go", model: "deepseek-v4" },
];

export const chatState: AiCapabilityState = {
  capability: "chat",
  editable: true,
  effective: { provider: "anthropic", model: "claude-x" },
  effectiveStatus: { state: "ready" },
  providers: [
    { id: "anthropic", state: "ready" },
    { id: "openai", state: "cooldown", cooldownUntil: "2026-12-06T21:00:00.000Z" },
    { id: "opencode-go", state: "unconfigured" },
  ],
  catalog: [
    { provider: "anthropic", model: "claude-x", label: "Claude X", capabilities: ["vision", "tools", "json"] },
    { provider: "anthropic", model: "claude-sonnet", label: "Claude Sonnet", capabilities: ["tools", "json"] },
    { provider: "openai", model: "gpt-x", label: "GPT X", capabilities: ["vision"] },
    { provider: "openai", model: "gpt-mini", label: "GPT Mini", capabilities: ["tools"] },
    { provider: "opencode-go", model: "deepseek-v4", label: "DeepSeek V4", capabilities: ["json"] },
  ],
  routes: [
    { ...deployment[0]!, state: "ready" },
    { ...deployment[1]!, state: "cooldown", cooldownUntil: "2026-12-06T21:00:00.000Z" },
    { ...deployment[2]!, state: "unconfigured" },
  ],
  ladder: { revision: "r1", deployment, saved: null, invalid: false },
};

export const embeddingState: AiCapabilityState = {
  capability: "embedding",
  editable: true,
  effective: { provider: "lmstudio", model: "qwen-embed" },
  effectiveStatus: { state: "ready" },
  providers: [
    { id: "lmstudio", kind: "openai-compatible", state: "ready" },
    { id: "openai", kind: "openai", state: "unconfigured" },
  ],
  catalog: [
    { provider: "lmstudio", model: "qwen-embed", label: "Qwen Embed", capabilities: [], loaded: true, space: "qwen-embed", dimensions: 4096 },
    { provider: "lmstudio", model: "nomic-embed", label: "Nomic Embed", capabilities: [], loaded: false, space: "nomic-embed", dimensions: 768 },
    { provider: "openai", model: "text-embedding-x", label: "Embedding X", capabilities: [], space: "text-embedding-x" },
  ],
  routes: [{ provider: "lmstudio", model: "qwen-embed", state: "ready" }],
  ladder: {
    revision: "e1",
    deployment: [{ provider: "lmstudio", model: "qwen-embed" }],
    saved: null,
    invalid: false,
  },
};

/** Chat settings of a server with three providers and no saved ladder. */
export const defaultsSnapshot: AiSettingsSnapshot = {
  capabilities: { chat: chatState },
  providers: [
    { id: "anthropic", label: "Anthropic", state: "ready" },
    { id: "openai", label: "OpenAI", state: "cooldown", cooldownUntil: "2026-12-06T21:00:00.000Z" },
    { id: "opencode-go", label: "OpenCode Go", state: "unconfigured" },
  ],
  models: {
    editable: true,
    disabled: [],
    inUse: deployment.map((route) => ({ ...route, capability: "chat" as const })),
  },
  updatedAt: "2026-12-06T20:00:00.000Z",
};

/** Replaces parts of one capability, or adds the capability. */
export function withCapability(
  snapshot: AiSettingsSnapshot,
  capability: AiCapability,
  patch: Partial<AiCapabilityState>,
): AiSettingsSnapshot {
  const base = snapshot.capabilities[capability] ?? { ...embeddingState, capability };
  return { ...snapshot, capabilities: { ...snapshot.capabilities, [capability]: { ...base, ...patch } } };
}

/** Chat and speech-to-text settings; Gemini is a transcription provider without a key. */
export const voiceSnapshot: AiSettingsSnapshot = {
  ...withCapability(defaultsSnapshot, "transcription", {
    effective: { provider: "openai", model: "gpt-4o-mini-transcribe" },
    providers: [
      { id: "openai", kind: "openai", state: "ready" },
      { id: "gemini", kind: "gemini", state: "unconfigured" },
    ],
    catalog: [
      { provider: "openai", model: "gpt-4o-mini-transcribe", label: "GPT-4o mini Transcribe", capabilities: [], default: true },
      { provider: "openai", model: "gpt-4o-transcribe", label: "GPT-4o Transcribe", capabilities: [] },
      { provider: "gemini", model: "gemini-2.5-flash", label: "Gemini 2.5 Flash", capabilities: [], default: true },
    ],
    routes: [
      { provider: "openai", model: "gpt-4o-mini-transcribe", state: "ready" },
      { provider: "gemini", model: "gemini-2.5-flash", state: "unconfigured" },
    ],
    ladder: {
      revision: "t1",
      deployment: [
        { provider: "openai", model: "gpt-4o-mini-transcribe" },
        { provider: "gemini", model: "gemini-2.5-flash" },
      ],
      saved: null,
      invalid: false,
    },
  }),
  providers: [...defaultsSnapshot.providers, { id: "gemini", label: "Google Gemini", state: "unconfigured" }],
};

/** What the server answers after it saved `routes` as the ladder of `capability`. */
export function withSavedLadder(
  snapshot: AiSettingsSnapshot,
  capability: AiCapability,
  routes: readonly AiRoute[] | null,
): AiSettingsSnapshot {
  const ladder = snapshot.capabilities[capability]!.ladder!;
  const active = routes ?? ladder.deployment;
  return withCapability(snapshot, capability, {
    effective: active[0]!,
    routes: active.map((route) => ({ ...route, state: "ready" })),
    ladder: { ...ladder, revision: `${ladder.revision}+`, saved: routes, invalid: false },
  });
}

export const savedSnapshot = withSavedLadder(defaultsSnapshot, "chat", [
  { provider: "openai", model: "gpt-x" },
  { provider: "anthropic", model: "claude-x" },
]);

/** AI Settings client with spies, which answers like a server that holds `initial`. */
export function fakeSettingsClient(
  initial: AiSettingsSnapshot = defaultsSnapshot,
  overrides: Partial<AiSettingsClient> = {},
) {
  let current = initial;
  return {
    get: vi.fn(overrides.get ?? (async () => current)),
    saveLadder: vi.fn<AiSettingsClient["saveLadder"]>(overrides.saveLadder ?? (async ({ capability, routes }) =>
      (current = withSavedLadder(current, capability, routes)))),
    models: vi.fn<AiSettingsClient["models"]>(overrides.models ?? (async ({ capability, provider }) => ({
      capability,
      provider,
      models: (current.capabilities[capability]?.catalog ?? [])
        .filter((row) => row.provider === provider)
        .map((row) => ({ ...row, source: "catalog" as const })),
      issues: [],
      checkedAt: null,
    }))),
    setModelEnabled: vi.fn<AiSettingsClient["setModelEnabled"]>(
      overrides.setModelEnabled ?? (async ({ provider, model, enabled }) => {
        const disabled = current.models.disabled.filter((route) => route.provider !== provider || route.model !== model);
        return (current = {
          ...current,
          models: { ...current.models, disabled: enabled ? disabled : [...disabled, { provider, model }] },
        });
      }),
    ),
  } satisfies AiSettingsClient;
}
