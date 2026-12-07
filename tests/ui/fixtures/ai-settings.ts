import type { AiSettingsSnapshot } from "../../../src/chat/index.js";

export const defaultsSnapshot: AiSettingsSnapshot = {
  source: "defaults",
  effective: { provider: "anthropic", model: "claude-x" },
  override: null,
  ladder: ["anthropic", "openai", "opencode-go"],
  providers: [
    { id: "anthropic", label: "Anthropic", state: "ready", ladderIndex: 0 },
    { id: "openai", label: "OpenAI", state: "cooldown", cooldownUntil: "2026-12-06T21:00:00.000Z", ladderIndex: 1 },
    { id: "opencode-go", label: "OpenCode Go", state: "unconfigured", ladderIndex: 2 },
  ],
  catalog: [
    { provider: "anthropic", model: "claude-x", label: "Claude X", capabilities: ["vision", "tools", "json"] },
    { provider: "anthropic", model: "claude-sonnet", label: "Claude Sonnet", capabilities: ["tools", "json"] },
    { provider: "openai", model: "gpt-x", label: "GPT X", capabilities: ["vision"] },
    { provider: "openai", model: "gpt-mini", label: "GPT Mini", capabilities: ["tools"] },
    { provider: "opencode-go", model: "deepseek-v4", label: "DeepSeek V4", capabilities: ["json"] },
  ],
  quickPicks: [
    { id: "balanced", label: "Balanced", description: "General use", provider: "anthropic", model: "claude-x", capabilities: ["vision", "tools", "json"] },
    { id: "coding", label: "Coding", provider: "openai", model: "gpt-x", capabilities: ["tools", "json"] },
    { id: "vision", label: "Vision", provider: "openai", model: "gpt-mini", capabilities: ["vision"] },
  ],
  updatedAt: "2026-12-06T20:00:00.000Z",
};

export const overrideSnapshot: AiSettingsSnapshot = {
  ...defaultsSnapshot,
  source: "override",
  effective: { provider: "openai", model: "gpt-x" },
  override: { provider: "openai", model: "gpt-x" },
};
