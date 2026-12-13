import type { EvalEvent, EvalRun } from "../index.js";

const DEFAULT_MAX_RETAINED_RUN_STREAMS = 200;

/**
 * Callback that receives each Eval Event of a run, as passed to {@link EvalEngine.subscribeRun}.
 */
export type EvalEventListener = (event: EvalEvent) => void;

export interface RunStreamSubscription {
  listener: EvalEventListener;
  unsubscribe: () => void;
}

export interface RunStreamState {
  events: EvalEvent[];
  listeners: Set<RunStreamSubscription>;
  done: boolean;
}

export interface RunStreamHub {
  create(runId: string): RunStreamState;
  emit(stream: RunStreamState, event: EvalEvent): void;
  subscribe(runId: string, listener: EvalEventListener, signal?: AbortSignal): () => void;
  delete(runId: string): void;
}

export interface CreateRunStreamHubOptions {
  isRunActive: (runId: string) => boolean;
  onError?: (err: unknown) => void;
  maxRetained?: number;
}

export function isTerminalEvent(event: EvalEvent): boolean {
  return (
    event.type === "run_done" || event.type === "run_aborted" || event.type === "run_error"
  );
}

export function isTerminalRunStatus(status: EvalRun["status"]): boolean {
  return status === "completed" || status === "failed" || status === "cancelled";
}

function reportSafe(onError: ((err: unknown) => void) | undefined, err: unknown): void {
  try {
    onError?.(err);
  } catch {
    // Error callback failures must never break stream fan-out.
  }
}

export function createRunStreamHub(options: CreateRunStreamHubOptions): RunStreamHub {
  const maxRetained = options.maxRetained ?? DEFAULT_MAX_RETAINED_RUN_STREAMS;
  const streams = new Map<string, RunStreamState>();

  function pruneRetained(): void {
    if (streams.size <= maxRetained) {
      return;
    }
    for (const [runId, stream] of streams) {
      if (streams.size <= maxRetained) {
        break;
      }
      if (stream.done && !options.isRunActive(runId)) {
        streams.delete(runId);
      }
    }
  }

  return {
    create(runId: string): RunStreamState {
      const stream: RunStreamState = {
        events: [],
        listeners: new Set(),
        done: false,
      };
      streams.set(runId, stream);
      return stream;
    },

    emit(stream: RunStreamState, event: EvalEvent): void {
      if (stream.done) {
        return;
      }
      const copy = structuredClone(event);
      stream.events.push(copy);
      if (isTerminalEvent(copy)) {
        stream.done = true;
      }
      for (const entry of [...stream.listeners]) {
        try {
          entry.listener(structuredClone(copy));
        } catch (err) {
          reportSafe(options.onError, err);
        }
      }
      if (stream.done) {
        for (const entry of [...stream.listeners]) {
          entry.unsubscribe();
        }
        stream.listeners.clear();
        pruneRetained();
      }
    },

    subscribe(runId: string, listener: EvalEventListener, signal?: AbortSignal): () => void {
      if (signal?.aborted) {
        return () => {};
      }

      const stream = streams.get(runId);
      if (stream === undefined) {
        return () => {};
      }

      // Synchronously replay buffered events in order so both live and late subscribers
      // observe the complete timeline.
      for (const buffered of stream.events) {
        if (signal?.aborted) {
          return () => {};
        }
        listener(structuredClone(buffered));
      }

      if (stream.done || signal?.aborted) {
        return () => {};
      }

      let unsubscribed = false;
      const entry: RunStreamSubscription = {
        listener,
        unsubscribe: () => {},
      };
      const unsubscribe = (): void => {
        if (unsubscribed) {
          return;
        }
        unsubscribed = true;
        stream.listeners.delete(entry);
        signal?.removeEventListener("abort", unsubscribe);
      };
      entry.unsubscribe = unsubscribe;
      stream.listeners.add(entry);

      if (signal !== undefined) {
        signal.addEventListener("abort", unsubscribe, { once: true });
      }

      return unsubscribe;
    },

    delete(runId: string): void {
      const stream = streams.get(runId);
      if (stream !== undefined) {
        for (const entry of [...stream.listeners]) {
          entry.unsubscribe();
        }
        stream.listeners.clear();
      }
      streams.delete(runId);
    },
  };
}
