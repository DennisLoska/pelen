# Tailscale Demo Access and PR Verification Media Implementation Plan

> **For agentic workers:** REQUIRED SKILL: invoke the dispatch skill via the skill tool to implement this plan task-by-task. Execution is subagent-driven only: never execute inline. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make the Pelenloth demo work over Tailscale without configuration while it rejects every untrusted host, and publish inspected V3 and V4 media so that PRs and final replies show it.

**Auto-approved:** auto-approve: true

**Architecture:** The demo asks the local `tailscale` command once for its own names and builds one trusted host list for the API, static pages, Vite dev and the kit's Origin Guard. `scripts/lib/verification-media.mjs` selects, scans, publishes and renders Verification Media; `scripts/publish-media.mjs` pushes it to the append-only Media Branch with Git plumbing in a temporary bare repository and writes local Media Receipts. `verify:check` stays offline and compares receipts, run manifests and the media block in the PR text.

**Tech Stack:** TypeScript, Hono, Vite 8, Node.js >= 22.13 built-ins (`node:zlib` `crc32`, `node:child_process`), Git plumbing, Vitest 5

**Spec:** `docs/specs/2026-12-24-tailscale-demo-and-pr-media-design.md` · **ADR:** `docs/adr/0027-verification-media-branch.md`

---

## Global rules

- Before Task 1, run `npm ci`, `npm run build` and `npm --prefix demo ci`. The `integration` project resolves `@pelen/kit*` to `dist/`.
- Run the tasks in order. Each one builds on the files of the one before.
- `Create` blocks hold the whole file. `Edit` blocks are unified diffs against the state after the previous step: apply them with `git apply`, or by hand if a file has moved on.
- Never write a real tailnet name, Tailscale IP or LAN address into code, tests, docs, commits or evidence. Use `demo.example.ts.net`, `100.64.0.1` and `100.64.0.42`.
- `demo/` keeps zero test files, test dependencies and `test` scripts. `@pelen/kit` exports do not change.
- No test may reach GitHub. Tasks 4 and 6 push to local bare repositories in temporary directories.
- V7 (live provider, release, deploy) is not authorized.
- Use the `GLOSSARY.md` terms exactly: Origin Guard, Live Verification Baseline, Demo Surface, Verification Matrix, Verification Evidence, Verification Media, Media Branch, Media Receipt.

## File Structure

| File | Task | Responsibility |
| --- | --- | --- |
| `demo/server/security/tailscale.ts` | 1 | Own MagicDNS name and Tailscale IPs from `tailscale status` |
| `demo/server/security/origin-guard.ts` | 1, 2 | Trusted hosts and origins; host, Funnel and Origin checks |
| `demo/server/app.ts`, `demo/server/main.ts`, `demo/vite.config.ts` | 2 | Wiring for the API, static pages and Vite dev |
| `scripts/lib/demo-server.mjs` | 2 | Verification servers run with `DEMO_TAILSCALE=off` |
| `scripts/lib/verification-media.mjs`, `.d.mts` | 3, 4 | Selection, scan, receipts, Markdown, publishing |
| `scripts/lib/verification-evidence.mjs`, `.d.mts` | 5, 7 | `planMedia`, and the media rules of `verify:check` |
| `scripts/publish-media.mjs`, `.d.mts`, `package.json` | 6 | The `verify:publish-media` command |
| `scripts/verify-demo.mjs`, `.d.mts` | 6 | Recorded `media` temp directory, hint after a run |
| `scripts/lib/verification-matrix.mjs`, `scripts/guardrails.mjs` | 8 | Matrix rows and path rule; no tracked media |
| `AGENTS.md`, `demo/README.md`, `demo/.env.example`, `.agents/skills/pelen-verify/SKILL.md`, `.agents/skills/pelen-demo-e2e/SKILL.md` | 2, 8 | Documentation |
| `tests/integration/demo-origin-guard.test.ts` | 1, 2 | Detection, guard, and both real servers |
| `tests/scripts/verification-media.test.ts` | 3, 4, 6 | Library, plumbing and command |

### Task 1: Tailscale self-detection

Finds this machine's own full MagicDNS name and Tailscale IPs, the only Tailscale hosts the demo's **Origin Guard** may trust. The seam is `TailscaleStatusReader`: tests pass the status text, or put a fake `tailscale` command on `PATH`. The result is never logged.

**Files:**
- Modify: `demo/server/security/origin-guard.ts:22`
- Create: `demo/server/security/tailscale.ts`
- Test: `tests/integration/demo-origin-guard.test.ts` (new)

- [ ] **Step 1: Write the failing tests**

Create `tests/integration/demo-origin-guard.test.ts`:

```ts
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
```

- [ ] **Step 2: Run the tests to verify they fail**

Run:

```sh
npx vitest run --project integration tests/integration/demo-origin-guard.test.ts
```

Expected: FAIL, `Cannot find module '../../demo/server/security/tailscale.ts'`.

- [ ] **Step 3: Implement**

`origin-guard.ts` only exports its existing canonical-host rule here. Task 2 changes the rest of that file.

Edit `demo/server/security/origin-guard.ts`:

```diff
diff --git a/demo/server/security/origin-guard.ts b/demo/server/security/origin-guard.ts
--- a/demo/server/security/origin-guard.ts
+++ b/demo/server/security/origin-guard.ts
@@ -19,7 +19,8 @@ interface ParsedAuthority {
   readonly port: number | undefined;
 }
 
-function isCanonicalNonIpv6Host(host: string): boolean {
+/** A lowercase DNS name or a dotted IPv4 address, exactly as `URL.hostname` prints it. */
+export function isCanonicalNonIpv6Host(host: string): boolean {
   if (CANONICAL_IPV4_RE.test(host)) {
     return host.split(".").every((octet) => Number(octet) <= 255);
   }
```

Create `demo/server/security/tailscale.ts`:

```ts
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
```

- [ ] **Step 4: Run the tests, typecheck and lint**

Run:

```sh
npx vitest run --project integration tests/integration/demo-origin-guard.test.ts
npm --prefix demo run typecheck
npx tsc --noEmit -p tests/integration/tsconfig.json
npx eslint demo tests/integration
```

Expected: 19 tests pass; typecheck and lint print no errors.

- [ ] **Step 5: Commit**

```sh
git add tests/integration/demo-origin-guard.test.ts \
  demo/server/security/origin-guard.ts \
  demo/server/security/tailscale.ts
git commit -m "feat(demo): detect own Tailscale hosts"
```

### Task 2: Demo Origin Guard for Tailscale, pages and Vite dev

Builds one trusted host list for `/api/*`, the static pages, Vite dev and the kit's own **Origin Guard** (`createPelenServer({ csrf })` gets the same two lists). It accepts an `https:` `Origin` on an `http:` request for the same host and port, and rejects Funnel. Verification servers of the **Live Verification Baseline** set `DEMO_TAILSCALE=off`.

Three details that are easy to get wrong:

- `origin-guard.ts` must not import from `hono`, not even a type. CI runs the root typecheck and tests without `demo/node_modules`, so the file declares the small middleware type it needs. For the same reason the two tests that start real servers skip themselves when the demo is not installed. Run them locally: they are the only proof of the wiring in `main.ts` and `vite.config.ts`.
- A Funnel request carries this machine's trusted name, so Vite's own Host check lets it in. The `pelenloth-reject-funnel` plugin closes that gap for pages in dev (spec invariant 4).
- A listen address has no brackets, but a URL has. `main.ts` and `vite.config.ts` strip them from `DEMO_HOST=[::1]`.

**Files:**
- Modify: `demo/.env.example:15`
- Modify: `demo/README.md:89-97`
- Modify: `demo/server/app.ts:30-221`
- Modify: `demo/server/main.ts:4-140`
- Modify: `demo/server/security/origin-guard.ts:1-231`
- Modify: `demo/vite.config.ts:7-24`
- Modify: `scripts/lib/demo-server.mjs:49`
- Test: `tests/integration/demo-origin-guard.test.ts:1-119`
- Test: `tests/integration/demo-server.test.ts:19-118`

- [ ] **Step 1: Write the failing tests**

Edit `tests/integration/demo-origin-guard.test.ts`:

```diff
diff --git a/tests/integration/demo-origin-guard.test.ts b/tests/integration/demo-origin-guard.test.ts
--- a/tests/integration/demo-origin-guard.test.ts
+++ b/tests/integration/demo-origin-guard.test.ts
@@ -1,7 +1,13 @@
-import { chmodSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
+import { spawn } from "node:child_process";
+import { chmodSync, existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
+import { request as httpRequest } from "node:http";
 import { tmpdir } from "node:os";
 import { delimiter, join } from "node:path";
+import { fileURLToPath } from "node:url";
 import { afterEach, describe, expect, it, vi } from "vitest";
+import {
+  buildOriginGuardConfig, createDemoOriginGuard, createOriginGuardMiddleware, untrustedHostResponse,
+} from "../../demo/server/security/origin-guard.ts";
 import { detectTailscaleHosts } from "../../demo/server/security/tailscale.ts";
 
 const tempDirs: string[] = [];
@@ -117,3 +123,211 @@ describe("detectTailscaleHosts", () => {
     expect(detectTailscaleHosts({})).toEqual([]);
   });
 });
+
+describe("buildOriginGuardConfig", () => {
+  it("trusts only loopback by default", () => {
+    const config = buildOriginGuardConfig({});
+    expect(config.allowedHosts).toEqual(["localhost", "127.0.0.1", "[::1]"]);
+    expect(config.viteAllowedHosts).toBeUndefined();
+    expect(config.allowedOrigins).toEqual(expect.arrayContaining(["http://localhost:4173", "http://127.0.0.1:5173"]));
+  });
+
+  it("derives every origin of a host without a port, once", () => {
+    const { allowedHosts, allowedOrigins, viteAllowedHosts } = buildOriginGuardConfig({ DEMO_PORT: "8080" }, [NAME]);
+    expect(allowedHosts).toContain(NAME);
+    expect(viteAllowedHosts).toEqual([NAME]);
+    expect(allowedOrigins.filter((origin) => origin.includes(NAME))).toEqual([
+      `http://${NAME}:8080`, `http://${NAME}:5173`, `http://${NAME}`, `https://${NAME}`, `https://${NAME}:8080`,
+    ]);
+    expect(new Set(allowedOrigins).size).toBe(allowedOrigins.length);
+  });
+
+  it("keeps an explicit port exact", () => {
+    const { allowedOrigins } = buildOriginGuardConfig({ DEMO_ALLOWED_HOSTS: "box:9000", DEMO_ALLOWED_ORIGINS: "https://a.example" });
+    expect(allowedOrigins.filter((origin) => origin.includes("box"))).toEqual(["http://box:9000", "https://box:9000"]);
+    expect(allowedOrigins).toContain("https://a.example");
+  });
+
+  it.each([
+    ["100.64.0.1", "100.64.0.1", "100.64.0.1"],
+    ["fd7a:115c:a1e0::1", "[fd7a:115c:a1e0::1]", "fd7a:115c:a1e0::1"],
+    ["[fd7a:115c:a1e0::1]", "[fd7a:115c:a1e0::1]", "fd7a:115c:a1e0::1"],
+    ["demo.example.ts.net", "demo.example.ts.net", "demo.example.ts.net"],
+  ])("trusts the bind address %s", (DEMO_HOST, host, viteHost) => {
+    const config = buildOriginGuardConfig({ DEMO_HOST });
+    expect(config.allowedHosts).toEqual(["localhost", "127.0.0.1", "[::1]", host]);
+    expect(config.viteAllowedHosts).toEqual([viteHost]);
+    expect(config.allowedOrigins).toContain(`http://${host}:5173`);
+  });
+
+  it.each(["0.0.0.0", "::", "[::]", "0:0:0:0:0:0:0:0", "*", "100.64.0.0/10", "box:80", " "])(
+    "never trusts the bind address %j",
+    (DEMO_HOST) => {
+      expect(buildOriginGuardConfig({ DEMO_HOST }).allowedHosts).toEqual(["localhost", "127.0.0.1", "[::1]"]);
+    },
+  );
+});
+
+describe("createDemoOriginGuard", () => {
+  const guard = createDemoOriginGuard(buildOriginGuardConfig({ DEMO_ALLOWED_HOSTS: "box:9000" }, [NAME, IPV4, `[${IPV6}]`]));
+  const request = (url: string, headers: Record<string, string> = {}, method = "GET") => new Request(url, { method, headers });
+
+  it.each([
+    "http://127.0.0.1:4173/", "http://localhost/", `http://${NAME}/`, `http://${NAME}:8443/`, `http://${IPV4}:5173/`,
+    `http://[${IPV6}]:4173/`, "http://box:9000/",
+  ])("allows the host of %s", (url) => {
+    expect(guard.allowsHost(request(url, { host: new URL(url).host }))).toBe(true);
+    expect(guard.allowsRequest(request(url, { host: new URL(url).host }))).toBe(true);
+  });
+
+  it.each([
+    ["DNS rebinding", "http://rebind.example/", {}],
+    ["another machine of the tailnet", "http://other.example.ts.net/", {}],
+    ["another Tailscale address", "http://100.64.0.42/", {}],
+    ["a short name", "http://demo/", {}],
+    ["another port of an exact authority", "http://box:9001/", {}],
+    ["a Host header that differs from the URL", `http://${NAME}/`, { host: "rebind.example" }],
+    ["a Host header with another port", `http://${NAME}:4173/`, { host: `${NAME}:4174` }],
+    ["a forwarded host", "http://rebind.example/", { "x-forwarded-host": NAME, "x-forwarded-proto": "https" }],
+    ["a Tailscale identity", "http://rebind.example/", { "tailscale-user-login": "someone@example.com" }],
+    ["Funnel", `http://${NAME}/`, { "tailscale-funnel-request": "?1" }],
+    ["Funnel on loopback", "http://127.0.0.1:4173/", { "tailscale-funnel-request": "?1" }],
+  ])("rejects %s for every method", (_name, url, headers) => {
+    for (const method of ["GET", "HEAD", "OPTIONS", "POST"]) {
+      const candidate = request(url, { host: new URL(url).host, ...headers }, method);
+      expect(guard.allowsHost(candidate)).toBe(false);
+      expect(guard.allowsRequest(candidate)).toBe(false);
+    }
+  });
+
+  it.each([
+    ["the page behind tailscale serve", `http://${NAME}/`, `https://${NAME}`, true],
+    ["tailscale serve on another port", `http://${NAME}:8443/`, `https://${NAME}:8443`, true],
+    ["the page on the Tailscale IP", `http://${IPV4}:9999/`, `http://${IPV4}:9999`, true],
+    ["the Vite port", `http://${IPV4}:4173/`, `http://${IPV4}:5173`, true],
+    ["a downgrade to http", `https://${NAME}:8443/`, `http://${NAME}:8443`, false],
+    ["another port", `http://${NAME}:8443/`, `https://${NAME}:9443`, false],
+    ["another machine", `http://${NAME}/`, "https://other.example.ts.net", false],
+    ["a foreign site", "http://127.0.0.1:4173/", "https://rebind.example", false],
+    ["an opaque origin", `http://${NAME}/`, "null", false],
+    ["an origin with a path", `http://${NAME}/`, `https://${NAME}/x`, false],
+  ])("checks the Origin of %s", (_name, url, origin, allowed) => {
+    for (const method of ["GET", "POST"]) {
+      expect(guard.allowsRequest(request(url, { host: new URL(url).host, origin }, method))).toBe(allowed);
+    }
+    expect(guard.allowsHost(request(url, { origin }))).toBe(true);
+  });
+
+  it("uses Sec-Fetch-Site for an unsafe method without an Origin", () => {
+    const allows = (method: string, site?: string) =>
+      guard.allowsRequest(request(`http://${NAME}/`, site === undefined ? {} : { "sec-fetch-site": site }, method));
+    expect([allows("POST"), allows("POST", "same-origin"), allows("POST", "none")]).toEqual([true, true, true]);
+    expect([allows("POST", "cross-site"), allows("DELETE", "same-site")]).toEqual([false, false]);
+    expect(allows("GET", "cross-site")).toBe(true);
+  });
+});
+
+describe("createOriginGuardMiddleware", () => {
+  const respond = async (middleware: ReturnType<typeof createOriginGuardMiddleware>, url: string) => {
+    const next = vi.fn(async () => {});
+    const response = await middleware({ req: { raw: new Request(url) } }, next);
+    return { status: response?.status, body: await response?.json(), passed: next.mock.calls.length };
+  };
+  const rejected = { status: 403, body: { error: "origin_not_allowed" }, passed: 0 };
+  const passed = { status: undefined, body: undefined, passed: 1 };
+
+  it("accepts a config or an environment", async () => {
+    const fromConfig = createOriginGuardMiddleware(buildOriginGuardConfig({}, [NAME]));
+    expect(await respond(fromConfig, `http://${NAME}/api/health`)).toEqual(passed);
+    const fromEnv = createOriginGuardMiddleware({ DEMO_ALLOWED_HOSTS: "box" });
+    expect(await respond(fromEnv, "http://box/api/health")).toEqual(passed);
+    expect(await respond(fromEnv, `http://${NAME}/api/health`)).toEqual(rejected);
+  });
+});
+
+it("answers an untrusted host with static text", async () => {
+  const response = untrustedHostResponse();
+  expect(response.status).toBe(403);
+  expect(Object.fromEntries(response.headers)).toMatchObject({
+    "content-type": "text/plain; charset=utf-8", "x-content-type-options": "nosniff", "cache-control": "no-store",
+  });
+  expect(await response.text()).toMatch(/^This host is not trusted by the demo server\. .*DEMO_ALLOWED_HOSTS \(see demo\/README\.md\)\.$/);
+});
+
+// The root `npm ci` does not install the demo, so its servers only start where `npm --prefix demo ci` ran.
+const demoRoot = fileURLToPath(new URL("../../demo", import.meta.url));
+describe.skipIf(!existsSync(join(demoRoot, "node_modules/hono")))("demo servers", () => {
+  interface Reply { status: number; type: string; text: string }
+  /** `fetch` cannot set a Host header. */
+  const send = (port: number, path: string, headers: Record<string, string>, method = "GET") =>
+    new Promise<Reply>((done, fail) => {
+      const outgoing = httpRequest({ host: "127.0.0.1", port, path, method, headers }, (incoming) => {
+        let text = "";
+        incoming.setEncoding("utf8").on("data", (chunk: string) => (text += chunk));
+        incoming.on("end", () => done({ status: incoming.statusCode ?? 0, type: incoming.headers["content-type"] ?? "", text }));
+      });
+      outgoing.on("error", fail).end();
+    });
+
+  /** Starts one server with a fake `tailscale`, and stops it afterwards. */
+  async function withServer(args: string[], ready: RegExp, use: (port: number, output: () => string) => Promise<void>) {
+    const dir = tempDir();
+    const child = spawn(process.execPath, args, {
+      cwd: demoRoot,
+      env: {
+        PATH: `${fakeTailscale(status())}${delimiter}${process.env.PATH}`, HOME: dir, DEMO_PORT: "0",
+        OPENCODE_AUTH_FILE: join(dir, "none.json"), PELENLOTH_DB_PATH: join(dir, "demo.db"),
+        PELENLOTH_ATTACHMENTS_DIR: join(dir, "attachments"), NO_COLOR: "1",
+      },
+      stdio: ["ignore", "pipe", "pipe"],
+    });
+    const exited = new Promise((done) => child.once("exit", done));
+    let output = "";
+    try {
+      const port = await new Promise<number>((done, fail) => {
+        for (const stream of [child.stdout, child.stderr]) {
+          stream.setEncoding("utf8").on("data", (chunk: string) => {
+            output += chunk;
+            const match = ready.exec(output);
+            if (match) done(Number(match[1]));
+          });
+        }
+        void exited.then(() => fail(new Error(`the server stopped: ${output}`)));
+      });
+      await use(port, () => output);
+    } finally {
+      child.kill("SIGTERM");
+      await exited;
+    }
+  }
+
+  const funnel = { "tailscale-funnel-request": "?1" };
+
+  it("serves pages and the API to its own Tailscale name only", async () => {
+    await withServer(["--experimental-strip-types", "server/main.ts"], /listening on http:\/\/127\.0\.0\.1:(\d+)/, async (port, output) => {
+      const proxied = { host: NAME, origin: `https://${NAME}` };
+      expect(await send(port, "/api/health", proxied)).toMatchObject({ status: 200 });
+      expect((await send(port, "/api/trpc/none", { ...proxied, "content-type": "application/json" }, "POST")).status).not.toBe(403);
+      expect((await send(port, "/", { host: NAME })).text).not.toContain("not trusted");
+      for (const headers of [{ host: "rebind.example" }, { host: "100.64.0.42" }, { host: NAME, ...funnel }]) {
+        expect(await send(port, "/api/health", headers)).toMatchObject({ status: 403, text: '{"error":"origin_not_allowed"}' });
+        expect(await send(port, "/", headers)).toEqual({
+          status: 403, type: "text/plain; charset=utf-8", text: expect.stringContaining("not trusted by the demo server"),
+        });
+      }
+      expect(output()).not.toContain(NAME);
+    });
+  });
+
+  it("applies the same rules in Vite dev", async () => {
+    const args = ["node_modules/vite/bin/vite.js", "--port", "0", "--strictPort"];
+    await withServer(args, /http:\/\/127\.0\.0\.1:(\d+)/, async (port) => {
+      expect((await send(port, "/", { host: NAME, accept: "text/html" })).status).toBe(200);
+      expect((await send(port, "/api/health", { host: NAME, origin: `https://${NAME}` })).status).toBe(200);
+      for (const path of ["/", "/api/health"]) {
+        expect((await send(port, path, { host: NAME, accept: "text/html", ...funnel })).status).toBe(403);
+        expect((await send(port, path, { host: "rebind.example", accept: "text/html" })).status).toBe(403);
+      }
+    });
+  });
+});
```

Edit `tests/integration/demo-server.test.ts`:

```diff
diff --git a/tests/integration/demo-server.test.ts b/tests/integration/demo-server.test.ts
--- a/tests/integration/demo-server.test.ts
+++ b/tests/integration/demo-server.test.ts
@@ -17,6 +17,7 @@ const hostile = {
   PATH: process.env.PATH, HOME: "/home/real", OPENAI_API_KEY: secret, ANTHROPIC_API_KEY: secret, GEMINI_API_KEY: secret,
   GOOGLE_API_KEY: secret, OPENCODE_API_KEY: secret, OPENCODE_GO_API_KEY: secret, OPENCODE_AUTH_FILE: "/home/real/auth.json",
   LMSTUDIO_BASE_URL: "http://localhost:1234", NODE_OPTIONS: "--env-file=.env", PELENLOTH_DB_PATH: "/home/real/db", DEMO_HOST: "0.0.0.0",
+  DEMO_TAILSCALE: "auto",
 };
 
 const FAKE = (extra = "") => `
@@ -83,7 +84,7 @@ describe("environment", () => {
   it("passes only the allowlist", () => {
     expect(buildServerEnv({ hostEnv: hostile, tempDir: "/t" })).toEqual({
       PATH: hostile.PATH, HOME: "/t/home", OPENCODE_AUTH_FILE: "/t/home/opencode-auth.json", DEMO_HOST: "127.0.0.1",
-      DEMO_PORT: "0", PELENLOTH_DB_PATH: "/t/pelenloth.db", PELENLOTH_ATTACHMENTS_DIR: "/t/attachments", TZ: "UTC", LANG: "C.UTF-8",
+      DEMO_PORT: "0", DEMO_TAILSCALE: "off", PELENLOTH_DB_PATH: "/t/pelenloth.db", PELENLOTH_ATTACHMENTS_DIR: "/t/attachments", TZ: "UTC", LANG: "C.UTF-8",
     });
   });
 
@@ -115,7 +116,7 @@ describe("lifecycle", () => {
     expect(demo.tempDir.startsWith(`${testTmp}/`)).toBe(true);
     const childEnv = JSON.parse(readFileSync(`${demo.dbPath}.env.json`, "utf8")) as Record<string, string>;
     const allowedEnvNames = new Set([
-      "PATH", "TMPDIR", "HOME", "OPENCODE_AUTH_FILE", "DEMO_HOST", "DEMO_PORT",
+      "PATH", "TMPDIR", "HOME", "OPENCODE_AUTH_FILE", "DEMO_HOST", "DEMO_PORT", "DEMO_TAILSCALE",
       "PELENLOTH_DB_PATH", "PELENLOTH_ATTACHMENTS_DIR", "TZ", "LANG",
     ]);
     expect(JSON.stringify(childEnv)).not.toContain(secret);
```

- [ ] **Step 2: Run the tests to verify they fail**

Run:

```sh
npx vitest run --project integration tests/integration/demo-origin-guard.test.ts tests/integration/demo-server.test.ts
```

Expected: FAIL. `demo-origin-guard.test.ts` stops with `createDemoOriginGuard is not a function`; in `demo-server.test.ts`, "passes only the allowlist" misses `DEMO_TAILSCALE`.

- [ ] **Step 3: Implement**

Edit `demo/.env.example`:

```diff
diff --git a/demo/.env.example b/demo/.env.example
--- a/demo/.env.example
+++ b/demo/.env.example
@@ -13,6 +13,8 @@ DEMO_HOST=127.0.0.1
 DEMO_PORT=4173
 DEMO_ALLOWED_HOSTS=
 DEMO_ALLOWED_ORIGINS=
+# auto trusts this machine's own Tailscale name and IPs; off disables the detection
+DEMO_TAILSCALE=auto
 
 # Local SQLite database and attachment storage (gitignored)
 PELENLOTH_DB_PATH=./data/pelenloth.db
```

Edit `demo/README.md`:

````diff
diff --git a/demo/README.md b/demo/README.md
--- a/demo/README.md
+++ b/demo/README.md
@@ -86,15 +86,36 @@ During CI, `npm --prefix demo run build` runs with synthetic **Canary Keys** in
 
 ## Loopback default & LAN/Tailscale access
 
-Pelenloth binds to `127.0.0.1` (loopback) by default and enforces an Origin Guard on `/api/*`. It is a local development and verification app, not an authenticated multi-user service.
+Pelenloth binds to `127.0.0.1` (loopback) by default. Its Origin Guard answers only trusted hosts, for pages and `/api/*` alike, and rejects everything else with `403`. It is a local development and verification app, not an authenticated multi-user service: everyone in your tailnet who can reach it can use it, so limit access with Tailscale ACLs.
 
-- **Recommended remote access**: Keep Pelenloth bound to `127.0.0.1` and expose it over your tailnet with `tailscale serve`.
-- **Direct LAN/Tailscale binding**: Configure these optional server-side variables in your shell or `demo/.env`:
-  - `DEMO_HOST` — bind address (default `127.0.0.1`).
-  - `DEMO_PORT` — standalone server port (default `4173`; falls back to `PORT`).
-  - `DEMO_ALLOWED_HOSTS` — comma-separated exact trusted hostnames (for example `demo.example.ts.net`).
-  - `DEMO_ALLOWED_ORIGINS` — comma-separated exact trusted `http://` or `https://` origins.
-- Never commit personal tailnet hostnames or local network addresses.
+At startup the demo asks the local `tailscale` command for this machine's own full MagicDNS name and Tailscale IPs, and trusts exactly these. No other `*.ts.net` name or Tailscale address is trusted, and the detected names are never logged.
+
+**Recommended: `tailscale serve`.** Keep the demo on loopback and let Tailscale terminate HTTPS:
+
+```sh
+npm run demo
+tailscale serve --bg 5173    # or 4173 for `npm --prefix demo run start`
+```
+
+Then open `https://demo.example.ts.net`, with the full name of your machine.
+
+**Direct binding.** Bind to the Tailscale IP of the machine:
+
+```sh
+DEMO_HOST=100.64.0.1 npm run demo
+```
+
+Then open `http://100.64.0.1:5173` or `http://demo.example.ts.net:5173`.
+
+Optional server-side variables, in your shell or `demo/.env`:
+
+- `DEMO_HOST`: bind address (default `127.0.0.1`). A concrete address is trusted automatically, a wildcard such as `0.0.0.0` is not.
+- `DEMO_PORT`: standalone server port (default `4173`; falls back to `PORT`).
+- `DEMO_ALLOWED_HOSTS`: comma-separated exact `host` or `host:port` entries to trust as well, such as a LAN IP or the short name of the machine. Short names are not trusted by default, because any network can resolve them.
+- `DEMO_ALLOWED_ORIGINS`: comma-separated exact `http://` or `https://` origins. Tailscale does not need it.
+- `DEMO_TAILSCALE`: `auto` (default) detects the Tailscale names of this machine, `off` does not.
+
+Tailscale Funnel is not supported: requests from the public internet get `403`. Restart the demo after the machine joins a tailnet or gets a new name. Never commit personal tailnet hostnames or local network addresses.
 
 ## Resetting local state
 
````

Edit `demo/server/app.ts`:

```diff
diff --git a/demo/server/app.ts b/demo/server/app.ts
--- a/demo/server/app.ts
+++ b/demo/server/app.ts
@@ -27,8 +27,14 @@ import {
 } from "./db/pelen-stores.ts";
 import { createTodoRepo } from "./db/todo-repo.ts";
 import { createPelenlothEval } from "./eval/setup.ts";
-import { buildOriginGuardConfig, createOriginGuardMiddleware } from "./security/origin-guard.ts";
+import {
+  buildOriginGuardConfig,
+  createDemoOriginGuard,
+  createOriginGuardMiddleware,
+  type DemoOriginGuard,
+} from "./security/origin-guard.ts";
 import { createRedactor } from "./security/redact.ts";
+import { detectTailscaleHosts } from "./security/tailscale.ts";
 import { createAppTrpcRouter } from "./trpc.ts";
 
 export const DEMO_BASELINE_SENTINEL = DEMO_SENTINEL;
@@ -36,6 +42,8 @@ const DEFAULT_ATTACHMENTS_DIR = resolve(import.meta.dirname, "../data/attachment
 
 export interface PelenlothApp {
   app: Hono;
+  /** Whether the server may answer this host at all; for files served outside `/api`. */
+  allowsHost: DemoOriginGuard["allowsHost"];
   close: () => void;
 }
 
@@ -50,8 +58,9 @@ export async function createApp(env: AppEnv = process.env): Promise<PelenlothApp
     throw new Error("Missing demo baseline sentinel.");
   }
   const redactor = createRedactor(env);
-  const originGuard = buildOriginGuardConfig(env);
-  const originGuardMiddleware = createOriginGuardMiddleware(env);
+  const originGuard = buildOriginGuardConfig(env, detectTailscaleHosts(env));
+  const demoOriginGuard = createDemoOriginGuard(originGuard);
+  const originGuardMiddleware = createOriginGuardMiddleware(originGuard);
   const db = await openDatabase(env.PELENLOTH_DB_PATH);
   try {
     const todoRepo = createTodoRepo(db, { redactor });
@@ -218,7 +227,7 @@ export async function createApp(env: AppEnv = process.env): Promise<PelenlothApp
       db.close();
     }
 
-    return { app, close };
+    return { app, allowsHost: demoOriginGuard.allowsHost, close };
   } catch (error) {
     db.close();
     throw error;
```

Edit `demo/server/main.ts`:

```diff
diff --git a/demo/server/main.ts b/demo/server/main.ts
--- a/demo/server/main.ts
+++ b/demo/server/main.ts
@@ -2,6 +2,7 @@ import { readFile, realpath, stat } from "node:fs/promises";
 import { extname, resolve, sep } from "node:path";
 import type { Context } from "hono";
 import { createApp } from "./app.ts";
+import { untrustedHostResponse } from "./security/origin-guard.ts";
 import { createRedactor } from "./security/redact.ts";
 
 // Production entry (`start` script): serves /api/* plus the built app from dist/ on Bun, Deno or Node.
@@ -127,17 +128,19 @@ async function handleStatic(c: Context): Promise<Response> {
   return c.notFound();
 }
 
-const hostname = process.env.DEMO_HOST?.trim() || process.env.HOST?.trim() || "127.0.0.1";
+// A listen address has no brackets, unlike the same address in a URL.
+const hostname = (process.env.DEMO_HOST?.trim() || process.env.HOST?.trim() || "127.0.0.1").replace(/^\[|\]$/g, "");
+const urlHostname = hostname.includes(":") ? `[${hostname}]` : hostname;
 const port = Number(process.env.DEMO_PORT?.trim() || process.env.PORT?.trim() || "4173");
 if (!Number.isInteger(port) || port < 0 || port > 65535) {
   throw new Error("DEMO_PORT/PORT must be an integer from 0 to 65535");
 }
 
 const redactor = createRedactor(process.env);
-const { app, close } = await createApp(process.env);
-const announce = (actual: number) => redactor.logInfo(`pelenloth listening on http://${hostname}:${actual}`);
+const { app, allowsHost, close } = await createApp(process.env);
+const announce = (actual: number) => redactor.logInfo(`pelenloth listening on http://${urlHostname}:${actual}`);
 
-app.on(["GET", "HEAD"], "*", handleStatic);
+app.on(["GET", "HEAD"], "*", (c) => (allowsHost(c.req.raw) ? handleStatic(c) : untrustedHostResponse()));
 
 const SHUTDOWN_TIMEOUT_MS = 2_000;
 let stopServer: (() => void | Promise<void>) | undefined;
```

Edit `demo/server/security/origin-guard.ts`:

```diff
diff --git a/demo/server/security/origin-guard.ts b/demo/server/security/origin-guard.ts
--- a/demo/server/security/origin-guard.ts
+++ b/demo/server/security/origin-guard.ts
@@ -1,11 +1,40 @@
-import type { MiddlewareHandler } from "hono";
-
 export interface OriginGuardConfig {
   allowedHosts: string[] | undefined;
   allowedOrigins: string[];
   viteAllowedHosts: string[] | undefined;
 }
 
+export interface DemoOriginGuard {
+  /** Host authority and Funnel checks only; used for static files. */
+  allowsHost(request: Request): boolean;
+  /** Host, Funnel, Origin, and Sec-Fetch-Site checks; used for /api. */
+  allowsRequest(request: Request): boolean;
+}
+
+/**
+ * A Hono middleware, described by what it uses. Root tests and typechecks import this file without
+ * `demo/node_modules`, where an import from "hono" would not resolve.
+ */
+export type OriginGuardMiddleware = (
+  c: { readonly req: { readonly raw: Request } },
+  next: () => Promise<void>,
+) => Promise<Response | void>;
+
+/** Tailscale adds this header to every request that arrives from the public internet through Funnel. */
+export const FUNNEL_HEADER = "tailscale-funnel-request";
+export const UNTRUSTED_HOST_MESSAGE =
+  "This host is not trusted by the demo server. Use the full Tailscale name of the machine or set DEMO_ALLOWED_HOSTS (see demo/README.md).";
+export const UNTRUSTED_HOST_HEADERS = {
+  "Content-Type": "text/plain; charset=utf-8",
+  "X-Content-Type-Options": "nosniff",
+  "Cache-Control": "no-store",
+} as const;
+
+export const untrustedHostResponse = (): Response =>
+  new Response(UNTRUSTED_HOST_MESSAGE, { status: 403, headers: UNTRUSTED_HOST_HEADERS });
+
+const WILDCARD_HOSTS = new Set(["0.0.0.0", "[::]"]);
+const VITE_DEV_PORT = "5173";
 const LOOPBACK_HOSTS = ["localhost", "127.0.0.1", "[::1]"] as const;
 const SAFE_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);
 const BAD_HOST_CHARS = /[\s/?#@\\]/;
@@ -67,7 +96,7 @@ function parseHostAuthority(raw: string): ParsedAuthority | null {
   return { hostname, port };
 }
 
-function parseStrictOrigin(raw: string): string | null {
+function parseStrictOrigin(raw: string): URL | null {
   if (!STRICT_ORIGIN_RE.test(raw)) return null;
   if (!parseHostAuthority(raw.replace(/^https?:\/\//i, ""))) return null;
   try {
@@ -82,7 +111,7 @@ function parseStrictOrigin(raw: string): string | null {
     ) {
       return null;
     }
-    return parsed.origin;
+    return parsed;
   } catch {
     return null;
   }
@@ -122,55 +151,50 @@ function extractViteHostname(authority: string): string | null {
   }
 }
 
+/** The bind address as a trusted authority, or null for a wildcard or anything that is not one address. */
+function bindAuthority(raw: string | undefined): string | null {
+  const host = raw?.trim() ?? "";
+  const parsed = parseHostAuthority(/^[^[\]]*:[^[\]]*:[^[\]]*$/.test(host) ? `[${host}]` : host);
+  return parsed && parsed.port === undefined && !WILDCARD_HOSTS.has(parsed.hostname) ? parsed.hostname : null;
+}
+
+/** Pure: detected Tailscale hosts come from `detectTailscaleHosts`, which runs once per server start. */
 export function buildOriginGuardConfig(
   env: Record<string, string | undefined> = process.env,
+  detectedHosts: readonly string[] = [],
 ): OriginGuardConfig {
   const portRaw = env.DEMO_PORT?.trim() || env.PORT?.trim() || "4173";
   const port = /^\d+$/.test(portRaw) ? portRaw : "4173";
 
-  const configuredHosts = parseCsv(env.DEMO_ALLOWED_HOSTS);
-  const configuredOrigins = parseCsv(env.DEMO_ALLOWED_ORIGINS);
+  const bindHost = bindAuthority(env.DEMO_HOST);
+  const extraHosts = [...(bindHost === null ? [] : [bindHost]), ...parseCsv(env.DEMO_ALLOWED_HOSTS), ...detectedHosts];
+  const allowedHosts = [...new Set([...LOOPBACK_HOSTS, ...extraHosts])];
 
-  const origins = new Set<string>();
-  for (const host of LOOPBACK_HOSTS) {
-    for (const candidate of [`http://${host}:${port}`, `http://${host}:5173`, `https://${host}`]) {
-      const normalized = normalizeOrigin(candidate);
-      if (normalized) origins.add(normalized);
-    }
-  }
-
-  for (const host of configuredHosts) {
-    const candidates = hasExplicitPort(host)
+  const candidates = allowedHosts.flatMap((host) =>
+    hasExplicitPort(host)
       ? [`http://${host}`, `https://${host}`]
-      : [`http://${host}:${port}`, `http://${host}`, `https://${host}`];
-    for (const candidate of candidates) {
-      const normalized = normalizeOrigin(candidate);
-      if (normalized) origins.add(normalized);
-    }
-  }
+      : [
+          `http://${host}:${port}`,
+          `http://${host}:${VITE_DEV_PORT}`,
+          `http://${host}`,
+          `https://${host}`,
+          `https://${host}:${port}`,
+        ],
+  );
+  const allowedOrigins = [...candidates, ...parseCsv(env.DEMO_ALLOWED_ORIGINS)]
+    .map(normalizeOrigin)
+    .filter((origin): origin is string => origin !== null);
 
-  for (const raw of configuredOrigins) {
-    const normalized = normalizeOrigin(raw);
-    if (normalized) origins.add(normalized);
-  }
-
-  const allowedHosts = [...new Set([...LOOPBACK_HOSTS, ...configuredHosts])];
-  const viteHostnames = configuredHosts
-    .map(extractViteHostname)
-    .filter((name): name is string => name !== null);
-  const viteAllowedHosts = viteHostnames.length > 0 ? [...new Set(viteHostnames)] : undefined;
+  const viteHostnames = extraHosts.map(extractViteHostname).filter((name): name is string => name !== null);
 
   return {
     allowedHosts,
-    allowedOrigins: [...origins],
-    viteAllowedHosts,
+    allowedOrigins: [...new Set(allowedOrigins)],
+    viteAllowedHosts: viteHostnames.length > 0 ? [...new Set(viteHostnames)] : undefined,
   };
 }
 
-export function createOriginGuardMiddleware(
-  env: Record<string, string | undefined> = process.env,
-): MiddlewareHandler {
-  const config = buildOriginGuardConfig(env);
+export function createDemoOriginGuard(config: OriginGuardConfig): DemoOriginGuard {
   const allowedOriginSet = new Set(config.allowedOrigins);
   const allowedHostSet = new Set<string>();
   for (const rawHost of config.allowedHosts ?? []) {
@@ -178,57 +202,73 @@ export function createOriginGuardMiddleware(
     if (!parsed) continue;
     allowedHostSet.add(parsed.port === undefined ? parsed.hostname : `${parsed.hostname}:${parsed.port}`);
   }
+  const isTrusted = (hostname: string, port: number) =>
+    allowedHostSet.has(hostname) || allowedHostSet.has(`${hostname}:${port}`);
 
-  return async (c, next) => {
-    const reject = () => c.json({ error: "origin_not_allowed" }, 403);
-
+  /** The parsed request URL if its authority and the `Host` header name one trusted host. */
+  function trustedTarget(request: Request): URL | null {
+    if (request.headers.has(FUNNEL_HEADER)) return null;
     let target: URL;
     try {
-      target = new URL(c.req.url);
+      target = new URL(request.url);
     } catch {
-      return reject();
+      return null;
     }
-    if (target.protocol !== "http:" && target.protocol !== "https:") {
-      return reject();
-    }
-    const rawTargetHost = /^https?:\/\/([^/?#]+)/i.exec(c.req.url)?.[1];
-    if (!rawTargetHost) return reject();
-    const targetAuth = parseHostAuthority(rawTargetHost);
-    if (!targetAuth) return reject();
+    if (target.protocol !== "http:" && target.protocol !== "https:") return null;
+    const rawTargetHost = /^https?:\/\/([^/?#]+)/i.exec(request.url)?.[1];
+    const targetAuth = rawTargetHost ? parseHostAuthority(rawTargetHost) : null;
+    if (!targetAuth) return null;
     const defaultPort = target.protocol === "https:" ? 443 : 80;
     const targetPort = targetAuth.port ?? defaultPort;
-    if (!allowedHostSet.has(targetAuth.hostname) && !allowedHostSet.has(`${targetAuth.hostname}:${targetPort}`)) {
-      return reject();
-    }
+    if (!isTrusted(targetAuth.hostname, targetPort)) return null;
 
-    const hostHeader = c.req.header("host");
-    if (hostHeader !== undefined) {
+    const hostHeader = request.headers.get("host");
+    if (hostHeader !== null) {
       const headerAuth = parseHostAuthority(hostHeader);
-      if (!headerAuth) return reject();
-      const headerPort = headerAuth.port ?? defaultPort;
-      if (!allowedHostSet.has(headerAuth.hostname) && !allowedHostSet.has(`${headerAuth.hostname}:${headerPort}`)) {
-        return reject();
-      }
-      if (headerAuth.hostname !== targetAuth.hostname || headerPort !== targetPort) {
-        return reject();
-      }
+      if (!headerAuth) return null;
+      if (headerAuth.hostname !== targetAuth.hostname || (headerAuth.port ?? defaultPort) !== targetPort) return null;
     }
+    return target;
+  }
 
-    const originHeader = c.req.header("origin");
-    if (originHeader !== undefined) {
-      const origin = parseStrictOrigin(originHeader);
-      if (!origin) return reject();
-      const sameOrigin = origin === target.origin;
-      if (!allowedOriginSet.has(origin) && !sameOrigin) {
-        return reject();
-      }
-    } else if (!SAFE_METHODS.has(c.req.method.toUpperCase())) {
-      const fetchSite = c.req.header("sec-fetch-site");
-      if (fetchSite !== undefined && fetchSite !== "same-origin" && fetchSite !== "none") {
-        return reject();
-      }
+  function allowsOrigin(rawOrigin: string, target: URL): boolean {
+    const origin = parseStrictOrigin(rawOrigin);
+    if (!origin) return false;
+    if (allowedOriginSet.has(origin.origin)) return true;
+    // `tailscale serve` terminates TLS: the browser sends an https: Origin, the proxied request is http:.
+    const schemeFits =
+      origin.protocol === target.protocol || (origin.protocol === "https:" && target.protocol === "http:");
+    return schemeFits && origin.host === target.host;
+  }
+
+  return {
+    allowsHost: (request) => trustedTarget(request) !== null,
+    allowsRequest(request) {
+      const target = trustedTarget(request);
+      if (!target) return false;
+      const origin = request.headers.get("origin");
+      if (origin !== null) return allowsOrigin(origin, target);
+      if (SAFE_METHODS.has(request.method.toUpperCase())) return true;
+      const fetchSite = request.headers.get("sec-fetch-site");
+      return fetchSite === null || fetchSite === "same-origin" || fetchSite === "none";
+    },
+  };
+}
+
+const isOriginGuardConfig = (
+  value: OriginGuardConfig | Record<string, string | undefined>,
+): value is OriginGuardConfig => Array.isArray(value.allowedOrigins);
+
+export function createOriginGuardMiddleware(
+  configOrEnv: OriginGuardConfig | Record<string, string | undefined> = process.env,
+): OriginGuardMiddleware {
+  const guard = createDemoOriginGuard(
+    isOriginGuardConfig(configOrEnv) ? configOrEnv : buildOriginGuardConfig(configOrEnv),
+  );
+  return async (c, next) => {
+    if (!guard.allowsRequest(c.req.raw)) {
+      return Response.json({ error: "origin_not_allowed" }, { status: 403 });
     }
-
     await next();
   };
 }
```

Edit `demo/vite.config.ts`:

```diff
diff --git a/demo/vite.config.ts b/demo/vite.config.ts
--- a/demo/vite.config.ts
+++ b/demo/vite.config.ts
@@ -4,24 +4,42 @@ import { THEME_INLINE_SCRIPT } from "@pelen/kit/themes";
 import { defineConfig, loadEnv, type Plugin } from "vite";
 import solid from "vite-plugin-solid";
 import { readPreloadedDotenv, syncDotenv } from "./server/dev-env.ts";
-import { buildOriginGuardConfig } from "./server/security/origin-guard.ts";
+import {
+  buildOriginGuardConfig,
+  FUNNEL_HEADER,
+  UNTRUSTED_HOST_HEADERS,
+  UNTRUSTED_HOST_MESSAGE,
+} from "./server/security/origin-guard.ts";
+import { detectTailscaleHosts } from "./server/security/tailscale.ts";
 
 const prepaint: Plugin = {
   name: "pelen-prepaint",
   transformIndexHtml: (html) => html.replace("<!--pelen-prepaint-->", `<script>${THEME_INLINE_SCRIPT}</script>`),
 };
 
+/** Funnel requests carry the trusted name of this machine, so Vite's Host check alone would let them in. */
+const rejectFunnel: Plugin = {
+  name: "pelenloth-reject-funnel",
+  configureServer(server) {
+    server.middlewares.use((req, res, next) => {
+      if (req.headers[FUNNEL_HEADER] === undefined) return next();
+      res.writeHead(403, UNTRUSTED_HOST_HEADERS).end(UNTRUSTED_HOST_MESSAGE);
+    });
+  },
+};
+
 export default defineConfig(({ mode }) => {
   // Server-side only: expose .env values to the dev API server (server/dev.ts) via process.env.
   // Values stay server-side and are never inlined into browser output.
   // Re-runs when Vite restarts after a .env edit: added, rotated and removed keys apply; shell variables win.
   const root = import.meta.dirname;
   syncDotenv(process.env, () => loadEnv(mode, root, ""), { preloaded: () => readPreloadedDotenv(mode, root) });
-  const { viteAllowedHosts } = buildOriginGuardConfig(process.env);
-  const host = process.env.DEMO_HOST?.trim() || "127.0.0.1";
+  const { viteAllowedHosts } = buildOriginGuardConfig(process.env, detectTailscaleHosts(process.env));
+  const host = (process.env.DEMO_HOST?.trim() || "127.0.0.1").replace(/^\[|\]$/g, "");
   return {
     // @hono/vite-dev-server serves /api/* from server/dev.ts; everything else is the Vite app.
     plugins: [
+      rejectFunnel,
       solid(),
       tailwindcss(),
       devServer({ entry: "server/dev.ts", exclude: [/^(?!\/api\/).*/] }),
```

Edit `scripts/lib/demo-server.mjs`:

```diff
diff --git a/scripts/lib/demo-server.mjs b/scripts/lib/demo-server.mjs
--- a/scripts/lib/demo-server.mjs
+++ b/scripts/lib/demo-server.mjs
@@ -47,6 +47,8 @@ export function buildServerEnv({ hostEnv, tempDir, port = 0, live }) {
     OPENCODE_AUTH_FILE: join(home, "opencode-auth.json"),
     DEMO_HOST: "127.0.0.1",
     DEMO_PORT: String(port),
+    // Verification servers stay loopback-only, and no Tailscale name can reach the evidence.
+    DEMO_TAILSCALE: "off",
     PELENLOTH_DB_PATH: join(tempDir, "pelenloth.db"),
     PELENLOTH_ATTACHMENTS_DIR: join(tempDir, "attachments"),
     TZ: "UTC",
```

- [ ] **Step 4: Run the tests, typecheck and lint**

Run:

```sh
npx vitest run --project integration tests/integration/demo-origin-guard.test.ts tests/integration/demo-server.test.ts
npm --prefix demo run typecheck
npx tsc --noEmit -p tests/integration/tsconfig.json
npx eslint demo scripts tests/integration
npm run guard
```

Expected: all tests pass, 67 of them in `demo-origin-guard.test.ts`, with none skipped; typecheck and lint print no errors; `Guardrails passed.`

- [ ] **Step 5: Commit**

```sh
git add tests/integration/demo-origin-guard.test.ts \
  tests/integration/demo-server.test.ts \
  demo/.env.example \
  demo/README.md \
  demo/server/app.ts \
  demo/server/main.ts \
  demo/server/security/origin-guard.ts \
  demo/vite.config.ts \
  scripts/lib/demo-server.mjs
git commit -m "feat(demo): trust own Tailscale hosts and guard static pages"
```

### Task 3: Verification Media selection, scan, receipts and Markdown

The pure part of the library: which files of a run are **Verification Media**, the scan before a push, the **Media Receipt**, the PR block and the T3 Code summary. It has no network and no Git code. It must not import `verification-evidence.mjs`, which imports this file from Task 5 on. ESLint knows only `console` and `process` as globals in `scripts/`, so `Buffer` is imported.

**Files:**
- Create: `scripts/lib/verification-media.d.mts`
- Create: `scripts/lib/verification-media.mjs`
- Test: `tests/scripts/verification-media.test.ts` (new)

- [ ] **Step 1: Write the failing tests**

Create `tests/scripts/verification-media.test.ts`:

````ts
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { crc32 } from "node:zlib";
import { afterEach, describe, expect, it } from "vitest";
import type { RunManifest } from "../../scripts/lib/verification-evidence.mjs";
import {
  createReceipt, findMediaBlock, MAX_FILE_BYTES, MEDIA_END, MEDIA_START, mediaPath, parseGitHubRemote, readReceipt,
  receiptProblem, renderMediaBlock, renderSummary, scanMedia, selectFiles, upsertMediaBlock, writeReceipt,
  type MediaItem,
} from "../../scripts/lib/verification-media.mjs";

const HEAD = "0123456789abcdef0123456789abcdef01234567";
const COMMIT = "89abcdef0123456789abcdef0123456789abcdef";
const RUN = "20261224-101500-ab12";
const REPOSITORY = "example/pelen";
const body = "a1B2".repeat(6);
const fakeKey = ["sk", "ant", body].join("-");

const tempDirs: string[] = [];
function tempDir(): string {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "pelen-media-test-")));
  tempDirs.push(dir);
  return dir;
}
afterEach(() => {
  for (const dir of tempDirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

const sha256 = (data: Buffer) => createHash("sha256").update(data).digest("hex");

function chunk(type: string, data = Buffer.alloc(0)): Buffer {
  const content = Buffer.concat([Buffer.from(type, "latin1"), data]);
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(content));
  return Buffer.concat([length, content, crc]);
}
const signature = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const png = (text = "pixels", ...extra: Buffer[]) =>
  Buffer.concat([signature, chunk("IHDR", Buffer.alloc(13)), ...extra, chunk("IDAT", Buffer.from(text)), chunk("IEND")]);
const webm = (text = "frames") => Buffer.concat([Buffer.from([0x1a, 0x45, 0xdf, 0xa3]), Buffer.from(text)]);

const recording = (name: string, spec: string, sheets = 1) => ({
  name, spec, project: "record", video: `recordings/${name}.webm`,
  sheets: Array.from({ length: sheets }, (_, index) => `recordings/${name}/sheet-0${index + 1}.png`),
});
const shotPaths = (surface: string, when: string) =>
  ["dark", "light"].flatMap((theme) => [1280, 390].map((width) => `shots/${when}/${surface}-${theme}-${width}.png`));

/** Writes the files of a run and returns its directory and manifest. */
function makeRun(files: Record<string, Buffer>, overrides: Partial<RunManifest> = {}, repoRoot = tempDir()) {
  const id = overrides.id ?? RUN;
  const dir = join(repoRoot, "demo/.verify/runs", id);
  for (const [path, data] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, path)), { recursive: true });
    writeFileSync(join(dir, path), data);
  }
  const manifest: RunManifest = {
    version: 1, id, startedAt: "2026-12-24T10:15:00.000Z", finishedAt: "2026-12-24T10:16:00.000Z", mode: "offline",
    base: COMMIT, head: HEAD, dirty: false, result: "passed", rows: ["V2", "V3", "V4"], journeys: ["tasks"],
    shots: { surfaces: ["tasks"], before: COMMIT }, recordings: [], adhoc: [], tests: [], live: null,
    files: Object.entries(files).map(([path, data]) => ({ path, sha256: sha256(data), bytes: data.length })),
    ...overrides,
  };
  return { repoRoot, dir, manifest };
}
const pngs = (paths: string[]) => Object.fromEntries(paths.map((path) => [path, png(path)]));

describe("parseGitHubRemote", () => {
  it.each([
    "git@github.com:example/pelen.git", "github.com:example/pelen", "ssh://git@github.com/example/pelen.git",
    "ssh://git@github.com:22/example/pelen", "https://github.com/example/pelen", "https://github.com/example/pelen.git/",
    `https://user:${"x".repeat(20)}@github.com/example/pelen.git`,
  ])("reads %s", (url) => {
    expect(parseGitHubRemote(url)).toEqual({ owner: "example", repo: "pelen" });
  });

  it.each([
    "/srv/git/pelen.git", "https://gitlab.com/example/pelen.git", "https://github.com.evil.example/example/pelen",
    "https://evil.example/github.com/example/pelen", "http://github.com/example/pelen", "https://github.com/example",
    "https://github.com/example/pelen/extra", "https://github.com/example/..", "https://github.com/ex)ample/pelen", "",
  ])("refuses %j", (url) => {
    expect(parseGitHubRemote(url)).toBeNull();
  });
});

describe("selectFiles", () => {
  const system = recording("record-system", "tests/e2e/system.e2e.ts");
  const tasks = recording("record-tasks", "tests/e2e/tasks.e2e.ts", 2);
  const { manifest } = makeRun(
    pngs([
      "shots/after/tasks-light-390.png", "shots/before/tasks-light-390.png", "shots/after/system-dark-1280.png",
      tasks.video, ...tasks.sheets, system.video, ...system.sheets,
      "results.json", "live.json", "test-results/trace.png", "shots/after/tasks-sepia-390.png", "shots/after/admin-light-390.png",
      "shots/after/tasks-light-390.png.txt", "recordings/unlisted.webm", "recordings/record-tasks/notes.txt",
    ]),
    { recordings: [tasks, system] },
  );
  const publishable = ["shots/after/tasks-light-390.png", "shots/before/tasks-light-390.png", tasks.video, ...tasks.sheets];
  const telemetry = ["shots/after/system-dark-1280.png", system.video, ...system.sheets];

  it("takes only listed screenshots, recordings and sheets, and withholds host telemetry", () => {
    const { published, withheld } = selectFiles(manifest);
    expect(published.map(({ path }) => path)).toEqual(publishable);
    expect(withheld.map(({ path }) => path)).toEqual(telemetry);
    expect(withheld.every(({ reason }) => reason === "host-telemetry")).toBe(true);
  });

  it("publishes host telemetry only on request", () => {
    const { published, withheld } = selectFiles(manifest, { allowHostTelemetry: true });
    expect(published.map(({ path }) => path).sort()).toEqual([...publishable, ...telemetry].sort());
    expect(withheld).toEqual([]);
  });

  it("builds paths on the Media Branch from checked parts only", () => {
    expect(mediaPath(manifest, "shots/after/a.png")).toBe(`pr-media/0123456789ab/${RUN}/shots/after/a.png`);
    expect(() => mediaPath({ id: "../x", head: HEAD }, "a")).toThrow(/invalid/);
    expect(() => mediaPath({ id: RUN, head: "main" }, "a")).toThrow(/invalid/);
  });
});

describe("scanMedia", () => {
  const PATH = "shots/after/tasks-light-390.png";
  function scan(data: Buffer, { path = PATH, env = {}, texts = [] as string[] } = {}) {
    const { dir } = makeRun({ [path]: data });
    return scanMedia([{ runDir: dir, path, target: `pr-media/${path}`, sha256: sha256(data) }], { env, texts });
  }

  it("returns the bytes it checked under their path on the Media Branch", () => {
    const data = png("x", chunk("pHYs", Buffer.alloc(9)));
    expect(scan(data)).toEqual({ files: [{ path: `pr-media/${PATH}`, data }], errors: [] });
    expect(scan(webm(), { path: "recordings/a.webm" }).errors).toEqual([]);
  });

  const damaged = png();
  damaged[damaged.length - 1]! ^= 1;
  it.each([
    ["no PNG", Buffer.from("text"), /is not a PNG file/],
    ["a text chunk", png("x", chunk("tEXt", Buffer.from("Comment\0hi"))), /not on the list of safe ones/],
    ["a compressed text chunk", png("x", chunk("zTXt")), /not on the list of safe ones/],
    ["an international text chunk", png("x", chunk("iTXt")), /not on the list of safe ones/],
    ["an EXIF chunk", png("x", chunk("eXIf")), /not on the list of safe ones/],
    ["trailing bytes", Buffer.concat([png(), Buffer.from("x")]), /data after the end/],
    ["a second image", Buffer.concat([png(), png()]), /data after the end/],
    ["a truncated chunk", png().subarray(0, 48), /truncated/],
    ["no end chunk", png().subarray(0, -12), /no PNG end chunk/],
    ["a damaged chunk", damaged, /damaged/],
    ["a second header", png("x", chunk("IHDR", Buffer.alloc(13))), /one PNG header/],
  ])("rejects %s", (_name, data, message) => {
    expect(scan(data).errors).toEqual([expect.stringMatching(message)]);
  });

  it("rejects a recording that is not WebM", () => {
    expect(scan(png(), { path: "recordings/a.webm" }).errors).toEqual([expect.stringMatching(/is not a WebM file/)]);
  });

  it("rejects an oversized file and too much in total", () => {
    expect(scan(Buffer.alloc(MAX_FILE_BYTES + 1)).errors).toEqual([expect.stringMatching(/larger than 10 MiB$/)]);
    const data = webm("x".repeat(9 * 1024 * 1024));
    const { dir } = makeRun({ "recordings/a.webm": data });
    const item: MediaItem = { runDir: dir, path: "recordings/a.webm", target: "a", sha256: sha256(data) };
    expect(scanMedia(Array(6).fill(item), { env: {} }).errors).toEqual([expect.stringMatching(/50 MiB in total/)]);
  });

  it("finds keys in files, paths and generated text without printing them", () => {
    const results = [
      scan(webm(`..${fakeKey}..`), { path: "recordings/a.webm" }),
      scan(webm(), { path: `recordings/${fakeKey}.webm` }),
      scan(png(), { texts: ["fine", `run ${fakeKey}`] }),
    ];
    for (const { errors } of results) {
      expect(errors).toEqual([expect.stringMatching(/shaped like a key \(anthropic\)/)]);
      expect(errors.join()).not.toContain(fakeKey);
    }
  });

  it("finds the values of credentials in the environment, but not short or ordinary ones", () => {
    const data = webm("value-of-cookie");
    const path = "recordings/a.webm";
    const [error] = scan(data, { path, env: { SESSION_COOKIE: "value-of-cookie" } }).errors;
    expect(error).toMatch(/^recordings\/a\.webm contains the value of a credential/);
    expect(error).not.toMatch(/value-of-cookie|SESSION/);
    expect(scan(data, { path, env: { API_KEY: "value", GIT_AUTHOR_NAME: "value-of-cookie", OTHER: "value-of-cookie" } }).errors).toEqual([]);
  });

  it("reads only unchanged regular files inside the run", () => {
    const { dir } = makeRun({ [PATH]: png() });
    const outside = join(tempDir(), "outside.png");
    writeFileSync(outside, png());
    symlinkSync(outside, join(dir, "shots/after/link.png"));
    symlinkSync(dirname(outside), join(dir, "linked"));
    const errorsOf = (path: string, hash = sha256(png())) =>
      scanMedia([{ runDir: dir, path, target: "t", sha256: hash }], { env: {} }).errors;
    expect(errorsOf(PATH)).toEqual([]);
    expect(errorsOf(PATH, sha256(webm()))).toEqual([expect.stringMatching(/has changed since its run/)]);
    for (const path of ["shots/after/link.png", "linked/outside.png", "../../../../../outside.png", "shots/after"]) {
      expect(errorsOf(path)).toEqual([expect.stringMatching(/is not a regular file inside its run|cannot be read/)]);
    }
    expect(errorsOf("missing.png")).toEqual(["missing.png cannot be read"]);
  });
});

describe("Media Receipts", () => {
  const system = recording("record-system", "tests/e2e/system.e2e.ts");
  const run = () => makeRun(pngs([...shotPaths("tasks", "after"), system.video, ...system.sheets]), { recordings: [system] });

  it("survives a round trip and rejects anything that is not a receipt", () => {
    const { repoRoot, manifest } = run();
    const receipt = createReceipt(manifest, selectFiles(manifest), { repository: REPOSITORY, commit: COMMIT });
    writeReceipt(repoRoot, receipt);
    expect(readReceipt(repoRoot, RUN)).toEqual(receipt);
    expect(receiptProblem(manifest, receipt)).toBeNull();
    expect(readReceipt(repoRoot, "20261224-101500-ffff")).toBeNull();
    expect(readReceipt(repoRoot, `../media/${RUN}`)).toBeNull();
    const file = join(repoRoot, "demo/.verify/media", `${RUN}.json`);
    for (const broken of [
      { commit: null }, { repository: null }, { repository: "a/b)c" }, { commit: "main" }, { version: 2 }, { branch: "main" },
      { published: [] }, { withheld: [{ ...receipt.withheld[0], reason: "ugly" }] },
    ]) {
      writeFileSync(file, JSON.stringify({ ...receipt, ...broken }));
      expect(readReceipt(repoRoot, RUN)).toBeNull();
    }
    writeFileSync(file, "{");
    expect(readReceipt(repoRoot, RUN)).toBeNull();
  });

  it("needs no commit when everything is withheld", () => {
    const { repoRoot, manifest } = makeRun(pngs(shotPaths("system", "after")));
    writeReceipt(repoRoot, createReceipt(manifest, selectFiles(manifest), { repository: REPOSITORY, commit: COMMIT }));
    expect(readReceipt(repoRoot, RUN)).toMatchObject({ repository: null, commit: null, published: [] });
  });

  it("must account for exactly the media files of the run", () => {
    const { manifest } = run();
    const receipt = createReceipt(manifest, selectFiles(manifest), { repository: REPOSITORY, commit: COMMIT });
    const [first, ...others] = receipt.published;
    expect(receiptProblem(manifest, { ...receipt, head: COMMIT })).toMatch(/another run/);
    expect(receiptProblem(manifest, { ...receipt, runId: "x" })).toMatch(/another run/);
    expect(receiptProblem(manifest, { ...receipt, published: others })).toMatch(/exactly/);
    expect(receiptProblem(manifest, { ...receipt, published: [...others, { ...first!, sha256: "0".repeat(64) }] })).toMatch(/exactly/);
    expect(receiptProblem(manifest, { ...receipt, published: [...receipt.published, first!] })).toMatch(/exactly/);
    expect(receiptProblem(manifest, {
      ...receipt, published: others, withheld: [...receipt.withheld, { ...first!, reason: "host-telemetry" }],
    })).toMatch(/no host telemetry/);
  });
});

describe("Markdown", () => {
  const tasks = recording("record-tasks", "tests/e2e/tasks.e2e.ts", 2);
  const raw = `https://raw.githubusercontent.com/${REPOSITORY}/${COMMIT}/pr-media/0123456789ab/${RUN}`;
  const page = (kind: string) => `https://github.com/${REPOSITORY}/${kind}/${COMMIT}/pr-media/0123456789ab/${RUN}`;
  function published(paths: string[], overrides: Partial<RunManifest> = {}) {
    const { manifest, dir } = makeRun(pngs(paths), overrides);
    return { dir, manifest, receipt: createReceipt(manifest, selectFiles(manifest), { repository: REPOSITORY, commit: COMMIT }) };
  }

  it("shows screenshots side by side and recordings by their keyframes", () => {
    const run = published(
      ["shots/after/tasks-light-390.png", "shots/before/tasks-light-390.png", "shots/after/chat-dark-1280.png",
        "shots/after/system-dark-1280.png", tasks.video, ...tasks.sheets],
      { recordings: [tasks] },
    );
    const shot = (label: string, path: string) => `[![${label}](${raw}/shots/${path})](${raw}/shots/${path})`;
    expect(renderMediaBlock([run])).toBe([
      `<!-- verification-media:start runs=${RUN} -->`,
      "",
      "### Screenshots",
      "",
      "<details open>",
      `<summary>tasks (run ${RUN})</summary>`,
      "",
      "| View | Before | After |",
      "| --- | --- | --- |",
      `| light, 390 px | ${shot("tasks, light, 390 px, before", "before/tasks-light-390.png")} | ${shot("tasks, light, 390 px, after", "after/tasks-light-390.png")} |`,
      "",
      "</details>",
      "",
      "<details open>",
      `<summary>chat (run ${RUN})</summary>`,
      "",
      "| View | Before | After |",
      "| --- | --- | --- |",
      `| dark, 1280 px | - | ${shot("chat, dark, 1280 px, after", "after/chat-dark-1280.png")} |`,
      "",
      "</details>",
      "",
      "### Recordings",
      "",
      "#### record-tasks",
      "",
      `[![Keyframes of record-tasks](${raw}/recordings/record-tasks/sheet-01.png)](${page("blob")}/recordings/record-tasks.webm)`,
      "",
      `[WebM recording](${page("blob")}/recordings/record-tasks.webm) · [all keyframe sheets](${page("tree")}/recordings/record-tasks)`,
      "",
      "Withheld: 1 files of the `system` surface show host telemetry and stay local.",
      "",
      MEDIA_END,
    ].join("\n"));
  });

  it("closes the details of more than two surfaces", () => {
    const block = renderMediaBlock([published(["tasks", "chat", "eval"].flatMap((surface) => shotPaths(surface, "after")))]);
    expect(block.match(/<details>/g)).toHaveLength(3);
    expect(block).not.toContain("<details open>");
  });

  const block = renderMediaBlock([published(shotPaths("tasks", "after"))]);
  const page1 = "# Change\n\n## Verification Evidence\n\nRow | Status\n--- | ---\nV0 | PASS\n\n## Backlog\n\n- one\n";

  it("puts the block at the end of the evidence section, once", () => {
    const text = upsertMediaBlock(page1, block);
    expect(text).toBe(`# Change\n\n## Verification Evidence\n\nRow | Status\n--- | ---\nV0 | PASS\n\n${block}\n\n## Backlog\n\n- one\n`);
    expect(upsertMediaBlock(text, block)).toBe(text);
    const other = block.replaceAll(COMMIT, HEAD);
    expect(upsertMediaBlock(text, other)).toBe(text.replace(block, other));
    expect(findMediaBlock(text)).toEqual({ text: block, runIds: [RUN] });
  });

  it("keeps CRLF line endings and still finds the block", () => {
    const text = upsertMediaBlock(page1.replaceAll("\n", "\r\n"), block);
    expect(text.replaceAll("\r\n", "")).not.toContain("\n");
    expect(findMediaBlock(text)?.text).toBe(block);
  });

  it("ignores headings in code fences", () => {
    const fenced = "```md\n## Verification Evidence\n```\n\n## Verification Evidence\n\n```md\n## Not a heading\n```\n";
    expect(upsertMediaBlock(fenced, block)).toBe(`${fenced}\n${block}\n`);
    expect(() => upsertMediaBlock("```md\n## Verification Evidence\n```\n", block)).toThrow(/no heading/);
  });

  it("refuses a damaged or repeated block", () => {
    for (const text of [`${page1}${MEDIA_START} runs=a -->\n`, `${page1}${MEDIA_END}\n`, `${page1}${block}\n${block}\n`]) {
      expect(findMediaBlock(text)).toBeNull();
      expect(() => upsertMediaBlock(text, block)).toThrow(/damaged media block/);
    }
  });

  it("summarizes a run with local paths, without unchanged before screenshots", () => {
    const [same, changed] = ["tasks-light-390.png", "system-light-390.png"];
    const { dir, manifest } = makeRun({
      [`shots/after/${same}`]: png("same"), [`shots/before/${same}`]: png("same"),
      [`shots/after/${changed}`]: png("new"), [`shots/before/${changed}`]: png("old"),
      [tasks.video]: webm(), "results.json": Buffer.from("{}"),
    }, { recordings: [tasks] });
    expect(renderSummary([{ dir, manifest }]).split("\n\n")).toEqual([
      `![tasks, light, 390 px, after](${dir}/shots/after/${same})`,
      `![system, light, 390 px, after](${dir}/shots/after/${changed})`,
      `![system, light, 390 px, before](${dir}/shots/before/${changed})`,
      `![Recording record-tasks](${dir}/recordings/record-tasks.webm)`,
    ]);
    expect(renderSummary([{ dir: "/home/me/my (repo)", manifest }])).toContain(`(</home/me/my (repo)/shots/after/${same}>)`);
  });
});
````

- [ ] **Step 2: Run the tests to verify they fail**

Run:

```sh
npx vitest run --project node tests/scripts/verification-media.test.ts
```

Expected: FAIL, `Cannot find module '../../scripts/lib/verification-media.mjs'`.

- [ ] **Step 3: Implement**

Create `scripts/lib/verification-media.d.mts`:

```ts
import type { RunManifest } from "./verification-evidence.mjs";

/** The dedicated append-only branch that holds published Verification Media. */
export declare const MEDIA_BRANCH: "feat/screenshots";
export declare const MEDIA_START: string;
export declare const MEDIA_END: string;
export declare const MAX_PR_LENGTH: number;
export declare const MAX_FILE_BYTES: number;
export declare const MAX_TOTAL_BYTES: number;

type Env = Readonly<Record<string, string | undefined>>;
type RunIdentity = Pick<RunManifest, "id" | "head">;

/** Paths are relative to the run directory. */
export interface MediaFile { path: string; sha256: string }
export interface WithheldFile extends MediaFile { reason: "host-telemetry" }
export interface MediaSelection { published: MediaFile[]; withheld: WithheldFile[] }
/** `demo/.verify/media/<run-id>.json`. `repository` and `commit` are null only if nothing was published. */
export interface MediaReceipt extends MediaSelection {
  version: 1;
  runId: string;
  head: string;
  branch: "feat/screenshots";
  /** `<owner>/<repo>` on GitHub. */
  repository: string | null;
  /** Commit of the Media Branch that contains every published file. */
  commit: string | null;
}
export interface MediaItem extends MediaFile { runDir: string; /** Path on the Media Branch. */ target: string }
/** A scanned file with its path on the Media Branch. */
export interface BranchFile { path: string; data: Buffer }

export declare function keyShapeOf(text: string): string | undefined;
export declare function parseGitHubRemote(url: string): { owner: string; repo: string } | null;
export declare function selectFiles(manifest: RunManifest, options?: { allowHostTelemetry?: boolean }): MediaSelection;
export declare function mediaPath(run: RunIdentity, path: string): string;
export declare function scanMedia(
  items: readonly MediaItem[], options?: { env?: Env; texts?: readonly string[] },
): { files: BranchFile[]; errors: string[] };
export declare function createReceipt(
  run: RunIdentity, selection: MediaSelection, target: { repository: string | null; commit: string | null },
): MediaReceipt;
export declare function readReceipt(repoRoot: string, runId: string): MediaReceipt | null;
export declare function writeReceipt(repoRoot: string, receipt: MediaReceipt): void;
export declare function receiptProblem(manifest: RunManifest, receipt: MediaReceipt): string | null;
export declare function renderMediaBlock(runs: readonly { manifest: RunManifest; receipt: MediaReceipt }[]): string;
export declare function findMediaBlock(text: string): { text: string; runIds: string[] } | null;
export declare function markFences(lines: readonly string[]): boolean[];
export declare function upsertMediaBlock(text: string, block: string): string;
export declare function renderSummary(runs: readonly { dir: string; manifest: RunManifest }[]): string;
```

Create `scripts/lib/verification-media.mjs`:

```js
// Verification Media: which files of a run may be published, the scan they must pass, the local Media
// Receipt that proves the publication, and the Markdown that shows them. Built-in modules only.
import { Buffer } from "node:buffer";
import { createHash } from "node:crypto";
import { lstatSync, mkdirSync, readFileSync, realpathSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join, sep } from "node:path";
import { crc32 } from "node:zlib";
import { KEY_SHAPES } from "../guardrails.mjs";
import { SURFACES } from "./verification-matrix.mjs";

/** @typedef {import("./verification-media.d.mts").MediaReceipt} MediaReceipt */
/** @typedef {import("./verification-media.d.mts").MediaSelection} MediaSelection */

export const MEDIA_BRANCH = "feat/screenshots";
/** Beginning of the first line of the media block; the rest of that line names its runs. */
export const MEDIA_START = "<!-- verification-media:start";
export const MEDIA_END = "<!-- verification-media:end -->";
/** GitHub refuses a longer PR description at 65,536 characters. */
export const MAX_PR_LENGTH = 65_000;
export const MAX_FILE_BYTES = 10 * 1024 * 1024;
export const MAX_TOTAL_BYTES = 50 * 1024 * 1024;

const RECEIPTS_DIR = "demo/.verify/media";
const EVIDENCE_HEADING = "## Verification Evidence";
const TELEMETRY_SURFACE = "system";
const TELEMETRY_SPEC = "tests/e2e/system.e2e.ts";
const MAX_OPEN_SURFACES = 2;

const RUN_ID = /^[0-9A-Za-z][0-9A-Za-z-]*$/;
const SHA = /^[0-9a-f]{40}$/;
const SHA256 = /^[0-9a-f]{64}$/;
const REPOSITORY = /^[A-Za-z0-9][A-Za-z0-9-]*\/[\w.-]+$/;
const SHOT = new RegExp(`^shots/(before|after)/(${SURFACES.map(({ id }) => id).join("|")})-(light|dark)-(\\d+)\\.png$`);
const RECORDING = /^recordings\/([a-z0-9-]+)(?:\.webm|\/sheet-\d{2}\.png)$/;

const isObject = (value) => value !== null && typeof value === "object" && !Array.isArray(value);
const sha256 = (data) => createHash("sha256").update(data).digest("hex");
const toLf = (text) => text.replaceAll("\r\n", "\n");
export const keyShapeOf = (text) => KEY_SHAPES.find(({ pattern }) => pattern.test(text))?.name;

// ---------------------------------------------------------------------------------------------
// Selection

/** The GitHub repository a remote URL names, or null for any other remote. Never quote the URL: it may hold a token. */
export function parseGitHubRemote(url) {
  const match =
    /^(?:https:\/\/(?:[^/@\s]+@)?github\.com\/|ssh:\/\/(?:[^/@\s]+@)?github\.com(?::\d+)?\/|(?:[^/@\s:]+@)?github\.com:)([^/\s]+)\/([^/\s]+?)(?:\.git)?\/?$/i.exec(url);
  if (!match) return null;
  const [, owner, repo] = match;
  return REPOSITORY.test(`${owner}/${repo}`) && !/^\.+$/.test(repo) ? { owner, repo } : null;
}

const recordingOf = ({ recordings }, path) =>
  recordings.find(({ video, sheets }) => video === path || sheets.includes(path));

/** @returns {MediaSelection} Verification Media of a run. Everything else in its directory stays local. */
export function selectFiles(manifest, { allowHostTelemetry = false } = {}) {
  const selection = { published: [], withheld: [] };
  for (const { path, sha256: hash } of manifest.files) {
    const shot = SHOT.exec(path);
    const recording = RECORDING.test(path) ? recordingOf(manifest, path) : undefined;
    if (!shot && !recording) continue;
    const isTelemetry = shot ? shot[2] === TELEMETRY_SURFACE : recording.spec === TELEMETRY_SPEC;
    if (isTelemetry && !allowHostTelemetry) selection.withheld.push({ path, sha256: hash, reason: "host-telemetry" });
    else selection.published.push({ path, sha256: hash });
  }
  return selection;
}

/** Path of a file on the Media Branch. */
export function mediaPath({ id, head }, path) {
  if (!RUN_ID.test(id) || !SHA.test(head)) throw new Error("the run manifest has an invalid ID or head");
  return `pr-media/${head.slice(0, 12)}/${id}/${path}`;
}

// ---------------------------------------------------------------------------------------------
// Scan

const CREDENTIAL_NAME = /KEY|TOKEN|SECRET|PASSWORD|AUTH(?!OR)|CREDENTIAL|COOKIE/i;
const MIN_CREDENTIAL_LENGTH = 8;
const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const EBML_HEADER = Buffer.from([0x1a, 0x45, 0xdf, 0xa3]);
/** Chunks that hold pixels, or how to show them. Text, EXIF and unknown chunks can carry anything. */
const PNG_CHUNKS = new Set(["IHDR", "PLTE", "tRNS", "pHYs", "sRGB", "gAMA", "cHRM", "IDAT", "IEND"]);

function pngProblem(data) {
  if (!data.subarray(0, 8).equals(PNG_SIGNATURE)) return "is not a PNG file";
  let offset = 8;
  for (let index = 0; offset + 12 <= data.length; index += 1) {
    const length = data.readUInt32BE(offset);
    const end = offset + 12 + length;
    if (end > data.length) return "has a truncated PNG chunk";
    const type = data.toString("latin1", offset + 4, offset + 8);
    if (!PNG_CHUNKS.has(type)) return "has a PNG chunk that is not on the list of safe ones";
    if ((index === 0) !== (type === "IHDR")) return "does not start with its one PNG header";
    if (crc32(data.subarray(offset + 4, end - 4)) !== data.readUInt32BE(end - 4)) return "has a damaged PNG chunk";
    if (type === "IEND") {
      if (length > 0) return "has data in its last PNG chunk";
      return end === data.length ? null : "has data after the end of the PNG";
    }
    offset = end;
  }
  return "has no PNG end chunk";
}

const formatProblem = (path, data) => {
  if (path.endsWith(".png")) return pngProblem(data);
  return data.subarray(0, 4).equals(EBML_HEADER) ? null : "is not a WebM file";
};

/** The content of a regular file, reached without links from inside `runDir`, or the reason there is none. */
function readMediaFile(runDir, path) {
  try {
    const root = realpathSync(runDir);
    const full = join(root, path);
    if (!full.startsWith(root + sep) || realpathSync(full) !== full || !lstatSync(full).isFile()) {
      return { problem: "is not a regular file inside its run" };
    }
    if (lstatSync(full).size > MAX_FILE_BYTES) return { problem: `is larger than ${MAX_FILE_BYTES / 1024 / 1024} MiB` };
    return { data: readFileSync(full) };
  } catch {
    return { problem: "cannot be read" };
  }
}

/**
 * Reads the files once and checks these very bytes, which are then published. One error blocks everything.
 * Errors name the rule and the file, never a value.
 */
export function scanMedia(items, { env = process.env, texts = [] } = {}) {
  const credentials = Object.entries(env)
    .filter(([name, value]) => CREDENTIAL_NAME.test(name) && value !== undefined && value.length >= MIN_CREDENTIAL_LENGTH)
    .map(([, value]) => Buffer.from(value));
  const errors = [];
  const files = [];
  let total = 0;
  for (const { runDir, path, target, sha256: expected } of items) {
    const name = keyShapeOf(path) ? "[redacted path]" : path;
    const { data, problem } = readMediaFile(runDir, path);
    if (!data) {
      errors.push(`${name} ${problem}`);
      continue;
    }
    total += data.length;
    const shape = keyShapeOf(data.toString("latin1")) ?? keyShapeOf(`${path}\n${target}`);
    const problems = [
      sha256(data) === expected ? null : "has changed since its run",
      formatProblem(path, data),
      shape ? `contains a value shaped like a key (${shape})` : null,
      credentials.some((value) => data.includes(value)) ? "contains the value of a credential in the environment" : null,
    ];
    errors.push(...problems.filter(Boolean).map((text) => `${name} ${text}`));
    files.push({ path: target, data });
  }
  if (total > MAX_TOTAL_BYTES) errors.push(`the files are larger than ${MAX_TOTAL_BYTES / 1024 / 1024} MiB in total`);
  const shape = texts.map(keyShapeOf).find(Boolean);
  if (shape) errors.push(`the generated text contains a value shaped like a key (${shape})`);
  return { files, errors };
}

// ---------------------------------------------------------------------------------------------
// Media Receipts

const receiptPath = (repoRoot, runId) => join(repoRoot, RECEIPTS_DIR, `${runId}.json`);
const isFileEntry = (value) => isObject(value) && typeof value.path === "string" && SHA256.test(value.sha256);

function isReceipt(value) {
  return (
    isObject(value) && value.version === 1 && value.branch === MEDIA_BRANCH &&
    typeof value.runId === "string" && SHA.test(value.head) &&
    Array.isArray(value.published) && value.published.every(isFileEntry) &&
    Array.isArray(value.withheld) &&
    value.withheld.every((entry) => isFileEntry(entry) && entry.reason === "host-telemetry") &&
    (value.published.length === 0
      ? value.repository === null && value.commit === null
      : REPOSITORY.test(value.repository) && SHA.test(value.commit))
  );
}

export function createReceipt({ id, head }, { published, withheld }, { repository, commit }) {
  const isPublished = published.length > 0;
  return {
    version: 1, runId: id, head, branch: MEDIA_BRANCH,
    repository: isPublished ? repository : null, commit: isPublished ? commit : null,
    published, withheld,
  };
}

/** @returns {MediaReceipt | null} */
export function readReceipt(repoRoot, runId) {
  if (!RUN_ID.test(runId)) return null;
  try {
    const value = JSON.parse(readFileSync(receiptPath(repoRoot, runId), "utf8"));
    return isReceipt(value) ? value : null;
  } catch {
    return null;
  }
}

/** Appears by renaming, so an interrupted publish leaves no half-written receipt. */
export function writeReceipt(repoRoot, receipt) {
  const path = receiptPath(repoRoot, receipt.runId);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(`${path}.tmp`, `${JSON.stringify(receipt, null, 2)}\n`);
  renameSync(`${path}.tmp`, path);
}

/** Why a receipt does not account for the Verification Media of its run, or null. */
export function receiptProblem(manifest, receipt) {
  if (receipt.runId !== manifest.id || receipt.head !== manifest.head) return "belongs to another run";
  const key = ({ path, sha256: hash }) => `${path} ${hash}`;
  const media = selectFiles(manifest, { allowHostTelemetry: true }).published.map(key);
  if (media.length === 0) return "belongs to a run without media files";
  const telemetry = selectFiles(manifest).withheld.map(key);
  const published = receipt.published.map(key);
  const withheld = receipt.withheld.map(key);
  if (withheld.some((entry) => !telemetry.includes(entry))) return "withholds files that show no host telemetry";
  const listed = [...published, ...withheld];
  const isExact = listed.length === media.length && new Set(listed).size === media.length;
  return isExact && media.every((entry) => listed.includes(entry)) ? null : "does not list exactly the media files of the run";
}

// ---------------------------------------------------------------------------------------------
// Markdown

const shotLabel = ([, when, surface, theme, width]) => `${surface}, ${theme}, ${width} px, ${when}`;

function renderShots({ manifest, receipt }, urls) {
  const shots = receipt.published.map(({ path }) => SHOT.exec(path)).filter(Boolean);
  const image = (shot) => (shot ? `[![${shotLabel(shot)}](${urls.raw(shot[0])})](${urls.raw(shot[0])})` : "-");
  return SURFACES.flatMap(({ id }) => {
    const after = shots.filter(([, when, surface]) => surface === id && when === "after");
    if (after.length === 0) return [];
    const rows = after.map((shot) => {
      const before = shots.find((other) => other[1] === "before" && other.slice(2).join() === shot.slice(2).join());
      return `| ${shot[3]}, ${shot[4]} px | ${image(before)} | ${image(shot)} |`;
    });
    return [[`<summary>${id} (run ${manifest.id})</summary>`, "", "| View | Before | After |", "| --- | --- | --- |", ...rows]];
  });
}

function renderRecordings({ manifest, receipt }, urls) {
  const paths = new Set(receipt.published.map(({ path }) => path));
  return manifest.recordings.filter(({ video }) => paths.has(video)).flatMap(({ name, video, sheets }) => [
    `#### ${name}`,
    "",
    ...(sheets.length > 0 ? [`[![Keyframes of ${name}](${urls.raw(sheets[0])})](${urls.page("blob", video)})`, ""] : []),
    [
      `[WebM recording](${urls.page("blob", video)})`,
      ...(sheets.length > 0 ? [`[all keyframe sheets](${urls.page("tree", `recordings/${name}`)})`] : []),
    ].join(" · "),
    "",
  ]);
}

/** The media block of the PR description. The same runs and receipts always give the same text. */
export function renderMediaBlock(runs) {
  const parts = runs.map((run) => {
    const { repository, commit } = run.receipt;
    const urls = {
      raw: (path) => `https://raw.githubusercontent.com/${repository}/${commit}/${mediaPath(run.manifest, path)}`,
      page: (kind, path) => `https://github.com/${repository}/${kind}/${commit}/${mediaPath(run.manifest, path)}`,
    };
    return { shots: renderShots(run, urls), recordings: renderRecordings(run, urls), withheld: run.receipt.withheld.length };
  });
  const shots = parts.flatMap((part) => part.shots);
  const recordings = parts.flatMap((part) => part.recordings);
  const withheld = parts.reduce((sum, part) => sum + part.withheld, 0);
  const details = shots.length > MAX_OPEN_SURFACES ? "<details>" : "<details open>";
  return [
    `${MEDIA_START} runs=${runs.map(({ manifest }) => manifest.id).join(",")} -->`,
    "",
    ...(shots.length > 0 ? ["### Screenshots", "", ...shots.flatMap((lines) => [details, ...lines, "", "</details>", ""])] : []),
    ...(recordings.length > 0 ? ["### Recordings", "", ...recordings] : []),
    ...(withheld > 0 ? [`Withheld: ${withheld} files of the \`${TELEMETRY_SURFACE}\` surface show host telemetry and stay local.`, ""] : []),
    MEDIA_END,
  ].join("\n");
}

const countOf = (text, part) => text.split(part).length - 1;

/** The only media block of `text` with the runs it names, or null. */
export function findMediaBlock(text) {
  const normalized = toLf(text);
  const match = /^<!-- verification-media:start runs=([\w,-]+) -->\n[\s\S]*?^<!-- verification-media:end -->$/m.exec(normalized);
  if (!match || countOf(normalized, MEDIA_START) !== 1 || countOf(normalized, MEDIA_END) !== 1) return null;
  return { text: match[0], runIds: match[1].split(",") };
}

/** Lines of `text` that open, are inside of, or close a code fence are marked. */
export function markFences(lines) {
  let fence = null;
  return lines.map((line) => {
    const [, marker, info] = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(line) ?? [];
    if (fence) {
      if (marker?.startsWith(fence) && info.trim() === "") fence = null;
      return true;
    }
    if (marker && !(marker[0] === "`" && info.includes("`"))) {
      fence = marker;
      return true;
    }
    return false;
  });
}

/** Puts the block at the end of the evidence section and removes an earlier one. Line endings are kept. */
export function upsertMediaBlock(text, block) {
  const eol = text.includes("\r\n") ? "\r\n" : "\n";
  let source = toLf(text);
  if (source.includes(MEDIA_START) || source.includes(MEDIA_END)) {
    const previous = findMediaBlock(source);
    if (!previous) throw new Error("the PR text has a damaged media block; delete it and publish again");
    source = source.replace(previous.text, () => "");
  }
  const lines = source.split("\n");
  const fenced = markFences(lines);
  const start = lines.findIndex((line, index) => !fenced[index] && line.trimEnd() === EVIDENCE_HEADING);
  if (start === -1) throw new Error(`the PR text has no heading "${EVIDENCE_HEADING}"`);
  const next = lines.findIndex((line, index) => index > start && !fenced[index] && line.startsWith("## "));
  const end = next === -1 ? lines.length : next;
  const section = lines.slice(0, end).join("\n").trimEnd();
  const rest = lines.slice(end).join("\n").trimEnd();
  return `${section}\n\n${block}\n${rest === "" ? "" : `\n${rest}\n`}`.replaceAll("\n", eol);
}

const localImage = (alt, path) =>
  `![${alt}](${/[\s()<>\\]/.test(path) ? `<${path.replace(/[<>\\]/g, "\\$&")}>` : path})`;

/** Markdown with absolute local paths for the final T3 Code reply. Never put it into a PR description. */
export function renderSummary(runs) {
  return runs.flatMap(({ dir, manifest }) => {
    const files = new Map(manifest.files.map(({ path, sha256: hash }) => [path, hash]));
    const shots = [...files.keys()].map((path) => SHOT.exec(path)).filter(Boolean);
    const isShown = ([path, when]) => when === "after" || files.get(path) !== files.get(path.replace("/before/", "/after/"));
    return [
      ...shots.filter(isShown).map((shot) => localImage(shotLabel(shot), join(dir, shot[0]))),
      ...manifest.recordings.map(({ name, video }) => localImage(`Recording ${name}`, join(dir, video))),
    ];
  }).join("\n\n");
}
```

- [ ] **Step 4: Run the tests, typecheck and lint**

Run:

```sh
npx vitest run --project node tests/scripts/verification-media.test.ts
npx tsc --noEmit -p tsconfig.json
npx eslint scripts tests/scripts
```

Expected: 47 tests pass; typecheck and lint print no errors.

- [ ] **Step 5: Commit**

```sh
git add tests/scripts/verification-media.test.ts \
  scripts/lib/verification-media.d.mts \
  scripts/lib/verification-media.mjs
git commit -m "feat(verify): select, scan and render Verification Media"
```

### Task 4: Publishing to the Media Branch

Adds `publishFiles`, which appends files to the **Media Branch** with Git plumbing in an empty directory of the caller. It tells a lost race from a refused push by looking at the branch again, not by reading Git's messages. The tests push to local bare repositories only; an `update` hook moves the branch during the push to create a real race.

**Files:**
- Modify: `scripts/lib/verification-media.d.mts:50`
- Modify: `scripts/lib/verification-media.mjs:3-341`
- Test: `tests/scripts/verification-media.test.ts:1-356`

- [ ] **Step 1: Write the failing tests**

Edit `tests/scripts/verification-media.test.ts`:

```diff
diff --git a/tests/scripts/verification-media.test.ts b/tests/scripts/verification-media.test.ts
--- a/tests/scripts/verification-media.test.ts
+++ b/tests/scripts/verification-media.test.ts
@@ -1,14 +1,17 @@
+import { execFileSync } from "node:child_process";
 import { createHash } from "node:crypto";
-import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
+import {
+  chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync,
+} from "node:fs";
 import { tmpdir } from "node:os";
 import { dirname, join } from "node:path";
 import { crc32 } from "node:zlib";
-import { afterEach, describe, expect, it } from "vitest";
+import { afterEach, beforeEach, describe, expect, it } from "vitest";
 import type { RunManifest } from "../../scripts/lib/verification-evidence.mjs";
 import {
-  createReceipt, findMediaBlock, MAX_FILE_BYTES, MEDIA_END, MEDIA_START, mediaPath, parseGitHubRemote, readReceipt,
-  receiptProblem, renderMediaBlock, renderSummary, scanMedia, selectFiles, upsertMediaBlock, writeReceipt,
-  type MediaItem,
+  createReceipt, findMediaBlock, MAX_FILE_BYTES, MEDIA_BRANCH, MEDIA_END, MEDIA_START, mediaPath, parseGitHubRemote,
+  publishFiles, readReceipt, receiptProblem, renderMediaBlock, renderSummary, scanMedia, selectFiles, upsertMediaBlock,
+  writeReceipt, type MediaItem,
 } from "../../scripts/lib/verification-media.mjs";
 
 const HEAD = "0123456789abcdef0123456789abcdef01234567";
@@ -354,3 +357,129 @@ describe("Markdown", () => {
     expect(renderSummary([{ dir: "/home/me/my (repo)", manifest }])).toContain(`(</home/me/my (repo)/shots/after/${same}>)`);
   });
 });
+
+describe("publishFiles", () => {
+  const gitEnv = { ...process.env, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1" };
+  let remote: string;
+  const git = (...args: string[]) => execFileSync("git", args, { cwd: remote, encoding: "utf8", env: gitEnv, stdio: "pipe" }).trimEnd();
+  const branch = `refs/heads/${MEDIA_BRANCH}`;
+  const log = () => git("rev-list", branch).split("\n");
+  const tree = () => git("ls-tree", "-r", "--name-only", branch).split("\n");
+  const publish = (files: Record<string, Buffer>, options: { env?: NodeJS.ProcessEnv; remoteUrl?: string } = {}) =>
+    publishFiles({
+      gitDir: tempDir(), remoteUrl: remote, message: "media: test", identity: { name: "Test User", email: "test@example.com" },
+      env: gitEnv, files: Object.entries(files).map(([path, data]) => ({ path, data })), ...options,
+    });
+
+  /** Lets another publish win the race: the branch moves after the push was accepted, before it is stored. */
+  function moveDuringPush(times: number) {
+    const hook = join(remote, "hooks/update");
+    mkdirSync(dirname(hook), { recursive: true });
+    writeFileSync(hook, [
+      "#!/bin/sh",
+      `n=$(cat "${remote}/races" 2>/dev/null || echo 0)`,
+      `[ "$n" -ge ${times} ] && exit 0`,
+      `echo $((n + 1)) > "${remote}/races"`,
+      `tip=$(git rev-parse ${branch})`,
+      `new=$(GIT_AUTHOR_NAME=o GIT_AUTHOR_EMAIL=o@example.com GIT_COMMITTER_NAME=o GIT_COMMITTER_EMAIL=o@example.com git commit-tree "$tip^{tree}" -p "$tip" -m "race $n")`,
+      `git update-ref ${branch} "$new"`,
+    ].join("\n"));
+    chmodSync(hook, 0o755);
+  }
+
+  beforeEach(() => {
+    remote = tempDir();
+    git("init", "--quiet", "--bare");
+    git("config", "uploadpack.allowFilter", "true");
+  });
+
+  it("creates an orphan branch with a README, then appends", () => {
+    const first = publish({ "pr-media/a/one.png": png("one") });
+    expect(first).toEqual({ commit: git("rev-parse", branch), pushed: true });
+    expect(tree()).toEqual(["README.md", "pr-media/a/one.png"]);
+    expect(git("log", "--format=%an <%ae> %s", branch)).toBe("Test User <test@example.com> media: test");
+    const second = publish({ "pr-media/b/two.png": png("two"), "pr-media/a/one.png": png("one") });
+    expect(tree()).toEqual(["README.md", "pr-media/a/one.png", "pr-media/b/two.png"]);
+    expect(log()).toEqual([second.commit, first.commit]);
+    expect(execFileSync("git", ["cat-file", "blob", `${branch}:pr-media/b/two.png`], { cwd: remote })).toEqual(png("two"));
+  });
+
+  it("does not push again what is already there", () => {
+    const { commit } = publish({ "pr-media/a/one.png": png("one") });
+    expect(publish({ "pr-media/a/one.png": png("one") })).toEqual({ commit, pushed: false });
+    expect(log()).toEqual([commit]);
+  });
+
+  it("refuses to replace a published file", () => {
+    const { commit } = publish({ "pr-media/a/one.png": png("one") });
+    expect(() => publish({ "pr-media/a/one.png": png("other") })).toThrow(/a\/one\.png is already published with other content/);
+    expect(log()).toEqual([commit]);
+  });
+
+  it("downloads no published media", () => {
+    publish({ "pr-media/a/one.png": png("one") });
+    const gitDir = tempDir();
+    publishFiles({
+      gitDir, remoteUrl: `file://${remote}`, message: "m", identity: { name: "t", email: "t@example.com" }, env: gitEnv,
+      files: [{ path: "pr-media/b/two.png", data: png("two") }],
+    });
+    const old = git("rev-parse", `${branch}:pr-media/a/one.png`);
+    expect(() => execFileSync("git", ["cat-file", "-e", old], {
+      cwd: gitDir, stdio: "pipe", env: { ...gitEnv, GIT_NO_LAZY_FETCH: "1" },
+    })).toThrow();
+    expect(tree()).toHaveLength(3);
+  });
+
+  it("tries again when another publish wins the race, and keeps both", () => {
+    publish({ "pr-media/a/one.png": png("one") });
+    moveDuringPush(2);
+    const { commit } = publish({ "pr-media/b/two.png": png("two") });
+    expect(git("log", "--format=%s", branch).split("\n")).toEqual(["media: test", "race 1", "race 0", "media: test"]);
+    expect(git("rev-parse", branch)).toBe(commit);
+  });
+
+  it("gives up after three lost races", () => {
+    publish({ "pr-media/a/one.png": png("one") });
+    moveDuringPush(9);
+    expect(() => publish({ "pr-media/b/two.png": png("two") })).toThrow(/moved during 3 attempts/);
+    expect(readFileSync(join(remote, "races"), "utf8").trim()).toBe("3");
+  });
+
+  it("reports a refused push at once, and hides credentials in remote URLs", () => {
+    mkdirSync(join(remote, "hooks"), { recursive: true });
+    writeFileSync(join(remote, "hooks/pre-receive"), "#!/bin/sh\necho denied >&2\nexit 1\n", { mode: 0o755 });
+    expect(() => publish({ "pr-media/a/one.png": png("one") })).toThrow(/git push failed: .*denied/s);
+    let message = "";
+    try {
+      publish({ "a.png": png() }, { remoteUrl: "https://user:hunter2secret@127.0.0.1:1/example/pelen.git" });
+    } catch (error) {
+      message = String(error);
+    }
+    expect(message).toMatch(/git ls-remote failed/);
+    expect(message).not.toMatch(/hunter2secret|user:/);
+  });
+
+  it("ignores the repository, index and hooks of the caller", () => {
+    const checkout = tempDir();
+    const local = (...args: string[]) => execFileSync("git", args, { cwd: checkout, encoding: "utf8", env: gitEnv, stdio: "pipe" });
+    local("init", "--quiet");
+    writeFileSync(join(checkout, "staged.txt"), "x");
+    local("add", "staged.txt");
+    const before = [local("status", "--porcelain"), local("for-each-ref"), local("worktree", "list")];
+    const hooks = join(checkout, "hooks");
+    mkdirSync(hooks);
+    writeFileSync(join(hooks, "pre-push"), `#!/bin/sh\ntouch "${checkout}/hook-ran"\nexit 1\n`, { mode: 0o755 });
+    const config = join(tempDir(), "gitconfig");
+    writeFileSync(config, `[core]\n\thooksPath = ${hooks}\n`);
+    publish({ "pr-media/a/one.png": png("one") }, {
+      env: {
+        ...gitEnv, GIT_CONFIG_GLOBAL: config, GIT_DIR: join(checkout, ".git"), GIT_WORK_TREE: checkout,
+        GIT_INDEX_FILE: join(checkout, ".git/index"), GIT_OBJECT_DIRECTORY: join(checkout, ".git/objects"),
+      },
+    });
+    expect(tree()).toEqual(["README.md", "pr-media/a/one.png"]);
+    rmSync(hooks, { recursive: true });
+    expect([local("status", "--porcelain"), local("for-each-ref"), local("worktree", "list")]).toEqual(before);
+    expect(existsSync(join(checkout, "hook-ran"))).toBe(false);
+  });
+});
```

- [ ] **Step 2: Run the tests to verify they fail**

Run:

```sh
npx vitest run --project node tests/scripts/verification-media.test.ts -t publishFiles
```

Expected: FAIL, 8 tests with `publishFiles is not a function`.

- [ ] **Step 3: Implement**

Edit `scripts/lib/verification-media.d.mts`:

```diff
diff --git a/scripts/lib/verification-media.d.mts b/scripts/lib/verification-media.d.mts
--- a/scripts/lib/verification-media.d.mts
+++ b/scripts/lib/verification-media.d.mts
@@ -48,3 +48,14 @@ export declare function findMediaBlock(text: string): { text: string; runIds: st
 export declare function markFences(lines: readonly string[]): boolean[];
 export declare function upsertMediaBlock(text: string, block: string): string;
 export declare function renderSummary(runs: readonly { dir: string; manifest: RunManifest }[]): string;
+/** The remote is missing, refuses the push or keeps moving. */
+export declare class MediaBlockedError extends Error {}
+export declare function publishFiles(options: {
+  /** An existing empty directory that becomes a bare repository; the caller removes it. */
+  gitDir: string;
+  remoteUrl: string;
+  files: readonly BranchFile[];
+  message: string;
+  identity: { name: string; email: string };
+  env?: Env;
+}): { commit: string; pushed: boolean };
```

Edit `scripts/lib/verification-media.mjs`:

```diff
diff --git a/scripts/lib/verification-media.mjs b/scripts/lib/verification-media.mjs
--- a/scripts/lib/verification-media.mjs
+++ b/scripts/lib/verification-media.mjs
@@ -1,6 +1,7 @@
 // Verification Media: which files of a run may be published, the scan they must pass, the local Media
 // Receipt that proves the publication, and the Markdown that shows them. Built-in modules only.
 import { Buffer } from "node:buffer";
+import { execFileSync } from "node:child_process";
 import { createHash } from "node:crypto";
 import { lstatSync, mkdirSync, readFileSync, realpathSync, renameSync, writeFileSync } from "node:fs";
 import { dirname, join, sep } from "node:path";
@@ -339,3 +340,108 @@ export function renderSummary(runs) {
     ];
   }).join("\n\n");
 }
+
+// ---------------------------------------------------------------------------------------------
+// Publishing
+
+const MEDIA_REF = `refs/heads/${MEDIA_BRANCH}`;
+const TIP_REF = "refs/pelen/tip";
+const MAX_PUSH_ATTEMPTS = 3;
+const GIT_TIMEOUT_MS = 120_000;
+/** They would point git at the repository of the caller, for example inside a hook. */
+const GIT_LOCATION = [
+  "GIT_DIR", "GIT_WORK_TREE", "GIT_INDEX_FILE", "GIT_OBJECT_DIRECTORY", "GIT_ALTERNATE_OBJECT_DIRECTORIES",
+];
+const BRANCH_README = `# Verification Media
+
+Screenshots and recordings that pull requests of this repository embed by commit SHA. The script
+\`npm run verify:publish-media\` appends them. Never merge, rewrite or delete this branch.
+`;
+
+/** The remote cannot be used right now. Every other publishing error is a problem with the files. */
+export class MediaBlockedError extends Error {}
+
+const redact = (text) =>
+  KEY_SHAPES.reduce(
+    (result, { pattern }) => result.replace(new RegExp(pattern.source, "g"), "[redacted]"),
+    text.replace(/([a-z][a-z0-9+.-]*:\/\/)[^\s/@]+@/gi, "$1"),
+  );
+
+function createGit(gitDir, env, identity) {
+  const childEnv = Object.fromEntries(Object.entries(env).filter(([name]) => !GIT_LOCATION.includes(name)));
+  Object.assign(childEnv, {
+    // Only the tip of the branch is fetched. Nothing here needs the content of older media.
+    GIT_TERMINAL_PROMPT: "0", GIT_NO_LAZY_FETCH: "1",
+    GIT_AUTHOR_NAME: identity.name, GIT_AUTHOR_EMAIL: identity.email,
+    GIT_COMMITTER_NAME: identity.name, GIT_COMMITTER_EMAIL: identity.email,
+  });
+  return (args, input = "") => {
+    try {
+      return execFileSync("git", ["-c", "core.hooksPath=/dev/null", ...args], {
+        cwd: gitDir, env: childEnv, input, encoding: "utf8", stdio: ["pipe", "pipe", "pipe"],
+        timeout: GIT_TIMEOUT_MS, maxBuffer: 256 * 1024 * 1024,
+      }).trimEnd();
+    } catch (error) {
+      const reason = redact(String(error.stderr ?? "").trim() || String(error.code ?? "unknown error"));
+      throw new MediaBlockedError(`git ${args[0]} failed: ${reason}`);
+    }
+  };
+}
+
+/** Blob IDs by path. */
+function readEntries(output) {
+  return new Map(output.split("\0").filter(Boolean).map((line) => {
+    const [meta, path] = line.split("\t");
+    return [path, meta.split(" ").find((part) => SHA.test(part))];
+  }));
+}
+
+/**
+ * Appends the files to the Media Branch of `remoteUrl` and returns the commit that contains them. Works
+ * in the empty directory `gitDir` only: no checkout, index or hook of the caller is read or changed.
+ */
+export function publishFiles({ gitDir, remoteUrl, files, message, identity, env = process.env }) {
+  const git = createGit(gitDir, env, identity);
+  const remoteTip = () => git(["ls-remote", "media", MEDIA_REF]).split("\t")[0] || null;
+  const fetchTip = () =>
+    git(["fetch", "--quiet", "--no-tags", "--depth=1", "--filter=blob:none", "media", `+${MEDIA_REF}:${TIP_REF}`]);
+
+  git(["init", "--quiet", "--bare", "--template=", "--object-format=sha1"]);
+  // A named remote keeps a token in the URL out of the arguments.
+  git(["config", "remote.media.url", remoteUrl]);
+  const blobs = new Map(files.map(({ path, data }) => [path, git(["hash-object", "-w", "--stdin"], data)]));
+
+  for (let attempt = 1; attempt <= MAX_PUSH_ATTEMPTS; attempt += 1) {
+    const hasBranch = remoteTip() !== null;
+    if (hasBranch) fetchTip();
+    const parent = hasBranch ? git(["rev-parse", TIP_REF]) : null;
+    git(parent ? ["read-tree", parent] : ["read-tree", "--empty"]);
+    const existing = readEntries(git(["ls-files", "--stage", "-z"]));
+    const conflict = [...blobs].find(([path, blob]) => (existing.get(path) ?? blob) !== blob);
+    if (conflict) throw new Error(`${conflict[0]} is already published with other content; make a new run`);
+
+    const added = [...blobs].filter(([path]) => !existing.has(path));
+    if (parent && added.length === 0) return { commit: parent, pushed: false };
+    if (!existing.has("README.md")) added.push(["README.md", git(["hash-object", "-w", "--stdin"], BRANCH_README)]);
+    git(["update-index", "--add", ...added.flatMap(([path, blob]) => ["--cacheinfo", `100644,${blob},${path}`])]);
+    const tree = git(["write-tree", "--missing-ok"]);
+    const commit = git(["commit-tree", tree, ...(parent ? ["-p", parent] : []), "-m", message]);
+    try {
+      git(["push", "--quiet", "media", `${commit}:${MEDIA_REF}`]);
+    } catch (error) {
+      // Only a branch that moved in the meantime is worth another attempt.
+      if (remoteTip() === parent) throw error;
+      continue;
+    }
+    if (remoteTip() !== commit) {
+      // Another publish may have followed at once. The branch is append-only, so it must contain these files.
+      fetchTip();
+      const landed = readEntries(git(["ls-tree", "-r", "-z", TIP_REF]));
+      if ([...blobs].some(([path, blob]) => landed.get(path) !== blob)) {
+        throw new MediaBlockedError(`the pushed files are not on ${MEDIA_BRANCH}`);
+      }
+    }
+    return { commit, pushed: true };
+  }
+  throw new MediaBlockedError(`${MEDIA_BRANCH} moved during ${MAX_PUSH_ATTEMPTS} attempts; try again`);
+}
```

- [ ] **Step 4: Run the tests, typecheck and lint**

Run:

```sh
npx vitest run --project node tests/scripts/verification-media.test.ts
npx tsc --noEmit -p tsconfig.json
npx eslint scripts tests/scripts
```

Expected: 55 tests pass; typecheck and lint print no errors.

- [ ] **Step 5: Commit**

```sh
git add tests/scripts/verification-media.test.ts \
  scripts/lib/verification-media.d.mts \
  scripts/lib/verification-media.mjs
git commit -m "feat(verify): append media to the Media Branch"
```

### Task 5: Runs whose media belongs in the PR

`planMedia` picks the newest accepted run for every **Demo Surface** that a passed V3 or V4 row needs. It uses the same row checks as `verify:check`, so an unfinished row or a stale run publishes nothing. `checkEvidence` and `planMedia` now share `readEvidence`; the results of `checkEvidence` do not change in this task. The run fixture gets real screenshot and recording paths, which Task 7 needs too.

**Files:**
- Modify: `scripts/lib/verification-evidence.d.mts:96`
- Modify: `scripts/lib/verification-evidence.mjs:8-671`
- Test: `tests/scripts/verify-matrix.test.ts:9-1118`

- [ ] **Step 1: Write the failing tests**

Edit `tests/scripts/verify-matrix.test.ts`:

```diff
diff --git a/tests/scripts/verify-matrix.test.ts b/tests/scripts/verify-matrix.test.ts
--- a/tests/scripts/verify-matrix.test.ts
+++ b/tests/scripts/verify-matrix.test.ts
@@ -7,6 +7,7 @@ import { afterEach, beforeEach, describe, expect, it } from "vitest";
 import {
   checkEvidence,
   parsePrSection,
+  planMedia,
   planRange,
   processStart,
   renderPrSection,
@@ -75,7 +76,10 @@ function manifest(overrides: Partial<RunManifest> = {}): RunManifest {
   const bytes = Buffer.from(content);
   const sha256 = createHash("sha256").update(bytes).digest("hex");
   const recorded = (overrides.recordings ?? []).flatMap(({ video, sheets }) => [video, ...sheets]);
-  const files = ["evidence.txt", ...recorded].map((path) => ({ path, sha256, bytes: bytes.length }));
+  const shots = overrides.shots === undefined ? { surfaces: ["tasks" as const], before: base } : overrides.shots;
+  const shown = (shots?.surfaces ?? []).flatMap((surface) =>
+    ["after", ...(shots?.before ? ["before"] : [])].map((when) => `shots/${when}/${surface}-light-1280.png`));
+  const files = ["evidence.txt", ...shown, ...recorded].map((path) => ({ path, sha256, bytes: bytes.length }));
   for (const { path } of files) write(`${dir}/${path}`, content);
   const head = overrides.head ?? git("rev-parse", "HEAD").trim();
   const value: RunManifest = {
@@ -90,7 +94,7 @@ function manifest(overrides: Partial<RunManifest> = {}): RunManifest {
     result: "passed",
     rows: ["V2", "V3"],
     journeys: ["tasks"],
-    shots: { surfaces: ["tasks"], before: base },
+    shots,
     recordings: [],
     adhoc: [],
     tests: [],
@@ -109,7 +113,7 @@ function recordingsOf(
 ): RunManifest["recordings"] {
   return projects.map((project) => {
     const name = `${project}-${basename(spec, ".e2e.ts")}`;
-    return { name, spec, project, video: `${name}.webm`, sheets: [`${name}.png`] };
+    return { name, spec, project, video: `recordings/${name}.webm`, sheets: [`recordings/${name}/sheet-01.png`] };
   });
 }
 
@@ -1118,6 +1122,72 @@ describe("evidence checker", () => {
   );
 });
 
+describe("planMedia", () => {
+  const older = "20261221-080000-aa11";
+  const newer = "20261223-080000-bb22";
+  const view = "demo/src/views/TasksView.tsx";
+  const plan = () => {
+    const { runs, errors } = planMedia({ repoRoot: root });
+    return { runs: runs.map(({ manifest: { id } }) => id), errors };
+  };
+
+  it("takes the newest run of every surface, oldest first", () => {
+    const head = accepted();
+    manifest({ id: older, head });
+    expect(plan()).toEqual({ runs: [manifestId], errors: [] });
+    manifest({ id: newer, head });
+    expect(plan()).toEqual({ runs: [newer], errors: [] });
+    const next = commit({ "demo/src/views/EvalView.tsx": "new\n" });
+    manifest({ id: older, head: next, journeys: ["eval"], shots: { surfaces: ["eval"], before: base } });
+    pr(prRows(head));
+    expect(plan()).toEqual({ runs: [older, newer], errors: [] });
+    expect(planMedia({ repoRoot: root })).toMatchObject({
+      prFile: join(root, prFile), runs: [{ dir: join(root, "demo/.verify/runs", older) }, {}],
+    });
+  });
+
+  it("ignores runs that the checker does not accept", () => {
+    const head = accepted();
+    manifest({ id: newer, head, dirty: true });
+    manifest({ id: "20261223-080000-cc33", head, mode: "live" });
+    manifest({ id: "20261223-080000-dd44", head, result: "failed" });
+    manifest({ id: "20261223-080000-ee55", head: base });
+    expect(plan().runs).toEqual([manifestId]);
+  });
+
+  it("adds the run of a V4 row, also when the plan does not select it", () => {
+    const head = commit({ [view]: "changed\n" });
+    manifest({ head });
+    manifest({ id: newer, head, rows: ["V4"], shots: null, recordings: recordingsOf() });
+    pr(prRows(head, { V4: pass(head) }));
+    expect(plan()).toEqual({ runs: [manifestId, newer], errors: [] });
+  });
+
+  it.each([
+    ["is unfinished", (head: string) => `TODO | ${head} | <fill in: demo tasks view>`, /^V3: unfinished/],
+    ["still has a placeholder", (head: string) => `PASS | ${head} | tasks; <what you saw>`, /^V3: PASS contains the placeholder/],
+    ["failed", (head: string) => `FAIL | ${head} | the sidebar overlaps the list`, /^V3: FAIL/],
+  ])("refuses a V3 row that %s, because nobody has accepted the images", (_name, row, message) => {
+    const head = accepted();
+    pr(prRows(head, { V0: `TODO | ${head} | <fill in: every pull request>`, V3: row(head) }));
+    expect(plan()).toEqual({ runs: [], errors: [expect.stringMatching(message)] });
+  });
+
+  it("has nothing to publish for waived and unselected rows", () => {
+    const head = accepted();
+    pr(prRows(head, { V3: `WAIVED | ${head} | only a comment changed in the view` }));
+    expect(plan()).toEqual({ runs: [], errors: [] });
+  });
+
+  it("reports a missing PR file and a stale run", () => {
+    accepted();
+    commit({ [view]: "again\n" });
+    expect(plan()).toEqual({ runs: [], errors: [expect.stringMatching(/^V3: stale run manifest for tasks/)] });
+    rmSync(join(root, prFile));
+    expect(plan()).toEqual({ runs: [], errors: [expect.stringMatching(/pr\.md cannot be read/)] });
+  });
+});
+
 describe("command line", () => {
   function run(...argv: string[]): { code: number; stdout: string; stderr: string } {
     let stdout = "";
```

- [ ] **Step 2: Run the tests to verify they fail**

Run:

```sh
npx vitest run --project node tests/scripts/verify-matrix.test.ts -t planMedia
```

Expected: FAIL, 8 tests with `planMedia is not a function`.

- [ ] **Step 3: Implement**

Edit `scripts/lib/verification-evidence.d.mts`:

```diff
diff --git a/scripts/lib/verification-evidence.d.mts b/scripts/lib/verification-evidence.d.mts
--- a/scripts/lib/verification-evidence.d.mts
+++ b/scripts/lib/verification-evidence.d.mts
@@ -94,3 +94,14 @@ export declare function readManifests(repoRoot: string): { dir: string; manifest
  * planned surface. All other rows, and unselected ones, are stale if that diff selects the row.
  */
 export declare function checkEvidence(options: { repoRoot: string; base?: string; file?: string }): EvidenceCheck;
+/** Input of `verify:publish-media`. */
+export interface MediaPlan {
+  /** Absolute path of the PR text. */
+  prFile: string;
+  /** Per surface the newest run that backs a PASS of V3 or V4, oldest first. Empty if there are errors. */
+  runs: { dir: string; manifest: RunManifest }[];
+  /** Why V3 or V4 is not finished. */
+  errors: string[];
+}
+/** Runs whose Verification Media belongs into the PR, by the rules of `checkEvidence` for V3 and V4. */
+export declare function planMedia(options: { repoRoot: string; base?: string; file?: string }): MediaPlan;
```

Edit `scripts/lib/verification-evidence.mjs`:

```diff
diff --git a/scripts/lib/verification-evidence.mjs b/scripts/lib/verification-evidence.mjs
--- a/scripts/lib/verification-evidence.mjs
+++ b/scripts/lib/verification-evidence.mjs
@@ -5,8 +5,8 @@ import { createHash } from "node:crypto";
 import { existsSync, lstatSync, readFileSync, readdirSync } from "node:fs";
 import { createRequire } from "node:module";
 import { isAbsolute, join, relative, resolve, sep } from "node:path";
-import { KEY_SHAPES } from "../guardrails.mjs";
 import { ROWS, SURFACES, isRendered, planFor } from "./verification-matrix.mjs";
+import { keyShapeOf, markFences } from "./verification-media.mjs";
 
 /** @typedef {import("./verification-evidence.d.mts").RunManifest} RunManifest */
 /** @typedef {import("./verification-evidence.d.mts").EvidenceRow} EvidenceRow */
@@ -38,6 +38,8 @@ const GENERATED_PLACEHOLDER = new RegExp(
   "i",
 );
 const MIN_DETAIL_LENGTH = 10;
+/** Rows whose evidence reviewers look at, so a PASS also needs published Verification Media. */
+const MEDIA_ROWS = ["V3", "V4"];
 const SHORT_SHA_LENGTH = 12;
 const MAX_CHANGED_TEXT_BYTES = 1024 * 1024;
 const MAX_SCANNED_BYTES = 5 * 1024 * 1024;
@@ -291,23 +293,13 @@ export function renderPrSection(plan, head) {
 
 /** Lines of the evidence section outside code fences, or null without the heading. */
 function sectionLines(text) {
-  let fence = null;
-  let lines = null;
-  for (const line of text.split(/\r?\n/)) {
-    const [, marker, info] = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(line) ?? [];
-    if (fence) {
-      if (marker?.startsWith(fence) && info.trim() === "") fence = null;
-    } else if (marker && !(marker[0] === "`" && info.includes("`"))) {
-      fence = marker;
-    } else if (lines && line.startsWith("## ")) {
-      break;
-    } else if (lines) {
-      lines.push(line);
-    } else if (line.trimEnd() === HEADING) {
-      lines = [];
-    }
-  }
-  return lines;
+  const all = text.split(/\r?\n/);
+  const fenced = markFences(all);
+  const lines = all.filter((_, index) => !fenced[index]);
+  const start = lines.findIndex((line) => line.trimEnd() === HEADING);
+  if (start === -1) return null;
+  const end = lines.findIndex((line, index) => index > start && line.startsWith("## "));
+  return lines.slice(start + 1, end === -1 ? undefined : end);
 }
 
 /** @returns {{ rows: Map<import("./verification-matrix.d.mts").RowId, EvidenceRow>, errors: string[] }} */
@@ -468,43 +460,52 @@ function createContext({ repoRoot, plan, prRows, base, baseRef }) {
     )
       .filter(({ manifest }) => supports(id, manifest))
       .map((run) => ({
-        manifest: run.manifest,
+        ...run,
         commit: once(run, () => (isComplete(run) ? resolveSha(repoRoot, run.manifest.head) : null)),
       }))
       .filter(({ commit }) => commit);
 
   /**
-   * Commits whose runs count for the row, and the planned surfaces without such a run. `flaws` says by
-   * surface why a run that is not outdated there does not count. Without planned surfaces, any will do.
+   * Commits and runs that count for the row, newest run first and with the surfaces it counts for, and the
+   * planned surfaces without such a run. `flaws` says by surface why a run that is not outdated there does
+   * not count. Without planned surfaces, any will do.
    */
   const demoEvidence = (id) =>
     once(id, () => {
       const { surfaces } = planned.get(id);
       const isPlanned = surfaces.length > 0;
       const commits = new Set();
+      const runs = [];
       const fresh = new Set();
       const stale = new Set();
       const flaws = new Map();
-      for (const { manifest, commit } of usableRuns(id)) {
+      for (const { dir, manifest, commit } of usableRuns(id)) {
         const shown = shownSurfaces(id, manifest, isPlanned ? surfaces : SURFACES.map((surface) => surface.id));
         if (isPlanned && shown.length === 0) continue;
         const again = outdated(id, commit);
         if (!isPlanned && again.length > 0) continue;
         // Only an ad-hoc spec for a row that is not selected shows no surface.
         let counts = shown.length === 0;
+        const covered = [];
         for (const surface of shown) {
           const flaw = again.includes(surface) ? null : flawOf(id, manifest, surface);
           if (again.includes(surface)) stale.add(surface);
           else if (flaw) flaws.set(surface, flaw);
           else {
             fresh.add(surface);
+            covered.push(surface);
             counts = true;
           }
         }
-        if (counts) commits.add(commit);
+        if (counts) {
+          commits.add(commit);
+          runs.push({ dir, manifest, commit, surfaces: covered });
+        }
       }
       const missing = surfaces.filter((surface) => !fresh.has(surface));
-      return { commits, missing, flaws, stale: missing.filter((surface) => stale.has(surface) && !flaws.has(surface)) };
+      // Run IDs start with their time.
+      runs.sort((a, b) => (a.manifest.id < b.manifest.id ? 1 : -1));
+      return { commits, runs, missing, flaws, stale: missing.filter((surface) => stale.has(surface) && !flaws.has(surface)) };
     });
 
   /** One command for all demo rows that still need a run. */
@@ -624,8 +625,6 @@ function checkProcessGroups(repoRoot) {
   });
 }
 
-const keyShapeOf = (text) => KEY_SHAPES.find(({ pattern }) => pattern.test(text))?.name;
-
 function displayPath(repoRoot, path) {
   const local = relative(repoRoot, path);
   const shown = local.startsWith("..") || isAbsolute(local) ? path : local.split(sep).join("/");
@@ -643,32 +642,64 @@ function checkSecrets(repoRoot, prFile, prText) {
   });
 }
 
+/** What the checker and the publisher both start from. `text` is null, and `context` missing, without a PR file. */
+function readEvidence({ repoRoot, base, file = DEFAULT_PR_FILE }) {
+  const from = resolveBase(repoRoot, base);
+  const plan = planRange({ repoRoot, from, to: "HEAD" });
+  const prFile = resolve(repoRoot, file);
+  let text;
+  try {
+    text = readFileSync(prFile, "utf8");
+  } catch {
+    const error = `${displayPath(repoRoot, prFile)} cannot be read; start from the output of verify:plan -- --markdown`;
+    return { from, plan, prFile, text: null, errors: [error] };
+  }
+  const { rows, errors } = parsePrSection(text);
+  return { from, plan, prFile, text, errors, rows, context: createContext({ repoRoot, plan, prRows: rows, base: from, baseRef: base }) };
+}
+
+const passedMediaRows = (rows) => MEDIA_ROWS.map((id) => rows.get(id)).filter((row) => row?.status === "PASS");
+
+/** The newest run for every surface that a passed V3 or V4 row needs, oldest first. */
+function newestMediaRuns({ repoRoot, planned, demoEvidence }, rows) {
+  const chosen = new Map();
+  for (const { id, sha } of passedMediaRows(rows)) {
+    const { runs } = demoEvidence(id);
+    const { surfaces } = planned.get(id);
+    const needed = surfaces.length > 0
+      ? surfaces.map((surface) => runs.find((run) => run.surfaces.includes(surface)))
+      : [runs.find((run) => run.commit === resolveSha(repoRoot, sha))];
+    for (const { dir, manifest } of needed) chosen.set(manifest.id, { dir, manifest });
+  }
+  return [...chosen.keys()].sort().map((id) => chosen.get(id));
+}
+
+/** @returns {import("./verification-evidence.d.mts").MediaPlan} */
+export function planMedia(options) {
+  const { prFile, text, errors, rows, context } = readEvidence(options);
+  if (text === null) return { prFile, runs: [], errors };
+  const problems = MEDIA_ROWS.flatMap((id) => {
+    const row = rows.get(id);
+    return (row ? checkRow(context, row) : `${id}: row is missing or incomplete`) ?? [];
+  });
+  return { prFile, runs: problems.length > 0 ? [] : newestMediaRuns(context, rows), errors: problems };
+}
+
 /** @returns {{ base: string, plan: Plan, errors: string[], waived: { id: string, reason: string }[] }} */
-export function checkEvidence({ repoRoot, base, file = DEFAULT_PR_FILE }) {
+export function checkEvidence({ repoRoot, base, file }) {
   const errors = [];
   if (git(repoRoot, ["status", "--porcelain", "--untracked-files=normal"]) !== "") {
     errors.push("uncommitted or untracked files; evidence must name a commit");
   }
-  const from = resolveBase(repoRoot, base);
+  const { from, plan, prFile, text: prText, errors: sectionErrors, rows, context } = readEvidence({ repoRoot, base, file });
   if (from === resolveCommit(repoRoot, "HEAD")) {
     errors.push(`nothing to check: base equals HEAD (${short(from)}); commit the change or pass --base <ref>`);
   }
-  const plan = planRange({ repoRoot, from, to: "HEAD" });
+  errors.push(...sectionErrors);
   const waived = [];
-
-  const prFile = resolve(repoRoot, file);
-  let prText = null;
-  try {
-    prText = readFileSync(prFile, "utf8");
-  } catch {
-    errors.push(`${displayPath(repoRoot, prFile)} cannot be read; start from the output of verify:plan -- --markdown`);
-  }
   if (prText !== null) {
-    const section = parsePrSection(prText);
-    const context = createContext({ repoRoot, plan, prRows: section.rows, base: from, baseRef: base });
-    errors.push(...section.errors);
     for (const { id } of ROWS) {
-      const row = section.rows.get(id);
+      const row = rows.get(id);
       const error = row && checkRow(context, row);
       if (error) errors.push(error);
       if (row?.status === "WAIVED") {
```

- [ ] **Step 4: Run the tests, typecheck and lint**

Run:

```sh
npx vitest run --project node tests/scripts/verify-matrix.test.ts
npx tsc --noEmit -p tsconfig.json
npx eslint scripts tests/scripts
```

Expected: 142 tests pass, including every earlier one; typecheck and lint print no errors.

- [ ] **Step 5: Commit**

```sh
git add tests/scripts/verify-matrix.test.ts \
  scripts/lib/verification-evidence.d.mts \
  scripts/lib/verification-evidence.mjs
git commit -m "feat(verify): plan media from accepted runs"
```

### Task 6: The `verify:publish-media` command

Connects Tasks 3 to 5: plan, select, scan, push, **Media Receipts**, PR text. It checks the length and content of the final PR text before the push, with a placeholder commit of the same length. Its temporary repository is a recorded `media` directory of `verify-demo.mjs`, so a killed publish is cleaned up like any other run.

The command reads the configured remote URL before Git applies `insteadOf`. The tests rely on this: the URL names GitHub, and `insteadOf` sends Git to a local repository.

**Files:**
- Modify: `package.json:170`
- Create: `scripts/publish-media.d.mts`
- Create: `scripts/publish-media.mjs`
- Modify: `scripts/verify-demo.d.mts:35-64`
- Modify: `scripts/verify-demo.mjs:393-977`
- Test: `tests/integration/verify-demo.test.ts:26-662`
- Test: `tests/scripts/verification-media.test.ts:4-485`

- [ ] **Step 1: Write the failing tests**

Edit `tests/integration/verify-demo.test.ts`:

```diff
diff --git a/tests/integration/verify-demo.test.ts b/tests/integration/verify-demo.test.ts
--- a/tests/integration/verify-demo.test.ts
+++ b/tests/integration/verify-demo.test.ts
@@ -24,6 +24,7 @@ import {
   parseDemoArgs,
   passedJourneys,
   passedVideos,
+  publishHint,
   reapProcessGroups,
   reapTempDirs,
   renderReport,
@@ -523,6 +524,13 @@ describe("suggestedRows", () => {
     expect(suggestedRows(manifest({ dirty: true }))).toEqual([]);
     expect(suggestedRows(manifest({ result: "failed" }))).toEqual([]);
   });
+
+  it("names the publish command for runs that can back V3 or V4", () => {
+    const shots = { surfaces: ["tasks" as const], before: "b".repeat(40) };
+    expect(publishHint(manifest({ rows: ["V2", "V3"], shots }))).toMatch(/look at every image.*npm run verify:publish-media$/);
+    expect(publishHint(manifest({ rows: ["V2"] }))).toBeNull();
+    expect(publishHint(manifest({ rows: ["V2", "V3"], shots, dirty: true }))).toBeNull();
+  });
 });
 
 describe("acquireLock", () => {
@@ -646,11 +654,12 @@ describe("reapTempDirs", () => {
     expect(existsSync(stuck.dir) || existsSync(stuck.record)).toBe(false);
   });
 
-  it("removes the raw output of a killed live run", async () => {
+  it.each(["live", "media"] as const)("removes the %s directory of a killed command", async (kind) => {
     const repoRoot = realpathSync(tempDir());
     const session = createSession({ repoRoot });
-    const { dir, remove } = ownTempDir(session, "live");
-    const record = join(repoRoot, "demo/.verify/state/live", `${basename(dir)}.json`);
+    const { dir, remove } = ownTempDir(session, kind);
+    expect(basename(dir)).toMatch(new RegExp(`^pelen-verify-${kind}-`));
+    const record = join(repoRoot, "demo/.verify/state", kind, `${basename(dir)}.json`);
     tempDirs.push(dir);
     write(join(dir, "results.json"), "raw reply");
     expect(reapTempDirs(repoRoot)).toEqual([]);
@@ -659,7 +668,7 @@ describe("reapTempDirs", () => {
     expect(existsSync(dir) || existsSync(record)).toBe(false);
     await remove();
 
-    const again = ownTempDir(session, "live");
+    const again = ownTempDir(session, kind);
     await session.end();
     expect(existsSync(again.dir)).toBe(false);
     expect(readdirSync(dirname(record))).toEqual([]);
```

Edit `tests/scripts/verification-media.test.ts`:

```diff
diff --git a/tests/scripts/verification-media.test.ts b/tests/scripts/verification-media.test.ts
--- a/tests/scripts/verification-media.test.ts
+++ b/tests/scripts/verification-media.test.ts
@@ -1,7 +1,8 @@
 import { execFileSync } from "node:child_process";
 import { createHash } from "node:crypto";
 import {
-  chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync,
+  chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, symlinkSync,
+  writeFileSync,
 } from "node:fs";
 import { tmpdir } from "node:os";
 import { dirname, join } from "node:path";
@@ -483,3 +484,170 @@ describe("publishFiles", () => {
     expect(existsSync(join(checkout, "hook-ran"))).toBe(false);
   });
 });
+
+// Bun has no `node:sqlite`, which `publish-media.mjs` loads via `verify-demo.mjs`.
+describe.skipIf(process.versions.bun !== undefined)("verify:publish-media", () => {
+  const URL_IN_CONFIG = "https://github.com/example/pelen.git";
+  const branch = `refs/heads/${MEDIA_BRANCH}`;
+  let repo: string;
+  let remote: string;
+  let head: string;
+  let env: NodeJS.ProcessEnv;
+  let publishMain: typeof import("../../scripts/publish-media.mjs").main;
+  const gitIn = (cwd: string, ...args: string[]) => execFileSync("git", args, { cwd, encoding: "utf8", env, stdio: "pipe" }).trimEnd();
+  const prFile = () => join(repo, "demo/.verify/pr.md");
+  const prText = () => readFileSync(prFile(), "utf8");
+  const receipts = () => join(repo, "demo/.verify/media");
+  const hasBranch = () => gitIn(remote, "for-each-ref", branch) !== "";
+  const leftovers = () => {
+    const dir = join(repo, "demo/.verify/state/media");
+    return existsSync(dir) ? readdirSync(dir) : [];
+  };
+
+  async function run(...argv: string[]) {
+    let stdout = "";
+    let stderr = "";
+    const code = await publishMain(argv, {
+      cwd: repo, env, stdout: { write: (text) => (stdout += text) }, stderr: { write: (text) => (stderr += text) },
+    });
+    return { code, stdout, stderr };
+  }
+
+  function writeRun(files: Record<string, Buffer>, overrides: Partial<RunManifest> = {}) {
+    const base = gitIn(repo, "rev-parse", "main");
+    const { dir, manifest } = makeRun(files, { head, base, shots: { surfaces: ["tasks"], before: base }, ...overrides }, repo);
+    writeFileSync(join(dir, "manifest.json"), JSON.stringify(manifest));
+    return dir;
+  }
+  const rows = (v3 = `PASS | ${head} | tasks look right in light and dark`) =>
+    writeFileSync(prFile(), `## Verification Evidence\n\nRow | Status | SHA | Evidence or reason\n--- | --- | --- | ---\nV3 | ${v3}\nV4 | N/A | - | no motion in changed rendered lines\n`);
+
+  beforeEach(async () => {
+    ({ main: publishMain } = await import("../../scripts/publish-media.mjs"));
+    [repo, remote] = [tempDir(), tempDir()];
+    const config = join(tempDir(), "gitconfig");
+    // Git reaches the local repository, while the configured URL names GitHub.
+    writeFileSync(config, `[user]\n\tname = Test User\n\temail = test@example.com\n[url "${remote}"]\n\tinsteadOf = ${URL_IN_CONFIG}\n`);
+    env = { PATH: process.env.PATH, HOME: repo, GIT_CONFIG_GLOBAL: config, GIT_CONFIG_NOSYSTEM: "1" };
+    gitIn(remote, "init", "--quiet", "--bare");
+    gitIn(repo, "init", "--quiet", "-b", "main");
+    gitIn(repo, "remote", "add", "origin", URL_IN_CONFIG);
+    const commit = (path: string, text: string) => {
+      mkdirSync(dirname(join(repo, path)), { recursive: true });
+      writeFileSync(join(repo, path), text);
+      gitIn(repo, "add", "--", path);
+      gitIn(repo, "commit", "--quiet", "-m", `change ${path}`);
+    };
+    commit(".gitignore", "demo/.verify/\n");
+    gitIn(repo, "update-ref", "refs/remotes/origin/main", "HEAD");
+    gitIn(repo, "switch", "--quiet", "-c", "work");
+    commit("demo/src/views/TasksView.tsx", "changed\n");
+    head = gitIn(repo, "rev-parse", "HEAD");
+    writeRun(pngs([...shotPaths("tasks", "after"), ...shotPaths("tasks", "before"), "results.json"]));
+    rows();
+  });
+
+  it("publishes, writes the receipt and embeds the media, and repeats without a push", async () => {
+    const refs = gitIn(repo, "for-each-ref");
+    const first = await run();
+    expect(first).toMatchObject({ code: 0, stderr: "" });
+    const commit = gitIn(remote, "rev-parse", branch);
+    expect(first.stdout).toContain(`to feat/screenshots of ${REPOSITORY} at ${commit}`);
+    expect(gitIn(remote, "ls-tree", "-r", "--name-only", branch).split("\n")).toEqual([
+      "README.md", ...[...shotPaths("tasks", "after"), ...shotPaths("tasks", "before")].map((path) => `pr-media/${head.slice(0, 12)}/${RUN}/${path}`),
+    ].sort());
+    expect(readReceipt(repo, RUN)).toMatchObject({ repository: REPOSITORY, commit, head, withheld: [] });
+    const text = prText();
+    expect(findMediaBlock(text)?.runIds).toEqual([RUN]);
+    expect(text).toContain(`https://raw.githubusercontent.com/${REPOSITORY}/${commit}/pr-media/`);
+    expect(gitIn(repo, "for-each-ref")).toBe(refs);
+    expect(gitIn(repo, "status", "--porcelain")).toBe("");
+    expect(leftovers()).toEqual([]);
+
+    const second = await run();
+    expect(second).toMatchObject({ code: 0, stderr: "" });
+    expect(second.stdout).toContain(`already published to feat/screenshots of ${REPOSITORY} at ${commit}`);
+    expect(gitIn(remote, "rev-list", "--count", branch)).toBe("1");
+    expect(prText()).toBe(text);
+  });
+
+  it("writes nothing on a dry run", async () => {
+    const before = prText();
+    const { code, stdout } = await run("--dry-run");
+    expect(code).toBe(0);
+    expect(stdout).toMatch(/dry run: 8 files, 0\.0 MiB, passed the scan; nothing was published\n$/);
+    expect([prText(), hasBranch(), existsSync(receipts())]).toEqual([before, false, false]);
+  });
+
+  it("prints local paths for the final reply and writes nothing", async () => {
+    const before = prText();
+    gitIn(repo, "remote", "remove", "origin");
+    gitIn(repo, "update-ref", "refs/remotes/origin/main", "main");
+    const { code, stdout } = await run("--summary");
+    expect(code).toBe(0);
+    expect(stdout).toContain(`![tasks, light, 390 px, after](${repo}/demo/.verify/runs/${RUN}/shots/after/tasks-light-390.png)`);
+    expect([prText(), hasBranch(), existsSync(receipts())]).toEqual([before, false, false]);
+  });
+
+  it("withholds host telemetry unless it is allowed, and then needs no remote", async () => {
+    writeRun(pngs(shotPaths("system", "after")), { id: "20261225-101500-cd34", shots: { surfaces: ["tasks", "system"], before: gitIn(repo, "rev-parse", "main") } });
+    expect(await run()).toMatchObject({ code: 0, stdout: expect.stringContaining("withheld: 4 files show host telemetry") });
+    expect(readReceipt(repo, "20261225-101500-cd34")).toMatchObject({ commit: null, published: [] });
+    expect(hasBranch()).toBe(false);
+    expect(await run("--allow-host-telemetry")).toMatchObject({ code: 0, stderr: "" });
+    expect(readReceipt(repo, "20261225-101500-cd34")).toMatchObject({ repository: REPOSITORY, withheld: [] });
+  });
+
+  it("publishes nothing for rows that are not PASS", async () => {
+    rows(`WAIVED | ${head} | only a comment changed in the view`);
+    expect(await run()).toEqual({ code: 0, stdout: "nothing to publish: neither V3 nor V4 is PASS\n", stderr: "" });
+    rows(`TODO | ${head} | <fill in: demo tasks view>`);
+    expect(await run()).toEqual({ code: 1, stdout: "", stderr: expect.stringMatching(/^V3: unfinished/) });
+    expect(hasBranch()).toBe(false);
+  });
+
+  it("publishes nothing at all when one file fails the scan", async () => {
+    const files = pngs(shotPaths("tasks", "after"));
+    writeRun({ ...files, "shots/after/tasks-light-390.png": png("x", chunk("tEXt", Buffer.from(fakeKey))) });
+    const { code, stderr } = await run();
+    expect(code).toBe(1);
+    expect(stderr).toMatch(/tasks-light-390\.png has a PNG chunk/);
+    expect(stderr).not.toContain(fakeKey);
+    expect([hasBranch(), existsSync(receipts())]).toEqual([false, false]);
+  });
+
+  it("refuses a PR text that would become too long, before it pushes", async () => {
+    writeFileSync(prFile(), `${prText()}${"x".repeat(63_000)}\n`);
+    expect(await run()).toMatchObject({ code: 1, stderr: expect.stringMatching(/more than 65000/) });
+    expect(hasBranch()).toBe(false);
+  });
+
+  it("exits 3 when the remote is missing, not on GitHub or refuses the push, and cleans up", async () => {
+    expect(await run("--remote", "fork")).toMatchObject({ code: 3, stderr: expect.stringMatching(/^BLOCKED: there is no remote "fork"/) });
+    gitIn(repo, "remote", "add", "lab", `https://user:${"x".repeat(12)}@gitlab.com/example/pelen.git`);
+    const lab = await run("--remote", "lab");
+    expect(lab).toMatchObject({ code: 3, stderr: expect.stringMatching(/^BLOCKED: the remote "lab" is not on github\.com/) });
+    expect(lab.stderr).not.toContain("xxx");
+    rmSync(remote, { recursive: true });
+    const before = prText();
+    expect(await run()).toMatchObject({ code: 3, stderr: expect.stringMatching(/^BLOCKED: git ls-remote failed/) });
+    expect([prText(), existsSync(receipts()), leftovers()]).toEqual([before, false, []]);
+  });
+
+  it("exits 1 when other content is already published under the same path", async () => {
+    expect((await run()).code).toBe(0);
+    writeRun(Object.fromEntries(shotPaths("tasks", "after").map((path) => [path, png("other")])));
+    expect(await run()).toMatchObject({ code: 1, stderr: expect.stringMatching(/already published with other content/) });
+  });
+
+  it.each([[["--dry-run", "--summary"]], [["--unknown"]], [["extra"]], [["--base"]], [["--base", "nope"]]])(
+    "exits 2 with usage for %j",
+    async (argv) => {
+      expect(await run(...argv)).toMatchObject({ code: 2, stdout: "", stderr: expect.stringContaining("Usage: npm run verify:publish-media") });
+    },
+  );
+
+  it("prints usage", async () => {
+    expect(await run("-h")).toMatchObject({ code: 0, stderr: "", stdout: expect.stringMatching(/^Usage: /) });
+  });
+});
```

- [ ] **Step 2: Run the tests to verify they fail**

Run:

```sh
npx vitest run --project node tests/scripts/verification-media.test.ts -t verify:publish-media
npx vitest run --project integration tests/integration/verify-demo.test.ts -t "names the publish|directory of a killed"
```

Expected: FAIL. The first command reports 15 tests with `Cannot find module '/scripts/publish-media.mjs'`; the second `publishHint is not a function` and `Cannot read properties of undefined (reading 'prefix')`.

- [ ] **Step 3: Implement**

Edit `package.json`:

```diff
diff --git a/package.json b/package.json
--- a/package.json
+++ b/package.json
@@ -168,6 +168,7 @@
     "verify:package": "npm run build && node scripts/verify-package.mjs",
     "verify:plan": "node scripts/verify-matrix.mjs plan",
     "verify:demo": "node scripts/verify-demo.mjs",
+    "verify:publish-media": "node scripts/publish-media.mjs",
     "verify:check": "node scripts/verify-matrix.mjs check",
     "matrix:write": "node scripts/verify-matrix.mjs write",
     "version:check": "node scripts/sync-version.mjs --check",
```

Create `scripts/publish-media.d.mts`:

```ts
import type { TextSink } from "./verify-matrix.mjs";

/** Runs the command and returns its exit code: 0 done, 1 not publishable, 2 usage, 3 blocked by the remote. */
export declare function main(
  argv: readonly string[],
  io?: { cwd?: string; env?: Readonly<Record<string, string | undefined>>; stdout?: TextSink; stderr?: TextSink },
): Promise<0 | 1 | 2 | 3>;
```

Create `scripts/publish-media.mjs`:

```js
#!/usr/bin/env node
// Publishes the inspected Verification Media of V3 and V4 to the append-only Media Branch, writes a Media
// Receipt for every run and embeds the media in the PR text. `npm run verify:check` checks all of it offline.
import { execFileSync } from "node:child_process";
import { readFileSync, realpathSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { planMedia } from "./lib/verification-evidence.mjs";
import {
  MAX_PR_LENGTH, MEDIA_BRANCH, MediaBlockedError, createReceipt, mediaPath, parseGitHubRemote, publishFiles,
  renderMediaBlock, renderSummary, scanMedia, selectFiles, upsertMediaBlock, writeReceipt,
} from "./lib/verification-media.mjs";
import { UsageError, createSession, ownTempDir, reapTempDirs } from "./verify-demo.mjs";

const USAGE = `Usage: npm run verify:publish-media -- [options]
  --base <ref>             compare against this ref (same as verify:check)
  --file <path>            path to PR evidence markdown (default: demo/.verify/pr.md)
  --remote <name>          GitHub remote to push to (default: origin)
  --allow-host-telemetry   also publish media from the system surface
  --dry-run                select and scan only; no network writes, no file writes
  --summary                print T3 Code Markdown with absolute local paths; no network, no writes
  --help, -h               print this text`;

const OPTIONS = {
  base: { type: "string" },
  file: { type: "string" },
  remote: { type: "string", default: "origin" },
  "allow-host-telemetry": { type: "boolean", default: false },
  "dry-run": { type: "boolean", default: false },
  summary: { type: "boolean", default: false },
  help: { type: "boolean", short: "h", default: false },
};
const SIGNAL_EXIT_CODES = { SIGHUP: 129, SIGINT: 130, SIGTERM: 143 };
/** As long as a real one, so the length and the content of the PR text are known before the push. */
const DRAFT_COMMIT = "0".repeat(40);

/** The media cannot be published as it is: exit code 1. */
class PublishError extends Error {}

function parseOptions(argv) {
  let values;
  try {
    ({ values } = parseArgs({ args: [...argv], options: OPTIONS, strict: true }));
  } catch (error) {
    throw new UsageError(error.message, { cause: error });
  }
  if (values["dry-run"] && values.summary) throw new UsageError("--dry-run and --summary exclude each other");
  return values;
}

function gitLine(cwd, ...args) {
  try {
    return execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
  } catch {
    return "";
  }
}

/** The configured URL, before git applies `insteadOf`: only that one says which GitHub repository it is. */
function readRemote(repoRoot, name) {
  const read = (key) => gitLine(repoRoot, "config", "--get", `remote.${name}.${key}`);
  const url = read("pushurl") || read("url");
  if (url === "") throw new MediaBlockedError(`there is no remote ${JSON.stringify(name)}; pass --remote <name>`);
  const parsed = parseGitHubRemote(url);
  if (!parsed) throw new MediaBlockedError(`the remote ${JSON.stringify(name)} is not on github.com; pass --remote <name>`);
  return { url, repository: `${parsed.owner}/${parsed.repo}` };
}

function readIdentity(repoRoot) {
  const [name, email] = ["user.name", "user.email"].map((key) => gitLine(repoRoot, "config", "--get", key));
  if (!name || !email) throw new MediaBlockedError("git has no user.name or user.email; configure them");
  return { name, email };
}

/** Receipts and PR text as they will be with this commit. */
function draft(runs, prText, target) {
  const receipts = runs.map(({ manifest, selection }) => createReceipt(manifest, selection, target));
  const block = renderMediaBlock(runs.map(({ manifest }, index) => ({ manifest, receipt: receipts[index] })));
  return { receipts, text: upsertMediaBlock(prText, block) };
}

function assertLength(text) {
  if (text.length > MAX_PR_LENGTH) {
    throw new PublishError(`the PR text would have ${text.length} characters, more than ${MAX_PR_LENGTH}; plan fewer surfaces per run or shorten it`);
  }
}

function publish({ repoRoot, session, env, out }, { runs, prFile, remoteName, dryRun }) {
  const items = runs.flatMap(({ dir, manifest, selection }) =>
    selection.published.map((file) => ({ ...file, runDir: dir, target: mediaPath(manifest, file.path) })));
  const withheld = runs.reduce((sum, { selection }) => sum + selection.withheld.length, 0);
  const remote = items.length > 0 ? readRemote(repoRoot, remoteName) : null;
  const message = `media: ${runs.map(({ manifest }) => manifest.id).join(", ")}`;

  const planned = draft(runs, readFileSync(prFile, "utf8"), { repository: remote?.repository ?? null, commit: DRAFT_COMMIT });
  assertLength(planned.text);
  const { files, errors } = scanMedia(items, { env, texts: [message, planned.text] });
  if (errors.length > 0) throw new PublishError(errors.join("\n"));

  const megabytes = (files.reduce((sum, { data }) => sum + data.length, 0) / 1024 / 1024).toFixed(1);
  if (withheld > 0) out(`withheld: ${withheld} files show host telemetry (--allow-host-telemetry publishes them)`);
  if (dryRun) {
    for (const { path } of files) out(path);
    out(`dry run: ${files.length} files, ${megabytes} MiB, passed the scan; nothing was published`);
    return;
  }

  let commit = null;
  if (remote) {
    const identity = readIdentity(repoRoot);
    const { dir } = ownTempDir(session, "media");
    const result = publishFiles({ gitDir: dir, remoteUrl: remote.url, files, message, identity, env });
    commit = result.commit;
    out(result.pushed
      ? `published ${files.length} files, ${megabytes} MiB, to ${MEDIA_BRANCH} of ${remote.repository} at ${commit}`
      : `already published to ${MEDIA_BRANCH} of ${remote.repository} at ${commit}`);
  }
  // Read again: somebody may have edited the file during the push.
  const final = draft(runs, readFileSync(prFile, "utf8"), { repository: remote?.repository ?? null, commit });
  assertLength(final.text);
  for (const receipt of final.receipts) writeReceipt(repoRoot, receipt);
  writeFileSync(prFile, final.text);
  out(`updated ${prFile}; run npm run verify:check`);
}

function execute(context, options) {
  const { cwd, repoRoot, out } = context;
  let plan;
  try {
    plan = planMedia({ repoRoot, base: options.base, file: options.file === undefined ? undefined : resolve(cwd, options.file) });
  } catch (error) {
    throw new UsageError(error.message, { cause: error });
  }
  if (plan.errors.length > 0) throw new PublishError(plan.errors.join("\n"));
  if (plan.runs.length === 0) return out("nothing to publish: neither V3 nor V4 is PASS");
  if (options.summary) return out(renderSummary(plan.runs));

  const runs = plan.runs.map((run) => ({
    ...run, selection: selectFiles(run.manifest, { allowHostTelemetry: options["allow-host-telemetry"] }),
  }));
  const empty = runs.find(({ selection }) => selection.published.length + selection.withheld.length === 0);
  if (empty) throw new PublishError(`run ${empty.manifest.id} has no Verification Media`);
  publish(context, { runs, prFile: plan.prFile, remoteName: options.remote, dryRun: options["dry-run"] });
}

/** Exit codes: 0 done, 1 not publishable, 2 usage, 3 blocked by the remote. */
export async function main(argv, { cwd = process.cwd(), env = process.env, stdout = process.stdout, stderr = process.stderr } = {}) {
  const out = (text) => void stdout.write(`${text}\n`);
  const err = (text) => void stderr.write(`${text}\n`);
  let session;
  const handlers = Object.entries(SIGNAL_EXIT_CODES).map(([signal, code]) => [
    signal, () => void Promise.resolve(session?.end()).then(() => process.exit(code)),
  ]);
  for (const [signal, handler] of handlers) process.on(signal, handler);
  let code = 0;
  try {
    const options = parseOptions(argv);
    if (options.help) {
      out(USAGE);
      return 0;
    }
    const repoRoot = gitLine(cwd, "rev-parse", "--show-toplevel");
    if (repoRoot === "") throw new UsageError("not inside a git repository");
    session = createSession({ repoRoot });
    if (!options.summary && !options["dry-run"]) reapTempDirs(repoRoot);
    execute({ cwd, repoRoot, session, env, out }, options);
  } catch (error) {
    if (error instanceof UsageError) {
      err(`${error.message}\n${USAGE}`);
      code = 2;
    } else if (error instanceof MediaBlockedError) {
      err(`BLOCKED: ${error.message}`);
      code = 3;
    } else {
      err(error.message);
      code = 1;
    }
  } finally {
    for (const [signal, handler] of handlers) process.off(signal, handler);
  }
  const clean = session === undefined || (await session.end());
  return code === 0 && !clean ? 1 : code;
}

function isDirectInvocation() {
  try {
    return realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return false;
  }
}

if (isDirectInvocation()) process.exitCode = await main(process.argv.slice(2));
```

Edit `scripts/verify-demo.d.mts`:

```diff
diff --git a/scripts/verify-demo.d.mts b/scripts/verify-demo.d.mts
--- a/scripts/verify-demo.d.mts
+++ b/scripts/verify-demo.d.mts
@@ -33,6 +33,8 @@ export declare function installKey(demoRoot: string): string;
 export declare function passedJourneys(report: unknown, surfaces: readonly SurfaceId[]): SurfaceId[];
 /** Lines for the PR section; none for a failed run or one of uncommitted changes. */
 export declare function suggestedRows(manifest: RunManifest): string[];
+/** The next step for a run that can back V3 or V4, or null. */
+export declare function publishHint(manifest: RunManifest): string | null;
 /** Takes the lock of this checkout and returns its release. Throws `BlockedError` while another run holds it. */
 export declare function acquireLock(repoRoot: string): () => void;
 /** What is missing for the selected specs: a pass in both themes and, with `record`, in both recordings. */
@@ -60,8 +62,8 @@ export interface Session {
   assertActive(): void;
 }
 export declare function createSession(options?: { repoRoot?: string }): Session;
-/** `worktrees` holds the checkout of a base, `live` the raw output of a live run. */
-export declare function ownTempDir(session: Session, kind: "worktrees" | "live"): { dir: string; remove: () => Promise<void> };
+/** `worktrees` holds the checkout of a base, `live` the raw output of a live run, `media` the repository of a publish. */
+export declare function ownTempDir(session: Session, kind: "worktrees" | "live" | "media"): { dir: string; remove: () => Promise<void> };
 /** Stops recorded process groups whose owner process is gone and returns their IDs. */
 export declare function reapProcessGroups(repoRoot: string, options?: { stopTimeoutMs?: number }): Promise<number[]>;
 /** Removes recorded temporary directories whose owner process is gone and returns their paths. */
```

Edit `scripts/verify-demo.mjs`:

```diff
diff --git a/scripts/verify-demo.mjs b/scripts/verify-demo.mjs
--- a/scripts/verify-demo.mjs
+++ b/scripts/verify-demo.mjs
@@ -391,6 +391,13 @@ export function suggestedRows(manifest) {
   });
 }
 
+/** What follows for a run that can back V3 or V4, or null. Publishing refuses rows that nobody has filled in. */
+export function publishHint(manifest) {
+  return suggestedRows(manifest).some((row) => /^V[34] /.test(row))
+    ? "look at every image, fill in V3 and V4, then run npm run verify:publish-media"
+    : null;
+}
+
 // ---------------------------------------------------------------------------------------------
 // State shared between runs of this checkout: the lock and records of temporary directories
 
@@ -471,6 +478,8 @@ const TEMP_DIRS = {
   worktrees: { prefix: "pelen-verify-base-", remove: removeBaseWorktree },
   // Holds what Playwright writes during a live run, which may quote the reply.
   live: { prefix: "pelen-verify-live-", remove: (_repoRoot, dir) => removeDir(dir) },
+  // The bare repository in which `verify:publish-media` builds its commit.
+  media: { prefix: "pelen-verify-media-", remove: (_repoRoot, dir) => removeDir(dir) },
 };
 
 /** Only directories made by `ownTempDir`: directly below the temp directory, with our prefix. */
@@ -975,6 +984,8 @@ function printSummary(manifest, runDir, problems) {
   }
   const rows = suggestedRows(manifest);
   if (rows.length > 0) console.log(`For demo/.verify/pr.md:\n${rows.join("\n")}`);
+  const hint = publishHint(manifest);
+  if (hint) log(hint);
 }
 
 async function execute(session, options, liveEnv) {
```

- [ ] **Step 4: Run the tests, typecheck and lint**

Run:

```sh
npx vitest run --project node tests/scripts/verification-media.test.ts
npx vitest run --project integration tests/integration/verify-demo.test.ts
npx tsc --noEmit -p tsconfig.json
npx tsc --noEmit -p tests/integration/tsconfig.json
npx eslint scripts tests
```

Expected: 70 tests pass in `verification-media.test.ts` and all in `verify-demo.test.ts`; typecheck and lint print no errors.

- [ ] **Step 5: Commit**

```sh
git add tests/integration/verify-demo.test.ts \
  tests/scripts/verification-media.test.ts \
  package.json \
  scripts/publish-media.d.mts \
  scripts/publish-media.mjs \
  scripts/verify-demo.d.mts \
  scripts/verify-demo.mjs
git commit -m "feat(verify): add the verify:publish-media command"
```

### Task 7: Media rules in `verify:check`

A V3 or V4 `PASS` now also needs the published media block in the **Verification Evidence**, backed by **Media Receipts** of runs that still count. The check stays offline. It runs only once the V3 and V4 rows themselves hold, so one stale run gives one error and not three. Local links, the PR length and leftover publish directories are always checked.

Many existing tests expect a V3 or V4 `PASS` to be accepted. In the test file, `checkEvidence` becomes a wrapper that first publishes what `planMedia` returns, without a remote. The new rules are tested with the unwrapped `checkPublished`.

**Files:**
- Modify: `scripts/lib/verification-evidence.d.mts:94`
- Modify: `scripts/lib/verification-evidence.mjs:9-708`
- Test: `tests/scripts/verify-matrix.test.ts:8-1124`

- [ ] **Step 1: Write the failing tests**

Edit `tests/scripts/verify-matrix.test.ts`:

````diff
diff --git a/tests/scripts/verify-matrix.test.ts b/tests/scripts/verify-matrix.test.ts
--- a/tests/scripts/verify-matrix.test.ts
+++ b/tests/scripts/verify-matrix.test.ts
@@ -5,7 +5,7 @@ import { tmpdir } from "node:os";
 import { basename, dirname, join } from "node:path";
 import { afterEach, beforeEach, describe, expect, it } from "vitest";
 import {
-  checkEvidence,
+  checkEvidence as checkPublished,
   parsePrSection,
   planMedia,
   planRange,
@@ -22,6 +22,15 @@ import {
   type Plan,
   type RowId,
 } from "../../scripts/lib/verification-matrix.mjs";
+import {
+  createReceipt,
+  MAX_PR_LENGTH,
+  readReceipt,
+  renderMediaBlock,
+  selectFiles,
+  upsertMediaBlock,
+  writeReceipt,
+} from "../../scripts/lib/verification-media.mjs";
 import { main } from "../../scripts/verify-matrix.mjs";
 
 const tempDirs: string[] = [];
@@ -144,6 +153,27 @@ function prRows(
   };
 }
 
+interface CheckOptions { repoRoot: string; base?: string; file?: string }
+const mediaCommit = "89abcdef0123456789abcdef0123456789abcdef";
+
+/** What `verify:publish-media` leaves behind, without a remote. Does nothing while V3 or V4 is not finished. */
+function publishMedia(options: CheckOptions = { repoRoot: root }): void {
+  const { prFile: file, runs } = planMedia(options);
+  if (runs.length === 0) return;
+  const published = runs.map((run) => ({
+    manifest: run.manifest,
+    receipt: createReceipt(run.manifest, selectFiles(run.manifest), { repository: "example/pelen", commit: mediaCommit }),
+  }));
+  for (const { receipt } of published) writeReceipt(root, receipt);
+  writeFileSync(file, upsertMediaBlock(readFileSync(file, "utf8"), renderMediaBlock(published)));
+}
+
+/** Checks evidence whose media is published. The media rules have their own tests, with `checkPublished`. */
+function checkEvidence(options: CheckOptions) {
+  publishMedia(options);
+  return checkPublished(options);
+}
+
 function accepted(): string {
   const head = commit({ "demo/src/views/TasksView.tsx": "changed\n" });
   manifest({
@@ -153,6 +183,7 @@ function accepted(): string {
     shots: { surfaces: ["tasks"], before: base },
   });
   pr(prRows(head));
+  publishMedia();
   return head;
 }
 
@@ -1122,6 +1153,173 @@ describe("evidence checker", () => {
   );
 });
 
+describe("published media", () => {
+  const newer = "20261223-080000-bb22";
+  const errorsOf = () => checkPublished({ repoRoot: root }).errors;
+  const text = () => readFileSync(join(root, prFile), "utf8");
+  const republish = "; run npm run verify:publish-media";
+
+  it("accepts a published run, with either line ending", () => {
+    accepted();
+    expect(errorsOf()).toEqual([]);
+    write(prFile, text().replaceAll("\n", "\r\n"));
+    expect(errorsOf()).toEqual([]);
+  });
+
+  const damaged = `media: the PR text needs exactly one media block, below "## Verification Evidence"${republish}`;
+  it.each([
+    ["no block", (value: string) => value.replace(/<!-- verification-media:start[\s\S]*:end -->/, "")],
+    ["two blocks", (value: string) => value.replace(/<!-- verification-media:start[\s\S]*:end -->/, "$&\n\n$&")],
+    ["no end marker", (value: string) => value.replace("<!-- verification-media:end -->", "")],
+    ["a block in a code fence", (value: string) => value.replace(/<!-- verification-media:start[\s\S]*:end -->/, "```\n$&\n```")],
+    ["a block below another heading", (value: string) => value.replace("<!-- verification-media:start", "## Media\n\n$&")],
+  ])("rejects %s", (_name, change) => {
+    accepted();
+    write(prFile, change(text()));
+    expect(errorsOf()).toEqual([damaged]);
+  });
+
+  it.each([
+    ["an image of another commit", (value: string) => value.replace(mediaCommit, "f".repeat(40))],
+    ["a removed row", (value: string) => value.replace(/^\| light, 1280 px .*\n/m, "")],
+    ["added text", (value: string) => value.replace("### Screenshots", "### Screenshots\n\nAll good.")],
+  ])("rejects a block with %s", (_name, change) => {
+    accepted();
+    write(prFile, change(text()));
+    expect(errorsOf()).toEqual([`media: the media block was edited or is out of date${republish}`]);
+  });
+
+  it("needs a valid Media Receipt that matches the run", () => {
+    const head = accepted();
+    const receipt = readReceipt(root, manifestId)!;
+    writeReceipt(root, { ...receipt, head: base });
+    expect(errorsOf()).toEqual([`media: the Media Receipt of run ${manifestId} belongs to another run${republish}`]);
+    writeReceipt(root, { ...receipt, published: receipt.published.slice(1) });
+    expect(errorsOf()).toEqual([
+      `media: the Media Receipt of run ${manifestId} does not list exactly the media files of the run${republish}`,
+    ]);
+    rmSync(join(root, "demo/.verify/media", `${manifestId}.json`));
+    expect(errorsOf()).toEqual([`media: run ${manifestId} has no valid Media Receipt${republish}`]);
+    writeReceipt(root, receipt);
+    manifest({ head, rows: ["V2", "V3"], recordings: recordingsOf() });
+    expect(errorsOf()).toEqual([
+      `media: the Media Receipt of run ${manifestId} does not list exactly the media files of the run${republish}`,
+    ]);
+  });
+
+  it("accepts withheld host telemetry, but nothing else that is withheld", () => {
+    const head = commit({ "demo/src/views/SystemView.tsx": "changed\n" });
+    manifest({ head, journeys: ["system"], shots: { surfaces: ["system"], before: base } });
+    pr(prRows(head));
+    publishMedia();
+    expect(readReceipt(root, manifestId)).toMatchObject({ published: [], commit: null });
+    expect(text()).toContain("Withheld: 2 files of the `system` surface");
+    expect(errorsOf()).toEqual([]);
+
+    const tasks = commit({ "demo/src/views/TasksView.tsx": "changed\n" });
+    manifest({ id: newer, head: tasks });
+    pr(prRows(tasks, { V2: pass(tasks), V3: pass(tasks) }));
+    manifest({ head, journeys: ["system"], shots: { surfaces: ["system"], before: base } });
+    publishMedia();
+    expect(errorsOf()).toEqual([]);
+    const receipt = readReceipt(root, newer)!;
+    writeReceipt(root, {
+      ...receipt, repository: null, commit: null, published: [],
+      withheld: receipt.published.map((file) => ({ ...file, reason: "host-telemetry" })),
+    });
+    expect(errorsOf()).toEqual([
+      `media: the Media Receipt of run ${newer} withholds files that show no host telemetry${republish}`,
+    ]);
+  });
+
+  it("rejects a block that lacks a surface or shows a run that no longer counts", () => {
+    const first = accepted();
+    const head = commit({ "demo/src/views/EvalView.tsx": "new\n" });
+    manifest({ id: newer, head, journeys: ["eval"], shots: { surfaces: ["eval"], before: base } });
+    const block = /<!-- verification-media:start[\s\S]*:end -->/.exec(text())![0];
+    pr(prRows(first, { V0: pass(head), V9: pass(head) }));
+    write(prFile, upsertMediaBlock(text(), block));
+    expect(errorsOf()).toEqual([`media: the media block shows no run for V3 on eval${republish}`]);
+    publishMedia();
+    expect(errorsOf()).toEqual([]);
+
+    const last = commit({ "demo/src/views/TasksView.tsx": "again\n" });
+    manifest({ id: "20261224-080000-cc33", head: last });
+    const stale = text();
+    pr(prRows(last));
+    write(prFile, upsertMediaBlock(text(), /<!-- verification-media:start[\s\S]*:end -->/.exec(stale)![0]));
+    expect(errorsOf()).toEqual([`media: the media block names a run that does not back V3 or V4${republish}`]);
+  });
+
+  it("needs the run of a V4 row as well", () => {
+    const head = commit({ "demo/src/views/TasksView.tsx": "changed\n" });
+    manifest({ head });
+    pr(prRows(head));
+    publishMedia();
+    manifest({ id: newer, head, rows: ["V4"], shots: null, recordings: recordingsOf() });
+    write(prFile, text().replace(/^V4 .*$/m, `V4 | ${pass(head)}`));
+    expect(errorsOf()).toEqual([`media: the media block shows no run for V4${republish}`]);
+    publishMedia();
+    expect(errorsOf()).toEqual([]);
+  });
+
+  it("reports only the row while its own evidence is incomplete", () => {
+    const head = accepted();
+    manifest({ head, dirty: true });
+    rmSync(join(root, "demo/.verify/media"), { recursive: true });
+    expect(errorsOf().map((error) => error.slice(0, 3))).toEqual(["V2:", "V3:"]);
+  });
+
+  it("does not repeat a run ID that nobody can vouch for", () => {
+    accepted();
+    write(prFile, text().replace(`runs=${manifestId}`, `runs=${fakeAnthropicKey}`));
+    expect(errorsOf().join("\n")).toMatch(/names a run that does not back V3 or V4/);
+    expect(errorsOf().join("\n")).not.toContain(fakeAnthropicKey);
+  });
+
+  it.each([
+    "![tasks](/home/me/pelen/demo/.verify/runs/a/shots/after/tasks-light-1280.png)",
+    "![tasks](</home/me/my repo/a.png>)",
+    "[video](demo/.verify/runs/a/recordings/a.webm)",
+    "[video]( ./demo/.verify/runs/a/recordings/a.webm )",
+    "[video](file:///tmp/a.webm)",
+    "[video]: /tmp/a.webm",
+    '<img alt="tasks" src="/tmp/a.png">',
+  ])("rejects the local link %s in any PR text", (link) => {
+    const head = accepted();
+    pr(prRows(head, { V3: `WAIVED | ${head} | only a comment changed in the view` }));
+    write(prFile, `${text()}\n${link}\n`);
+    expect(errorsOf()).toEqual([
+      "demo/.verify/pr.md links to a local path, which nobody else can open; publish the file or remove the link",
+    ]);
+  });
+
+  it("allows remote links and paths that are only mentioned", () => {
+    accepted();
+    write(prFile, `${text()}\nSee \`demo/.verify/runs/a\`, [docs](https://pelen.dev/docs), [spec](docs/a.md) and #12.\n`);
+    expect(errorsOf()).toEqual([]);
+  });
+
+  it("rejects a PR text that GitHub would not take", () => {
+    accepted();
+    const fill = (length: number) => write(prFile, `${text().trimEnd()}\n`.padEnd(length, "x"));
+    fill(MAX_PR_LENGTH);
+    expect(errorsOf()).toEqual([]);
+    fill(MAX_PR_LENGTH + 1);
+    expect(errorsOf()).toEqual([expect.stringMatching(/^demo\/\.verify\/pr\.md has 65001 characters.*65000/)]);
+  });
+
+  it("reports the leftover repository of a killed publish", () => {
+    accepted();
+    const path = join(root, "demo/.verify/pelen-verify-media-x");
+    mkdirSync(path);
+    write("demo/.verify/state/media/pelen-verify-media-x.json", JSON.stringify({ path, ownerPid: 1 }));
+    expect(errorsOf()).toEqual([`V9: temporary repository of a media publish still exists: ${path}`]);
+    write("demo/.verify/state/media/pelen-verify-media-x.json", "{");
+    expect(errorsOf()).toEqual(["V9: unreadable media publish record demo/.verify/state/media/pelen-verify-media-x.json"]);
+  });
+});
+
 describe("planMedia", () => {
   const older = "20261221-080000-aa11";
   const newer = "20261223-080000-bb22";
````

- [ ] **Step 2: Run the tests to verify they fail**

Run:

```sh
npx vitest run --project node tests/scripts/verify-matrix.test.ts -t "published media"
```

Expected: FAIL, 22 of 25 tests, most with `expected [] to deeply equal [ ... ]`. The three tests that expect no media error pass already.

- [ ] **Step 3: Implement**

Edit `scripts/lib/verification-evidence.d.mts`:

```diff
diff --git a/scripts/lib/verification-evidence.d.mts b/scripts/lib/verification-evidence.d.mts
--- a/scripts/lib/verification-evidence.d.mts
+++ b/scripts/lib/verification-evidence.d.mts
@@ -92,6 +92,9 @@ export declare function readManifests(repoRoot: string): { dir: string; manifest
  * on that surface. V4 needs both record projects, of the surface's journey or of an ad-hoc spec.
  * A waiver of these rows, and V9 on the surfaces of V2, is stale if the diff from its SHA selects a
  * planned surface. All other rows, and unselected ones, are stale if that diff selects the row.
+ *
+ * Once V3 and V4 hold, a PASS of either also needs the media block of `verify:publish-media`, backed by the
+ * Media Receipts of runs that cover its surfaces. The PR text must have no local links and fit GitHub's limit.
  */
 export declare function checkEvidence(options: { repoRoot: string; base?: string; file?: string }): EvidenceCheck;
 /** Input of `verify:publish-media`. */
```

Edit `scripts/lib/verification-evidence.mjs`:

```diff
diff --git a/scripts/lib/verification-evidence.mjs b/scripts/lib/verification-evidence.mjs
--- a/scripts/lib/verification-evidence.mjs
+++ b/scripts/lib/verification-evidence.mjs
@@ -6,7 +6,9 @@ import { existsSync, lstatSync, readFileSync, readdirSync } from "node:fs";
 import { createRequire } from "node:module";
 import { isAbsolute, join, relative, resolve, sep } from "node:path";
 import { ROWS, SURFACES, isRendered, planFor } from "./verification-matrix.mjs";
-import { keyShapeOf, markFences } from "./verification-media.mjs";
+import {
+  MAX_PR_LENGTH, findMediaBlock, keyShapeOf, markFences, readReceipt, receiptProblem, renderMediaBlock,
+} from "./verification-media.mjs";
 
 /** @typedef {import("./verification-evidence.d.mts").RunManifest} RunManifest */
 /** @typedef {import("./verification-evidence.d.mts").EvidenceRow} EvidenceRow */
@@ -601,6 +603,7 @@ function checkServers(repoRoot) {
 const RECORDED_DIRS = new Map([
   ["worktrees", { type: "worktree", exists: "base worktree still exists" }],
   ["live", { type: "live run", exists: "raw output of a live run still exists" }],
+  ["media", { type: "media publish", exists: "temporary repository of a media publish still exists" }],
 ]);
 
 function checkRecordedDirs(repoRoot) {
@@ -632,7 +635,7 @@ function displayPath(repoRoot, path) {
 }
 
 function checkSecrets(repoRoot, prFile, prText) {
-  const files = ["adhoc", "runs"].flatMap((name) => [...walkFiles(join(repoRoot, VERIFY_DIR, name))]);
+  const files = ["adhoc", "runs", "media"].flatMap((name) => [...walkFiles(join(repoRoot, VERIFY_DIR, name))]);
   const texts = files
     .filter((path) => path !== prFile)
     .map((path) => [path, readTextFile(path, MAX_SCANNED_BYTES)]);
@@ -674,6 +677,54 @@ function newestMediaRuns({ repoRoot, planned, demoEvidence }, rows) {
   return [...chosen.keys()].sort().map((id) => chosen.get(id));
 }
 
+/**
+ * Whether the PR text shows the media of runs that still back V3 and V4. Works offline: Media Receipts say
+ * what was published where, and the block must be the one they render to. Text of the block is never quoted.
+ */
+function checkMedia({ repoRoot, planned, demoEvidence }, rows, text) {
+  const passed = passedMediaRows(rows);
+  if (passed.length === 0) return [];
+  const fail = (problem) => `media: ${problem}; run npm run verify:publish-media`;
+  const block = findMediaBlock(text);
+  if (!block || !sectionLines(text).join("\n").includes(block.text)) {
+    return [fail(`the PR text needs exactly one media block, below "${HEADING}"`)];
+  }
+  const counting = new Map(passed.flatMap(({ id }) => demoEvidence(id).runs).map((run) => [run.manifest.id, run]));
+  const problems = [];
+  const runs = [];
+  for (const runId of block.runIds) {
+    const run = counting.get(runId);
+    const receipt = run && readReceipt(repoRoot, runId);
+    const flaw = receipt && receiptProblem(run.manifest, receipt);
+    if (!run) problems.push(fail("the media block names a run that does not back V3 or V4"));
+    else if (!receipt) problems.push(fail(`run ${runId} has no valid Media Receipt`));
+    else if (flaw) problems.push(fail(`the Media Receipt of run ${runId} ${flaw}`));
+    else runs.push({ manifest: run.manifest, receipt });
+  }
+  if (problems.length > 0) return problems;
+  for (const { id } of passed) {
+    const shown = demoEvidence(id).runs.filter((run) => block.runIds.includes(run.manifest.id));
+    const missing = planned.get(id).surfaces.filter((surface) => !shown.some((run) => run.surfaces.includes(surface)));
+    if (shown.length === 0 || missing.length > 0) {
+      problems.push(fail(`the media block shows no run for ${id}${missing.length > 0 ? ` on ${missing.join(", ")}` : ""}`));
+    }
+  }
+  if (problems.length > 0) return problems;
+  return renderMediaBlock(runs) === block.text ? [] : [fail("the media block was edited or is out of date")];
+}
+
+/** An image, link or link definition whose destination exists only on this machine. */
+const LOCAL_LINK =
+  /(?:\]\(\s*<?|^ {0,3}\[[^\]]+\]:\s*<?|\b(?:src|href)\s*=\s*["']?)(?:file:|\/|(?:\.{1,2}\/)*demo\/\.verify\/)/im;
+
+function checkPrText(repoRoot, prFile, text) {
+  const name = displayPath(repoRoot, prFile);
+  return [
+    ...(LOCAL_LINK.test(text) ? [`${name} links to a local path, which nobody else can open; publish the file or remove the link`] : []),
+    ...(text.length > MAX_PR_LENGTH ? [`${name} has ${text.length} characters, but a PR description fits ${MAX_PR_LENGTH}; shorten it`] : []),
+  ];
+}
+
 /** @returns {import("./verification-evidence.d.mts").MediaPlan} */
 export function planMedia(options) {
   const { prFile, text, errors, rows, context } = readEvidence(options);
@@ -698,14 +749,20 @@ export function checkEvidence({ repoRoot, base, file }) {
   errors.push(...sectionErrors);
   const waived = [];
   if (prText !== null) {
+    let hasMediaEvidence = true;
     for (const { id } of ROWS) {
       const row = rows.get(id);
       const error = row && checkRow(context, row);
-      if (error) errors.push(error);
+      if (error) {
+        errors.push(error);
+        if (MEDIA_ROWS.includes(id)) hasMediaEvidence = false;
+      }
       if (row?.status === "WAIVED") {
         waived.push({ id, reason: keyShapeOf(row.detail) ? "[redacted reason]" : row.detail });
       }
     }
+    if (hasMediaEvidence) errors.push(...checkMedia(context, rows, prText));
+    errors.push(...checkPrText(repoRoot, prFile, prText));
   }
   errors.push(...checkServers(repoRoot), ...checkProcessGroups(repoRoot), ...checkRecordedDirs(repoRoot));
   errors.push(...checkSecrets(repoRoot, prFile, prText));
```

- [ ] **Step 4: Run the tests, typecheck and lint**

Run:

```sh
npx vitest run --project node tests/scripts/verify-matrix.test.ts tests/scripts/verification-media.test.ts
npx tsc --noEmit -p tsconfig.json
npx eslint scripts tests/scripts
```

Expected: 167 and 70 tests pass; typecheck and lint print no errors.

- [ ] **Step 5: Commit**

```sh
git add tests/scripts/verify-matrix.test.ts \
  scripts/lib/verification-evidence.d.mts \
  scripts/lib/verification-evidence.mjs
git commit -m "feat(verify): require published media for V3 and V4"
```

### Task 8: Verification Matrix, guardrails and workflow docs

Makes publishing part of the **Verification Matrix**, classifies the two demo Origin Guard files, keeps **Verification Media** off code branches, and documents the workflow. `CLAUDE.md` is a symlink to `AGENTS.md`. `GLOSSARY.md` already has the new terms from the spec commit.

**Files:**
- Modify: `.agents/skills/pelen-demo-e2e/SKILL.md:84`
- Modify: `.agents/skills/pelen-verify/SKILL.md:21-60`
- Modify: `AGENTS.md:54-119`
- Modify: `demo/README.md:70-74`
- Modify: `scripts/guardrails.mjs:28-100`
- Modify: `scripts/lib/verification-matrix.mjs:41-491`
- Test: `tests/scripts/guardrails.test.ts:159-166`
- Test: `tests/scripts/verification-matrix.test.ts:102-316`

- [ ] **Step 1: Write the failing tests**

Edit `tests/scripts/guardrails.test.ts`:

```diff
diff --git a/tests/scripts/guardrails.test.ts b/tests/scripts/guardrails.test.ts
--- a/tests/scripts/guardrails.test.ts
+++ b/tests/scripts/guardrails.test.ts
@@ -157,6 +157,15 @@ describe("G1 tracked secrets and runtime state", () => {
     ]);
   });
 
+  it.each(["pr-media/0123456789ab/run/shots/after/tasks-light-390.png", "demo.webm", "docs/media/Intro.WEBM"])(
+    "keeps Verification Media off code branches: %s",
+    (file) => {
+      expect(guardrails.checkTrackedSecrets([file])).toEqual([
+        { rule: "G1", file, message: expect.stringContaining("npm run verify:publish-media") },
+      ]);
+    },
+  );
+
   it("allows example env files and ordinary sources", () => {
     expect(
       guardrails.checkTrackedSecrets([
@@ -164,6 +173,9 @@ describe("G1 tracked secrets and runtime state", () => {
         "demo/.env.example",
         "demo/server/db/database.ts",
         "src/index.ts",
+        "scripts/publish-media.mjs",
+        "docs/pr-media/README.md",
+        "site/public/logo.png",
       ]),
     ).toEqual([]);
   });
```

Edit `tests/scripts/verification-matrix.test.ts`:

```diff
diff --git a/tests/scripts/verification-matrix.test.ts b/tests/scripts/verification-matrix.test.ts
--- a/tests/scripts/verification-matrix.test.ts
+++ b/tests/scripts/verification-matrix.test.ts
@@ -100,6 +100,8 @@ describe("planFor path map", () => {
     ["demo/server/dev-env.ts", "V0 V2 V9", "tasks", ""],
     ["demo/server/ai/router.ts", "V0 V2 V9", ALL, ""],
     ["demo/server/security/redact.ts", "V0 V2 V9", ALL, ""],
+    ["demo/server/security/origin-guard.ts", "V0 V1 V2 V9", ALL, ""],
+    ["demo/server/security/tailscale.ts", "V0 V1 V2 V9", ALL, ""],
     ["demo/server/ai/actions.ts", "V0 V2 V9", "tasks,chat,insights,eval", ""],
     ["demo/server/ai/local-provider.ts", "V0 V2 V9", "tasks,chat,insights,eval", ""],
     ["demo/server/ai/tools.ts", "V0 V2 V9", "tasks,chat", ""],
@@ -124,6 +126,8 @@ describe("planFor path map", () => {
     ["scripts/lib/demo-server.mjs", "V0 V1 V2 V9", ALL, ""],
     ["scripts/lib/verification-matrix.mjs", "V0 V1 V2 V9", "tasks", ""],
     ["scripts/verify-matrix.mjs", "V0 V1", "", ""],
+    ["scripts/publish-media.mjs", "V0 V1", "", ""],
+    ["scripts/lib/verification-media.mjs", "V0 V1", "", ""],
     ["src/cli/index.ts", "V0 V1 V8", "", ""],
     ["templates/app/package.json", "V0 V1 V8", "", ""],
     ["package.json", "V0 V1 V8", "", ""],
@@ -314,6 +318,11 @@ describe("matrix data", () => {
     for (const row of ROWS) expect(section).toContain(`| ${row.id} | ${row.trigger} | ${row.verification} |`);
     expect(section).toContain("`npm run verify:check` must pass before review.");
     expect(section).toContain("A feature request never authorizes V7.");
+    for (const id of ["V3", "V4"]) {
+      expect(ROWS.find((row) => row.id === id)?.verification).toMatch(/; publish with `npm run verify:publish-media`$/);
+    }
+    expect(section).toContain("append-only `feat/screenshots` branch");
+    expect(section).toContain("`npm run verify:publish-media -- --summary`");
     expect(SURFACES.map((surface) => surface.id).join(",")).toBe(ALL);
   });
 });
```

- [ ] **Step 2: Run the tests to verify they fail**

Run:

```sh
npx vitest run --project node tests/scripts/verification-matrix.test.ts tests/scripts/guardrails.test.ts
```

Expected: FAIL, 6 tests: two for the demo Origin Guard rows, one for the rendered matrix and three for tracked media.

- [ ] **Step 3: Implement**

After the edits, run `npm run matrix:write`. It prints `AGENTS.md updated` and regenerates the matrix block, which the `AGENTS.md` diff below leaves out.

Edit `.agents/skills/pelen-demo-e2e/SKILL.md`:

````diff
diff --git a/.agents/skills/pelen-demo-e2e/SKILL.md b/.agents/skills/pelen-demo-e2e/SKILL.md
--- a/.agents/skills/pelen-demo-e2e/SKILL.md
+++ b/.agents/skills/pelen-demo-e2e/SKILL.md
@@ -82,6 +82,18 @@ Open the extracted keyframe sheets (`recordings/<name>/sheet-*.png`) in reading
 
 Describe only what a frame shows, and name the sheet. Recordings run at 25 fps and can drop frames, so a short animation may jump from start to end. If the middle is missing, record again. If it is still missing, capture it in the ad-hoc spec: right after the trigger, pause the animations with `document.getAnimations()`, set `currentTime` to about 25, 50 and 75 % of the duration, and save a `page.screenshot` to `testInfo.outputPath(...)` each time. Passing motion assertions do not prove that the motion is visible.
 
+## Publish and summarize (V3, V4)
+
+After you opened every image and filled in V3 and V4 in `demo/.verify/pr.md`:
+
+```sh
+npm run verify:publish-media -- --dry-run            # what would be published, after the scan
+npm run verify:publish-media                         # push to feat/screenshots, embed in demo/.verify/pr.md
+npm --silent run verify:publish-media -- --summary   # local paths for the final T3 Code reply
+```
+
+Published media is public and permanent. Media of the `system` surface shows host telemetry and stays local unless the user asks for `--allow-host-telemetry`; it is still part of `--summary`. Never publish an ad-hoc recording that opens `/system`. End your final reply with an executive summary that embeds the screenshots and recordings from `--summary`. `pelen-verify` has the rules and exit codes.
+
 ## Live provider check (V7)
 
 Run `npm run verify:demo -- --live <provider>` (`openai`, `anthropic`, `gemini`, `opencode-go`; combines with no other flag) **only** when the current user request explicitly asks for it. A key in the shell is not consent.
````

Edit `.agents/skills/pelen-verify/SKILL.md`:

````diff
diff --git a/.agents/skills/pelen-verify/SKILL.md b/.agents/skills/pelen-verify/SKILL.md
--- a/.agents/skills/pelen-verify/SKILL.md
+++ b/.agents/skills/pelen-verify/SKILL.md
@@ -18,7 +18,10 @@ Follow the generated Verification Matrix in `AGENTS.md`. Changed paths select th
    mkdir -p demo/.verify
    npm --silent run verify:plan -- --markdown > demo/.verify/pr.md
    ```
-6. Fill in every row (`V0` to `V9`) under `## Verification Evidence`, then run `npm run verify:check` (add `--base <ref>` or `--file <path>` when needed). Fix every reported error and repeat until it passes.
+6. Fill in every row (`V0` to `V9`) under `## Verification Evidence`.
+7. When V3 or V4 is `PASS`, publish the media you inspected: `npm run verify:publish-media` (see [Published media](#published-media)).
+8. Run `npm run verify:check` (add `--base <ref>` or `--file <path>` when needed). Fix every reported error and repeat until it passes. Then use `demo/.verify/pr.md` in the PR description.
+9. As the last step, run `npm --silent run verify:publish-media -- --summary` and embed the printed Markdown (local screenshots and recordings) in the executive summary of your final T3 Code reply. Never put these local paths in a PR: `verify:check` rejects them.
 
 ## Effect questions
 
@@ -47,6 +50,16 @@ Every `PASS` and `WAIVED` row needs a real commit SHA (7 to 64 hex characters, n
 - **V6:** Run `npx vitest run tests/site tests/skills`, `npm run site:build`, and `npm run guard:bundle -- --bundle site/dist`, then view the changed pages.
 - **V8:** Run `npm run verify:package`. When `src/cli/` or `templates/` changed, also run `npm pack` and `node scripts/smoke-scaffold.mjs --runtime node --tarball "pelen-kit-*.tgz"`, then delete the tarball afterwards and never commit it.
 
+## Published media
+
+`npm run verify:publish-media` takes the newest accepted run of every V3 and V4 surface and pushes its screenshots, recordings, and keyframe sheets to the Media Branch `feat/screenshots`. It then writes a Media Receipt per run (`demo/.verify/media/<run-id>.json`) and the `verification-media` block in `demo/.verify/pr.md`.
+
+- **It is public and permanent.** The branch is append-only and world-readable. Look at every image and keyframe sheet first; the command refuses V3 and V4 rows that are unfinished. Preview with `--dry-run`.
+- **Scan:** One failing file blocks the whole publish: PNG metadata or trailing bytes, a file that is not WebM, more than 10 MiB per file or 50 MiB in total, key shapes, or the value of a credential in the environment.
+- **Host telemetry:** Screenshots and journey recordings of the `system` surface show this machine's hardware, so they stay local and the block says so. Pass `--allow-host-telemetry` only when the user asks for it. An ad-hoc spec that opens `/system` is not detected: do not publish such a recording.
+- **Exit codes:** `0` done or already published, `1` not publishable, `2` usage error, `3` blocked (no GitHub remote, no push access, or the branch kept moving). Without push access, pass `--remote <name>` for your fork.
+- **`verify:check` stays offline.** It compares receipts and block with the run manifests. After new runs, or if somebody edited the block, publish again. `WAIVED` and `N/A` rows need no media.
+
 ## Unclassified paths
 
 Unclassified paths select V1, V2, V3, and V8 on all six Demo Surfaces. Add the path to `PATH_RULES` in `scripts/lib/verification-matrix.mjs`, add a test case in `tests/scripts/verification-matrix.test.ts`, and run `npm run matrix:write`. `tests/scripts/verification-reach.test.ts` fails when the rule misses a Demo Surface that can show the file: add the surface, or an exception with a reason.
@@ -57,7 +70,7 @@ After new commits, rerun only the rows and surfaces `npm run verify:check` repor
 
 ## Cleanup (V9)
 
-Stop every server, browser, or worktree you started by its exact PID, and remove worktrees you created with `git worktree remove`. Never use `pkill` or `killall`. A PID named by the checkout lock message or a V9 error can belong to another agent in a shared checkout; leave any process you did not start alone and wait. `npm run verify:check` inspects the records in `demo/.verify/state/` (`servers/`, `processes/`, `worktrees/`, `live/`) and fails if harness leftovers remain. The next `npm run verify:demo` removes what a killed run left behind. The check sees only what the harness started, not `npm run demo` or your own `git worktree add`.
+Stop every server, browser, or worktree you started by its exact PID, and remove worktrees you created with `git worktree remove`. Never use `pkill` or `killall`. A PID named by the checkout lock message or a V9 error can belong to another agent in a shared checkout; leave any process you did not start alone and wait. `npm run verify:check` inspects the records in `demo/.verify/state/` (`servers/`, `processes/`, `worktrees/`, `live/`, `media/`) and fails if harness leftovers remain. The next `npm run verify:demo` or `npm run verify:publish-media` removes what a killed command left behind. The check sees only what the harness started, not `npm run demo` or your own `git worktree add`.
 
 ## Stacked branches
 
````

Edit `AGENTS.md`:

```diff
diff --git a/AGENTS.md b/AGENTS.md
--- a/AGENTS.md
+++ b/AGENTS.md
@@ -51,8 +51,8 @@
 6. **Keep `skills/` and `GLOSSARY.md` synchronized.** Whenever public Entry Points, theme tokens, chat events, or UI components change, update `skills/` (so `@pelen/kit/skills` and docs downloads stay accurate) and `GLOSSARY.md`. This is enforced by `npm run docs:check` (ADR 0016), per category: Entry Points, Chat Events and theme IDs must appear in `skills/`, the site and `GLOSSARY.md`; theme tokens in the pelen-themes skill and `site/content/themes.md`; UI components in `site/content/components.json` and the pelen-ui skill (subparts or a Docs Baseline entry excepted).
 7. **Document every public export.** TSDoc follows `docs/tsdoc-style.md` and is enforced by the Doc Coverage Gate (`npm run docs:coverage`, `tests/docs/`). The API Reference (`/api/<entry>`, `/docs/api/<entry>.md`, `llms-full.txt`) is generated from the built declarations at `site:build`; never hand-edit it.
 8. **Known Model IDs in docs.** Model IDs in `site/content/*.md`, `site/content/components.json`, `skills/*/SKILL.md`, `README.md`, `GLOSSARY.md`, `AGENTS.md`, `src/ui/**/*.tsx`, `demo/**/*.{ts,tsx}` and `site/src/**/*.{ts,tsx}` must be current `KNOWN_MODELS` IDs (`src/ai/models.ts`); update a lifecycle there when a vendor deprecates or retires a model, and every doc snippet must type-check or carry `no-check: <reason>`.
-9. **Verify by the matrix.** `demo/` is the Live Verification Baseline. Before you start, run `npm run verify:plan`; before review, complete every selected row of the [Verification Matrix](#verification-matrix) and make `npm run verify:check` pass. Changed paths set the minimum; add rows for effects the paths do not show. Work in Offline Mode, keep evidence in gitignored `demo/.verify/`, and record it in the PR section `## Verification Evidence`.
-10. **`demo/` has zero tests.** Keep zero test files, test runner dependencies and `test` scripts inside `demo/`. Tests that need the demo live in the root: `tests/integration/` may import demo database code, `tests/e2e/` may drive the running demo, and CI runs the selected journeys (ADR 0025).
+9. **Verify by the matrix.** `demo/` is the Live Verification Baseline. Before you start, run `npm run verify:plan`; before review, complete every selected row of the [Verification Matrix](#verification-matrix) and make `npm run verify:check` pass. Changed paths set the minimum; add rows for effects the paths do not show. Work in Offline Mode, keep evidence in gitignored `demo/.verify/`, and record it in the PR section `## Verification Evidence`. Inspect V3 and V4 media, then publish it with `npm run verify:publish-media` (ADR 0027).
+10. **`demo/` has zero tests.** Keep zero test files, test runner dependencies and `test` scripts inside `demo/`. Tests that need the demo live in the root: `tests/integration/` may import demo server modules (such as the database code and the Origin Guard), `tests/e2e/` may drive the running demo, and CI runs the selected journeys (ADR 0025, ADR 0027).
 11. **`demo/` never ships.** `demo/` stays `private`, outside root `package.json#files`, and blocked from the tarball by `npm run guard` and `npm run verify:package` (including the Demo Sentinel). Never import `demo/` from `src/`, `templates/`, or `skills/`.
 
 ## Verification Matrix
@@ -116,5 +116,6 @@ Hard rules:
 - `npm run docs:check`: Docs↔code sync gates (snippets, model IDs, Entry Points, numeric claims, exported-API docs, rule-6 coverage, generated artifacts); run `npm run build` first. `--live` also compares pelen.dev, `--prune-baseline` shrinks the Docs Baseline (ADR 0016)
 - `npm run verify:plan`: Print the Verification Plan for this branch (`--base <ref>`, `--json`, `--markdown`, `--surfaces`)
 - `npm run verify:demo`: Build the candidate and run isolated demo Playwright checks (`--surface`, `--shots[=<csv>]`, `--before`, `--record`, `--adhoc`, `--scenario`, `--serve`, `--live`)
-- `npm run verify:check`: Validate `demo/.verify/pr.md` against the Verification Plan, run manifests, leftovers, and secret scans (`--base <ref>`, `--file <path>`)
+- `npm run verify:publish-media`: Publish inspected V3 and V4 media to the append-only `feat/screenshots` branch and embed it in `demo/.verify/pr.md` (`--base <ref>`, `--file <path>`, `--remote <name>`, `--allow-host-telemetry`, `--dry-run`); `--summary` prints Markdown with local paths for the final reply
+- `npm run verify:check`: Validate `demo/.verify/pr.md` against the Verification Plan, run manifests, Media Receipts, leftovers, and secret scans (`--base <ref>`, `--file <path>`)
 - `npm run matrix:write`: Regenerate the Verification Matrix table in `AGENTS.md` from `scripts/lib/verification-matrix.mjs` (`--check` for drift)
```

Edit `demo/README.md`:

```diff
diff --git a/demo/README.md b/demo/README.md
--- a/demo/README.md
+++ b/demo/README.md
@@ -67,11 +67,11 @@ Before starting a change, run `npm run verify:plan` to see the required rows and
 4. **Eval Lab**: Open `/eval`, inspect datasets and scorers, run a live Eval Run over SSE, test SQLite task ingestion and baseline comparison, and send a prompt in Eval Copilot.
 5. **System Telemetry**: Open `/system`, confirm live SSE updates in `<SystemStatusStrip>` and CPU/RAM/GPU/Disk cards, and inspect SQLite table counts and active Entry Points.
 
-Save local Verification Evidence (run manifests, reports, screenshots, recordings, and keyframe sheets) in gitignored `demo/.verify/`, and never put API keys, `.env` contents, or unredacted credentials in captures or PR text. Generate the PR section template with `mkdir -p demo/.verify && npm --silent run verify:plan -- --markdown > demo/.verify/pr.md`, fill in every row, and run `npm run verify:check`.
+Save local Verification Evidence (run manifests, reports, screenshots, recordings, and keyframe sheets) in gitignored `demo/.verify/`, and never put API keys, `.env` contents, or unredacted credentials in captures or PR text. Generate the PR section template with `mkdir -p demo/.verify && npm --silent run verify:plan -- --markdown > demo/.verify/pr.md`, fill in every row, publish the inspected screenshots and recordings with `npm run verify:publish-media`, and run `npm run verify:check`.
 
 ## Zero tests by design
 
-`demo/` intentionally contains **zero** unit, integration, or end-to-end test files, zero test runner dependencies, and no `test` script (`npm run guard` enforces this). All automated tests live in root `tests/`: `tests/integration/` tests the demo SQLite database and stores directly, and `tests/e2e/` drives the running demo through Playwright (ADR 0025).
+`demo/` intentionally contains **zero** unit, integration, or end-to-end test files, zero test runner dependencies, and no `test` script (`npm run guard` enforces this). All automated tests live in root `tests/`: `tests/integration/` tests the demo SQLite database, its stores and the Origin Guard directly, and `tests/e2e/` drives the running demo through Playwright (ADR 0025).
 
 CI validates `demo/` through static and build gates, runs `tests/integration/` inside the Vitest coverage suite, and runs the selected `tests/e2e/` journeys in the `demo-e2e` job:
 
```

Edit `scripts/guardrails.mjs`:

```diff
diff --git a/scripts/guardrails.mjs b/scripts/guardrails.mjs
--- a/scripts/guardrails.mjs
+++ b/scripts/guardrails.mjs
@@ -26,6 +26,8 @@ const SECRET_NAME = /(?:KEY|TOKEN|SECRET|PASSWORD|CREDENTIAL|AUTH(?!OR))/i;
 const DATABASE = /(?:\.db|\.sqlite[^/]*|-wal|-shm|-journal)$/i;
 const TEST_FILE = /\.(?:test|spec)\.[^/]+$/;
 const DEMO_STATE = /^demo\/(?:data|attachments|\.verify)\//;
+/** Belongs on the Media Branch. Binary files on a code branch stay in every clone. */
+const VERIFICATION_MEDIA = /^pr-media\/|\.webm$/i;
 const SENTINEL_PATH = "demo/shared/sentinel.ts";
 const SENTINEL_FORMAT = /^pelen-demo-sentinel-[0-9a-f]{12}$/;
 const toPosix = (file) => file.replaceAll("\\", "/");
@@ -95,9 +97,14 @@ function sensitivePath(file, allowExample) {
 }
 
 export function checkTrackedSecrets(trackedFiles) {
-  return trackedFiles.map(toPosix)
-    .filter((file) => sensitivePath(file, true) || DEMO_STATE.test(file))
-    .map((file) => violation("G1", file, "Do not track credentials, databases or demo runtime state."));
+  return trackedFiles.map(toPosix).flatMap((file) => {
+    if (sensitivePath(file, true) || DEMO_STATE.test(file)) {
+      return [violation("G1", file, "Do not track credentials, databases or demo runtime state.")];
+    }
+    return VERIFICATION_MEDIA.test(file)
+      ? [violation("G1", file, "Publish Verification Media with npm run verify:publish-media instead of tracking it.")]
+      : [];
+  });
 }
 
 export function checkEnvExamples(repoRoot, files) {
```

Edit `scripts/lib/verification-matrix.mjs`:

```diff
diff --git a/scripts/lib/verification-matrix.mjs b/scripts/lib/verification-matrix.mjs
--- a/scripts/lib/verification-matrix.mjs
+++ b/scripts/lib/verification-matrix.mjs
@@ -38,7 +38,7 @@ export const ROWS = Object.freeze([
     id: "V3",
     trigger: "Anything rendered: UI, theme, layout, copy, accessibility",
     verification:
-      "V2 + `--shots --before`: light/dark at 1280 and 390 px; open every image and note what you saw",
+      "V2 + `--shots --before`: light/dark at 1280 and 390 px; open every image and note what you saw; publish with `npm run verify:publish-media`",
     skills: Object.freeze(["pelen-demo-e2e"]),
     skipReason: "nothing rendered changed",
   }),
@@ -46,7 +46,8 @@ export const ROWS = Object.freeze([
     id: "V4",
     trigger:
       "Correct only over time: animation, gesture, drag, scroll-follow, streaming cadence",
-    verification: "V3 + `--record`; inspect keyframes; check reduced motion",
+    verification:
+      "V3 + `--record`; inspect keyframes; check reduced motion; publish with `npm run verify:publish-media`",
     skills: Object.freeze(["pelen-demo-e2e"]),
     skipReason: "no motion in changed rendered lines",
   }),
@@ -111,6 +112,8 @@ const MATRIX_RULES = Object.freeze([
   "- `WAIVED` is for a selected row that cannot observe the change, with a reason. V0 cannot be waived.",
   "- Unclassified paths select V1, V2, V3 and V8 on all surfaces until they are added to the matrix.",
   "- `npm run verify:check` must pass before review. A missing, stale or unjustified row is a blocking finding.",
+  "- After you inspected the V3 and V4 media, `npm run verify:publish-media` publishes it to the public, append-only `feat/screenshots` branch and embeds it in `demo/.verify/pr.md`. `verify:check` fails without it.",
+  "- Finish with an executive summary that embeds the local screenshots and recordings printed by `npm run verify:publish-media -- --summary`. Never put these local paths in a PR.",
   "- A feature request never authorizes V7.",
 ]);
 
@@ -257,6 +260,11 @@ const DEMO_AGENT = ["demo/server/ai/agent.ts", "demo/server/ai/tools.ts"];
 const DEMO_BRIEFING = ["demo/prompts/daily-briefing.md"];
 /** Runs in every demo build, and only the demo typecheck covers it. */
 const DEMO_BUILD_ENV = ["demo/server/dev-env.ts"];
+/** Who may talk to the demo server at all. Unlike the rest of its wiring, root tests cover it. */
+const DEMO_ORIGIN_GUARD = [
+  "demo/server/security/origin-guard.ts",
+  "demo/server/security/tailscale.ts",
+];
 const DEMO_VELOCITY = ["demo/server/artifacts/velocity-png.ts"];
 /** Decide what a capture looks like, so only a run with screenshots executes them. */
 const CAPTURE_SPECS = [
@@ -487,8 +495,10 @@ export const PATH_RULES = Object.freeze([
       ...DEMO_AGENT,
       ...DEMO_VELOCITY,
       ...DEMO_BUILD_ENV,
+      ...DEMO_ORIGIN_GUARD,
     ],
   }),
+  rule("demo origin guard", DEMO_ORIGIN_GUARD, ["V1", "V2"], ALL),
   rule("demo build environment", DEMO_BUILD_ENV, ["V2"], ["tasks"]),
   rule(
     "code the demo does not run",
```

- [ ] **Step 4: Run the tests, typecheck and lint**

Run:

```sh
npx vitest run --project node tests/scripts/verification-matrix.test.ts tests/scripts/guardrails.test.ts tests/scripts/verification-reach.test.ts
node scripts/verify-matrix.mjs write --check
npx eslint scripts tests/scripts
npm run guard
npm run build && npm run docs:check
```

Expected: all tests pass; `AGENTS.md is up to date`; no lint errors; `Guardrails passed.`; `docs:check` reports 0 errors.

- [ ] **Step 5: Commit**

```sh
git add tests/scripts/guardrails.test.ts \
  tests/scripts/verification-matrix.test.ts \
  .agents/skills/pelen-demo-e2e/SKILL.md \
  .agents/skills/pelen-verify/SKILL.md \
  AGENTS.md \
  demo/README.md \
  scripts/guardrails.mjs \
  scripts/lib/verification-matrix.mjs
git commit -m "docs(verify): make published media part of the workflow"
```

## Final verification (driver)

Run this after Task 8, from a clean tree. `npm run verify:plan` selects V0, V1, V2, V3, V8 and V9 on all six Demo Surfaces, because `demo/vite.config.ts` and `package.json` change. The spec also asks for V4, so record as well.

- [ ] **V0, V1, V8:**

```sh
npm run guard && npm run lint && npm run build && npm run docs:check
npm run typecheck && npm run test
npm run verify:package
```

- [ ] **V2, V3, V4:** one run covers all three rows.

```sh
npm run verify:demo -- --surface tasks,chat,insights,eval,settings,system --shots --before --record
mkdir -p demo/.verify && npm --silent run verify:plan -- --markdown > demo/.verify/pr.md
```

Open every screenshot and keyframe sheet, then fill in all rows of `demo/.verify/pr.md`. V4 is not selected, so replace its `N/A` line with a `PASS` line that names the run.

- [ ] **Tailscale, by hand on a machine in a tailnet:** `npm run demo` with `tailscale serve --bg 5173`, then `DEMO_HOST=<own Tailscale IP> npm run demo`. Open both addresses from a second device, create a task and send a chat message. Afterwards, turn off only the `tailscale serve` entry you added. Record the result without any name or address. If no second device is available, say so in the PR; the server tests of Task 2 cover the same requests with a fake `tailscale`.
- [ ] **Publish.** This creates the public, permanent branch `feat/screenshots` on the first run. Check the dry run first. Media of the `system` surface stays local.

```sh
npm run verify:publish-media -- --dry-run
npm run verify:publish-media
npm run verify:check
```

- [ ] **PR and final reply:** use `demo/.verify/pr.md` in the PR description. Embed the output of `npm --silent run verify:publish-media -- --summary` in the executive summary of the final T3 Code reply, and nowhere else.
