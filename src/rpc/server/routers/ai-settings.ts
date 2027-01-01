import { TRPCError } from "@trpc/server";
import { AiSettingsError, type AiSettingsService } from "../../../chat/server/index.js";
import {
  AiLadderWriteSchema,
  AiModelEnabledWriteSchema,
  AiModelsQuerySchema,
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

function mapAiSettingsError(err: unknown): TRPCError {
  if (err instanceof TRPCError) {
    return err;
  }
  if (err instanceof AiSettingsError) {
    if (err.code === "conflict" || err.code === "model_in_use") {
      return new TRPCError({ code: "CONFLICT", message: err.message });
    }
    if (err.code === "unavailable") {
      return new TRPCError({
        code: "SERVICE_UNAVAILABLE",
        message: err.message,
        ...(err.cause !== undefined ? { cause: err.cause } : {}),
      });
    }
    return new TRPCError({ code: err.status === 404 ? "NOT_FOUND" : "BAD_REQUEST", message: err.message });
  }
  return new TRPCError({
    code: "INTERNAL_SERVER_ERROR",
    message: "Internal server error.",
    cause: err,
  });
}

/**
 * Creates an AI Settings RPC Router exposing `get`, `saveLadder`, `models` and `setModelEnabled`.
 *
 * @typeParam Ctx - AI Settings Service context type.
 * @param opts - AI Settings Service and optional shared root instance.
 * @returns The AI Settings RPC Router, to mount as `aiSettings` in {@link createPelenRouter}.
 * @remarks Server-only. Requires the Optional Peers `@trpc/server` and `zod`. Inputs are validated
 * with {@link AiLadderWriteSchema}, {@link AiModelsQuerySchema} and {@link AiModelEnabledWriteSchema}.
 * Service errors fail the procedure with a safe tRPC error: an {@link AiSettingsError} becomes
 * `CONFLICT` (`conflict` and `model_in_use`), `SERVICE_UNAVAILABLE` (`unavailable`), `NOT_FOUND` (a
 * capability that is not exposed) or `BAD_REQUEST` (everything else), and any other error
 * `INTERNAL_SERVER_ERROR`.
 * @example
 * ```ts
 * import { anthropic, pelen } from "@pelen/kit/ai";
 * import { createAiSettingsService } from "@pelen/kit/chat/server";
 * import { createAiSettingsTrpcRouter } from "@pelen/kit/rpc/server";
 *
 * const service = createAiSettingsService({
 *   router: pelen().use(anthropic({ defaultModel: "claude-sonnet-5-5" })).build(),
 * });
 *
 * export const aiSettingsRouter = createAiSettingsTrpcRouter({ service });
 * ```
 */
export function createAiSettingsTrpcRouter<Ctx extends object | undefined = undefined>(
  opts: CreateAiSettingsTrpcRouterOptions<Ctx>,
) {
  const { service } = opts;
  const t = opts.trpc ?? createPelenTrpc<PelenTrpcContext<Ctx>>();

  async function run<T>(call: () => Promise<T>): Promise<T> {
    try {
      return await call();
    } catch (err) {
      throw mapAiSettingsError(err);
    }
  }

  return t.router({
    get: t.procedure
      .output(AiSettingsSnapshotSchema)
      .query(({ ctx, signal }) => run(() => service.get(resolveServiceContext<Ctx>(ctx), signal))),

    saveLadder: t.procedure
      .input(AiLadderWriteSchema)
      .output(AiSettingsSnapshotSchema)
      .mutation(({ ctx, input, signal }) => run(() => service.saveLadder(resolveServiceContext<Ctx>(ctx), input, signal))),

    // A mutation, because a refresh calls the provider and the Origin Guard lets every GET pass.
    models: t.procedure
      .input(AiModelsQuerySchema)
      .output(AiProviderModelsSchema)
      .mutation(({ ctx, input, signal }) => run(() => service.models(resolveServiceContext<Ctx>(ctx), input, signal))),

    setModelEnabled: t.procedure
      .input(AiModelEnabledWriteSchema)
      .output(AiSettingsSnapshotSchema)
      .mutation(({ ctx, input, signal }) => run(() => service.setModelEnabled(resolveServiceContext<Ctx>(ctx), input, signal))),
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
