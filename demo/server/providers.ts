import { anthropic, memoryCooldownStore, openai, opencodeGo, pelen, type ProviderConfig, type Router } from "pelen/ai";
import { MODELS } from "./settings.js";

export interface DetectedProviders {
  mode: "live" | "mock";
  providers: string[];
  router: Router | null;
}

export function detectProviders(env: Record<string, string | undefined>): DetectedProviders {
  const configs: ProviderConfig[] = [];
  const anthropicKey = env.ANTHROPIC_API_KEY?.trim();
  const openaiKey = env.OPENAI_API_KEY?.trim();
  const opencodeKey = env.OPENCODE_API_KEY?.trim() || env.OPENCODE_GO_API_KEY?.trim();
  if (anthropicKey) configs.push(anthropic({ apiKey: anthropicKey, defaultModel: MODELS.anthropic[0].id, models: MODELS.anthropic }));
  if (openaiKey) configs.push(openai({ apiKey: openaiKey, defaultModel: MODELS.openai[0].id, models: MODELS.openai }));
  if (opencodeKey) configs.push(opencodeGo({ apiKey: opencodeKey, defaultModel: MODELS["opencode-go"][0].id, models: MODELS["opencode-go"] }));
  if (!configs.length) return { mode: "mock", providers: [], router: null };
  const providers = configs.map(config => config.kind);
  return { mode: "live", providers, router: pelen({ providers: configs, fallback: providers, cooldowns: memoryCooldownStore() }) };
}
