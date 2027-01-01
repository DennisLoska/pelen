import {
  batch,
  createEffect,
  createMemo,
  createSignal,
  createUniqueId,
  For,
  on,
  onCleanup,
  Show,
  untrack,
  type JSX,
} from "solid-js";
import type {
  AiLadderClient,
  AiLadderRouteStatus,
  AiLadderState,
  AiModelOverride,
  AiProviderModels,
  AiProviderModelSource,
  AiProviderStatus,
  AiSettingsSnapshot,
} from "../../chat/index.js";
import { cn } from "../cn.js";
import { usePelenUi, type PelenUiAiSettingsMessages } from "../i18n/index.js";
import { IconArrowDown, IconArrowUp, IconGrip, IconRefresh, IconX } from "../icons.js";
import { Badge } from "../primitives/badge.js";
import { Button } from "../primitives/button.js";
import { IconButton } from "../primitives/icon-button.js";
import { Select, type SelectOption } from "../primitives/select.js";
import { SettingsCard, type SettingsCardConfig } from "./settings-card.js";
import { Tooltip, TooltipContent, TooltipTrigger } from "../primitives/tooltip.js";
import { AddLadderStep } from "./add-ladder-step.js";
import {
  isModelsControllerUnsupported,
  type AiModelsController,
} from "./create-models-controller.js";
import { discoveryIssueMessage, discoverySourceLabel } from "./discovery-labels.js";
import { MAX_LADDER_ROUTES, routeKey } from "./merge-models.js";
import { isAiProviderModels, isAiSettingsSnapshot } from "./validate-snapshot.js";

/** Props for {@link FallbackLadderEditor}. */
export interface FallbackLadderEditorProps extends SettingsCardConfig {
  /** Deployment routes, saved Ladder Override, and revision from the AI Settings Snapshot. */
  state: AiLadderState;
  /** Per-step availability on the active Route Ladder, used to badge repeated providers individually. */
  routes?: readonly AiLadderRouteStatus[];
  /** Provider statuses used as advisory context for each route. */
  providers: readonly AiProviderStatus[];
  /** Active Model Override that takes precedence over the Route Ladder. */
  activeOverride: AiModelOverride | null;
  /** Transport for Ladder editing and model discovery. Omit for a read-only view. */
  client?: AiLadderClient;
  /** Shared model discovery; when omitted, models load on interaction through `client`. */
  models?: AiModelsController;
  /** Disabled Models hidden from the model choices. */
  disabled?: readonly AiModelOverride[];
  /** Called with the updated AI Settings Snapshot after a write succeeds. */
  onSaved?: (snapshot: AiSettingsSnapshot) => void;
  /** Called to fetch a current AI Settings Snapshot when a write conflicts. */
  onReload?: () => void | Promise<void>;
}

/** Layout variant for {@link LadderEditorCore}. */
export type LadderEditorCoreVariant = "card" | "embedded";

/** Optional accessible and visible label overrides for {@link LadderEditorCore}. */
export interface LadderEditorLabels {
  /** Default card title when `variant` is `"card"` and `title` is not set. */
  title?: string;
  /** Accessible `aria-label` for the ordered route list (`<ol>`). */
  routesList?: string;
  /** Formats the notice shown when an active override supersedes the ladder. */
  pinnedNotice?: (model: string) => string;
  /** Label for the button that toggles the inline add-step form. */
  addStepButton?: string;
  /** Accessible `aria-label` for the inline add-step form group. */
  addStepGroup?: string;
  /** Label for the primary save button. */
  saveButton?: string;
  /** Label for the discard-changes button. */
  discardButton?: string;
  /** Label for the reset-to-defaults button. */
  resetButton?: string;
  /** Error shown when the server rejects the ladder. */
  invalidWrite?: string;
}

/** Props for the internal capability-neutral {@link LadderEditorCore}. */
export interface LadderEditorCoreProps extends FallbackLadderEditorProps {
  /**
   * Selects this capability's ladder state from the snapshot returned by `client.save`.
   * Defaults to `(snapshot) => snapshot.ladderSettings`.
   */
  stateOf?: (snapshot: AiSettingsSnapshot) => AiLadderState | undefined;
  /**
   * Provider IDs eligible to be added to this ladder, even if not present in `state.deployment`.
   * When omitted, falls back to unique providers from `state.deployment`.
   */
  eligibleProviders?: readonly string[];
  /** Optional accessible and visible label overrides for capability-specific contexts. */
  labels?: LadderEditorLabels;
  /**
   * Runs before a save (`routes`) or reset (`null`). Resolve to `false` to keep the draft and skip
   * the request.
   */
  confirmSave?: (routes: readonly AiModelOverride[] | null) => boolean | Promise<boolean>;
  /**
   * `"card"` wraps the editor in {@link SettingsCard}; `"embedded"` renders the body directly
   * for composition inside a collapsible capability card section.
   * @default "card"
   */
  variant?: LadderEditorCoreVariant;
}

const statusVariants = { ready: "success", cooldown: "warning", unconfigured: "outline" } as const;

/** Why a ladder write failed. */
export type WriteFailure = "conflict" | "invalid" | "unavailable";

/** Returns the localized message for a failed ladder write. */
export function writeMessageFor(kind: WriteFailure, messages: PelenUiAiSettingsMessages): string {
  switch (kind) {
    case "conflict":
      return messages.ladderWriteConflict;
    case "invalid":
      return messages.ladderWriteInvalid;
    case "unavailable":
      return messages.ladderWriteUnavailable;
  }
}

function providerStateLabel(
  state: keyof typeof statusVariants,
  messages: PelenUiAiSettingsMessages,
): string {
  switch (state) {
    case "ready":
      return messages.providerStateReady;
    case "cooldown":
      return messages.providerStateCooldown;
    case "unconfigured":
      return messages.providerStateUnconfigured;
  }
}

type Discovery = {
  result?: AiProviderModels;
  request?: AbortController;
  refreshing?: boolean;
  failed?: boolean;
};

type DraftStep = AiModelOverride & { id: string };

type DragState = {
  stepId: string;
  pointerId: number;
  startIndex: number;
  targetIndex: number;
  startY: number;
  deltaY: number;
  active: boolean;
  settling: boolean;
  settleOffsetY: number;
  rowHeights: number[];
  rowMidpoints: number[];
  gap: number;
};

const DRAG_ACTIVATION_PX = 4;
const DRAG_SIBLING_TRANSITION = "transform 180ms cubic-bezier(0.2, 0, 0, 1)";
const DRAG_SETTLE_TRANSITION = "transform 160ms cubic-bezier(0.2, 0, 0, 1)";
const DRAG_SETTLE_FALLBACK_MS = 180;

function prefersReducedMotion(): boolean {
  return (
    typeof window !== "undefined" &&
    typeof window.matchMedia === "function" &&
    window.matchMedia("(prefers-reduced-motion: reduce)").matches
  );
}

const routesFor = (state: AiLadderState): readonly AiModelOverride[] => state.saved ?? state.deployment;

function plainRoutes(steps: readonly DraftStep[]): AiModelOverride[] {
  return steps.map(({ provider, model }) => ({ provider, model }));
}

function sameRoutes(a: readonly AiModelOverride[], b: readonly AiModelOverride[]): boolean {
  return (
    a.length === b.length &&
    a.every((route, index) => route.provider === b[index]?.provider && route.model === b[index]?.model)
  );
}

/** Classifies the error of a rejected ladder write. */
export function writeFailure(cause: unknown): WriteFailure {
  if (typeof cause === "object" && cause !== null) {
    const { status, data } = cause as { status?: unknown; data?: { code?: unknown } };
    if (status === 409 || data?.code === "CONFLICT") return "conflict";
    if (status === 400 || data?.code === "BAD_REQUEST") return "invalid";
  }
  return "unavailable";
}

/**
 * Internal capability-neutral Route Ladder editor shared by {@link FallbackLadderEditor}
 * and multi-capability settings cards.
 */
export function LadderEditorCore(props: LadderEditorCoreProps): JSX.Element {
  const ui = usePelenUi();
  const t = () => ui.messages().aiSettings;
  let nextStepId = 0;
  const makeStepId = () => `step-${++nextStepId}`;
  const toSteps = (
    routes: readonly AiModelOverride[],
    previous: readonly DraftStep[] = [],
  ): DraftStep[] => {
    const used = new Set<number>();
    const ids: (string | undefined)[] = Array.from({ length: routes.length });
    for (let i = 0; i < routes.length; i += 1) {
      const route = routes[i]!;
      const match = previous.findIndex(
        (prev, idx) => !used.has(idx) && prev.provider === route.provider && prev.model === route.model,
      );
      if (match !== -1) {
        used.add(match);
        ids[i] = previous[match]!.id;
      }
    }
    for (let i = 0; i < routes.length; i += 1) {
      if (ids[i] !== undefined) continue;
      const route = routes[i]!;
      const match = previous.findIndex((prev, idx) => !used.has(idx) && prev.provider === route.provider);
      if (match !== -1) {
        used.add(match);
        ids[i] = previous[match]!.id;
      }
    }
    return routes.map((route, i) => ({
      id: ids[i] ?? makeStepId(),
      provider: route.provider,
      model: route.model,
    }));
  };

  const [base, setBase] = createSignal(props.state);
  const [draft, setDraft] = createSignal<readonly DraftStep[]>(toSteps(routesFor(props.state)));
  const [adding, setAdding] = createSignal(false);
  const [saving, setSaving] = createSignal(false);
  const [failure, setFailure] = createSignal<WriteFailure>();
  const [announcement, setAnnouncement] = createSignal("");
  const [discovery, setDiscovery] = createSignal(new Map<string, Discovery>());
  const [drag, setDrag] = createSignal<DragState>();
  const requestedProviders = new Map<string, boolean>();
  const rowElements = new Map<string, HTMLLIElement>();
  const addFormId = createUniqueId();
  const limitNoteId = createUniqueId();
  let disposed = false;
  let activeSave: AbortController | undefined;
  let alert: HTMLDivElement | undefined;
  let addToggle: HTMLButtonElement | undefined;
  let detachDragListeners: (() => void) | undefined;
  let settleTimer: ReturnType<typeof setTimeout> | undefined;
  let detachSettleListener: (() => void) | undefined;

  const sharedModels = () =>
    props.models !== undefined && !isModelsControllerUnsupported(props.models) ? props.models : undefined;

  const dirty = createMemo(() => !sameRoutes(draft(), routesFor(base())));
  const canRebase = () => props.state.revision !== base().revision;
  const stepIds = createMemo(() => draft().map((step) => step.id));
  const providerCounts = createMemo(() => {
    const counts = new Map<string, number>();
    for (const step of draft()) {
      counts.set(step.provider, (counts.get(step.provider) ?? 0) + 1);
    }
    return counts;
  });
  const hasRepeatedProvider = createMemo(() =>
    [...providerCounts().values()].some((count) => count > 1),
  );
  const stepStatusByKey = createMemo(() => {
    const map = new Map<string, AiLadderRouteStatus>();
    for (const route of props.routes ?? []) {
      map.set(routeKey(route), route);
    }
    return map;
  });
  const providerStatus = (id: string) => props.providers.find((provider) => provider.id === id);
  const providerName = (id: string) => providerStatus(id)?.label ?? id;
  const deploymentProviders = createMemo(() => {
    const seen = new Set<string>();
    const unique: AiModelOverride[] = [];
    for (const route of props.state.deployment) {
      if (!seen.has(route.provider)) {
        seen.add(route.provider);
        unique.push(route);
      }
    }
    return unique;
  });
  const eligibleProviderIds = createMemo(() => {
    const explicit = props.eligibleProviders;
    if (explicit === undefined) {
      return deploymentProviders().map((route) => route.provider);
    }
    const seen = new Set<string>();
    const unique: string[] = [];
    for (const id of explicit) {
      if (id.trim().length > 0 && !seen.has(id)) {
        seen.add(id);
        unique.push(id);
      }
    }
    return unique;
  });
  const eligibleProviderSet = createMemo(() => new Set(eligibleProviderIds()));
  const removed = createMemo(() => {
    const active = providerCounts();
    const allowed = eligibleProviderSet();
    return deploymentProviders().filter(
      (route) => !active.has(route.provider) && allowed.has(route.provider),
    );
  });
  const canAddForProvider = (provider: string): boolean => {
    const uniqueAfter = providerCounts().size + (providerCounts().has(provider) ? 0 : 1);
    return draft().length + 1 <= Math.max(MAX_LADDER_ROUTES, uniqueAfter);
  };
  const addableProviders = createMemo(() =>
    eligibleProviderIds().filter((provider) => canAddForProvider(provider)),
  );
  const stepLimit = () => Math.max(MAX_LADDER_ROUTES, providerCounts().size);
  const atLimit = () => eligibleProviderIds().length > 0 && addableProviders().length === 0;
  const showLimitNote = () =>
    atLimit() || removed().some((route) => !canAddForProvider(route.provider));

  const resetDraft = (state: AiLadderState) => batch(() => {
    cancelDrag();
    setBase(state);
    setDraft((current) => toSteps(routesFor(state), current));
    setFailure(undefined);
  });

  createEffect(() => {
    if ((atLimit() || eligibleProviderIds().length === 0) && adding()) setAdding(false);
  });

  createEffect(on(() => props.state, (state) => {
    if (!dirty() && !saving() && failure() !== "conflict") resetDraft(state);
  }, { defer: true }));

  const clearSettle = () => {
    if (settleTimer !== undefined) {
      clearTimeout(settleTimer);
      settleTimer = undefined;
    }
    detachSettleListener?.();
    detachSettleListener = undefined;
  };

  const cancelDrag = () => {
    detachDragListeners?.();
    detachDragListeners = undefined;
    clearSettle();
    setDrag(undefined);
  };

  const abortRequests = () => {
    activeSave?.abort();
    for (const entry of discovery().values()) entry.request?.abort();
  };
  onCleanup(() => {
    disposed = true;
    cancelDrag();
    abortRequests();
    requestedProviders.clear();
    rowElements.clear();
  });
  createEffect(() => {
    if (saving() && drag()) cancelDrag();
  });
  createEffect(on(() => props.client, () => {
    cancelDrag();
    abortRequests();
    activeSave = undefined;
    requestedProviders.clear();
    batch(() => {
      setAdding(false);
      setSaving(false);
      setDiscovery(new Map());
      resetDraft(props.state);
    });
  }, { defer: true }));

  const edit = (steps: readonly DraftStep[]) => {
    setDraft(steps);
    if (!dirty() && failure() !== "conflict") resetDraft(props.state);
  };

  const isDisabled = (route: AiModelOverride) =>
    props.disabled?.some((item) => routeKey(item) === routeKey(route)) ?? false;
  const discoveryFor = (provider: string) => {
    const shared = sharedModels();
    if (shared) return shared.entry(provider);
    const local = discovery().get(provider);
    return {
      result: local?.result,
      loading: local?.request !== undefined && !local.refreshing,
      refreshing: local?.refreshing ?? false,
      failed: local?.failed ?? false,
    };
  };

  const loadModels = async (provider: string, refresh = false) => {
    const shared = sharedModels();
    if (shared) {
      requestedProviders.set(provider, refresh || requestedProviders.get(provider) === true);
      if (refresh) void shared.refresh(provider);
      else shared.ensure([provider]);
      return;
    }
    requestedProviders.delete(provider);
    const client = props.client;
    const previous = discovery().get(provider);
    if (!client || (!refresh && previous) || previous?.refreshing) return;

    const request = new AbortController();
    const update = (entry: Discovery) => setDiscovery((current) => new Map(current).set(provider, entry));
    update({ result: previous?.result, request, refreshing: refresh });
    previous?.request?.abort();
    const isCurrent = () =>
      props.client === client && !request.signal.aborted &&
      discovery().get(provider)?.request === request;
    try {
      const result = await (refresh
        ? client.refreshModels(provider, request.signal)
        : client.models(provider, request.signal));
      if (!isCurrent()) return;
      if (!isAiProviderModels(result, provider)) {
        update({ result: previous?.result, failed: true });
        return;
      }
      update({ result });
    } catch {
      if (isCurrent()) update({ result: previous?.result, failed: true });
    }
  };

  createEffect(on(sharedModels, (next, prev) => {
    if (prev !== undefined && next === undefined) {
      const pending = [...requestedProviders.entries()];
      requestedProviders.clear();
      for (const [provider, refresh] of pending) {
        if (
          providerCounts().has(provider) ||
          eligibleProviderSet().has(provider)
        ) {
          void loadModels(provider, refresh);
        }
      }
    }
  }));

  const addBackRoute = (route: AiModelOverride): AiModelOverride | undefined => {
    if (!isDisabled(route)) return route;
    const option = discoveryFor(route.provider).result?.models.find((item) => !isDisabled(item));
    return option && { provider: option.provider, model: option.model };
  };
  createEffect(() => {
    for (const route of removed()) {
      if (isDisabled(route)) untrack(() => void loadModels(route.provider));
    }
  });

  const reload = async () => {
    try {
      await props.onReload?.();
    } catch {
      // Keep the conflict and draft available for another reload.
    }
  };

  const review = async () => {
    const client = props.client;
    const revision = base().revision;
    if (!canRebase()) await reload();
    if (disposed || props.client !== client || saving() || base().revision !== revision || !canRebase()) return;
    if (!dirty()) {
      resetDraft(props.state);
      return;
    }
    batch(() => {
      setBase(props.state);
      setFailure(undefined);
    });
  };

  const save = async (routes: readonly AiModelOverride[] | null) => {
    const client = props.client;
    if (!client || saving()) return;
    const expectedRevision = base().revision;
    if (props.confirmSave) {
      if (!(await props.confirmSave(routes))) return;
      if (disposed || props.client !== client || saving()) return;
    }
    const request = new AbortController();
    activeSave = request;
    setSaving(true);
    setFailure(undefined);
    const isCurrent = () => props.client === client && !request.signal.aborted;
    let snapshot: AiSettingsSnapshot;
    try {
      snapshot = await client.save({ expectedRevision, routes }, request.signal);
      if (!isCurrent()) return;
      if (!isAiSettingsSnapshot(snapshot)) throw new Error("Invalid AI settings response.");
    } catch (cause) {
      if (!isCurrent()) return;
      const kind = writeFailure(cause);
      setFailure(kind);
      alert?.focus();
      if (kind === "conflict") void reload();
      return;
    } finally {
      if (activeSave === request) {
        activeSave = undefined;
        if (isCurrent()) setSaving(false);
      }
    }
    const nextState = props.stateOf ? props.stateOf(snapshot) : snapshot.ladderSettings;
    resetDraft(nextState ?? props.state);
    props.onSaved?.(snapshot);
  };

  const labelForStep = (step: AiModelOverride) =>
    (providerCounts().get(step.provider) ?? 0) > 1
      ? `${providerName(step.provider)} ${step.model}`
      : providerName(step.provider);

  const canDrag = () => Boolean(props.client) && !saving() && draft().length > 1;
  const isDraggingAny = () => Boolean(drag()?.active);
  const hasSettlingReorder = () => {
    const current = drag();
    return Boolean(current?.settling && current.targetIndex !== current.startIndex);
  };

  const computeSettleOffsetY = (state: DragState): number => {
    let offset = 0;
    if (state.targetIndex > state.startIndex) {
      for (let i = state.startIndex + 1; i <= state.targetIndex; i += 1) {
        offset += (state.rowHeights[i] ?? 0) + state.gap;
      }
    } else if (state.targetIndex < state.startIndex) {
      for (let i = state.targetIndex; i < state.startIndex; i += 1) {
        offset -= (state.rowHeights[i] ?? 0) + state.gap;
      }
    }
    return offset;
  };

  const commitDrag = (stepId: string) => {
    clearSettle();
    const current = drag();
    if (!current || current.stepId !== stepId) return;
    batch(() => {
      const routes = [...draft()];
      const actualStart = routes.findIndex((item) => item.id === stepId);
      const clampedTarget = Math.max(0, Math.min(current.targetIndex, routes.length - 1));
      if (actualStart !== -1 && clampedTarget !== actualStart) {
        const [moved] = routes.splice(actualStart, 1);
        if (moved) {
          routes.splice(clampedTarget, 0, moved);
          const label = labelForStep(moved);
          edit(routes);
          setAnnouncement(t().movedStepAnnouncement(label, clampedTarget + 1, routes.length));
        }
      }
      setDrag(undefined);
    });
  };

  const flushPendingDrag = () => {
    const current = drag();
    if (!current) return;
    if (current.settling) {
      commitDrag(current.stepId);
    } else {
      cancelDrag();
    }
  };

  const handleRowPointerDown = (stepId: string, startIndex: number, event: PointerEvent) => {
    if (!canDrag() || drag() !== undefined) return;
    if (event.button !== 0 || event.isPrimary === false) return;

    const rowEl = rowElements.get(stepId);
    const targetNode = event.target as Node | null;
    if (!rowEl || !targetNode || !rowEl.contains(targetNode)) return;
    const target = targetNode instanceof Element ? targetNode : targetNode.parentElement;
    const onHandle = Boolean(target?.closest('[data-drag-handle="true"]'));
    if (event.pointerType === "touch" && !onHandle) return;
    if (
      !onHandle &&
      target?.closest(
        'button, [role="combobox"], [role="listbox"], [role="option"], input, select, textarea, a, [data-no-drag]',
      )
    ) {
      return;
    }

    const ids = stepIds();
    const rects = ids.map((id) => rowElements.get(id)?.getBoundingClientRect());
    if (rects.some((rect) => !rect || rect.height === 0)) return;
    const measured = rects as DOMRect[];
    const rowHeights = measured.map((rect) => rect.height);
    const rowMidpoints = measured.map((rect) => rect.top + rect.height / 2);
    const gap = measured.length > 1 ? Math.max(0, measured[1]!.top - measured[0]!.bottom) : 0;

    if (onHandle) event.preventDefault();

    const pointerId = event.pointerId;
    const captureTarget = (onHandle ? target?.closest<HTMLElement>('[data-drag-handle="true"]') : rowElements.get(stepId)) ?? undefined;
    let captured = false;
    if (captureTarget && typeof captureTarget.setPointerCapture === "function") {
      try {
        captureTarget.setPointerCapture(pointerId);
        captured = true;
      } catch {
        // Synthetic pointer events in tests may not have an active pointer id to capture.
      }
    }

    const initialDrag: DragState = {
      stepId,
      pointerId,
      startIndex,
      targetIndex: startIndex,
      startY: event.clientY,
      deltaY: 0,
      active: false,
      settling: false,
      settleOffsetY: 0,
      rowHeights,
      rowMidpoints,
      gap,
    };
    setDrag(initialDrag);

    const onPointerMove = (moveEvent: PointerEvent) => {
      if (moveEvent.pointerId !== pointerId) return;
      const current = drag();
      if (!current || current.stepId !== stepId || current.settling) return;
      if (moveEvent.pointerType === "mouse" && (moveEvent.buttons & 1) === 0) {
        cancelDrag();
        return;
      }
      const deltaY = moveEvent.clientY - current.startY;
      if (!current.active && Math.abs(deltaY) < DRAG_ACTIVATION_PX) return;
      moveEvent.preventDefault();

      const dragCenterY = current.rowMidpoints[current.startIndex]! + deltaY;
      let targetIndex = 0;
      for (let i = 0; i < current.rowMidpoints.length; i += 1) {
        if (i === current.startIndex) continue;
        if (dragCenterY > current.rowMidpoints[i]!) targetIndex += 1;
      }

      setDrag({ ...current, active: true, deltaY, targetIndex });
    };

    const onPointerUp = (upEvent: PointerEvent) => {
      if (upEvent.pointerId !== pointerId) return;
      detachDragListeners?.();
      detachDragListeners = undefined;
      const current = drag();
      if (!current || current.stepId !== stepId) return;
      if (!current.active) {
        setDrag(undefined);
        return;
      }
      const settleOffsetY = computeSettleOffsetY(current);
      if (prefersReducedMotion() || Math.abs(current.deltaY - settleOffsetY) < 1) {
        commitDrag(stepId);
        return;
      }
      setDrag({ ...current, settling: true, settleOffsetY });
      const rowEl = rowElements.get(stepId);
      if (rowEl) {
        const onTransitionEnd = (transitionEvent: TransitionEvent) => {
          if (transitionEvent.target !== rowEl || transitionEvent.propertyName !== "transform") return;
          commitDrag(stepId);
        };
        rowEl.addEventListener("transitionend", onTransitionEnd);
        detachSettleListener = () => rowEl.removeEventListener("transitionend", onTransitionEnd);
      }
      settleTimer = setTimeout(() => commitDrag(stepId), DRAG_SETTLE_FALLBACK_MS);
    };

    const onPointerCancel = (cancelEvent: PointerEvent) => {
      if (cancelEvent.pointerId !== pointerId) return;
      cancelDrag();
    };

    const onLostPointerCapture = (captureEvent: PointerEvent) => {
      if (captureEvent.pointerId !== pointerId) return;
      const current = drag();
      if (current && current.stepId === stepId && !current.settling) {
        cancelDrag();
      }
    };

    const onWindowBlur = () => {
      cancelDrag();
    };

    const onKeyDown = (keyEvent: KeyboardEvent) => {
      if (keyEvent.key === "Escape") {
        keyEvent.preventDefault();
        cancelDrag();
      }
    };

    window.addEventListener("pointermove", onPointerMove, { passive: false });
    window.addEventListener("pointerup", onPointerUp);
    window.addEventListener("pointercancel", onPointerCancel);
    window.addEventListener("blur", onWindowBlur);
    window.addEventListener("keydown", onKeyDown);
    if (captured && captureTarget) {
      captureTarget.addEventListener("lostpointercapture", onLostPointerCapture);
    }
    detachDragListeners = () => {
      window.removeEventListener("pointermove", onPointerMove);
      window.removeEventListener("pointerup", onPointerUp);
      window.removeEventListener("pointercancel", onPointerCancel);
      window.removeEventListener("blur", onWindowBlur);
      window.removeEventListener("keydown", onKeyDown);
      if (captured && captureTarget) {
        captureTarget.removeEventListener("lostpointercapture", onLostPointerCapture);
        try {
          if (captureTarget.hasPointerCapture?.(pointerId)) {
            captureTarget.releasePointerCapture(pointerId);
          }
        } catch {
          // Ignore if capture was already released.
        }
      }
    };
  };

  const rowStyle = (stepId: string, index: number): JSX.CSSProperties | undefined => {
    const current = drag();
    if (!current || !current.active) return undefined;
    const reduced = prefersReducedMotion();
    if (current.stepId === stepId) {
      if (current.settling) {
        return {
          transform: `translate3d(0, ${current.settleOffsetY}px, 0)`,
          transition: reduced ? "none" : DRAG_SETTLE_TRANSITION,
        };
      }
      return {
        transform: `translate3d(0, ${current.deltaY}px, 0)`,
        transition: "none",
      };
    }
    let shiftY = 0;
    const draggedSpan = (current.rowHeights[current.startIndex] ?? 0) + current.gap;
    if (current.startIndex < current.targetIndex && index > current.startIndex && index <= current.targetIndex) {
      shiftY = -draggedSpan;
    } else if (current.startIndex > current.targetIndex && index >= current.targetIndex && index < current.startIndex) {
      shiftY = draggedSpan;
    }
    return {
      transform: `translate3d(0, ${shiftY}px, 0)`,
      transition: reduced ? "none" : DRAG_SIBLING_TRANSITION,
    };
  };

  const titleLabel = () => props.labels?.title ?? t().fallbackLadderTitle;
  const routesListLabel = () => props.labels?.routesList ?? t().fallbackRoutesList;
  const pinnedNoticeText = (model: string) =>
    props.labels?.pinnedNotice ? props.labels.pinnedNotice(model) : t().pinnedNotice(model);
  const addStepButtonLabel = () => props.labels?.addStepButton ?? t().addFallbackStep;
  const addStepGroupLabel = () => props.labels?.addStepGroup ?? addStepButtonLabel();
  const saveButtonLabel = () => props.labels?.saveButton ?? t().saveLadder;
  const discardButtonLabel = () => props.labels?.discardButton ?? t().discardChanges;
  const resetButtonLabel = () => props.labels?.resetButton ?? t().resetLadderToDefaults;

  const renderBody = (): JSX.Element => (
    <>
        <Show when={props.activeOverride}>
          {(pin) => (
            <p class="rounded-md border border-border bg-muted/50 px-3 py-2 text-sm text-foreground">
              {pinnedNoticeText(pin().model)}
            </p>
          )}
        </Show>
        <Show when={props.state.invalid}>
          <p class="rounded-md border border-warning/50 px-3 py-2 text-sm text-foreground">
            {t().invalidLadderBase}
            {props.client ? ` ${t().invalidLadderEditable}` : ` ${t().invalidLadderReadOnly}`}
          </p>
        </Show>
        <div class="@container min-w-0">
          <ol
            role="list"
            aria-label={routesListLabel()}
            class={cn(
              "grid gap-y-2 gap-x-1.5 @2xl:gap-x-3",
              props.client
                ? "grid-cols-[minmax(0,1fr)_auto] @2xl:grid-cols-[minmax(10.5rem,17.5rem)_minmax(10.5rem,1fr)_auto_auto] @3xl:grid-cols-[minmax(13.5rem,17.5rem)_minmax(12rem,1fr)_auto_auto]"
                : "grid-cols-1 @2xl:grid-cols-[minmax(12rem,18rem)_minmax(0,1fr)]",
              isDraggingAny() && "select-none",
            )}
          >
            <For each={stepIds()}>
              {(stepId, index) => {
                const initial = untrack(() => draft().find((item) => item.id === stepId))!;
                const step = createMemo(() => draft().find((item) => item.id === stepId) ?? initial);
                const provider = () => step().provider;
                const model = () => step().model;
                const stepLabel = () =>
                  (providerCounts().get(provider()) ?? 0) > 1
                    ? `${providerName(provider())} ${model()}`
                    : providerName(provider());
                const status = () =>
                  stepStatusByKey().get(routeKey(step()))?.state ?? providerStatus(provider())?.state;
                const stepNotLoaded = () =>
                  status() === "ready" && stepStatusByKey().get(routeKey(step()))?.loaded === false;
                const savedModels = createMemo(
                  () =>
                    new Set(
                      props.state.saved
                        ?.filter((route) => route.provider === provider())
                        .map((route) => route.model) ?? [],
                    ),
                );
                const deploymentModels = createMemo(
                  () =>
                    new Set(
                      props.state.deployment
                        .filter((route) => route.provider === provider())
                        .map((route) => route.model),
                    ),
                );
                const isUnsavedRoute = () => {
                  if (!props.client) return false;
                  const baseline = savedModels().size > 0 ? savedModels() : deploymentModels();
                  return !baseline.has(model());
                };
                const statusNote = () => {
                  if (!status()) return undefined;
                  if (isUnsavedRoute()) {
                    return t().statusAdvisoryUnsaved;
                  }
                  if (props.state.invalid && !deploymentModels().has(model())) {
                    return t().statusReflectsDeployment;
                  }
                  return undefined;
                };
                const info = () => discoveryFor(provider());
                const models = () => info().result?.models ?? [];
                const selectedSource = (): AiProviderModelSource | undefined =>
                  models().find((option) => option.model === model())?.source ??
                  (savedModels().has(model())
                    ? "saved"
                    : deploymentModels().has(model())
                      ? "catalog"
                      : undefined);
                const siblingModels = createMemo(
                  () =>
                    new Set(
                      draft()
                        .filter((other) => other.id !== stepId && other.provider === provider())
                        .map((other) => other.model),
                    ),
                );
                const options = createMemo<SelectOption[]>(() => {
                  const messages = t();
                  const usedByOthers = siblingModels();
                  const items = models()
                    .filter(
                      (option) =>
                        !usedByOthers.has(option.model) &&
                        (option.model === model() || savedModels().has(option.model) || !isDisabled(option)),
                    )
                    .map((option) => ({
                      value: option.model,
                      label: option.label ?? option.model,
                      icon: <Badge variant="outline">{discoverySourceLabel(option.source, messages)}</Badge>,
                    }));
                  if (!props.state.invalid) {
                    for (const saved of savedModels()) {
                      if (!usedByOthers.has(saved) && !items.some((item) => item.value === saved)) {
                        items.push({
                          value: saved,
                          label: saved,
                          icon: <Badge variant="outline">{discoverySourceLabel("saved", messages)}</Badge>,
                        });
                      }
                    }
                  }
                  if (items.some((item) => item.value === model())) return items;
                  return [{ value: model(), label: model(), icon: undefined }, ...items];
                });
                let up: HTMLButtonElement | undefined;
                let down: HTMLButtonElement | undefined;

                const isDraggingRow = () => {
                  const current = drag();
                  return Boolean(current?.active && !current.settling && current.stepId === stepId);
                };
                const isSettlingRow = () => {
                  const current = drag();
                  return Boolean(current?.settling && current.stepId === stepId);
                };

                const move = (offset: -1 | 1) => {
                  flushPendingDrag();
                  const start = index();
                  const end = start + offset;
                  const routes = [...draft()];
                  if (end < 0 || end >= routes.length) return;
                  const label = stepLabel();
                  const [route] = routes.splice(start, 1);
                  if (!route) return;
                  routes.splice(end, 0, route);
                  edit(routes);
                  setAnnouncement(t().movedStepAnnouncement(label, end + 1, routes.length));
                  const focus = end === 0 || (offset === 1 && end < routes.length - 1) ? down : up;
                  focus?.focus();
                };

                const remove = () => {
                  flushPendingDrag();
                  if (draft().length <= 1) return;
                  const label = stepLabel();
                  edit(draft().filter((item) => item.id !== stepId));
                  setAnnouncement(t().removedStepAnnouncement(label));
                  addToggle?.focus();
                };

                onCleanup(() => {
                  if (rowElements.get(stepId)) rowElements.delete(stepId);
                });

                return (
                  <li
                    ref={(el) => { rowElements.set(stepId, el); }}
                    role="listitem"
                    data-dragging={isDraggingRow() ? "true" : undefined}
                    data-unsaved={isUnsavedRoute() ? "true" : undefined}
                    on:pointerdown={(event) => handleRowPointerDown(stepId, index(), event)}
                    style={rowStyle(stepId, index())}
                    class={cn(
                      "col-span-full relative grid min-w-0 grid-cols-subgrid items-center gap-y-1.5 rounded-lg border border-border bg-background px-2.5 py-2 transition-colors motion-reduce:transition-none @2xl:px-3 @2xl:py-2.5",
                      props.client && !isDraggingRow() && !isSettlingRow() && "hover:border-ring/40 hover:bg-accent/20",
                      isUnsavedRoute() && !isDraggingRow() && !isSettlingRow() && "border-dashed border-primary/50 bg-muted/20",
                      canDrag() && !isDraggingAny() && "cursor-grab",
                      isDraggingRow() && "z-20 cursor-grabbing border-ring/50 bg-card shadow-md ring-2 ring-ring/30",
                      isSettlingRow() && "z-20 border-ring/30 bg-card shadow-sm",
                    )}
                  >
                    <div class="col-start-1 row-start-1 flex min-w-0 items-center gap-1 @2xl:gap-1.5">
                      <Show when={props.client}>
                        <span
                          data-drag-handle="true"
                          aria-hidden="true"
                          title={canDrag() ? t().dragToReorder : undefined}
                          class={cn(
                            "inline-flex shrink-0 touch-none items-center justify-center rounded p-0.5 text-muted-foreground transition-colors max-md:-ml-1 max-md:min-h-7 max-md:min-w-5",
                            canDrag()
                              ? "cursor-grab hover:text-foreground active:cursor-grabbing"
                              : "cursor-default opacity-40",
                          )}
                        >
                          <IconGrip size={15} />
                        </span>
                      </Show>
                      <span
                        data-step-index=""
                        aria-hidden="true"
                        class={cn(
                          "hidden size-5 shrink-0 items-center justify-center rounded-full text-[11px] leading-none tabular-nums @2xl:inline-flex",
                          index() === 0
                            ? "bg-primary/15 font-semibold text-primary"
                            : "bg-muted font-medium text-muted-foreground",
                        )}
                      >
                        {index() + 1}
                      </span>
                      <div class="flex min-w-0 items-center gap-1 overflow-x-clip pr-0.5 @2xl:gap-1.5">
                        <span
                          title={providerName(provider())}
                          class="min-w-0 truncate text-sm font-medium text-foreground"
                        >
                          {providerName(provider())}
                        </span>
                        <Show when={index() === 0}>
                          <Badge variant="secondary" class="shrink-0 px-1.5 py-0 text-[11px] leading-5">
                            {t().defaultStepBadge}
                          </Badge>
                        </Show>
                        <Show
                          when={status()}
                          fallback={
                            <Badge variant="outline" class="shrink-0 px-1.5 py-0 text-[11px] leading-5">
                              {t().statusUnavailable}
                            </Badge>
                          }
                        >
                          {(value) => (
                            <Show
                              when={!stepNotLoaded()}
                              fallback={
                                <Badge
                                  variant="outline"
                                  class="shrink-0 border-warning/50 bg-transparent px-1.5 py-0 text-[11px] leading-5 text-warning"
                                >
                                  {ui.messages().aiCapabilities.notLoaded}
                                </Badge>
                              }
                            >
                              <Show
                                when={statusNote()}
                                fallback={
                                  <Badge variant={statusVariants[value()]} class="shrink-0 px-1.5 py-0 text-[11px] leading-5">
                                    {providerStateLabel(value(), t())}
                                  </Badge>
                                }
                              >
                                {(note) => (
                                  <Tooltip>
                                    <TooltipTrigger
                                      data-no-drag=""
                                      title={note()}
                                      class="inline-flex shrink-0 cursor-help rounded-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                                    >
                                      <Badge
                                        variant={statusVariants[value()]}
                                        class="border-dashed px-1.5 py-0 text-[11px] leading-5"
                                      >
                                        {providerStateLabel(value(), t())}
                                      </Badge>
                                    </TooltipTrigger>
                                    <TooltipContent>{note()}</TooltipContent>
                                  </Tooltip>
                                )}
                              </Show>
                            </Show>
                          )}
                        </Show>
                      </div>
                    </div>

                    <Show
                      when={props.client}
                      fallback={
                        <span class="col-start-1 row-start-2 break-all font-mono text-sm text-foreground @2xl:col-start-2 @2xl:row-start-1 @2xl:text-right">
                          {model()}
                        </span>
                      }
                    >
                      <div
                        data-no-drag=""
                        class="col-start-1 row-start-2 min-w-0 @2xl:col-start-2 @2xl:row-start-1"
                        onFocusIn={() => void loadModels(provider())}
                      >
                        <Select
                          class="w-full"
                          ariaLabel={t().modelForStep(stepLabel())}
                          size="sm"
                          touchTarget="compact"
                          options={options()}
                          value={model()}
                          disabled={saving()}
                          allowDuplicateSelectionEvents={false}
                          onOpenChange={(open) => { if (open) void loadModels(provider()); }}
                          onChange={(value) => {
                            flushPendingDrag();
                            if (value === model()) return;
                            edit(draft().map((item) =>
                              item.id === stepId ? { ...item, model: value } : item,
                            ));
                          }}
                        />
                      </div>

                      <div
                        data-no-drag=""
                        class="col-start-2 row-start-2 flex shrink-0 items-center justify-end gap-1.5 @2xl:col-start-3 @2xl:row-start-1"
                      >
                        <Show when={selectedSource()}>
                          {(source) => (
                            <Badge variant="outline" class="shrink-0 px-1.5 py-0 text-[11px] leading-5">
                              {discoverySourceLabel(source(), t())}
                            </Badge>
                          )}
                        </Show>
                        <IconButton
                          variant="ghost"
                          size="sm"
                          touchTarget="compact"
                          class="max-md:size-7"
                          label={t().refreshModelsForStep(stepLabel())}
                          title={t().refreshModels}
                          loading={info().refreshing}
                          disabled={saving()}
                          onClick={() => void loadModels(provider(), true)}
                        >
                          <Show when={!info().refreshing}>
                            <IconRefresh size={14} />
                          </Show>
                        </IconButton>
                      </div>

                      <div
                        data-no-drag=""
                        class="col-start-2 row-start-1 flex shrink-0 items-center justify-end gap-0 @2xl:col-start-4 @2xl:row-start-1 @2xl:gap-0.5 @2xl:border-l @2xl:border-border/60 @2xl:pl-2"
                      >
                        <IconButton
                          ref={(el) => { up = el; }}
                          variant="ghost"
                          size="sm"
                          touchTarget="compact"
                          class="max-md:size-7"
                          label={t().moveStepUp(stepLabel())}
                          title={t().moveUp}
                          disabled={saving() || index() === 0}
                          onClick={() => move(-1)}
                        >
                          <IconArrowUp size={14} />
                        </IconButton>
                        <IconButton
                          ref={(el) => { down = el; }}
                          variant="ghost"
                          size="sm"
                          touchTarget="compact"
                          class="max-md:size-7"
                          label={t().moveStepDown(stepLabel())}
                          title={t().moveDown}
                          disabled={saving() || index() === draft().length - 1}
                          onClick={() => move(1)}
                        >
                          <IconArrowDown size={14} />
                        </IconButton>
                        <IconButton
                          variant="ghost"
                          size="sm"
                          touchTarget="compact"
                          class="max-md:size-7 hover:text-destructive"
                          label={t().removeStep(stepLabel())}
                          title={t().remove}
                          disabled={saving() || draft().length <= 1}
                          onClick={remove}
                        >
                          <IconX size={14} />
                        </IconButton>
                      </div>
                    </Show>

                    <Show when={props.client}>
                      <div role="status" class="col-span-full grid gap-1 @2xl:pl-7 empty:hidden">
                        <Show when={info().loading}>
                          <span class="text-xs text-muted-foreground">{t().loadingModels}</span>
                        </Show>
                        <Show when={info().failed}>
                          <span class="text-xs text-muted-foreground">
                            {discoveryIssueMessage("unavailable", t())}
                          </span>
                        </Show>
                        <For each={info().result?.issues}>
                          {(issue) => (
                            <span class="text-xs text-muted-foreground">
                              {discoveryIssueMessage(issue, t())}
                            </span>
                          )}
                        </For>
                      </div>
                    </Show>
                  </li>
                );
              }}
            </For>
          </ol>
        </div>
        <Show when={hasRepeatedProvider()}>
          <p class="text-xs text-muted-foreground">{t().sharedCooldownNote}</p>
        </Show>
        <div class="sr-only" aria-live="polite">{announcement()}</div>
        <Show when={props.client}>
          <div class="flex flex-wrap items-center gap-2">
            <Button
              ref={(el) => { addToggle = el; }}
              variant="outline"
              size="sm"
              aria-expanded={adding()}
              aria-controls={adding() ? addFormId : undefined}
              aria-describedby={atLimit() ? limitNoteId : undefined}
              disabled={saving() || atLimit() || eligibleProviderIds().length === 0}
              onClick={() => setAdding((open) => !open)}
            >
              {addStepButtonLabel()}
            </Button>
            <Show when={showLimitNote()}>
              <span id={limitNoteId} class="text-xs text-muted-foreground">
                {t().ladderAtLimit(stepLimit())}
              </span>
            </Show>
          </div>
          <Show when={adding()}>
            <AddLadderStep
              id={addFormId}
              groupLabel={addStepGroupLabel()}
              providers={addableProviders()}
              providerName={providerName}
              deployment={props.state.deployment}
              draft={draft()}
              disabled={isDisabled}
              discoveryFor={discoveryFor}
              loadModels={loadModels}
              saving={saving()}
              onAdd={(route) => {
                flushPendingDrag();
                if (!canAddForProvider(route.provider)) return;
                const next = [...draft(), { id: makeStepId(), provider: route.provider, model: route.model }];
                edit(next);
                setAnnouncement(
                  t().addedStepAnnouncement(
                    providerName(route.provider),
                    route.model,
                    next.length,
                    next.length,
                  ),
                );
                setAdding(false);
                addToggle?.focus();
              }}
              onCancel={() => {
                setAdding(false);
                addToggle?.focus();
              }}
            />
          </Show>
          <Show when={removed().length > 0}>
            <div class="flex flex-wrap items-center gap-2">
              <span class="text-sm text-muted-foreground">{t().addBackToLadder}</span>
              <For each={removed()}>
                {(route) => {
                  const noteId = createUniqueId();
                  const blocked = () => addBackRoute(route) === undefined;
                  const limitBlocked = () => !canAddForProvider(route.provider);
                  const describedBy = () => {
                    const ids: string[] = [];
                    if (blocked()) ids.push(noteId);
                    if (limitBlocked()) ids.push(limitNoteId);
                    return ids.length > 0 ? ids.join(" ") : undefined;
                  };
                  return (
                    <>
                      <Button variant="outline" size="sm" disabled={saving() || blocked() || limitBlocked()}
                        aria-describedby={describedBy()}
                        onClick={() => {
                          flushPendingDrag();
                          if (!canAddForProvider(route.provider)) return;
                          const next = addBackRoute(route);
                          if (next) edit([...draft(), { id: makeStepId(), provider: next.provider, model: next.model }]);
                        }}>{t().addProvider(providerName(route.provider))}</Button>
                      <Show when={blocked()}>
                        <span id={noteId} class="text-xs text-muted-foreground">
                          {discoveryFor(route.provider).loading
                            ? t().loadingModels
                            : t().noEnabledModelsForProvider(providerName(route.provider))}
                        </span>
                      </Show>
                    </>
                  );
                }}
              </For>
            </div>
          </Show>
          <Show when={failure()}>
            {(kind) => (
              <div ref={(el) => { alert = el; }} role="alert" tabIndex={-1}
                class="rounded-md border border-destructive/50 px-3 py-2 text-sm text-destructive focus-visible:outline-2 focus-visible:outline-ring">
                {(kind() === "invalid" ? props.labels?.invalidWrite : undefined) ??
                  writeMessageFor(kind(), t())}
              </div>
            )}
          </Show>
          <Show when={failure() === "conflict" || failure() === "invalid" || (dirty() && canRebase())}>
            <Button class="justify-self-start" variant="outline" size="sm"
              disabled={saving() || (!canRebase() && !props.onReload)} onClick={() => void review()}>
              {canRebase() ? t().useLatestRevision : t().reloadAndReview}
            </Button>
          </Show>
          <div class="flex flex-wrap items-center gap-2 border-t border-border pt-3">
            <Button
              size="sm"
              disabled={!dirty() && !hasSettlingReorder()}
              loading={saving()}
              onClick={() => {
                flushPendingDrag();
                void save(plainRoutes(draft()));
              }}
            >
              {saveButtonLabel()}
            </Button>
            <Button size="sm" variant="outline" disabled={(!dirty() && !hasSettlingReorder()) || saving()} onClick={() => resetDraft(props.state)}>{discardButtonLabel()}</Button>
            <Button size="sm" variant="ghost" disabled={saving()} onClick={() => { cancelDrag(); void save(null); }}>{resetButtonLabel()}</Button>
          </div>
        </Show>
    </>
  );

  return (
    <Show
      when={(props.variant ?? "card") === "card"}
      fallback={
        <div class={cn("grid min-w-0 gap-3 sm:gap-4", props.class, props.contentClass)}>
          {renderBody()}
        </div>
      }
    >
      <SettingsCard
        defaultTitle={titleLabel()}
        headerClass="pb-4 sm:pb-6"
        defaultContentClass="grid gap-3 px-4 pb-4 pt-0 sm:gap-4 sm:px-6 sm:pb-6"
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
        {renderBody()}
      </SettingsCard>
    </Show>
  );
}

/**
 * Displays the Route Ladder and lets users configure a Ladder Override with a Ladder client.
 *
 * @remarks Eligible Models load on interaction, and changes stay in the draft until saved.
 * @example
 * ```tsx
 * import { FallbackLadderEditor } from "@pelen/kit/ui";
 * import type { AiLadderState } from "@pelen/kit/chat";
 *
 * declare const state: AiLadderState;
 * const view = <FallbackLadderEditor state={state} providers={[]} activeOverride={null} />;
 * ```
 */
export function FallbackLadderEditor(props: FallbackLadderEditorProps): JSX.Element {
  return <LadderEditorCore {...props} variant="card" />;
}
