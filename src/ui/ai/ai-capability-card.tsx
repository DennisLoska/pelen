import type { JSX } from "solid-js";
import type { AiCapability, AiSettingsClient, AiSettingsSnapshot } from "../../chat/index.js";
import { usePelenUi } from "../i18n/index.js";
import { CapabilitySettings } from "./capability-settings.js";
import type { AiSettingsController } from "./create-ai-settings.js";
import { SettingsCard, type SettingsCardConfig } from "./settings-card.js";
import { createSettingsTarget } from "./settings-target.js";

/** Controls which parts {@link AiCapabilityCard} renders; every section defaults to `true`. */
export interface AiCapabilityCardSections {
  /** Shows the model picker. @default true */
  model?: boolean;
  /** Shows the capability's fallback ladder when it can be edited. @default true */
  fallbackLadder?: boolean;
  /** Shows the availability of every provider. @default true */
  providers?: boolean;
}

/** Props for {@link AiCapabilityCard}. */
export interface AiCapabilityCardProps extends SettingsCardConfig {
  /** AI Capability that the card configures. */
  capability: AiCapability;
  /**
   * Shared {@link AiSettingsController}. Cards with the same controller share one snapshot and one
   * initial request. Takes precedence over `client`, `endpoint` and `apiBase`.
   */
  controller?: AiSettingsController;
  /** Custom AI Settings client transport (e.g. tRPC/RPC adapter). */
  client?: AiSettingsClient;
  /** AI Settings endpoint URL used when `controller` and `client` are omitted. */
  endpoint?: string;
  /**
   * API Base whose AI Settings endpoint is used when `controller`, `client` and `endpoint` are omitted.
   * Without it, the card uses the nearest {@link PelenApiProvider}.
   */
  apiBase?: string;
  /** Custom `fetch` implementation used with `endpoint` or an API Base. */
  fetch?: typeof fetch;
  /** Optional visibility toggles for the parts of the card. */
  sections?: AiCapabilityCardSections;
  /** Expands the fallback ladder section initially. @default false */
  ladderDefaultOpen?: boolean;
  /** Content shown above the settings, such as the state of a search index. */
  notice?: JSX.Element;
  /** Called with the updated AI Settings Snapshot after the card saved the ladder. */
  onSaved?: (snapshot: AiSettingsSnapshot) => void;
}

/**
 * Settings card for one AI Capability: active route, provider availability, model picker and the
 * capability's fallback ladder in a section that starts collapsed.
 *
 * Picking a model makes it the first step of the capability's ladder.
 *
 * @remarks The target precedence is `controller` > `client` > `endpoint` > `apiBase` > the nearest
 * `PelenApiProvider`. An embedding model in another Embedding Space cannot be compared with vectors
 * stored so far, so the card asks for confirmation and then replaces the whole ladder. Local models
 * that their server reports as not loaded carry a badge.
 * @example
 * ```tsx
 * import { AiCapabilityCard, createAiSettings } from "@pelen/kit/ui";
 *
 * export function ModelSettings() {
 *   // Both cards share one controller, so the settings load only once.
 *   const settings = createAiSettings({ apiBase: "/api" });
 *   return (
 *     <div class="grid gap-6">
 *       <AiCapabilityCard capability="chat" controller={settings} />
 *       <AiCapabilityCard capability="embedding" controller={settings} collapsible />
 *     </div>
 *   );
 * }
 * ```
 */
export function AiCapabilityCard(props: AiCapabilityCardProps): JSX.Element {
  const ui = usePelenUi();
  const t = () => ui.messages().aiCapabilities;
  const controller = createSettingsTarget(props);
  return (
    <SettingsCard
      defaultTitle={t().title(props.capability)}
      defaultDescription={t().description(props.capability)}
      defaultClass="min-w-0"
      defaultContentClass="flex flex-col gap-5"
      collapsible={props.collapsible}
      defaultOpen={props.defaultOpen}
      open={props.open}
      onOpenChange={props.onOpenChange}
      title={props.title}
      description={props.description}
      headerActions={props.headerActions}
      class={props.class}
      contentClass={props.contentClass}
    >
      {props.notice}
      <CapabilitySettings
        capability={props.capability}
        controller={controller()}
        sections={props.sections}
        ladderDefaultOpen={props.ladderDefaultOpen}
        onSaved={props.onSaved}
      />
    </SettingsCard>
  );
}
