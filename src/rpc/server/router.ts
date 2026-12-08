import type { AnyTRPCRouter, TRPCRouterRecord, inferRouterContext } from "@trpc/server";
import { createPelenTrpc, type PelenTrpcContext, type PelenTrpcInstance } from "./trpc.js";

export interface PelenRouterSubRouters {
  chat?: AnyTRPCRouter | TRPCRouterRecord;
  aiSettings?: AnyTRPCRouter | TRPCRouterRecord;
  system?: AnyTRPCRouter | TRPCRouterRecord;
  eval?: AnyTRPCRouter | TRPCRouterRecord;
}

type IsGenericRecord<T> = Record<string, unknown> extends T ? true : false;

type SubRouterContext<T> = T extends AnyTRPCRouter
  ? inferRouterContext<T> extends object
    ? inferRouterContext<T>
    : Record<string, unknown>
  : Record<string, unknown>;

type NarrowContext<A, B> = IsGenericRecord<A> extends true
  ? B
  : IsGenericRecord<B> extends true
    ? A
    : A & B;

type InferPelenContext<T extends PelenRouterSubRouters> = PelenTrpcContext<
  NarrowContext<
    NarrowContext<
      NarrowContext<SubRouterContext<T["chat"]>, SubRouterContext<T["aiSettings"]>>,
      SubRouterContext<T["system"]>
    >,
    SubRouterContext<T["eval"]>
  >
>;

type PresentSubRouters<T extends PelenRouterSubRouters> = {
  [K in keyof T as undefined extends T[K] ? never : K]: NonNullable<T[K]>;
};

/**
 * Composes optional `chat`, `aiSettings`, `system`, and `eval` tRPC v11 sub-routers into a single
 * root router carrying Pelen's sanitized error formatter and inferred request context.
 */
export function createPelenRouter<TRouters extends PelenRouterSubRouters>(
  routers: TRouters,
  trpc?: PelenTrpcInstance<InferPelenContext<TRouters>>,
) {
  const t = trpc ?? createPelenTrpc<InferPelenContext<TRouters>>();
  const record: Record<string, AnyTRPCRouter | TRPCRouterRecord> = {};

  if (routers.chat !== undefined) {
    record.chat = routers.chat;
  }
  if (routers.aiSettings !== undefined) {
    record.aiSettings = routers.aiSettings;
  }
  if (routers.system !== undefined) {
    record.system = routers.system;
  }
  if (routers.eval !== undefined) {
    record.eval = routers.eval;
  }

  return t.router(record as PresentSubRouters<TRouters>);
}
