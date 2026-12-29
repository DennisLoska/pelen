/**
 * Shared Web-standard Origin Guard: CSRF and optional allowed-host protection.
 *
 * Modeled on Go 1.25 `http.CrossOriginProtection` plus explicit `Host` and optional `allowedHosts`
 * authority checks. Zero imports and Web-standard APIs only (no `node:*`), so it runs unchanged on
 * Node, Bun, Deno and edge runtimes.
 *
 * It lives in `ai` because that is the only area `chat/server`, `eval/server`, `rpc/server` and
 * `server` may all import. It is internal: never export it from `src/ai/index.ts`.
 *
 * @module
 */

const SAFE_METHODS: ReadonlySet<string> = new Set(["GET", "HEAD", "OPTIONS"]);
/** `http(s)://authority` with nothing after the authority and no userinfo/whitespace/backslash. */
const ORIGIN_RE = /^https?:\/\/[^/\s?#@\\]+$/i;
/** Characters that must never appear in a `Host` header (path, query, fragment, userinfo, whitespace). */
const BAD_HOST_CHARS = /[\s/?#@\\]/;
/** Hostname, IPv4, or bracketed IPv6 literal with an optional numeric port. */
const AUTHORITY_RE = /^(\[[0-9a-f:.]+\]|[a-z0-9.-]+)(?::([0-9]+))?$/i;
/** Single DNS/IPv4 label: 1-63 ASCII letters/digits/hyphens with no leading or trailing hyphen. */
const HOST_LABEL_RE = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i;

interface ParsedAuthority {
  readonly hostname: string;
  readonly port: number | undefined;
}

/** Options accepted by {@link createOriginGuard}. */
export interface OriginGuardOptions {
  /** Extra exact `http(s)://host[:port]` origins allowed on unsafe methods. */
  readonly allowedOrigins?: readonly string[];
  /** Exact `host` or `host:port` authorities allowed on every HTTP method. */
  readonly allowedHosts?: readonly string[];
}

function validateGuardOptions(options: unknown): false | OriginGuardOptions | undefined {
  if (options === undefined || options === false) return options;
  if (typeof options === "object" && options !== null && !Array.isArray(options)) {
    const proto: unknown = Object.getPrototypeOf(options);
    if (proto === Object.prototype || proto === null) {
      return options as OriginGuardOptions;
    }
  }
  throw new TypeError("Invalid csrf configuration: expected false or a plain object.");
}

function parseAuthority(value: unknown): ParsedAuthority | undefined {
  if (
    typeof value !== "string" ||
    value.length === 0 ||
    BAD_HOST_CHARS.test(value) ||
    value.includes(",") ||
    value.includes("*") ||
    value.includes("%")
  ) {
    return undefined;
  }
  const match = AUTHORITY_RE.exec(value);
  if (match === null) return undefined;
  const rawHost = match[1]!;
  const rawPort = match[2];

  let port: number | undefined;
  if (rawPort !== undefined) {
    port = Number(rawPort);
    if (String(port) !== rawPort || !Number.isInteger(port) || port < 1 || port > 65535) {
      return undefined;
    }
  }

  const isIpv6 = rawHost.startsWith("[");
  if (!isIpv6) {
    if (rawHost.length > 253) return undefined;
    const labels = rawHost.split(".");
    if (!labels.every((label) => HOST_LABEL_RE.test(label))) return undefined;
  }

  let hostname: string;
  try {
    hostname = new URL(`http://${rawHost}/`).hostname;
  } catch {
    return undefined;
  }

  if (!isIpv6 && hostname !== rawHost.toLowerCase()) {
    return undefined;
  }
  return { hostname, port };
}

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
 * Validates and normalizes the Origin Guard's `allowedHosts` list.
 *
 * Each entry must be an exact `host` or `host:port` authority (hostname, IPv4 address, or bracketed
 * IPv6 literal) with no scheme, path, query, fragment, userinfo, whitespace, wildcards, or
 * percent-encoding. Hostnames are lowercased and IPv6 literals are canonicalized.
 *
 * @param list - The configured `csrf.allowedHosts` entries.
 * @returns The immutable set of normalized allowed authorities.
 * @remarks Throws a `TypeError` when `list` is not an array or an entry is not a valid authority.
 *
 * @example
 * ```ts
 * normalizeAllowedHosts(["APP.LOCAL", "127.0.0.1:8080", "[::1]:443"]);
 * // Set { "app.local", "127.0.0.1:8080", "[::1]:443" }
 * ```
 */
export function normalizeAllowedHosts(list: readonly string[]): ReadonlySet<string> {
  if (!Array.isArray(list)) {
    throw new TypeError("Invalid csrf.allowedHosts: expected an array of exact host authorities.");
  }
  const out = new Set<string>();
  for (const raw of list as readonly unknown[]) {
    const parsed = parseAuthority(raw);
    if (parsed === undefined) {
      throw new TypeError(
        `Invalid csrf.allowedHosts entry ${JSON.stringify(raw)}: expected an exact host or host:port such as "app.local" or "localhost:3000".`,
      );
    }
    out.add(parsed.port === undefined ? parsed.hostname : `${parsed.hostname}:${parsed.port}`);
  }
  return out;
}

function requestHostAllowed(req: Request, hosts: ReadonlySet<string>): boolean {
  let target: URL;
  try {
    target = new URL(req.url);
  } catch {
    return false;
  }
  if (target.protocol !== "http:" && target.protocol !== "https:") return false;
  const targetAuthority = parseAuthority(target.host);
  if (targetAuthority === undefined) return false;
  const defaultPort = target.protocol === "https:" ? 443 : 80;
  const effectivePort = (auth: ParsedAuthority): number => auth.port ?? defaultPort;
  const targetPort = effectivePort(targetAuthority);
  if (!hosts.has(targetAuthority.hostname) && !hosts.has(`${targetAuthority.hostname}:${targetPort}`)) {
    return false;
  }
  const hostHeader = req.headers.get("host");
  if (hostHeader !== null) {
    const headerAuthority = parseAuthority(hostHeader);
    if (headerAuthority === undefined) return false;
    if (headerAuthority.hostname !== targetAuthority.hostname || effectivePort(headerAuthority) !== targetPort) {
      return false;
    }
  }
  return true;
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
  if (
    parsed.username !== "" ||
    parsed.password !== "" ||
    parsed.pathname !== "/" ||
    parsed.search !== "" ||
    parsed.hash !== ""
  ) {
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
 * rejected with 403 in the handler's own error shape. Enforces configured `allowedHosts` on every HTTP method and
 * cross-origin checks on unsafe methods (safe methods pass when no `allowedHosts` rule rejects them).
 *
 * @param req - The incoming request.
 * @returns Whether the request passes the Origin Guard.
 */
export type OriginGuard = (req: Request) => boolean;

/**
 * Creates a Web-standard Origin Guard predicate enforcing CSRF and optional allowed-host checks.
 *
 * Decision order (first rule that applies wins):
 * 1. `options === false` → allow (guard disabled).
 * 2. `allowedHosts` configured → require the request URL authority (and `Host` header, when
 *    present) to match an entry in `allowedHosts` on every HTTP method (including `GET`, `HEAD`,
 *    and `OPTIONS`); reject mismatches and malformed authorities.
 * 3. Safe method (`GET`, `HEAD`, `OPTIONS`) → allow.
 * 4. `Origin` exactly matches an `allowedOrigins` entry → allow.
 * 5. `Sec-Fetch-Site` present → allow only `same-origin` or `none`; `same-site`/`cross-site` → reject.
 * 6. No `Origin` → allow (non-browser client; it carries no ambient browser credentials).
 * 7. `Origin` must be a well-formed `http(s)://host[:port]` (not `"null"`, no path, query, fragment
 *    or userinfo) whose host equals the request URL host and, when present, the `Host` header.
 *    Scheme is not compared. Anything else → reject.
 *
 * @param options - `false` disables the guard; otherwise a plain options object with optional
 *   `allowedOrigins` and `allowedHosts`. Defaults to `{}`.
 * @returns A predicate returning `true` when the request is allowed.
 * @remarks Throws a `TypeError` when `options` is neither `undefined`, `false`, nor a plain object,
 *   when an `allowedOrigins` entry is not an exact HTTP(S) origin, or when an `allowedHosts` entry
 *   is not a valid `host` or `host:port` authority.
 */
export function createOriginGuard(options?: false | OriginGuardOptions): OriginGuard {
  const validated = validateGuardOptions(options);
  if (validated === false) return () => true;
  const allowed = normalizeAllowedOrigins(validated?.allowedOrigins === undefined ? [] : validated.allowedOrigins);
  const hosts = validated?.allowedHosts === undefined ? undefined : normalizeAllowedHosts(validated.allowedHosts);
  return (req) => {
    if (hosts !== undefined && !requestHostAllowed(req, hosts)) return false;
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

/** Client-safe message for a request the Origin Guard rejects. */
export const CROSS_ORIGIN_MESSAGE = "Cross-origin requests are not allowed.";

/**
 * Creates the Origin Guard for a standalone handler, where omitting `csrf` means no guard.
 *
 * Unlike {@link createOriginGuard}, `undefined` allows every request, so existing cross-port and
 * cross-site consumers keep working until they opt in with `csrf: {}`.
 *
 * @param csrf - The handler's `csrf` option.
 * @returns A predicate returning `true` when the request is allowed.
 * @remarks Throws the same `TypeError` as {@link createOriginGuard} for an invalid option.
 */
export function createStandaloneOriginGuard(csrf: false | OriginGuardOptions | undefined): OriginGuard {
  return createOriginGuard(csrf === undefined ? false : csrf);
}
