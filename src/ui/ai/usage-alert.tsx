import { Show, type JSX } from "solid-js";
import { usePelenUi } from "../i18n/index.js";
import { IconAlert } from "../icons.js";
import { Alert, AlertDescription, AlertTitle } from "../primitives/alert.js";
import { Button } from "../primitives/button.js";
import { useBlockUsage, type UsageBlockProps } from "./usage-block.js";

/** Props for {@link UsageAlert}. */
export type UsageAlertProps = UsageBlockProps;

/**
 * Tells that the usage could not be loaded and offers another try. Renders nothing otherwise.
 *
 * @remarks The other blocks only say that they have no data, so one page needs just one alert. After a
 * failed refresh they keep showing the last data.
 * @example
 * ```tsx
 * import { UsageAlert, UsageSummary, createUsageCost } from "@pelen/kit/ui";
 *
 * export function Usage() {
 *   const usage = createUsageCost();
 *   return (
 *     <>
 *       <UsageAlert usage={usage} />
 *       <UsageSummary usage={usage} />
 *     </>
 *   );
 * }
 * ```
 */
export function UsageAlert(props: UsageAlertProps): JSX.Element {
  const ui = usePelenUi();
  const t = () => ui.messages().usage;
  const usage = useBlockUsage(props);
  return (
    <Show when={usage.error()}>
      {(error) => (
        <Alert variant="destructive" class={props.class}>
          <IconAlert size={16} />
          <AlertTitle>{t().loadErrorTitle}</AlertTitle>
          {/* The default opacity is too faint for the button. */}
          <AlertDescription class="flex flex-wrap items-center justify-between gap-3 opacity-100">
            <span>{error().message}</span>
            <Button variant="outline" size="sm" onClick={() => void usage.refresh()}>{t().retry}</Button>
          </AlertDescription>
        </Alert>
      )}
    </Show>
  );
}
