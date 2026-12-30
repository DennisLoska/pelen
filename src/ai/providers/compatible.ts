import type { CompatibleConfig } from "../types.js";

export const DEFAULT_LMSTUDIO_BASE_URL = "http://127.0.0.1:1234/v1";

/**
 * Creates a Provider config for any server that speaks the OpenAI Chat Completions API.
 *
 * @param config - Provider ID, base URL, default Model and optional API key.
 * @returns A Provider config for {@link RouterBuilder.use} or {@link RouterConfig.providers}.
 * @remarks The Provider always counts as configured. If neither `apiKey` nor
 * `credentialSource` supplies a key, the Router sends the placeholder `local`.
 * Set `id` when you register more than one compatible server.
 * @example
 * ```ts
 * import { openaiCompatible, pelen } from "@pelen/kit/ai";
 *
 * const router = pelen()
 *   .use(
 *     openaiCompatible({
 *       id: "vllm",
 *       baseURL: "https://example.com/v1",
 *       defaultModel: "qwen",
 *       apiKey: process.env.VLLM_API_KEY,
 *     }),
 *   )
 *   .build();
 * ```
 */
export function openaiCompatible(config: Omit<CompatibleConfig, "kind">): CompatibleConfig {
  return {
    ...config,
    kind: "openai-compatible",
  };
}

/**
 * Creates an OpenAI-compatible Provider config for a local LM Studio server.
 *
 * @param config - Default Model plus optional `id`, `baseURL` and other shared settings.
 * @returns A Provider config with `id` `lmstudio` and base URL `http://127.0.0.1:1234/v1` unless overridden.
 * @remarks Model discovery also reads LM Studio's native `/api/v1/models`, so downloaded embedding
 * models are listed even while they are not loaded.
 * @example
 * ```ts
 * import { lmstudio, openai, pelen } from "@pelen/kit/ai";
 *
 * const router = pelen()
 *   .use(lmstudio({ defaultModel: "local-model" }))
 *   .use(openai({ defaultModel: "gpt-6.2-sol" }))
 *   .fallback("lmstudio", "openai")
 *   .build();
 * ```
 */
export function lmstudio(
  config: Omit<CompatibleConfig, "kind" | "baseURL"> & { baseURL?: string },
): CompatibleConfig {
  return {
    ...config,
    kind: "openai-compatible",
    id: config.id ?? "lmstudio",
    baseURL: config.baseURL ?? DEFAULT_LMSTUDIO_BASE_URL,
    nativeDiscovery: config.nativeDiscovery ?? "lmstudio",
  };
}
