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

function json(body: unknown, status = 200, headers?: HeadersInit): Response {
  return Response.json(body, { status, headers: { "cache-control": "no-store", ...headers } });
}

const invalid = () => json({ error: { code: "bad_request", message: "Invalid AI settings request." } }, 400);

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
          const body: unknown = await req.json();
          if (!body || typeof body !== "object" || !("provider" in body) || !("model" in body)) return invalid();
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
