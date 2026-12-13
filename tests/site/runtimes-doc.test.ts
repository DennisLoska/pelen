import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { ENTRY_POINTS, publicSpecifier } from "../../scripts/lib/entry-points.mjs";
import { webConsumerSpecifiers } from "../../scripts/lib/runtime-consumers.mjs";

const doc = readFileSync(resolve(import.meta.dirname, "../../site/content/runtimes.md"), "utf8");
const header = doc.split("\n").find((line) => line.startsWith("| Entry Point |"));
const rows = new Map(
  doc.split("\n")
    .filter((line) => line.startsWith("| `@pelen/kit"))
    .map((line) => {
      const cells = line.split("|").slice(1, -1).map((cell) => cell.trim());
      return [cells[0]!.replaceAll("`", ""), cells] as const;
    }),
);

/**
 * Lines that affirmatively claim a hosted edge provider was exercised. A line that says the check
 * never ran there ("never tested on Vercel Edge", "not verified on ...") is not a claim.
 */
function hostedVerificationClaims(text: string): string[] {
  const claim = /(?:tested|verified|validated|deployed|smoke[- ]tested) (?:on|to|in) (?:Cloudflare Workers|Vercel Edge)/i;
  const negated = /\b(?:not|never|no)\b[^.]{0,40}(?:tested|verified|validated|deployed)/i;
  return text.split("\n").filter((line) => claim.test(line) && !negated.test(line));
}

describe("Runtimes docs matrix", () => {
  it("has exactly one row per manifest Entry Point", () => {
    expect([...rows.keys()].sort()).toEqual(ENTRY_POINTS.map(publicSpecifier).sort());
  });

  it("matches the runtime consumers and distinguishes the browser UI", () => {
    const edgeImports = new Set(webConsumerSpecifiers());
    expect(header, "the runtime matrix must have a header row").toBeDefined();
    // | Entry Point | Kind | Needs | Node | Bun | Deno | Edge bundle |
    expect(header!.split("|").slice(1, -1).map((cell) => cell.trim())).toEqual([
      "Entry Point",
      "Kind",
      "Needs",
      "Node",
      "Bun",
      "Deno",
      "Edge bundle",
    ]);
    for (const entry of ENTRY_POINTS) {
      const cells = rows.get(publicSpecifier(entry))!;
      expect(cells[1], entry.specifier).toBe(entry.runtime);
      expect(cells[2], entry.specifier).toBe(entry.runtime === "host" ? entry.capabilities!.map((c) => `\`${c}\``).join(", ") : "—");
      const runtimeMark = entry.srcDir === "ui" ? "—" : "✓";
      expect(cells.slice(3, 6), entry.specifier).toEqual([runtimeMark, runtimeMark, runtimeMark]);
      expect(cells.slice(6), entry.specifier).toEqual([edgeImports.has(publicSpecifier(entry)) ? "✓" : "—"]);
    }
    expect(doc, "the Edge bundle column must be explained as bundling, not hosted support").toMatch(/edge bundle[^.\n]*bundl|bundl[^.\n]*edge bundle/i);
    expect(doc, "Host Entry Points must stay out of edge bundles").toMatch(/Host Entry Point[^.\n]*edge bundle/i);
  });

  it("documents per-runtime servers and the migration table", () => {
    for (const needle of ["Bun.serve", "Deno.serve", "--allow-env=OPENAI_API_KEY", "export default {", "export const runtime = \"nodejs\"", "pelen({ env", "createNativeSystemSampler", "openCodeAuthFile", "fileEvalStore"]) {
      expect(doc, needle).toContain(needle);
    }
    expect(doc).not.toContain('runtime = "edge"');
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

  it("presents the edge evidence as a local workerd smoke test and a Web-globals-only node:vm simulation, not a hosted deployment", () => {
    const start = doc.indexOf("## How support is verified");
    expect(start, "the docs must keep a support-verification section").toBeGreaterThanOrEqual(0);
    const migrating = doc.indexOf("\n## Migrating");
    const verified = doc.slice(start, migrating === -1 ? undefined : migrating);

    expect(verified, "the CI edge check must be described as a simulation").toMatch(/simulat/i);
    expect(verified, "the edge check must name the node:vm sandbox").toMatch(/node:vm/);
    expect(verified, "the edge sandbox must expose Web globals only").toMatch(/Web[- ](?:standard )?globals[- ]only/i);
    expect(
      verified,
      "the edge evidence must not read as a deployment to Cloudflare Workers or Vercel Edge",
    ).toMatch(/not (?:a )?(?:deploy\w*|hosted|live)\b|does not deploy|never deployed/i);
    expect(
      hostedVerificationClaims(doc),
      "no hosted provider may be claimed as tested",
    ).toEqual([]);

    // The local workerd smoke test is the evidence, and it covers streaming chat and eval.
    const workerd = doc
      .split(/\n{2,}/)
      .find((paragraph) => /workerd|Miniflare/i.test(paragraph) && /local/i.test(paragraph));
    expect(workerd, "the docs must report the local workerd smoke test").toBeDefined();
    expect(workerd!, "the local smoke test must cover streaming chat").toMatch(/streaming chat/i);
    expect(workerd!, "the local smoke test must cover evaluation").toMatch(/\beval(?:uation)?\b/i);

    // The Vercel Edge caveat names the missing API and the consequence.
    const caveat = doc
      .split(/\n{2,}/)
      .find((paragraph) => paragraph.includes("AbortSignal.any") && /Vercel Edge/i.test(paragraph));
    expect(caveat, "the docs must state the Vercel Edge AbortSignal.any caveat").toBeDefined();
    expect(
      caveat!,
      "the AbortSignal.any caveat must say Vercel Edge is unsupported, not verified",
    ).toMatch(/(?:not (?:supported|verified)|unverified|unsupported|fails?\b|missing|unavailable)/i);
  });

  it("serves Vercel chat on the Node.js runtime with a secret read from env", () => {
    const start = doc.indexOf("### Vercel");
    expect(start, "the docs must keep a Vercel section").toBeGreaterThanOrEqual(0);
    const next = doc.indexOf("\n## ", start + 1);
    const vercelSection = doc.slice(start, next === -1 ? undefined : next);

    expect(vercelSection, "the Vercel example must select the Node.js runtime").toContain('export const runtime = "nodejs"');
    expect(vercelSection, "the Vercel example must not select the Edge runtime").not.toContain('runtime = "edge"');

    const vercel = block("### Vercel");
    expect(vercel).toMatch(/createChatHandler\(\{[^}]*\bauthorize\b/);
    expect(vercel).toContain('readEnv("CHAT_TOKEN"');
    expect(vercel).toContain("anyone who finds the URL can spend your API key");
  });

  it("describes the README Runtime consumer edge check as a node:vm simulation", () => {
    const readme = readFileSync(resolve(import.meta.dirname, "../../README.md"), "utf8");
    expect(readme, "the README Runtime consumer list must name the node:vm simulation").toMatch(/node:vm/);
    expect(readme, "the README must call the edge consumer a simulation").toMatch(/simulat/i);
    expect(
      hostedVerificationClaims(readme),
      "the README must not claim the edge check ran on a hosted provider",
    ).toEqual([]);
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
