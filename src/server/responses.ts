/**
 * Uniform JSON responses and small request helpers used by the Pelen Server composer.
 *
 * Every composer-generated body has the shape `{ error: { code, message, retryable } }` and carries
 * `content-type: application/json; charset=utf-8`, `cache-control: no-store` and
 * `x-content-type-options: nosniff`. Messages are fixed strings and never echo upstream text.
 *
 * @module
 */

/**
 * Fixed, client-safe messages the Pelen Server composer uses in its error bodies.
 */
export const SERVER_MESSAGES = {
  notFound: "Not found.",
  methodNotAllowed: "Method not allowed.",
  crossOrigin: "Cross-origin requests are not allowed.",
  jsonOnly: "Content-Type must be application/json.",
  protocol: "Unsupported chat protocol version.",
  tooLarge: "Request body is too large.",
  unauthorized: "Unauthorized.",
  internal: "Something went wrong.",
} as const;

const BASE_HEADERS = {
  "content-type": "application/json; charset=utf-8",
  "cache-control": "no-store",
  "x-content-type-options": "nosniff",
} as const;

/**
 * Builds a JSON response with the composer's base headers.
 *
 * @param status - The HTTP status code.
 * @param body - The value to serialize with `JSON.stringify`.
 * @param extra - Additional headers (e.g. `allow`); the base headers always win.
 * @returns The JSON `Response`.
 *
 * @example
 * ```ts
 * jsonResponse(200, { status: "ok" });
 * ```
 */
export function jsonResponse(status: number, body: unknown, extra?: HeadersInit): Response {
  const headers = new Headers(extra);
  for (const [key, value] of Object.entries(BASE_HEADERS)) headers.set(key, value);
  return new Response(JSON.stringify(body), { status, headers });
}

/**
 * Builds the uniform error body `{ error: { code, message, retryable: false } }`.
 *
 * @param status - The HTTP status code.
 * @param code - The machine-readable error code (e.g. `"not_found"`).
 * @param message - A fixed, client-safe message; never upstream or error text.
 * @param extra - Additional headers (e.g. `allow` on a 405).
 * @returns The JSON error `Response`.
 *
 * @example
 * ```ts
 * errorResponse(404, "not_found", SERVER_MESSAGES.notFound);
 * ```
 */
export function errorResponse(status: number, code: string, message: string, extra?: HeadersInit): Response {
  return jsonResponse(status, { error: { code, message, retryable: false } }, extra);
}

/**
 * Copies a response into a new one with `cache-control: no-store`, leaving status, status text,
 * body and the other headers intact. Used for `Response`s returned or thrown by `authorize`.
 *
 * @param response - The response to copy.
 * @returns A new `Response` with `cache-control: no-store`.
 *
 * @example
 * ```ts
 * withNoStore(new Response("denied", { status: 403 }));
 * ```
 */
export function withNoStore(response: Response): Response {
  const headers = new Headers(response.headers);
  headers.set("cache-control", "no-store");
  return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
}

/**
 * Cancels a request body that will not be read (early rejection), ignoring every failure.
 *
 * @param req - The request whose body should be released.
 *
 * @example
 * ```ts
 * cancelBody(req);
 * ```
 */
export function cancelBody(req: Request): void {
  try {
    void req.body?.cancel().catch(() => {});
  } catch {
    /* body locked or already disturbed */
  }
}

/**
 * Extracts the media type of a request: `content-type` before `;`, trimmed and lowercased.
 *
 * @param req - The request.
 * @returns The media type, or `""` when the header is absent.
 *
 * @example
 * ```ts
 * mediaTypeOf(new Request("http://x/", { method: "POST", headers: { "content-type": "Application/JSON; charset=utf-8" } })); // "application/json"
 * ```
 */
export function mediaTypeOf(req: Request): string {
  return (req.headers.get("content-type") ?? "").split(";")[0]!.trim().toLowerCase();
}

/**
 * Builds the fixed 415 message for a route's accepted media types.
 *
 * @param types - The accepted media types, in display order (must be non-empty).
 * @returns `SERVER_MESSAGES.jsonOnly` for JSON-only routes, else e.g.
 *   `"Content-Type must be application/json, application/x-ndjson, or text/plain."`.
 *
 * @example
 * ```ts
 * contentTypeMessage(["application/json"]); // "Content-Type must be application/json."
 * ```
 */
export function contentTypeMessage(types: readonly string[]): string {
  if (types.length === 1 && types[0] === "application/json") return SERVER_MESSAGES.jsonOnly;
  return `Content-Type must be ${types.length > 1 ? `${types.slice(0, -1).join(", ")}, or ${types.at(-1)}` : types[0]}.`;
}
