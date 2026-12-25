export interface OriginGuardConfig {
  allowedHosts: string[] | undefined;
  allowedOrigins: string[];
  viteAllowedHosts: string[] | undefined;
}

export interface DemoOriginGuard {
  /** Host authority and Funnel checks only; used for static files. */
  allowsHost(request: Request): boolean;
  /** Host, Funnel, Origin, and Sec-Fetch-Site checks; used for /api. */
  allowsRequest(request: Request): boolean;
}

/**
 * A Hono middleware, described by what it uses. Root tests and typechecks import this file without
 * `demo/node_modules`, where an import from "hono" would not resolve.
 */
export type OriginGuardMiddleware = (
  c: { readonly req: { readonly raw: Request } },
  next: () => Promise<void>,
) => Promise<Response | void>;

/** Tailscale adds this header to every request that arrives from the public internet through Funnel. */
export const FUNNEL_HEADER = "tailscale-funnel-request";
export const UNTRUSTED_HOST_MESSAGE =
  "This host is not trusted by the demo server. Use the full Tailscale name of the machine or set DEMO_ALLOWED_HOSTS (see demo/README.md).";
export const UNTRUSTED_HOST_HEADERS = {
  "Content-Type": "text/plain; charset=utf-8",
  "X-Content-Type-Options": "nosniff",
  "Cache-Control": "no-store",
} as const;

export const untrustedHostResponse = (): Response =>
  new Response(UNTRUSTED_HOST_MESSAGE, { status: 403, headers: UNTRUSTED_HOST_HEADERS });

const WILDCARD_HOSTS = new Set(["0.0.0.0", "[::]"]);
const VITE_DEV_PORT = "5173";
const LOOPBACK_HOSTS = ["localhost", "127.0.0.1", "[::1]"] as const;
const SAFE_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);
const BAD_HOST_CHARS = /[\s/?#@\\]/;
const AUTHORITY_RE = /^(\[[0-9a-f:.]+\]|[a-z0-9.-]+)(?::([0-9]+))?$/i;
const CANONICAL_IPV4_RE = /^(?:0|[1-9]\d{0,2})(?:\.(?:0|[1-9]\d{0,2})){3}$/;
const DNS_LABEL_RE = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;
const STRICT_ORIGIN_RE = /^https?:\/\/[^/\s?#@\\]+$/i;

interface ParsedAuthority {
  readonly hostname: string;
  readonly port: number | undefined;
}

/** A lowercase DNS name or a dotted IPv4 address, exactly as `URL.hostname` prints it. */
export function isCanonicalNonIpv6Host(host: string): boolean {
  if (CANONICAL_IPV4_RE.test(host)) {
    return host.split(".").every((octet) => Number(octet) <= 255);
  }
  if (host.length === 0 || host.length > 253) return false;
  const labels = host.split(".");
  if (labels.some((label) => !DNS_LABEL_RE.test(label))) return false;
  const lastLabel = labels[labels.length - 1]!;
  return !/^\d+$/.test(lastLabel);
}

function parseHostAuthority(raw: string): ParsedAuthority | null {
  if (
    raw.length === 0 ||
    BAD_HOST_CHARS.test(raw) ||
    raw.includes(",") ||
    raw.includes("*") ||
    raw.includes("%")
  ) {
    return null;
  }
  const match = AUTHORITY_RE.exec(raw);
  if (!match) return null;
  const rawHost = match[1]!;
  const rawPort = match[2];
  let port: number | undefined;
  if (rawPort !== undefined) {
    port = Number(rawPort);
    if (String(port) !== rawPort || !Number.isInteger(port) || port < 1 || port > 65535) {
      return null;
    }
  }
  let hostname: string;
  try {
    hostname = new URL(`http://${rawHost}/`).hostname;
  } catch {
    return null;
  }
  if (!rawHost.startsWith("[")) {
    const loweredRawHost = rawHost.toLowerCase();
    if (hostname !== loweredRawHost || !isCanonicalNonIpv6Host(loweredRawHost)) {
      return null;
    }
  }
  return { hostname, port };
}

function parseStrictOrigin(raw: string): URL | null {
  if (!STRICT_ORIGIN_RE.test(raw)) return null;
  if (!parseHostAuthority(raw.replace(/^https?:\/\//i, ""))) return null;
  try {
    const parsed = new URL(raw);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return null;
    if (
      parsed.username !== "" ||
      parsed.password !== "" ||
      parsed.pathname !== "/" ||
      parsed.search !== "" ||
      parsed.hash !== ""
    ) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

function parseCsv(value: string | undefined): string[] {
  if (!value) return [];
  return value
    .split(",")
    .map((entry) => entry.trim())
    .filter(Boolean);
}

function normalizeOrigin(raw: string): string | null {
  try {
    const parsed = new URL(raw);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return null;
    return parsed.origin;
  } catch {
    return null;
  }
}

function hasExplicitPort(authority: string): boolean {
  if (authority.startsWith("[")) {
    return /\]:\d+$/.test(authority);
  }
  return authority.includes(":");
}

function extractViteHostname(authority: string): string | null {
  try {
    const parsed = new URL(`http://${authority}/`);
    return parsed.hostname.replace(/^\[|\]$/g, "") || null;
  } catch {
    return null;
  }
}

/** The bind address as a trusted authority, or null for a wildcard or anything that is not one address. */
function bindAuthority(raw: string | undefined): string | null {
  const host = raw?.trim() ?? "";
  const parsed = parseHostAuthority(/^[^[\]]*:[^[\]]*:[^[\]]*$/.test(host) ? `[${host}]` : host);
  return parsed && parsed.port === undefined && !WILDCARD_HOSTS.has(parsed.hostname) ? parsed.hostname : null;
}

/** Pure: detected Tailscale hosts come from `detectTailscaleHosts`, which runs once per server start. */
export function buildOriginGuardConfig(
  env: Record<string, string | undefined> = process.env,
  detectedHosts: readonly string[] = [],
): OriginGuardConfig {
  const portRaw = env.DEMO_PORT?.trim() || env.PORT?.trim() || "4173";
  const port = /^\d+$/.test(portRaw) ? portRaw : "4173";

  const bindHost = bindAuthority(env.DEMO_HOST);
  const extraHosts = [...(bindHost === null ? [] : [bindHost]), ...parseCsv(env.DEMO_ALLOWED_HOSTS), ...detectedHosts];
  const allowedHosts = [...new Set([...LOOPBACK_HOSTS, ...extraHosts])];

  const candidates = allowedHosts.flatMap((host) =>
    hasExplicitPort(host)
      ? [`http://${host}`, `https://${host}`]
      : [
          `http://${host}:${port}`,
          `http://${host}:${VITE_DEV_PORT}`,
          `http://${host}`,
          `https://${host}`,
          `https://${host}:${port}`,
        ],
  );
  const allowedOrigins = [...candidates, ...parseCsv(env.DEMO_ALLOWED_ORIGINS)]
    .map(normalizeOrigin)
    .filter((origin): origin is string => origin !== null);

  const viteHostnames = extraHosts.map(extractViteHostname).filter((name): name is string => name !== null);

  return {
    allowedHosts,
    allowedOrigins: [...new Set(allowedOrigins)],
    viteAllowedHosts: viteHostnames.length > 0 ? [...new Set(viteHostnames)] : undefined,
  };
}

export function createDemoOriginGuard(config: OriginGuardConfig): DemoOriginGuard {
  const allowedOriginSet = new Set(config.allowedOrigins);
  const allowedHostSet = new Set<string>();
  for (const rawHost of config.allowedHosts ?? []) {
    const parsed = parseHostAuthority(rawHost);
    if (!parsed) continue;
    allowedHostSet.add(parsed.port === undefined ? parsed.hostname : `${parsed.hostname}:${parsed.port}`);
  }
  const isTrusted = (hostname: string, port: number) =>
    allowedHostSet.has(hostname) || allowedHostSet.has(`${hostname}:${port}`);

  /** The parsed request URL if its authority and the `Host` header name one trusted host. */
  function trustedTarget(request: Request): URL | null {
    if (request.headers.has(FUNNEL_HEADER)) return null;
    let target: URL;
    try {
      target = new URL(request.url);
    } catch {
      return null;
    }
    if (target.protocol !== "http:" && target.protocol !== "https:") return null;
    const rawTargetHost = /^https?:\/\/([^/?#]+)/i.exec(request.url)?.[1];
    const targetAuth = rawTargetHost ? parseHostAuthority(rawTargetHost) : null;
    if (!targetAuth) return null;
    const defaultPort = target.protocol === "https:" ? 443 : 80;
    const targetPort = targetAuth.port ?? defaultPort;
    if (!isTrusted(targetAuth.hostname, targetPort)) return null;

    const hostHeader = request.headers.get("host");
    if (hostHeader !== null) {
      const headerAuth = parseHostAuthority(hostHeader);
      if (!headerAuth) return null;
      if (headerAuth.hostname !== targetAuth.hostname || (headerAuth.port ?? defaultPort) !== targetPort) return null;
    }
    return target;
  }

  function allowsOrigin(rawOrigin: string, target: URL): boolean {
    const origin = parseStrictOrigin(rawOrigin);
    if (!origin) return false;
    if (allowedOriginSet.has(origin.origin)) return true;
    // `tailscale serve` terminates TLS: the browser sends an https: Origin, the proxied request is http:.
    const schemeFits =
      origin.protocol === target.protocol || (origin.protocol === "https:" && target.protocol === "http:");
    return schemeFits && origin.host === target.host;
  }

  return {
    allowsHost: (request) => trustedTarget(request) !== null,
    allowsRequest(request) {
      const target = trustedTarget(request);
      if (!target) return false;
      const origin = request.headers.get("origin");
      if (origin !== null) return allowsOrigin(origin, target);
      if (SAFE_METHODS.has(request.method.toUpperCase())) return true;
      const fetchSite = request.headers.get("sec-fetch-site");
      return fetchSite === null || fetchSite === "same-origin" || fetchSite === "none";
    },
  };
}

const isOriginGuardConfig = (
  value: OriginGuardConfig | Record<string, string | undefined>,
): value is OriginGuardConfig => Array.isArray(value.allowedOrigins);

export function createOriginGuardMiddleware(
  configOrEnv: OriginGuardConfig | Record<string, string | undefined> = process.env,
): OriginGuardMiddleware {
  const guard = createDemoOriginGuard(
    isOriginGuardConfig(configOrEnv) ? configOrEnv : buildOriginGuardConfig(configOrEnv),
  );
  return async (c, next) => {
    if (!guard.allowsRequest(c.req.raw)) {
      return Response.json({ error: "origin_not_allowed" }, { status: 403 });
    }
    await next();
  };
}
