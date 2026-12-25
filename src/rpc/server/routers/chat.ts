import { TRPCError } from "@trpc/server";
import { z } from "zod";
import { normalizeChatSessionTitle } from "../../../chat/index.js";
import { ChatEngineError, type ChatEngine } from "../../../chat/server/index.js";
import { ChatRequestSchema } from "../../schemas.js";
import {
  createPelenTrpc,
  resolveServiceContext,
  type PelenTrpcContext,
  type PelenTrpcInstance,
} from "../trpc.js";

/**
 * Options for {@link createChatTrpcRouter}.
 *
 * @typeParam Ctx - Chat Engine context type, or `undefined` for a context-free engine.
 */
export interface CreateChatTrpcRouterOptions<Ctx extends object | undefined = undefined> {
  /** Chat Engine serving the procedures. */
  engine: ChatEngine<Ctx>;
  /**
   * Shared root instance from {@link createPelenTrpc}.
   * @default undefined — a new instance is created.
   */
  trpc?: PelenTrpcInstance<PelenTrpcContext<Ctx>>;
}

const SessionIdInputSchema = z.object({
  id: z.string().min(1).max(200),
});

const RenameSessionInputSchema = SessionIdInputSchema.extend({
  title: z
    .string()
    .refine((value) => normalizeChatSessionTitle(value) !== null, "Title must be 1-200 characters"),
});

function mapChatEngineError(err: ChatEngineError): TRPCError {
  if (err.code === "superseded") {
    return new TRPCError({ code: "PRECONDITION_FAILED", message: err.safeError.message });
  }
  switch (err.status) {
    case 400:
      return new TRPCError({ code: "BAD_REQUEST", message: err.safeError.message });
    case 404:
      return new TRPCError({ code: "NOT_FOUND", message: err.safeError.message });
    case 409:
      return new TRPCError({ code: "CONFLICT", message: err.safeError.message });
    case 501:
      return new TRPCError({ code: "NOT_IMPLEMENTED", message: err.safeError.message });
    default:
      return new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "Internal server error." });
  }
}

/**
 * Creates a Chat RPC Router backed by a Chat Engine.
 *
 * Procedures: `send` (streaming mutation yielding Chat Events, read over `httpBatchStreamLink`),
 * `listSessions`, `getSession({ id })`, `deleteSession({ id })` (which resolves to `{ deleted }`),
 * and `renameSession({ id, title })` (which resolves to `{ renamed }`).
 *
 * Binary attachment uploads, retrieval and deletion stay on the authenticated Fetch attachment
 * routes (`createChatAttachmentsHandler` from `@pelen/kit/chat/server`, or `chatFeature` in
 * `@pelen/kit/server`) rather than tRPC procedures. Share one Chat Engine instance between those
 * Fetch attachment routes and `createChatTrpcRouter` so `send` accepts metadata-only Chat
 * Attachment References (`ChatAttachmentRef`) and hydrates their bytes inside the engine.
 *
 * @typeParam Ctx - Chat Engine context type.
 * @param opts - Chat Engine and optional shared root instance.
 * @returns The Chat RPC Router, to mount as `chat` in {@link createPelenRouter}.
 * @remarks Server-only. Requires the Optional Peers `@trpc/server` and `zod`. Input is validated
 * with {@link ChatRequestSchema}. A {@link ChatEngineError} thrown by `send` or `renameSession`
 * fails the procedure with a tRPC error: `superseded` becomes `PRECONDITION_FAILED`, statuses 400,
 * 404, 409 and 501 become `BAD_REQUEST`, `NOT_FOUND`, `CONFLICT` and `NOT_IMPLEMENTED`, anything
 * else `INTERNAL_SERVER_ERROR`. The engine receives the request context, or `undefined` when the
 * RPC Fetch Handler has no `createContext`.
 * @example
 * ```ts
 * import { anthropic, pelen } from "@pelen/kit/ai";
 * import { createChatEngine } from "@pelen/kit/chat/server";
 * import { createChatTrpcRouter, createPelenRouter } from "@pelen/kit/rpc/server";
 *
 * const engine = createChatEngine({
 *   router: pelen().use(anthropic({ defaultModel: "claude-sonnet-5-5" })).build(),
 *   system: "You are a concise assistant.",
 * });
 *
 * export const appRouter = createPelenRouter({ chat: createChatTrpcRouter({ engine }) });
 * ```
 * @example Sharing a Chat Engine with authenticated Fetch attachment routes
 * ```ts
 * import { anthropic, pelen } from "@pelen/kit/ai";
 * import {
 *   createChatAttachmentsHandler,
 *   createChatEngine,
 *   memoryAttachmentStore,
 *   memorySessionStore,
 * } from "@pelen/kit/chat/server";
 * import { createChatTrpcRouter, createPelenRouter } from "@pelen/kit/rpc/server";
 *
 * interface UserCtx {
 *   userId: string;
 * }
 * declare function authorize(request: Request): Promise<UserCtx | null>;
 *
 * const engine = createChatEngine<UserCtx>({
 *   router: pelen().use(anthropic({ defaultModel: "claude-sonnet-5-5" })).build(),
 *   store: memorySessionStore({ principal: (ctx) => ctx.userId }),
 *   attachments: {
 *     principal: (ctx) => ctx.userId,
 *     store: memoryAttachmentStore(),
 *   },
 * });
 *
 * export const appRouter = createPelenRouter({ chat: createChatTrpcRouter({ engine }) });
 * export const attachments = createChatAttachmentsHandler({ engine, authorize });
 * ```
 */
export function createChatTrpcRouter<Ctx extends object | undefined = undefined>(
  opts: CreateChatTrpcRouterOptions<Ctx>,
) {
  const t = opts.trpc ?? createPelenTrpc<PelenTrpcContext<Ctx>>();

  return t.router({
    send: t.procedure.input(ChatRequestSchema).mutation(async function* ({ ctx, input, signal }) {
      try {
        for await (const event of opts.engine.streamTurn(
          resolveServiceContext<Ctx>(ctx),
          input,
          signal,
        )) {
          yield event;
        }
      } catch (err) {
        if (err instanceof ChatEngineError) {
          throw mapChatEngineError(err);
        }
        throw err;
      }
    }),

    listSessions: t.procedure.query(async ({ ctx }) => {
      return await opts.engine.listSessions(resolveServiceContext<Ctx>(ctx));
    }),

    getSession: t.procedure.input(SessionIdInputSchema).query(async ({ ctx, input }) => {
      return await opts.engine.getSession(resolveServiceContext<Ctx>(ctx), input.id);
    }),

    deleteSession: t.procedure.input(SessionIdInputSchema).mutation(async ({ ctx, input }) => {
      const deleted = await opts.engine.deleteSession(resolveServiceContext<Ctx>(ctx), input.id);
      return { deleted };
    }),

    renameSession: t.procedure.input(RenameSessionInputSchema).mutation(async ({ ctx, input }) => {
      try {
        const renamed = await opts.engine.renameSession(
          resolveServiceContext<Ctx>(ctx),
          input.id,
          input.title,
        );
        return { renamed };
      } catch (err) {
        if (err instanceof ChatEngineError) {
          throw mapChatEngineError(err);
        }
        throw err;
      }
    }),
  });
}

/**
 * Chat RPC Router returned by {@link createChatTrpcRouter}.
 *
 * @typeParam Ctx - Chat Engine context type.
 */
export type ChatTrpcRouter<Ctx extends object | undefined = undefined> = ReturnType<
  typeof createChatTrpcRouter<Ctx>
>;
