import type {
  AiCatalogModel,
  AiModelEnabledWrite,
  AiModelOverride,
  AiModelSettings,
  AiProviderModels,
  AiProviderModelSource,
  AiSettingsSnapshot,
} from "../../chat/index.js";

/** Catalog row annotated with its discovery source when a provider reported it. */
export type SelectableModel = AiCatalogModel & { source?: AiProviderModelSource };

/** Maximum steps a Ladder write may contain when a provider repeats. */
export const MAX_LADDER_ROUTES = 64;

export function routeKey({ provider, model }: AiModelOverride): string {
  return `${provider}\0${model}`;
}

/** Merges catalog rows with discovered models, without Disabled Models. */
export function selectableModels(
  snapshot: AiSettingsSnapshot,
  entryFor: (provider: string) => { result?: AiProviderModels },
): SelectableModel[] {
  const disabled = new Set(snapshot.modelSettings?.disabled.map(routeKey));
  const rows = new Map<string, SelectableModel>();
  for (const row of snapshot.catalog) rows.set(routeKey(row), row);
  for (const { id } of snapshot.providers) {
    for (const option of entryFor(id).result?.models ?? []) {
      const key = routeKey(option);
      const known = rows.get(key);
      rows.set(key, known === undefined ? option : { ...known, source: option.source });
    }
  }
  return [...rows].filter(([key]) => !disabled.has(key)).map(([, row]) => row);
}

/** Keeps rows that were already shown in place and appends new ones. */
export function keepOrder<T extends AiModelOverride>(previous: readonly string[], rows: readonly T[]): T[] {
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
  if (snapshot.modelSettings === undefined || toggles.size === 0) return snapshot;
  const visible = (route: AiModelOverride): boolean => toggles.get(routeKey(route))?.enabled !== false;
  return {
    ...snapshot,
    catalog: snapshot.catalog.filter(visible),
    quickPicks: snapshot.quickPicks.filter(visible),
    modelSettings: {
      ...snapshot.modelSettings,
      disabled: [
        ...snapshot.modelSettings.disabled.filter((route) => !toggles.has(routeKey(route))),
        ...[...toggles.values()]
          .filter((toggle) => !toggle.enabled)
          .map(({ provider, model }) => ({ provider, model })),
      ],
    },
  };
}

/** Lists every model the Model Manager shows for a provider, including saved ones discovery no longer returns. */
export function managedModels(
  provider: string,
  catalog: readonly AiCatalogModel[],
  settings: AiModelSettings,
  result: AiProviderModels | undefined,
): SelectableModel[] {
  const rows = new Map<string, SelectableModel>();
  const add = (row: SelectableModel): void => {
    if (row.provider === provider && !rows.has(routeKey(row))) rows.set(routeKey(row), row);
  };
  for (const row of result?.models ?? []) add(row);
  for (const row of catalog) add({ ...row, source: "catalog" });
  for (const route of [...settings.disabled, ...settings.inUse]) {
    add({ provider: route.provider, model: route.model, capabilities: [], source: "saved" });
  }
  return [...rows.values()];
}
