import { TRPCError } from "@trpc/server";
import { AiSettingsError, type AiSettingsService } from "../../../chat/server/index.js";
import { AiModelOverrideSchema } from "../../schemas.js";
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

function mapAiSettingsError(err: unknown): TRPCError {
  if (err instanceof TRPCError) {
    return err;
  }
  if (err instanceof AiSettingsError) {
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
 * Creates an AI Settings RPC Router exposing `get`, `setOverride` and `resetOverride`, each
 * resolving to the {@link AiSettingsSnapshot}.
 *
 * @typeParam Ctx - AI Settings Service context type.
 * @param opts - AI Settings Service and optional shared root instance.
 * @returns The AI Settings RPC Router, to mount as `aiSettings` in {@link createPelenRouter}.
 * @remarks Server-only. Requires the Optional Peers `@trpc/server` and `zod`. `setOverride` input
 * is validated with {@link AiModelOverrideSchema}. Service errors fail the procedure with a safe
 * tRPC error: an {@link AiSettingsError} or invalid request becomes `BAD_REQUEST`, an unavailable
 * service `SERVICE_UNAVAILABLE`, read-only overrides `FORBIDDEN`, anything else
 * `INTERNAL_SERVER_ERROR`.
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
