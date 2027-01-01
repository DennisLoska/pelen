import type { AiCapability, AiLadderWrite, AiRoute } from "../protocol.js";

type MaybePromise<T> = T | Promise<T>;

/** Persisted ladder of one AI Capability and its concurrency token. */
export interface StoredAiLadder {
  /** Opaque token that changes on every accepted write. */
  revision: string;
  /** Ordered steps, or `null` to use the deployment ladder. */
  routes: readonly AiRoute[] | null;
}

/** Outcome of a conditional ladder write. */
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
 * Persistence seam for everything a principal can change in AI settings.
 *
 * @typeParam Ctx - Request context identifying the principal.
 */
export interface AiSettingsStore<Ctx = undefined> {
  /** Reads the principal's ladder for one capability, including the revision used for the next write. */
  readLadder(ctx: Ctx, capability: AiCapability): MaybePromise<StoredAiLadder>;
  /** Atomically writes one ladder and advances its revision if the supplied revision still matches. */
  saveLadder(ctx: Ctx, write: AiLadderWrite): MaybePromise<AiLadderWriteResult>;
  /** Lists the principal's Disabled Models. */
  listDisabledModels(ctx: Ctx): MaybePromise<readonly AiRoute[]>;
  /** Disables or re-enables one model; repeating a call has no further effect. */
  setModelDisabled(ctx: Ctx, route: AiRoute, disabled: boolean): MaybePromise<void>;
}

function copyLadder({ revision, routes }: StoredAiLadder): StoredAiLadder {
  return { revision, routes: routes?.map(({ provider, model }) => ({ provider, model })) ?? null };
}

/**
 * Creates a single-tenant AI Settings Store held in memory.
 *
 * @typeParam Ctx - Request context accepted by the store.
 * @returns A store in which every ladder is at revision `"0"` with no saved steps and every model is enabled.
 * @remarks Every context shares the same state, which is lost on restart. Multi-tenant
 * applications should supply a custom {@link AiSettingsStore} keyed by the principal in `ctx`.
 * @example
 * ```ts
 * import { memoryAiSettingsStore } from "@pelen/kit/chat/server";
 *
 * const store = memoryAiSettingsStore();
 * const { revision } = await store.readLadder(undefined, "chat");
 * await store.saveLadder(undefined, {
 *   capability: "chat",
 *   expectedRevision: revision,
 *   routes: [{ provider: "openai", model: "gpt-6-luna" }],
 * });
 * ```
 */
export function memoryAiSettingsStore<Ctx = undefined>(): AiSettingsStore<Ctx> {
  const ladders = new Map<AiCapability, StoredAiLadder>();
  const disabledModels = new Map<string, AiRoute>();
  const read = (capability: AiCapability): StoredAiLadder =>
    copyLadder(ladders.get(capability) ?? { revision: "0", routes: null });

  return {
    readLadder: (_ctx, capability) => read(capability),
    saveLadder(_ctx, { capability, expectedRevision, routes }) {
      const { revision } = read(capability);
      if (expectedRevision !== revision) return { ok: false };
      ladders.set(capability, copyLadder({ revision: String(BigInt(revision) + 1n), routes }));
      return { ok: true, value: read(capability) };
    },
    listDisabledModels: () => [...disabledModels.values()].map((route) => ({ ...route })),
    setModelDisabled(_ctx, { provider, model }, disabled) {
      const key = `${provider}\0${model}`;
      if (disabled) disabledModels.set(key, { provider, model });
      else disabledModels.delete(key);
    },
  };
}
