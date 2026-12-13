import type { AiLadderWrite, AiModelOverride } from "../protocol.js";

type MaybePromise<T> = T | Promise<T>;

/** Persisted Ladder Override and its concurrency token. */
export interface StoredAiLadder {
  /** Opaque token that changes on every accepted write. */
  revision: string;
  /** Ordered Routes, or `null` to use the deployment Ladder. */
  routes: readonly AiModelOverride[] | null;
}

/** Outcome of a conditional Ladder Override write. */
export type AiLadderWriteResult =
  | {
    /** Whether the write was accepted. */
    ok: true;
    /** State committed by this write. */
    value: StoredAiLadder;
  }
  | {
    /** Whether the write was accepted. */
    ok: false;
  };

/**
 * Persistence seam for a principal's Ladder Override.
 *
 * @typeParam Ctx - Request context identifying the principal.
 */
export interface AiLadderStore<Ctx = undefined> {
  /** Reads the principal's current state, including the revision used for the next write. */
  read(ctx: Ctx): MaybePromise<StoredAiLadder>;
  /** Atomically writes Routes and advances the revision if the supplied revision still matches. */
  compareAndSet(ctx: Ctx, input: AiLadderWrite): MaybePromise<AiLadderWriteResult>;
}

function copyRoutes(routes: StoredAiLadder["routes"]): StoredAiLadder["routes"] {
  return routes?.map(({ provider, model }) => ({ provider, model })) ?? null;
}

/**
 * Creates a single-tenant Ladder Override store held in memory.
 *
 * @typeParam Ctx - Request context accepted by the store.
 * @returns A store initially at revision `"0"` with no Ladder Override.
 * @remarks Every context shares the same state, which is lost on restart. Multi-tenant
 * applications should supply a custom {@link AiLadderStore} keyed by the principal in `ctx`.
 * @example
 * ```ts
 * import { memoryLadderStore } from "@pelen/kit/chat/server";
 *
 * const store = memoryLadderStore();
 * const current = await store.read(undefined);
 * await store.compareAndSet(undefined, { expectedRevision: current.revision, routes: null });
 * ```
 */
export function memoryLadderStore<Ctx = undefined>(): AiLadderStore<Ctx> {
  let revision = 0n;
  let routes: StoredAiLadder["routes"] = null;
  const read = (): StoredAiLadder => ({ revision: String(revision), routes: copyRoutes(routes) });

  return {
    read,
    compareAndSet(_ctx, input) {
      if (input.expectedRevision !== String(revision)) return { ok: false };
      routes = copyRoutes(input.routes);
      revision += 1n;
      return { ok: true, value: read() };
    },
  };
}
