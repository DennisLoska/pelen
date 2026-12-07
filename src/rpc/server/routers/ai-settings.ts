import { TRPCError } from "@trpc/server";
import { AiSettingsError, type AiSettingsService } from "../../../chat/server/index.js";
import { AiModelOverrideSchema } from "../../schemas.js";
import {
  createPelenTrpc,
  resolveServiceContext,
  type PelenTrpcContext,
  type PelenTrpcInstance,
} from "../trpc.js";

export interface CreateAiSettingsTrpcRouterOptions<Ctx extends object | undefined = undefined> {
  service: AiSettingsService<Ctx>;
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
 * Creates a tRPC v11 router exposing `get`, `setOverride`, and `resetOverride` backed by
 * `AiSettingsService`, mapping service errors to safe `TRPCError` codes.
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

export type AiSettingsTrpcRouter<Ctx extends object | undefined = undefined> = ReturnType<
  typeof createAiSettingsTrpcRouter<Ctx>
>;
