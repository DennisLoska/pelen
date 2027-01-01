import { batch, createMemo, createSignal, untrack, type Accessor } from "solid-js";
import type {
  AiCapability,
  AiCapabilityModel,
  AiCapabilityState,
  AiLadderState,
  AiModelsQuery,
  AiProviderModels,
  AiRoute,
  AiSettingsClient,
  AiSettingsSnapshot,
} from "../../chat/index.js";
import { createModelDiscovery, type AiProviderDiscoveryState } from "./create-model-discovery.js";
import {
  activeSteps,
  editableSteps,
  requiresReindex,
  sameRoutes,
  toSteps,
  withPick,
  type LadderStep,
} from "./ladder-steps.js";
import { capabilityCatalog, MAX_LADDER_ROUTES, routeKey } from "./merge-models.js";

/**
 * Result of a ladder write.
 *
 * - `"saved"`: the ladder is saved.
 * - `"drafted"`: the change became part of the unsaved draft.
 * - `"reindex_required"`: nothing was sent. The new embedding model uses another Embedding Space, so
 *   stored vectors become unusable. Ask the user, then repeat with `confirmReindex`.
 * - `"conflict"`: somebody else changed the ladder first. The latest settings are loaded.
 * - `"invalid"`: the server refused a step.
 * - `"unavailable"`: the ladder cannot be edited, or the request failed.
 * - `"aborted"`: the settings got another target, or were disposed, before the write finished. There is
 *   nothing to tell the user.
 */
export type AiLadderWriteResult =
  | "saved"
  | "drafted"
  | "reindex_required"
  | "conflict"
  | "invalid"
  | "unavailable"
  | "aborted";

/** Why the latest {@link AiCapabilityController.save} or {@link AiCapabilityController.reset} failed. */
export type AiLadderFailure = Extract<AiLadderWriteResult, "conflict" | "invalid" | "unavailable">;

/** Options for ladder writes of an {@link AiCapabilityController}. */
export interface AiLadderWriteOptions {
  /** Confirms that vectors stored so far become unusable. @default false */
  confirmReindex?: boolean;
}

/** Options for {@link AiCapabilityController.save}. */
export interface AiLadderSaveOptions extends AiLadderWriteOptions {
  /** Saves a stale draft over the ladder that somebody else saved in the meantime. @default false */
  overwrite?: boolean;
}

/** One step of a ladder in an {@link AiCapabilityController}. */
export interface AiLadderStep extends AiRoute {
  /** ID that stays the same while the step moves or changes its model. */
  readonly id: string;
}

/**
 * Settings of one AI Capability, shared by every block that shows it. It holds one ladder draft, which
 * lives as long as the {@link AiSettingsController} and therefore survives tabs and collapsed sections.
 */
export interface AiCapabilityController {
  /** AI Capability these settings belong to. */
  readonly capability: AiCapability;
  /** Whether the loaded settings include the capability. */
  available: Accessor<boolean>;
  /** Whether the ladder can be changed. */
  editable: Accessor<boolean>;
  /** Server state of the capability, or `undefined` while it is not available. */
  state: Accessor<AiCapabilityState | undefined>;
  /** Models to choose from, including models discovered since the settings were loaded. */
  catalog: Accessor<readonly AiCapabilityModel[]>;
  /** Steps of the draft, or of the saved or deployment ladder while there is no draft. */
  steps: Accessor<readonly AiLadderStep[]>;
  /** Whether there are unsaved changes. */
  dirty: Accessor<boolean>;
  /** Whether somebody else changed the ladder since the draft was started. */
  stale: Accessor<boolean>;
  /** Whether a ladder write is in flight. */
  saving: Accessor<boolean>;
  /** Why the latest `save()` or `reset()` failed, until the next change or write. */
  failure: Accessor<AiLadderFailure | undefined>;
  /** Appends a step to the draft. Ignores a model that already is a step. */
  add(route: AiRoute): void;
  /** Changes the model of a draft step. Ignores a model that already is a step. */
  replace(id: string, route: AiRoute): void;
  /** Moves a draft step to a zero-based position. */
  move(id: string, index: number): void;
  /** Removes a draft step. The last step stays. */
  remove(id: string): void;
  /** Drops the draft. */
  discard(): void;
  /**
   * Makes a model the first step. A model that already is a step moves to the front; any other model
   * replaces the first step. Saves at once, or changes the draft while there is one. A draft started
   * while the save runs becomes `stale`.
   */
  use(route: AiRoute, options?: AiLadderWriteOptions): Promise<AiLadderWriteResult>;
  /** Saves the draft. */
  save(options?: AiLadderSaveOptions): Promise<AiLadderWriteResult>;
  /** Returns to the deployment ladder and drops the draft. */
  reset(options?: AiLadderWriteOptions): Promise<AiLadderWriteResult>;
  /** Reads the models discovered for one provider reactively; requests nothing. */
  models(provider: string): AiProviderDiscoveryState;
  /** Requests the models of a provider unless that happened before. */
  loadModels(provider: string): void;
  /** Asks a provider for its current models. */
  refreshModels(provider: string): Promise<void>;
}

/** What a capability needs from the controller that owns the snapshot and the transport. */
export interface CapabilityHost {
  /** Drops everything that belongs to a previous target. Called before a write reads the ladder. */
  sync(): void;
  snapshot: Accessor<AiSettingsSnapshot | undefined>;
  providerName(id: string): string;
  refresh(): Promise<void>;
  models(query: AiModelsQuery, signal: AbortSignal): Promise<AiProviderModels>;
  /** Sends one write. `onCommit` runs together with the snapshot update. */
  write(
    send: (client: AiSettingsClient, signal: AbortSignal) => Promise<AiSettingsSnapshot>,
    onCommit: (snapshot: AiSettingsSnapshot) => void,
  ): Promise<AiSettingsSnapshot>;
}

export interface InternalCapabilityController extends AiCapabilityController {
  /** Drops a draft that equals the ladder of a new snapshot. */
  reconcile(snapshot: AiSettingsSnapshot): void;
  /** Forgets everything that belongs to the previous target. */
  clear(): void;
}

/** Unsaved steps and the revision they started from. */
interface Draft {
  readonly revision: string;
  readonly steps: readonly LadderStep[];
}

/** Classifies the error of a rejected write. */
export function ladderFailure(cause: unknown): AiLadderFailure {
  if (typeof cause === "object" && cause !== null) {
    const { status, data } = cause as { status?: unknown; data?: { code?: unknown } };
    if (status === 409 || data?.code === "CONFLICT") return "conflict";
    if (status === 400 || data?.code === "BAD_REQUEST") return "invalid";
  }
  return "unavailable";
}

const plainRoutes = (steps: readonly AiRoute[]): AiRoute[] =>
  steps.map(({ provider, model }) => ({ provider, model }));

/** Creates the settings of one capability. Runs inside the reactive owner of the controller. */
export function createCapabilitySettings(
  capability: AiCapability,
  host: CapabilityHost,
): InternalCapabilityController {
  const [draft, setDraft] = createSignal<Draft>();
  const [failure, setFailure] = createSignal<AiLadderFailure>();
  /** Steps of the running write, or `null` for the deployment ladder. */
  const [writing, setWriting] = createSignal<readonly AiRoute[] | null>();
  const saving = (): boolean => writing() !== undefined;
  const discovery = createModelDiscovery((provider, refresh, signal) =>
    host.models({ capability, provider, ...(refresh ? { refresh } : {}) }, signal));
  let nextId = 0;
  const createId = (): string => `${capability}-${++nextId}`;
  /** The write that runs or waits; the next one starts after it. */
  let queue: Promise<unknown> | undefined;
  let generation = 0;

  const state = createMemo<AiCapabilityState | undefined>(() => {
    const current = host.snapshot()?.capabilities[capability];
    return current && {
      ...current,
      providers: current.providers.map((provider) => ({
        ...provider,
        label: provider.label ?? host.providerName(provider.id),
      })),
    };
  });
  // Blocks start over when this changes, so it must not notify them about every new snapshot.
  const available = createMemo(() => state() !== undefined);
  const ladder = () => state()?.ladder;
  const catalog = createMemo<readonly AiCapabilityModel[]>(() => {
    const snapshot = host.snapshot();
    const current = state();
    return snapshot === undefined || current === undefined
      ? []
      : capabilityCatalog(current, snapshot.updatedAt, discovery.entry, snapshot.models.disabled);
  });
  // A ladder that cannot be read right now keeps its draft for later.
  const activeDraft = (): Draft | undefined => (ladder() === undefined ? undefined : draft());
  const steps = createMemo<readonly LadderStep[]>((previous) => {
    const current = ladder();
    return activeDraft()?.steps ??
      toSteps(current === undefined ? state()?.routes ?? [] : editableSteps(current), previous, createId);
  }, []);

  const stale = (): boolean => {
    const current = ladder();
    const pending = activeDraft();
    if (current === undefined || pending === undefined || pending.revision === current.revision) return false;
    // A refresh can show the ladder of a running write before that write is answered.
    const own = writing();
    return own === undefined || !sameRoutes(own ?? current.deployment, editableSteps(current));
  };

  /** Drops a draft that equals `current`. */
  const dropUnchanged = (current: AiLadderState | undefined): void => {
    const pending = untrack(draft);
    if (current === undefined || pending === undefined || !sameRoutes(pending.steps, editableSteps(current))) return;
    setDraft(undefined);
    setFailure(undefined);
  };

  /**
   * Turns `next` into the draft, or drops the draft when nothing differs from the ladder any more.
   * While a write runs the ladder is about to change, so the draft stays until the write has ended.
   */
  const edit = (next: readonly LadderStep[]): void => {
    const current = ladder();
    if (current === undefined) return;
    batch(() => {
      setFailure(undefined);
      setDraft((previous) => !saving() && sameRoutes(next, editableSteps(current))
        ? undefined
        : { revision: previous?.revision ?? current.revision, steps: next });
    });
  };
  const change = (build: (steps: LadderStep[]) => LadderStep[] | undefined): void => untrack(() => {
    const next = build([...steps()]);
    if (next !== undefined) edit(next);
  });
  const isStep = (route: AiRoute): boolean => steps().some((step) => routeKey(step) === routeKey(route));

  const send = async (
    routes: readonly AiRoute[] | null,
    expectedRevision: string,
    onSaved?: (saved: AiLadderState | undefined) => void,
  ): Promise<AiLadderWriteResult> => {
    const run = generation;
    batch(() => {
      setWriting(routes);
      setFailure(undefined);
    });
    let result: AiLadderWriteResult = "saved";
    try {
      await host.write(
        (client, signal) => client.saveLadder({ capability, expectedRevision, routes }, signal),
        (snapshot) => {
          const saved = snapshot.capabilities[capability]?.ladder;
          onSaved?.(saved);
          dropUnchanged(saved);
        },
      );
    } catch (cause) {
      result = ladderFailure(cause);
    }
    if (run !== generation) return "aborted";
    setWriting(undefined);
    // The caller decides with the current ladder in view.
    if (result === "conflict") await host.refresh();
    if (run === generation) dropUnchanged(untrack(ladder));
    return result;
  };
  /** Like `send`, for writes of the editor, which shows why they failed while that matters. */
  const sendDraft = async (...args: Parameters<typeof send>): Promise<AiLadderWriteResult> => {
    const run = generation;
    const isReset = args[0] === null;
    const result = await send(...args);
    if (run === generation && result !== "saved" && (isReset || draft() !== undefined)) {
      setFailure(result as AiLadderFailure);
    }
    return result;
  };
  const needsReindex = (routes: readonly AiRoute[]): boolean => {
    const current = ladder();
    return capability === "embedding" && current !== undefined &&
      requiresReindex(catalog(), activeSteps(current), routes);
  };

  /** Runs writes one after the other, so that each one sees the ladder its predecessor saved. */
  const enqueue = (run: () => Promise<AiLadderWriteResult>): Promise<AiLadderWriteResult> => {
    const owner = generation;
    const guarded = (): Promise<AiLadderWriteResult> => {
      untrack(host.sync);
      return owner === generation ? untrack(run) : Promise.resolve("aborted");
    };
    const result = queue === undefined ? guarded() : queue.then(guarded);
    queue = result;
    void result.then(() => {
      if (queue === result) queue = undefined;
    });
    return result;
  };
  return {
    capability,
    available,
    editable: () => ladder() !== undefined,
    state,
    catalog,
    steps,
    dirty: () => activeDraft() !== undefined,
    stale,
    saving,
    failure,

    add: (route) => change((list) =>
      isStep(route) || list.length >= MAX_LADDER_ROUTES
        ? undefined
        : [...list, { id: createId(), provider: route.provider, model: route.model }]),
    replace: (id, route) => change((list) =>
      isStep(route)
        ? undefined
        : list.map((step) => (step.id === id ? { id, provider: route.provider, model: route.model } : step))),
    move: (id, index) => change((list) => {
      const from = list.findIndex((step) => step.id === id);
      if (from === -1) return undefined;
      const [step] = list.splice(from, 1);
      list.splice(Math.max(0, Math.min(index, list.length)), 0, step!);
      return list;
    }),
    remove: (id) => change((list) => (list.length <= 1 ? undefined : list.filter((step) => step.id !== id))),
    discard: () => batch(() => {
      setDraft(undefined);
      setFailure(undefined);
    }),

    use: (route, options) => enqueue(async () => {
      const current = ladder();
      if (current === undefined) return "unavailable";
      if (activeDraft() !== undefined) {
        edit(toSteps(withPick(capability, catalog(), steps(), route), steps(), createId));
        return activeDraft() === undefined ? "saved" : "drafted";
      }
      const active = activeSteps(current);
      const next = withPick(capability, catalog(), active, route);
      if (!current.invalid && sameRoutes(next, active)) return "saved";
      if (!options?.confirmReindex && needsReindex(next)) return "reindex_required";
      // A draft started meanwhile does not know the choice. It becomes stale, so the user decides.
      return send(next, current.revision);
    }),

    save: (options) => enqueue(async () => {
      const sent = activeDraft();
      const current = ladder();
      if (current === undefined) return "unavailable";
      if (sent === undefined) return "saved";
      const routes = plainRoutes(sent.steps);
      if (!options?.confirmReindex && needsReindex(routes)) return "reindex_required";
      return sendDraft(routes, options?.overwrite ? current.revision : sent.revision, (saved) => {
        // Edits made meanwhile were made on top of the steps that are saved now.
        setDraft((latest) => (latest === sent || latest === undefined
          ? undefined
          : { ...latest, revision: saved?.revision ?? latest.revision }));
      });
    }),

    reset: (options) => enqueue(async () => {
      const current = ladder();
      if (current === undefined) return "unavailable";
      if (!options?.confirmReindex && needsReindex(current.deployment)) return "reindex_required";
      const dropped = draft();
      return sendDraft(null, current.revision, () => {
        setDraft((latest) => (latest === dropped ? undefined : latest));
      });
    }),

    models: discovery.entry,
    loadModels: discovery.load,
    refreshModels: discovery.refresh,

    reconcile(snapshot) {
      // A running write compares the draft itself when it ends.
      if (!untrack(saving)) dropUnchanged(snapshot.capabilities[capability]?.ladder);
    },
    clear() {
      generation += 1;
      queue = undefined;
      batch(() => {
        discovery.reset();
        setDraft(undefined);
        setFailure(undefined);
        setWriting(undefined);
      });
    },
  };
}
