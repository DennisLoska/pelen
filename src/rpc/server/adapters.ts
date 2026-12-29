import type { AnyTRPCRouter, TRPCError, inferRouterContext } from "@trpc/server";
import {
  fetchRequestHandler,
  type FetchCreateContextFnOptions,
} from "@trpc/server/adapters/fetch";
import { createStandaloneOriginGuard, CROSS_ORIGIN_MESSAGE } from "../../ai/origin-guard.js";
import { createDefaultTrpcContext } from "./trpc.js";

const DEFAULT_ENDPOINT = "/api/trpc";
const DEFAULT_MAX_BODY_BYTES = 1024 * 1024;
const TOO_LARGE = Symbol("pelen-rpc-body-too-large");

/** Error details passed to {@link CreatePelenFetchHandlerOptions} `onError`. */
export interface PelenFetchErrorInfo {
  /** The unsanitized tRPC error, for server-side logging only. */
  error: TRPCError;
  /** The request that failed. */
  req: Request;
  /** Procedure path, or `undefined` when the request did not resolve to a procedure. */
  path: string | undefined;
  /** Procedure type. */
  type: "query" | "mutation" | "subscription" | "unknown";
  /** Request context, when it was created. */
  ctx: unknown;
}

type PelenFetchContextOption<TCtx> = [Record<string, unknown>] extends [TCtx]
  ? {
      /**
       * Called per request to build the request context, for example from auth headers;
       * procedures get an empty context when omitted.
       */
      createContext?: (opts: FetchCreateContextFnOptions) => TCtx | Promise<TCtx>;
    }
  : {
      /** Called per request to build the request context, for example from auth headers. */
      createContext: (opts: FetchCreateContextFnOptions) => TCtx | Promise<TCtx>;
    };

/**
 * Options for {@link createPelenFetchHandler} and {@link createHonoTrpcRoute}.
 *
 * `createContext` is optional only when the router's context accepts `Record<string, unknown>`.
 *
 * @typeParam TRouter - RPC Router type.
 * @typeParam TCtx - Request context type, inferred from the router.
 */
export type CreatePelenFetchHandlerOptions<
  TRouter extends AnyTRPCRouter,
  TCtx = inferRouterContext<TRouter>,
> = {
  /** RPC Router to serve. */
  router: TRouter;
  /**
   * URL path prefix the handler is mounted at; procedure paths are read after it.
   * @default "/api/trpc"
   */
  endpoint?: string;
  /**
   * Maximum request body size in bytes, enforced before JSON parsing.
   * @default 1_048_576
   */
  maxBodyBytes?: number;
  /**
   * Opt-in Origin Guard, checked before `createContext` and before the body is read.
   *
   * `{}` accepts only same-origin unsafe requests, `allowedOrigins` adds exact browser origins, and
   * `allowedHosts` restricts the request host on every method. Rejected requests get a `403`. Leave
   * it unset inside `createPelenServer`, which already applies its own Origin Guard.
   * @default undefined
   * No Origin Guard runs, so cross-origin requests are accepted.
   */
  csrf?:
    | false
    | {
        /**
         * Extra exact `http(s)://host[:port]` origins accepted on unsafe methods.
         * @default []
         */
        allowedOrigins?: readonly string[];
        /**
         * Exact `host` or `host:port` authorities accepted on every method.
         * @default undefined
         * Every host is accepted.
         */
        allowedHosts?: readonly string[];
      };
  /** Called with error details whenever a procedure fails; errors it throws are ignored. */
  onError?: (opts: PelenFetchErrorInfo) => void;
} & PelenFetchContextOption<TCtx>;

/** Fetch-standard RPC Fetch Handler returned by {@link createPelenFetchHandler}. */
export type PelenFetchHandler = (req: Request) => Promise<Response>;

/** Minimal structural shape of a Hono context; avoids any runtime dependency on Hono. */
export interface HonoTrpcLikeContext {
  /** Hono request wrapper. */
  req: {
    /** The underlying Fetch `Request`. */
    raw: Request;
  };
}

function jsonTrpcErrorResponse(
  status: number,
  rpcCode: number,
  trpcCode: "BAD_REQUEST" | "FORBIDDEN" | "PAYLOAD_TOO_LARGE" | "CLIENT_CLOSED_REQUEST",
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
 * Creates a Fetch-standard RPC Fetch Handler serving an RPC Router.
 *
 * The handler enforces `maxBodyBytes` before JSON parsing, for both a declared `Content-Length`
 * and chunked bodies, and sets `cache-control: no-store` on every response. Without
 * `createContext`, procedures receive an empty context and context-free services receive
 * `undefined`.
 *
 * @typeParam TRouter - RPC Router type.
 * @typeParam TCtx - Request context type, inferred from the router.
 * @param options - Router, endpoint, body limit, context factory and error callback.
 * @returns A Fetch-standard `(req: Request) => Promise<Response>` handler.
 * @remarks Requires the Optional Peers `@trpc/server` and `zod`. Throws a `RangeError` when
 * `maxBodyBytes` is negative or not finite, and a `TypeError` when `csrf` is invalid. Requests the
 * opt-in Origin Guard rejects get a `403` `FORBIDDEN` tRPC error response, oversized bodies a `413`
 * `PAYLOAD_TOO_LARGE`, unreadable bodies a `400` `BAD_REQUEST`, and aborted requests a `499`
 * `CLIENT_CLOSED_REQUEST`.
 * @example
 * ```ts
 * import { createPelenFetchHandler, createPelenRouter, createSystemTrpcRouter } from "@pelen/kit/rpc/server";
 * import { createNativeSystemSampler } from "@pelen/kit/system/native";
 *
 * const appRouter = createPelenRouter({
 *   system: createSystemTrpcRouter({ sampler: createNativeSystemSampler() }),
 * });
 *
 * const handler = createPelenFetchHandler({
 *   router: appRouter,
 *   endpoint: "/api/trpc",
 *   maxBodyBytes: 256 * 1024,
 *   onError: ({ path, error }) => console.error(path, error.code),
 * });
 *
 * export default { fetch: handler };
 * ```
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

  const originGuard = createStandaloneOriginGuard(options.csrf);

  const createContextFn = (
    options as { createContext?: (opts: FetchCreateContextFnOptions) => TCtx | Promise<TCtx> }
  ).createContext;

  return async (req: Request): Promise<Response> => {
    if (!originGuard(req)) {
      void cancelBodySafely(req.body);
      return jsonTrpcErrorResponse(403, -32003, "FORBIDDEN", CROSS_ORIGIN_MESSAGE);
    }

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
 * Creates a Hono route handler serving an RPC Router through {@link createPelenFetchHandler}.
 *
 * Mount it on a wildcard route whose prefix matches `endpoint`.
 *
 * @typeParam TRouter - RPC Router type.
 * @typeParam TCtx - Request context type, inferred from the router.
 * @param options - The same options as {@link createPelenFetchHandler}.
 * @returns A handler taking a Hono-like context and resolving to the `Response`.
 * @remarks Has no runtime dependency on Hono; it only reads `c.req.raw`. Requires the Optional
 * Peers `@trpc/server` and `zod`, and throws a `RangeError` for an invalid `maxBodyBytes`
 * and a `TypeError` for an invalid `csrf`.
 * @example
 * ```ts
 * import { createHonoTrpcRoute, createPelenRouter, createSystemTrpcRouter } from "@pelen/kit/rpc/server";
 * import { createNativeSystemSampler } from "@pelen/kit/system/native";
 *
 * declare const app: { all(path: string, handler: ReturnType<typeof createHonoTrpcRoute>): void };
 *
 * const appRouter = createPelenRouter({
 *   system: createSystemTrpcRouter({ sampler: createNativeSystemSampler() }),
 * });
 *
 * app.all("/api/trpc/*", createHonoTrpcRoute({ router: appRouter, endpoint: "/api/trpc" }));
 * ```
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
