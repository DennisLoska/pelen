# Pelenloth Demo Live Verification Baseline Implementation Plan

> **For agentic workers:** REQUIRED SKILL: invoke the dispatch skill via the skill tool to implement this plan task-by-task. Execution is subagent-driven only: never execute inline. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Replace `demo/` with the Node-first Pelenloth app as the unpublished, zero-test Live Verification Baseline, and enforce guardrails G1–G7 and V1–V2 so `demo/` never ships to npm and no API key reaches git, a browser bundle, Verification Evidence or the tarball.

**Auto-approved:** auto-approve: true

**Architecture:** One zero-dependency module, `scripts/guardrails.mjs`, owns every policy check as a pure exported function plus a thin CLI. `scripts/verify-package.mjs` imports its path and tarball-content helpers (V1/V2) instead of defining its own. `demo/` is a private standalone consumer of `@pelen/kit` (`file:..`): a Hono server over a dual `node:sqlite` / `bun:sqlite` adapter, plus a browser-only SolidJS client, tied to the tarball check by the Demo Sentinel constant. Root tests exercise the guardrails on temp fixtures (Task 1) and against the live repo (Task 4); `demo/` itself contains no tests.

**Tech Stack:** Node >= 22.13 (`node:sqlite`, type stripping), Bun (`bun:sqlite`), Hono 4, `@hono/node-server`, `@hono/vite-dev-server`, tRPC v11, Zod v4, SolidJS, Tailwind v4, Vite, Vitest (root only), ESLint flat config, GitHub Actions.

**Glossary terms used (must match `GLOSSARY.md`):** Live Verification Baseline, Live Verification, Verification Evidence, Demo Sentinel, Canary Key, Offline Mode, Live Mode.

**Seams preserved:**
- `demo/` imports `@pelen/kit` only through public subpath specifiers.
- `demo/package.json` keeps `"name": "pelen-demo"`, `"private": true`, `"type": "module"`, `"@pelen/kit": "file:.."`.
- `demo/package-lock.json` stays the npm lockfile that `scripts/sync-version.mjs` syncs.
- The six Pelen SQLite persistence seams stay in `demo/server/db/pelen-stores.ts`.
- `src/` never imports `demo/`.

**Task kinds:**

| Task | Kind | Tests |
| --- | --- | --- |
| 1 | TDD (root) | `tests/scripts/guardrails.test.ts`, fixtures only |
| 2 | Mechanical port | none — no tests in `demo/` |
| 3 | Mechanical port | none — no tests in `demo/` |
| 4 | TDD (root) | `tests/workflows.test.ts`, `tests/dogfood.test.ts`, live-repo block in `tests/scripts/guardrails.test.ts` |
| 5 | Docs | none |

**Ordering invariant:** Task 1's tests use only temp fixtures plus facts already true at Task 1's commit, so they pass immediately. The repo-wide `runStaticGuardrails(repoRoot)` assertion and the `guard` / `prepack` scripts land in Task 4, after Task 2 deletes `demo/tests/` and Task 3 wires the sentinel into `demo/src/main.tsx`. Adding `prepack` earlier would break `npm pack` on the old demo.

**Rules for all tasks:**
- Stage explicit paths only; never `git add -A` or `git add .`.
- Delete tracked files with `git rm`, not `rm -r`.
- Never weaken a guardrail pattern to make a check pass; fix the offending content.
- Never print a matched secret value in any message, log or commit.

---

## Task 1 (TDD): Guardrails engine, tarball V1/V2, root policy tests

**Seat hint:** `tester` (red), then `implementer-deep` (security-critical patterns and a tar reader).

**Files:**
- Create: `scripts/guardrails.mjs`
- Create: `tests/scripts/guardrails.test.ts`
- Create: `demo/shared/sentinel.ts` (the only `demo/` file this task touches)
- Modify: `scripts/verify-package.mjs` (lines 106–115, 457–472, 2570–2573)
- Modify: `.gitignore`

### Interface of `scripts/guardrails.mjs`

A violation is `{ rule: "G1".."G7" | "V2", file: string, message: string }`. Messages name the shape or variable, never the matched value.

| Export | Signature | Rule |
| --- | --- | --- |
| `KEY_SHAPES` | `{ name: string; pattern: RegExp }[]` | shared |
| `PACKAGE_FORBIDDEN_PREFIXES` | `string[]` | V1 |
| `listRepoFiles` | `(repoRoot) => { tracked: string[] \| null; candidates: string[] }` | helper |
| `checkTrackedSecrets` | `(trackedFiles: string[]) => Violation[]` | G1 |
| `checkEnvExamples` | `(repoRoot, files: string[]) => Violation[]` | G2 |
| `checkDemoZeroTests` | `(repoRoot) => Violation[]` | G3 |
| `checkNpmExclusion` | `(repoRoot) => Violation[]` | G4 |
| `checkSourceSecrets` | `(repoRoot, files: string[]) => Violation[]` | G5 |
| `checkClientExposure` | `(repoRoot, files: string[]) => Violation[]` | G6 |
| `checkBundle` | `(bundleDir, { canaries?, env? }) => Violation[]` | G7 |
| `runStaticGuardrails` | `(repoRoot?) => { ok, violations, skipped: string[] }` | G1–G6 |
| `runBundleGuardrails` | `(bundleDir, options?) => { ok, violations }` | G7 |
| `isForbiddenPackagePath` | `(filePath) => boolean` | V1 |
| `readDemoSentinel` | `(repoRoot?) => string` (throws if absent or malformed) | V2 |
| `readTarballEntries` | `(tgz: Buffer) => { path: string; data: Buffer }[]` | V2 |
| `scanPackedEntries` | `(entries, { sentinel }) => Violation[]` | V2 |

CLI:
- `node scripts/guardrails.mjs` runs G1–G6.
- `node scripts/guardrails.mjs --require-bundle --bundle <dir> [--canary <value>]...` runs G7.
- Exit codes: `0` pass, `1` violations, `2` usage error.

### Steps

- [ ] **Step 1 (red): write `tests/scripts/guardrails.test.ts`.** Load the module through a variable specifier so `tsc` needs no declaration file for the `.mjs`. Build every fake key at runtime by concatenation so no key-shaped literal is ever committed.

```ts
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { gzipSync } from "node:zlib";
import { afterEach, describe, expect, it } from "vitest";

interface Violation { rule: string; file: string; message: string }
interface PackedEntry { path: string; data: Buffer }
interface BundleOptions { canaries?: string[]; env?: Record<string, string | undefined> }
interface GuardrailsModule {
  KEY_SHAPES: { name: string; pattern: RegExp }[];
  PACKAGE_FORBIDDEN_PREFIXES: string[];
  checkTrackedSecrets(trackedFiles: string[]): Violation[];
  checkEnvExamples(repoRoot: string, files: string[]): Violation[];
  checkDemoZeroTests(repoRoot: string): Violation[];
  checkNpmExclusion(repoRoot: string): Violation[];
  checkSourceSecrets(repoRoot: string, files: string[]): Violation[];
  checkClientExposure(repoRoot: string, files: string[]): Violation[];
  checkBundle(bundleDir: string, options?: BundleOptions): Violation[];
  runStaticGuardrails(repoRoot?: string): { ok: boolean; violations: Violation[]; skipped: string[] };
  runBundleGuardrails(bundleDir: string, options?: BundleOptions): { ok: boolean; violations: Violation[] };
  isForbiddenPackagePath(filePath: string): boolean;
  readDemoSentinel(repoRoot?: string): string;
  readTarballEntries(tgz: Buffer): PackedEntry[];
  scanPackedEntries(entries: PackedEntry[], options: { sentinel: string }): Violation[];
}

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const scriptPath = join(repoRoot, "scripts/guardrails.mjs");
const guardrails: GuardrailsModule = await import(pathToFileURL(scriptPath).href);

const body = "a1B2".repeat(6);
const fakeKeys: Record<string, string> = {
  anthropic: ["sk", "ant", body].join("-"),
  openai: ["sk", body].join("-"),
  google: `AIza${body}`,
  github: ["ghp", body].join("_"),
  githubPat: ["github", "pat", body].join("_"),
  privateKey: ["-----BEGIN", "RSA PRIVATE KEY-----"].join(" "),
};
const FIXTURE_SENTINEL = "fixture-demo-sentinel-0001";

const tempDirs: string[] = [];
afterEach(() => {
  for (const dir of tempDirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function makeTree(files: Record<string, string>): string {
  const root = mkdtempSync(join(tmpdir(), "pelen-guardrails-"));
  tempDirs.push(root);
  for (const [path, content] of Object.entries(files)) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), content);
  }
  return root;
}

const demoPackage = (extra: Record<string, unknown> = {}): string =>
  JSON.stringify({
    name: "pelen-demo",
    private: true,
    scripts: { dev: "vite", build: "vite build", typecheck: "tsc --noEmit" },
    dependencies: { hono: "^4.0.0" },
    ...extra,
  });

const cleanRepo = (overrides: Record<string, string> = {}): Record<string, string> => ({
  "package.json": JSON.stringify({ name: "@pelen/kit", files: ["dist", "skills", "README.md", "dist/**/*.js"] }),
  "demo/package.json": demoPackage(),
  "demo/.env.example": "ANTHROPIC_API_KEY=\nOPENAI_API_KEY=\nDEMO_HOST=127.0.0.1\n",
  "demo/shared/sentinel.ts": `export const DEMO_SENTINEL = "${FIXTURE_SENTINEL}";\n`,
  "demo/server/app.ts": 'import { DEMO_SENTINEL } from "../shared/sentinel.ts";\nexport const baseline = DEMO_SENTINEL;\n',
  "demo/src/main.tsx": 'import { DEMO_SENTINEL } from "../shared/sentinel.ts";\ndocument.documentElement.dataset.pelenDemo = DEMO_SENTINEL;\n',
  "demo/vite.config.ts": 'import { defineConfig } from "vite";\nexport default defineConfig({ plugins: [] });\n',
  ...overrides,
});

function tarball(files: Record<string, string | Buffer>): Buffer {
  const blocks: Buffer[] = [];
  for (const [path, content] of Object.entries(files)) {
    const data = Buffer.isBuffer(content) ? content : Buffer.from(content);
    const header = Buffer.alloc(512);
    header.write(`package/${path}`, 0, 100, "utf8");
    header.write("0000644\0", 100);
    header.write("0000000\0", 108);
    header.write("0000000\0", 116);
    header.write(`${data.length.toString(8).padStart(11, "0")}\0`, 124);
    header.write("00000000000\0", 136);
    header.write("        ", 148);
    header.write("0", 156);
    header.write("ustar\u000000", 257);
    let sum = 0;
    for (const byte of header) sum += byte;
    header.write(`${sum.toString(8).padStart(6, "0")}\0 `, 148);
    blocks.push(header, data, Buffer.alloc((512 - (data.length % 512)) % 512));
  }
  blocks.push(Buffer.alloc(1024));
  return gzipSync(Buffer.concat(blocks));
}

describe("G1 tracked secrets and runtime state", () => {
  it.each([
    ".env", "demo/.env", "demo/.env.local", "site/.env.production",
    "demo/data/pelenloth.db", "demo/app.sqlite", "demo/app.sqlite3",
    "x/app.db-wal", "x/app.db-shm", "x/app.db-journal",
    "auth.json", "demo/server/auth.json",
    "demo/data/.gitkeep", "demo/attachments/a.png", "demo/.verify/shot.png",
  ])("flags %s", (file) => {
    expect(guardrails.checkTrackedSecrets([file])).toEqual([expect.objectContaining({ rule: "G1", file })]);
  });

  it("allows example env files and ordinary sources", () => {
    expect(
      guardrails.checkTrackedSecrets([".env.example", "demo/.env.example", "demo/server/db/database.ts", "src/index.ts"]),
    ).toEqual([]);
  });
});

describe("G2 example env files", () => {
  it("flags secret-named variables that carry a value", () => {
    const root = makeTree({
      "demo/.env.example": "OPENAI_API_KEY=abc\nDEMO_HOST=127.0.0.1\nexport GITHUB_TOKEN='x'\n# SESSION_SECRET=commented\n",
      "site/env.example": "SESSION_SECRET=\nOPENCODE_AUTH_FILE=\"\"\n",
    });
    const violations = guardrails.checkEnvExamples(root, ["demo/.env.example", "site/env.example", "demo/README.md"]);
    expect(violations.map((entry) => entry.file)).toEqual(["demo/.env.example:1", "demo/.env.example:3"]);
    expect(violations.every((entry) => entry.rule === "G2")).toBe(true);
  });
});

describe("G3 zero tests in demo/", () => {
  it.each([
    "demo/tests/a.ts", "demo/src/__tests__/a.tsx", "demo/e2e/flow.ts",
    "demo/server/usage.test.ts", "demo/src/app.spec.tsx",
    "demo/vitest.config.ts", "demo/jest.config.js", "demo/playwright.config.ts",
  ])("flags %s", (file) => {
    const root = makeTree(cleanRepo({ [file]: "export {};\n" }));
    expect(guardrails.checkDemoZeroTests(root)).toEqual([expect.objectContaining({ rule: "G3", file })]);
  });

  it.each([
    { scripts: { test: "vitest run" } },
    { scripts: { "test:watch": "vitest" } },
    { devDependencies: { vitest: "^3.0.0" } },
    { devDependencies: { "@playwright/test": "^1.0.0" } },
    { devDependencies: { "@solidjs/testing-library": "^0.8.0" } },
    { dependencies: { "@testing-library/dom": "^10.0.0" } },
  ])("flags demo/package.json %j", (extra) => {
    const root = makeTree(cleanRepo({ "demo/package.json": demoPackage(extra) }));
    expect(guardrails.checkDemoZeroTests(root)).toEqual([
      expect.objectContaining({ rule: "G3", file: "demo/package.json" }),
    ]);
  });

  it("passes a clean demo and ignores node_modules and dist", () => {
    const root = makeTree(
      cleanRepo({ "demo/node_modules/vitest/x.test.js": "", "demo/dist/a.test.js": "" }),
    );
    expect(guardrails.checkDemoZeroTests(root)).toEqual([]);
  });
});

describe("G4 npm publish exclusion", () => {
  const withFiles = (files: unknown): Record<string, string> =>
    cleanRepo({ "package.json": JSON.stringify({ name: "@pelen/kit", files }) });

  it.each([["demo"], ["demo/dist"], ["./site/"], ["."], ["*"], ["**/*.js"], [".env"]])(
    "flags files entry %s",
    (entry) => {
      const violations = guardrails.checkNpmExclusion(makeTree(withFiles(["dist", entry])));
      expect(violations).toEqual([expect.objectContaining({ rule: "G4", file: "package.json" })]);
    },
  );

  it("flags a missing files allowlist", () => {
    const root = makeTree(cleanRepo({ "package.json": JSON.stringify({ name: "@pelen/kit" }) }));
    expect(guardrails.checkNpmExclusion(root)).toEqual([expect.objectContaining({ rule: "G4", file: "package.json" })]);
  });

  it.each([{ private: false }, { publishConfig: { access: "public" } }, { bin: { demo: "x.js" } }])(
    "flags demo/package.json %j",
    (extra) => {
      const root = makeTree(cleanRepo({ "demo/package.json": demoPackage(extra) }));
      expect(guardrails.checkNpmExclusion(root)).toEqual([
        expect.objectContaining({ rule: "G4", file: "demo/package.json" }),
      ]);
    },
  );

  it("flags a missing sentinel and unwired entry points", () => {
    const noSentinel = makeTree(cleanRepo({ "demo/shared/sentinel.ts": "export const OTHER = 1;\n" }));
    expect(guardrails.checkNpmExclusion(noSentinel)).toEqual([
      expect.objectContaining({ rule: "G4", file: "demo/shared/sentinel.ts" }),
    ]);
    const unwired = makeTree(cleanRepo({ "demo/src/main.tsx": "export {};\n" }));
    expect(guardrails.checkNpmExclusion(unwired)).toEqual([
      expect.objectContaining({ rule: "G4", file: "demo/src/main.tsx" }),
    ]);
  });

  it("passes the clean fixture, including scoped dist globs", () => {
    expect(guardrails.checkNpmExclusion(makeTree(cleanRepo()))).toEqual([]);
  });
});

describe("G5 key shapes in demo/ and site/", () => {
  it.each(Object.keys(fakeKeys))("flags a %s shaped value without echoing it", (name) => {
    const root = makeTree({ "demo/server/x.ts": `const value = "${fakeKeys[name]}";\n` });
    const violations = guardrails.checkSourceSecrets(root, ["demo/server/x.ts"]);
    expect(violations).toEqual([expect.objectContaining({ rule: "G5", file: "demo/server/x.ts" })]);
    expect(JSON.stringify(violations)).not.toContain(fakeKeys[name]);
  });

  it("ignores hyphenated words, redactor regex sources and files outside demo/ and site/", () => {
    const root = makeTree({
      "demo/prompts/a.md": "See task-breakdown-prompt-template-v1 and risk-assessment-summary-table.\n",
      "demo/server/security/redact.ts": "const shapes = [/sk-ant-[A-Za-z0-9_-]{16,}/g, /-----BEGIN [A-Z ]*PRIVATE KEY-----/g];\n",
      "tests/x.ts": `const value = "${fakeKeys.openai}";\n`,
    });
    expect(
      guardrails.checkSourceSecrets(root, ["demo/prompts/a.md", "demo/server/security/redact.ts", "tests/x.ts"]),
    ).toEqual([]);
  });
});

describe("G6 client exposure", () => {
  it.each([
    ["demo/.env.example", "VITE_OPENAI_API_KEY=\n"],
    ["site/src/x.ts", "export const token = import.meta.env.VITE_AUTH_TOKEN;\n"],
    ["demo/vite.config.ts", "export default { define: { __KEY__: '1' } };\n"],
    ["site/vite.config.ts", 'export default { envPrefix: "PUBLIC_" };\n'],
  ])("flags %s", (file, content) => {
    const root = makeTree({ [file]: content });
    expect(guardrails.checkClientExposure(root, [file])).toEqual([expect.objectContaining({ rule: "G6", file })]);
  });

  it("allows non-secret VITE_ names and defineConfig", () => {
    const root = makeTree(cleanRepo({ "site/src/x.ts": "export const title = import.meta.env.VITE_PUBLIC_TITLE;\n" }));
    expect(guardrails.checkClientExposure(root, ["demo/vite.config.ts", "site/src/x.ts"])).toEqual([]);
  });
});

describe("G7 built bundle", () => {
  const bundle = (content: string): string => makeTree({ "index.html": "<html></html>", "assets/index.js": content });

  it("passes a clean bundle", () => {
    expect(guardrails.checkBundle(bundle("console.log('task-breakdown-prompt-template-v1');"), { env: {} })).toEqual([]);
  });

  it.each([
    ["a key shape", fakeKeys.anthropic, {}],
    ["the canary variable name", "PELEN_CANARY_SECRET", {}],
    ["a pelen-canary marker", ["pelen", "canary", "anything"].join("-"), {}],
    ["an explicit canary", "custom-canary-value-0001", { canaries: ["custom-canary-value-0001"] }],
    ["a secret-named env value", "local-secret-value-123", { env: { OPENAI_API_KEY: "local-secret-value-123" } }],
    ["node:sqlite", 'import("node:sqlite")', {}],
    ["bun:sqlite", 'import("bun:sqlite")', {}],
  ])("flags %s", (_label, content, options) => {
    const violations = guardrails.checkBundle(bundle(`const leaked = "${content}";`), { env: {}, ...options });
    expect(violations.length).toBeGreaterThan(0);
    expect(violations.every((entry) => entry.rule === "G7")).toBe(true);
  });

  it("ignores short or non-secret-named env values", () => {
    const dir = bundle('const text = "short-value and Pelenloth Dev";');
    expect(
      guardrails.checkBundle(dir, { env: { API_KEY: "short-value", GIT_AUTHOR_NAME: "Pelenloth Dev", HOME_TITLE: "short-value and Pelenloth Dev" } }),
    ).toEqual([]);
  });

  it("fails on a missing or empty bundle directory", () => {
    const empty = makeTree({});
    expect(guardrails.runBundleGuardrails(empty).ok).toBe(false);
    expect(guardrails.runBundleGuardrails(join(empty, "missing")).ok).toBe(false);
  });
});

describe("runStaticGuardrails on fixtures", () => {
  it("passes a clean checkout-less tree and reports G1 as skipped", () => {
    const result = guardrails.runStaticGuardrails(makeTree(cleanRepo()));
    expect(result.violations).toEqual([]);
    expect(result.ok).toBe(true);
    expect(result.skipped).toEqual(["G1"]);
  });

  it("aggregates violations across rules", () => {
    const root = makeTree(
      cleanRepo({ "demo/server/usage.test.ts": "", "demo/server/x.ts": `const value = "${fakeKeys.google}";\n` }),
    );
    const rules = guardrails.runStaticGuardrails(root).violations.map((entry) => entry.rule);
    expect(rules).toEqual(expect.arrayContaining(["G3", "G5"]));
  });
});

describe("CLI", () => {
  const run = (args: string[]) => spawnSync("node", [scriptPath, ...args], { encoding: "utf8" });

  it("exits 0 for a clean bundle and 1 for a leaking one without echoing the secret", () => {
    const clean = makeTree({ "index.js": "export {};" });
    const dirty = makeTree({ "index.js": `const leaked = "${fakeKeys.openai}";` });
    expect(run(["--require-bundle", "--bundle", clean]).status).toBe(0);
    const failed = run(["--require-bundle", "--bundle", dirty]);
    expect(failed.status).toBe(1);
    expect(failed.stderr).toContain("G7");
    expect(failed.stdout + failed.stderr).not.toContain(fakeKeys.openai);
  });

  it("exits 2 on usage errors", () => {
    expect(run(["--require-bundle"]).status).toBe(2);
    expect(run(["--nope"]).status).toBe(2);
  });
});

describe("V1 forbidden package paths", () => {
  it.each([
    "demo/package.json", "demo/server/app.ts", "site/index.html", "src/index.ts", "tests/a.test.ts",
    "dist/data/app.db", "dist/x.sqlite", "dist/x.sqlite3", "dist/x.db-wal", "dist/x.db-shm", "dist/x.db-journal",
    ".env", "dist/.env.local", "dist/auth.json", "pelen-kit-1.0.0.tgz", "dist/a.test.js", "dist\\a.spec.mjs",
  ])("forbids %s", (file) => {
    expect(guardrails.isForbiddenPackagePath(file)).toBe(true);
  });

  it.each(["dist/index.js", "dist/demo/index.js", "README.md", "package.json", "skills/pelen/SKILL.md"])(
    "allows %s",
    (file) => {
      expect(guardrails.isForbiddenPackagePath(file)).toBe(false);
    },
  );

  it("lists demo/ and site/ as forbidden prefixes", () => {
    expect(guardrails.PACKAGE_FORBIDDEN_PREFIXES).toEqual(expect.arrayContaining(["demo/", "site/", "src/", "tests/"]));
  });
});

describe("V2 tarball content scan", () => {
  it("reads entries and strips the package/ prefix", () => {
    const entries = guardrails.readTarballEntries(tarball({ "dist/index.js": "export {};", "README.md": "# kit" }));
    expect(entries.map((entry) => entry.path)).toEqual(["dist/index.js", "README.md"]);
    expect(entries[0]?.data.toString("utf8")).toBe("export {};");
  });

  it("flags the Demo Sentinel and key shapes, and skips binary entries", () => {
    const entries = guardrails.readTarballEntries(
      tarball({
        "dist/index.js": `export const leaked = "${FIXTURE_SENTINEL}";`,
        "README.md": `token ${fakeKeys.github}`,
        "dist/logo.bin": Buffer.concat([Buffer.from([0, 1, 2]), Buffer.from(FIXTURE_SENTINEL)]),
        "dist/clean.js": "export const ok = true;",
      }),
    );
    const violations = guardrails.scanPackedEntries(entries, { sentinel: FIXTURE_SENTINEL });
    expect(violations.map((entry) => `${entry.rule} ${entry.file}`)).toEqual(["V2 dist/index.js", "V2 README.md"]);
    expect(JSON.stringify(violations)).not.toContain(fakeKeys.github);
  });

  it("reads the real Demo Sentinel and finds verify-package wired to the shared helpers", () => {
    expect(guardrails.readDemoSentinel(repoRoot)).toMatch(/^pelen-demo-sentinel-[0-9a-f]{12}$/);
    const verifyPackage = readFileSync(join(repoRoot, "scripts/verify-package.mjs"), "utf8");
    expect(verifyPackage).toContain('from "./guardrails.mjs"');
    expect(verifyPackage).toContain("packedPaths.filter(isForbiddenPackagePath)");
    expect(verifyPackage).toContain("scanPackedEntries(");
    expect(verifyPackage).not.toContain("function isForbiddenPath(");
    expect(verifyPackage).not.toContain("const FORBIDDEN_PREFIXES");
  });
});
```

If the root test tsconfig rejects top-level `await`, move the import into `beforeAll` with `let guardrails: GuardrailsModule;`.

- [ ] **Step 2: confirm red.** Run `npx vitest run --project node tests/scripts/guardrails.test.ts`. Expected: the file fails to load with `ERR_MODULE_NOT_FOUND` for `scripts/guardrails.mjs`.

- [ ] **Step 3: create `demo/shared/sentinel.ts`.**

```ts
// Demo Sentinel: tarball leak tripwire. scripts/verify-package.mjs fails if this literal appears in the npm tarball.
export const DEMO_SENTINEL = "pelen-demo-sentinel-7c1f0e5a9b3d";
```

Never write this literal into `README.md`, `AGENTS.md`, `skills/`, `src/` or `templates/`.

- [ ] **Step 4: create `scripts/guardrails.mjs`.** It may reference only the globals `console` and `process`, because that is all the existing ESLint block for `scripts/**/*.mjs` grants.

```js
#!/usr/bin/env node
// Secret-leak and publish-exclusion guardrails: G1-G6 (static), G7 (bundle), V1/V2 helpers (tarball).
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, readdirSync, realpathSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { gunzipSync } from "node:zlib";

const defaultRepoRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");

// The left boundary keeps words such as "task-breakdown-..." or "mask-..." from matching "sk-...".
const BOUNDARY = "(?<![A-Za-z0-9_-])";
export const KEY_SHAPES = [
  { name: "Anthropic API key", pattern: new RegExp(`${BOUNDARY}sk-ant-[A-Za-z0-9_-]{16,}`) },
  { name: "sk- API key", pattern: new RegExp(`${BOUNDARY}sk-[A-Za-z0-9_-]{16,}`) },
  { name: "Google API key", pattern: new RegExp(`${BOUNDARY}AIza[0-9A-Za-z_-]{20,}`) },
  { name: "GitHub token", pattern: new RegExp(`${BOUNDARY}ghp_[A-Za-z0-9]{20,}`) },
  { name: "GitHub fine-grained token", pattern: new RegExp(`${BOUNDARY}github_pat_[A-Za-z0-9_]{20,}`) },
  { name: "private key block", pattern: /-----BEGIN [A-Z ]*PRIVATE KEY-----/ },
];

export const PACKAGE_FORBIDDEN_PREFIXES = [
  "src/", "tests/", "docs/", "scripts/", "templates/", "coverage/", ".github/", ".git/", "demo/", "site/",
];

const SECRET_NAME = /(?:KEY|TOKEN|SECRET|PASSWORD|CREDENTIAL|AUTH(?!OR))/i;
const VITE_SECRET_NAME = /VITE_[A-Z0-9_]*(?:KEY|TOKEN|SECRET|PASSWORD)/;
const DATABASE_FILE = /(?:\.db|\.sqlite[^/]*|-wal|-shm|-journal)$/;
const RUNTIME_STATE_PREFIXES = ["demo/data/", "demo/attachments/", "demo/.verify/"];
const WALK_SKIP = new Set(["node_modules", "dist", "generated", "data", "attachments", ".verify", ".git"]);
const TEST_DIRECTORIES = new Set(["tests", "__tests__", "e2e"]);
const TEST_FILE = /\.(?:test|spec)\.[^/]+$/;
const TEST_CONFIG = /^(?:vitest|jest|playwright)\.config\.[^/]+$/;
const TEST_SCRIPT = /^(?:pre|post)?test/;
const TEST_DEPENDENCY =
  /^(?:vitest|jest|mocha|ava|uvu|tap|cypress|playwright|jsdom|happy-dom)$|^@(?:vitest|jest|playwright)\/|testing-library/;
const VITE_CONFIG = /^(?:demo|site)\/vite\.config\.[cm]?[jt]s$/;
const DEPENDENCY_FIELDS = ["dependencies", "devDependencies", "optionalDependencies", "peerDependencies"];

const violation = (rule, file, message) => ({ rule, file, message });
const toPosix = (path) => path.replace(/\\/g, "/");
const isEnvExample = (file) => /^(?:\.env\.example|env\.example)$/.test(basename(file));
const isRealEnvFile = (file) => {
  const name = basename(file);
  return name === ".env" || (name.startsWith(".env.") && name !== ".env.example");
};
const inScannedTree = (file) => file.startsWith("demo/") || file.startsWith("site/");
const isBinary = (buffer) => buffer.subarray(0, 8000).includes(0);

function readText(path) {
  let buffer;
  try {
    buffer = readFileSync(path);
  } catch {
    return null;
  }
  return isBinary(buffer) ? null : buffer.toString("utf8");
}

function readJson(path) {
  const text = readText(path);
  if (text === null) return null;
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

function walk(root, skip = WALK_SKIP, directory = "") {
  const files = [];
  let entries;
  try {
    entries = readdirSync(join(root, directory), { withFileTypes: true });
  } catch {
    return files;
  }
  for (const entry of entries) {
    const relativePath = directory ? `${directory}/${entry.name}` : entry.name;
    if (entry.isDirectory()) {
      if (!skip.has(entry.name)) files.push(...walk(root, skip, relativePath));
    } else if (entry.isFile()) {
      files.push(relativePath);
    }
  }
  return files;
}

function git(repoRoot, args) {
  const result = spawnSync("git", args, { cwd: repoRoot, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
  return result.error || result.status !== 0 ? null : result.stdout;
}

export function listRepoFiles(repoRoot) {
  // Only trust git when repoRoot is the top of a checkout; a temp dir nested in another repo is not.
  if (git(repoRoot, ["rev-parse", "--show-prefix"])?.trim() === "") {
    const tracked = git(repoRoot, ["ls-files", "-z"]);
    const candidates = git(repoRoot, ["ls-files", "-z", "--cached", "--others", "--exclude-standard"]);
    if (tracked !== null && candidates !== null) {
      return { tracked: tracked.split("\0").filter(Boolean), candidates: candidates.split("\0").filter(Boolean) };
    }
  }
  return { tracked: null, candidates: walk(repoRoot).filter((file) => !isRealEnvFile(file)) };
}

export function checkTrackedSecrets(trackedFiles) {
  const violations = [];
  for (const raw of trackedFiles) {
    const file = toPosix(raw);
    if (isRealEnvFile(file)) {
      violations.push(violation("G1", file, "environment files must never be tracked (only .env.example)"));
    } else if (DATABASE_FILE.test(file)) {
      violations.push(violation("G1", file, "SQLite database files must never be tracked"));
    } else if (basename(file) === "auth.json") {
      violations.push(violation("G1", file, "auth files must never be tracked"));
    } else if (RUNTIME_STATE_PREFIXES.some((prefix) => file.startsWith(prefix))) {
      violations.push(violation("G1", file, "demo runtime state and Verification Evidence must never be tracked"));
    }
  }
  return violations;
}

export function checkEnvExamples(repoRoot, files) {
  const violations = [];
  for (const file of files.map(toPosix).filter(isEnvExample)) {
    const text = readText(join(repoRoot, file));
    if (text === null) continue;
    text.split(/\r?\n/).forEach((line, index) => {
      const match = /^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=(.*)$/.exec(line);
      if (!match || !SECRET_NAME.test(match[1])) return;
      const value = match[2].replace(/\s+#.*$/, "").trim().replace(/^(['"])(.*)\1$/, "$2");
      if (value !== "") {
        violations.push(violation("G2", `${file}:${index + 1}`, `${match[1]} must be empty in example env files`));
      }
    });
  }
  return violations;
}

export function checkDemoZeroTests(repoRoot) {
  const violations = [];
  const demoRoot = join(repoRoot, "demo");
  for (const relativePath of walk(demoRoot)) {
    const segments = relativePath.split("/");
    const name = segments[segments.length - 1];
    const file = `demo/${relativePath}`;
    if (segments.slice(0, -1).some((segment) => TEST_DIRECTORIES.has(segment))) {
      violations.push(violation("G3", file, "demo/ must not contain test directories"));
    } else if (TEST_FILE.test(name) || TEST_CONFIG.test(name)) {
      violations.push(violation("G3", file, "demo/ must not contain test files or test-runner configs"));
    }
  }
  const pkg = readJson(join(demoRoot, "package.json"));
  if (pkg) {
    for (const script of Object.keys(pkg.scripts ?? {})) {
      if (TEST_SCRIPT.test(script)) {
        violations.push(violation("G3", "demo/package.json", `script "${script}" is a test script`));
      }
    }
    for (const field of DEPENDENCY_FIELDS) {
      for (const dependency of Object.keys(pkg[field] ?? {})) {
        if (TEST_DEPENDENCY.test(dependency)) {
          violations.push(violation("G3", "demo/package.json", `${field}.${dependency} is a test dependency`));
        }
      }
    }
  }
  return violations;
}

export function readDemoSentinel(repoRoot = defaultRepoRoot) {
  const text = readText(join(repoRoot, "demo/shared/sentinel.ts"));
  const match = text === null ? null : /export const DEMO_SENTINEL\s*=\s*"([^"\\]{16,})"/.exec(text);
  if (!match) {
    throw new Error('demo/shared/sentinel.ts must export const DEMO_SENTINEL = "<literal of 16+ characters>"');
  }
  return match[1];
}

export function checkNpmExclusion(repoRoot) {
  const violations = [];
  const rootPkg = readJson(join(repoRoot, "package.json"));
  if (!rootPkg || !Array.isArray(rootPkg.files)) {
    violations.push(violation("G4", "package.json", '"files" allowlist is required so demo/ and site/ cannot publish'));
  } else {
    for (const raw of rootPkg.files) {
      if (String(raw).startsWith("!")) continue;
      const entry = String(raw).replace(/^\.\//, "").replace(/\/+$/, "");
      const first = entry.split("/")[0];
      if (entry === "" || entry === ".") {
        violations.push(violation("G4", "package.json", `files entry "${raw}" publishes the repository root`));
      } else if (first === "demo" || first === "site") {
        violations.push(violation("G4", "package.json", `files entry "${raw}" would publish ${first}/`));
      } else if (first.startsWith(".")) {
        violations.push(violation("G4", "package.json", `files entry "${raw}" is a dotfile`));
      } else if (first.includes("*")) {
        violations.push(violation("G4", "package.json", `files entry "${raw}" is a root-level wildcard`));
      }
    }
  }
  const demoPkg = readJson(join(repoRoot, "demo/package.json"));
  if (!demoPkg) {
    violations.push(violation("G4", "demo/package.json", "is missing or not valid JSON"));
  } else {
    if (demoPkg.private !== true) violations.push(violation("G4", "demo/package.json", '"private" must be true'));
    if ("publishConfig" in demoPkg) violations.push(violation("G4", "demo/package.json", '"publishConfig" is forbidden'));
    if ("bin" in demoPkg) violations.push(violation("G4", "demo/package.json", '"bin" is forbidden'));
  }
  try {
    readDemoSentinel(repoRoot);
    for (const file of ["demo/server/app.ts", "demo/src/main.tsx"]) {
      const text = readText(join(repoRoot, file));
      if (text === null || !text.includes("DEMO_SENTINEL")) {
        violations.push(violation("G4", file, "must import DEMO_SENTINEL so the tarball tripwire covers it"));
      }
    }
  } catch (error) {
    violations.push(violation("G4", "demo/shared/sentinel.ts", error.message));
  }
  return violations;
}

export function checkSourceSecrets(repoRoot, files) {
  const violations = [];
  for (const file of files.map(toPosix).filter(inScannedTree)) {
    const text = readText(join(repoRoot, file));
    if (text === null) continue;
    const shape = KEY_SHAPES.find(({ pattern }) => pattern.test(text));
    if (shape) violations.push(violation("G5", file, `contains a value shaped like a ${shape.name}`));
  }
  return violations;
}

export function checkClientExposure(repoRoot, files) {
  const violations = [];
  for (const file of files.map(toPosix).filter(inScannedTree)) {
    const text = readText(join(repoRoot, file));
    if (text === null) continue;
    const exposed = VITE_SECRET_NAME.exec(text);
    if (exposed) violations.push(violation("G6", file, `${exposed[0]} would be inlined into the browser bundle`));
    if (VITE_CONFIG.test(file)) {
      if (/\bdefine\s*:/.test(text)) violations.push(violation("G6", file, "Vite define is forbidden"));
      if (/\benvPrefix\s*:/.test(text)) violations.push(violation("G6", file, "Vite envPrefix is forbidden"));
    }
  }
  return violations;
}

export function checkBundle(bundleDir, { canaries = [], env = process.env } = {}) {
  const label = toPosix(bundleDir);
  const files = existsSync(bundleDir) ? walk(bundleDir, new Set()) : [];
  if (files.length === 0) return [violation("G7", label, "bundle directory is missing or empty; build it first")];
  const literals = [
    { name: "the PELEN_CANARY_SECRET marker", value: "PELEN_CANARY_SECRET" },
    { name: "the server-only node:sqlite specifier", value: "node:sqlite" },
    { name: "the server-only bun:sqlite specifier", value: "bun:sqlite" },
    ...canaries.filter(Boolean).map((value) => ({ name: "a Canary Key", value })),
    ...Object.entries(env)
      .filter(([name, value]) => SECRET_NAME.test(name) && typeof value === "string" && value.length >= 12)
      .map(([name, value]) => ({ name: `the value of the ${name} environment variable`, value })),
  ];
  const violations = [];
  for (const relativePath of files) {
    const text = readText(join(bundleDir, relativePath));
    if (text === null) continue;
    const file = `${label}/${relativePath}`;
    const shape = KEY_SHAPES.find(({ pattern }) => pattern.test(text));
    if (shape) violations.push(violation("G7", file, `contains a value shaped like a ${shape.name}`));
    if (/pelen-canary-[A-Za-z0-9_-]+/.test(text)) violations.push(violation("G7", file, "contains a pelen-canary-* marker"));
    for (const { name, value } of literals) {
      if (text.includes(value)) violations.push(violation("G7", file, `contains ${name}`));
    }
  }
  return violations;
}

export function runStaticGuardrails(repoRoot = defaultRepoRoot) {
  const { tracked, candidates } = listRepoFiles(repoRoot);
  const violations = [
    ...(tracked === null ? [] : checkTrackedSecrets(tracked)),
    ...checkEnvExamples(repoRoot, candidates),
    ...checkDemoZeroTests(repoRoot),
    ...checkNpmExclusion(repoRoot),
    ...checkSourceSecrets(repoRoot, candidates),
    ...checkClientExposure(repoRoot, candidates),
  ];
  return { ok: violations.length === 0, violations, skipped: tracked === null ? ["G1"] : [] };
}

export function runBundleGuardrails(bundleDir, options = {}) {
  const violations = checkBundle(bundleDir, options);
  return { ok: violations.length === 0, violations };
}

export function isForbiddenPackagePath(filePath) {
  const normalized = toPosix(filePath);
  if (PACKAGE_FORBIDDEN_PREFIXES.some((prefix) => normalized.startsWith(prefix))) return true;
  if (normalized.split("/").some((segment) => segment === ".env" || segment.startsWith(".env.") || segment === "auth.json")) {
    return true;
  }
  if (DATABASE_FILE.test(normalized)) return true;
  return normalized.endsWith(".tgz") || /\.(?:test|spec)\.[cm]?[jt]s$/.test(normalized);
}

function paxPath(data) {
  let offset = 0;
  let path = null;
  while (offset < data.length) {
    const space = data.indexOf(0x20, offset);
    if (space === -1) break;
    const length = Number.parseInt(data.subarray(offset, space).toString("utf8"), 10);
    if (!Number.isFinite(length) || length <= 0) break;
    const record = data.subarray(space + 1, offset + length - 1).toString("utf8");
    const separator = record.indexOf("=");
    if (separator !== -1 && record.slice(0, separator) === "path") path = record.slice(separator + 1);
    offset += length;
  }
  return path;
}

export function readTarballEntries(tgz) {
  const tar = gunzipSync(tgz);
  const entries = [];
  let offset = 0;
  let longPath = null;
  while (offset + 512 <= tar.length) {
    const header = tar.subarray(offset, offset + 512);
    if (header.every((byte) => byte === 0)) break;
    const field = (start, length) => {
      const raw = header.subarray(start, start + length);
      const end = raw.indexOf(0);
      return raw.subarray(0, end === -1 ? length : end).toString("utf8");
    };
    const size = Number.parseInt(field(124, 12).trim() || "0", 8);
    const type = field(156, 1) || "0";
    const prefix = field(345, 155);
    const name = prefix ? `${prefix}/${field(0, 100)}` : field(0, 100);
    const data = tar.subarray(offset + 512, offset + 512 + size);
    if (type === "x") {
      longPath = paxPath(data) ?? longPath;
    } else if (type === "L") {
      longPath = data.toString("utf8").replace(/\0+$/, "");
    } else if (type === "0") {
      entries.push({ path: (longPath ?? name).replace(/^package\//, ""), data });
      longPath = null;
    } else if (type !== "g") {
      longPath = null;
    }
    offset += 512 + Math.ceil(size / 512) * 512;
  }
  return entries;
}

export function scanPackedEntries(entries, { sentinel }) {
  const violations = [];
  for (const { path, data } of entries) {
    if (isBinary(data)) continue;
    const text = data.toString("utf8");
    if (sentinel && text.includes(sentinel)) {
      violations.push(violation("V2", path, "contains the Demo Sentinel; demo/ code leaked into the package"));
    }
    const shape = KEY_SHAPES.find(({ pattern }) => pattern.test(text));
    if (shape) violations.push(violation("V2", path, `contains a value shaped like a ${shape.name}`));
  }
  return violations;
}

function parseArgs(argv) {
  const options = { bundle: null, canaries: [], requireBundle: false };
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === "--bundle") options.bundle = argv[++index] ?? null;
    else if (arg === "--canary") options.canaries.push(argv[++index] ?? "");
    else if (arg === "--require-bundle") options.requireBundle = true;
    else throw new Error(`unknown argument: ${arg}`);
  }
  if ((options.requireBundle || options.canaries.length > 0) && !options.bundle) {
    throw new Error("usage: npm run guard:bundle -- --bundle <dir> [--canary <value>]");
  }
  return options;
}

function report(label, result) {
  for (const rule of result.skipped ?? []) console.log(`guardrails: ${rule} skipped (not a git checkout)`);
  if (result.ok) {
    console.log(`guardrails: ${label} passed`);
    return 0;
  }
  for (const { rule, file, message } of result.violations) console.error(`${rule} ${file}: ${message}`);
  console.error(`guardrails: ${result.violations.length} violation(s) in ${label}`);
  return 1;
}

const invokedDirectly =
  Boolean(process.argv[1]) && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href;
if (invokedDirectly) {
  try {
    const options = parseArgs(process.argv.slice(2));
    process.exitCode = options.bundle
      ? report(`bundle checks (G7) for ${options.bundle}`, runBundleGuardrails(options.bundle, { canaries: options.canaries }))
      : report("static checks (G1-G6)", runStaticGuardrails());
  } catch (error) {
    console.error(`guardrails: ${error.message}`);
    process.exitCode = 2;
  }
}
```

- [ ] **Step 5: wire V1/V2 into `scripts/verify-package.mjs`.**
  1. Add to the import block at the top: `import { isForbiddenPackagePath, readDemoSentinel, readTarballEntries, scanPackedEntries } from "./guardrails.mjs";`
  2. Delete the `const FORBIDDEN_PREFIXES = [...]` declaration (lines 106–115). First confirm with a grep that its only reader is `isForbiddenPath`.
  3. Delete `function isForbiddenPath(filePath) { ... }` (lines 457–472).
  4. Change line 2570 to `const forbidden = packedPaths.filter(isForbiddenPackagePath);`.
  5. Insert directly after the `if (forbidden.length > 0) { ... }` block (after line 2573):

```js
    const leaks = scanPackedEntries(readTarballEntries(await readFile(tarballPath)), {
      sentinel: readDemoSentinel(repoRoot),
    });
    if (leaks.length > 0) {
      throw new Error(
        `Packed tarball leaks secrets or demo code: ${leaks.map((leak) => `${leak.file}: ${leak.message}`).join("; ")}`,
      );
    }
```

  `readFile` is already imported there (used at line 450).

- [ ] **Step 6: add runtime-state ignores to `.gitignore`.** Append these lines, skipping any that already exist. This lands now because Tasks 2–3 boot the demo, which creates `demo/data/*.db`.

```gitignore
# Pelenloth demo runtime state and Verification Evidence (never committed; npm run guard, rule G1)
demo/.env
demo/.env.*
!demo/.env.example
demo/data/
demo/*.db*
demo/**/*.sqlite*
demo/attachments/
demo/.verify/
demo/bun.lock*
```

- [ ] **Step 7: confirm green.**

| Command | Expected |
| --- | --- |
| `npx vitest run --project node tests/scripts/guardrails.test.ts` | all tests pass |
| `npm run lint` | exit 0 |
| `npm run typecheck` | exit 0 |
| `npm run verify:package` | exit 0, prints `Verified tarball pelen-kit-<version>.tgz` |
| `npm run test` | exit 0 |

  If `verify:package` reports a V2 leak in existing library content, replace the offending example with an elided placeholder such as `sk-...`. Do not change `KEY_SHAPES`.

- [ ] **Step 8: commit.**

```bash
git add scripts/guardrails.mjs scripts/verify-package.mjs tests/scripts/guardrails.test.ts demo/shared/sentinel.ts .gitignore
git commit -m "feat(guardrails): add secret and publish guardrails with tarball content scan"
```

---

## Task 2 (mechanical port, no demo tests): Pelenloth backend, shared schemas, prompts, manifest, lockfile

**Seat hint:** `implementer-deep` (Bun-to-Node conversion across about 25 files). No tester dispatch: this task adds no tests anywhere.

**Source:** `/home/dennis/.t3/scratch/2026-12-14-create-a-new-project-pelenloth-7f89fda3` (read-only; never edit or commit there).

**Files:**
- Modify: `demo/package.json`, `demo/package-lock.json`, `demo/tsconfig.json`
- Create: `demo/.env.example`
- Create: `demo/shared/types.ts`
- Create: `demo/prompts/{todo-assistant,magic-capture,triage-planner,task-breakdown,daily-briefing}.md`
- Create: `demo/server/db/{sqlite,database,todo-repo,pelen-stores}.ts`
- Create: `demo/server/security/{redact,origin-guard}.ts`
- Create: `demo/server/ai/{router,local-provider,local-planner,tools,agent,actions}.ts`
- Create: `demo/server/eval/setup.ts`, `demo/server/artifacts/velocity-png.ts`
- Create: `demo/server/{app,trpc,dev,dev-env,main}.ts`
- Keep byte-identical: `demo/shared/sentinel.ts` (from Task 1), `demo/README.md` (rewritten in Task 5)
- Delete: every other tracked file under `demo/`. This includes `demo/tests/`, `demo/server/usage.test.ts`, `demo/vitest.config.ts`, `demo/env.example`, the old `demo/client/`, the old `demo/server/`, the old `demo/index.html` and the old `demo/vite.config.ts`.

`npm --prefix demo run build` and `npm run demo` do not work between this commit and Task 3's commit, because the client arrives in Task 3. The gate for this task is the demo typecheck plus the root suite.

### Steps

- [ ] **Step 1: inventory.** Run `git ls-files demo` in the worktree and `git ls-files` in the prototype. Map each prototype module to the spec §1 file that owns its responsibility. Rules:
  - Do not port prototype tests, `bun.lock`, `bunfig.toml`, `.env`, `data/`, `README`, `@types/bun` or `bun-types`.
  - A prototype server module with no spec'd home merges into the spec'd file that owns its behaviour. Add no new top-level directories under `demo/`.
  - Before touching the manifest, read how `scripts/build-template.mjs` consumes `demo/package.json` (its `PINNED_RANGES` table and the lookup of demo ranges).

- [ ] **Step 2: delete legacy files.** Use `git rm -r --quiet --` on every tracked path under `demo/` except `demo/package.json`, `demo/package-lock.json`, `demo/tsconfig.json`, `demo/README.md` and `demo/shared/sentinel.ts`.

- [ ] **Step 3: edit `demo/package.json`** (edit in place; do not regenerate).
  - Keep `name`, `private`, `type`, `version` and the `"@pelen/kit": "file:.."` entry unchanged.
  - Keep the existing `dev`, `build` and `typecheck` script strings byte-identical.
  - Delete the `test` script and any other script whose name starts with `test`.
  - Add `"start": "node --experimental-strip-types --env-file-if-exists=.env server/main.ts"`.
  - Add `"engines": { "node": ">=22.13.0" }`.
  - Remove `vitest` and any other dependency matching `TEST_DEPENDENCY` in `scripts/guardrails.mjs`.
  - Add `"@hono/node-server": "^1.19.0"` to `dependencies`.
  - Keep every other existing range byte-identical: `hono`, `@hono/vite-dev-server`, `solid-js`, `@kobalte/core`, `clsx`, `tailwind-merge`, `class-variance-authority`, `zod`, `@trpc/client`, `@trpc/server`, `vite`, `vite-plugin-solid`, `tailwindcss`, `@tailwindcss/vite`, `typescript`, `@types/node`.
  - If the prototype needs a runtime dependency that is absent from this list, add it at the prototype's range and treat `node scripts/build-template.mjs --check` as the gate.
  - Add no `publishConfig` and no `bin`.

- [ ] **Step 4: write `demo/tsconfig.json`.** Carry over any `paths` or `customConditions` entries from the existing file that resolve `@pelen/kit/*`. If the demo's TypeScript is 5.8 or newer, also add `"erasableSyntaxOnly": true`.

```json
{
  "compilerOptions": {
    "target": "ES2022",
    "module": "ESNext",
    "moduleResolution": "Bundler",
    "lib": ["ES2023", "DOM", "DOM.Iterable"],
    "jsx": "preserve",
    "jsxImportSource": "solid-js",
    "strict": true,
    "noEmit": true,
    "allowImportingTsExtensions": true,
    "verbatimModuleSyntax": true,
    "isolatedModules": true,
    "skipLibCheck": true,
    "types": ["node", "vite/client"]
  },
  "include": ["server", "shared", "src", "vite.config.ts"]
}
```

- [ ] **Step 5: write `demo/.env.example`.**

```dotenv
# Pelenloth demo. Offline Mode needs no keys; copy to .env and fill in values for Live Mode.
# Secret values stay empty in this file (npm run guard, rule G2).
ANTHROPIC_API_KEY=
OPENAI_API_KEY=
GEMINI_API_KEY=
GOOGLE_API_KEY=
OPENCODE_API_KEY=
OPENCODE_GO_API_KEY=
LMSTUDIO_BASE_URL=
# Bind host and extra allowed hosts/origins for LAN or Tailscale access (default: loopback only).
DEMO_HOST=
DEMO_ALLOWED_HOSTS=
DEMO_ALLOWED_ORIGINS=
PORT=
```

- [ ] **Step 6: write `demo/server/db/sqlite.ts`** (new; replaces every direct `bun:sqlite` use).

```ts
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";

export type SqlValue = string | number | bigint | null | Uint8Array;

export interface SqliteStatement {
  run(...params: SqlValue[]): { changes: number; lastInsertRowid: number | bigint };
  get<T = Record<string, unknown>>(...params: SqlValue[]): T | undefined;
  all<T = Record<string, unknown>>(...params: SqlValue[]): T[];
}

export interface SqliteDatabase {
  readonly filename: string;
  exec(sql: string): void;
  prepare(sql: string): SqliteStatement;
  transaction<T>(fn: () => T): T;
  close(): void;
}

interface NativeStatement {
  run(...params: SqlValue[]): { changes: number | bigint; lastInsertRowid: number | bigint };
  get(...params: SqlValue[]): unknown;
  all(...params: SqlValue[]): unknown[];
}

interface NativeDatabase {
  exec(sql: string): void;
  prepare(sql: string): NativeStatement;
  close(): void;
}

type NativeConstructor = new (path: string) => NativeDatabase;

async function loadNative(): Promise<NativeConstructor> {
  // Variable specifiers keep tsc from needing @types/bun and keep Vite from resolving either module.
  if (typeof (globalThis as { Bun?: unknown }).Bun !== "undefined") {
    const specifier = "bun:sqlite";
    const module = (await import(/* @vite-ignore */ specifier)) as { Database: NativeConstructor };
    return module.Database;
  }
  const [major = 0, minor = 0] = process.versions.node.split(".").map(Number);
  if (major < 22 || (major === 22 && minor < 13)) {
    throw new Error("Pelenloth demo requires Node >= 22.13 (node:sqlite) or Bun");
  }
  const specifier = "node:sqlite";
  const module = (await import(/* @vite-ignore */ specifier)) as { DatabaseSync: NativeConstructor };
  return module.DatabaseSync;
}

export async function openSqlite(dbPath: string): Promise<SqliteDatabase> {
  const Native = await loadNative();
  if (dbPath !== ":memory:") mkdirSync(dirname(dbPath), { recursive: true });
  const native = new Native(dbPath);
  native.exec("PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;");
  let depth = 0;
  return {
    filename: dbPath,
    exec: (sql) => native.exec(sql),
    prepare(sql) {
      const statement = native.prepare(sql);
      return {
        run(...params) {
          const result = statement.run(...params);
          return { changes: Number(result.changes), lastInsertRowid: result.lastInsertRowid };
        },
        get<T = Record<string, unknown>>(...params: SqlValue[]): T | undefined {
          return (statement.get(...params) ?? undefined) as T | undefined;
        },
        all<T = Record<string, unknown>>(...params: SqlValue[]): T[] {
          return statement.all(...params) as T[];
        },
      };
    },
    transaction<T>(fn: () => T): T {
      if (depth > 0) return fn();
      native.exec("BEGIN IMMEDIATE");
      depth += 1;
      try {
        const result = fn();
        native.exec("COMMIT");
        return result;
      } catch (error) {
        native.exec("ROLLBACK");
        throw error;
      } finally {
        depth -= 1;
      }
    },
    close: () => native.close(),
  };
}
```

- [ ] **Step 7: port the remaining modules,** applying these conversion rules to every file.

| Prototype construct | Demo replacement |
| --- | --- |
| `import { Database } from "bun:sqlite"` | `import type { SqliteDatabase } from "./sqlite.ts"`; the database is injected |
| `db.query(sql)` | `db.prepare(sql)` |
| `db.run(sql)` (DDL) | `db.exec(sql)` |
| `db.run(sql, params)` | `db.prepare(sql).run(...params)` |
| named parameters (`$id`, `:id`) | positional `?` in declaration order |
| `db.transaction(fn)()` | `db.transaction(fn)` |
| `get()` compared against `null` | compare against `undefined` |
| boolean bind values | explicit `0` / `1` |
| `Bun.sleep(ms)` | `await new Promise<void>((done) => setTimeout(done, ms))` |
| `Bun.env`, `import.meta.env` on the server | `process.env`, read once and passed down as `env` |
| `Bun.file`, `Bun.write` | `node:fs/promises` |
| `import.meta.dir` | `import.meta.dirname` |
| `Bun.serve` at module top level | runtime selection in `server/main.ts` only |
| `Bun.hash`, `Bun.randomUUIDv7`, `Bun.password` | `node:crypto` / `crypto.randomUUID()` |
| extensionless relative imports | explicit `.ts` / `.tsx` extension |
| value import used only as a type | `import type` |
| `enum`, `namespace`, constructor parameter properties | `as const` objects and plain fields |
| `console.*` in `server/` | the redacting logger from `server/security/redact.ts` (direct `console` only in `redact.ts` and the `main.ts` startup banner) |
| hardcoded tailnet hostnames or IPs | removed; `DEMO_ALLOWED_HOSTS` / `DEMO_ALLOWED_ORIGINS` only |
| provider model IDs | `gpt-6-luna`, `gpt-6.2-sol`, `claude-sonnet-5-5`, `gemini-3.8-flash`; local provider `pelenloth-smart-v1` / `pelenloth-fast-v1` |

  Per-file contracts:
  - **`shared/types.ts`:** Zod v4 domain and AI action schemas; no server or browser imports.
  - **`server/db/database.ts`:** `export async function createDatabase(dbPath: string): Promise<SqliteDatabase>`; opens via `openSqlite`, creates the 15 tables, seeds once inside `db.transaction`.
  - **`server/db/todo-repo.ts`:** CRUD, activity, analytics and DB stats over `SqliteDatabase`.
  - **`server/db/pelen-stores.ts`:** all six Pelen SQLite persistence seams over `SqliteDatabase`.
  - **`server/security/redact.ts`:**
    - `createRedactor(env): (text: string) => string` replaces with `[redacted]` both active secret-named env values of length >= 8 and the known shapes (`sk-...`, `sk-ant-...`, `AIza...`, `ghp_...`, `github_pat_...`, `xoxb-...`, private key headers).
    - `createLogger(redact)` returns `{ info, warn, error }`, each of which redacts before writing to `console`.
  - **`server/security/origin-guard.ts`:**
    - `buildOriginGuardConfig(env): { allowedHosts: string[]; allowedOrigins: string[] }` defaults to `localhost` and `127.0.0.1`, extended only by comma-separated `DEMO_ALLOWED_HOSTS` / `DEMO_ALLOWED_ORIGINS`.
    - It also exports the Hono middleware that answers `403` for a disallowed `Host` or `Origin`.
  - **`server/ai/*`:** as in spec §1. API keys come only from `env` or `openCodeAuthFile()`. No key is written to SQLite. Chat, activity and eval text rows pass through the redactor before persistence.
  - **`server/eval/setup.ts`:** SQLite `EvalEngine`, two `EvalTarget`s, the `sqlite-todos` `EvalIngestionAdapter`, `EvalCopilotAgent`, baseline seed.
  - **`server/artifacts/velocity-png.ts`:** pure TypeScript PNG generator using `node:zlib`.
  - **`server/trpc.ts`:** tRPC v11 `AppRouter` with `errorFormatter` applying the redactor; exports `type AppRouter`.
  - **`server/app.ts`:**
    - `export async function createDemoApp(options?: { dbPath?: string; env?: Record<string, string | undefined> }): Promise<Hono>`.
    - Composes `createPelenServer`, tRPC, `/api/artifacts/velocity.png`, the Origin Guard, and the redactor in Hono `onError` and Pelen `onError`.
    - Imports `DEMO_SENTINEL` from `../shared/sentinel.ts` and returns it as the `baseline` field of `GET /api/health` (`{ ok: true, baseline: DEMO_SENTINEL }`).
    - Settings and System endpoints return boolean `configured` flags only.
    - Default `dbPath` is `demo/data/pelenloth.db`, resolved from `import.meta.dirname`.
  - **`server/dev-env.ts`:** `export function loadDevEnv(): void` loads `demo/.env` into `process.env` when the file exists and `typeof process.loadEnvFile === "function"`; it never overrides variables that are already set.
  - **`server/dev.ts`:** `loadDevEnv(); const app = await createDemoApp(); export default app;`
  - **`server/main.ts`:**
    - Host is `process.env.DEMO_HOST ?? process.env.HOST ?? "127.0.0.1"`; port is `Number(process.env.PORT ?? 4173)`.
    - Serves `demo/dist` through a `node:fs/promises` static handler that resolves the request path and rejects anything not inside the `dist` root.
    - Runtime selection: `Bun.serve({ fetch, hostname, port })` when `globalThis.Bun` exists, `Deno.serve({ hostname, port }, fetch)` when `globalThis.Deno` exists, otherwise `serve` from a dynamic `import("@hono/node-server")`.
    - Both globals are accessed through a structurally typed `globalThis` cast.
    - Prints one startup banner containing the URL only.

- [ ] **Step 8: regenerate the lockfile.** Run `npm run build`, then `npm --prefix demo install --package-lock-only`, then `npm --prefix demo install`. Confirm no `demo/bun.lock*` exists.

- [ ] **Step 9: verify.**

| Command | Expected |
| --- | --- |
| `npm --prefix demo run typecheck` | exit 0 |
| `node scripts/build-template.mjs --check` | exit 0 |
| `npm run version:check` | exit 0 |
| `npm run docs:check` | exit 0 (all demo model IDs are in `KNOWN_MODELS`) |
| `npm run lint` | exit 0 |
| `npm run test` | exit 0 |
| `git ls-files demo \| grep -E '(\.test\.\|\.spec\.\|/tests/\|vitest\.config\|^demo/env\.example$\|^demo/client/)'` | no output |
| `grep -rnE 'bun:sqlite\|Bun\.sleep\|\.ts\.net' demo/server demo/shared` | only the `bun:sqlite` specifier line in `demo/server/db/sqlite.ts` |
| `node --experimental-strip-types -e "const { createDemoApp } = await import('./demo/server/app.ts'); const app = await createDemoApp({ dbPath: ':memory:', env: {} }); const res = await app.request('http://127.0.0.1/api/health', { headers: { host: '127.0.0.1' } }); console.log(res.status, (await res.json()).ok);"` | prints `200 true` |
| `git status --porcelain demo` | no `demo/data`, `*.db` or `.env` paths listed |

- [ ] **Step 10: commit.** Stage explicit paths: `demo/package.json`, `demo/package-lock.json`, `demo/tsconfig.json`, `demo/.env.example`, `demo/shared/types.ts`, `demo/prompts`, `demo/server`. The Step 2 deletions are already staged by `git rm`.

```bash
git commit -m "feat(demo): port Pelenloth backend onto a dual Node/Bun SQLite adapter"
```

---

## Task 3 (mechanical port, no demo tests): Pelenloth SolidJS frontend and Vite config

**Seat hint:** `implementer`. No tester dispatch.

**Files:**
- Create: `demo/index.html`, `demo/vite.config.ts`
- Create: `demo/src/main.tsx`, `demo/src/app.tsx`, `demo/src/styles.css`, `demo/src/lib/trpc.ts`
- Create: `demo/src/components/{Capture,ChatRenderers,TaskDetails,TaskEditor}.tsx`
- Create: `demo/src/views/{Tasks,Chat,Insights,Eval,Settings,System}View.tsx`
- Modify (only if JSX settings need adjusting): `demo/tsconfig.json`

### Steps

- [ ] **Step 1: port the client** from the prototype into `demo/src/`.
  - No runtime import from `server/`, `node:*`, `bun:*`, `@pelen/kit/*/fs`, `@pelen/kit/system/native`, `@pelen/kit/*/server` or `@pelen/kit/server`.
  - No `process`, `Bun` or `Deno` globals.
  - The only permitted reference into `server/` is `import type { AppRouter } from "../../server/trpc.ts";` in `demo/src/lib/trpc.ts`.
  - Use explicit `.ts` / `.tsx` extensions on relative imports.
  - No key-entry UI. The Settings view renders provider availability from the boolean `configured` flags only.
  - Extra prototype client helpers may live under `demo/src/lib/` or `demo/src/components/`.

- [ ] **Step 2: wire the sentinel in `demo/src/main.tsx`.** Add `import { DEMO_SENTINEL } from "../shared/sentinel.ts";` and, before `render(...)`, `document.documentElement.dataset.pelenDemo = DEMO_SENTINEL;`.

- [ ] **Step 3: write `demo/index.html`** with the title `Pelenloth`, the `<!--pelen-prepaint-->` marker in `<head>`, a `<div id="root"></div>`, and `<script type="module" src="/src/main.tsx"></script>`.

- [ ] **Step 4: write `demo/vite.config.ts`.**
  - Plugins: `@tailwindcss/vite`, `vite-plugin-solid`, `@hono/vite-dev-server` with `entry: "server/dev.ts"` scoped so only `/api/*` reaches Hono, and the prepaint plugin that replaces `<!--pelen-prepaint-->` with `THEME_INLINE_SCRIPT` from the public `@pelen/kit` themes specifier.
  - `server.host` is `process.env.DEMO_HOST ?? "127.0.0.1"`.
  - `server.allowedHosts` comes from `buildOriginGuardConfig(process.env).allowedHosts`, imported from `./server/security/origin-guard.ts`.
  - `build.outDir` is `"dist"`.
  - The file must not contain the tokens `define:` or `envPrefix:` anywhere, comments included, because rule G6 scans the raw text.

- [ ] **Step 5: verify static gates.**

| Command | Expected |
| --- | --- |
| `npm --prefix demo run typecheck` | exit 0 |
| `npm --prefix demo run build` | exit 0, writes `demo/dist/index.html` |
| `node scripts/guardrails.mjs --require-bundle --bundle demo/dist` | `guardrails: bundle checks (G7) for demo/dist passed` |
| `node scripts/guardrails.mjs` | `guardrails: static checks (G1-G6) passed` |
| `grep -rnE "from ['\"](node\|bun):" demo/src` | no output |
| `grep -nE 'define\s*:\|envPrefix\s*:' demo/vite.config.ts` | no output |
| `npm run lint && npm run test` | exit 0 |

  The static `guard` run is the first time G1–G6 execute against the real repo. Triage any violation in existing `site/` or root content by fixing the content.

- [ ] **Step 6: Live Verification in Offline Mode** (no keys set). Start `npm --prefix demo run start` in the background and stop that exact process afterwards.

| Check | Expected |
| --- | --- |
| `curl -s http://127.0.0.1:4173/api/health` | JSON with `"ok":true` and a `baseline` field |
| `curl -s -o /dev/null -w '%{http_code}' http://127.0.0.1:4173/` | `200` |
| `curl -s -o /dev/null -w '%{http_code}' -H 'Origin: https://evil.example' http://127.0.0.1:4173/api/health` | `403` |
| `curl -s -o /dev/null -w '%{content_type}' http://127.0.0.1:4173/api/artifacts/velocity.png` | `image/png` |
| `curl -s http://127.0.0.1:4173/api/system` | JSON with boolean `configured` flags and no key values |
| task list query under `/api/trpc/` (procedure name from `demo/server/trpc.ts`) | `200` with seeded tasks |
| `POST /api/chat` with one user message | SSE stream containing text plus at least one custom or media part |
| an `/api/eval/*` listing route from `demo/server/eval/setup.ts` | `200` with the baseline seed |

  Then run `npm run demo`, open the printed URL, and exercise Tasks, Chat, Insights, Eval, Settings and System in both light and dark themes. Save screenshots under `demo/.verify/` (gitignored since Task 1). Run `git status --porcelain demo` and confirm it lists no `data`, `.verify`, `.db` or `.env` paths.

- [ ] **Step 7: commit.**

```bash
git add demo/index.html demo/vite.config.ts demo/src demo/tsconfig.json
git commit -m "feat(demo): port the Pelenloth SolidJS workspace and Vite config"
```

---

## Task 4 (TDD): Root policy wiring and CI

**Seat hint:** `tester` (red), then `implementer`.

**Files:**
- Modify: `tests/scripts/guardrails.test.ts`, `tests/workflows.test.ts` (lines 167–169, 188–191), `tests/dogfood.test.ts` (after line 58)
- Modify: `package.json` (scripts, lines 149–174), `eslint.config.mjs`, `.github/workflows/ci.yml`

### Steps

- [ ] **Step 1 (red): add the live-repo block** to the end of `tests/scripts/guardrails.test.ts`.

```ts
describe("live repository", () => {
  it("passes every static guardrail (G1-G6)", () => {
    const result = guardrails.runStaticGuardrails(repoRoot);
    expect(result.violations).toEqual([]);
    expect(result.ok).toBe(true);
  });

  it("wires the guard scripts and the prepack hook", () => {
    const pkg = JSON.parse(readFileSync(join(repoRoot, "package.json"), "utf8")) as {
      scripts: Record<string, string>;
    };
    expect(pkg.scripts.guard).toBe("node scripts/guardrails.mjs");
    expect(pkg.scripts["guard:bundle"]).toBe("node scripts/guardrails.mjs --require-bundle");
    expect(pkg.scripts.prepack).toBe("npm run guard");
  });

  it("ignores demo runtime state and Verification Evidence", () => {
    const lines = readFileSync(join(repoRoot, ".gitignore"), "utf8").split(/\r?\n/);
    for (const entry of [
      "demo/.env.*", "!demo/.env.example", "demo/data/", "demo/*.db*",
      "demo/**/*.sqlite*", "demo/attachments/", "demo/.verify/", "demo/bun.lock*",
    ]) {
      expect(lines, `expected .gitignore to contain ${entry}`).toContain(entry);
    }
  });
});
```

- [ ] **Step 2 (red): update `tests/workflows.test.ts`.**
  1. Replace the `demoTestIdx` declaration (lines 167–169) with:

```ts
    const demoGuardIdx = demoSteps.findIndex(
      (step) => step.run?.trim() === "npm run guard" && step["working-directory"] === undefined,
    );
    const demoBundleGuardIdx = demoSteps.findIndex(
      (step) =>
        step.run?.trim() ===
          "npm run guard:bundle -- --bundle demo/dist --canary pelen-canary-demo-secret-v1" &&
        step["working-directory"] === undefined,
    );
    const demoTestSteps = demoSteps.filter((step) =>
      /\b(?:npm (?:run )?test|vitest|jest|playwright)\b/.test(step.run ?? ""),
    );
```

  2. Replace the two assertions at lines 188–191 with:

```ts
    expect(demoTestSteps, "demo job must not run tests (AGENTS.md Rule 10)").toEqual([]);
    expect(demoGuardIdx, "expected npm run guard after root npm pack").toBeGreaterThan(rootPackIdx);
    expect(demoBuildIdx, "expected demo build after demo typecheck").toBeGreaterThan(demoTypecheckIdx);
    const demoBuildEnv = demoSteps[demoBuildIdx]?.env ?? {};
    for (const key of [
      "OPENAI_API_KEY", "ANTHROPIC_API_KEY", "GEMINI_API_KEY", "GOOGLE_API_KEY", "OPENCODE_API_KEY",
    ]) {
      expect(demoBuildEnv[key], `expected Canary Key for ${key} on the demo build`).toBe(
        "pelen-canary-demo-secret-v1",
      );
    }
    expect(demoBundleGuardIdx, "expected guard:bundle after the demo build").toBeGreaterThan(demoBuildIdx);

    const guardNodeSteps = ci.jobs?.node?.steps ?? [];
    const nodeSiteBuildIdx = guardNodeSteps.findIndex((step) => step.name === "Build docs site");
    const nodeSiteGuardIdx = guardNodeSteps.findIndex(
      (step) => step.run?.trim() === "npm run guard:bundle -- --bundle site/dist",
    );
    expect(
      guardNodeSteps.some((step) => step.run?.trim() === "npm run guard"),
      "expected npm run guard in the node job",
    ).toBe(true);
    expect(nodeSiteBuildIdx, "expected Build docs site step in the node job").toBeGreaterThanOrEqual(0);
    expect(nodeSiteGuardIdx, "expected site bundle guard after Build docs site").toBeGreaterThan(nodeSiteBuildIdx);
```

  If the file's step type declares `env` more narrowly than `Record<string, string>`, or lacks `name`, widen that local type. If the docs-site step is identified differently around line 130, reuse that lookup instead of `step.name`.

- [ ] **Step 3 (red): update `tests/dogfood.test.ts`.** Insert after line 58:

```ts
  it("contains the Pelenloth demo source files", () => {
    expect(sourceFiles(demoDirectory).length).toBeGreaterThan(0);
    expect(existsSync(resolve(demoDirectory, "server/app.ts"))).toBe(true);
    expect(existsSync(resolve(demoDirectory, "src/main.tsx"))).toBe(true);
  });
```

- [ ] **Step 4: confirm red.** Run `npx vitest run --project node tests/scripts/guardrails.test.ts tests/workflows.test.ts tests/dogfood.test.ts`. Expected failures: the guard-scripts test and the `ci.yml` assertions. The G1–G6 live test and the dogfood test are expected to pass already; they are pins.

- [ ] **Step 5: wire root `package.json` scripts.** Add these three entries; change nothing else in the scripts block.

```json
"guard": "node scripts/guardrails.mjs",
"guard:bundle": "node scripts/guardrails.mjs --require-bundle",
"prepack": "npm run guard",
```

- [ ] **Step 6: update `eslint.config.mjs`.**
  1. Add to `ignores`: `"demo/data/**"`, `"demo/attachments/**"`, `"demo/.verify/**"`.
  2. Above `export default`, add:

```js
const publicApiOnly = {
  regex: "^(\\.\\./)+src(/|$)",
  message: "site/ and demo/ must import public @pelen/kit/* specifiers only.",
};
const noDemoTests = {
  regex: "^(vitest|node:test|bun:test|@playwright/test)(/|$)|^@testing-library/",
  message: "demo/ has zero tests (AGENTS.md Rule 10). Library behavior is tested in root tests/.",
};
const browserOnly = {
  regex: "^(node|bun):|^bun$|^@pelen/kit/[^/]+/(fs|server)$|^@pelen/kit/(server|system/native)$",
  message: "demo/src is browser-only: no Node, Bun, filesystem or server modules.",
};
```

  3. In the existing `site` + `demo` block, replace the inline pattern object with `publicApiOnly`.
  4. Append these blocks after it. A later block replaces the whole rule entry, so each one restates the earlier patterns.

```js
  {
    files: ["demo/**/*.{ts,tsx}"],
    rules: {
      "no-restricted-imports": ["error", { patterns: [publicApiOnly, noDemoTests] }],
    },
  },
  {
    files: ["demo/src/**/*.{ts,tsx}"],
    rules: {
      "no-restricted-imports": ["error", { patterns: [publicApiOnly, noDemoTests, browserOnly] }],
      "@typescript-eslint/no-restricted-imports": [
        "error",
        {
          patterns: [
            {
              group: ["**/server/**"],
              allowTypeImports: true,
              message: "demo/src may only use import type from demo/server.",
            },
          ],
        },
      ],
      "no-restricted-globals": [
        "error",
        { name: "process", message: "demo/src is browser-only." },
        { name: "Bun", message: "demo/src is browser-only." },
        { name: "Deno", message: "demo/src is browser-only." },
      ],
    },
  },
  {
    files: ["demo/server/**/*.{ts,tsx}"],
    rules: { "no-console": "error" },
  },
  {
    files: ["demo/server/security/redact.ts", "demo/server/main.ts"],
    rules: { "no-console": "off" },
  },
```

- [ ] **Step 7: update `.github/workflows/ci.yml`.**
  1. `node` job: add `- run: npm run guard` next to the lint and typecheck steps. Directly after the `Build docs site` step, add `- run: npm run guard:bundle -- --bundle site/dist`.
  2. `demo` job: keep the checkout and setup-node steps unchanged, and replace the run steps with:

```yaml
      - run: npm ci
      - run: npm run build
      - run: npm pack
      - run: npm run guard
      - run: npm ci
        working-directory: demo
      - run: npm install --no-save ../pelen-kit-*.tgz
        working-directory: demo
      - run: npm run typecheck
        working-directory: demo
      - name: Write canary env file
        working-directory: demo
        run: printf '%s=pelen-canary-demo-secret-v1\n' OPENAI_API_KEY ANTHROPIC_API_KEY GEMINI_API_KEY GOOGLE_API_KEY OPENCODE_API_KEY PELEN_CANARY_SECRET > .env
      - name: Build demo with canary keys
        run: npm run build
        working-directory: demo
        env:
          OPENAI_API_KEY: pelen-canary-demo-secret-v1
          ANTHROPIC_API_KEY: pelen-canary-demo-secret-v1
          GEMINI_API_KEY: pelen-canary-demo-secret-v1
          GOOGLE_API_KEY: pelen-canary-demo-secret-v1
          OPENCODE_API_KEY: pelen-canary-demo-secret-v1
          PELEN_CANARY_SECRET: pelen-canary-demo-secret-v1
      - name: Remove canary env file
        if: always()
        working-directory: demo
        run: rm -f .env
      - run: npm run guard:bundle -- --bundle demo/dist --canary pelen-canary-demo-secret-v1
```

  The `demo` job has no `npm test` step.

- [ ] **Step 8: confirm green.**

| Command | Expected |
| --- | --- |
| `npx vitest run --project node tests/scripts/guardrails.test.ts tests/workflows.test.ts tests/dogfood.test.ts` | all pass |
| `npm run guard` | `guardrails: static checks (G1-G6) passed` |
| `npm run lint` | exit 0 (fix any `demo/` violation of the new rules in `demo/`, without adding tests) |
| `npm run typecheck` | exit 0 |
| `npm run test` | exit 0 |
| `npm pack --dry-run` | prints `guardrails: static checks (G1-G6) passed` from `prepack`, then the file list with no `demo/` or `site/` path |
| `npm run verify:package` | exit 0 |
| `npm run site:build && npm run guard:bundle -- --bundle site/dist` | `guardrails: bundle checks (G7) for site/dist passed` |
| Canary dry run (below) | first guard exits 1 naming `a pelen-canary-* marker`; after a clean rebuild the second exits 0 |

  Canary dry run:
  1. Temporarily add `console.log("pelen-canary-demo-secret-v1")` to a scratch copy of `demo/src/main.tsx`.
  2. Run `npm --prefix demo run build`.
  3. Run `npm run guard:bundle -- --bundle demo/dist --canary pelen-canary-demo-secret-v1`.
  4. Revert the edit and rebuild before committing.

- [ ] **Step 9: commit.**

```bash
git add package.json eslint.config.mjs .github/workflows/ci.yml tests/scripts/guardrails.test.ts tests/workflows.test.ts tests/dogfood.test.ts
git commit -m "feat(ci): enforce demo guardrails in lint, prepack and CI without demo tests"
```

---

## Task 5 (docs, no tests): Workflow rules and documentation

**Seat hint:** `implementer` (more than two files, and it runs verification).

**Files:**
- Modify: `AGENTS.md`, `demo/README.md`, `README.md`
- Modify: `scripts/build-template.mjs` (comment only)
- Verify, and create only if absent: `GLOSSARY.md` entries, `docs/adr/0024-demo-live-verification-baseline.md`

### Steps

- [ ] **Step 1: `AGENTS.md` Rule 4 (Zero secret leaks).** Keep the existing sentence and append:

```markdown
- Never commit `.env` or `.env.*` files (only `.env.example`, with empty secret values), SQLite files (`*.db`, `*.sqlite*`, `*-wal`, `*-shm`, `*-journal`), `auth.json`, or anything under `demo/data/`, `demo/attachments/` or `demo/.verify/`.
- Never expose a secret to the browser: no `VITE_*KEY`, `VITE_*TOKEN`, `VITE_*SECRET` or `VITE_*PASSWORD` variables, no Vite `define` or `envPrefix` in `demo/vite.config.ts` or `site/vite.config.ts`, and no `process.env` in `demo/src/` or `site/`.
- Never render, log, persist or return an API key, a key prefix or a `process.env` dump. Server logging in `demo/server/` goes through the redactor in `demo/server/security/redact.ts`; Settings and System endpoints return boolean `configured` flags only.
- Verification Evidence (screenshots, screen recordings, PR text, agent logs) must be free of secrets. Capture it in Offline Mode unless Live Mode is the thing being verified.
- These rules are enforced by `npm run guard` (G1-G6), `npm run guard:bundle` (G7) and `npm run verify:package` (V1-V2). Never weaken a guardrail pattern to make a check pass; fix the content.
```

- [ ] **Step 2: `AGENTS.md` Rule 5.** Replace its description of `demo/` with:

```markdown
`demo/` is the Pelenloth Demo App, a full-spectrum AI TODO application, and the Live Verification Baseline for this repository. It is a private, standalone consumer that imports `@pelen/kit` only through public subpath specifiers.
```

- [ ] **Step 3: `AGENTS.md` Rules 9–11.** Add after the last existing rule:

```markdown
9. **`demo/` is the Live Verification Baseline.** Any change to `src/ui`, `src/themes`, `src/chat`, `src/rpc`, `src/server`, `src/ai`, `src/eval`, `src/system` or `demo/` requires Live Verification before review: run `npm run demo` and exercise the UI and themes in light and dark, streaming SSE chat with tools, tRPC task CRUD, EvalLab and telemetry. Default to Offline Mode. Save Verification Evidence under the gitignored `demo/.verify/`, and record a `## Live verification` section in the PR, or `not applicable: <reason>`.
10. **`demo/` has zero tests.** No unit, integration or end-to-end tests, no test runner or testing-library dependency, no `test` script, and no CI test step for `demo/`. Library behavior is tested in root `tests/`.
11. **`demo/` never ships.** `demo/` stays `private`, stays out of `package.json#files`, and is blocked by `npm run guard` and `npm run verify:package`. Never import `demo/` from `src/`, `templates/` or `skills/`.
```

- [ ] **Step 4: `AGENTS.md` Key Commands.** Add the two guard lines and replace the `npm run demo` description:

```markdown
- `npm run guard` — static secret-leak and publish-exclusion guardrails (G1-G6); also runs on `prepack`.
- `npm run guard:bundle -- --bundle <dir> [--canary <value>]` — scans a built client bundle for leaked keys and Canary Keys (G7).
- `npm run demo` — builds the kit and starts the Pelenloth Demo App (the Live Verification Baseline) in Offline Mode at the URL Vite prints.
```

- [ ] **Step 5: rewrite `demo/README.md`** with these sections, in order:
  1. What Pelenloth is and its role as the Live Verification Baseline.
  2. Quick start: `npm run demo` with zero keys.
  3. Offline Mode versus Live Mode: copy `.env.example` to `.env`, with the variable list from `.env.example`.
  4. Runtimes: Node >= 22.13 and Bun; `npm --prefix demo run start` on port 4173.
  5. Live Verification checklist per surface:
     - design system and themes in light and dark;
     - chat, tools and attachments;
     - tRPC and SQLite task CRUD;
     - EvalLab;
     - telemetry;
     - screenshots and recordings saved to `demo/.verify/`.
  6. Zero tests by design, pointing at root `tests/`.
  7. Secret hygiene: env-only keys, no key-entry UI, redacted logs.
  8. LAN and Tailscale access through `DEMO_HOST`, `DEMO_ALLOWED_HOSTS` and `DEMO_ALLOWED_ORIGINS`.
  9. Reset: stop the server and delete `demo/data/`.

  Constraints, because this file is scanned by G5 and G6: write key examples elided (`sk-...`), write the banned variable family as `VITE_*KEY`, and do not include the Demo Sentinel literal.

- [ ] **Step 6: update `README.md`.** In the Local Demo / Developing section, explain that:
  - `demo/` is the unpublished Pelenloth Live Verification Baseline;
  - it starts with `npm run demo`;
  - it has zero tests of its own;
  - changes are live-verified against it.

  Preserve every string that `tests/workflows.test.ts` asserts. Use only `KNOWN_MODELS` IDs. Do not include the Demo Sentinel literal, since `README.md` is packed and V2 would reject it.

- [ ] **Step 7: fix the stale comment in `scripts/build-template.mjs`.** `@hono/node-server` is now a `demo/package.json` dependency. Update the comment near `PINNED_RANGES` that describes it as absent from the demo so it states the range is pinned and must equal the demo's `^1.19.0`. Change no code.

- [ ] **Step 8: glossary and ADR.** Confirm `GLOSSARY.md` defines all five terms and that `docs/adr/0024-demo-live-verification-baseline.md` exists. If either is missing, add it. The ADR records the decision (unpublished, zero demo tests, live verification) and the consequences (guardrails G1–G7 and V1–V2). The definitions are:
  - **Live Verification Baseline** — the Pelenloth Demo App in `demo/`, the canonical running application every framework change is verified against.
  - **Live Verification** — exercising a change in the running Live Verification Baseline instead of asserting it in demo tests.
  - **Verification Evidence** — screenshots, screen recordings and logs captured during Live Verification, kept local under `demo/.verify/`.
  - **Demo Sentinel** — the constant in `demo/shared/sentinel.ts` whose presence in the npm tarball proves demo code leaked.
  - **Canary Key** — a non-secret `pelen-canary-*` value injected at build time to prove no environment secret reaches a browser bundle.

- [ ] **Step 9: verify.**

| Command | Expected |
| --- | --- |
| `npm run docs:check` | exit 0 |
| `npm run docs:coverage -- --strict` | exit 0 |
| `npm run lint` | exit 0 |
| `npm run typecheck` | exit 0 |
| `npm run guard` | passes (covers `demo/README.md`) |
| `npm run test` | exit 0 |
| `npm run verify:package` | exit 0 (covers `README.md` for the sentinel and key shapes) |
| `npm run version:check` | exit 0 |

- [ ] **Step 10: commit.** Add `GLOSSARY.md` and the ADR path only if Step 8 changed them.

```bash
git add AGENTS.md README.md demo/README.md scripts/build-template.mjs
git commit -m "docs: document the demo Live Verification Baseline workflow and guardrail rules"
```

---

## Decisions

- **D1 — V1/V2 logic lives in `scripts/guardrails.mjs`.** `verify-package.mjs` imports it and drops its local `FORBIDDEN_PREFIXES` and `isForbiddenPath`. Importing `verify-package.mjs` from a test would run its CLI; this keeps one copy of each rule.
- **D2 — `demo/shared/sentinel.ts` is created in Task 1, not Task 2.** The file is the single source of truth and `readDemoSentinel` throws when it is missing, so V2 is strict from its first commit. Task 2 keeps the file byte-identical.
- **D3 — `.gitignore` additions move from Task 4 to Task 1.** Tasks 2–3 boot the demo; without the ignores, `demo/data/*.db` and `demo/.verify/` would be unignored when those tasks commit. Task 4 only asserts the lines.
- **D4 — Live-repo G1–G6 assertion and `prepack` land in Task 4.** The old demo fails G3 and G4 until Tasks 2–3; adding `prepack` earlier would break `npm pack` and `verify:package` at Task 1's commit.
- **D5 — `demo/tsconfig.json` and deletion of the old `demo/vite.config.ts` / `demo/index.html` move to Task 2.** This keeps `npm --prefix demo run typecheck` green at Task 2's commit. Demo build and `npm run demo` are intentionally unavailable between Tasks 2 and 3.
- **D6 — Key-shape patterns gain a left boundary, `(?<![A-Za-z0-9_-])`.** Without it the spec's `sk-[A-Za-z0-9_-]{16,}` matches ordinary text such as `task-breakdown-prompt-v1` and Tailwind `mask-*` classes. Real keys still match.
- **D7 — Secret-name matching excludes `AUTHOR`** (`AUTH(?!OR)`), so `GIT_AUTHOR_NAME` is not treated as a secret in the G7 environment-value check.
- **D8 — G4 "wildcard entry" means a wildcard in the first path segment.** Entries such as `*` or `**/*.js` can match `demo/`; scoped globs such as `dist/**/*.js` are allowed. G4 also requires a `files` allowlist to exist and the sentinel to be referenced by `demo/server/app.ts` and `demo/src/main.tsx`.
- **D9 — V2 scans the actual tarball** through a small `node:zlib` tar reader, not the working tree, matching the spec's "unpacked npm tarball" wording with no new dependency.
- **D10 — `demo/server/db/sqlite.ts` loads both `bun:sqlite` and `node:sqlite` through variable specifiers with structural types.** The spec types `node:sqlite` via `@types/node`; this avoids coupling to the `@types/node` range, which must stay unchanged for the template check.
- **D11 — The demo `start` script adds `--experimental-strip-types`,** which Node 22.13–22.17 needs to run `.ts` directly. That in turn requires explicit `.ts` import extensions, `import type`, and erasable-only syntax in `demo/server` and `demo/shared`.
- **D12 — `guard:bundle` is `node scripts/guardrails.mjs --require-bundle`,** so running it without `--bundle` exits 2 instead of silently running the static checks.
- **D13 — The CI canary is three steps** (write `.env`, build with env, remove `.env` under `if: always()`), so the build step stays exactly `npm run build` and the workflow test can assert its env.
- **D14 — ESLint also bans `@pelen/kit/server` in `demo/src`,** beyond the spec's `@pelen/kit/*/server`.

## Open risks for the driver

- **Prototype layout not inspected.** Task 2 Step 1 inventories it and maps by rule. If the prototype diverges materially from spec §1, the mapping needs a ruling before the port.
- **`scripts/build-template.mjs` not inspected.** The plan assumes it reads only dependency ranges from `demo/package.json`. If it derives template files from demo sources, Task 2 must stop and report, because a wholesale replacement would break `--check`.
- **Existing content may trip new rules:**
  - a tracked `auth.json` test fixture (G1);
  - `define:` in `site/vite.config.ts` (G6);
  - a `VITE_*KEY` example in docs (G6);
  - key-shaped examples in `site/`, `README.md` or `dist/` (G5, V2);
  - `node:sqlite` or `bun:sqlite` in rendered docs prose inside `site/dist` (G7).

  The standing rule is to fix the content. The `site/dist` prose case is the one most likely to need your ruling.
- **`prepack` on git-dependency installs.** `npm run guard` will run in a clone without `.git`; the engine skips G1 there and walks the filesystem for the rest.
- **`ci.yml` and `AGENTS.md` not inspected.** The YAML and rule text are exact for the parts added; the surrounding steps and rule numbering are edited in place.
## Driver Calibrations (verified against repo before Phase 3)

- **G6 (`site/vite.config.ts`):** `site/vite.config.ts:66` legitimately uses `define: { __PELEN_VERSION__, __PELEN_SITE_URL__ }`. Therefore G6 forbids any `define:` or `envPrefix:` in `demo/vite.config.ts`, forbids `envPrefix:` in `site/vite.config.ts`, and forbids secret-like keys or `process.env` secret reads inside `site/vite.config.ts` `define:` blocks.
- **G7 (`site/dist`):** Key shapes, canary strings, and secret env values are forbidden across ALL text files in both `demo/dist` and `site/dist`. The `node:sqlite` / `bun:sqlite` runtime-marker check applies to `demo/dist` (and JS/MJS files in `site/dist`), avoiding false positives on Markdown/llms documentation prose inside `site/dist`.
