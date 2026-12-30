import { Show, type JSX } from "solid-js";
import type { AiCapabilityState } from "../../chat/index.js";
import { usePelenUi } from "../i18n/index.js";
import { IconAlert } from "../icons.js";
import { Alert, AlertDescription, AlertTitle } from "../primitives/alert.js";
import { formatCooldownTime } from "./provider-status-list.js";

/** Props for the internal {@link ActiveModelAlert}. */
export interface ActiveModelAlertProps {
  /** Route that serves chat, or `null` when none is ready. */
  effective: AiCapabilityState["effective"];
  /** Availability of that route, or of the pinned route when it is unavailable. */
  status: AiCapabilityState["effectiveStatus"];
}

/** Warns when the active chat model cannot serve requests right now. */
export function ActiveModelAlert(props: ActiveModelAlertProps): JSX.Element {
  const ui = usePelenUi();
  const t = () => ui.messages().aiSettings;
  const isUnavailable = (): boolean =>
    props.effective === null || (props.status !== undefined && props.status.state !== "ready");
  return (
    <Show when={isUnavailable()}>
      <Alert variant="destructive" class="border-warning/50 text-warning">
        <IconAlert size={16} />
        <AlertTitle>{t().activeModelUnavailableTitle}</AlertTitle>
        <AlertDescription>
          <Show
            when={props.effective !== null || props.status !== undefined}
            fallback={t().activeModelUnconfigured}
          >
            <Show when={props.status?.cooldownUntil} fallback={t().activeModelUnavailable}>
              {(until) => (
                <>
                  {t().activeModelUnavailableUntilPrefix}
                  <time datetime={until()}>{formatCooldownTime(until(), ui.formatLocale())}</time>
                  {t().activeModelUnavailableUntilSuffix}
                </>
              )}
            </Show>
          </Show>
        </AlertDescription>
      </Alert>
    </Show>
  );
}
