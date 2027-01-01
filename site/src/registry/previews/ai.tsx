import {
  AiCapabilityCard,
  AiSettingsPanel,
  CostBadge,
  FallbackLadderEditor,
  ModelManager,
  ModelPicker,
  ProviderStatusList,
  UsageCostPanel,
  VoiceSettingsCard,
  createMemoryModelStore,
  type AiModelsController,
  type AiProviderDiscoveryState,
} from "@pelen/kit/ui";
import type {
  AiCapabilityModel,
  AiCatalogModel,
  AiLadderCapability,
  AiLadderClient,
  AiLadderState,
  AiModelOverride,
  AiModelSettings,
  AiProviderModels,
  AiProviderStatus,
  AiSettingsClient,
  AiSettingsSnapshot,
  AiVoiceSettingsSnapshot,
  UsageClient,
  UsageSnapshot,
} from "@pelen/kit/chat";
import { createSignal, type Component } from "solid-js";
import { demoSnapshot, withOverride } from "../demo-data.js";
import { DEMO_VOICE_SETTINGS, usePreviewToast } from "./shared.js";

export function DemoAiSettings() {
  const [snapshot, setSnapshot] = createSignal(demoSnapshot);
  return <AiSettingsPanel class="w-full" snapshot={snapshot()} onSaveOverride={override => { setSnapshot(s => withOverride(s, override)); }}
    onResetOverride={() => { setSnapshot(s => withOverride(s, null)); }} onRefresh={() => { setSnapshot(s => ({...s, updatedAt: new Date().toISOString()})); }} />;
}

const EMBEDDING_CATALOG: readonly AiCapabilityModel[] = [
  { provider: "openai", model: "text-embedding-3-small", label: "Text Embedding 3 Small", description: "Low-cost general-purpose text embeddings.", dimensions: 1536, default: true, capabilities: [] },
  { provider: "openai", model: "text-embedding-3-large", label: "Text Embedding 3 Large", description: "Higher-accuracy text embeddings.", dimensions: 3072, capabilities: [] },
  { provider: "lmstudio", model: "text-embedding-nomic-embed-text-v1.5", label: "Nomic Embed Text v1.5", description: "Runs on your own machine.", dimensions: 768, loaded: false, default: true, capabilities: [] },
];

/** In-memory AI Settings client whose embedding ladder can be edited, without a server. */
function createEmbeddingDemoClient(): AiSettingsClient {
  const deployment: AiModelOverride[] = [{ provider: "openai", model: "text-embedding-3-small" }];
  let saved: AiModelOverride[] | null = null;
  let revision = 0;
  const snapshot = (): AiSettingsSnapshot => {
    const routes = (saved ?? deployment).map((route) => ({ ...route, state: "ready" as const }));
    return {
      ...demoSnapshot,
      capabilities: {
        embedding: {
          editable: true,
          effective: { provider: routes[0]!.provider, model: routes[0]!.model },
          effectiveStatus: { state: "ready" },
          override: null,
          providers: [
            { id: "openai", label: "OpenAI", state: "ready", defaultModel: "text-embedding-3-small" },
            { id: "lmstudio", label: "LM Studio", state: "ready", defaultModel: "text-embedding-nomic-embed-text-v1.5" },
          ],
          catalog: [...EMBEDDING_CATALOG],
          routes,
          ladder: { revision: String(revision), deployment, saved, invalid: false },
        },
      },
    };
  };
  const models = (capability: AiLadderCapability, provider: string) => Promise.resolve({
    capability,
    provider,
    models: EMBEDDING_CATALOG
      .filter((entry) => entry.provider === provider)
      .map((entry) => ({ ...entry, source: "catalog" as const })),
    issues: [],
    checkedAt: null,
  });
  return {
    get: () => Promise.resolve(snapshot()),
    save: () => Promise.resolve(snapshot()),
    reset: () => Promise.resolve(snapshot()),
    capabilities: {
      save: ({ routes }) => {
        saved = routes && [...routes];
        revision += 1;
        return Promise.resolve(snapshot());
      },
      models,
      refreshModels: models,
    },
  };
}

function AiCapabilityCardPreview() {
  const client = createEmbeddingDemoClient();
  return <AiCapabilityCard class="w-full" capability="embedding" client={client} />;
}

function Picker() {
  const [snapshot, setSnapshot] = createSignal(demoSnapshot);
  return <ModelPicker source={snapshot().source} current={snapshot().override} quickPicks={snapshot().quickPicks} catalog={snapshot().catalog}
    onSave={override => {setSnapshot(s => withOverride(s, override));}} onReset={() => {setSnapshot(s => withOverride(s, null));}} />;
}

function ModelManagerPreview() {
  const showToast = usePreviewToast();
  const providers: readonly AiProviderStatus[] = [
    { id: "anthropic", label: "Anthropic", state: "ready", ladderIndex: 0 },
    { id: "openai", label: "OpenAI", state: "ready", ladderIndex: 1 },
    { id: "gemini", label: "Google Gemini", state: "ready", ladderIndex: 2 },
  ];
  const catalog: readonly AiCatalogModel[] = [
    { provider: "anthropic", model: "claude-sonnet-5-5", label: "Claude Sonnet 5.5", capabilities: ["vision", "tools", "json"] },
    { provider: "anthropic", model: "claude-haiku-4-5", label: "Claude Haiku 4.5", capabilities: ["vision", "tools"] },
    { provider: "openai", model: "gpt-6.2-sol", label: "GPT-6.2 Sol", capabilities: ["vision", "tools", "json"] },
    { provider: "openai", model: "gpt-6-luna", label: "GPT-6 Luna", capabilities: ["tools", "json"] },
    { provider: "gemini", model: "gemini-3.8-flash", label: "Gemini 3.8 Flash", capabilities: ["vision", "tools", "json"] },
  ];
  const makeResult = (provider: string, checkedAt: string): AiProviderModels => ({
    provider,
    models: catalog
      .filter((entry) => entry.provider === provider)
      .map((entry) => ({
        ...entry,
        source: entry.model === "gpt-6.2-sol" || entry.model === "gemini-3.8-flash" ? "live" : "catalog",
      })),
    issues: [],
    checkedAt,
  });
  const initialCheckedAt = new Date().toISOString();
  const [entries, setEntries] = createSignal<Record<string, AiProviderDiscoveryState>>({
    anthropic: { result: makeResult("anthropic", initialCheckedAt), loading: false, refreshing: false, failed: false },
    openai: { result: makeResult("openai", initialCheckedAt), loading: false, refreshing: false, failed: false },
    gemini: { result: makeResult("gemini", initialCheckedAt), loading: false, refreshing: false, failed: false },
  });
  const [disabled, setDisabled] = createSignal<readonly AiModelOverride[]>([
    { provider: "anthropic", model: "claude-haiku-4-5" },
  ]);
  const modelSettings = (): AiModelSettings => ({
    editable: true,
    disabled: disabled(),
    inUse: [
      { provider: "anthropic", model: "claude-sonnet-5-5", usedBy: "ladder" },
      { provider: "openai", model: "gpt-6-luna", usedBy: "override" },
    ],
  });
  const models: AiModelsController = {
    entry: (provider) => entries()[provider] ?? { loading: false, refreshing: false, failed: false },
    ensure: () => {},
    async refresh(provider) {
      const checkedAt = new Date().toISOString();
      setEntries((prev) => ({
        ...prev,
        [provider]: { result: makeResult(provider, checkedAt), loading: false, refreshing: false, failed: false },
      }));
    },
    async setEnabled({ provider, model, enabled }) {
      setDisabled((prev) => {
        const rest = prev.filter((item) => !(item.provider === provider && item.model === model));
        return enabled ? rest : [...rest, { provider, model }];
      });
      showToast({ title: enabled ? "Model enabled" : "Model disabled", description: `${provider}/${model}` });
      return true;
    },
    pending: () => false,
    error: () => undefined,
  };
  return (
    <ModelManager
      class="w-full"
      providers={providers}
      catalog={catalog}
      modelSettings={modelSettings()}
      models={models}
    />
  );
}

function Providers() {
  const showToast = usePreviewToast();
  return <ProviderStatusList ladder={demoSnapshot.ladder} providers={demoSnapshot.providers} onRefresh={() => { showToast({ title: "Status refreshed" }); }} />;
}

function LadderEditorPreview() {
  const showToast = usePreviewToast();
  let rev = 1;
  const deployment = [
    { provider: "anthropic", model: "claude-sonnet-5-5" },
    { provider: "openai", model: "gpt-6-luna" },
    { provider: "opencode-go", model: "glm-5.4" },
  ];
  const [state, setState] = createSignal<AiLadderState>({
    revision: `rev-${rev}`,
    deployment,
    saved: null,
    invalid: false,
  });
  const modelsFor = (provider: string) => ({
    provider,
    models: demoSnapshot.catalog
      .filter((entry) => entry.provider === provider)
      .map((entry) => ({
        ...entry,
        source: (entry.provider === "anthropic" ? "live" : "catalog") as "live" | "catalog",
      })),
    issues: [],
    checkedAt: new Date().toISOString(),
  });
  const client: AiLadderClient = {
    async save(input) {
      rev += 1;
      const next: AiLadderState = {
        revision: `rev-${rev}`,
        deployment,
        saved: input.routes ? [...input.routes] : null,
        invalid: false,
      };
      setState(next);
      showToast({ title: input.routes ? "Fallback ladder saved" : "Fallback ladder reset" });
      return { ...demoSnapshot, ladderSettings: next, updatedAt: new Date().toISOString() };
    },
    async models(provider) {
      return modelsFor(provider);
    },
    async refreshModels(provider) {
      return modelsFor(provider);
    },
  };
  return (
    <FallbackLadderEditor
      class="w-full"
      state={state()}
      providers={demoSnapshot.providers}
      activeOverride={null}
      client={client}
    />
  );
}

function CostBadgePreview() {
  return (
    <div class="flex flex-wrap items-center gap-2">
      <CostBadge costUsd={0.042} tokens={12_400} />
      <CostBadge costUsd={0.18} tokens={48_900} costIncomplete />
      <CostBadge costUsd={0} tokens={0} />
    </div>
  );
}

const DEMO_USAGE_SNAPSHOT: UsageSnapshot = {
  generatedAt: Date.now(),
  query: {},
  totals: {
    requests: 148,
    inputTokens: 412_000,
    outputTokens: 96_400,
    totalTokens: 508_400,
    cachedInputTokens: 164_000,
    estimatedCostUsd: 2.34,
  },
  byProvider: [
    {
      key: "anthropic",
      requests: 82,
      inputTokens: 240_000,
      outputTokens: 54_000,
      totalTokens: 294_000,
      cachedInputTokens: 112_000,
      estimatedCostUsd: 1.56,
    },
    {
      key: "openai",
      requests: 44,
      inputTokens: 118_000,
      outputTokens: 28_400,
      totalTokens: 146_400,
      cachedInputTokens: 38_000,
      estimatedCostUsd: 0.62,
    },
    {
      key: "gemini",
      requests: 22,
      inputTokens: 54_000,
      outputTokens: 14_000,
      totalTokens: 68_000,
      cachedInputTokens: 14_000,
      estimatedCostUsd: 0.16,
    },
  ],
  byModel: [
    {
      key: "claude-sonnet-5-5",
      requests: 82,
      inputTokens: 240_000,
      outputTokens: 54_000,
      totalTokens: 294_000,
      estimatedCostUsd: 1.56,
    },
    {
      key: "gpt-6-luna",
      requests: 44,
      inputTokens: 118_000,
      outputTokens: 28_400,
      totalTokens: 146_400,
      estimatedCostUsd: 0.62,
    },
    {
      key: "gemini-3.8-flash",
      requests: 22,
      inputTokens: 54_000,
      outputTokens: 14_000,
      totalTokens: 68_000,
      estimatedCostUsd: 0.16,
    },
  ],
  byScope: [
    {
      key: "chat",
      requests: 112,
      inputTokens: 310_000,
      outputTokens: 74_400,
      totalTokens: 384_400,
      estimatedCostUsd: 1.82,
    },
    {
      key: "eval",
      requests: 36,
      inputTokens: 102_000,
      outputTokens: 22_000,
      totalTokens: 124_000,
      estimatedCostUsd: 0.52,
    },
  ],
  budget: {
    mode: "warn",
    total: {
      spentUsd: 2.34,
      capUsd: 10,
      utilization: 0.234,
      exceeded: false,
      blocked: false,
    },
    providers: [
      {
        provider: "anthropic",
        spentUsd: 1.56,
        capUsd: 5,
        utilization: 0.312,
        exceeded: false,
        blocked: false,
      },
    ],
  },
};

function UsageCostPanelPreview() {
  const client: UsageClient = {
    get: async (query) => ({
      ...DEMO_USAGE_SNAPSHOT,
      generatedAt: Date.now(),
      query: query ?? {},
    }),
  };
  return <UsageCostPanel client={client} class="w-full" />;
}

function VoiceSettingsCardPreview() {
  const [voiceSettings, setVoiceSettings] = createSignal<AiVoiceSettingsSnapshot>(DEMO_VOICE_SETTINGS);
  const store = createMemoryModelStore();
  return (
    <VoiceSettingsCard
      class="w-full"
      defaultMode="provider"
      persistMode={false}
      voiceSettings={voiceSettings()}
      allProviders={demoSnapshot.providers}
      onSaveVoiceOverride={(override) => {
        setVoiceSettings((prev) => ({
          ...prev,
          source: "override",
          override,
          effective: override,
        }));
      }}
      onResetVoiceOverride={() => {
        setVoiceSettings(DEMO_VOICE_SETTINGS);
      }}
      modelStore={store}
      detectLocalRuntime={async () => ({
        webgpuSupported: true,
        webgpuAdapterAvailable: true,
        wasmSupported: true,
        executionProvider: "webgpu",
        statusMessage: "WebGPU acceleration available.",
      })}
      downloadModel={async (model, opts) => {
        opts?.onProgress?.({
          modelId: model.id,
          fileRole: "encoder",
          fileUrl: model.files[0]?.url ?? "",
          fileIndex: 0,
          fileCount: model.files.length,
          fileLoadedBytes: model.totalBytes,
          fileTotalBytes: model.totalBytes,
          loadedBytes: model.totalBytes,
          totalBytes: model.totalBytes,
          percent: 100,
          fromCache: false,
        });
        for (const file of model.files) {
          await store.put(file.url, new Uint8Array([1, 2, 3]), file.contentType);
        }
        return {};
      }}
    />
  );
}

export const aiPreviews: Record<string, Component> = {
  "ai-settings-panel": DemoAiSettings,
  "ai-capability-card": AiCapabilityCardPreview,
  "voice-settings-card": VoiceSettingsCardPreview,
  "cost-badge": CostBadgePreview,
  "fallback-ladder-editor": LadderEditorPreview,
  "model-picker": Picker,
  "model-manager": ModelManagerPreview,
  "provider-status-list": Providers,
  "usage-cost-panel": UsageCostPanelPreview,
};
