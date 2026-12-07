import { z } from "zod";
import type { SystemSnapshot } from "../../../system/index.js";
import type { SystemSampler } from "../../../system/server/index.js";
import { createPelenTrpc, type PelenTrpcContext, type PelenTrpcInstance } from "../trpc.js";

const DEFAULT_INTERVAL_MS = 2_000;
const MIN_INTERVAL_MS = 10;
const MAX_INTERVAL_MS = 60_000;

export interface CreateSystemTrpcRouterOptions<
  Ctx extends object | undefined = Record<string, unknown>,
> {
  sampler: SystemSampler;
  /** Snapshot emission interval in milliseconds. Default `2000`. Clamped to `[10, 60000]`. */
  intervalMs?: number;
  trpc?: PelenTrpcInstance<PelenTrpcContext<Ctx>>;
}

const StreamInputSchema = z
  .object({
    intervalMs: z.number().int().min(MIN_INTERVAL_MS).max(MAX_INTERVAL_MS).optional(),
  })
  .optional();

function clampIntervalMs(value: number | undefined): number {
  if (value === undefined || !Number.isFinite(value)) {
    return DEFAULT_INTERVAL_MS;
  }
  return Math.min(MAX_INTERVAL_MS, Math.max(MIN_INTERVAL_MS, Math.floor(value)));
}

function sleepAbortable(ms: number, signal?: AbortSignal): Promise<boolean> {
  if (signal?.aborted) {
    return Promise.resolve(false);
  }
  return new Promise<boolean>((resolve) => {
    const onAbort = (): void => {
      clearTimeout(timer);
      resolve(false);
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve(true);
    }, ms);
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

/**
 * Creates a tRPC v11 router backed by a `SystemSampler`, exposing single-shot `snapshot`
 * queries and abort-safe streamed `stream` queries.
 */
export function createSystemTrpcRouter<
  Ctx extends object | undefined = Record<string, unknown>,
>(
  opts: CreateSystemTrpcRouterOptions<Ctx>,
) {
  const t = opts.trpc ?? createPelenTrpc<PelenTrpcContext<Ctx>>();
  const defaultIntervalMs = clampIntervalMs(opts.intervalMs);

  return t.router({
    snapshot: t.procedure.query(async ({ signal }): Promise<SystemSnapshot> => {
      return await opts.sampler.sample(signal);
    }),

    stream: t.procedure.input(StreamInputSchema).query(async function* ({ input, signal }) {
      const intervalMs = clampIntervalMs(input?.intervalMs ?? defaultIntervalMs);
      while (!signal?.aborted) {
        let snapshot: SystemSnapshot;
        try {
          snapshot = await opts.sampler.sample(signal);
        } catch (err) {
          if (signal?.aborted) {
            return;
          }
          throw err;
        }
        if (signal?.aborted) {
          return;
        }
        yield snapshot;
        const shouldContinue = await sleepAbortable(intervalMs, signal);
        if (!shouldContinue) {
          return;
        }
      }
    }),
  });
}

export type SystemTrpcRouter<Ctx extends object | undefined = Record<string, unknown>> =
  ReturnType<typeof createSystemTrpcRouter<Ctx>>;
