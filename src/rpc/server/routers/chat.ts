import { TRPCError } from "@trpc/server";
import { z } from "zod";
import { ChatEngineError, type ChatEngine } from "../../../chat/server/index.js";
import { ChatRequestSchema } from "../../schemas.js";
import { createPelenTrpc, type PelenTrpcContext, type PelenTrpcInstance } from "../trpc.js";

export interface CreateChatTrpcRouterOptions<Ctx = undefined> {
  engine: ChatEngine<Ctx>;
  trpc?: PelenTrpcInstance<PelenTrpcContext<Ctx>>;
}

const SessionIdInputSchema = z.object({
  id: z.string().min(1).max(200),
});

function mapChatEngineError(err: ChatEngineError): TRPCError {
  switch (err.status) {
    case 400:
      return new TRPCError({ code: "BAD_REQUEST", message: err.safeError.message });
    case 404:
      return new TRPCError({ code: "NOT_FOUND", message: err.safeError.message });
    case 409:
      return new TRPCError({ code: "CONFLICT", message: err.safeError.message });
    default:
      return new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "Internal server error." });
  }
}

/**
 * Creates a tRPC v11 router backed by a `ChatEngine` with streamed `send` mutations over
 * `httpBatchStreamLink` and session CRUD (`listSessions`, `getSession`, `deleteSession`).
 */
export function createChatTrpcRouter<Ctx = undefined>(opts: CreateChatTrpcRouterOptions<Ctx>) {
  const t = opts.trpc ?? createPelenTrpc<PelenTrpcContext<Ctx>>();

  return t.router({
    send: t.procedure.input(ChatRequestSchema).mutation(async function* ({ ctx, input, signal }) {
      try {
        for await (const event of opts.engine.streamTurn(ctx as unknown as Ctx, input, signal)) {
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
      return await opts.engine.listSessions(ctx as unknown as Ctx);
    }),

    getSession: t.procedure.input(SessionIdInputSchema).query(async ({ ctx, input }) => {
      return await opts.engine.getSession(ctx as unknown as Ctx, input.id);
    }),

    deleteSession: t.procedure.input(SessionIdInputSchema).mutation(async ({ ctx, input }) => {
      const deleted = await opts.engine.deleteSession(ctx as unknown as Ctx, input.id);
      return { deleted };
    }),
  });
}

export type ChatTrpcRouter<Ctx = undefined> = ReturnType<typeof createChatTrpcRouter<Ctx>>;
