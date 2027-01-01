import { Match, Switch, type JSX } from "solid-js";
import type { AiCapability } from "../../chat/index.js";
import { cn } from "../cn.js";
import { usePelenUi } from "../i18n/index.js";
import { Skeleton } from "../primitives/skeleton.js";
import type { AiSettingsController } from "./create-ai-settings.js";

/** Props that every block for one AI Capability accepts. */
export interface CapabilityBlockProps {
  /** AI Capability that the block shows. */
  capability: AiCapability;
  /**
   * Settings to use instead of those of the nearest {@link AiSettingsProvider}. Read once.
   * @default undefined
   */
  settings?: AiSettingsController;
  /** Additional classes merged onto the root element. */
  class?: string;
}

/** Root of a block: names its capability and covers loading, load errors and missing capabilities. */
export function CapabilityBlock(props: {
  capability: AiCapability;
  settings: AiSettingsController;
  label: string;
  class?: string;
  /** Lets code move the focus to the block, for example after its focused button was disabled. */
  ref?: (element: HTMLDivElement) => void;
  children: JSX.Element;
}): JSX.Element {
  const ui = usePelenUi();
  const t = () => ui.messages().aiCapabilities;
  return (
    <div
      ref={(element) => props.ref?.(element)}
      role="group"
      tabIndex={props.ref ? -1 : undefined}
      aria-label={props.label}
      data-capability={props.capability}
      class={cn("grid min-w-0 content-start gap-2 rounded-md focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-ring", props.class)}
    >
      <Switch fallback={
        <p class="text-sm text-muted-foreground">
          <span class="font-medium text-foreground">{t().unavailableTitle(props.capability)}</span>{" "}
          {t().unavailableDescription(props.capability)}
        </p>
      }>
        <Match when={props.settings.capability(props.capability).available()}>{props.children}</Match>
        <Match when={props.settings.snapshot() === undefined && props.settings.error()}>
          <p class="text-sm text-muted-foreground">{t().loadFailed(props.capability)}</p>
        </Match>
        <Match when={props.settings.snapshot() === undefined}>
          <Skeleton data-slot="skeleton" class="h-4 w-32" />
          <Skeleton data-slot="skeleton" class="h-11 w-full" />
        </Match>
      </Switch>
    </div>
  );
}

/** Root of a block for the whole settings. */
export function SettingsBlock(props: {
  settings: AiSettingsController;
  label: string;
  class?: string;
  children: JSX.Element;
}): JSX.Element {
  const ui = usePelenUi();
  return (
    <div role="group" aria-label={props.label} class={cn("grid min-w-0 content-start gap-2", props.class)}>
      <Switch>
        <Match when={props.settings.snapshot()}>{props.children}</Match>
        <Match when={props.settings.error()}>
          <p class="text-sm text-muted-foreground">{ui.messages().aiSettings.loadErrorTitle}</p>
        </Match>
        <Match when={true}>
          <Skeleton data-slot="skeleton" class="h-11 w-full" />
          <Skeleton data-slot="skeleton" class="h-11 w-full" />
        </Match>
      </Switch>
    </div>
  );
}

/** Small line above the content of a block: what it shows, and optionally where that comes from. */
export function BlockCaption(props: { label: string; children?: JSX.Element }): JSX.Element {
  return (
    <div class="flex min-h-6 flex-wrap items-center justify-between gap-2">
      <span class="text-sm font-medium text-foreground">{props.label}</span>
      {props.children}
    </div>
  );
}
