import { createEffect, createMemo, onCleanup, untrack, type Accessor } from "solid-js";
import type { AiSettingsClient } from "../../chat/index.js";
import { usePelenApi } from "../api/pelen-api.js";
import { createAiSettings, type AiSettingsController } from "./create-ai-settings.js";

/** Props that select the AI Settings of a component. */
export interface SettingsTarget {
  readonly controller?: AiSettingsController;
  readonly client?: AiSettingsClient;
  readonly endpoint?: string;
  readonly apiBase?: string;
  readonly fetch?: typeof fetch;
}

/**
 * Resolves the controller of a settings component: `controller` > `client` > `endpoint` > `apiBase` >
 * the nearest `PelenApiProvider`. It loads the settings once while `needed` is true and nobody else did.
 */
export function createSettingsTarget(
  target: SettingsTarget,
  needed: Accessor<boolean> = () => true,
): Accessor<AiSettingsController | undefined> {
  const api = usePelenApi();
  // One memo per prop: with spread props, a change of any of them would otherwise create a new
  // controller, which reloads the settings and drops unsaved changes.
  const given = createMemo(() => target.controller);
  const client = createMemo(() => target.client);
  const endpoint = createMemo(() => target.endpoint);
  const apiBase = createMemo(() => target.apiBase ?? api?.apiBase);
  const fetchImpl = createMemo(() => target.fetch);
  const controller = createMemo<AiSettingsController | undefined>(() => {
    const shared = given();
    if (shared !== undefined) return shared;
    const transport = client();
    if (transport !== undefined) return untrack(() => createAiSettings({ client: transport }));
    const url = endpoint();
    const base = apiBase();
    if (url === undefined && base === undefined) return undefined;
    const fetchOption = fetchImpl() !== undefined ? { fetch: fetchImpl() } : {};
    return untrack(() =>
      createAiSettings(url !== undefined ? { endpoint: url, ...fetchOption } : { apiBase: base, ...fetchOption }),
    );
  });

  let disposed = false;
  onCleanup(() => {
    disposed = true;
  });
  const idle = (ctrl: AiSettingsController): boolean =>
    ctrl.snapshot() === undefined && !ctrl.loading() && !ctrl.error();
  createEffect(() => {
    const ctrl = controller();
    if (ctrl === undefined || !needed() || !idle(ctrl)) return;
    // Waits for the owner of a shared controller, who may load it in the same tick.
    queueMicrotask(() => {
      if (!disposed && untrack(controller) === ctrl && untrack(() => idle(ctrl))) void ctrl.refresh();
    });
  });
  return controller;
}
