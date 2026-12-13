import type { CustomProviderConfig } from "../types.js";

/**
 * Creates a Provider config backed by your own {@link Transport}.
 *
 * @param config - Provider ID, default Model and the Transport that executes requests.
 * @returns A Provider config for {@link RouterBuilder.use} or {@link RouterConfig.providers}.
 * @remarks The Provider always counts as configured. Throw {@link PelenError} from the Transport
 * so the Router can Retry, set Cooldowns and fall back.
 * @example
 * ```ts
 * import { custom, pelen } from "@pelen/kit/ai";
 * import type { Transport } from "@pelen/kit/ai";
 *
 * const echo: Transport = {
 *   async complete({ route, request }) {
 *     const last = request.messages.at(-1);
 *     const text = typeof last?.content === "string" ? last.content : "";
 *     return { route, text, toolCalls: [], finishReason: "stop" };
 *   },
 *   async *stream({ route }) {
 *     yield { type: "start", route };
 *     yield { type: "finish", route, reason: "stop" };
 *   },
 * };
 *
 * const router = pelen().use(custom({ id: "echo", defaultModel: "echo-1", transport: echo })).build();
 * ```
 */
export function custom(config: Omit<CustomProviderConfig, "kind">): CustomProviderConfig {
  return {
    ...config,
    kind: "custom",
  };
}
