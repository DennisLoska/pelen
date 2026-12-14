import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { main } from "../../scripts/docs-check.mjs";
import {
  DocsConfigError,
  createMemoryContext,
  type DocsCheckReport,
  type DocsFinding,
  type DocsSyncContext,
  type Gate,
  type GateId,
} from "../../scripts/lib/docs-sync/index.mjs";

const finding = (o: Partial<DocsFinding> = {}): DocsFinding => ({
  gate: "model-ids", severity: "error", code: "MODEL_DEPRECATED", file: "site/content/ai.md", line: 14, column: 40,
  message: "`gpt-4o-mini` is a deprecated openai model in KNOWN_MODELS.",
  fix: "replace with `gpt-6-luna` (src/ai/models.ts lists current IDs).", ...o,
});
function gate(id: GateId, out: DocsFinding[] | ((ctx: DocsSyncContext) => DocsFinding[]), defaultOn = true) {
  const calls: number[] = [];
  const g: Gate = { id, defaultOn, async run(ctx) { calls.push(1); return typeof out === "function" ? out(ctx) : out; } };
  return Object.assign(g, { calls });
}
function sink() {
  let text = "";
  return { write(s: string) { text += s; return true; }, get text() { return text; } };
}
async function run(argv: string[], registry: Gate[], files: Record<string, string> = {}, hold?: { ctx?: DocsSyncContext }) {
  const stdout = sink();
  const stderr = sink();
  const code = await main(argv, {
    stdout, stderr, registry,
    createContext: (_root, opts) => {
      const ctx = createMemoryContext({ files, ...(opts.now ? { now: opts.now } : {}), ...(opts.live !== undefined ? { live: opts.live } : {}) });
      if (hold) hold.ctx = ctx;
      return ctx;
    },
  });
  return { code, stdout: stdout.text, stderr: stderr.text };
}

describe("docs:check CLI", () => {
  it("exits 0 and prints a clean summary when no gate finds anything", async () => {
    const r = await run([], [gate("snippets", [])]);
    expect(r.code).toBe(0);
    expect(r.stdout).toMatch(/^docs:check — 0 errors, 0 warnings, 0 notices \(1 gate, \d+\.\ds\)\n/);
    expect(r.stdout).toContain("All docs are in sync.");
  });

  it("exits 1 on an error and prints an actionable block", async () => {
    const r = await run([], [gate("model-ids", [finding()])]);
    expect(r.code).toBe(1);
    expect(r.stdout).toContain(
      "error  [model-ids] site/content/ai.md:14:40 MODEL_DEPRECATED\n" +
        "  `gpt-4o-mini` is a deprecated openai model in KNOWN_MODELS.\n" +
        "  Fix: replace with `gpt-6-luna` (src/ai/models.ts lists current IDs).\n",
    );
  });

  it("exits 0 with warnings only", async () => {
    const r = await run([], [gate("site-live", [finding({ gate: "site-live", severity: "warning", code: "SITE_UNREACHABLE" })], true)]);
    expect(r.code).toBe(0);
    expect(r.stdout).toContain("warning [site-live]");
  });

  it.each([
    [["--bogus"], /Usage:/],
    [["--gate", "nope"], /unknown gate "nope"/],
    [["--format", "xml"], /--format must be text or github/],
    [["--now", "2026-02-30"], /--now must be a valid YYYY-MM-DD date/],
  ])("exits 2 on usage errors %j", async (argv, message) => {
    const r = await run(argv as string[], [gate("snippets", [])]);
    expect(r.code).toBe(2);
    expect(r.stderr).toMatch(message);
  });

  it("exits 2 when the context reports a config failure", async () => {
    const stderr = sink();
    const code = await main([], {
      stdout: sink(), stderr, registry: [gate("snippets", [])],
      createContext: () => { throw new DocsConfigError("dist/ is missing (./dist/index.d.ts not found). Run `npm run build` first."); },
    });
    expect(code).toBe(2);
    expect(stderr.text).toContain("Run `npm run build` first.");
  });

  it("exits 2 with the real repo context when dist/ is missing", async () => {
    const dir = mkdtempSync(join(tmpdir(), "docs-check-"));
    try {
      writeFileSync(join(dir, "package.json"), JSON.stringify({ exports: { ".": { types: "./dist/index.d.ts", import: "./dist/index.js" } } }));
      const stderr = sink();
      expect(await main([], { cwd: dir, stdout: sink(), stderr })).toBe(2);
      expect(stderr.text).toContain("Run `npm run build` first.");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("prints only a DocsCheckReport with --json", async () => {
    const r = await run(["--json"], [gate("model-ids", [finding({ file: "z.md" }), finding({ file: "a.md", line: 2 })])]);
    expect(r.code).toBe(1);
    const report = JSON.parse(r.stdout) as DocsCheckReport;
    expect(report).toMatchObject({ version: 1, ok: false, summary: { errors: 2, warnings: 0, notices: 0 } });
    expect(report.gates).toEqual([{ id: "model-ids", ms: expect.any(Number), errors: 2, warnings: 0, notices: 0 }]);
    expect(report.findings.map((x) => x.file)).toEqual(["a.md", "z.md"]);
    expect(report.fingerprint).toMatch(/^[0-9a-f]{64}$/);
    expect(typeof report.startedAt).toBe("string");
  });

  it("prints GitHub annotations with --format github", async () => {
    const r = await run(["--format", "github"], [gate("model-ids", [finding()])]);
    expect(r.stdout).toContain(
      "::error file=site/content/ai.md,line=14,col=40,title=MODEL_DEPRECATED::`gpt-4o-mini` is a deprecated openai model in KNOWN_MODELS. Fix: replace with `gpt-6-luna` (src/ai/models.ts lists current IDs).\n",
    );
    expect(r.stdout).toContain("docs:check — 1 error, 0 warnings, 0 notices");
  });

  it("runs only --gate selections, skips defaultOn:false gates, and --live adds site-live", async () => {
    const a = gate("snippets", []);
    const b = gate("claims", []);
    const live = gate("site-live", [], false);
    await run(["--gate", "claims"], [a, b, live]);
    expect([a.calls.length, b.calls.length, live.calls.length]).toEqual([0, 1, 0]);
    await run([], [a, b, live]);
    expect([a.calls.length, b.calls.length, live.calls.length]).toEqual([1, 2, 0]);
    await run(["--live"], [a, b, live]);
    expect(live.calls.length).toBe(1);
  });

  it("pins the clock with --now", async () => {
    const g = gate("model-ids", (ctx) => [finding({ message: ctx.now.toISOString() })]);
    const r = await run(["--json", "--now", "2027-01-22"], [g]);
    expect((JSON.parse(r.stdout) as DocsCheckReport).findings[0]!.message).toBe("2027-01-22T00:00:00.000Z");
  });

  it.each([
    [false, 0, "warning"],
    [true, 1, "error"],
  ] as const)("passes live=%s to model checks and returns exit code %i", async (live, expectedCode, severity) => {
    const modelGate = gate("model-ids", (ctx) => [
      finding({
        code: "KNOWN_MODELS_STALE",
        severity: ctx.live === true ? "error" : "warning",
        subject: "anthropic/claude-opus-4-5",
      }),
    ]);
    const liveGate = gate("site-live", [], false);
    const args = ["--json", "--now", "2027-01-22"];

    if (live) args.push("--live");

    const result = await run(args, [modelGate, liveGate]);
    const report = JSON.parse(result.stdout) as DocsCheckReport;

    expect(result.code).toBe(expectedCode);
    expect(report.ok).toBe(!live);
    expect(report.findings[0]).toMatchObject({
      code: "KNOWN_MODELS_STALE",
      severity,
    });
    expect(liveGate.calls).toHaveLength(live ? 1 : 0);
  });

  it("keeps the fingerprint stable when only line numbers move", async () => {
    const one = JSON.parse((await run(["--json"], [gate("model-ids", [finding({ line: 14 })])])).stdout) as DocsCheckReport;
    const two = JSON.parse((await run(["--json"], [gate("model-ids", [finding({ line: 90, column: 1 })])])).stdout) as DocsCheckReport;
    expect(two.fingerprint).toBe(one.fingerprint);
  });

  it("aggregates type-only notices per Entry Point unless --verbose", async () => {
    const notices = ["A", "B", "C"].map((name) =>
      finding({ gate: "exports-documented", severity: "notice", code: "EXPORT_TYPE_UNDOCUMENTED", file: "src/ai/index.ts", line: 1, column: undefined, message: `Type \`${name}\` (@pelen/kit/ai) is not documented yet.`, subject: "@pelen/kit/ai" }),
    );
    const terse = await run([], [gate("exports-documented", notices)]);
    expect(terse.code).toBe(0);
    expect(terse.stdout).toContain("notice [exports-documented] 3 type-only exports undocumented in @pelen/kit/ai; run with --verbose to list");
    expect(terse.stdout).not.toContain("Type `A`");
    const verbose = await run(["--verbose"], [gate("exports-documented", notices)]);
    expect(verbose.stdout).toContain("Type `A` (@pelen/kit/ai) is not documented yet.");
  });

  it("--prune-baseline removes stale entries, rewrites the file and ignores them for the exit code", async () => {
    const baselinePath = "scripts/lib/docs-sync/baseline.json";
    const files = { [baselinePath]: JSON.stringify({ version: 1, "exports-documented": { "@pelen/kit/ai": ["bar", "foo"] }, "ui-components": [] }) };
    const hold: { ctx?: DocsSyncContext } = {};
    const stale = finding({ gate: "exports-documented", code: "BASELINE_STALE", file: baselinePath, subject: "exports-documented:@pelen/kit/ai:foo" });
    const r = await run(["--prune-baseline"], [gate("exports-documented", [stale])], files, hold);
    expect(r.code).toBe(0);
    expect(r.stderr).toContain("pruned 1 stale baseline entry");
    expect(hold.ctx!.fs.read(baselinePath)).toBe(
      `${JSON.stringify({ version: 1, "exports-documented": { "@pelen/kit/ai": ["bar"] }, "ui-components": [] }, null, 2)}\n`,
    );
  });

  it("runs main when invoked through a symlinked script path", () => {
    const dir = mkdtempSync(join(tmpdir(), "docs-check-link-"));
    try {
      const link = join(dir, "docs-check.mjs");
      symlinkSync(fileURLToPath(new URL("../../scripts/docs-check.mjs", import.meta.url)), link);
      // Match the docs:check command. Deno resolves imports relative to the symlink directory.
      const r = spawnSync("node", [link, "--bogus"], { encoding: "utf8" });
      expect(r.status, r.stderr).toBe(2);
      expect(r.stderr).toContain("docs:check:");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
