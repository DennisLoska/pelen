import { TRPCError } from "@trpc/server";
import { AiSettingsError, type AiSettingsService } from "../../../chat/server/index.js";
import {
  AiCapabilityLadderWriteSchema,
  AiCapabilityModelsInputSchema,
  AiCapabilityModelsSchema,
  AiLadderWriteSchema,
  AiModelEnabledWriteSchema,
  AiModelOverrideSchema,
  AiProviderModelsInputSchema,
  AiProviderModelsSchema,
  AiSettingsSnapshotSchema,
  AiVoiceOverrideWriteSchema,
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
const MODELS_NOT_AVAILABLE_MESSAGE = "AI Settings model management is unavailable.";
const CAPABILITIES_NOT_AVAILABLE_MESSAGE = "AI Settings capability ladder editing is unavailable.";
const VOICE_NOT_AVAILABLE_MESSAGE = "AI Settings voice override editing is unavailable.";

function requireLadderService<Ctx>(service: AiSettingsService<Ctx>) {
  if (service.ladder === undefined) {
    throw new TRPCError({ code: "NOT_FOUND", message: LADDER_NOT_ENABLED_MESSAGE });
  }
  return service.ladder;
}

function requireModelsService<Ctx>(service: AiSettingsService<Ctx>, write = false) {
  if (service.models === undefined || (write && !service.models.editable)) {
    throw new TRPCError({ code: "NOT_FOUND", message: MODELS_NOT_AVAILABLE_MESSAGE });
  }
  return service.models;
}

function requireVoiceService<Ctx>(service: AiSettingsService<Ctx>) {
  if (service.voice === undefined || !service.voice.editable) {
    throw new TRPCError({ code: "NOT_FOUND", message: VOICE_NOT_AVAILABLE_MESSAGE });
  }
  return service.voice;
}

function requireCapabilitiesService<Ctx>(service: AiSettingsService<Ctx>) {
  if (service.capabilities === undefined) {
    throw new TRPCError({ code: "NOT_FOUND", message: CAPABILITIES_NOT_AVAILABLE_MESSAGE });
  }
  return service.capabilities;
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
      err.message === "setOverride callback is not configured." ||
      // Handles custom AiSettingsService implementations that advertise voice.editable = true
      // yet throw the read-only callback error at execution time.
      err.message === "setVoiceOverride callback is not configured."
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
 * Creates an AI Settings RPC Router exposing `get`, `setOverride`, `resetOverride`, the nested
 * `ladder` sub-router (`save`, `models` and `refreshModels`), the nested `models` sub-router
 * (`list`, `refresh` and `setEnabled`), the nested `voice` sub-router (`setOverride` and
 * `resetOverride`), and the nested `capabilities` sub-router (`save`, `models` and `refreshModels`)
 * for the embedding, image and transcription ladders.
 *
 * @typeParam Ctx - AI Settings Service context type.
 * @param opts - AI Settings Service and optional shared root instance.
 * @returns The AI Settings RPC Router, to mount as `aiSettings` in {@link createPelenRouter}.
 * @remarks Server-only. Requires the Optional Peers `@trpc/server` and `zod`. `setOverride` input
 * is validated with {@link AiModelOverrideSchema}, `ladder.save` with {@link AiLadderWriteSchema},
 * `ladder.models` / `ladder.refreshModels` / `models.list` / `models.refresh` with
 * {@link AiProviderModelsInputSchema}, `models.setEnabled` with {@link AiModelEnabledWriteSchema},
 * `voice.setOverride` with {@link AiVoiceOverrideWriteSchema}, `capabilities.save` with
 * {@link AiCapabilityLadderWriteSchema}, and `capabilities.models` / `capabilities.refreshModels`
 * with {@link AiCapabilityModelsInputSchema}. When Ladder editing is not
 * enabled on the service, every `ladder.*` procedure fails with `NOT_FOUND`. When model management
 * is unavailable on the service, every `models.*` procedure fails with `NOT_FOUND`, and
 * `models.setEnabled` also fails with `NOT_FOUND` when Disabled Models are read-only. When voice
 * override editing is unavailable or read-only on the service, `voice.setOverride` and
 * `voice.resetOverride` fail with `NOT_FOUND`. A capability without a Ladder Store fails every
 * `capabilities.*` procedure with `NOT_FOUND`. Service errors fail the procedure with a safe tRPC
 * error: an {@link AiSettingsError} becomes `CONFLICT` (`conflict` and `model_in_use`),
 * `SERVICE_UNAVAILABLE` (`unavailable`) or `BAD_REQUEST` (`model_disabled`, validation and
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
      .mutation(async ({ ctx, input, signal }) => {
        try {
          return await opts.service.setOverride(resolveServiceContext<Ctx>(ctx), input, signal);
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

    models: t.router({
      list: t.procedure
        .input(AiProviderModelsInputSchema)
        .output(AiProviderModelsSchema)
        .query(async ({ ctx, input, signal }) => {
          try {
            const models = requireModelsService(opts.service);
            return await models.list(resolveServiceContext<Ctx>(ctx), input.provider, {
              signal,
            });
          } catch (err) {
            throw mapAiSettingsError(err);
          }
        }),

      refresh: t.procedure
        .input(AiProviderModelsInputSchema)
        .output(AiProviderModelsSchema)
        .mutation(async ({ ctx, input, signal }) => {
          try {
            const models = requireModelsService(opts.service);
            return await models.list(resolveServiceContext<Ctx>(ctx), input.provider, {
              refresh: true,
              signal,
            });
          } catch (err) {
            throw mapAiSettingsError(err);
          }
        }),

      setEnabled: t.procedure
        .input(AiModelEnabledWriteSchema)
        .output(AiSettingsSnapshotSchema)
        .mutation(async ({ ctx, input, signal }) => {
          try {
            const models = requireModelsService(opts.service, true);
            return await models.setEnabled(resolveServiceContext<Ctx>(ctx), input, signal);
          } catch (err) {
            throw mapAiSettingsError(err);
          }
        }),
    }),

    voice: t.router({
      setOverride: t.procedure
        .input(AiVoiceOverrideWriteSchema)
        .output(AiSettingsSnapshotSchema)
        .mutation(async ({ ctx, input, signal }) => {
          try {
            const voice = requireVoiceService(opts.service);
            return await voice.setOverride(resolveServiceContext<Ctx>(ctx), input, signal);
          } catch (err) {
            throw mapAiSettingsError(err);
          }
        }),

      resetOverride: t.procedure
        .output(AiSettingsSnapshotSchema)
        .mutation(async ({ ctx }) => {
          try {
            const voice = requireVoiceService(opts.service);
            return await voice.resetOverride(resolveServiceContext<Ctx>(ctx));
          } catch (err) {
            throw mapAiSettingsError(err);
          }
        }),
    }),

    capabilities: t.router({
      save: t.procedure
        .input(AiCapabilityLadderWriteSchema)
        .output(AiSettingsSnapshotSchema)
        .mutation(async ({ ctx, input, signal }) => {
          try {
            const capabilities = requireCapabilitiesService(opts.service);
            return await capabilities.save(resolveServiceContext<Ctx>(ctx), input, signal);
          } catch (err) {
            throw mapAiSettingsError(err);
          }
        }),

      models: t.procedure
        .input(AiCapabilityModelsInputSchema)
        .output(AiCapabilityModelsSchema)
        .query(async ({ ctx, input, signal }) => {
          try {
            const capabilities = requireCapabilitiesService(opts.service);
            return await capabilities.models(resolveServiceContext<Ctx>(ctx), input.capability, input.provider, {
              signal,
            });
          } catch (err) {
            throw mapAiSettingsError(err);
          }
        }),

      refreshModels: t.procedure
        .input(AiCapabilityModelsInputSchema)
        .output(AiCapabilityModelsSchema)
        .mutation(async ({ ctx, input, signal }) => {
          try {
            const capabilities = requireCapabilitiesService(opts.service);
            return await capabilities.models(resolveServiceContext<Ctx>(ctx), input.capability, input.provider, {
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
