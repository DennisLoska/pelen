import type { AiModelOverride, AiQuickPick } from "pelen/chat";
import type { ModelDefinition } from "pelen/ai";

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

export const QUICK_PICKS: AiQuickPick[] = [
  { id: "balanced", label: "Balanced", provider: "anthropic", model: MODELS.anthropic[0].id, capabilities: ["vision", "tools"] },
  { id: "structured", label: "Structured", provider: "openai", model: MODELS.openai[0].id, capabilities: ["vision", "tools", "json"] },
  { id: "fast", label: "Fast", provider: "opencode-go", model: MODELS["opencode-go"][0].id, capabilities: ["tools", "json"] },
];

export function createOverrideStore() {
  let override: AiModelOverride | null = null;
  return {
    getOverride: () => override,
    setOverride: (_: unknown, next: AiModelOverride | null) => { override = next; },
  };
}

export const { getOverride, setOverride } = createOverrideStore();
