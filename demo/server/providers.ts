import {
  anthropic,
  custom,
  memoryCooldownStore,
  memoryUsageLedger,
  openai,
  opencodeGo,
  pelen,
  PelenError,
  type Completion,
  type Message,
  type ProviderConfig,
  type Router,
  type StreamEvent,
  type Transport,
  type TransportRequest,
  type UsageLedger,
} from "@pelen/kit/ai";
import { DEMO_BUDGET, DEMO_PRICING, MOCK_MODELS, MODELS } from "./settings.js";

export interface DetectedProviders {
  mode: "live" | "mock";
  providers: string[];
  router: Router;
  usage: UsageLedger;
}

function extractMessageText(message: Message | undefined): string {
  if (!message || !("content" in message) || message.content === undefined) {
    return "";
  }
  if (typeof message.content === "string") {
    return message.content;
  }
  return message.content
    .filter((part): part is { type: "text"; text: string } => part.type === "text")
    .map(part => part.text)
    .join(" ");
}

function pickMockToolCall(prompt: string): { name: string; arguments: string } {
  const lower = prompt.toLowerCase();
  if (/\b(telemetry|cpu|ram|memory|gpu|disk|host|system)\b/.test(lower)) {
    return { name: "read_host_telemetry", arguments: "{}" };
  }
  if (/\b(check|theme|skill|diagnostic)\b/.test(lower)) {
    return { name: "run_demo_check", arguments: "{}" };
  }
  if (/\b(doc|docs|search|sidebar|composer|entry\s*point|what is pelen)\b/.test(lower)) {
    const query = prompt.trim().slice(0, 120) || "pelen";
    return { name: "search_pelen_docs", arguments: JSON.stringify({ query }) };
  }
  return {
    name: "generate_demo_asset",
    arguments: JSON.stringify({
      topic: prompt.trim().slice(0, 80) || "Pelen full-stack architecture",
      includeAudio: true,
    }),
  };
}

function buildMockAnswer(userPrompt: string, toolSummary: string): string {
  const topic = userPrompt.trim() || "pelen demo";
  return [
    "<think>Preparing a concise full-stack example and summarizing the demo tool output.</think>",
    `Here is a full-stack **pelen** response for _"${topic}"_.`,
    "",
    toolSummary ? `**Tool output:** ${toolSummary}` : "",
    "",
    "```ts",
    'import { createPelenClient, trpcChatTransport } from "@pelen/kit/rpc";',
    'import { createPelenChat } from "@pelen/kit/ui";',
    "",
    'const client = createPelenClient({ url: "/api/trpc" });',
    "const chat = createPelenChat({",
    "  transport: trpcChatTransport(client),",
    "});",
    "```",
    "",
    "You can inspect the generated media preview above, switch themes in the sidebar, or open **Telemetry** and **AI Settings** to inspect live host metrics and usage budgets.",
  ]
    .filter(line => line !== undefined)
    .join("\n");
}

const DEMO_FALLBACK_PROMPT = "demo fallback";

function isDemoFallbackPrompt(messages: readonly Message[]): boolean {
  const lastUser = [...messages].reverse().find(msg => msg.role === "user");
  return extractMessageText(lastUser).trim() === DEMO_FALLBACK_PROMPT;
}

function createMockTransport(): Transport {
  const throwIfPrimaryFallbackDemo = (req: TransportRequest): void => {
    if (req.route.provider === "mock" && isDemoFallbackPrompt(req.request.messages)) {
      throw new PelenError("provider_unavailable", { hint: "Simulated primary outage for demo fallback." });
    }
  };

  const planTurn = (req: TransportRequest): {
    toolCall?: { id: string; name: string; arguments: string };
    text: string;
  } => {
    const messages = req.request.messages;
    const lastMessage = messages.at(-1);
    const lastUser = [...messages].reverse().find(msg => msg.role === "user");
    const userPrompt = extractMessageText(lastUser);

    if (lastMessage?.role !== "tool" && (req.request.tools?.length ?? 0) > 0) {
      const selected = pickMockToolCall(userPrompt);
      const available = req.request.tools?.some(tool => tool.name === selected.name);
      if (available) {
        return {
          toolCall: {
            id: `mock-call-${crypto.randomUUID().slice(0, 8)}`,
            name: selected.name,
            arguments: selected.arguments,
          },
          text: "",
        };
      }
    }

    const toolOutput = lastMessage?.role === "tool" ? extractMessageText(lastMessage).slice(0, 220) : "";
    return { text: buildMockAnswer(userPrompt, toolOutput) };
  };

  return {
    async complete(req: TransportRequest): Promise<Completion> {
      throwIfPrimaryFallbackDemo(req);
      const planned = planTurn(req);
      if (planned.toolCall) {
        return {
          route: req.route,
          text: "",
          toolCalls: [planned.toolCall],
          finishReason: "tool_calls",
          usage: { inputTokens: 120, outputTokens: 28, totalTokens: 148 },
        };
      }
      return {
        route: req.route,
        text: planned.text,
        toolCalls: [],
        finishReason: "stop",
        usage: { inputTokens: 240, outputTokens: 165, totalTokens: 405 },
      };
    },

    async *stream(req: TransportRequest): AsyncGenerator<StreamEvent> {
      throwIfPrimaryFallbackDemo(req);
      yield { type: "start", route: req.route };
      const planned = planTurn(req);
      if (planned.toolCall) {
        yield { type: "tool-call", toolCall: planned.toolCall };
        yield {
          type: "finish",
          route: req.route,
          reason: "tool_calls",
          usage: { inputTokens: 120, outputTokens: 28, totalTokens: 148 },
        };
        return;
      }

      const chunkSize = 48;
      for (let offset = 0; offset < planned.text.length; offset += chunkSize) {
        if (req.signal.aborted) {
          return;
        }
        yield { type: "text-delta", text: planned.text.slice(offset, offset + chunkSize) };
      }
      yield {
        type: "finish",
        route: req.route,
        reason: "stop",
        usage: { inputTokens: 240, outputTokens: 165, totalTokens: 405 },
      };
    },
  };
}

export function detectProviders(env: Record<string, string | undefined>): DetectedProviders {
  const usage = memoryUsageLedger();
  const configs: ProviderConfig[] = [];
  const anthropicKey = env.ANTHROPIC_API_KEY?.trim();
  const openaiKey = env.OPENAI_API_KEY?.trim();
  const opencodeKey = env.OPENCODE_API_KEY?.trim() || env.OPENCODE_GO_API_KEY?.trim();
  if (anthropicKey) {
    configs.push(anthropic({ apiKey: anthropicKey, defaultModel: MODELS.anthropic[0].id, models: MODELS.anthropic }));
  }
  if (openaiKey) {
    configs.push(openai({ apiKey: openaiKey, defaultModel: MODELS.openai[0].id, models: MODELS.openai }));
  }
  if (opencodeKey) {
    configs.push(opencodeGo({ apiKey: opencodeKey, defaultModel: MODELS["opencode-go"][0].id, models: MODELS["opencode-go"] }));
  }

  if (!configs.length) {
    const mockTransport = createMockTransport();
    const mockProvider = custom({
      id: "mock",
      defaultModel: MOCK_MODELS[0]!.id,
      models: MOCK_MODELS,
      transport: mockTransport,
    });
    const mockBackupProvider = custom({
      id: "mock-backup",
      defaultModel: MOCK_MODELS[0]!.id,
      models: MOCK_MODELS,
      transport: mockTransport,
    });
    const router = pelen({
      providers: [mockProvider, mockBackupProvider],
      fallback: ["mock", "mock-backup"],
      policy: { cooldownOn: ["rate_limited"] },
      cooldowns: memoryCooldownStore(),
      usage,
      pricing: DEMO_PRICING,
      budget: DEMO_BUDGET,
    });
    return { mode: "mock", providers: [], router, usage };
  }

  const providers = configs.map(config => config.kind);
  const router = pelen({
    providers: configs,
    fallback: providers,
    cooldowns: memoryCooldownStore(),
    usage,
    pricing: DEMO_PRICING,
    budget: DEMO_BUDGET,
  });
  return { mode: "live", providers, router, usage };
}
