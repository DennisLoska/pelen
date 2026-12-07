import type { AnyTRPCRouter, inferRouterInputs, inferRouterOutputs } from "@trpc/server";
import type { AiModelOverride, AiSettingsSnapshot, ChatRequest } from "../chat/index.js";
import type { SystemSnapshot } from "../system/index.js";

export type { inferRouterInputs, inferRouterOutputs };

/**
 * Type-only alias for any tRPC router composed via `createPelenRouter` (or extended with
 * application-specific procedures). Keeps `pelen/rpc` free of runtime `@trpc/server` imports.
 */
export type PelenRouter = AnyTRPCRouter;

export interface TrpcCallOptions {
  signal?: AbortSignal;
}

export interface ChatTrpcClientLike {
  chat: {
    send: {
      mutate(input: ChatRequest, opts?: TrpcCallOptions): Promise<AsyncIterable<unknown>>;
    };
  };
}

export interface AiSettingsTrpcClientLike {
  aiSettings: {
    get: {
      query(input?: void, opts?: TrpcCallOptions): Promise<AiSettingsSnapshot>;
    };
    setOverride: {
      mutate(input: AiModelOverride, opts?: TrpcCallOptions): Promise<AiSettingsSnapshot>;
    };
    resetOverride: {
      mutate(input?: void, opts?: TrpcCallOptions): Promise<AiSettingsSnapshot>;
    };
  };
}

export interface SystemTelemetryTrpcClientLike {
  system: {
    snapshot: {
      query(input?: void, opts?: TrpcCallOptions): Promise<SystemSnapshot>;
    };
    stream?: {
      query(
        input?: { intervalMs?: number },
        opts?: TrpcCallOptions,
      ): Promise<AsyncIterable<SystemSnapshot>>;
    };
  };
}

/**
 * Structurally compatible with `pelen/ai`'s `StructuredSchema<T>` without importing `pelen/ai`
 * into the isomorphic `pelen/rpc` Entry Point.
 */
export interface ZodStructuredSchema<T> {
  readonly name: string;
  readonly jsonSchema: Record<string, unknown>;
  validate(raw: unknown): T;
}
