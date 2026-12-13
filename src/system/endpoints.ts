/** Default API Base used by every pelen client when none is given. */
const DEFAULT_API_BASE = "/api";

/**
 * Joins an API Base with an area path. Kept private per client area so each
 * area stays zero-import.
 */
function joinApiBase(apiBase: string | undefined, path: string): string {
  const base = apiBase ?? DEFAULT_API_BASE;
  if (base.includes("?") || base.includes("#")) {
    throw new TypeError(`apiBase must not contain "?" or "#" (received ${JSON.stringify(base)}).`);
  }
  return `${base.replace(/\/+$/, "")}${path}`;
}


/** System Endpoint Helpers: concrete Pelen Server paths for system telemetry clients. */
export interface SystemEndpoints {
  /** `GET` System Snapshot JSON endpoint, e.g. `"/api/system"`. */
  snapshot: string;
  /** `GET` System Snapshot SSE stream, e.g. `"/api/system/stream"`. */
  stream: string;
}

/**
 * Derives the system Endpoint Helpers from an API Base (the client-side mount
 * point of a Pelen Server).
 *
 * @param apiBase - API Base path or absolute URL; trailing slashes are ignored
 *   and `""`/`"/"` mean the origin root. Defaults to `"/api"` when omitted.
 * @default "/api"
 * @returns The snapshot and stream endpoint URLs.
 * @throws {TypeError} When `apiBase` contains `?` or `#`.
 * @example
 * ```ts
 * import { sseSystemTelemetryClient, systemEndpoints } from "@pelen/kit/system";
 *
 * const { stream, snapshot } = systemEndpoints("/api"); // "/api/system/stream", "/api/system"
 * const client = sseSystemTelemetryClient(stream, { snapshotEndpoint: snapshot });
 * ```
 */
export function systemEndpoints(apiBase?: string): SystemEndpoints {
  return {
    snapshot: joinApiBase(apiBase, "/system"),
    stream: joinApiBase(apiBase, "/system/stream"),
  };
}
