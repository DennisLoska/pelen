import { createEffect, createSignal, getOwner, onCleanup, untrack, type Accessor } from "solid-js";
import {
  chatEndpoints,
  type AiSettingsClient,
  type AiSettingsSnapshot,
} from "../../chat/index.js";
import { usePelenApi } from "../api/pelen-api.js";
import { createModelsController, type AiModelsController } from "./create-models-controller.js";
import { capabilityModels, httpSettingsClient } from "./settings-client.js";
import { isAiProviderModels, isAiSettingsSnapshot } from "./validate-snapshot.js";

/** Options for {@link createAiSettings}. */
export type CreateAiSettingsOptions =
  | {
      /** AI Settings endpoint URL; the ladder and model URLs derive from it. */
      endpoint: string;
      /** Custom `fetch` implementation. @default globalThis.fetch */
      fetch?: typeof fetch;
      /** Not used in endpoint mode. */
      client?: undefined;
      /** Not used in endpoint mode. */
      apiBase?: undefined;
    }
  | {
      /**
       * API Base whose AI Settings endpoint (`chatEndpoints(apiBase).aiSettings`) is used.
       * @default undefined
       * Uses the nearest {@link PelenApiProvider} or `"/api"`.
       */
      apiBase?: string;
      /** Custom `fetch` implementation. @default globalThis.fetch */
      fetch?: typeof fetch;
      /** Not used in API Base mode. */
      client?: undefined;
      /** Not used in API Base mode. */
      endpoint?: undefined;
    }
  | {
      /** Custom AI Settings transport, such as the tRPC client. */
      client: AiSettingsClient;
      /** Not used in client mode. */
      endpoint?: undefined;
      /** Not used in client mode. */
      apiBase?: undefined;
      /** Not used in client mode. */
      fetch?: undefined;
    };

/** Reactive AI Settings controller returned by {@link createAiSettings}. */
export interface AiSettingsController {
  /** Latest sanitized AI Settings Snapshot, or `undefined` before the first load. */
  snapshot: Accessor<AiSettingsSnapshot | undefined>;
  /** `true` while {@link AiSettingsController.refresh} is in flight. */
  loading: Accessor<boolean>;
  /** `true` when the latest refresh failed or returned an invalid payload. */
  error: Accessor<boolean>;
  /** Fetches the latest AI Settings Snapshot; a failure sets `error`. */
  refresh(): Promise<void>;
  /** Applies a valid AI Settings Snapshot and supersedes older pending refreshes. */
  applySnapshot(snapshot: AiSettingsSnapshot): void;
  /**
   * Ladder writes and model discovery for every AI Capability. An accepted write updates `snapshot`.
   * Failures reject, with a numeric `status` on HTTP errors.
   */
  readonly client: Pick<AiSettingsClient, "saveLadder" | "models">;
  /** Shared chat model discovery and Disabled Model changes. */
  readonly models: AiModelsController;
}

/** Everything that belongs to one client or endpoint; a new target starts with a new session. */
interface Session {
  readonly target: AiSettingsClient | string;
  readonly client: AiSettingsClient;
  readonly abort: AbortController;
  /** Settles after every write that was requested so far. */
  writes: Promise<unknown>;
}

/**
 * Creates a reactive controller for the AI Settings of a Pelen Server.
 *
 * The target is read on every request: `client`, else `endpoint`, else the AI Settings endpoint of
 * `apiBase`, the nearest `PelenApiProvider` (Pelen API Context) or `"/api"`. When a getter-backed
 * target changes, the controller aborts its requests and drops its snapshot.
 *
 * Ladder saves and Disabled Model changes are sent one at a time, in call order, and each response
 * becomes the snapshot. A refresh that began before such a response is dropped.
 *
 * @param opts - {@link CreateAiSettingsOptions}; omit to use the Pelen API Context or `"/api"`.
 * @returns The reactive {@link AiSettingsController}.
 * @remarks Throws a `TypeError` when the resolved API Base contains `?` or `#`. The controller
 * requests nothing until one of its operations is called, and it aborts on reactive disposal. Errors
 * never contain response text. After a failed Disabled Model change, it reads the snapshot once more.
 * @example
 * ```ts
 * import { createAiSettings } from "@pelen/kit/ui";
 *
 * const settings = createAiSettings({ apiBase: "/api" }); // "/api/ai/settings"
 * void settings.refresh();
 * ```
 * @example
 * ```tsx
 * import { createAiSettings } from "@pelen/kit/ui";
 *
 * function ActiveModel() {
 *   const settings = createAiSettings({ endpoint: "https://example.com/api/ai-settings" });
 *   void settings.refresh();
 *   const chat = () => settings.snapshot()?.capabilities.chat;
 *   const reset = () => {
 *     const ladder = chat()?.ladder;
 *     if (!ladder) return;
 *     void settings.client
 *       .saveLadder({ capability: "chat", expectedRevision: ladder.revision, routes: null })
 *       .catch(() => settings.refresh());
 *   };
 *   return (
 *     <p>
 *       {chat()?.effective?.model ?? "No active model"}
 *       <button onClick={reset}>Reset to defaults</button>
 *     </p>
 *   );
 * }
 * ```
 */
export function createAiSettings(opts?: CreateAiSettingsOptions): AiSettingsController {
  const context = usePelenApi();
  const fetchImpl: typeof fetch = opts?.fetch ?? ((input, init) => globalThis.fetch(input, init));
  const [snapshot, setSnapshot] = createSignal<AiSettingsSnapshot>();
  const [loading, setLoading] = createSignal(false);
  const [error, setError] = createSignal(false);
  let disposed = false;
  let activeGet: AbortController | undefined;

  const readTarget = (): AiSettingsClient | string =>
    opts?.client ?? opts?.endpoint ?? chatEndpoints(opts?.apiBase ?? context?.apiBase).aiSettings;
  const open = (target: AiSettingsClient | string): Session => ({
    target,
    client: typeof target === "string" ? httpSettingsClient(target, fetchImpl) : target,
    abort: new AbortController(),
    writes: Promise.resolve(),
  });
  let session = open(readTarget());

  const dropGet = (): void => {
    const request = activeGet;
    activeGet = undefined;
    setLoading(false);
    request?.abort();
  };
  const close = (): void => {
    dropGet();
    session.abort.abort();
    models.reset();
  };
  /** Returns the current session, after a reset if the target changed. */
  const current = (): Session => {
    if (disposed) return session;
    const target = readTarget();
    if (target !== session.target) {
      const previous = session;
      session = open(target);
      dropGet();
      models.reset();
      setError(false);
      setSnapshot(undefined);
      previous.abort.abort();
    }
    return session;
  };
  const ensureActive = (owner: Session): void => {
    if (disposed || current() !== owner) {
      throw new DOMException("The AI settings target changed.", "AbortError");
    }
  };

  const commit = (data: unknown): AiSettingsSnapshot => {
    if (!isAiSettingsSnapshot(data)) throw new Error("Invalid AI settings response.");
    dropGet();
    setError(false);
    setSnapshot(data);
    return data;
  };

  const write = (
    send: (client: AiSettingsClient, signal: AbortSignal) => Promise<AiSettingsSnapshot>,
  ): Promise<AiSettingsSnapshot> => {
    const owner = untrack(current);
    const result = owner.writes.then(async () => {
      ensureActive(owner);
      const data = await send(owner.client, owner.abort.signal);
      ensureActive(owner);
      return commit(data);
    });
    owner.writes = result.catch(() => undefined);
    return result;
  };

  const client: AiSettingsController["client"] = {
    // Ignores the caller's signal: the server may have applied the write already when an editor goes
    // away, and the other users of this controller need the result.
    saveLadder: (input) => write((target, signal) => target.saveLadder(input, signal)),
    async models(query, signal) {
      const owner = untrack(current);
      const { signal: closed } = owner.abort;
      const data = await owner.client.models(query, signal ? AbortSignal.any([closed, signal]) : closed);
      ensureActive(owner);
      if (!isAiProviderModels(data, query.capability, query.provider)) {
        throw new Error("Invalid provider models response.");
      }
      return data;
    },
  };

  const refresh = async (): Promise<void> => {
    if (disposed) return;
    const owner = untrack(current);
    dropGet();
    const request = new AbortController();
    activeGet = request;
    setLoading(true);
    setError(false);
    const isCurrent = (): boolean => untrack(current) === owner && activeGet === request;
    try {
      const data = await owner.client.get(request.signal);
      if (isCurrent()) commit(data);
    } catch {
      if (isCurrent()) {
        dropGet();
        setError(true);
      }
    }
  };

  const discovery = capabilityModels(client, "chat");
  const models = createModelsController({
    transport: () => {
      if (disposed) return undefined;
      current();
      return {
        ...discovery,
        setEnabled: (input) => write((target, signal) => target.setModelEnabled(input, signal)),
      };
    },
    snapshot,
    settled: (failed) => {
      if (failed) void refresh();
    },
  });

  if (getOwner()) {
    onCleanup(() => {
      disposed = true;
      close();
    });
    createEffect(() => void current());
  }

  return {
    snapshot: () => {
      const raw = snapshot();
      return raw && models.view(raw);
    },
    loading,
    error,
    refresh,
    applySnapshot: (data) => {
      if (!disposed) commit(data);
    },
    client,
    models,
  };
}
