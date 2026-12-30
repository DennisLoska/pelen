import { createEffect, createMemo, type Accessor } from "solid-js";
import type { AiSettingsSnapshot } from "../../chat/index.js";
import type { AiModelsController } from "./create-models-controller.js";
import { keepOrder, routeKey, selectableModels, type SelectableModel } from "./merge-models.js";

/** Chat models for a picker, kept in place while discovery adds more. */
export interface SelectableCatalog {
  catalog: Accessor<SelectableModel[]>;
  /** Whether a provider is being checked for new models. */
  discovering: Accessor<boolean>;
}

/** Merges the chat catalog with live discovery, which it starts once for every provider. */
export function createSelectableCatalog(
  snapshot: Accessor<AiSettingsSnapshot | undefined>,
  models: Accessor<AiModelsController | undefined>,
): SelectableCatalog {
  createEffect(() => {
    models()?.ensure(snapshot()?.providers.map((provider) => provider.id) ?? []);
  });
  const catalog = createMemo<SelectableModel[]>((previous) => {
    const current = snapshot();
    const discovery = models();
    if (current === undefined) return [];
    if (discovery === undefined) return current.catalog;
    return keepOrder(
      previous.map(routeKey),
      selectableModels(current, (id) => discovery.entry(id)),
    );
  }, []);
  const discovering = () =>
    snapshot()?.providers.some((provider) => models()?.entry(provider.id).loading) ?? false;
  return { catalog, discovering };
}
