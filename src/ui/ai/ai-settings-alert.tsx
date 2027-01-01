import { Show, type JSX } from "solid-js";
import { usePelenUi } from "../i18n/index.js";
import { IconAlert } from "../icons.js";
import { Alert, AlertDescription, AlertTitle } from "../primitives/alert.js";
import { Button } from "../primitives/button.js";
import type { AiSettingsController } from "./create-ai-settings.js";
import { useBlockSettings } from "./settings-context.js";

/** Props for {@link AiSettingsAlert}. */
export interface AiSettingsAlertProps {
  /**
   * Settings to use instead of those of the nearest {@link AiSettingsProvider}. Read once.
   * @default undefined
   */
  settings?: AiSettingsController;
  /** Additional classes merged onto the alert. */
  class?: string;
}

/**
 * Tells that the AI settings could not be loaded and offers another try. Renders nothing otherwise.
 *
 * @remarks The other blocks only say that they have no data, so one page needs just one alert.
 * @example
 * ```tsx
 * import { ActiveRoute, AiSettingsAlert, AiSettingsProvider } from "@pelen/kit/ui";
 *
 * const view = (
 *   <AiSettingsProvider>
 *     <AiSettingsAlert />
 *     <ActiveRoute capability="chat" />
 *   </AiSettingsProvider>
 * );
 * ```
 */
export function AiSettingsAlert(props: AiSettingsAlertProps): JSX.Element {
  const ui = usePelenUi();
  const t = () => ui.messages().aiSettings;
  const settings = useBlockSettings(props);
  return (
    <Show when={settings.error()}>
      <Alert variant="destructive" class={props.class}>
        <IconAlert size={16} />
        <AlertTitle>{t().loadErrorTitle}</AlertTitle>
        {/* The default opacity is too faint for the button. */}
        <AlertDescription class="flex flex-wrap items-center justify-between gap-3 opacity-100">
          <span>{t().loadErrorDescription}</span>
          <Button variant="outline" size="sm" onClick={() => void settings.refresh()}>
            {t().tryAgain}
          </Button>
        </AlertDescription>
      </Alert>
    </Show>
  );
}
