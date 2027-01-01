import { createEffect, createMemo, createSignal, For, on, Show, untrack, type JSX } from "solid-js";
import { cn } from "../cn.js";
import { usePelenUi } from "../i18n/index.js";
import { IconArrowDown, IconArrowUp, IconGrip, IconX } from "../icons.js";
import { Badge } from "../primitives/badge.js";
import { Button } from "../primitives/button.js";
import { IconButton } from "../primitives/icon-button.js";
import { BlockCaption, CapabilityBlock, type CapabilityBlockProps } from "./capability-block.js";
import type { AiLadderSaveOptions, AiLadderStep, AiLadderWriteResult } from "./create-capability-settings.js";
import { createDragOrder } from "./create-drag-order.js";
import { LadderSource } from "./ladder-source.js";
import { MAX_LADDER_ROUTES, modelName, routeKey } from "./merge-models.js";
import { ModelSelect } from "./model-select.js";
import { createReindexPrompt, ReindexDialog } from "./reindex-dialog.js";
import { RouteProblem, routeStatus } from "./route-status.js";
import { useBlockSettings } from "./settings-context.js";

/** Props for {@link FallbackLadderEditor}. */
export interface FallbackLadderEditorProps extends CapabilityBlockProps {
  /** Shows the steps without any control. Applies by itself when the server does not allow changes. @default false */
  readOnly?: boolean;
}

/**
 * Edits the fallback ladder of one AI Capability: the first step answers, and each following step takes
 * over when the ones before it are not available.
 *
 * @remarks Changes stay in a draft until the user saves them. The draft belongs to the shared settings,
 * so every block of the capability shows it and it survives when the editor is unmounted. Steps move
 * with the pointer, with the arrow keys on the handle, or with the buttons.
 * @example
 * ```tsx
 * import { AiSettingsProvider, FallbackLadderEditor } from "@pelen/kit/ui";
 *
 * const view = (
 *   <AiSettingsProvider>
 *     <div class="grid gap-8 lg:grid-cols-2">
 *       <FallbackLadderEditor capability="chat" />
 *       <FallbackLadderEditor capability="embedding" />
 *     </div>
 *   </AiSettingsProvider>
 * );
 * ```
 */
export function FallbackLadderEditor(props: FallbackLadderEditorProps): JSX.Element {
  const ui = usePelenUi();
  const t = () => ui.messages().aiCapabilities;
  const aiT = () => ui.messages().aiSettings;
  const settings = useBlockSettings(props);
  const current = createMemo(() => settings.capability(props.capability));
  const prompt = createReindexPrompt(current);
  const [announcement, setAnnouncement] = createSignal("");
  let root: HTMLDivElement | undefined;

  const canEdit = (): boolean => props.readOnly !== true && current().editable();
  const steps = () => current().steps();
  const ids = createMemo(() => steps().map((step) => step.id));
  const ladder = () => current().state()?.ladder;
  const savedKeys = createMemo(() => {
    const now = ladder();
    return new Set((now?.saved ?? now?.deployment ?? []).map(routeKey));
  });
  const nameOf = (route: { provider: string; model: string }): string => modelName(current().catalog(), route);

  const moveTo = (step: AiLadderStep, index: number): void => {
    const target = Math.max(0, Math.min(index, steps().length - 1));
    if (steps().findIndex(({ id }) => id === step.id) === target) return;
    current().move(step.id, target);
    setAnnouncement(aiT().movedStepAnnouncement(nameOf(step), target + 1, steps().length));
  };
  const drag = createDragOrder({
    ids,
    enabled: () => canEdit() && steps().length > 1,
    onMove: (id, index) => {
      const step = steps().find((entry) => entry.id === id);
      if (step) moveTo(step, index);
    },
  });
  // Another capability, or another server: its settings have to load first.
  createEffect(on([current, () => current().available()], () => {
    drag.flush();
    prompt.cancel();
    setAnnouncement("");
  }, { defer: true }));

  const finish = (result: AiLadderWriteResult): void => {
    if (result !== "saved") return;
    setAnnouncement(aiT().ladderSavedAnnouncement);
    // The button that was pressed is disabled or gone now and would lose the focus.
    const focused = document.activeElement;
    if (focused === document.body || (root?.contains(focused) && focused?.matches(":disabled"))) root?.focus({ preventScroll: true });
  };
  const save = (extra: AiLadderSaveOptions = {}): void => {
    drag.flush();
    const target = current();
    void prompt.run((options) => target.save({ ...extra, ...options }), steps()[0], finish);
  };
  const reset = (): void => {
    drag.flush();
    const target = current();
    void prompt.run((options) => target.reset(options), ladder()?.deployment[0], finish);
  };
  const discard = (): void => {
    drag.flush();
    current().discard();
    root?.focus({ preventScroll: true });
  };

  const failureMessage = (): string | undefined => {
    switch (current().failure()) {
      case "conflict":
        return aiT().ladderWriteConflict;
      case "invalid":
        return props.capability === "embedding" ? t().mixedSpaces : aiT().ladderWriteInvalid;
      case "unavailable":
        return aiT().ladderWriteUnavailable;
      default:
        return undefined;
    }
  };

  const renderStep = (id: string, index: () => number): JSX.Element => {
    const first = untrack(() => steps().find((entry) => entry.id === id))!;
    const step = createMemo(() => steps().find((entry) => entry.id === id) ?? first);
    const name = () => nameOf(step());
    const unsaved = () => canEdit() && !savedKeys().has(routeKey(step()));
    const last = () => index() === steps().length - 1;
    let handle: HTMLButtonElement | undefined;
    let up: HTMLButtonElement | undefined;
    let down: HTMLButtonElement | undefined;
    const move = (target: number, focus: () => HTMLButtonElement | undefined): void => {
      drag.flush();
      moveTo(step(), target);
      // Moving the row in the document drops its focus.
      focus()?.focus();
    };
    const problem = (): JSX.Element => <RouteProblem status={routeStatus(current().state(), step())} />;

    return (
      <li
        ref={(element) => drag.row(id, element)}
        data-dragging={drag.dragged() === id ? "true" : undefined}
        data-unsaved={unsaved() ? "true" : undefined}
        style={drag.style(id, index())}
        class={cn(
          "relative flex min-w-0 items-center gap-1.5 rounded-md",
          drag.dragged() === id && "z-10 bg-card shadow-md ring-2 ring-ring/40",
        )}
      >
        <Show when={canEdit()}>
          <button
            ref={(element) => { handle = element; }}
            type="button"
            data-drag-handle="true"
            aria-label={aiT().reorderStep(name())}
            aria-keyshortcuts="ArrowUp ArrowDown Home End"
            title={aiT().dragToReorder}
            disabled={steps().length < 2}
            on:pointerdown={(event) => drag.start(id, event)}
            onKeyDown={(event) => {
              const target = { ArrowUp: index() - 1, ArrowDown: index() + 1, Home: 0, End: steps().length - 1 }[event.key];
              if (target === undefined) return;
              event.preventDefault();
              move(target, () => handle);
            }}
            class="inline-flex h-11 w-7 shrink-0 touch-none cursor-grab items-center justify-center rounded-md text-muted-foreground transition-colors motion-reduce:transition-none hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring active:cursor-grabbing disabled:cursor-default disabled:opacity-40"
          >
            <IconGrip size={15} />
          </button>
        </Show>
        <span aria-hidden="true" class="w-4 shrink-0 text-center text-xs tabular-nums text-muted-foreground">
          {drag.position(id, index()) + 1}
        </span>
        <div class="grid min-w-0 flex-1 gap-1">
          <Show
            when={canEdit()}
            fallback={
              <div class="grid min-w-0 rounded-md border border-border px-3 py-1.5 leading-snug">
                <span class="break-words text-sm font-medium text-foreground">{name()}</span>{" "}
                <span class="flex flex-wrap gap-x-2 text-xs text-muted-foreground">
                  {settings.providerName(step().provider)}{" "}{problem()}
                </span>
              </div>
            }
          >
            <ModelSelect
              settings={settings}
              current={current()}
              label={t().modelForStep(props.capability, index() + 1)}
              value={step()}
              placeholder=""
              exclude={steps().filter((entry) => entry.id !== id)}
              onSelect={(route) => current().replace(id, route)}
              note={problem()}
              class={unsaved() ? "border-dashed border-primary/60" : undefined}
            />
          </Show>
        </div>
        <Show when={canEdit()}>
          <div class="flex shrink-0 items-center">
            <IconButton
              ref={(element: HTMLButtonElement) => { up = element; }}
              variant="ghost"
              size="sm"
              touchTarget="compact"
              class="max-md:size-8"
              label={aiT().moveStepUp(name())}
              title={aiT().moveUp}
              disabled={index() === 0}
              onClick={() => move(index() - 1, () => (index() === 0 ? down : up))}
            >
              <IconArrowUp size={14} />
            </IconButton>
            <IconButton
              ref={(element: HTMLButtonElement) => { down = element; }}
              variant="ghost"
              size="sm"
              touchTarget="compact"
              class="max-md:size-8"
              label={aiT().moveStepDown(name())}
              title={aiT().moveDown}
              disabled={last()}
              onClick={() => move(index() + 1, () => (last() ? up : down))}
            >
              <IconArrowDown size={14} />
            </IconButton>
            <IconButton
              variant="ghost"
              size="sm"
              touchTarget="compact"
              class="hover:text-destructive max-md:size-8"
              label={aiT().removeStep(name())}
              title={aiT().remove}
              disabled={steps().length < 2}
              onClick={() => {
                drag.flush();
                const removed = name();
                current().remove(id);
                setAnnouncement(aiT().removedStepAnnouncement(removed));
                root?.focus({ preventScroll: true });
              }}
            >
              <IconX size={14} />
            </IconButton>
          </div>
        </Show>
      </li>
    );
  };

  return (
    <CapabilityBlock
      ref={(element) => { root = element; }}
      capability={props.capability}
      settings={settings}
      label={t().ladder(props.capability)}
      class={props.class}
    >
      <BlockCaption label={t().ladder(props.capability)}>
        <Show when={canEdit() && current().dirty()} fallback={<LadderSource settings={current()} />}>
          <Badge variant="outline" class="border-dashed border-primary/60">{t().unsaved}</Badge>
        </Show>
      </BlockCaption>

      <Show when={ladder()?.invalid}>
        <p class="rounded-md border border-warning/50 px-3 py-2 text-sm text-foreground">
          {`${aiT().invalidLadderBase} ${canEdit() ? aiT().invalidLadderEditable : aiT().invalidLadderReadOnly}`}
        </p>
      </Show>

      <ol role="list" aria-label={t().ladderSteps(props.capability)} class={cn("grid gap-2", drag.dragged() && "select-none")}>
        <For each={ids()}>{renderStep}</For>
      </ol>

      <Show when={canEdit()}>
        <Show
          when={steps().length < MAX_LADDER_ROUTES}
          fallback={<p class="text-xs text-muted-foreground">{aiT().ladderAtLimit(MAX_LADDER_ROUTES)}</p>}
        >
          <ModelSelect
            settings={settings}
            current={current()}
            label={t().addStep(props.capability)}
            value={null}
            placeholder={aiT().addStep}
            exclude={steps()}
            onSelect={(route) => {
              drag.flush();
              current().add(route);
              setAnnouncement(
                aiT().addedStepAnnouncement(settings.providerName(route.provider), nameOf(route), steps().length, steps().length),
              );
            }}
          />
        </Show>

        <Show
          when={current().stale()}
          fallback={
            <Show when={failureMessage()}>
              {(message) => (
                <div role="alert" class="grid justify-items-start gap-2 rounded-md border border-destructive/50 px-3 py-2 text-sm text-destructive">
                  {message()}
                  <Show when={current().failure() === "conflict" && settings.error()}>
                    <Button variant="outline" size="sm" loading={settings.loading()} onClick={() => void settings.refresh()}>
                      {aiT().tryAgain}
                    </Button>
                  </Show>
                </div>
              )}
            </Show>
          }
        >
          <div role="alert" class="grid gap-2 rounded-md border border-warning/60 px-3 py-2 text-sm text-foreground">
            <p>{aiT().ladderStale}</p>
            <ol class="grid gap-0.5 text-xs text-muted-foreground">
              <For each={ladder()?.saved ?? ladder()?.deployment}>
                {(route, index) => <li>{`${index() + 1}. ${nameOf(route)} (${settings.providerName(route.provider)})`}</li>}
              </For>
            </ol>
            <div class="flex flex-wrap gap-2">
              <Button variant="outline" size="sm" loading={current().saving()} onClick={() => save({ overwrite: true })}>
                {aiT().overwriteLadder}
              </Button>
              <Button variant="ghost" size="sm" disabled={current().saving()} onClick={discard}>{aiT().useLatestLadder}</Button>
            </div>
          </div>
        </Show>

        <div class="flex flex-wrap items-center gap-2 pt-1">
          <Button
            size="sm"
            aria-label={t().saveLadder(props.capability)}
            disabled={!current().dirty() || current().stale()}
            loading={current().saving()}
            onClick={() => save()}
          >
            {aiT().save}
          </Button>
          <Button
            size="sm"
            variant="outline"
            aria-label={t().discardLadder(props.capability)}
            disabled={!current().dirty() || current().saving()}
            onClick={discard}
          >
            {aiT().discard}
          </Button>
          <Button
            size="sm"
            variant="ghost"
            class="ml-auto"
            aria-label={t().resetLadder(props.capability)}
            disabled={current().saving() || ladder()?.saved === null}
            onClick={reset}
          >
            {aiT().reset}
          </Button>
        </div>
      </Show>
      <div class="sr-only" aria-live="polite">{announcement()}</div>
      <ReindexDialog prompt={prompt} focusAfter={() => root} />
    </CapabilityBlock>
  );
}
