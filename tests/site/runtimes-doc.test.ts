import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { ENTRY_POINTS, publicSpecifier } from "../../scripts/lib/entry-points.mjs";

const doc = readFileSync(resolve(import.meta.dirname, "../../site/content/runtimes.md"), "utf8");
const rows = new Map(
  doc.split("\n")
    .filter((line) => line.startsWith("| `@pelen/kit"))
    .map((line) => {
      const cells = line.split("|").slice(1, -1).map((cell) => cell.trim());
      return [cells[0]!.replaceAll("`", ""), cells] as const;
    }),
);

describe("Runtimes docs matrix", () => {
  it("has exactly one row per manifest Entry Point", () => {
    expect([...rows.keys()].sort()).toEqual(ENTRY_POINTS.map(publicSpecifier).sort());
  });

  it("marks web entries for every Runtime and host entries for Node/Bun/Deno only", () => {
    for (const entry of ENTRY_POINTS) {
      const cells = rows.get(publicSpecifier(entry))!;
      // | Entry Point | Kind | Needs | Node | Bun | Deno | Workers | Vercel Edge |
      expect(cells[1], entry.specifier).toBe(entry.runtime);
      expect(cells[2], entry.specifier).toBe(entry.runtime === "host" ? entry.capabilities!.map((c) => `\`${c}\``).join(", ") : "—");
      expect(cells.slice(3), entry.specifier).toEqual(entry.runtime === "host" ? ["✓", "✓", "✓", "—", "—"] : ["✓", "✓", "✓", "✓", "✓"]);
    }
  });

  it("documents per-runtime servers and the migration table", () => {
    for (const needle of ["Bun.serve", "Deno.serve", "--allow-env=OPENAI_API_KEY", "export default {", "export const runtime = \"edge\"", "pelen({ env", "createNativeSystemSampler", "openCodeAuthFile", "fileEvalStore"]) {
      expect(doc, needle).toContain(needle);
    }
    expect(doc).not.toContain("nodejs_compat");
  });

  it("lists every CHANGELOG migration row and links the CHANGELOG", () => {
    const changelog = readFileSync(resolve(import.meta.dirname, "../../CHANGELOG.md"), "utf8");
    const migrationRows = (text: string): string[] => {
      const start = text.indexOf("| Before | After |");
      expect(start, "expected a Before/After migration table").toBeGreaterThanOrEqual(0);
      const lines = text.slice(start).split("\n");
      return lines.slice(2, lines.findIndex((line) => !line.startsWith("|"))).filter((line) => line.length > 0);
    };
    const expected = migrationRows(changelog.slice(changelog.indexOf("### Breaking changes")));
    expect(expected.length).toBeGreaterThan(0);
    expect(migrationRows(doc.slice(doc.indexOf("## Migrating from 0.1")))).toEqual(expected);
    expect(doc).toContain("https://github.com/DennisLoska/pelen/blob/main/CHANGELOG.md");
  });

  const block = (heading: string): string => doc.slice(doc.indexOf(heading)).match(/```ts\n([\s\S]*?)```/)![1]!;

  it("keeps the Workers session store at module scope so follow-up turns find their session", () => {
    const worker = block("### Cloudflare Workers");
    const handlerBody = worker.slice(worker.indexOf("export default"));
    expect(worker.slice(0, worker.indexOf("export default"))).toContain("memorySessionStore()");
    expect(handlerBody).not.toContain("memorySessionStore(");
    expect(doc).toContain("durable `ChatSessionStore`");
  });

  it("authorizes Workers chat requests with a secret read from env in the docs and README", () => {
    const readme = readFileSync(resolve(import.meta.dirname, "../../README.md"), "utf8");
    const readmeWorker = readme.slice(readme.indexOf("On Cloudflare Workers, pass bindings")).match(/```ts\n([\s\S]*?)```/)![1]!;
    for (const [name, worker] of [["runtimes.md", block("### Cloudflare Workers")], ["README.md", readmeWorker]] as const) {
      expect(worker, name).toMatch(/createChatHandler\(\{[^}]*\bauthorize\b/);
      expect(worker, name).toContain('readEnv("CHAT_TOKEN", env)');
      expect(worker, name).toContain("anyone who finds the URL can spend your API key");
    }
  });

  it("caps the Node request body and forwards client disconnects as an abort signal", () => {
    const node = block("### Node");
    for (const needle of ["MAX_BODY_BYTES = 1_000_000", "writeHead(413", "new AbortController()", "signal: abort.signal"]) {
      expect(node, needle).toContain(needle);
    }
  });

  it("catches Node request failures so one bad request cannot crash the server", () => {
    const node = block("### Node");
    const body = node.slice(node.indexOf("createServer(async"));
    expect(body).toMatch(/try \{[\s\S]*for await \(const chunk of req[\s\S]*handleChat\([\s\S]*\} catch/);
    for (const needle of ["if (!res.headersSent) res.writeHead(500", "else res.destroy()"]) expect(body, needle).toContain(needle);
  });

  it("keeps Bun's idle timeout above the chat SSE heartbeat", () => {
    const bun = block("### Bun");
    const idle = Number(bun.match(/idleTimeout: (\d+)/)?.[1]);
    expect(idle * 1000).toBeGreaterThan(15_000);
    expect(doc).toContain("`heartbeatMs`, default `15000`");
  });

  it("builds the Workers router and handler once per env at module scope", () => {
    const worker = block("### Cloudflare Workers");
    const moduleScope = worker.slice(0, worker.indexOf("export default"));
    const fetchBody = worker.slice(worker.indexOf("export default"));
    for (const needle of ["memoryCooldownStore()", "new WeakMap<object, ChatHandler>()", "handlers.get(env)", "handlers.set(env", "cooldowns,"]) {
      expect(moduleScope, needle).toContain(needle);
    }
    expect(fetchBody).not.toMatch(/createChatHandler\(|pelen\(/);
  });

  it("scopes the auth hint to pinned requests and documents Deno sampler permissions", () => {
    expect(doc).toContain("routes_exhausted");
    expect(doc).not.toContain("the auth error's `hint` names the `--allow-env=` flag");
    for (const flag of ["`--allow-sys`", "`--allow-run --allow-env`", "`--allow-all`"]) expect(doc, flag).toContain(flag);
  });

  it("authorizes Vercel Edge chat requests with a secret read from env", () => {
    const edge = block("### Vercel Edge");
    expect(edge).toMatch(/createChatHandler\(\{[^}]*\bauthorize\b/);
    expect(edge).toContain('readEnv("CHAT_TOKEN")');
    expect(edge).toContain("anyone who finds the URL can spend your API key");
  });

  it("binds Node, Bun, and Deno local demos to loopback and notes authorize for public deployments", () => {
    const node = block("### Node");
    const bun = block("### Bun");
    const deno = block("### Deno");
    expect(node).toContain('.listen(3000, "127.0.0.1")');
    expect(bun).toMatch(/Bun\.serve\(\{[^}]*hostname:\s*"127\.0\.0\.1"/);
    expect(deno).toMatch(/Deno\.serve\(\{[^}]*hostname:\s*"127\.0\.0\.1"/);
    expect(doc).toMatch(/public deployments must pass `authorize` on `createChatHandler`/i);
  });
});
