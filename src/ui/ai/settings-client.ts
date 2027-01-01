import {
  aiSettingsEndpoints,
  type AiCapability,
  type AiProviderModels,
  type AiSettingsClient,
  type AiSettingsSnapshot,
} from "../../chat/index.js";
import type { ModelsTransport } from "./create-models-controller.js";

/**
 * Creates an AI Settings client for an HTTP endpoint. Callers validate every response. HTTP errors
 * carry a numeric `status` and never the response text.
 */
export function httpSettingsClient(endpoint: string, fetchImpl: typeof fetch): AiSettingsClient {
  const { ladders, models } = aiSettingsEndpoints(endpoint);
  const request = async (
    url: string,
    method: "GET" | "POST" | "PUT",
    signal: AbortSignal | undefined,
    body?: unknown,
  ): Promise<unknown> => {
    const message = "The AI settings request failed.";
    const response = await fetchImpl(url, {
      method,
      signal,
      ...(body === undefined
        ? { headers: { accept: "application/json" } }
        : {
            headers: { accept: "application/json", "content-type": "application/json" },
            body: JSON.stringify(body),
          }),
    });
    if (!response.ok) throw Object.assign(new Error(message), { status: response.status });
    return response.json().catch(() => {
      throw new Error(message);
    });
  };
  return {
    get: async (signal) => (await request(endpoint, "GET", signal)) as AiSettingsSnapshot,
    saveLadder: async (input, signal) =>
      (await request(ladders, "PUT", signal, input)) as AiSettingsSnapshot,
    models: async ({ capability, provider, refresh }, signal) =>
      (await (refresh
        ? request(models, "POST", signal, { capability, provider })
        : request(
            `${models}?capability=${encodeURIComponent(capability)}&provider=${encodeURIComponent(provider)}`,
            "GET",
            signal,
          ))) as AiProviderModels,
    setModelEnabled: async (input, signal) =>
      (await request(models, "PUT", signal, input)) as AiSettingsSnapshot,
  };
}

/** Model discovery of one AI Capability, without Disabled Model changes. */
export function capabilityModels(
  client: Pick<AiSettingsClient, "models">,
  capability: AiCapability,
): ModelsTransport {
  return {
    capability,
    list: (provider, signal) => client.models({ capability, provider }, signal),
    refresh: (provider, signal) => client.models({ capability, provider, refresh: true }, signal),
  };
}
