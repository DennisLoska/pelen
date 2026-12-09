import type { BudgetPolicy, ModelDefinition, ProviderPricingTable } from "@pelen/kit/ai";
import type { AiModelOverride, AiQuickPick } from "@pelen/kit/chat";

export const MODELS = {
  anthropic: [
    { id: "claude-sonnet-5-5", name: "Claude Sonnet", capabilities: { tools: true, images: true } },
    { id: "claude-haiku-5-5", name: "Claude Haiku", capabilities: { tools: true, images: true } },
  ],
  openai: [
    { id: "gpt-6.2-sol", name: "GPT 6.2 Sol", capabilities: { tools: true, images: true, jsonSchema: true } },
    { id: "gpt-6-luna", name: "GPT 6 Luna", capabilities: { tools: true, jsonSchema: true } },
  ],
  "opencode-go": [
    { id: "gpt-6-luna", name: "GPT 6 Luna", capabilities: { tools: true, jsonObject: true }, protocol: "openai-chat" },
    { id: "claude-sonnet-5-5", name: "Claude Sonnet", capabilities: { tools: true, images: true }, protocol: "anthropic-messages" },
  ],
} satisfies Record<string, [ModelDefinition, ModelDefinition]>;

export const MOCK_MODELS: readonly ModelDefinition[] = [
  { id: "pelen-mock-1", name: "Pelen Mock Balanced", capabilities: { tools: true, images: true, jsonSchema: true } },
  { id: "pelen-mock-fast", name: "Pelen Mock Fast", capabilities: { tools: true, jsonObject: true } },
  { id: "pelen-mock-code", name: "Pelen Mock Code", capabilities: { tools: true, images: true, jsonSchema: true } },
];

export const QUICK_PICKS: AiQuickPick[] = [
  { id: "balanced", label: "Balanced", provider: "anthropic", model: MODELS.anthropic[0].id, capabilities: ["vision", "tools"] },
  { id: "structured", label: "Structured", provider: "openai", model: MODELS.openai[0].id, capabilities: ["vision", "tools", "json"] },
  { id: "fast", label: "Fast", provider: "opencode-go", model: MODELS["opencode-go"][0].id, capabilities: ["tools", "json"] },
];

export const MOCK_QUICK_PICKS: AiQuickPick[] = [
  { id: "mock-balanced", label: "Balanced", provider: "mock", model: "pelen-mock-1", capabilities: ["vision", "tools", "json"] },
  { id: "mock-fast", label: "Fast", provider: "mock", model: "pelen-mock-fast", capabilities: ["tools", "json"] },
  { id: "mock-code", label: "Code", provider: "mock", model: "pelen-mock-code", capabilities: ["vision", "tools", "json"] },
];

export const DEMO_PRICING: ProviderPricingTable = {
  "pelen-mock-1": { inputPerMillionUsd: 1.5, outputPerMillionUsd: 4.5 },
  "pelen-mock-fast": { inputPerMillionUsd: 0.4, outputPerMillionUsd: 1.2 },
  "pelen-mock-code": { inputPerMillionUsd: 2.0, outputPerMillionUsd: 6.0 },
};

export const DEMO_BUDGET: BudgetPolicy = {
  mode: "warn",
  providerCapsUsd: {
    mock: 5,
    anthropic: 25,
    openai: 25,
    "opencode-go": 15,
  },
  totalCapUsd: 50,
};

export function createOverrideStore() {
  let override: AiModelOverride | null = null;
  return {
    getOverride: () => override,
    setOverride: (_: unknown, next: AiModelOverride | null) => {
      override = next;
    },
  };
}

export const { getOverride, setOverride } = createOverrideStore();
