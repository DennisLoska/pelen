import { chmodSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { detectTailscaleHosts } from "../../demo/server/security/tailscale.ts";

const tempDirs: string[] = [];
function tempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "pelen-origin-guard-"));
  tempDirs.push(dir);
  return dir;
}
afterEach(() => {
  vi.unstubAllEnvs();
  for (const dir of tempDirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

const NAME = "demo.example.ts.net";
const IPV4 = "100.64.0.1";
const IPV6 = "fd7a:115c:a1e0::1";

interface Status {
  BackendState?: unknown;
  Self?: unknown;
  CurrentTailnet?: unknown;
}
const status = (overrides: Status = {}): string =>
  JSON.stringify({
    BackendState: "Running",
    Self: { DNSName: `${NAME}.`, TailscaleIPs: [IPV4, IPV6] },
    CurrentTailnet: { MagicDNSSuffix: "example.ts.net" },
    ...overrides,
  });

/** A directory with a `tailscale` command that prints `output`. */
function fakeTailscale(output: string, exitCode = 0): string {
  const dir = tempDir();
  writeFileSync(join(dir, "status.json"), output);
  const command = join(dir, "tailscale");
  writeFileSync(command, `#!/bin/sh\n[ "$*" = "status --json --peers=false" ] || exit 9\ncat "${dir}/status.json"\nexit ${exitCode}\n`);
  chmodSync(command, 0o755);
  return dir;
}

describe("detectTailscaleHosts", () => {
  it("returns the own MagicDNS name and Tailscale IPs as URL authorities", () => {
    expect(detectTailscaleHosts({}, () => status())).toEqual([NAME, IPV4, `[${IPV6}]`]);
    expect(detectTailscaleHosts({ DEMO_TAILSCALE: " auto " }, () => status())).toHaveLength(3);
  });

  it("does not ask Tailscale when it is off", () => {
    const read = vi.fn(() => status());
    expect(detectTailscaleHosts({ DEMO_TAILSCALE: "off" }, read)).toEqual([]);
    expect(read).not.toHaveBeenCalled();
  });

  it("refuses any other mode", () => {
    expect(() => detectTailscaleHosts({ DEMO_TAILSCALE: "on" }, () => status())).toThrow(TypeError);
  });

  it.each([
    ["is not running", status({ BackendState: "Stopped" })],
    ["prints no JSON", "not json"],
    ["prints null", "null"],
    ["reports no machine", JSON.stringify({ BackendState: "Running" })],
  ])("returns nothing when Tailscale %s", (_name, text) => {
    expect(detectTailscaleHosts({}, () => text)).toEqual([]);
  });

  it("returns nothing when the command fails", () => {
    const read = () => {
      throw new Error("spawn tailscale ENOENT");
    };
    expect(detectTailscaleHosts({}, read)).toEqual([]);
  });

  it.each([
    ["a single label", "demo.", "example.ts.net"],
    ["the bare suffix", "example.ts.net.", "example.ts.net"],
    ["another tailnet", "demo.other.ts.net.", "example.ts.net"],
    ["a suffix without a dot before it", "demo-example.ts.net.", "example.ts.net"],
    ["no suffix", "demo.example.ts.net.", ""],
    ["a wildcard", "*.example.ts.net.", "example.ts.net"],
    ["a port", "demo.example.ts.net:80", "example.ts.net"],
    ["a number", 7, "example.ts.net"],
  ])("ignores a DNS name that is %s", (_name, DNSName, MagicDNSSuffix) => {
    const text = status({ Self: { DNSName, TailscaleIPs: [] }, CurrentTailnet: { MagicDNSSuffix } });
    expect(detectTailscaleHosts({}, () => text)).toEqual([]);
  });

  it("lowercases the DNS name", () => {
    const text = status({
      Self: { DNSName: "Demo.Example.ts.net.", TailscaleIPs: [] },
      CurrentTailnet: { MagicDNSSuffix: "Example.ts.net" },
    });
    expect(detectTailscaleHosts({}, () => text)).toEqual([NAME]);
  });

  it("accepts only addresses that Tailscale assigns, in canonical form", () => {
    const TailscaleIPs = [
      "192.0.2.1", "0.0.0.0", "100.64.0.0/10", "100.64.0.42", "fd7a:115c:a1e1::1", "2001:db8::1", "::", "fd7a:115c:a1e0::1%eth0", "FD7A:115C:A1E0:0:0:0:0:2", 7, null,
    ];
    const text = status({ Self: { DNSName: "", TailscaleIPs } });
    expect(detectTailscaleHosts({}, () => text)).toEqual(["100.64.0.42", "[fd7a:115c:a1e0::2]"]);
    // 100.64.0.0/10 ends at 100.127.
    const accepted = [63, 64, 127, 128].filter((octet) =>
      detectTailscaleHosts({}, () => status({ Self: { TailscaleIPs: [`100.${octet}.0.1`] } })).length > 0);
    expect(accepted).toEqual([64, 127]);
  });

  it("runs the tailscale command by default", () => {
    vi.stubEnv("PATH", `${fakeTailscale(status())}${delimiter}${process.env.PATH}`);
    expect(detectTailscaleHosts({})).toEqual([NAME, IPV4, `[${IPV6}]`]);
    vi.stubEnv("PATH", `${fakeTailscale(status(), 1)}${delimiter}${process.env.PATH}`);
    expect(detectTailscaleHosts({})).toEqual([]);
    vi.stubEnv("PATH", tempDir());
    expect(detectTailscaleHosts({})).toEqual([]);
  });
});
