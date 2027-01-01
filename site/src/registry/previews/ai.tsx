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
} from "@pelen/kit/ui";
import type { AiRoute, UsageClient, UsageSnapshot } from "@pelen/kit/chat";
import { Show, createSignal, type Component } from "solid-js";
import { createDemoSettingsClient, demoModels, demoProviders } from "../demo-data.js";
import { createDemoSettings, usePreviewToast } from "./shared.js";

export function DemoAiSettings() {
  return <AiSettingsPanel class="w-full" client={createDemoSettingsClient(["chat"])} />;
}

function AiCapabilityCardPreview() {
  return <AiCapabilityCard class="w-full" capability="embedding" client={createDemoSettingsClient(["embedding"])} />;
}

function Picker() {
  const [current, setCurrent] = createSignal<AiRoute | null>(null);
  return <ModelPicker current={current()} catalog={demoModels.chat} onSave={(route) => { setCurrent(route); }} onReset={() => { setCurrent(null); }} />;
}

function ModelManagerPreview() {
  const settings = createDemoSettings(["chat"]);
  return (
    <Show when={settings.snapshot()}>
      {(snapshot) => (
        <ModelManager
          class="w-full"
          providers={snapshot().providers}
          catalog={demoModels.chat}
          modelSettings={snapshot().models}
          models={settings.models}
        />
      )}
    </Show>
  );
}

function Providers() {
  const showToast = usePreviewToast();
  return <ProviderStatusList ladder={["anthropic", "openai", "opencode-go"]} providers={demoProviders} onRefresh={() => { showToast({ title: "Status refreshed" }); }} />;
}

function LadderEditorPreview() {
  const settings = createDemoSettings(["chat"]);
  const chat = () => settings.snapshot()?.capabilities.chat;
  return (
    <Show when={chat()?.ladder}>
      {(ladder) => (
        <FallbackLadderEditor
          class="w-full"
          capability="chat"
          state={ladder()}
          routes={chat()?.routes}
          providers={chat()?.providers ?? []}
          client={settings.client}
          models={settings.models}
        />
      )}
    </Show>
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
  const store = createMemoryModelStore();
  return (
    <VoiceSettingsCard
      class="w-full"
      defaultMode="provider"
      persistMode={false}
      settings={createDemoSettings(["transcription"])}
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
