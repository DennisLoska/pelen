import type {
  AiCapabilitiesClient,
  AiCapabilityModels,
  AiLadderCapability,
  AiLadderClient,
  AiSettingsSnapshot,
} from "../../chat/index.js";

/** Sends one AI Settings JSON request; HTTP errors carry a numeric `status` and never the response text. */
export async function requestSettingsJson(
  fetchImpl: typeof fetch,
  url: string,
  method: "GET" | "POST" | "PUT" | "DELETE",
  errorMessage: string,
  signal: AbortSignal | undefined,
  body?: unknown,
): Promise<unknown> {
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
  if (!response.ok) throw Object.assign(new Error(errorMessage), { status: response.status });
  return response.json().catch(() => {
    throw new Error(errorMessage);
  });
}

/** Creates a Capability Ladder client for an HTTP endpoint. Callers validate every response. */
export function httpCapabilitiesClient(url: () => string, fetchImpl: typeof fetch): AiCapabilitiesClient {
  return {
    save: async (input, signal) =>
      (await requestSettingsJson(
        fetchImpl, url(), "PUT", "Could not save the capability ladder.", signal, input,
      )) as AiSettingsSnapshot,
    models: async (capability, provider, signal) =>
      (await requestSettingsJson(
        fetchImpl,
        `${url()}?capability=${encodeURIComponent(capability)}&provider=${encodeURIComponent(provider)}`,
        "GET",
        "Could not load provider models.",
        signal,
      )) as AiCapabilityModels,
    refreshModels: async (capability, provider, signal) =>
      (await requestSettingsJson(
        fetchImpl, url(), "POST", "Could not refresh provider models.", signal, { capability, provider },
      )) as AiCapabilityModels,
  };
}

/** Narrows a Capability Ladder client to the ladder of one capability, as the ladder editor expects it. */
export function capabilityLadderClient(
  client: AiCapabilitiesClient,
  capability: AiLadderCapability,
): AiLadderClient {
  return {
    save: (input, signal) => client.save({ capability, ...input }, signal),
    models: (provider, signal) => client.models(capability, provider, signal),
    refreshModels: (provider, signal) => client.refreshModels(capability, provider, signal),
  };
}
