import { Show, type JSX } from "solid-js";
import type { AiCapabilityState, AiProviderStatus, AiRoute } from "../../chat/index.js";
import { cn } from "../cn.js";
import { usePelenUi } from "../i18n/index.js";
import { formatCooldownTime } from "./format-time.js";
import { routeKey } from "./merge-models.js";

/** What is known about the availability of a route. */
export interface RouteStatus {
  readonly state: AiProviderStatus["state"];
  readonly cooldownUntil?: string;
  /** `false` when a local server does not have the model in memory. */
  readonly loaded?: boolean;
}

/** Status of a step: its own while the server uses it, else the one of its provider. */
export function routeStatus(state: AiCapabilityState | undefined, route: AiRoute): RouteStatus | undefined {
  const key = routeKey(route);
  const step = state?.routes.find((entry) => routeKey(entry) === key);
  if (step !== undefined) return step;
  const provider = state?.providers.find((entry) => entry.id === route.provider);
  return provider && {
    state: provider.state,
    cooldownUntil: provider.cooldownUntil,
    loaded: state?.catalog.find((entry) => routeKey(entry) === key)?.loaded,
  };
}

/** Says why a route cannot answer right now. Renders nothing for a route that can. */
export function RouteProblem(props: { status: RouteStatus | undefined; class?: string }): JSX.Element {
  const ui = usePelenUi();
  const t = () => ui.messages().aiSettings;
  const problem = (): string | undefined => {
    const status = props.status;
    if (status === undefined) return undefined;
    if (status.state === "unconfigured") return t().providerStateUnconfigured;
    if (status.state === "cooldown") return t().providerStateCooldown;
    return status.loaded === false ? ui.messages().aiCapabilities.notLoaded : undefined;
  };
  return (
    <Show when={problem()}>
      {(text) => (
        <span class={cn("text-xs text-warning", props.class)}>
          {text()}
          <Show when={props.status?.state === "cooldown" ? props.status.cooldownUntil : undefined}>
            {(until) => (
              <>
                {` ${t().cooldownUntil} `}
                <time datetime={until()}>{formatCooldownTime(until(), ui.formatLocale())}</time>
              </>
            )}
          </Show>
        </span>
      )}
    </Show>
  );
}
