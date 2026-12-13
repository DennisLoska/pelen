import type { OpenAIConfig } from "../types.js";

export const DEFAULT_OPENAI_BASE_URL = "https://api.openai.com/v1";

/**
 * Creates an OpenAI Provider config that uses the Chat Completions API.
 *
 * @param config - Default Model, Allowlist, credentials and base URL.
 * @returns A Provider config for {@link RouterBuilder.use} or {@link RouterConfig.providers}.
 * @remarks The Router checks `apiKey`, then `OPENAI_API_KEY` in the Env Source, then
 * `credentialSource`. Without a key, an unpinned request skips the Provider.
 * @example
 * ```ts
 * import { openai, pelen } from "@pelen/kit/ai";
 *
 * const router = pelen()
 *   .use(openai({ defaultModel: "gpt-6.2-sol", allow: ["gpt-6.2-sol", "gpt-6-luna"], timeoutMs: 20_000 }))
 *   .build();
 * ```
 */
export function openai(config: Omit<OpenAIConfig, "kind">): OpenAIConfig {
  return {
    ...config,
    kind: "openai",
  };
}
