import { spawn } from "node:child_process";
import { chmodSync, existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { request as httpRequest } from "node:http";
import { createConnection } from "node:net";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  buildOriginGuardConfig, createDemoOriginGuard, createOriginGuardMiddleware, untrustedHostResponse,
} from "../../demo/server/security/origin-guard.ts";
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

describe("buildOriginGuardConfig", () => {
  it("trusts only loopback by default", () => {
    const config = buildOriginGuardConfig({});
    expect(config.allowedHosts).toEqual(["localhost", "127.0.0.1", "[::1]"]);
    expect(config.viteAllowedHosts).toBeUndefined();
    expect(config.allowedOrigins).toEqual(expect.arrayContaining(["http://localhost:4173", "http://127.0.0.1:5173"]));
  });

  it("derives every origin of a host without a port, once", () => {
    const { allowedHosts, allowedOrigins, viteAllowedHosts } = buildOriginGuardConfig({ DEMO_PORT: "8080" }, [NAME]);
    expect(allowedHosts).toContain(NAME);
    expect(viteAllowedHosts).toEqual([NAME]);
    expect(allowedOrigins.filter((origin) => origin.includes(NAME))).toEqual([
      `http://${NAME}:8080`, `http://${NAME}:5173`, `http://${NAME}`, `https://${NAME}`, `https://${NAME}:8080`,
    ]);
    expect(new Set(allowedOrigins).size).toBe(allowedOrigins.length);
  });

  it("keeps an explicit port exact", () => {
    const { allowedOrigins } = buildOriginGuardConfig({ DEMO_ALLOWED_HOSTS: "box:9000", DEMO_ALLOWED_ORIGINS: "https://a.example" });
    expect(allowedOrigins.filter((origin) => origin.includes("box"))).toEqual(["http://box:9000", "https://box:9000"]);
    expect(allowedOrigins).toContain("https://a.example");
  });

  it.each([
    ["100.64.0.1", "100.64.0.1", "100.64.0.1"],
    ["fd7a:115c:a1e0::1", "[fd7a:115c:a1e0::1]", "fd7a:115c:a1e0::1"],
    ["[fd7a:115c:a1e0::1]", "[fd7a:115c:a1e0::1]", "fd7a:115c:a1e0::1"],
    ["demo.example.ts.net", "demo.example.ts.net", "demo.example.ts.net"],
  ])("trusts the bind address %s", (DEMO_HOST, host, viteHost) => {
    const config = buildOriginGuardConfig({ DEMO_HOST });
    expect(config.allowedHosts).toEqual(["localhost", "127.0.0.1", "[::1]", host]);
    expect(config.viteAllowedHosts).toEqual([viteHost]);
    expect(config.allowedOrigins).toContain(`http://${host}:5173`);
  });

  it.each(["0.0.0.0", "::", "[::]", "0:0:0:0:0:0:0:0", "*", "100.64.0.0/10", "box:80", " "])(
    "never trusts the bind address %j",
    (DEMO_HOST) => {
      expect(buildOriginGuardConfig({ DEMO_HOST }).allowedHosts).toEqual(["localhost", "127.0.0.1", "[::1]"]);
    },
  );
});

describe("createDemoOriginGuard", () => {
  const guard = createDemoOriginGuard(buildOriginGuardConfig({ DEMO_ALLOWED_HOSTS: "box:9000" }, [NAME, IPV4, `[${IPV6}]`]));
  const request = (url: string, headers: Record<string, string> = {}, method = "GET") => new Request(url, { method, headers });

  it.each([
    "http://127.0.0.1:4173/", "http://localhost/", `http://${NAME}/`, `http://${NAME}:8443/`, `http://${IPV4}:5173/`,
    `http://[${IPV6}]:4173/`, "http://box:9000/",
  ])("allows the host of %s", (url) => {
    expect(guard.allowsHost(request(url, { host: new URL(url).host }))).toBe(true);
    expect(guard.allowsRequest(request(url, { host: new URL(url).host }))).toBe(true);
  });

  it.each([
    ["DNS rebinding", "http://rebind.example/", {}],
    ["another machine of the tailnet", "http://other.example.ts.net/", {}],
    ["another Tailscale address", "http://100.64.0.42/", {}],
    ["a short name", "http://demo/", {}],
    ["another port of an exact authority", "http://box:9001/", {}],
    ["a Host header that differs from the URL", `http://${NAME}/`, { host: "rebind.example" }],
    ["a Host header with another port", `http://${NAME}:4173/`, { host: `${NAME}:4174` }],
    ["a forwarded host", "http://rebind.example/", { "x-forwarded-host": NAME, "x-forwarded-proto": "https" }],
    ["a Tailscale identity", "http://rebind.example/", { "tailscale-user-login": "someone@example.com" }],
    ["Funnel", `http://${NAME}/`, { "tailscale-funnel-request": "?1" }],
    ["Funnel on loopback", "http://127.0.0.1:4173/", { "tailscale-funnel-request": "?1" }],
  ])("rejects %s for every method", (_name, url, headers) => {
    for (const method of ["GET", "HEAD", "OPTIONS", "POST"]) {
      const candidate = request(url, { host: new URL(url).host, ...headers }, method);
      expect(guard.allowsHost(candidate)).toBe(false);
      expect(guard.allowsRequest(candidate)).toBe(false);
    }
  });

  it.each([
    ["the page behind tailscale serve", `http://${NAME}/`, `https://${NAME}`, true],
    ["tailscale serve on another port", `http://${NAME}:8443/`, `https://${NAME}:8443`, true],
    ["the page on the Tailscale IP", `http://${IPV4}:9999/`, `http://${IPV4}:9999`, true],
    ["the Vite port", `http://${IPV4}:4173/`, `http://${IPV4}:5173`, true],
    ["a downgrade to http", `https://${NAME}:8443/`, `http://${NAME}:8443`, false],
    ["another port", `http://${NAME}:8443/`, `https://${NAME}:9443`, false],
    ["another machine", `http://${NAME}/`, "https://other.example.ts.net", false],
    ["a foreign site", "http://127.0.0.1:4173/", "https://rebind.example", false],
    ["an opaque origin", `http://${NAME}/`, "null", false],
    ["an origin with a path", `http://${NAME}/`, `https://${NAME}/x`, false],
  ])("checks the Origin of %s", (_name, url, origin, allowed) => {
    for (const method of ["GET", "POST"]) {
      expect(guard.allowsRequest(request(url, { host: new URL(url).host, origin }, method))).toBe(allowed);
    }
    expect(guard.allowsHost(request(url, { origin }))).toBe(true);
  });

  it("uses Sec-Fetch-Site for an unsafe method without an Origin", () => {
    const allows = (method: string, site?: string) =>
      guard.allowsRequest(request(`http://${NAME}/`, site === undefined ? {} : { "sec-fetch-site": site }, method));
    expect([allows("POST"), allows("POST", "same-origin"), allows("POST", "none")]).toEqual([true, true, true]);
    expect([allows("POST", "cross-site"), allows("DELETE", "same-site")]).toEqual([false, false]);
    expect(allows("GET", "cross-site")).toBe(true);
  });
});

describe("createOriginGuardMiddleware", () => {
  const respond = async (middleware: ReturnType<typeof createOriginGuardMiddleware>, url: string) => {
    const next = vi.fn(async () => {});
    const response = await middleware({ req: { raw: new Request(url) } }, next);
    return { status: response?.status, body: await response?.json(), passed: next.mock.calls.length };
  };
  const rejected = { status: 403, body: { error: "origin_not_allowed" }, passed: 0 };
  const passed = { status: undefined, body: undefined, passed: 1 };

  it("accepts a config or an environment", async () => {
    const fromConfig = createOriginGuardMiddleware(buildOriginGuardConfig({}, [NAME]));
    expect(await respond(fromConfig, `http://${NAME}/api/health`)).toEqual(passed);
    const fromEnv = createOriginGuardMiddleware({ DEMO_ALLOWED_HOSTS: "box" });
    expect(await respond(fromEnv, "http://box/api/health")).toEqual(passed);
    expect(await respond(fromEnv, `http://${NAME}/api/health`)).toEqual(rejected);
  });
});

it("answers an untrusted host with static text", async () => {
  const response = untrustedHostResponse();
  expect(response.status).toBe(403);
  expect(Object.fromEntries(response.headers)).toMatchObject({
    "content-type": "text/plain; charset=utf-8", "x-content-type-options": "nosniff", "cache-control": "no-store",
  });
  expect(await response.text()).toMatch(/^This host is not trusted by the demo server\. .*DEMO_ALLOWED_HOSTS \(see demo\/README\.md\)\.$/);
});

// The root `npm ci` does not install the demo, so its servers only start where `npm --prefix demo ci` ran.
const demoRoot = fileURLToPath(new URL("../../demo", import.meta.url));
describe.skipIf(!existsSync(join(demoRoot, "node_modules/hono")))("demo servers", () => {
  interface Reply { status: number; type: string; text: string }
  /** `fetch` cannot set a Host header. */
  const send = (port: number, path: string, headers: Record<string, string>, method = "GET") =>
    new Promise<Reply>((done, fail) => {
      const outgoing = httpRequest({ host: "127.0.0.1", port, path, method, headers }, (incoming) => {
        let text = "";
        incoming.setEncoding("utf8").on("data", (chunk: string) => (text += chunk));
        incoming.on("end", () => done({ status: incoming.statusCode ?? 0, type: incoming.headers["content-type"] ?? "", text }));
      });
      outgoing.on("error", fail).end();
    });

  const sendUpgrade = (port: number, host: string | null, extraHeaders: string[] = []) =>
    new Promise<string>((done, fail) => {
      const socket = createConnection({ host: "127.0.0.1", port });
      let response = "";
      let settled = false;
      const finish = (value: string) => {
        if (settled) return;
        settled = true;
        socket.destroy();
        done(value);
      };
      socket.setEncoding("utf8");
      socket.on("connect", () => {
        const lines = [
          "GET / HTTP/1.1",
          ...(host !== null ? [`Host: ${host}`] : []),
          "Upgrade: websocket",
          "Connection: Upgrade",
          "Sec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==",
          "Sec-WebSocket-Version: 13",
          "Sec-WebSocket-Protocol: vite-hmr",
          ...extraHeaders,
          "",
          "",
        ];
        socket.write(lines.join("\r\n"));
      });
      socket.on("data", (chunk: string) => {
        response += chunk;
        if (response.includes("\r\n\r\n")) finish(response);
      });
      socket.on("end", () => finish(response));
      socket.on("error", (err) => {
        if (!settled) {
          settled = true;
          fail(err);
        }
      });
    });

  /** Starts one server with a fake `tailscale`, and stops it afterwards. */
  async function withServer(args: string[], ready: RegExp, use: (port: number, output: () => string) => Promise<void>) {
    const dir = tempDir();
    const child = spawn(process.execPath, args, {
      cwd: demoRoot,
      env: {
        PATH: `${fakeTailscale(status())}${delimiter}${process.env.PATH}`, HOME: dir, DEMO_PORT: "0",
        OPENCODE_AUTH_FILE: join(dir, "none.json"), PELENLOTH_DB_PATH: join(dir, "demo.db"),
        PELENLOTH_ATTACHMENTS_DIR: join(dir, "attachments"), NO_COLOR: "1",
      },
      stdio: ["ignore", "pipe", "pipe"],
    });
    const exited = new Promise((done) => child.once("exit", done));
    let output = "";
    try {
      const port = await new Promise<number>((done, fail) => {
        for (const stream of [child.stdout, child.stderr]) {
          stream.setEncoding("utf8").on("data", (chunk: string) => {
            output += chunk;
            const match = ready.exec(output);
            if (match) done(Number(match[1]));
          });
        }
        void exited.then(() => fail(new Error(`the server stopped: ${output}`)));
      });
      await use(port, () => output);
    } finally {
      child.kill("SIGTERM");
      await exited;
    }
  }

  const funnel = { "tailscale-funnel-request": "?1" };

  it("serves pages and the API to its own Tailscale name only", async () => {
    await withServer(["--experimental-strip-types", "server/main.ts"], /listening on http:\/\/127\.0\.0\.1:(\d+)/, async (port, output) => {
      const proxied = { host: NAME, origin: `https://${NAME}` };
      expect(await send(port, "/api/health", proxied)).toMatchObject({ status: 200 });
      expect((await send(port, "/api/trpc/none", { ...proxied, "content-type": "application/json" }, "POST")).status).not.toBe(403);
      expect((await send(port, "/", { host: NAME })).text).not.toContain("not trusted");
      for (const headers of [{ host: "rebind.example" }, { host: "100.64.0.42" }, { host: NAME, ...funnel }]) {
        expect(await send(port, "/api/health", headers)).toMatchObject({ status: 403, text: '{"error":"origin_not_allowed"}' });
        expect(await send(port, "/", headers)).toEqual({
          status: 403, type: "text/plain; charset=utf-8", text: expect.stringContaining("not trusted by the demo server"),
        });
      }
      expect(output()).not.toContain(NAME);
    });
  });

  it("applies the same rules in Vite dev", async () => {
    const args = ["node_modules/vite/bin/vite.js", "--port", "0", "--strictPort"];
    await withServer(args, /http:\/\/127\.0\.0\.1:(\d+)/, async (port, output) => {
      for (const host of [NAME, `127.0.0.1:${port}`, `localhost:${port}`, `[::1]:${port}`, `${IPV4}:${port}`]) {
        expect((await send(port, "/", { host, accept: "text/html" })).status).toBe(200);
      }
      expect((await send(port, "/api/health", { host: NAME, origin: `https://${NAME}` })).status).toBe(200);
      for (const path of ["/", "/api/health"]) {
        expect((await send(port, path, { host: NAME, accept: "text/html", ...funnel })).status).toBe(403);
        expect((await send(port, path, { host: "rebind.example", accept: "text/html" })).status).toBe(403);
        expect((await send(port, path, { host: "100.64.0.42", accept: "text/html" })).status).toBe(403);
        expect((await send(port, path, { host: "x.localhost", accept: "text/html" })).status).toBe(403);
      }
      for (const headers of [{ host: "100.64.0.42" }, { host: "x.localhost" }, { host: NAME, ...funnel }]) {
        expect(await send(port, "/", { accept: "text/html", ...headers })).toEqual({
          status: 403, type: "text/plain; charset=utf-8", text: expect.stringContaining("not trusted by the demo server"),
        });
      }

      for (const [host, extraHeaders] of [
        [NAME, ["Tailscale-Funnel-Request: ?1"]],
        ["100.64.0.42", []],
        ["rebind.example", []],
        ["x.localhost", []],
      ] as const) {
        const reply = await sendUpgrade(port, host, [...extraHeaders]);
        expect(reply).toMatch(/^HTTP\/1\.1 403\b/);
        expect(reply).toContain("X-Content-Type-Options: nosniff");
        expect(reply).toContain("Cache-Control: no-store");
      }

      // Control: trusted upgrade and subsequent HTTP request still succeed after rejected upgrades.
      const trustedUpgrade = await sendUpgrade(port, NAME);
      expect(trustedUpgrade).toMatch(/^HTTP\/1\.1 101\b/);
      expect((await send(port, "/", { host: NAME, accept: "text/html" })).status).toBe(200);
      expect(output()).not.toContain("ERR_STREAM");
    });
  });
});
