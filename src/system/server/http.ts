import type { CreateSystemHandlerOptions, SystemAuthorizeFn } from "./types.js";

export type SystemHandler = (req: Request) => Promise<Response>;

function reportSafe(onError: ((err: unknown) => void) | undefined, err: unknown): void {
  try {
    onError?.(err);
  } catch {
    // Logging errors must never escape the HTTP handler.
  }
}

export function withNoStore(response: Response): Response {
  const current = response.headers.get("cache-control");
  if (current !== null && current.toLowerCase().includes("no-store")) {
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

export function jsonErrorResponse(
  status: number,
  code: string,
  message: string,
  extraHeaders?: HeadersInit,
): Response {
  const headers = new Headers(extraHeaders);
  headers.set("content-type", "application/json; charset=utf-8");
  headers.set("cache-control", "no-store");
  return new Response(JSON.stringify({ error: { code, message, retryable: false } }), { status, headers });
}

export function methodNotAllowedResponse(): Response {
  return jsonErrorResponse(405, "method_not_allowed", "Method not allowed.", { allow: "GET" });
}

export function internalErrorResponse(): Response {
  return jsonErrorResponse(500, "internal", "Internal server error.");
}

export async function authorizeSystemRequest(
  req: Request,
  authorize: SystemAuthorizeFn | undefined,
  onError: ((err: unknown) => void) | undefined,
): Promise<Response | undefined> {
  if (authorize === undefined) {
    return undefined;
  }
  try {
    const verdict = await authorize(req);
    if (verdict instanceof Response) {
      return withNoStore(verdict);
    }
    if (verdict === false || verdict === null) {
      return jsonErrorResponse(401, "unauthorized", "Unauthorized.");
    }
    return undefined;
  } catch (err) {
    if (err instanceof Response) {
      return withNoStore(err);
    }
    reportSafe(onError, err);
    return internalErrorResponse();
  }
}

/**
 * Creates a Fetch-standard GET handler returning the latest `SystemSnapshot` as JSON
 * with `cache-control: no-store`.
 */
export function createSystemHandler(options: CreateSystemHandlerOptions): SystemHandler {
  return async (req: Request): Promise<Response> => {
    if (req.method !== "GET") {
      return methodNotAllowedResponse();
    }

    const denied = await authorizeSystemRequest(req, options.authorize, options.onError);
    if (denied !== undefined) {
      return denied;
    }

    try {
      const snapshot = await options.sampler.sample(req.signal);
      return new Response(JSON.stringify(snapshot), {
        status: 200,
        headers: {
          "content-type": "application/json; charset=utf-8",
          "cache-control": "no-store",
        },
      });
    } catch (err) {
      reportSafe(options.onError, err);
      return internalErrorResponse();
    }
  };
}
