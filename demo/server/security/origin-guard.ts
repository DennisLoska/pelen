export interface OriginGuardConfig {
  allowedHosts: string[] | undefined;
  allowedOrigins: string[];
  viteAllowedHosts: string[] | undefined;
}

const LOOPBACK_HOSTS = ["localhost", "127.0.0.1", "[::1]"] as const;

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
