import { execFileSync } from "node:child_process";
import { isIPv4, isIPv6 } from "node:net";
import { isCanonicalNonIpv6Host } from "./origin-guard.ts";

/** Returns the JSON text of `tailscale status --json --peers=false`; throws if Tailscale is not available. */
export type TailscaleStatusReader = () => string;

const TAILSCALE_IPV6_PREFIX = "[fd7a:115c:a1e0:";

const readTailscaleStatus: TailscaleStatusReader = () =>
  execFileSync("tailscale", ["status", "--json", "--peers=false"], {
    encoding: "utf8",
    timeout: 1000,
    maxBuffer: 1024 * 1024,
    stdio: ["ignore", "pipe", "ignore"],
  });

function asRecord(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === "object" ? (value as Record<string, unknown>) : {};
}

function dnsName(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const name = value.toLowerCase().replace(/\.$/, "");
  return isCanonicalNonIpv6Host(name) ? name : null;
}

/** The full MagicDNS name of this machine. A single-label name is refused: any network can resolve it. */
function ownName(status: Record<string, unknown>): string | null {
  const name = dnsName(asRecord(status.Self).DNSName);
  const suffix = dnsName(asRecord(status.CurrentTailnet).MagicDNSSuffix);
  return name !== null && suffix !== null && name.endsWith(`.${suffix}`) ? name : null;
}

/** The address as a URL authority if it is in one of the two ranges that Tailscale assigns. */
function ownAddress(value: unknown): string | null {
  if (typeof value !== "string") return null;
  if (isIPv4(value)) {
    const [first, second] = value.split(".").map(Number) as [number, number, number, number];
    return first === 100 && second >= 64 && second <= 127 ? value : null;
  }
  if (!isIPv6(value) || value.includes("%")) return null;
  const authority = new URL(`http://[${value}]/`).hostname;
  return authority.startsWith(TAILSCALE_IPV6_PREFIX) ? authority : null;
}

/**
 * Own MagicDNS name and Tailscale IPs as URL authorities (IPv6 bracketed). Empty when off or unavailable.
 * Never log the result: it identifies the tailnet of the operator.
 */
export function detectTailscaleHosts(
  env: Record<string, string | undefined> = process.env,
  readStatus: TailscaleStatusReader = readTailscaleStatus,
): string[] {
  const mode = env.DEMO_TAILSCALE?.trim() || "auto";
  if (mode === "off") return [];
  if (mode !== "auto") throw new TypeError('DEMO_TAILSCALE must be "auto" or "off"');

  let status: Record<string, unknown>;
  try {
    status = asRecord(JSON.parse(readStatus()));
  } catch {
    return [];
  }
  if (status.BackendState !== "Running") return [];
  const addresses = asRecord(status.Self).TailscaleIPs;
  const hosts = [ownName(status), ...(Array.isArray(addresses) ? addresses.map(ownAddress) : [])];
  return [...new Set(hosts.filter((host): host is string => host !== null))];
}
