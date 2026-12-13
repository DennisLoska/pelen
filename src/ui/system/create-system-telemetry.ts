import { createEffect, createSignal, getOwner, onCleanup, untrack, type Accessor } from "solid-js";
import {
  createTelemetryHistory,
  fetchSystemSnapshot,
  sseSystemTelemetryClient,
  systemEndpoints,
  type SystemSnapshot,
  type SystemTelemetryClient,
} from "../../system/index.js";
import { usePelenApi } from "../api/pelen-api.js";

/** Options for {@link createSystemTelemetry}. */
export interface CreateSystemTelemetryOptions {
  /** Custom {@link SystemTelemetryClient} (supports streaming via `stream` or polling via `snapshot`). */
  client?: SystemTelemetryClient;
  /** JSON snapshot endpoint polled every {@link intervalMs} via `fetchSystemSnapshot`. */
  endpoint?: string;
  /** SSE endpoint consumed via `sseSystemTelemetryClient`. */
  sseEndpoint?: string;
  /**
   * API Base whose system stream/snapshot endpoints are used when `client`, `sseEndpoint`
   * and `endpoint` are omitted. Without it (and outside a `PelenApiProvider`) the controller
   * stays inert and never fetches.
   * @default The nearest `PelenApiProvider` apiBase, else none (no fetch)
   */
  apiBase?: string;
  /** Polling interval in milliseconds when not streaming. @default 2000 */
  intervalMs?: number;
  /** Maximum number of historical snapshots kept in memory. @default 60 */
  historyLength?: number;
  /** Initial paused state. @default false */
  paused?: boolean;
  /** Optional request headers forwarded to endpoint / SSE requests. */
  headers?: HeadersInit;
  /** Optional Fetch credentials mode for endpoint / SSE requests. */
  credentials?: RequestCredentials;
  /** Optional custom `fetch` implementation for SSE requests. */
  fetch?: typeof globalThis.fetch;
}

/** Reactive hardware telemetry controller returned by {@link createSystemTelemetry}. */
export interface SystemTelemetryController {
  /** Latest received {@link SystemSnapshot}, or `undefined` before first sample. */
  snapshot: Accessor<SystemSnapshot | undefined>;
  /** Bounded chronological history of received snapshots. */
  history: Accessor<SystemSnapshot[]>;
  /** `true` while waiting for the first or refreshed snapshot. */
  loading: Accessor<boolean>;
  /** Most recent fetch/stream error, cleared on the next valid snapshot. */
  error: Accessor<Error | undefined>;
  /** Whether live streaming / scheduled polling is currently paused. */
  paused: Accessor<boolean>;
  /** Pauses or resumes live streaming / scheduled polling. */
  setPaused: (value: boolean | ((prev: boolean) => boolean)) => void;
  /** Manually fetches a single snapshot (works even while paused). */
  refresh: () => Promise<void>;
}

function toError(err: unknown): Error {
  return err instanceof Error ? err : new Error(String(err));
}

function resolveClient(
  opts: CreateSystemTelemetryOptions,
  apiBase: string | undefined,
): SystemTelemetryClient | undefined {
  if (opts.client) return opts.client;
  if (opts.sseEndpoint) {
    return sseSystemTelemetryClient(opts.sseEndpoint, {
      ...(opts.headers !== undefined ? { headers: opts.headers } : {}),
      ...(opts.credentials !== undefined ? { credentials: opts.credentials } : {}),
      ...(opts.fetch !== undefined ? { fetch: opts.fetch } : {}),
      ...(opts.endpoint !== undefined ? { snapshotEndpoint: opts.endpoint } : {}),
    });
  }
  if (opts.endpoint) {
    const endpoint = opts.endpoint;
    return {
      snapshot(signal?: AbortSignal): Promise<SystemSnapshot> {
        return fetchSystemSnapshot(endpoint, {
          ...(opts.headers !== undefined ? { headers: opts.headers } : {}),
          ...(opts.credentials !== undefined ? { credentials: opts.credentials } : {}),
          ...(signal !== undefined ? { signal } : {}),
        });
      },
    };
  }
  if (apiBase !== undefined) {
    const eps = systemEndpoints(apiBase);
    return sseSystemTelemetryClient(eps.stream, {
      ...(opts.headers !== undefined ? { headers: opts.headers } : {}),
      ...(opts.credentials !== undefined ? { credentials: opts.credentials } : {}),
      ...(opts.fetch !== undefined ? { fetch: opts.fetch } : {}),
      snapshotEndpoint: eps.snapshot,
    });
  }
  return undefined;
}

/**
 * Creates a reactive hardware telemetry controller supporting both SSE/AsyncIterable
 * streaming clients and periodic polling, with bounded history and strict cleanup.
 *
 * The source resolves once at creation: `client` > `sseEndpoint` > `endpoint` > `apiBase` >
 * the nearest `PelenApiProvider` (Pelen API Context). With none of them the controller
 * stays inert and never fetches.
 *
 * @param opts - {@link CreateSystemTelemetryOptions}.
 * @default {}
 * @returns The reactive {@link SystemTelemetryController}.
 * @throws {TypeError} When the resolved API Base contains `?` or `#`.
 * @example
 * ```ts
 * import { createSystemTelemetry } from "@pelen/kit/ui";
 *
 * // Streams "/api/system/stream", falling back to "/api/system" for snapshots.
 * const telemetry = createSystemTelemetry({ apiBase: "/api" });
 * telemetry.snapshot();
 * ```
 */
export function createSystemTelemetry(
  opts: CreateSystemTelemetryOptions = {},
): SystemTelemetryController {
  const intervalMs =
    opts.intervalMs !== undefined && Number.isFinite(opts.intervalMs) && opts.intervalMs > 0
      ? opts.intervalMs
      : 2000;
  const historyBuffer = createTelemetryHistory(opts.historyLength ?? 60);
  const api = usePelenApi();
  const resolvedClient = resolveClient(opts, opts.apiBase ?? api?.apiBase);

  const [snapshot, setSnapshot] = createSignal<SystemSnapshot | undefined>(undefined);
  const [history, setHistory] = createSignal<SystemSnapshot[]>([]);
  const [loading, setLoading] = createSignal<boolean>(Boolean(resolvedClient && !opts.paused));
  const [error, setError] = createSignal<Error | undefined>(undefined);
  const [paused, setPausedSignal] = createSignal<boolean>(Boolean(opts.paused));

  let disposed = false;
  let hasSnapshot = false;
  let initialPollStarted = false;
  let snapshotSeq = 0;
  let pollTimer: ReturnType<typeof globalThis.setInterval> | undefined;
  let activeSnapshotController: AbortController | undefined;
  let activeSnapshotSource: "auto" | "manual" | undefined;
  let activeStreamController: AbortController | undefined;

  const commitSnapshot = (next: SystemSnapshot): void => {
    hasSnapshot = true;
    historyBuffer.push(next);
    setSnapshot(next);
    setHistory(historyBuffer.points());
    setError(undefined);
    setLoading(false);
  };

  const stopPolling = (): void => {
    if (pollTimer !== undefined) {
      globalThis.clearInterval(pollTimer);
      pollTimer = undefined;
    }
  };

  const stopStream = (): void => {
    activeStreamController?.abort();
    activeStreamController = undefined;
  };

  const abortSnapshot = (): void => {
    activeSnapshotController?.abort();
    activeSnapshotController = undefined;
    activeSnapshotSource = undefined;
  };

  const runSnapshot = async (
    source: "auto" | "manual",
    interruptExisting: boolean,
  ): Promise<void> => {
    if (disposed || !resolvedClient) return;
    if (source === "auto" && paused()) return;
    if (!interruptExisting && activeSnapshotController !== undefined) return;
    if (interruptExisting) abortSnapshot();

    const controller = new AbortController();
    activeSnapshotController = controller;
    activeSnapshotSource = source;
    const seq = ++snapshotSeq;
    if (!hasSnapshot) setLoading(true);

    try {
      const next = await resolvedClient.snapshot(controller.signal);
      if (
        disposed ||
        controller.signal.aborted ||
        seq !== snapshotSeq ||
        (source === "auto" && paused())
      ) {
        return;
      }
      commitSnapshot(next);
    } catch (err) {
      if (
        disposed ||
        controller.signal.aborted ||
        seq !== snapshotSeq ||
        (source === "auto" && paused())
      ) {
        return;
      }
      setError(toError(err));
      setLoading(false);
    } finally {
      if (activeSnapshotController === controller) {
        activeSnapshotController = undefined;
        activeSnapshotSource = undefined;
      }
    }
  };

  const startPolling = (): void => {
    stopPolling();
    pollTimer = globalThis.setInterval(() => {
      if (!disposed && !paused()) {
        void runSnapshot("auto", false);
      }
    }, intervalMs);
  };

  const startStream = (
    streamFn: (signal?: AbortSignal) => AsyncIterable<SystemSnapshot>,
  ): void => {
    stopStream();
    const controller = new AbortController();
    activeStreamController = controller;
    if (!hasSnapshot) setLoading(true);

    void (async () => {
      try {
        for await (const next of streamFn(controller.signal)) {
          if (disposed || controller.signal.aborted) break;
          commitSnapshot(next);
        }
      } catch (err) {
        if (disposed || controller.signal.aborted) return;
        setError(toError(err));
        setLoading(false);
      } finally {
        if (activeStreamController === controller) {
          activeStreamController = undefined;
          if (!disposed) {
            setLoading(false);
          }
        }
      }
    })();
  };

  const dispose = (): void => {
    disposed = true;
    snapshotSeq += 1;
    stopPolling();
    stopStream();
    abortSnapshot();
  };

  if (getOwner()) {
    onCleanup(dispose);
  }

  createEffect(() => {
    const isPaused = paused();
    untrack(() => {
      if (disposed || !resolvedClient) return;
      if (isPaused) {
        stopPolling();
        stopStream();
        if (activeSnapshotSource === "auto") {
          abortSnapshot();
          if (!hasSnapshot) {
            initialPollStarted = false;
          }
        }
        if (activeSnapshotSource !== "manual") {
          setLoading(false);
        }
        return;
      }
      if (typeof resolvedClient.stream === "function") {
        startStream(resolvedClient.stream.bind(resolvedClient));
      } else {
        if (!initialPollStarted) {
          initialPollStarted = true;
          void runSnapshot("auto", false);
        }
        startPolling();
      }
    });
  });

  const setPaused = (value: boolean | ((prev: boolean) => boolean)): void => {
    if (typeof value === "function") {
      setPausedSignal(value);
    } else {
      setPausedSignal(value);
    }
  };

  const refresh = async (): Promise<void> => {
    if (disposed || !resolvedClient) return;
    if (
      typeof resolvedClient.stream === "function" &&
      !paused() &&
      activeStreamController === undefined
    ) {
      startStream(resolvedClient.stream.bind(resolvedClient));
      return;
    }
    await runSnapshot("manual", true);
  };

  return {
    snapshot,
    history,
    loading,
    error,
    paused,
    setPaused,
    refresh,
  };
}
