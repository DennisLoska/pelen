import type { ModelDefinition } from "pelen/ai";
import type { AiCatalogModel, AiModelOverride, AiSettingsSnapshot } from "pelen/chat";
import { createOverrideStore, MODELS, QUICK_PICKS } from "./settings.js";

const ladder = Object.keys(MODELS);
const catalog: AiCatalogModel[] = Object.entries(MODELS).flatMap(([provider, models]) =>
  models.map((model: ModelDefinition) => ({
    provider, model: model.id, label: model.name,
    capabilities: [
      ...(model.capabilities?.images ? ["vision" as const] : []),
      ...(model.capabilities?.tools ? ["tools" as const] : []),
      ...(model.capabilities?.jsonSchema || model.capabilities?.jsonObject ? ["json" as const] : []),
    ],
  })),
);

const MAX_BODY_BYTES = 16_384;
const TOO_LARGE = Symbol("too-large");

function json(body: unknown, status = 200, headers?: HeadersInit): Response {
  return Response.json(body, { status, headers: { "cache-control": "no-store", ...headers } });
}

const invalid = () => json({ error: { code: "bad_request", message: "Invalid AI settings request." } }, 400);
const tooLarge = () =>
  json({ error: { code: "bad_request", message: "Request body too large.", retryable: false } }, 413);

async function readBody(req: Request, maxBytes: number): Promise<string | typeof TOO_LARGE> {
  const declared = req.headers.get("content-length");
  if (declared !== null && /^\d+$/.test(declared.trim()) && Number(declared) > maxBytes) {
    if (req.body !== null) {
      try {
        void req.body.cancel().catch(() => {});
      } catch {
        // Stream may already be locked or disturbed.
      }
    }
    return TOO_LARGE;
  }
  if (req.body === null) return "";
  const reader = req.body.getReader();
  const decoder = new TextDecoder();
  let total = 0;
  let text = "";
  let complete = false;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) {
        complete = true;
        break;
      }
      total += value.byteLength;
      if (total > maxBytes) return TOO_LARGE;
      text += decoder.decode(value, { stream: true });
    }
  } finally {
    if (!complete) {
      try {
        void reader.cancel().catch(() => {});
      } catch {
        // Ignore cancel errors during cleanup.
      }
    }
    try {
      reader.releaseLock();
    } catch {
      // Lock already released.
    }
  }
  return text + decoder.decode();
}

export function createMockSettingsHandler() {
  const { getOverride, setOverride } = createOverrideStore();
  const defaults: AiModelOverride = { provider: "anthropic", model: MODELS.anthropic[0].id };
  const snapshot = (): AiSettingsSnapshot => ({
    source: getOverride() ? "override" : "defaults",
    effective: getOverride() ?? defaults,
    override: getOverride(),
    ladder,
    providers: ladder.map((id, ladderIndex) => ({ id, ladderIndex, state: "ready" })),
    catalog,
    quickPicks: QUICK_PICKS,
    updatedAt: new Date().toISOString(),
  });
  return async (req: Request): Promise<Response> => {
    switch (req.method) {
      case "GET": return json(snapshot());
      case "DELETE": setOverride(undefined, null); return json(snapshot());
      case "PUT": {
        if (req.headers.get("content-type")?.split(";")[0]?.trim().toLowerCase() !== "application/json") return invalid();
        try {
          const raw = await readBody(req, MAX_BODY_BYTES);
          if (raw === TOO_LARGE) return tooLarge();
          const body: unknown = JSON.parse(raw);
          if (!body || typeof body !== "object" || Array.isArray(body) || !("provider" in body) || !("model" in body)) return invalid();
          const selected = catalog.find(entry => entry.provider === body.provider && entry.model === body.model);
          if (!selected) return invalid();
          setOverride(undefined, { provider: selected.provider, model: selected.model });
          return json(snapshot());
        } catch {
          return invalid();
        }
      }
      default: return json({ error: { code: "bad_request", message: "Method not allowed." } }, 405, { allow: "GET, PUT, DELETE" });
    }
  };
}

export const mockSettingsHandler = createMockSettingsHandler();
