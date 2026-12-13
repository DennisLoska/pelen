/**
 * Origin Guard: the Pelen Server's built-in CSRF protection for unsafe methods.
 *
 * Modeled on Go 1.25 `http.CrossOriginProtection` plus an explicit `Host` check. Web-standard APIs
 * only (no `node:*`), so it runs unchanged on Node, Bun, Deno and edge runtimes.
 *
 * @module
 */
import type { PelenCsrfOptions } from "./types.js";

const SAFE_METHODS: ReadonlySet<string> = new Set(["GET", "HEAD", "OPTIONS"]);
/** `http(s)://authority` with nothing after the authority and no userinfo/whitespace/backslash. */
const ORIGIN_RE = /^https?:\/\/[^/\s?#@\\]+$/i;
/** Characters that must never appear in a `Host` header (path, query, fragment, userinfo, whitespace). */
const BAD_HOST_CHARS = /[\s/?#@\\]/;

/**
 * Whether `method` is unsafe for the Origin Guard: anything other than GET, HEAD or OPTIONS.
 *
 * @param method - An HTTP method; compared case-insensitively.
 * @returns `true` for unsafe methods (POST, PUT, PATCH, DELETE, …), `false` for GET, HEAD, OPTIONS.
 *
 * @example
 * ```ts
 * isUnsafeMethod("POST"); // true
 * isUnsafeMethod("get");  // false
 * ```
 */
export function isUnsafeMethod(method: string): boolean {
  return !SAFE_METHODS.has(method.toUpperCase());
}

/**
 * Validates and normalizes the Origin Guard's `allowedOrigins` list.
 *
 * Each entry must be an exact `http:` or `https:` origin (`scheme://host[:port]`) that round-trips
 * unchanged through `new URL(entry).origin`, so paths, trailing slashes, uppercase hosts, explicit
 * default ports, wildcards and `"null"` are all rejected.
 *
 * @param list - The configured `csrf.allowedOrigins` entries.
 * @returns The set of allowed origins, for exact `Origin` header comparison.
 * @throws {TypeError} When `list` is not an array or an entry is not an exact http(s) origin.
 *
 * @example
 * ```ts
 * normalizeAllowedOrigins(["https://app.example.com:5173"]); // Set { "https://app.example.com:5173" }
 * normalizeAllowedOrigins(["https://*.example.com"]);        // throws TypeError
 * ```
 */
export function normalizeAllowedOrigins(list: readonly string[]): ReadonlySet<string> {
  if (!Array.isArray(list)) {
    throw new TypeError("Invalid csrf.allowedOrigins: expected an array of exact origins.");
  }
  const out = new Set<string>();
  for (const raw of list as readonly unknown[]) {
    let parsed: URL | undefined;
    try {
      parsed = typeof raw === "string" && !raw.includes("*") ? new URL(raw) : undefined;
    } catch {
      parsed = undefined;
    }
    if (
      parsed === undefined ||
      (parsed.protocol !== "http:" && parsed.protocol !== "https:") ||
      parsed.origin !== raw
    ) {
      throw new TypeError(
        `Invalid csrf.allowedOrigins entry ${JSON.stringify(raw)}: expected an exact origin such as "https://app.example.com:5173".`,
      );
    }
    out.add(parsed.origin);
  }
  return out;
}

/**
 * Spec §5 step 5: `origin` must be a bare `http(s)://host[:port]` whose host equals the request URL's
 * host and, when present, the `Host` header's host. Scheme is intentionally not compared, because a
 * TLS-terminating proxy makes `req.url` `http:` while the browser sends an `https:` Origin.
 */
function originMatchesHost(origin: string, req: Request): boolean {
  if (!ORIGIN_RE.test(origin)) return false;
  let parsed: URL;
  let target: URL;
  try {
    parsed = new URL(origin);
    target = new URL(req.url);
  } catch {
    return false;
  }
  // Defense in depth: ORIGIN_RE already excludes these, but never rely on a single check.
  if (parsed.username !== "" || parsed.password !== "" || parsed.pathname !== "/" || parsed.search !== "" || parsed.hash !== "") {
    return false;
  }
  if (parsed.host !== target.host) return false;
  const hostHeader = req.headers.get("host");
  if (hostHeader !== null) {
    const host = hostHeader.trim();
    if (host.length === 0 || BAD_HOST_CHARS.test(host)) return false;
    let hostUrl: URL;
    try {
      hostUrl = new URL(`${target.protocol}//${host}`);
    } catch {
      return false;
    }
    if (hostUrl.host !== target.host) return false;
  }
  return true;
}

/**
 * An Origin Guard predicate: returns `true` when the request may proceed, `false` when it must be
 * rejected with 403 `unauthorized`. Safe methods (GET, HEAD, OPTIONS) always pass.
 *
 * @param req - The incoming request.
 * @returns Whether the request passes the Origin Guard.
 */
export type OriginGuard = (req: Request) => boolean;

/**
 * Creates the Origin Guard (CSRF protection) the Pelen Server applies to unsafe methods on every
 * route, including public routes and Custom Routes.
 *
 * Decision order for unsafe methods (first rule that applies wins):
 * 1. `options === false` → allow (guard disabled).
 * 2. `Origin` exactly matches an `allowedOrigins` entry → allow.
 * 3. `Sec-Fetch-Site` present → allow only `same-origin` or `none`; `same-site`/`cross-site` → reject.
 * 4. No `Origin` → allow (non-browser client; it carries no ambient browser credentials).
 * 5. `Origin` must be a well-formed `http(s)://host[:port]` (not `"null"`, no path, query, fragment
 *    or userinfo) whose host equals the request URL host and, when present, the `Host` header.
 *    Scheme is not compared. Anything else → reject.
 *
 * `X-Forwarded-Host` is never trusted; list the browser origin in `allowedOrigins` when a proxy
 * rewrites `Host`.
 *
 * DNS rebinding is **not** covered: a page served from an attacker domain that later resolves to
 * your server is same-origin with every request it sends (`Origin`, `Host` and the request URL all
 * name the attacker domain), so the Origin Guard lets it through. Rely on `authorize` (credentials a
 * rebound page cannot obtain) and, for local dev servers, on Vite's `server.allowedHosts` host check.
 * An `allowedHosts` option for the Pelen Server is a planned follow-up.
 *
 * @param options - `false` disables the guard; otherwise extra exact `allowedOrigins`. @default {}
 * @returns A predicate returning `true` when the request is allowed.
 * @throws {TypeError} When an `allowedOrigins` entry is not an exact http(s) origin.
 *
 * @example
 * ```ts
 * const guard = createOriginGuard({ allowedOrigins: ["http://localhost:5173"] });
 * guard(new Request("http://localhost:3000/api/chat", { method: "POST", headers: { origin: "http://localhost:5173" } })); // true
 * ```
 */
export function createOriginGuard(options: false | PelenCsrfOptions | undefined): OriginGuard {
  if (options === false) return () => true;
  const allowed = normalizeAllowedOrigins(options?.allowedOrigins ?? []);
  return (req) => {
    if (!isUnsafeMethod(req.method)) return true;
    const origin = req.headers.get("origin");
    if (origin !== null && allowed.has(origin)) return true;
    const site = req.headers.get("sec-fetch-site");
    if (site !== null) return site === "same-origin" || site === "none";
    if (origin === null) return true;
    if (origin === "null") return false;
    return originMatchesHost(origin, req);
  };
}
