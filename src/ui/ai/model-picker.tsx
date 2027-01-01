import { createEffect, createMemo, createSignal, createUniqueId, on, Show, type JSX } from "solid-js";
import type { AiRoute } from "../../chat/index.js";
import { usePelenUi } from "../i18n/index.js";
import { CapabilityBlock, type CapabilityBlockProps } from "./capability-block.js";
import type { AiLadderWriteResult } from "./create-capability-settings.js";
import { ModelSelect } from "./model-select.js";
import { createReindexPrompt, ReindexDialog } from "./reindex-dialog.js";
import { useBlockSettings } from "./settings-context.js";

/** Props for {@link ModelPicker}. */
export interface ModelPickerProps extends CapabilityBlockProps {
  /**
   * Model to show as chosen.
   * @default undefined
   * Shows the first step of the capability's ladder.
   */
  value?: AiRoute | null;
  /**
   * Called with the chosen model.
   * @default undefined
   * Makes the model the first step of the ladder: see {@link AiCapabilityController.use}.
   */
  onSelect?: (route: AiRoute) => void;
  /** Shows a search field above the list. @default true */
  searchable?: boolean;
  /** Shows the capability as a label above the button. The button is always named after it. @default true */
  showLabel?: boolean;
}

/**
 * Lets users choose a model of one AI Capability from a searchable list that is grouped by provider.
 *
 * @remarks Without `onSelect`, a choice becomes the first ladder step and is saved at once. While the
 * capability has unsaved ladder changes, the choice only changes that draft. An embedding model from
 * another Embedding Space asks for confirmation first. The list shows the models of the snapshot and
 * asks the providers for more when it opens.
 * @example
 * ```tsx
 * import { AiSettingsProvider, ModelPicker } from "@pelen/kit/ui";
 *
 * const view = (
 *   <AiSettingsProvider>
 *     <ModelPicker capability="transcription" />
 *   </AiSettingsProvider>
 * );
 * ```
 * @example
 * ```tsx
 * import { AiSettingsProvider, ModelPicker } from "@pelen/kit/ui";
 * import type { AiRoute } from "@pelen/kit/chat";
 * import { createSignal } from "solid-js";
 *
 * export function JudgeModel() {
 *   const [judge, setJudge] = createSignal<AiRoute | null>(null);
 *   return (
 *     <AiSettingsProvider>
 *       <ModelPicker capability="chat" value={judge()} onSelect={setJudge} />
 *     </AiSettingsProvider>
 *   );
 * }
 * ```
 */
export function ModelPicker(props: ModelPickerProps): JSX.Element {
  const ui = usePelenUi();
  const t = () => ui.messages().aiCapabilities;
  const settings = useBlockSettings(props);
  const current = createMemo(() => settings.capability(props.capability));
  const labelId = createUniqueId();
  const prompt = createReindexPrompt(current);
  const [result, setResult] = createSignal<AiLadderWriteResult>();
  // Another capability, or another server: its settings have to load first.
  createEffect(on([current, () => current().available()], () => {
    prompt.cancel();
    setResult(undefined);
  }, { defer: true }));
  // The draft was saved or dropped since.
  createEffect(() => {
    if (!current().dirty()) setResult((last) => (last === "drafted" ? undefined : last));
  });

  const controlled = (): boolean => props.onSelect !== undefined;
  const value = (): AiRoute | null => (props.value !== undefined ? props.value : current().steps()[0]) ?? null;
  const pick = (route: AiRoute): void => {
    if (props.onSelect) {
      props.onSelect(route);
      return;
    }
    const target = current();
    setResult(undefined);
    void prompt.run((options) => target.use(route, options), route, setResult);
  };
  const message = (): string | undefined => {
    switch (result()) {
      case "drafted":
        return t().pickDrafted(props.capability);
      case "conflict":
        return t().pickConflict;
      case "invalid":
        return ui.messages().aiSettings.ladderWriteInvalid;
      case "unavailable":
        return ui.messages().aiSettings.ladderWriteUnavailable;
      default:
        return undefined;
    }
  };

  return (
    <CapabilityBlock
      capability={props.capability}
      settings={settings}
      label={t().model(props.capability)}
      class={props.class}
    >
      <Show when={props.showLabel !== false}>
        <span id={labelId} class="text-sm font-medium text-foreground">{t().model(props.capability)}</span>
      </Show>
      <ModelSelect
        settings={settings}
        current={current()}
        label={t().model(props.capability)}
        labelledBy={props.showLabel !== false ? labelId : undefined}
        value={value()}
        placeholder={t().chooseModel(props.capability)}
        searchable={props.searchable}
        disabled={!controlled() && !current().editable()}
        onSelect={pick}
      />
      <Show when={!controlled() && !current().editable()}>
        <p class="text-xs text-muted-foreground">{t().readOnly(props.capability)}</p>
      </Show>
      <Show when={message()}>
        {(text) => (
          <Show
            when={result() === "drafted"}
            fallback={<p role="alert" class="text-sm text-destructive">{text()}</p>}
          >
            <p role="status" class="text-xs text-muted-foreground">{text()}</p>
          </Show>
        )}
      </Show>
      <ReindexDialog prompt={prompt} />
    </CapabilityBlock>
  );
}
