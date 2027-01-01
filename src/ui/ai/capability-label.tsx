import { Show, type JSX } from "solid-js";
import { Dynamic } from "solid-js/web";
import type { AiCapability } from "../../chat/index.js";
import { cn } from "../cn.js";
import { usePelenUi } from "../i18n/index.js";
import { IconDatabase, IconImage, IconMessage, IconMic, type IconProps } from "../icons.js";
import { Badge } from "../primitives/badge.js";

const ICONS: Readonly<Record<AiCapability, (props: IconProps) => JSX.Element>> = {
  chat: IconMessage,
  embedding: IconDatabase,
  image: IconImage,
  transcription: IconMic,
};

/** Props for {@link CapabilityLabel}. */
export interface CapabilityLabelProps {
  /** AI Capability to name. */
  capability: AiCapability;
  /** `"heading"` renders a heading element, `"badge"` a small inline badge. @default "badge" */
  variant?: "badge" | "heading";
  /** Heading element of the `"heading"` variant. @default "h3" */
  as?: "h2" | "h3" | "h4";
  /** Adds one sentence about what the capability does. @default false */
  description?: boolean;
  /** Additional classes merged onto the root element. */
  class?: string;
}

/**
 * Names an AI Capability with its icon: Text, Embedding, Image or Speech to text.
 *
 * @example
 * ```tsx
 * import { CapabilityLabel } from "@pelen/kit/ui";
 *
 * const view = <CapabilityLabel capability="embedding" variant="heading" description />;
 * ```
 */
export function CapabilityLabel(props: CapabilityLabelProps): JSX.Element {
  const ui = usePelenUi();
  const t = () => ui.messages().aiCapabilities;
  const description = (): JSX.Element => (
    <Show when={props.description}>
      <p class="text-sm text-muted-foreground">{t().description(props.capability)}</p>
    </Show>
  );
  return (
    <Show
      when={props.variant === "heading"}
      fallback={
        <div data-capability={props.capability} class={cn("grid justify-items-start gap-1", props.class)}>
          <Badge variant="secondary" class="gap-1.5">
            <Dynamic component={ICONS[props.capability]} size={12} />
            {t().name(props.capability)}
          </Badge>
          {description()}
        </div>
      }
    >
      <div data-capability={props.capability} class={cn("grid gap-1", props.class)}>
        <Dynamic
          component={props.as ?? "h3"}
          class="flex items-center gap-2 text-base font-semibold leading-tight text-foreground"
        >
          <Dynamic component={ICONS[props.capability]} size={18} class="shrink-0 text-muted-foreground" />
          {t().name(props.capability)}
        </Dynamic>
        {description()}
      </div>
    </Show>
  );
}
