import {
  anthropic,
  custom,
  memoryCooldownStore,
  openai,
  opencodeGo,
  pelen,
  type ProviderConfig,
  type Router,
  type StreamEvent,
  type Transport,
  type TransportRequest,
} from "@pelen/kit/ai";

/** `"live"` when at least one provider key is set, else `"offline"` (Offline Mode). */
export type AppMode = "live" | "offline";
/** Server environment (e.g. `process.env`); only read on the server. */
export type AppEnv = Record<string, string | undefined>;

const OFFLINE_REPLY = "No API key set - add one to .env (see .env.example) to talk to a real model.";

function lastUserSummary(req: TransportRequest): string {
  const last = [...req.request.messages].reverse().find((m) => m.role === "user");
  const content = last?.content;
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  const textParts: string[] = [];
  let attachments = 0;
  for (const part of content) {
    if (part.type === "text") {
      const trimmed = part.text.trim();
      if (trimmed) textParts.push(trimmed);
    } else {
      attachments += 1;
    }
  }
  const text = textParts.join(" ");
  if (attachments === 0) return text;
  const label = `${attachments} ${attachments === 1 ? "attachment" : "attachments"}`;
  return text ? `${text} [${label}]` : `[${label}]`;
}

/** Offline Mode: a zero-secret transport that streams a canned reply echoing the prompt. */
function offlineTransport(): Transport {
  const reply = (req: TransportRequest) => `${OFFLINE_REPLY}\n\nYou said: "${lastUserSummary(req).slice(0, 200)}"`;
  return {
    async complete(req) {
      return { route: req.route, text: reply(req), toolCalls: [], finishReason: "stop" };
    },
    async *stream(req): AsyncIterable<StreamEvent> {
      yield { type: "start", route: req.route };
      for (const word of reply(req).split(/(?<= )/)) {
        if (req.signal.aborted) return;
        yield { type: "text-delta", text: word };
      }
      yield { type: "finish", route: req.route, reason: "stop" };
    },
  };
}

/** Builds the Router from provider keys in `env`; with none, Offline Mode. Keys are only read here, on the server. */
export function createRouter(env: AppEnv): { router: Router; mode: AppMode } {
  const providers: ProviderConfig[] = [];
  const anthropicKey = env.ANTHROPIC_API_KEY?.trim();
  const openaiKey = env.OPENAI_API_KEY?.trim();
  const opencodeKey = env.OPENCODE_API_KEY?.trim();
  if (anthropicKey) providers.push(anthropic({ apiKey: anthropicKey, defaultModel: "claude-sonnet-5-5" }));
  if (openaiKey) providers.push(openai({ apiKey: openaiKey, defaultModel: "gpt-6.2-sol" }));
  if (opencodeKey) providers.push(opencodeGo({ apiKey: opencodeKey, defaultModel: "gpt-6-luna" }));
  if (providers.length === 0) {
    const offline = custom({
      id: "offline",
      defaultModel: "offline",
      models: [{ id: "offline", name: "Offline" }],
      transport: offlineTransport(),
    });
    return { router: pelen({ providers: [offline], fallback: ["offline"], cooldowns: memoryCooldownStore() }), mode: "offline" };
  }
  return {
    router: pelen({ providers, fallback: providers.map((p) => p.id ?? p.kind), cooldowns: memoryCooldownStore() }),
    mode: "live",
  };
}
