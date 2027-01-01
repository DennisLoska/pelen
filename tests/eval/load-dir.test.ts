import { createHash } from "node:crypto";
import { mkdir, mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { loadDatasetDir, loadScorerDir } from "../../src/eval/fs/index.js";
import { createDefaultScorerRegistry, createEvalEngine } from "../../src/eval/server/index.js";

const scorer = (reason: string) => `export default ({ spec }) => ({
  scorerId: spec.id, scorerName: spec.name, kind: spec.kind, score: 1, passed: true,
  hardFail: false, reason: ${JSON.stringify(reason)}, latencyMs: 0,
});
`;

let base: string;
let dir: string;
beforeEach(async () => {
  base = await mkdtemp(join(tmpdir(), "pelen-load-dir-"));
  dir = join(base, "modules");
  await mkdir(dir);
});
afterEach(() => rm(base, { recursive: true, force: true }));
const put = (name: string, content: string | Uint8Array) => writeFile(join(dir, name), content);
const load = (exposeSource = true) => loadScorerDir({ dir, exposeSource });

describe("loadScorerDir", () => {
  it("returns the exact file content and hash", async () => {
    // A byte order mark, CRLF, a tab and non-ASCII text are what a careless decoder would change.
    const text = `\uFEFF// Prüfung ✓\r\n\t\r\n${scorer("exact")}`;
    await put("exact.mjs", text);
    const { scorers, sources } = await load();
    expect(Object.keys(scorers)).toEqual(["exact"]);
    expect(sources).toEqual([{
      key: "exact", filename: "exact.mjs", language: "js", code: text, origin: "app",
      sha256: createHash("sha256").update(Buffer.from(text)).digest("hex"),
    }]);
    expect(JSON.stringify(sources)).not.toContain(base);
  });

  it("serves the loaded code through the engine and runs it", async () => {
    await put("mine.ts", scorer("from disk"));
    const { scorers, sources } = await loadScorerDir({ dir: pathToFileURL(`${dir}/`), exposeSource: true });
    const engine = createEvalEngine({ scorerRegistry: createDefaultScorerRegistry({ customScorers: scorers, sources }) });
    expect((await engine.getScorerSource("mine")).code).toBe(scorer("from disk"));
    const { result } = await engine.previewScorer({
      scorer: { id: "mine", name: "Mine", kind: "custom", weight: 1, threshold: 1, hardFail: false, enabled: true, config: {} },
      caseDraft: { input: { prompt: "p" } },
      output: { text: "", latencyMs: 0 },
    });
    expect(result.reason).toBe("from disk");
  });

  it("runs the changed code when a file changes between two loads", async () => {
    await put("edit.mjs", scorer("before"));
    const first = (await load()).scorers.edit!;
    await put("edit.mjs", scorer("after"));
    const second = await load();
    const ctx = { spec: { id: "s", name: "S", kind: "custom" } } as never;
    expect((await first(ctx)).reason).toBe("before");
    expect((await second.scorers.edit!(ctx)).reason).toBe("after");
    expect(second.sources[0]?.code).toBe(scorer("after"));
  });

  it("hides the code unless the host exposes it", async () => {
    await put("mine.mjs", scorer("x"));
    const { scorers, sources } = await load(false);
    expect(Object.keys(scorers)).toEqual(["mine"]);
    expect(sources).toEqual([]);
  });

  it("skips private helpers, folders and other file types", async () => {
    await mkdir(join(dir, "_shared"));
    await mkdir(join(dir, "nested"));
    await writeFile(join(dir, "_shared", "help.mjs"), "export const reason = 'shared';\n");
    await writeFile(join(dir, "nested", "deep.mjs"), scorer("x"));
    for (const name of ["_draft.mjs", ".hidden.mjs", "types.d.ts", "types.d.mts", "README.md", "data.json"]) await put(name, "not code");
    await put("b.mjs", `import { reason } from "./_shared/help.mjs";\n${scorer("x")}export { reason };\n`);
    await put("a.mjs", scorer("x"));
    const { scorers, sources } = await load();
    expect(Object.keys(scorers)).toEqual(["a", "b"]);
    expect(sources.map((source) => source.filename)).toEqual(["a.mjs", "b.mjs"]);
  });

  it.skipIf(process.platform === "win32")("rejects symlinks, also to a file inside the directory", async () => {
    await writeFile(join(base, "outside.mjs"), scorer("x"));
    await symlink(join(base, "outside.mjs"), join(dir, "linked.mjs"));
    await expect(load()).rejects.toMatchObject({ code: "bad_request", message: expect.stringContaining("linked.mjs") });
    await rm(join(dir, "linked.mjs"));
    await put("real.mjs", scorer("x"));
    await symlink(join(dir, "real.mjs"), join(dir, "alias.mjs"));
    await expect(load()).rejects.toMatchObject({ code: "bad_request" });
    await rm(join(dir, "alias.mjs"));
    await symlink(base, join(dir, "folder"));
    await expect(load()).rejects.toMatchObject({ code: "bad_request" });
  });

  it("accepts 128 KiB and rejects one byte more", async () => {
    const code = scorer("big");
    await put("big.mjs", code + "/".repeat(131_072 - code.length));
    expect((await load()).sources[0]?.code).toHaveLength(131_072);
    await put("big.mjs", code + "/".repeat(131_073 - code.length));
    await expect(load()).rejects.toMatchObject({ code: "payload_too_large", status: 413 });
  });

  it.each([
    ["an OpenAI key", `sk-${"a1".repeat(10)}`],
    ["an Anthropic key", `sk-ant-${"a1".repeat(10)}`],
    ["a Google key", `AIza${"a1".repeat(12)}`],
    ["a GitHub token", `ghp_${"a1".repeat(12)}`],
    ["a private key", `-----BEGIN ${"RSA"} PRIVATE KEY-----`],
  ])("rejects %s without repeating it", async (_label, secret) => {
    await put("leak.mjs", `const key = "${secret}";\n${scorer("x")}`);
    const error = (await load().catch((err: unknown) => err)) as Error;
    expect(error).toMatchObject({ code: "bad_request", message: expect.stringContaining("leak.mjs") });
    expect(error.message).not.toContain(secret);
  });

  it.each([
    ["a default export that is no function", "bad.mjs", "export default {};\n", "bad_request"],
    ["a missing default export", "bad.mjs", "export const x = 1;\n", "bad_request"],
    ["a module that throws", "bad.mjs", "throw new Error('boom');\n", "internal"],
    ["a name that is no key", "my scorer.mjs", scorer("x"), "bad_request"],
    ["a test file", "mine.test.mjs", scorer("x"), "bad_request"],
  ])("rejects %s", async (_label, name, content, code) => {
    await put(name, content);
    await expect(load()).rejects.toMatchObject({ code, message: expect.stringContaining(name) });
  });

  it("rejects invalid UTF-8 and two files with one key", async () => {
    await put("bytes.mjs", Uint8Array.from([0x2f, 0x2f, 0xff, 0xfe]));
    await expect(load()).rejects.toMatchObject({ code: "bad_request", message: expect.stringContaining("UTF-8") });
    await rm(join(dir, "bytes.mjs"));
    await put("same.mjs", scorer("x"));
    await put("same.js", scorer("x"));
    await expect(load()).rejects.toMatchObject({ code: "bad_request", message: expect.stringContaining("same") });
  });

  it("rejects a missing directory", async () => {
    await expect(loadScorerDir({ dir: join(base, "nowhere"), exposeSource: true })).rejects.toMatchObject({ code: "ENOENT" });
  });
});

describe("loadDatasetDir", () => {
  it("returns validated seeds sorted by key", async () => {
    await put("b.mjs", `export default { name: " B ", targetId: "t", scorerIds: ["latency"], cases: [{ input: { prompt: "p" }, extra: 1 }] };\n`);
    await put("a.mjs", `export default { name: "A", targetId: "t", cases: [] };\n`);
    expect(await loadDatasetDir({ dir })).toEqual([
      { key: "a", name: "A", targetId: "t", cases: [] },
      { key: "b", name: "B", targetId: "t", scorerIds: ["latency"], cases: [{ input: { prompt: "p" } }] },
    ]);
  });

  it.each([
    ["nothing", "export const x = 1;"],
    ["no target", `export default { name: "A", cases: [] };`],
    ["no cases", `export default { name: "A", targetId: "t" };`],
    ["a bad case", `export default { name: "A", targetId: "t", cases: [{ input: 1 }] };`],
  ])("names the file that defines %s", async (_label, content) => {
    await put("broken.mjs", content);
    await expect(loadDatasetDir({ dir })).rejects.toMatchObject({ code: "bad_request", message: expect.stringContaining("broken.mjs") });
  });

  it.skipIf(process.platform === "win32")("rejects symlinks", async () => {
    await writeFile(join(base, "out.mjs"), "export default {};");
    await symlink(join(base, "out.mjs"), join(dir, "linked.mjs"));
    await expect(loadDatasetDir({ dir })).rejects.toMatchObject({ code: "bad_request" });
  });
});
