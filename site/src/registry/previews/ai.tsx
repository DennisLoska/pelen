import {
  ActiveRoute,
  AiSettingsAlert,
  AiSettingsProvider,
  CapabilityLabel,
  Card,
  CardContent,
  CardHeader,
  CostBadge,
  FallbackLadderEditor,
  ModelManager,
  ModelPicker,
  ProviderStatusList,
  UsageCostPanel,
  VoiceSettingsCard,
  createAiSettings,
  createMemoryModelStore,
} from "@pelen/kit/ui";
import type { AiCapability, UsageClient, UsageSnapshot } from "@pelen/kit/chat";
import { For, type Component, type JSX } from "solid-js";
import { createDemoSettingsClient } from "../demo-data.js";
import { createDemoSettings } from "./shared.js";

const CAPABILITIES: readonly AiCapability[] = ["chat", "embedding", "image", "transcription"];

const withSettings = (capabilities: readonly AiCapability[], blocks: () => JSX.Element): Component => () => (
  <AiSettingsProvider settings={createDemoSettings(capabilities)}>
    <div class="grid w-full gap-6">{blocks()}</div>
  </AiSettingsProvider>
);

/** The recipe of the docs: a card per capability, and the fallback order as its own section. */
function AiSettingsRecipe(props: { capabilities: readonly AiCapability[] }) {
  return (
    <AiSettingsProvider settings={createDemoSettings(props.capabilities)}>
      <div class="grid w-full gap-8">
        <div class="grid gap-4 grid-cols-[repeat(auto-fit,minmax(min(100%,17rem),1fr))]">
          <For each={props.capabilities}>{(capability) => (
            <Card>
              <CardHeader>
                <CapabilityLabel capability={capability} variant="heading" description />
              </CardHeader>
              <CardContent class="grid gap-5">
                <ActiveRoute capability={capability} />
                <ModelPicker capability={capability} />
              </CardContent>
            </Card>
          )}</For>
        </div>
        <div class="grid gap-8 grid-cols-[repeat(auto-fit,minmax(min(100%,17rem),1fr))]">
          <For each={props.capabilities}>{(capability) => <FallbackLadderEditor capability={capability} />}</For>
        </div>
      </div>
    </AiSettingsProvider>
  );
}

export function DemoAiSettings() {
  return <AiSettingsRecipe capabilities={["chat", "image"]} />;
}

function AiSettingsAlertPreview() {
  const client = createDemoSettingsClient(["chat"]);
  let online = false;
  const settings = createAiSettings({
    client: {
      ...client,
      // Fails until the retry button is pressed.
      get: async () => {
        if (online) return client.get();
        online = true;
        throw new Error("offline");
      },
    },
  });
  return (
    <AiSettingsProvider settings={settings}>
      <div class="grid w-full gap-4">
        <AiSettingsAlert />
        <ActiveRoute capability="chat" />
      </div>
    </AiSettingsProvider>
  );
}

function CapabilityLabelPreview() {
  return (
    <div class="grid w-full gap-6">
      <div class="flex flex-wrap gap-2">
        <For each={CAPABILITIES}>{(capability) => <CapabilityLabel capability={capability} />}</For>
      </div>
      <CapabilityLabel capability="embedding" variant="heading" description />
    </div>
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
  "ai-settings-provider": DemoAiSettings,
  "ai-settings-alert": AiSettingsAlertPreview,
  "capability-label": CapabilityLabelPreview,
  "active-route": withSettings(["chat"], () => <ActiveRoute capability="chat" />),
  "voice-settings-card": VoiceSettingsCardPreview,
  "cost-badge": CostBadgePreview,
  "fallback-ladder-editor": withSettings(["chat", "embedding"], () => (
    <div class="grid gap-8 grid-cols-[repeat(auto-fit,minmax(min(100%,17rem),1fr))]">
      <FallbackLadderEditor capability="chat" />
      <FallbackLadderEditor capability="embedding" />
    </div>
  )),
  "model-picker": withSettings(["chat"], () => <ModelPicker capability="chat" />),
  "model-manager": withSettings(["chat"], () => <ModelManager />),
  "provider-status-list": withSettings(["chat"], () => <ProviderStatusList />),
  "usage-cost-panel": UsageCostPanelPreview,
};
