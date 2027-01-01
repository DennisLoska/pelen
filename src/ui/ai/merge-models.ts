import type {
  AiCapability,
  AiCapabilityModel,
  AiCapabilityState,
  AiModelEnabledWrite,
  AiModelSettings,
  AiProviderModels,
  AiRoute,
  AiSettingsSnapshot,
} from "../../chat/index.js";

/** Every AI Capability in display order. */
export const AI_CAPABILITIES: readonly AiCapability[] = ["chat", "embedding", "image", "transcription"];

/** Maximum steps a Ladder write may contain when a provider repeats. */
export const MAX_LADDER_ROUTES = 64;

export function routeKey({ provider, model }: AiRoute): string {
  return `${provider}\0${model}`;
}

/** Display name of a route's model: its catalog label, or its ID. */
export function modelName(catalog: readonly AiCapabilityModel[], route: AiRoute): string {
  const key = routeKey(route);
  return catalog.find((row) => routeKey(row) === key)?.label ?? route.model;
}

/** Whether every word of `query` occurs in one of the texts, so "openai mini" finds a model by both. */
export function matchesQuery(texts: readonly (string | undefined)[], query: string): boolean {
  const all = texts.map((text) => text?.toLowerCase() ?? "");
  return query.toLowerCase().split(/\s+/).every((word) => all.some((text) => text.includes(word)));
}

/** Keeps rows that were already shown in place and appends new ones. */
export function keepOrder<T extends AiRoute>(previous: readonly string[], rows: readonly T[]): T[] {
  const rank = new Map(previous.map((key, index) => [key, index]));
  return rows
    .map((row, index) => ({ row, order: rank.get(routeKey(row)) ?? previous.length + index }))
    .sort((a, b) => a.order - b.order)
    .map(({ row }) => row);
}

/** Applies unconfirmed changes to a snapshot. Returns the same object when there are none. */
export function applyModelToggles(
  snapshot: AiSettingsSnapshot,
  toggles: ReadonlyMap<string, AiModelEnabledWrite>,
): AiSettingsSnapshot {
  if (toggles.size === 0) return snapshot;
  const capabilities = { ...snapshot.capabilities };
  for (const capability of AI_CAPABILITIES) {
    const state = capabilities[capability];
    if (state === undefined) continue;
    capabilities[capability] = {
      ...state,
      catalog: state.catalog.filter((row) => toggles.get(routeKey(row))?.enabled !== false),
    };
  }
  return {
    ...snapshot,
    capabilities,
    models: {
      ...snapshot.models,
      disabled: [
        ...snapshot.models.disabled.filter((route) => !toggles.has(routeKey(route))),
        ...[...toggles.values()]
          .filter((toggle) => !toggle.enabled)
          .map(({ provider, model }) => ({ provider, model })),
      ],
    },
  };
}

/** Lists the chat models of a provider, including saved ones that discovery no longer returns. */
export function managedModels(
  provider: string,
  catalog: readonly AiCapabilityModel[],
  settings: AiModelSettings,
  result: AiProviderModels | undefined,
): AiCapabilityModel[] {
  const rows = new Map<string, AiCapabilityModel>();
  const add = (row: AiCapabilityModel): void => {
    if (row.provider === provider && !rows.has(routeKey(row))) rows.set(routeKey(row), row);
  };
  for (const row of result?.models ?? []) add(row);
  for (const row of catalog) add({ ...row, source: "catalog" });
  const used = settings.inUse.filter((route) => route.capability === "chat");
  for (const route of [...settings.disabled, ...used]) {
    add({ provider: route.provider, model: route.model, capabilities: [], source: "saved" });
  }
  return [...rows.values()];
}

/**
 * Merges the models of a Capability State with models discovered since. The newer source wins for a
 * model both know, for example when a local server has loaded it in the meantime. A model that was
 * disabled after its discovery stays out, unless the state still lists it as an active step.
 */
export function capabilityCatalog(
  state: AiCapabilityState,
  updatedAt: string,
  entryFor: (provider: string) => { result?: AiProviderModels },
  disabled: readonly AiRoute[],
): AiCapabilityModel[] {
  const hidden = new Set(disabled.map(routeKey));
  const rows = new Map<string, AiCapabilityModel>(state.catalog.map((row) => [routeKey(row), row]));
  for (const { id } of state.providers) {
    const result = entryFor(id).result;
    if (result === undefined) continue;
    const newer = result.checkedAt !== null && Date.parse(result.checkedAt) >= Date.parse(updatedAt);
    for (const option of result.models) {
      const key = routeKey(option);
      const known = rows.get(key);
      if (known === undefined && hidden.has(key)) continue;
      rows.set(key, known === undefined ? option : newer ? { ...known, ...option, loaded: option.loaded } : known);
    }
  }
  return [...rows.values()];
}
