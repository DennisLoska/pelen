import { TRPCError } from "@trpc/server";
import { AiSettingsError, type AiSettingsService } from "../../../chat/server/index.js";
import {
  AiLadderWriteSchema,
  AiModelOverrideSchema,
  AiProviderModelsInputSchema,
  AiProviderModelsSchema,
  AiSettingsSnapshotSchema,
} from "../../schemas.js";
import {
  createPelenTrpc,
  resolveServiceContext,
  type PelenTrpcContext,
  type PelenTrpcInstance,
} from "../trpc.js";

/**
 * Options for {@link createAiSettingsTrpcRouter}.
 *
 * @typeParam Ctx - AI Settings Service context type, or `undefined` for a context-free service.
 */
export interface CreateAiSettingsTrpcRouterOptions<Ctx extends object | undefined = undefined> {
  /** AI Settings Service serving the procedures. */
  service: AiSettingsService<Ctx>;
  /**
   * Shared root instance from {@link createPelenTrpc}.
   * @default undefined — a new instance is created.
   */
  trpc?: PelenTrpcInstance<PelenTrpcContext<Ctx>>;
}

const LADDER_NOT_ENABLED_MESSAGE = "Fallback ladder settings are not enabled.";

function requireLadderService<Ctx>(service: AiSettingsService<Ctx>) {
  if (service.ladder === undefined) {
    throw new TRPCError({ code: "NOT_FOUND", message: LADDER_NOT_ENABLED_MESSAGE });
  }
  return service.ladder;
}

function mapAiSettingsError(err: unknown): TRPCError {
  if (err instanceof TRPCError) {
    return err;
  }
  if (err instanceof AiSettingsError) {
    if (err.code === "conflict") {
      return new TRPCError({ code: "CONFLICT", message: err.message });
    }
    if (err.code === "unavailable") {
      return new TRPCError({
        code: "SERVICE_UNAVAILABLE",
        message: err.message,
        ...(err.cause !== undefined ? { cause: err.cause } : {}),
      });
    }
    return new TRPCError({ code: "BAD_REQUEST", message: err.message });
  }
  if (err instanceof Error) {
    if (err.name === "AiSettingsValidationError") {
      return new TRPCError({ code: "BAD_REQUEST", message: "Invalid AI settings request." });
    }
    if (err.name === "AiSettingsUnavailableError") {
      return new TRPCError({
        code: "SERVICE_UNAVAILABLE",
        message: "AI settings service is temporarily unavailable.",
      });
    }
    if (
      err.name === "AiSettingsReadOnlyError" ||
      err.message === "setOverride callback is not configured."
    ) {
      return new TRPCError({
        code: "FORBIDDEN",
        message: "AI settings overrides are read-only.",
      });
    }
  }
  return new TRPCError({
    code: "INTERNAL_SERVER_ERROR",
    message: "Internal server error.",
    cause: err,
  });
}

/**
 * Creates an AI Settings RPC Router exposing `get`, `setOverride`, `resetOverride`, and the nested
 * `ladder` sub-router (`save`, `models` and `refreshModels`).
 *
 * @typeParam Ctx - AI Settings Service context type.
 * @param opts - AI Settings Service and optional shared root instance.
 * @returns The AI Settings RPC Router, to mount as `aiSettings` in {@link createPelenRouter}.
 * @remarks Server-only. Requires the Optional Peers `@trpc/server` and `zod`. `setOverride` input
 * is validated with {@link AiModelOverrideSchema}, `ladder.save` with {@link AiLadderWriteSchema},
 * and `ladder.models` / `ladder.refreshModels` with {@link AiProviderModelsInputSchema}. When
 * Ladder editing is not enabled on the service, every `ladder.*` procedure fails with `NOT_FOUND`.
 * Service errors fail the procedure with a safe tRPC error: an {@link AiSettingsError} becomes
 * `CONFLICT` (`conflict`), `SERVICE_UNAVAILABLE` (`unavailable`) or `BAD_REQUEST` (validation and
 * unknown models), an unavailable service `SERVICE_UNAVAILABLE`, read-only overrides `FORBIDDEN`,
 * and anything else `INTERNAL_SERVER_ERROR`.
 * @example
 * ```ts
 * import { anthropic, pelen } from "@pelen/kit/ai";
 * import type { AiModelOverride } from "@pelen/kit/chat";
 * import { createAiSettingsService } from "@pelen/kit/chat/server";
 * import { createAiSettingsTrpcRouter } from "@pelen/kit/rpc/server";
 *
 * let saved: AiModelOverride | null = null;
 * const service = createAiSettingsService({
 *   router: pelen().use(anthropic({ defaultModel: "claude-sonnet-5-5" })).build(),
 *   getOverride: () => saved,
 *   setOverride: (_ctx, override) => {
 *     saved = override;
 *   },
 * });
 *
 * export const aiSettingsRouter = createAiSettingsTrpcRouter({ service });
 * ```
 */
export function createAiSettingsTrpcRouter<Ctx extends object | undefined = undefined>(
  opts: CreateAiSettingsTrpcRouterOptions<Ctx>,
) {
  const t = opts.trpc ?? createPelenTrpc<PelenTrpcContext<Ctx>>();

  return t.router({
    get: t.procedure.query(async ({ ctx }) => {
      try {
        return await opts.service.get(resolveServiceContext<Ctx>(ctx));
      } catch (err) {
        throw mapAiSettingsError(err);
      }
    }),

    setOverride: t.procedure
      .input(AiModelOverrideSchema)
      .mutation(async ({ ctx, input }) => {
        try {
          return await opts.service.setOverride(resolveServiceContext<Ctx>(ctx), input);
        } catch (err) {
          throw mapAiSettingsError(err);
        }
      }),

    resetOverride: t.procedure.mutation(async ({ ctx }) => {
      try {
        return await opts.service.resetOverride(resolveServiceContext<Ctx>(ctx));
      } catch (err) {
        throw mapAiSettingsError(err);
      }
    }),

    ladder: t.router({
      save: t.procedure
        .input(AiLadderWriteSchema)
        .output(AiSettingsSnapshotSchema)
        .mutation(async ({ ctx, input, signal }) => {
          try {
            const ladder = requireLadderService(opts.service);
            return await ladder.save(resolveServiceContext<Ctx>(ctx), input, signal);
          } catch (err) {
            throw mapAiSettingsError(err);
          }
        }),

      models: t.procedure
        .input(AiProviderModelsInputSchema)
        .output(AiProviderModelsSchema)
        .query(async ({ ctx, input, signal }) => {
          try {
            const ladder = requireLadderService(opts.service);
            return await ladder.models(resolveServiceContext<Ctx>(ctx), input.provider, {
              signal,
            });
          } catch (err) {
            throw mapAiSettingsError(err);
          }
        }),

      refreshModels: t.procedure
        .input(AiProviderModelsInputSchema)
        .output(AiProviderModelsSchema)
        .mutation(async ({ ctx, input, signal }) => {
          try {
            const ladder = requireLadderService(opts.service);
            return await ladder.models(resolveServiceContext<Ctx>(ctx), input.provider, {
              refresh: true,
              signal,
            });
          } catch (err) {
            throw mapAiSettingsError(err);
          }
        }),
    }),
  });
}

/**
 * AI Settings RPC Router returned by {@link createAiSettingsTrpcRouter}.
 *
 * @typeParam Ctx - AI Settings Service context type.
 */
export type AiSettingsTrpcRouter<Ctx extends object | undefined = undefined> = ReturnType<
  typeof createAiSettingsTrpcRouter<Ctx>
>;
