import type { AiModelOverride } from "../protocol.js";

type MaybePromise<T> = T | Promise<T>;

/**
 * Persistence seam for a principal's Disabled Models.
 *
 * @typeParam Ctx - Request context identifying the principal.
 */
export interface AiDisabledModelStore<Ctx = undefined> {
  /** Lists the principal's Disabled Models. */
  list(ctx: Ctx): MaybePromise<readonly AiModelOverride[]>;
  /** Disables or re-enables one model; repeating a call has no further effect. */
  setDisabled(ctx: Ctx, model: AiModelOverride, disabled: boolean): MaybePromise<void>;
}

/**
 * Creates a single-tenant Disabled Model Store held in memory.
 *
 * @typeParam Ctx - Request context accepted by the store.
 * @returns A store that starts with every model enabled.
 * @remarks Every context shares the same state, which is lost on restart. Multi-tenant
 * applications should supply a custom {@link AiDisabledModelStore} keyed by the principal in `ctx`.
 * @example
 * ```ts
 * import { memoryDisabledModelStore } from "@pelen/kit/chat/server";
 *
 * const store = memoryDisabledModelStore();
 * await store.setDisabled(undefined, { provider: "openai", model: "gpt-6-luna" }, true);
 * ```
 */
export function memoryDisabledModelStore<Ctx = undefined>(): AiDisabledModelStore<Ctx> {
  const models = new Map<string, AiModelOverride>();
  return {
    list: () => [...models.values()].map((model) => ({ ...model })),
    setDisabled(_ctx, { provider, model }, disabled) {
      const key = `${provider}\0${model}`;
      if (disabled) models.set(key, { provider, model });
      else models.delete(key);
    },
  };
}
