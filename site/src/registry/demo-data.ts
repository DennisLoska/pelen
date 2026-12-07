import type { AiModelOverride, AiSettingsSnapshot, ChatRequest, ChatSessionSummary, ScriptStep, UiMessage } from "pelen/chat";
import { scriptedReply, scriptedTransport } from "pelen/chat";
import { createPelenChat, type PelenChat } from "pelen/ui";

/** Static AI Settings Snapshot for browser-only previews (no endpoint, no keys). */
export const demoSnapshot: AiSettingsSnapshot = {
  source: "defaults",
  effective: { provider: "anthropic", model: "claude-sonnet-4-5" },
  override: null,
  ladder: ["anthropic", "openai", "opencode-go"],
  providers: [
    { id: "anthropic", label: "Anthropic", state: "ready", ladderIndex: 0 },
    {
      id: "openai",
      label: "OpenAI",
      state: "cooldown",
      cooldownUntil: new Date(Date.now() + 18 * 60_000).toISOString(),
      ladderIndex: 1,
    },
    { id: "opencode-go", label: "OpenCode Go", state: "ready", ladderIndex: 2 },
    { id: "lmstudio", label: "LM Studio", state: "unconfigured" },
  ],
  catalog: [
    { provider: "anthropic", model: "claude-sonnet-4-5", label: "Claude Sonnet 4.5", capabilities: ["vision", "tools", "json"] },
    { provider: "anthropic", model: "claude-haiku-4-5", label: "Claude Haiku 4.5", capabilities: ["vision", "tools"] },
    { provider: "openai", model: "gpt-5", label: "GPT-5", capabilities: ["vision", "tools", "json"] },
    { provider: "openai", model: "gpt-5-mini", label: "GPT-5 mini", capabilities: ["tools", "json"] },
    { provider: "opencode-go", model: "glm-5", label: "GLM-5", capabilities: ["tools"] },
    { provider: "opencode-go", model: "kimi-k2", label: "Kimi K2", capabilities: ["tools", "json"] },
  ],
  quickPicks: [
    {
      id: "balanced",
      label: "Balanced",
      description: "Great default for chat and tools",
      provider: "anthropic",
      model: "claude-sonnet-4-5",
      capabilities: ["vision", "tools", "json"],
    },
    {
      id: "fast",
      label: "Fast",
      description: "Low latency, low cost",
      provider: "openai",
      model: "gpt-5-mini",
      capabilities: ["tools", "json"],
    },
    {
      id: "open",
      label: "Open weights",
      description: "Routed through OpenCode Go",
      provider: "opencode-go",
      model: "glm-5",
      capabilities: ["tools"],
    },
  ],
  updatedAt: new Date().toISOString(),
};

/** Applies a Model Override to a snapshot locally, mimicking `createAiSettingsHandler`. */
export function withOverride(snapshot: AiSettingsSnapshot, override: AiModelOverride | null): AiSettingsSnapshot {
  return {
    ...snapshot,
    source: override ? "override" : "defaults",
    override,
    effective: override ?? demoSnapshot.effective,
    updatedAt: new Date().toISOString(),
  };
}

const REPLIES: { match: RegExp; steps: (req: ChatRequest) => ScriptStep[] }[] = [
  {
    match: /theme|color|dark|light/i,
    steps: () =>
      scriptedReply(
        "pelen ships **13 built-in themes** (3 core + 10 Omarchy palettes), including Tokyo Night, Rosé Pine, Light, Catppuccin, Nord, and Flexoki Light. Every component uses Semantic Tokens like `bg-card` and `text-muted-foreground`, so switching themes is a single `setTheme(\"rose-pine\")` call.\n\nTry the theme switcher in the sidebar!",
        { statusLabel: "Reading theme docs…", chunkSize: 5 },
      ),
  },
  {
    match: /router|fallback|provider|model|quota/i,
    steps: () =>
      scriptedReply(
        "The `pelen/ai` router walks a **fallback ladder**. When a provider hits a rate limit it goes into cooldown and the next route answers:\n\n```ts\nconst router = pelen()\n  .use(anthropic({ defaultModel: \"claude-sonnet-4-5\" }))\n  .use(openai({ defaultModel: \"gpt-5-mini\" }))\n  .fallback(\"anthropic\", \"openai\")\n  .build();\n```",
        {
          statusLabel: "Checking provider status…",
          chunkSize: 6,
          toolCall: {
            id: "call_status",
            name: "get_provider_status",
            args: { providers: ["anthropic", "openai"] },
            summary: "anthropic ready · openai cooling down",
          },
        },
      ),
  },
];

/** Deterministic, backend-free assistant used by every live chat preview on the site. */
export function demoScript(req: ChatRequest): ScriptStep[] {
  const content = req.message.content.trim();
  const reply = REPLIES.find((candidate) => candidate.match.test(content));
  if (reply) return reply.steps(req);
  return scriptedReply(
    `You said: “${content}”.\n\nThis preview runs on \`scriptedTransport\`, so it needs **no backend and no API keys**. In your app, swap in \`sseTransport({ url: "/api/chat" })\` pointed at \`createChatHandler\`.`,
    {
      statusLabel: "Thinking…",
      reasoning: "The user is exploring the docs preview; explain how scripted transports work.",
      chunkSize: 5,
    },
  );
}

export const demoSuggestions = ["How do themes work?", "Explain the fallback router", "Say hello"];

/** Creates a fresh scripted chat controller. Call it once per component instance. */
export function createDemoChat(initialMessages?: UiMessage[]): PelenChat {
  return createPelenChat({
    transport: scriptedTransport({ script: demoScript, speed: 1, seed: 7 }),
    initialMessages,
  });
}

const now = Date.now();

export const demoMessages: UiMessage[] = [
  {
    id: "demo-u1",
    role: "user",
    status: "done",
    createdAt: now - 60_000,
    parts: [{ type: "text", text: "Which provider answered my last request?" }],
  },
  {
    id: "demo-a1",
    role: "assistant",
    status: "done",
    createdAt: now - 58_000,
    parts: [
      { type: "reasoning", text: "Look up the latest route in the router status." },
      {
        type: "tool",
        id: "call_1",
        name: "get_route",
        args: { requestId: "req_42" },
        status: "done",
        summary: "anthropic / claude-sonnet-4-5",
      },
      {
        type: "text",
        text: "Your last request was answered by **Anthropic** (`claude-sonnet-4-5`). OpenAI is cooling down for another 18 minutes, so the router skipped it.",
      },
    ],
  },
];

export const demoSessions: ChatSessionSummary[] = [
  { id: "s1", title: "Pricing questions", updatedAt: now - 5 * 60_000, messageCount: 6 },
  { id: "s2", title: "Deploying the chat handler to Bun", updatedAt: now - 3 * 3_600_000, messageCount: 14 },
  { id: "s3", title: "Theme tokens for charts", updatedAt: now - 26 * 3_600_000, messageCount: 4 },
];
