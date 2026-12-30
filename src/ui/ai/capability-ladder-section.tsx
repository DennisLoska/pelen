import { useCollapsibleContext } from "@kobalte/core/collapsible";
import { createMemo, createSignal, createUniqueId, untrack, type JSX } from "solid-js";
import type {
  AiCapability,
  AiLadderClient,
  AiLadderRouteStatus,
  AiLadderState,
  AiModelOverride,
  AiProviderStatus,
  AiSettingsSnapshot,
} from "../../chat/index.js";
import { capabilityState } from "../../chat/index.js";
import { cn } from "../cn.js";
import { usePelenUi } from "../i18n/index.js";
import { IconChevronDown } from "../icons.js";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "../primitives/collapsible.js";
import type { AiModelsController } from "./create-models-controller.js";
import { LadderEditorCore, type LadderEditorLabels } from "./fallback-ladder-editor.js";

/** Props for the internal {@link CapabilityLadderSection}. */
export interface CapabilityLadderSectionProps {
  capability: AiCapability;
  ladder: AiLadderState;
  /** Active steps shown while no model is pinned. */
  summary: string;
  routes: readonly AiLadderRouteStatus[];
  providers: readonly AiProviderStatus[];
  /** Pinned model that bypasses the ladder. */
  activeOverride: AiModelOverride | null;
  /** Omit for a read-only ladder. */
  client?: AiLadderClient;
  models?: AiModelsController;
  disabled?: readonly AiModelOverride[];
  /** Expands the section initially. @default false */
  defaultOpen?: boolean;
  confirmSave?: (routes: readonly AiModelOverride[] | null) => boolean | Promise<boolean>;
  onSaved?: (snapshot: AiSettingsSnapshot) => void;
  onReload?: () => void | Promise<void>;
}

function Chevron(): JSX.Element {
  const context = useCollapsibleContext();
  return (
    <IconChevronDown
      size={16}
      aria-hidden="true"
      class={cn(
        "shrink-0 text-muted-foreground transition-transform duration-200 motion-reduce:transition-none",
        !context.isOpen() && "-rotate-90",
      )}
    />
  );
}

/**
 * Collapsed-by-default ladder of one AI Capability. The editor mounts when the section first opens
 * and then stays mounted, so collapsing it keeps an unsaved draft.
 */
export function CapabilityLadderSection(props: CapabilityLadderSectionProps): JSX.Element {
  const ui = usePelenUi();
  const summaryId = createUniqueId();
  const initiallyOpen = untrack(() => props.defaultOpen === true);
  const [hasOpened, setHasOpened] = createSignal(initiallyOpen);

  const title = (): string =>
    props.capability === "chat"
      ? ui.messages().aiSettings.fallbackLadderTitle
      : ui.messages().aiCapabilities.ladderTitle(props.capability);
  const summary = (): string => {
    const t = ui.messages().aiCapabilities;
    return props.activeOverride !== null ? t.ladderPaused : props.summary || t.ladderEmpty;
  };
  // Chat keeps the editor's own labels.
  const labels = createMemo<LadderEditorLabels | undefined>(() => {
    const { capability } = props;
    if (capability === "chat") return undefined;
    const t = ui.messages().aiCapabilities;
    return {
      routesList: t.ladderRoutes(capability),
      pinnedNotice: t.voicePinnedNotice,
      addStepButton: t.addStep(capability),
      saveButton: t.saveLadder(capability),
      discardButton: t.discardLadder(capability),
      resetButton: t.resetLadder(capability),
      ...(capability === "embedding" ? { invalidWrite: t.mixedSpaces } : {}),
    };
  });
  // The chat ladder accepts only deployment providers.
  const eligible = createMemo(() =>
    props.capability === "chat" ? undefined : props.providers.map((provider) => provider.id),
  );

  return (
    <Collapsible
      class="min-w-0 rounded-lg border border-border"
      forceMount={hasOpened()}
      defaultOpen={initiallyOpen}
      onOpenChange={(open) => {
        if (open) setHasOpened(true);
      }}
    >
      <div class="grid gap-0.5 p-3">
        <CollapsibleTrigger
          aria-describedby={summaryId}
          data-slot="capability-ladder-trigger"
          class="-m-1 flex min-w-0 cursor-pointer items-center gap-2 rounded-md p-1 text-left text-sm font-medium text-foreground transition-colors motion-reduce:transition-none hover:text-foreground/80 max-md:min-h-11"
        >
          <Chevron />
          <span class="min-w-0 break-words">{title()}</span>
        </CollapsibleTrigger>
        <p id={summaryId} class="min-w-0 break-words pl-6 text-xs text-muted-foreground">
          {summary()}
        </p>
      </div>
      <CollapsibleContent>
        <div role="group" aria-label={title()} class="border-t border-border p-3">
          <LadderEditorCore
            variant="embedded"
            state={props.ladder}
            stateOf={(snapshot) => capabilityState(snapshot, props.capability)?.ladder}
            routes={props.routes}
            providers={props.providers}
            eligibleProviders={eligible()}
            activeOverride={props.activeOverride}
            client={props.client}
            models={props.models}
            disabled={props.disabled}
            labels={labels()}
            confirmSave={props.confirmSave}
            onSaved={props.onSaved}
            onReload={props.onReload}
          />
        </div>
      </CollapsibleContent>
    </Collapsible>
  );
}
