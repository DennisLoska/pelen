import type { AnthropicConfig } from "../types.js";

export const DEFAULT_ANTHROPIC_BASE_URL = "https://api.anthropic.com/v1";

/**
 * Creates an Anthropic Provider config that uses the Messages API.
 *
 * @param config - Default Model, Allowlist, credentials, base URL and API version.
 * @returns A Provider config for {@link RouterBuilder.use} or {@link RouterConfig.providers}.
 * @remarks The Router checks `apiKey`, then `ANTHROPIC_API_KEY` in the Env Source, then
 * `credentialSource`. Without a key, an unpinned request skips the Provider.
 * @example
 * ```ts
 * import { anthropic, pelen } from "@pelen/kit/ai";
 *
 * const router = pelen()
 *   .use(anthropic({ defaultModel: "claude-sonnet-5-5", allow: ["claude-*"] }))
 *   .build();
 * ```
 */
export function anthropic(config: Omit<AnthropicConfig, "kind">): AnthropicConfig {
  return {
    ...config,
    kind: "anthropic",
  };
}
