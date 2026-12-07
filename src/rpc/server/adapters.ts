import type { AnyTRPCRouter, TRPCError, inferRouterContext } from "@trpc/server";
import {
  fetchRequestHandler,
  type FetchCreateContextFnOptions,
} from "@trpc/server/adapters/fetch";
import { createDefaultTrpcContext } from "./trpc.js";

const DEFAULT_ENDPOINT = "/api/trpc";
const DEFAULT_MAX_BODY_BYTES = 1024 * 1024;
const TOO_LARGE = Symbol("pelen-rpc-body-too-large");

export interface PelenFetchErrorInfo {
  error: TRPCError;
  req: Request;
  path: string | undefined;
  type: "query" | "mutation" | "subscription" | "unknown";
  ctx: unknown;
}

type PelenFetchContextOption<TCtx> = [Record<string, unknown>] extends [TCtx]
  ? {
      createContext?: (opts: FetchCreateContextFnOptions) => TCtx | Promise<TCtx>;
    }
  : {
      createContext: (opts: FetchCreateContextFnOptions) => TCtx | Promise<TCtx>;
    };

export type CreatePelenFetchHandlerOptions<
  TRouter extends AnyTRPCRouter,
  TCtx = inferRouterContext<TRouter>,
> = {
  router: TRouter;
  endpoint?: string;
  /** Maximum request body size in bytes. Default `1_048_576` (1 MiB). */
  maxBodyBytes?: number;
  onError?: (opts: PelenFetchErrorInfo) => void;
} & PelenFetchContextOption<TCtx>;

export type PelenFetchHandler = (req: Request) => Promise<Response>;

/** Minimal structural shape of a Hono context; avoids any runtime dependency on Hono. */
export interface HonoTrpcLikeContext {
  req: { raw: Request };
}

function jsonTrpcErrorResponse(
  status: number,
  rpcCode: number,
  trpcCode: "BAD_REQUEST" | "PAYLOAD_TOO_LARGE" | "CLIENT_CLOSED_REQUEST",
  message: string,
): Response {
  return new Response(
    JSON.stringify({
      error: {
        message,
        code: rpcCode,
        data: {
          code: trpcCode,
          httpStatus: status,
        },
      },
    }),
    {
      status,
      headers: {
        "content-type": "application/json; charset=utf-8",
        "cache-control": "no-store",
      },
    },
  );
}

function isAbortLike(err: unknown): boolean {
  if (typeof err !== "object" || err === null) {
    return false;
  }
  const record = err as { name?: unknown; cause?: unknown };
  if (record.name === "AbortError") {
    return true;
  }
  if (record.cause !== undefined && record.cause !== err) {
    return isAbortLike(record.cause);
  }
  return false;
}

async function cancelBodySafely(body: ReadableStream<Uint8Array> | null): Promise<void> {
  if (body === null) {
    return;
  }
  try {
    await body.cancel();
  } catch {
    // Ignore cancel errors if stream is already locked or closed.
  }
}

async function enforceBodyLimit(
  req: Request,
  maxBodyBytes: number,
): Promise<Request | typeof TOO_LARGE> {
  const declared = req.headers.get("content-length");
  if (declared !== null && /^\d+$/.test(declared.trim()) && Number(declared) > maxBodyBytes) {
    await cancelBodySafely(req.body);
    return TOO_LARGE;
  }

  if (req.body === null || req.method === "GET" || req.method === "HEAD") {
    return req;
  }

  if (req.bodyUsed) {
    throw new TypeError("Request body has already been consumed.");
  }

  const reader = req.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  let complete = false;

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) {
        complete = true;
        break;
      }
      total += value.byteLength;
      if (total > maxBodyBytes) {
        return TOO_LARGE;
      }
      chunks.push(value);
    }
  } finally {
    if (!complete) {
      try {
        await reader.cancel();
      } catch {
        // Ignore cancel errors during cleanup.
      }
    }
    try {
      reader.releaseLock();
    } catch {
      // Lock already released.
    }
  }

  const combined = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    combined.set(chunk, offset);
    offset += chunk.byteLength;
  }

  const headers = new Headers(req.headers);
  headers.set("content-length", String(total));
  headers.delete("transfer-encoding");

  return new Request(req.url, {
    method: req.method,
    headers,
    body: combined,
    signal: req.signal,
  });
}

function ensureNoStore(response: Response): Response {
  if (response.headers.get("cache-control") === "no-store") {
    return response;
  }
  const headers = new Headers(response.headers);
  headers.set("cache-control", "no-store");
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}

/**
 * Creates a Fetch-standard tRPC v11 handler that enforces `maxBodyBytes` (for both
 * `Content-Length` and chunked streams) before JSON parsing and guarantees `cache-control: no-store`.
 */
export function createPelenFetchHandler<
  TRouter extends AnyTRPCRouter,
  TCtx extends inferRouterContext<TRouter> = inferRouterContext<TRouter>,
>(options: CreatePelenFetchHandlerOptions<TRouter, TCtx>): PelenFetchHandler {
  const endpoint = options.endpoint ?? DEFAULT_ENDPOINT;
  const maxBodyBytes = options.maxBodyBytes ?? DEFAULT_MAX_BODY_BYTES;
  if (!Number.isFinite(maxBodyBytes) || maxBodyBytes < 0) {
    throw new RangeError("maxBodyBytes must be a non-negative finite number.");
  }

  const createContextFn = (
    options as { createContext?: (opts: FetchCreateContextFnOptions) => TCtx | Promise<TCtx> }
  ).createContext;

  return async (req: Request): Promise<Response> => {
    let bounded: Request | typeof TOO_LARGE;
    try {
      bounded = await enforceBodyLimit(req, maxBodyBytes);
    } catch (err) {
      if (req.signal?.aborted || isAbortLike(err)) {
        return jsonTrpcErrorResponse(499, -32099, "CLIENT_CLOSED_REQUEST", "Client closed request.");
      }
      return jsonTrpcErrorResponse(400, -32600, "BAD_REQUEST", "Invalid request body.");
    }
    if (bounded === TOO_LARGE) {
      return jsonTrpcErrorResponse(413, -32013, "PAYLOAD_TOO_LARGE", "Request payload too large.");
    }

    const response = await fetchRequestHandler({
      endpoint,
      req: bounded,
      router: options.router,
      createContext: async (ctxOpts) => {
        ctxOpts.resHeaders.set("cache-control", "no-store");
        if (createContextFn !== undefined) {
          return (await createContextFn(ctxOpts)) as inferRouterContext<TRouter>;
        }
        return createDefaultTrpcContext() as inferRouterContext<TRouter>;
      },
      responseMeta: () => ({
        headers: { "cache-control": "no-store" },
      }),
      ...(options.onError !== undefined
        ? {
            onError(errOpts) {
              try {
                options.onError?.({
                  error: errOpts.error,
                  req: errOpts.req,
                  path: errOpts.path,
                  type: errOpts.type,
                  ctx: errOpts.ctx,
                });
              } catch {
                // A failing error logger must never break the response.
              }
            },
          }
        : {}),
    });

    return ensureNoStore(response);
  };
}

/**
 * Structural zero-dependency Hono adapter wrapping `createPelenFetchHandler`:
 * `app.all("/api/trpc/*", createHonoTrpcRoute({ router, endpoint: "/api/trpc", createContext }))`.
 */
export function createHonoTrpcRoute<
  TRouter extends AnyTRPCRouter,
  TCtx extends inferRouterContext<TRouter> = inferRouterContext<TRouter>,
>(
  options: CreatePelenFetchHandlerOptions<TRouter, TCtx>,
): (c: HonoTrpcLikeContext) => Promise<Response> {
  const handler = createPelenFetchHandler(options);
  return (c) => handler(c.req.raw);
}
