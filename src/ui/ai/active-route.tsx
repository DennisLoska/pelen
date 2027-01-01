import { createMemo, Show, type JSX } from "solid-js";
import { usePelenUi } from "../i18n/index.js";
import { BlockCaption, CapabilityBlock, type CapabilityBlockProps } from "./capability-block.js";
import { LadderSource } from "./ladder-source.js";
import { modelName, routeKey } from "./merge-models.js";
import { RouteProblem } from "./route-status.js";
import { useBlockSettings } from "./settings-context.js";

/** Props for {@link ActiveRoute}. */
export type ActiveRouteProps = CapabilityBlockProps;

/**
 * Shows the provider and model that currently answer for one AI Capability, where that choice comes
 * from, and why a preferred model does not answer.
 *
 * @example
 * ```tsx
 * import { ActiveRoute, AiSettingsProvider } from "@pelen/kit/ui";
 *
 * const view = (
 *   <AiSettingsProvider>
 *     <ActiveRoute capability="chat" />
 *   </AiSettingsProvider>
 * );
 * ```
 */
export function ActiveRoute(props: ActiveRouteProps): JSX.Element {
  const ui = usePelenUi();
  const t = () => ui.messages().aiCapabilities;
  const settings = useBlockSettings(props);
  const current = createMemo(() => settings.capability(props.capability));
  const effective = () => current().state()?.effective ?? undefined;
  const first = () => current().state()?.routes[0];
  /** The preferred step while another one, or none, answers. */
  const skipped = () => {
    const [step, route] = [first(), effective()];
    return step !== undefined && (route === undefined || routeKey(step) !== routeKey(route)) ? step : undefined;
  };

  return (
    <CapabilityBlock
      capability={props.capability}
      settings={settings}
      label={t().activeModel(props.capability)}
      class={props.class}
    >
      <BlockCaption label={t().activeModel(props.capability)}>
        <LadderSource settings={current()} />
      </BlockCaption>
      <div class="grid gap-0.5">
        <Show
          when={effective()}
          fallback={<p class="text-sm text-warning">{t().noActiveModel(props.capability)}</p>}
        >
          {(route) => (
            <>
              <p class="flex flex-wrap items-baseline gap-x-2 text-foreground">
                <span class="min-w-0 break-words font-medium">{modelName(current().catalog(), route())}</span>
                <span class="text-sm text-muted-foreground">{settings.providerName(route().provider)}</span>
              </p>
              <p class="break-all font-mono text-xs text-muted-foreground">
                {`${route().provider} / ${route().model}`}
              </p>
            </>
          )}
        </Show>
        <Show when={skipped()}>
          {(step) => (
            <p class="flex flex-wrap items-baseline gap-x-1.5 pt-1 text-xs text-muted-foreground">
              <span>{t().firstChoice(modelName(current().catalog(), step()))}</span>
              <RouteProblem status={step()} />
            </p>
          )}
        </Show>
      </div>
    </CapabilityBlock>
  );
}
