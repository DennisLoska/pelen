import { mergeHeaders } from "./config.js";
import { isRecord } from "./transports/http-shared.js";
import type { ProviderConfig } from "./types.js";

/** One model from LM Studio's native `/api/v1/models` listing. */
export interface NativeModel {
  readonly id: string;
  readonly label: string;
  readonly embedding: boolean;
  readonly loaded: boolean;
}

/** `http://host/v1` serves the OpenAI-compatible API; the native API sits next to it at `/api/v1`. */
function nativeModelsURL(baseURL: string): string {
  return `${baseURL.trim().replace(/\/+$/, "").replace(/\/v1$/, "")}/api/v1/models`;
}

function text(value: unknown): string | undefined {
  return typeof value === "string" && value.length > 0 && value === value.trim() ? value : undefined;
}

/**
 * Lists every downloaded LM Studio model, loaded or not. Returns `undefined` for any other provider
 * and whenever the native API is missing (404), unreachable or malformed: it only enriches discovery.
 */
export async function listNativeModels(
  config: ProviderConfig,
  apiKey: string | undefined,
  signal: AbortSignal,
): Promise<readonly NativeModel[] | undefined> {
  if (config.kind !== "openai-compatible" || config.nativeDiscovery !== "lmstudio") return undefined;
  try {
    const response = await (config.fetch ?? globalThis.fetch)(
      nativeModelsURL(config.baseURL),
      {
        headers: {
          ...mergeHeaders(config.headers),
          accept: "application/json",
          ...(apiKey !== undefined ? { authorization: `Bearer ${apiKey}` } : {}),
        },
        redirect: "manual",
        signal,
      },
    );
    if (!response.ok) {
      void response.body?.cancel().catch(() => undefined);
      return undefined;
    }
    const payload: unknown = await response.json();
    if (!isRecord(payload) || !Array.isArray(payload.models)) return undefined;
    return (payload.models as readonly unknown[]).flatMap((entry): NativeModel[] => {
      const key = isRecord(entry) ? text(entry.key) : undefined;
      if (!isRecord(entry) || key === undefined) return [];
      const label = text(entry.display_name) ?? key;
      const embedding = entry.type === "embedding";
      const instances = (Array.isArray(entry.loaded_instances) ? entry.loaded_instances : [])
        .flatMap((instance: unknown) => (isRecord(instance) ? (text(instance.id) ?? []) : []));
      // A model loaded under a custom identifier answers to that instance ID as well as to its key.
      return [
        { id: key, label, embedding, loaded: instances.length > 0 },
        ...instances.filter((id) => id !== key).map((id) => ({ id, label, embedding, loaded: true })),
      ];
    });
  } catch {
    return undefined;
  }
}
