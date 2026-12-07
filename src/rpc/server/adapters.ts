import type { AnyTRPCRouter, TRPCError, inferRouterContext } from "@trpc/server";
import {
  fetchRequestHandler,
  type FetchCreateContextFnOptions,
} from "@trpc/server/adapters/fetch";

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

export interface CreatePelenFetchHandlerOptions<
  TRouter extends AnyTRPCRouter,
  TCtx = inferRouterContext<TRouter>,
> {
  router: TRouter;
  endpoint?: string;
  createContext?: (opts: FetchCreateContextFnOptions) => TCtx | Promise<TCtx>;
  /** Maximum request body size in bytes. Default `1_048_576` (1 MiB). */
  maxBodyBytes?: number;
  onError?: (opts: PelenFetchErrorInfo) => void;
}

export type PelenFetchHandler = (req: Request) => Promise<Response>;

/** Minimal structural shape of a Hono context; avoids any runtime dependency on Hono. */
export interface HonoTrpcLikeContext {
  req: { raw: Request };
}

function payloadTooLargeResponse(): Response {
  return new Response(
    JSON.stringify({
      error: {
        message: "Request payload too large.",
        code: -32013,
        data: {
          code: "PAYLOAD_TOO_LARGE",
          httpStatus: 413,
        },
      },
    }),
    {
      status: 413,
      headers: {
        "content-type": "application/json; charset=utf-8",
        "cache-control": "no-store",
      },
    },
  );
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
  TCtx = inferRouterContext<TRouter>,
>(options: CreatePelenFetchHandlerOptions<TRouter, TCtx>): PelenFetchHandler {
  const endpoint = options.endpoint ?? DEFAULT_ENDPOINT;
  const maxBodyBytes = options.maxBodyBytes ?? DEFAULT_MAX_BODY_BYTES;
  if (!Number.isFinite(maxBodyBytes) || maxBodyBytes < 0) {
    throw new RangeError("maxBodyBytes must be a non-negative finite number.");
  }

  return async (req: Request): Promise<Response> => {
    const bounded = await enforceBodyLimit(req, maxBodyBytes);
    if (bounded === TOO_LARGE) {
      return payloadTooLargeResponse();
    }

    const response = await fetchRequestHandler({
      endpoint,
      req: bounded,
      router: options.router,
      createContext: async (ctxOpts) => {
        ctxOpts.resHeaders.set("cache-control", "no-store");
        if (options.createContext !== undefined) {
          return (await options.createContext(ctxOpts)) as inferRouterContext<TRouter>;
        }
        return undefined as inferRouterContext<TRouter>;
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
  TCtx = inferRouterContext<TRouter>,
>(
  options: CreatePelenFetchHandlerOptions<TRouter, TCtx>,
): (c: HonoTrpcLikeContext) => Promise<Response> {
  const handler = createPelenFetchHandler(options);
  return (c) => handler(c.req.raw);
}
