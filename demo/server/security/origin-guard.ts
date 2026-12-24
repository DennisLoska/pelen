import type { MiddlewareHandler } from "hono";

export interface OriginGuardConfig {
  allowedHosts: string[] | undefined;
  allowedOrigins: string[];
  viteAllowedHosts: string[] | undefined;
}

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

function parseStrictOrigin(raw: string): string | null {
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
    return parsed.origin;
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

export function buildOriginGuardConfig(
  env: Record<string, string | undefined> = process.env,
): OriginGuardConfig {
  const portRaw = env.DEMO_PORT?.trim() || env.PORT?.trim() || "4173";
  const port = /^\d+$/.test(portRaw) ? portRaw : "4173";

  const configuredHosts = parseCsv(env.DEMO_ALLOWED_HOSTS);
  const configuredOrigins = parseCsv(env.DEMO_ALLOWED_ORIGINS);

  const origins = new Set<string>();
  for (const host of LOOPBACK_HOSTS) {
    for (const candidate of [`http://${host}:${port}`, `http://${host}:5173`, `https://${host}`]) {
      const normalized = normalizeOrigin(candidate);
      if (normalized) origins.add(normalized);
    }
  }

  for (const host of configuredHosts) {
    const candidates = hasExplicitPort(host)
      ? [`http://${host}`, `https://${host}`]
      : [`http://${host}:${port}`, `http://${host}`, `https://${host}`];
    for (const candidate of candidates) {
      const normalized = normalizeOrigin(candidate);
      if (normalized) origins.add(normalized);
    }
  }

  for (const raw of configuredOrigins) {
    const normalized = normalizeOrigin(raw);
    if (normalized) origins.add(normalized);
  }

  const allowedHosts = [...new Set([...LOOPBACK_HOSTS, ...configuredHosts])];
  const viteHostnames = configuredHosts
    .map(extractViteHostname)
    .filter((name): name is string => name !== null);
  const viteAllowedHosts = viteHostnames.length > 0 ? [...new Set(viteHostnames)] : undefined;

  return {
    allowedHosts,
    allowedOrigins: [...origins],
    viteAllowedHosts,
  };
}

export function createOriginGuardMiddleware(
  env: Record<string, string | undefined> = process.env,
): MiddlewareHandler {
  const config = buildOriginGuardConfig(env);
  const allowedOriginSet = new Set(config.allowedOrigins);
  const allowedHostSet = new Set<string>();
  for (const rawHost of config.allowedHosts ?? []) {
    const parsed = parseHostAuthority(rawHost);
    if (!parsed) continue;
    allowedHostSet.add(parsed.port === undefined ? parsed.hostname : `${parsed.hostname}:${parsed.port}`);
  }

  return async (c, next) => {
    const reject = () => c.json({ error: "origin_not_allowed" }, 403);

    let target: URL;
    try {
      target = new URL(c.req.url);
    } catch {
      return reject();
    }
    if (target.protocol !== "http:" && target.protocol !== "https:") {
      return reject();
    }
    const rawTargetHost = /^https?:\/\/([^/?#]+)/i.exec(c.req.url)?.[1];
    if (!rawTargetHost) return reject();
    const targetAuth = parseHostAuthority(rawTargetHost);
    if (!targetAuth) return reject();
    const defaultPort = target.protocol === "https:" ? 443 : 80;
    const targetPort = targetAuth.port ?? defaultPort;
    if (!allowedHostSet.has(targetAuth.hostname) && !allowedHostSet.has(`${targetAuth.hostname}:${targetPort}`)) {
      return reject();
    }

    const hostHeader = c.req.header("host");
    if (hostHeader !== undefined) {
      const headerAuth = parseHostAuthority(hostHeader);
      if (!headerAuth) return reject();
      const headerPort = headerAuth.port ?? defaultPort;
      if (!allowedHostSet.has(headerAuth.hostname) && !allowedHostSet.has(`${headerAuth.hostname}:${headerPort}`)) {
        return reject();
      }
      if (headerAuth.hostname !== targetAuth.hostname || headerPort !== targetPort) {
        return reject();
      }
    }

    const originHeader = c.req.header("origin");
    if (originHeader !== undefined) {
      const origin = parseStrictOrigin(originHeader);
      if (!origin) return reject();
      const sameOrigin = origin === target.origin;
      if (!allowedOriginSet.has(origin) && !sameOrigin) {
        return reject();
      }
    } else if (!SAFE_METHODS.has(c.req.method.toUpperCase())) {
      const fetchSite = c.req.header("sec-fetch-site");
      if (fetchSite !== undefined && fetchSite !== "same-origin" && fetchSite !== "none") {
        return reject();
      }
    }

    await next();
  };
}
