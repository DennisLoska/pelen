import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { gzipSync } from "node:zlib";
import { ESLint } from "eslint";
import { afterEach, describe, expect, it } from "vitest";

interface Violation {
  rule: string;
  file: string;
  message: string;
}
interface PackedEntry {
  path: string;
  data: Buffer;
}
interface BundleOptions {
  canaries?: string[];
  env?: Record<string, string | undefined>;
}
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
  runStaticGuardrails(repoRoot?: string): {
    ok: boolean;
    violations: Violation[];
    skipped: string[];
  };
  runBundleGuardrails(
    bundleDir: string,
    options?: BundleOptions,
  ): { ok: boolean; violations: Violation[] };
  isForbiddenPackagePath(filePath: string): boolean;
  readDemoSentinel(repoRoot?: string): string;
  readTarballEntries(tgz: Buffer): PackedEntry[];
  scanPackedEntries(entries: PackedEntry[], options: { sentinel: string }): Violation[];
}

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const scriptPath = join(repoRoot, "scripts/guardrails.mjs");
const guardrails = (await import(
  pathToFileURL(scriptPath).href
)) as GuardrailsModule;

const body = "a1B2".repeat(6);
const fakeKeys = {
  anthropic: ["sk", "ant", body].join("-"),
  openai: ["sk", body].join("-"),
  google: `AIza${body}`,
  github: ["ghp", body].join("_"),
  githubPat: ["github", "pat", body].join("_"),
  privateKey: ["-----BEGIN", "RSA PRIVATE KEY-----"].join(" "),
} as const;
type FakeKeyName = keyof typeof fakeKeys;
const FIXTURE_SENTINEL = "fixture-demo-sentinel-0001";

const tempDirs: string[] = [];
afterEach(() => {
  for (const dir of tempDirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function makeTree(files: Record<string, string | Buffer>): string {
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
  "package.json": JSON.stringify({
    name: "@pelen/kit",
    files: ["dist", "skills", "README.md", "dist/**/*.js"],
  }),
  "demo/package.json": demoPackage(),
  "demo/.env.example": "ANTHROPIC_API_KEY=\nOPENAI_API_KEY=\nDEMO_HOST=127.0.0.1\n",
  "demo/shared/sentinel.ts": `export const DEMO_SENTINEL = "${FIXTURE_SENTINEL}";\n`,
  "demo/server/app.ts":
    'import { DEMO_SENTINEL } from "../shared/sentinel.ts";\nexport const baseline = DEMO_SENTINEL;\n',
  "demo/src/main.tsx":
    'import { DEMO_SENTINEL } from "../shared/sentinel.ts";\ndocument.documentElement.dataset.pelenDemo = DEMO_SENTINEL;\n',
  "demo/vite.config.ts":
    'import { defineConfig } from "vite";\nexport default defineConfig({ plugins: [] });\n',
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

const expectG7 = (violations: Violation[]) => {
  expect(violations.length).toBeGreaterThan(0);
  expect(violations.every((entry) => entry.rule === "G7")).toBe(true);
};

describe("G1 tracked secrets and runtime state", () => {
  it.each([
    ".env",
    "demo/.env",
    "demo/.env.local",
    "site/.env.production",
    "demo/data/pelenloth.db",
    "demo/app.sqlite",
    "demo/app.sqlite3",
    "demo/app.sqlite.bak",
    "demo/app.sqlite_backup",
    "x/app.db-wal",
    "x/app.db-shm",
    "x/app.db-journal",
    "auth.json",
    "demo/server/auth.json",
    "demo/data/.gitkeep",
    "demo/attachments/a.png",
    "demo/.verify/shot.png",
  ])("flags %s", (file) => {
    expect(guardrails.checkTrackedSecrets([file])).toEqual([
      expect.objectContaining({ rule: "G1", file }),
    ]);
  });

  it.each(["pr-media/0123456789ab/run/shots/after/tasks-light-390.png", "demo.webm", "docs/media/Intro.WEBM"])(
    "keeps Verification Media off code branches: %s",
    (file) => {
      expect(guardrails.checkTrackedSecrets([file])).toEqual([
        { rule: "G1", file, message: expect.stringContaining("npm run verify:publish-media") },
      ]);
    },
  );

  it("allows example env files and ordinary sources", () => {
    expect(
      guardrails.checkTrackedSecrets([
        ".env.example",
        "demo/.env.example",
        "demo/server/db/database.ts",
        "src/index.ts",
        "scripts/publish-media.mjs",
        "docs/pr-media/README.md",
        "site/public/logo.png",
      ]),
    ).toEqual([]);
  });
});

describe("G2 example env files", () => {
  it("flags secret-named variables that carry a value and ignores comments, empties and non-secret names", () => {
    const root = makeTree({
      "demo/.env.example":
        "OPENAI_API_KEY=abc\nDEMO_HOST=127.0.0.1\nexport GITHUB_TOKEN='x'\nGIT_AUTHOR_NAME=Pelen\n# SESSION_SECRET=commented\n",
      "site/env.example": 'SESSION_SECRET=\nOPENCODE_AUTH_FILE=""\n',
    });
    const violations = guardrails.checkEnvExamples(root, [
      "demo/.env.example",
      "site/env.example",
      "demo/README.md",
    ]);
    expect(violations.map((entry) => entry.file)).toEqual([
      "demo/.env.example:1",
      "demo/.env.example:3",
    ]);
    expect(violations.every((entry) => entry.rule === "G2")).toBe(true);
  });
});

describe("G3 zero tests in demo/", () => {
  it.each([
    "demo/tests/a.ts",
    "demo/src/__tests__/a.tsx",
    "demo/e2e/flow.ts",
    "demo/server/usage.test.ts",
    "demo/src/app.spec.tsx",
    "demo/src/data/fixture.test.ts",
    "demo/src/attachments/upload.spec.ts",
    "demo/vitest.config.ts",
    "demo/jest.config.js",
    "demo/playwright.config.ts",
  ])("flags %s", (file) => {
    const root = makeTree(cleanRepo({ [file]: "export {};\n" }));
    expect(guardrails.checkDemoZeroTests(root)).toEqual([
      expect.objectContaining({ rule: "G3", file }),
    ]);
  });

  it.each([
    { scripts: { test: "vitest run" } },
    { scripts: { "test:watch": "vitest" } },
    { devDependencies: { vitest: "^3.0.0" } },
    { devDependencies: { uvu: "^0.5.0" } },
    { devDependencies: { tap: "^20.0.0" } },
    { devDependencies: { jasmine: "^5.0.0" } },
    { devDependencies: { "jasmine-core": "^5.0.0" } },
    { devDependencies: { karma: "^6.0.0" } },
    { devDependencies: { "karma-jasmine": "^5.0.0" } },
    { devDependencies: { puppeteer: "^24.0.0" } },
    { dependencies: { "puppeteer-core": "^24.0.0" } },
    { devDependencies: { "@playwright/test": "^1.0.0" } },
    { devDependencies: { "@solidjs/testing-library": "^0.8.0" } },
    { devDependencies: { "solid-testing-library": "^0.3.0" } },
    { dependencies: { "@testing-library/dom": "^10.0.0" } },
  ])("flags demo/package.json %j", (extra) => {
    const root = makeTree(cleanRepo({ "demo/package.json": demoPackage(extra) }));
    expect(guardrails.checkDemoZeroTests(root)).toEqual([
      expect.objectContaining({ rule: "G3", file: "demo/package.json" }),
    ]);
  });

  it("passes a clean demo and ignores top-level runtime/build directories", () => {
    const root = makeTree(
      cleanRepo({
        "demo/node_modules/vitest/x.test.js": "",
        "demo/dist/a.test.js": "",
        "demo/data/b.test.ts": "",
        "demo/attachments/c.spec.ts": "",
        "demo/.verify/d.test.ts": "",
      }),
    );
    expect(guardrails.checkDemoZeroTests(root)).toEqual([]);
  });
});

describe("G4 npm publish exclusion", () => {
  const withFiles = (files: unknown): Record<string, string> =>
    cleanRepo({
      "package.json": JSON.stringify({ name: "@pelen/kit", files }),
    });

  it.each([
    ["demo"],
    ["demo/dist"],
    ["./site/"],
    ["."],
    ["*"],
    ["**/*.js"],
    [".env"],
  ])("flags files entry %s", (entry) => {
    const violations = guardrails.checkNpmExclusion(makeTree(withFiles(["dist", entry])));
    expect(violations).toEqual([expect.objectContaining({ rule: "G4", file: "package.json" })]);
  });

  it("flags a missing files allowlist", () => {
    const root = makeTree(cleanRepo({ "package.json": JSON.stringify({ name: "@pelen/kit" }) }));
    expect(guardrails.checkNpmExclusion(root)).toEqual([
      expect.objectContaining({ rule: "G4", file: "package.json" }),
    ]);
  });

  it.each([
    { private: false },
    { publishConfig: { access: "public" } },
    { bin: { demo: "x.js" } },
  ])("flags demo/package.json %j", (extra) => {
    const root = makeTree(cleanRepo({ "demo/package.json": demoPackage(extra) }));
    expect(guardrails.checkNpmExclusion(root)).toEqual([
      expect.objectContaining({ rule: "G4", file: "demo/package.json" }),
    ]);
  });

  it("flags a missing or malformed sentinel", () => {
    const missingExport = makeTree(
      cleanRepo({ "demo/shared/sentinel.ts": "export const OTHER = 1;\n" }),
    );
    expect(guardrails.checkNpmExclusion(missingExport)).toEqual([
      expect.objectContaining({ rule: "G4", file: "demo/shared/sentinel.ts" }),
    ]);

    const malformed = makeTree(
      cleanRepo({ "demo/shared/sentinel.ts": 'export const DEMO_SENTINEL = "short";\n' }),
    );
    expect(guardrails.checkNpmExclusion(malformed)).toEqual([
      expect.objectContaining({ rule: "G4", file: "demo/shared/sentinel.ts" }),
    ]);
  });

  it("flags unwired entry points", () => {
    const unwired = makeTree(
      cleanRepo({
        "demo/server/app.ts": "export {};\n",
        "demo/src/main.tsx": "export {};\n",
      }),
    );
    const violations = guardrails.checkNpmExclusion(unwired);
    expect(violations).toHaveLength(2);
    expect(violations.map((entry) => entry.file).sort()).toEqual([
      "demo/server/app.ts",
      "demo/src/main.tsx",
    ]);
    expect(violations.every((entry) => entry.rule === "G4")).toBe(true);
  });

  it("passes the clean fixture, including scoped dist globs", () => {
    expect(guardrails.checkNpmExclusion(makeTree(cleanRepo()))).toEqual([]);
  });
});

describe("G5 key shapes in demo/ and site/", () => {
  it("exports all six key shapes", () => {
    expect(Array.isArray(guardrails.KEY_SHAPES)).toBe(true);
    expect(guardrails.KEY_SHAPES).toHaveLength(6);
    for (const shape of guardrails.KEY_SHAPES) {
      expect(typeof shape.name).toBe("string");
      expect(shape.name.length).toBeGreaterThan(0);
      expect(shape.pattern).toBeInstanceOf(RegExp);
    }
    for (const key of Object.values(fakeKeys)) {
      expect(guardrails.KEY_SHAPES.some(({ pattern }) => pattern.test(key))).toBe(true);
    }
  });

  it.each(Object.keys(fakeKeys) as FakeKeyName[])(
    "flags a %s shaped value without echoing it",
    (name) => {
      const key = fakeKeys[name];
      const root = makeTree({ "demo/server/x.ts": `const value = "${key}";\n` });
      const violations = guardrails.checkSourceSecrets(root, ["demo/server/x.ts"]);
      expect(violations).toEqual([
        expect.objectContaining({ rule: "G5", file: "demo/server/x.ts" }),
      ]);
      expect(JSON.stringify(violations)).not.toContain(key);
    },
  );

  it("flags key shapes under site/ without echoing them", () => {
    const root = makeTree({ "site/src/x.ts": `const value = "${fakeKeys.google}";\n` });
    const violations = guardrails.checkSourceSecrets(root, ["site/src/x.ts"]);
    expect(violations).toEqual([expect.objectContaining({ rule: "G5", file: "site/src/x.ts" })]);
    expect(JSON.stringify(violations)).not.toContain(fakeKeys.google);
  });

  it("flags a private key header immediately after \\n inside a JS/JSON string literal", () => {
    const root = makeTree({
      "demo/server/pem.json": `{"pem":"\\n${fakeKeys.privateKey}\\n"}\n`,
    });
    const violations = guardrails.checkSourceSecrets(root, ["demo/server/pem.json"]);
    expect(violations).toEqual([
      expect.objectContaining({ rule: "G5", file: "demo/server/pem.json" }),
    ]);
    expect(JSON.stringify(violations)).not.toContain(fakeKeys.privateKey);
  });

  it("flags literal key shapes even inside regex literals or across division slashes", () => {
    const root = makeTree({
      "demo/server/re.ts": `const re = /${fakeKeys.anthropic}/;\n`,
      "demo/server/div.ts": `const ratio = a / b; const k = "${fakeKeys.openai}"; const z = c / d;\n`,
    });
    const violations = guardrails.checkSourceSecrets(root, [
      "demo/server/re.ts",
      "demo/server/div.ts",
    ]);
    expect(violations.map((entry) => entry.file).sort()).toEqual([
      "demo/server/div.ts",
      "demo/server/re.ts",
    ]);
    expect(violations.every((entry) => entry.rule === "G5")).toBe(true);
  });

  it("scans tracked files under dist/ and generated/ and only sniffs the first 8000 bytes for binary", () => {
    const padding = "a".repeat(8100);
    const root = makeTree({
      "demo/dist/leaked.js": `export const k = "${fakeKeys.openai}";\n`,
      "site/generated/leaked.ts": `export const g = "${fakeKeys.google}";\n`,
      "demo/server/late-nul.ts": Buffer.concat([
        Buffer.from(`// ${padding}\nconst k = "${fakeKeys.github}";\n`),
        Buffer.from([0]),
      ]),
    });
    const violations = guardrails.checkSourceSecrets(root, [
      "demo/dist/leaked.js",
      "site/generated/leaked.ts",
      "demo/server/late-nul.ts",
    ]);
    expect(violations.map((entry) => entry.file).sort()).toEqual([
      "demo/dist/leaked.js",
      "demo/server/late-nul.ts",
      "site/generated/leaked.ts",
    ]);
  });

  it("ignores hyphenated words, redactor regex sources and files outside demo/ and site/", () => {
    const root = makeTree({
      "demo/prompts/a.md":
        "See task-breakdown-prompt-template-v1 and risk-assessment-summary-table.\n",
      "demo/server/security/redact.ts":
        "const shapes = [/sk-ant-[A-Za-z0-9_-]{16,}/g, /sk-[A-Za-z0-9_-]{16,}/g, /AIza[0-9A-Za-z_-]{20,}/g, /ghp_[A-Za-z0-9]{20,}/g, /github_pat_[A-Za-z0-9_]{20,}/g, /-----BEGIN [A-Z ]*PRIVATE KEY-----/g];\n",
      "tests/x.ts": `const value = "${fakeKeys.openai}";\n`,
    });
    expect(
      guardrails.checkSourceSecrets(root, [
        "demo/prompts/a.md",
        "demo/server/security/redact.ts",
        "tests/x.ts",
      ]),
    ).toEqual([]);
  });
});

describe("G6 client exposure", () => {
  it.each([
    ["demo/.env.example", "VITE_OPENAI_API_KEY=\n"],
    ["site/src/x.ts", "export const token = import.meta.env.VITE_AUTH_TOKEN;\n"],
    ["site/src/y.ts", "export const secret = import.meta.env.VITE_SESSION_SECRET;\n"],
    ["demo/src/y.ts", "export const password = import.meta.env.VITE_DB_PASSWORD;\n"],
    ["demo/dist/leaked.js", "export const key = import.meta.env.VITE_API_KEY;\n"],
    ["site/generated/leaked.ts", "export const tok = import.meta.env.VITE_AUTH_TOKEN;\n"],
    ["demo/vite.config.ts", "export default { define: { __KEY__: '1' } };\n"],
    ["demo/vite.config.ts", 'export default { "define": { __X__: "1" } };\n'],
    ["demo/vite.config.ts", "export default { 'define': { __X__: '1' } };\n"],
    ["demo/vite.config.ts", "const define = {}; export default { define };\n"],
    ["demo/vite.config.ts", "const define = {}; export default { define, plugins: [] };\n"],
    ["demo/vite.config.ts", 'export default { envPrefix: "PUBLIC_" };\n'],
    ["demo/vite.config.ts", 'export default { "envPrefix": "PUBLIC_" };\n'],
    ["demo/vite.config.ts", "export default { 'envPrefix': 'PUBLIC_' };\n"],
    ["demo/vite.config.ts", 'const envPrefix = "PUBLIC_"; export default { envPrefix };\n'],
    ["site/vite.config.ts", 'export default { envPrefix: "PUBLIC_" };\n'],
    ["site/vite.config.ts", 'export default { "envPrefix": "PUBLIC_" };\n'],
    ["site/vite.config.ts", "export default { 'envPrefix': 'PUBLIC_' };\n"],
    ["site/vite.config.ts", 'const envPrefix = "PUBLIC_"; export default { envPrefix };\n'],
    ["site/vite.config.ts", "const define = {}; export default { define };\n"],
    ["site/vite.config.ts", "const define = {}; export default { define, plugins: [] };\n"],
    [
      "site/vite.config.ts",
      'export default { define: { __OPENAI_API_KEY__: JSON.stringify("x") } };\n',
    ],
    [
      "site/vite.config.ts",
      'export default { "define": { __OPENAI_API_KEY__: JSON.stringify("x") } };\n',
    ],
    [
      "site/vite.config.ts",
      "export default { 'define': { __VALUE__: JSON.stringify(process.env.MY_KEY) } };\n",
    ],
    [
      "site/vite.config.ts",
      'export default { define: { /* comment */ __OPENAI_API_KEY__: JSON.stringify("x") } };\n',
    ],
    [
      "site/vite.config.ts",
      'export default { define: { __OK__: "1",\n  // line comment\n  __SECRET_TOKEN__: JSON.stringify("x") } };\n',
    ],
    [
      "site/vite.config.ts",
      "export default { define: { __V__: JSON.stringify(process /* c */ .env /* c */ .MY_KEY) } };\n",
    ],
    [
      "site/vite.config.ts",
      'export default { define: { "process.env": process.env } };\n',
    ],
    [
      "site/vite.config.ts",
      "export default { define: { __ENV__: JSON.stringify(process.env) } };\n",
    ],
    [
      "site/vite.config.ts",
      "export default { define: { __VALUE__: JSON.stringify(process.env?.MY_KEY) } };\n",
    ],
    [
      "site/vite.config.ts",
      'export default { define: { __VALUE__: JSON.stringify(process.env["MY_KEY"]) } };\n',
    ],
    [
      "site/vite.config.ts",
      'export default { define: { __VALUE__: JSON.stringify(process.env?.["MY_TOKEN"]) } };\n',
    ],
    [
      "site/vite.config.ts",
      'export default { define: { __VALUE__: JSON.stringify(process.env.MY_KEY) } };\n',
    ],
    // Regex literals that look like comment openers must never hide a later property.
    [
      "demo/vite.config.ts",
      'const u = base.replace(/\\/*$/, "/");\nexport default { define: { __X__: "1" } };\n/* trailing */\n',
    ],
    [
      "demo/vite.config.ts",
      'const u = base.replace(/\\/*$/, "/");\nexport default { envPrefix: "PUBLIC_" };\n/* trailing */\n',
    ],
    [
      "demo/vite.config.ts",
      'const ok = /^https?:\\/\\//.test(u); export default { define: { __X__: "1" } };\n',
    ],
    [
      "demo/vite.config.ts",
      'const ok = /^https?:\\/\\//.test(u); export default { envPrefix: "PUBLIC_" };\n',
    ],
    ["demo/vite.config.ts", "export default { define /* c */ : { __X__: '1' } };\n"],
    ["demo/vite.config.ts", 'export default { ["define"]: { __X__: "1" } };\n'],
    ["demo/vite.config.ts", "export default { ['define']: { __X__: '1' } };\n"],
    ["demo/vite.config.ts", 'const config = {}; config["define"] = {}; export default config;\n'],
    ["demo/vite.config.ts", 'const config = {}; config.define = { __X__: "1" }; export default config;\n'],
    ["demo/vite.config.ts", 'const config = {}; config.envPrefix = "PUBLIC_"; export default config;\n'],
    ["demo/vite.config.ts", 'export default { ["envPrefix"]: "PUBLIC_" };\n'],
    ["site/vite.config.ts", 'const config = {}; config.define = { __X__: "1" }; export default config;\n'],
    ["site/vite.config.ts", 'const config = {}; config /* c */ .define /* c */ = { __X__: "1" }; export default config;\n'],
    ["site/vite.config.ts", 'const config = {}; config.envPrefix = "PUBLIC_"; export default config;\n'],
    [
      "site/vite.config.ts",
      'const u = base.replace(/\\/*$/, "/");\nexport default { define: { __OPENAI_API_KEY__: JSON.stringify("x") } };\n/* trailing */\n',
    ],
    [
      "site/vite.config.ts",
      'const u = base.replace(/\\/*$/, "/");\nexport default { envPrefix: "PUBLIC_" };\n/* trailing */\n',
    ],
    [
      "site/vite.config.ts",
      'const ok = /^https?:\\/\\//.test(u); export default { define: { __V__: JSON.stringify(process.env.MY_KEY) } };\n',
    ],
    [
      "site/vite.config.ts",
      'const ok = /^https?:\\/\\//.test(u); export default { envPrefix: "PUBLIC_" };\n',
    ],
    // Needs regex-aware comment stripping: the raw text alone is fooled by the brace in the comment.
    [
      "site/vite.config.ts",
      'const u = base.replace(/\\/*$/, "/");\nexport default { define: { /* } */ __SECRET_TOKEN__: "1" } };\n/* trailing */\n',
    ],
    [
      "site/vite.config.ts",
      'const u = base.replace(/\\/*$/, "/");\nexport default { define: { /* } */ __V__: process /* c */ .env /* c */ .MY_KEY } };\n/* trailing */\n',
    ],
    // Needs the raw text: a regex literal after ")" is not recognisable without a full parser.
    [
      "site/vite.config.ts",
      'if (u) /\\/*$/.test(u);\nexport default { define: { __V__: JSON.stringify(process.env.MY_KEY) } };\n/* trailing */\n',
    ],
    // A brace inside a regex literal must not close the define block early.
    [
      "site/vite.config.ts",
      'export default { define: { __A__: "x}".replace(/}/, ""), __V__: JSON.stringify(process.env.MY_KEY) } };\n',
    ],
    // Template literals: quotes inside the template never turn an interpolation into a string.
    [
      "site/vite.config.ts",
      'export default { define: { __K__: `"${process.env.OPENAI_API_KEY}"` } };\n',
    ],
    [
      "site/vite.config.ts",
      "export default { define: { __K__: `'${process.env.OPENAI_API_KEY}'` } };\n",
    ],
    [
      "site/vite.config.ts",
      'export default { define: { __K__: `${ok ? `"${process.env.OPENAI_API_KEY}"` : ""}` } };\n',
    ],
    [
      "site/vite.config.ts",
      'export default { define: { __K__: `"${process /* c */ .env}"` } };\n',
    ],
    [
      "site/vite.config.ts",
      'export default { define: { __K__: "a" + process.env.OPENAI_API_KEY + " :" } };\n',
    ],
    [
      "site/vite.config.ts",
      "export default { define: { __K__: JSON.stringify(process.env[name]) } };\n",
    ],
    [
      "site/vite.config.ts",
      "export default { define: { __K__: JSON.stringify(env.OPENAI_API_KEY) } };\n",
    ],
    [
      "site/vite.config.ts",
      "export default { define: { __K__: JSON.stringify(env?.OPENAI_API_KEY) } };\n",
    ],
    [
      "site/vite.config.ts",
      'export default { define: { __K__: JSON.stringify(env["OPENAI_API_KEY"]) } };\n',
    ],
    [
      "site/vite.config.ts",
      'export default { define: { __K__: `"${env.OPENAI_API_KEY}"` } };\n',
    ],
    // Dynamic bracket reads on env must fail closed.
    [
      "site/vite.config.ts",
      "export default { define: { __K__: JSON.stringify(env[name]) } };\n",
    ],
    [
      "site/vite.config.ts",
      "export default { define: { __K__: JSON.stringify(env?.[name]) } };\n",
    ],
    [
      "site/vite.config.ts",
      'export default { define: { __K__: JSON.stringify(env["OPENAI_" + "API_KEY"]) } };\n',
    ],
    [
      "site/vite.config.ts",
      "export default { define: { __K__: JSON.stringify(env[`${name}`]) } };\n",
    ],
    [
      "site/vite.config.ts",
      'export default { define: { __K__: `"${env[name]}"` } };\n',
    ],
    // Bare env references, spreads, and dotted/signed env reads inside site define must fail closed.
    [
      "site/vite.config.ts",
      'export default { define: { "process.env": env } };\n',
    ],
    [
      "site/vite.config.ts",
      "export default { define: { __ALL__: JSON.stringify(env) } };\n",
    ],
    [
      "site/vite.config.ts",
      "export default { define: { env } };\n",
    ],
    [
      "site/vite.config.ts",
      'export default { define: { __ALL__: `"${env}"` } };\n',
    ],
    [
      "site/vite.config.ts",
      'export default { define: { "process.env": { ...env } } };\n',
    ],
    [
      "site/vite.config.ts",
      "export default { define: { __ALL__: JSON.stringify({ ...env }) } };\n",
    ],
    [
      "site/vite.config.ts",
      "export default { define: { __ALL__: JSON.stringify(Bun.env) } };\n",
    ],
    [
      "site/vite.config.ts",
      "export default { define: { __ALL__: { ...Bun.env } } };\n",
    ],
    [
      "site/vite.config.ts",
      "export default { define: { __ALL__: JSON.stringify(import.meta.env) } };\n",
    ],
    [
      "site/vite.config.ts",
      "export default { define: { __ALL__: { ...import.meta.env } } };\n",
    ],
    [
      "site/vite.config.ts",
      "export default { define: { __ALL__: JSON.stringify(Bun /* c */ .env) } };\n",
    ],
    [
      "site/vite.config.ts",
      "export default { define: { __ALL__: JSON.stringify(import /* c */ .meta /* c */ .env) } };\n",
    ],
    [
      "site/vite.config.ts",
      "export default { define: { __K__: JSON.stringify(Bun.env.OPENAI_API_KEY) } };\n",
    ],
    [
      "site/vite.config.ts",
      "export default { define: { __K__: JSON.stringify(Bun.env[name]) } };\n",
    ],
    [
      "site/vite.config.ts",
      "export default { define: { __K__: JSON.stringify(import.meta.env.OPENAI_API_KEY) } };\n",
    ],
    [
      "site/vite.config.ts",
      "export default { define: { __K__: JSON.stringify(import.meta.env[name]) } };\n",
    ],
    [
      "site/vite.config.ts",
      "export default { define: { __K__: JSON.stringify([...env.OPENAI_API_KEY]) } };\n",
    ],
    [
      "site/vite.config.ts",
      "export default { define: { __K__: -env.SECRET_TOKEN } };\n",
    ],
    [
      "site/vite.config.ts",
      "export default { define: { __K__: +env.SECRET_TOKEN } };\n",
    ],
    // Arbitrary quoted keys and getter syntax inside define must be inspected.
    [
      "site/vite.config.ts",
      'export default { define: { "globalThis[\'OPENAI_API_KEY\']": JSON.stringify("x") } };\n',
    ],
    [
      "site/vite.config.ts",
      "export default { define: { 'globalThis[\"OPENAI_API_KEY\"]': JSON.stringify('x') } };\n",
    ],
    [
      "site/vite.config.ts",
      'export default { define: { "window[\\"SECRET_TOKEN\\"]": JSON.stringify("x") } };\n',
    ],
    [
      "site/vite.config.ts",
      'export default { define: { get OPENAI_API_KEY() { return JSON.stringify("x"); } } };\n',
    ],
    [
      "site/vite.config.ts",
      'export default { define: { __OK__: "1", get SECRET_TOKEN() { return JSON.stringify("x"); } } };\n',
    ],
    [
      "site/vite.config.ts",
      'export default { define: { get "globalThis[\'OPENAI_API_KEY\']"() { return JSON.stringify("x"); } } };\n',
    ],
    // A single backtick in a comment before define must not break rawViews template blanking.
    [
      "site/vite.config.ts",
      'if (u) /\\/*$/.test(u);\n// note: `\nexport default { define: { __A__: `}`, __V__: JSON.stringify(process.env.MY_KEY) } };\n/* trailing */\n',
    ],
    // Computed keys and spreads cannot be checked statically, so they fail closed.
    ["site/vite.config.ts", 'export default { define: { [name]: "1" } };\n'],
    [
      "site/vite.config.ts",
      'export default { define: { __OK__: "1", ["__OPENAI_API_" + "KEY__"]: "1" } };\n',
    ],
    ["site/vite.config.ts", "export default { define: { ...secrets } };\n"],
    ["site/vite.config.ts", 'export default { define: { __OK__: "1", ...secrets } };\n'],
    ["site/vite.config.ts", 'export default { define: { __OK__: "1", /* c */ ...secrets } };\n'],
    ["site/vite.config.ts", 'export default { ["define"]: { __X__: "1" } };\n'],
    ["site/vite.config.ts", "export default { ['define']: { __X__: '1' } };\n"],
    // Shorthand secret keys in site define must be caught even without a trailing colon.
    [
      "site/vite.config.ts",
      "const OPENAI_API_KEY = JSON.stringify(process.env.OPENAI_API_KEY);\nexport default { define: { OPENAI_API_KEY } };\n",
    ],
    [
      "site/vite.config.ts",
      'const __PELEN_VERSION__ = JSON.stringify("0.3.0");\nconst ANTHROPIC_API_KEY = JSON.stringify("x");\nexport default { define: { __PELEN_VERSION__, ANTHROPIC_API_KEY } };\n',
    ],
    // Regex character classes before define must never corrupt block brace matching.
    [
      "site/vite.config.ts",
      'if (u) /[/*]/.test(u);\nexport default { define: { __A__: "}", __V__: JSON.stringify(process.env.MY_KEY) } };\n/* trailing */\n',
    ],
    [
      "site/vite.config.ts",
      'if (u) /[//]/.test(u); export default { define: { __A__: "}", __V__: JSON.stringify(process.env.MY_KEY) } };\n',
    ],
    [
      "site/vite.config.ts",
      'const re = /[/*]/;\nexport default { define: { /* } */ __A__: "}", __V__: JSON.stringify(process.env.MY_KEY) } };\n/* trailing */\n',
    ],
    [
      "site/vite.config.ts",
      'foo(u) /[/*]/.test(u);\nexport default { define: { __A__: "}", __V__: JSON.stringify(process.env.MY_KEY) } };\n/* trailing */\n',
    ],
    // Computed getters, setters, async and generator methods must fail closed as dynamic entries.
    [
      "site/vite.config.ts",
      'export default { define: { get [name]() { return "1"; } } };\n',
    ],
    [
      "site/vite.config.ts",
      'export default { define: { __OK__: "1", get ["__OPENAI_API_" + "KEY__"]() { return "1"; } } };\n',
    ],
    [
      "site/vite.config.ts",
      'export default { define: { set [name](v) {} } };\n',
    ],
    [
      "site/vite.config.ts",
      'export default { define: { async [k]() { return "1"; } } };\n',
    ],
    [
      "site/vite.config.ts",
      'export default { define: { *[k]() { yield "1"; } } };\n',
    ],
    [
      "site/vite.config.ts",
      'export default { define: { __OK__: "1", async /* c */ * /* c */ [k]() { yield "1"; } } };\n',
    ],
    [
      "site/vite.config.ts",
      'export default { define: { get /* c */ [name]() { return "1"; } } };\n',
    ],
    // Logical assignment operators on config.define / config.envPrefix must be flagged.
    [
      "demo/vite.config.ts",
      'const config = {}; config.define ??= { __X__: "1" }; export default config;\n',
    ],
    [
      "demo/vite.config.ts",
      'const config = {}; config.define ||= { __X__: "1" }; export default config;\n',
    ],
    [
      "demo/vite.config.ts",
      'const config = {}; config.define &&= { __X__: "1" }; export default config;\n',
    ],
    [
      "demo/vite.config.ts",
      'const config = {}; config.envPrefix ??= "PUBLIC_"; export default config;\n',
    ],
    [
      "demo/vite.config.ts",
      'const config = {}; config.envPrefix ||= "PUBLIC_"; export default config;\n',
    ],
    [
      "demo/vite.config.ts",
      'const config = {}; config.envPrefix &&= "PUBLIC_"; export default config;\n',
    ],
    [
      "site/vite.config.ts",
      'const config = {}; config.define ??= { __X__: "1" }; export default config;\n',
    ],
    [
      "site/vite.config.ts",
      'const config = {}; config.define ||= { __X__: "1" }; export default config;\n',
    ],
    [
      "site/vite.config.ts",
      'const config = {}; config.define &&= { __X__: "1" }; export default config;\n',
    ],
    [
      "site/vite.config.ts",
      'const config = {}; config.envPrefix ??= "PUBLIC_"; export default config;\n',
    ],
    [
      "site/vite.config.ts",
      'const config = {}; config.envPrefix ||= "PUBLIC_"; export default config;\n',
    ],
    [
      "site/vite.config.ts",
      'const config = {}; config.envPrefix &&= "PUBLIC_"; export default config;\n',
    ],
    // Division after postfix ++/--, keyword property reads, TS non-null !, and trailing-dot numbers
    // must never be misclassified as regex literals that hide later entries or spreads.
    [
      "site/vite.config.ts",
      "export default { define: { __A__: a++ / (function() { return 1 / 2; })(), __V__: JSON.stringify(process.env.MY_KEY) } };\n",
    ],
    [
      "site/vite.config.ts",
      "export default { define: { __A__: (a++ / 2) + 1 / 2, ...extra } };\n",
    ],
    [
      "site/vite.config.ts",
      "export default { define: { __A__: obj.in / 2 + 1 / 2, __V__: JSON.stringify(process.env.MY_KEY) } };\n",
    ],
    [
      "site/vite.config.ts",
      "export default { define: { __A__: x! / 2 + 1 / 2, __V__: JSON.stringify(process.env.MY_KEY) } };\n",
    ],
    [
      "site/vite.config.ts",
      "export default { define: { __A__: 1. / 2 + 1 / 2, __V__: JSON.stringify(process.env.MY_KEY) } };\n",
    ],
    [
      "site/vite.config.ts",
      "export default { define: { __A__: obj.in / (function() { return 1 / 2; })(), __V__: JSON.stringify(process.env.MY_KEY) } };\n",
    ],
    [
      "site/vite.config.ts",
      "export default { define: { __A__: (obj.return / 2) + 1 / 2, ...extra } };\n",
    ],
    [
      "site/vite.config.ts",
      "export default { define: { __A__: x! / (function() { return 1 / 2; })(), __V__: JSON.stringify(process.env.MY_KEY) } };\n",
    ],
    [
      "site/vite.config.ts",
      "export default { define: { __A__: 1. / (function() { return 1 / 2; })(), __V__: JSON.stringify(process.env.MY_KEY) } };\n",
    ],
    [
      "site/vite.config.ts",
      "export default { define: { __A__: (a-- / 2) + 1 / 2, ...extra } };\n",
    ],
    [
      "site/vite.config.ts",
      "export default { define: { __A__: (1. / 2) + 1 / 2, ...extra } };\n",
    ],
    [
      "site/vite.config.ts",
      "export default { define: { __A__: (x! / 2) + 1 / 2, ...extra } };\n",
    ],
    // Non-regex rawBlockShape catches divisions after `}` even when the lexer allows a regex literal.
    [
      "site/vite.config.ts",
      "export default { define: { __A__: ({ a: 1 } / (function() { return 1 / 2; })()), __V__: JSON.stringify(process.env.MY_KEY) } };\n",
    ],
    // Unbalanced delimiters in define entries must fail closed.
    [
      "site/vite.config.ts",
      'export default { define: { __A__: (1 + 2, __B__: "ok" } };\n',
    ],
    [
      "site/vite.config.ts",
      'export default { define: { __A__: 1 + 2), __B__: "ok" } };\n',
    ],
  ])("flags %s", (file, content) => {
    const root = makeTree({ [file]: content });
    expect(guardrails.checkClientExposure(root, [file])).toEqual([
      expect.objectContaining({ rule: "G6", file }),
    ]);
  });

  it("allows non-secret VITE_ names, defineConfig, and non-secret site define values", () => {
    const root = makeTree(
      cleanRepo({
        "demo/src/x.ts": "export const title = import.meta.env.VITE_PUBLIC_TITLE;\n",
        "site/src/x.ts": "export const title = import.meta.env.VITE_PUBLIC_TITLE;\n",
        "site/vite.config.ts": [
          'import { defineConfig } from "vite";',
          'const base = process.env.PELEN_BASE ?? "/";',
          "export default defineConfig({",
          "  base,",
          "  define: {",
          '    __PELEN_VERSION__: JSON.stringify("0.3.0"),',
          '    __PELEN_SITE_URL__: JSON.stringify(process.env.PELEN_SITE_URL || "https://pelen.dev/"),',
          '    __PELEN_BASE__: JSON.stringify(process.env?.PELEN_BASE ?? "/"),',
          "  },",
          "  plugins: [],",
          "});",
          "",
        ].join("\n"),
      }),
    );
    expect(
      guardrails.checkClientExposure(root, [
        "demo/vite.config.ts",
        "demo/src/x.ts",
        "site/vite.config.ts",
        "site/src/x.ts",
      ]),
    ).toEqual([]);
  });

  it("allows regex literals, comments and static define entries without false positives", () => {
    const root = makeTree({
      "demo/vite.config.ts": [
        'import { defineConfig } from "vite";',
        "// It's fine to mention {braces}, [brackets] and ...dots in comments.",
        'const url = (process.env.DEMO_URL ?? "http://127.0.0.1/").replace(/\\/*$/, "/");',
        "const secure = /^https?:\\/\\//.test(url);",
        "/* block comment */",
        "export default defineConfig({ plugins: [], server: { host: url, strictPort: secure } });",
        "",
      ].join("\n"),
      "site/vite.config.ts": [
        'import { defineConfig, loadEnv } from "vite";',
        'const env = loadEnv("production", process.cwd(), "");',
        'const siteUrl = (process.env.PELEN_SITE_URL || "https://pelen.dev/").replace(/\\/+$/, "") + "/";',
        'const base = (env.PELEN_BASE ?? "/").replace(/\\/*$/, "/");',
        "const secure = /^https?:\\/\\//.test(siteUrl);",
        "const token = process.env.DEPLOY_TOKEN; // server-side only, outside the client replacements",
        "export default defineConfig({",
        "  base,",
        "  define: {",
        "    // Don't inline secrets here, [really], ...ever.",
        '    "process.env.NODE_ENV": JSON.stringify("production"),',
        '    "process.env": {},',
        "    __PELEN_SITE_URL__: JSON.stringify(siteUrl),",
        "    __PELEN_BASE__: JSON.stringify(env.PELEN_BASE),",
        '    __PELEN_PUBLIC_TITLE__: JSON.stringify(env["PUBLIC_TITLE"]),',
        '    __PELEN_OPT_TITLE__: JSON.stringify(env?.["PUBLIC_TITLE"]),',
        '    "globalThis[\'__PELEN_VERSION__\']": JSON.stringify("0.3.0"),',
        '    get __PELEN_GETTER__() { return JSON.stringify("0.3.0"); },',
        "    __PELEN_TITLE__: `\"${process.env.PELEN_TITLE}\"`,",
        '    __PELEN_ELLIPSIS__: JSON.stringify("..."),',
        "    __PELEN_MATRIX__: JSON.stringify([1, [2, 3]]),",
        "    __PELEN_SECURE__: String(secure && /^[a-z]{2}$/.test(base)),",
        "    /* block comment */",
        "  },",
        "  plugins: [token ? [] : []],",
        "});",
        "",
      ].join("\n"),
    });
    expect(
      guardrails.checkClientExposure(root, ["demo/vite.config.ts", "site/vite.config.ts"]),
    ).toEqual([]);
  });

  it("allows safe shorthand keys in site define", () => {
    const root = makeTree({
      "site/vite.config.ts":
        'const __PELEN_VERSION__ = JSON.stringify("0.3.0");\nexport default { define: { __PELEN_VERSION__ } };\n',
    });
    expect(guardrails.checkClientExposure(root, ["site/vite.config.ts"])).toEqual([]);
  });

  it("allows static modifier-named properties with array values and regex character classes before safe define", () => {
    const root = makeTree({
      "site/vite.config.ts": [
        "if (u) /[/*]/.test(u);",
        "const slash = /[//]/.test(u);",
        "export default {",
        "  define: {",
        '    __PELEN_BRACE__: "}",',
        "    get: [1, 2],",
        "    set: [3, 4],",
        "    async: [5, 6],",
        "    getValue: [7, 8],",
        "  },",
        "};",
        "/* trailing */",
        "",
      ].join("\n"),
    });
    expect(guardrails.checkClientExposure(root, ["site/vite.config.ts"])).toEqual([]);
  });

  it("allows equality checks on config.define/config.envPrefix and single backticks in comments before define", () => {
    const lineCommentRoot = makeTree({
      "demo/vite.config.ts":
        'const config = { plugins: [] };\nif (config.define === undefined && config.envPrefix == null) {}\nexport default config;\n',
      "site/vite.config.ts": [
        "// note: single ` backtick before define",
        "export default {",
        "  define: {",
        '    __PELEN_TITLE__: `"${process.env.PELEN_TITLE}"`,',
        "  },",
        "};",
        "",
      ].join("\n"),
    });
    expect(
      guardrails.checkClientExposure(lineCommentRoot, [
        "demo/vite.config.ts",
        "site/vite.config.ts",
      ]),
    ).toEqual([]);

    const blockCommentRoot = makeTree({
      "site/vite.config.ts": [
        "/* note: single ` backtick before define */",
        "export default {",
        "  define: {",
        '    __PELEN_TITLE__: `"${process.env.PELEN_TITLE}"`,',
        "  },",
        "};",
        "",
      ].join("\n"),
    });
    expect(guardrails.checkClientExposure(blockCommentRoot, ["site/vite.config.ts"])).toEqual([]);
  });

  it("handles 80-slash comment dividers before define without catastrophic backtracking", () => {
    const divider = "/".repeat(80);
    const root = makeTree({
      "demo/vite.config.ts": `export default {\n  ${divider}\n  define: { __X__: "1" },\n};\n`,
      "site/vite.config.ts": `export default {\n  ${divider}\n  define: { __PELEN_VERSION__: JSON.stringify("0.3.0") },\n};\n`,
    });
    const dirtySiteRoot = makeTree({
      "site/vite.config.ts": `export default {\n  ${divider}\n  define: { __OPENAI_API_KEY__: JSON.stringify("x") },\n};\n`,
    });

    const start = performance.now();
    const demoViolations = guardrails.checkClientExposure(root, ["demo/vite.config.ts"]);
    const cleanSiteViolations = guardrails.checkClientExposure(root, ["site/vite.config.ts"]);
    const dirtySiteViolations = guardrails.checkClientExposure(dirtySiteRoot, [
      "site/vite.config.ts",
    ]);
    const elapsedMs = performance.now() - start;

    expect(demoViolations).toEqual([
      expect.objectContaining({ rule: "G6", file: "demo/vite.config.ts" }),
    ]);
    expect(cleanSiteViolations).toEqual([]);
    expect(dirtySiteViolations).toEqual([
      expect.objectContaining({ rule: "G6", file: "site/vite.config.ts" }),
    ]);
    expect(elapsedMs).toBeLessThan(500);
  });

  it("allows safe divisions after postfix ops, keyword properties, non-null assertions, and trailing-dot numbers", () => {
    const root = makeTree({
      "site/vite.config.ts": [
        "export default {",
        "  define: {",
        "    __A__: a++ / (function() { return 1 / 2; })(),",
        "    __B__: (a-- / 2) + 1 / 2,",
        "    __C__: obj.in / 2 + obj.of / 2 + obj.return / 2,",
        "    __D__: x! / 2 + arr[0]! / 2 + fn()! / 2,",
        "    __E__: 1. / 2 + 0.5 / 2,",
        "    __F__: String(!/^[a-z]{2}$/.test(base) && x !== /^[a-z]+$/.source),",
        "  },",
        "};",
        "",
      ].join("\n"),
    });
    expect(guardrails.checkClientExposure(root, ["site/vite.config.ts"])).toEqual([]);
  });

  it("allows safe env property reads, pkg.version, and non-env identifiers in site define", () => {
    const root = makeTree({
      "site/vite.config.ts": [
        'import { defineConfig, loadEnv } from "vite";',
        'const env = loadEnv("production", process.cwd(), "");',
        'const pkg = { version: "0.3.0" };',
        'const my_env = "production";',
        'const obj = { env: "production" };',
        "export default defineConfig({",
        "  define: {",
        '    "process.env.NODE_ENV": JSON.stringify("production"),',
        "    __NODE_ENV__: JSON.stringify(process.env.NODE_ENV),",
        "    __BUN_ENV__: JSON.stringify(Bun.env.NODE_ENV),",
        "    __MODE__: JSON.stringify(import.meta.env.MODE),",
        "    __TITLE__: JSON.stringify(env.PUBLIC_TITLE),",
        '    __BRACKET_TITLE__: JSON.stringify(env["PUBLIC_TITLE"]),',
        "    __PELEN_VERSION__: JSON.stringify(pkg.version),",
        "    __MY_ENV__: JSON.stringify(my_env),",
        "    __A__: obj.env,",
        "    __OBJ_ENV__: JSON.stringify(obj.env),",
        '    __HYPHEN_RAW__: "my-env",',
        '    __HYPHEN__: JSON.stringify("my-env"),',
        "  },",
        "});",
        "",
      ].join("\n"),
    });
    expect(guardrails.checkClientExposure(root, ["site/vite.config.ts"])).toEqual([]);
  });

  it("passes the real site/vite.config.ts", () => {
    expect(guardrails.checkClientExposure(repoRoot, ["site/vite.config.ts"])).toEqual([]);
  });
});

describe("G7 built bundle", () => {
  const bundle = (content: string): string =>
    makeTree({ "index.html": "<html></html>", "assets/index.js": content });

  it("passes a clean bundle", () => {
    const dir = bundle("console.log('task-breakdown-prompt-template-v1');");
    expect(guardrails.checkBundle(dir, { env: {} })).toEqual([]);
    expect(guardrails.runBundleGuardrails(dir, { env: {} })).toEqual({
      ok: true,
      violations: [],
    });
  });

  const dirtyCases: [string, string, BundleOptions][] = [
    ["a key shape", fakeKeys.anthropic, {}],
    ["the canary variable name", "PELEN_CANARY_SECRET", {}],
    ["a pelen-canary marker", ["pelen", "canary", "anything"].join("-"), {}],
    [
      "an explicit canary",
      "custom-canary-value-0001",
      { canaries: ["custom-canary-value-0001"] },
    ],
    [
      "a secret-named env value",
      "local-secret-value-123",
      { env: { OPENAI_API_KEY: "local-secret-value-123" } },
    ],
    ["node:sqlite", 'import("node:sqlite")', {}],
    ["bun:sqlite", 'import("bun:sqlite")', {}],
  ];

  it.each(dirtyCases)("flags %s", (_label, content, options) => {
    const violations = guardrails.checkBundle(bundle(`const leaked = "${content}";`), {
      env: {},
      ...options,
    });
    expectG7(violations);
  });

  it("scans HTML, JS, and CSS bundle assets", () => {
    const html = makeTree({
      "index.html": `<script>const leaked = "${fakeKeys.google}";</script>`,
    });
    const htmlViolations = guardrails.checkBundle(html, { env: {} });
    expectG7(htmlViolations);
    expect(htmlViolations.some((entry) => entry.file.endsWith("/index.html"))).toBe(true);

    const css = makeTree({
      "assets/index.css": `.x::after { content: "${["pelen", "canary", "css"].join("-")}"; }`,
    });
    const cssViolations = guardrails.checkBundle(css, { env: {} });
    expectG7(cssViolations);
    expect(cssViolations.some((entry) => entry.file.endsWith("/assets/index.css"))).toBe(true);

    const js = makeTree({ "assets/index.js": 'const db = "bun:sqlite";' });
    expectG7(guardrails.checkBundle(js, { env: {} }));
  });

  it("ignores short or non-secret-named env values", () => {
    const dir = bundle('const text = "short-value and Pelenloth Dev";');
    expect(
      guardrails.checkBundle(dir, {
        env: {
          API_KEY: "short-value",
          GIT_AUTHOR_NAME: "Pelenloth Dev",
          HOME_TITLE: "short-value and Pelenloth Dev",
        },
      }),
    ).toEqual([]);
  });

  it.each(["demo/dist", "out", "site/dist/nested", "site/dist-preview"])(
    "flags sqlite specifiers in every text asset of %s",
    (bundlePath) => {
      const root = makeTree({
        [`${bundlePath}/index.html`]: '<script type="module">import("node:sqlite")</script>',
        [`${bundlePath}/assets/a.js.map`]: '{"sourcesContent":["import \\"node:sqlite\\";"]}',
        [`${bundlePath}/a.css`]: '.x::after { content: "node:sqlite"; }',
        [`${bundlePath}/assets/b.js`]: 'import("bun:sqlite");',
        [`${bundlePath}/assets/c.mjs`]: 'import "bun:sqlite";',
        [`${bundlePath}/assets/d.cjs`]: 'require("node:sqlite");',
        [`${bundlePath}/meta.json`]: '{"driver":"bun:sqlite"}',
        [`${bundlePath}/notes.txt`]: "Uses node:sqlite.",
        [`${bundlePath}/clean.js`]: "export {};",
      });
      const violations = guardrails.checkBundle(join(root, bundlePath), { env: {} });
      expect(violations.every((entry) => entry.rule === "G7")).toBe(true);
      expect(violations.map((entry) => entry.file.split(`/${bundlePath}/`).pop()).sort()).toEqual([
        "a.css",
        "assets/a.js.map",
        "assets/b.js",
        "assets/c.mjs",
        "assets/d.cjs",
        "index.html",
        "meta.json",
        "notes.txt",
      ]);
    },
  );

  it("allows sqlite specifier prose in site/dist docs while flagging scripts and keys/canaries everywhere", () => {
    const siteDist = (files: Record<string, string>): string =>
      join(
        makeTree(
          Object.fromEntries(
            Object.entries(files).map(([path, content]) => [`site/dist/${path}`, content]),
          ),
        ),
        "site/dist",
      );

    const cleanDocs = siteDist({
      "llms-full.txt": "Connect with node:sqlite or bun:sqlite when running locally.\n",
      "guide.md": "Use node:sqlite (or bun:sqlite) behind the adapter.\n",
      "docs/index.html": "<p>Supports <code>node:sqlite</code> and <code>bun:sqlite</code>.</p>\n",
    });
    expect(guardrails.checkBundle(cleanDocs, { env: {} })).toEqual([]);
    expect(guardrails.checkBundle(`${cleanDocs}/`, { env: {} })).toEqual([]);

    const dirtyScripts = siteDist({
      "guide.md": "Use node:sqlite behind the adapter.\n",
      "assets/index.js": 'import("node:sqlite");',
      "assets/worker.mjs": 'import "node:sqlite";',
      "assets/legacy.cjs": 'require("bun:sqlite");',
    });
    const scriptViolations = guardrails.checkBundle(dirtyScripts, { env: {} });
    expect(scriptViolations.every((entry) => entry.rule === "G7")).toBe(true);
    expect(scriptViolations.map((entry) => entry.file.split("/").pop()).sort()).toEqual([
      "index.js",
      "legacy.cjs",
      "worker.mjs",
    ]);

    const dirtyDocs = siteDist({
      "guide.md": `Leaked ${fakeKeys.openai}`,
      "llms-full.txt": `Marker ${["pelen", "canary", "docs"].join("-")}`,
      "docs/index.html": `<p>${fakeKeys.google}</p>`,
    });
    const violations = guardrails.checkBundle(dirtyDocs, { env: {} });
    expect(violations).toHaveLength(3);
    expect(violations.every((entry) => entry.rule === "G7")).toBe(true);
    expect(
      violations.map((entry) => entry.file.split("/").pop()).sort(),
    ).toEqual(["guide.md", "index.html", "llms-full.txt"]);
    expect(JSON.stringify(violations)).not.toContain(fakeKeys.openai);
    expect(JSON.stringify(violations)).not.toContain(fakeKeys.google);
  });

  it("fails on a missing or empty bundle directory", () => {
    const empty = makeTree({});
    const emptyResult = guardrails.runBundleGuardrails(empty, { env: {} });
    expect(emptyResult.ok).toBe(false);
    expect(emptyResult.violations).toEqual([expect.objectContaining({ rule: "G7" })]);

    const missingResult = guardrails.runBundleGuardrails(join(empty, "missing"), { env: {} });
    expect(missingResult.ok).toBe(false);
    expect(missingResult.violations).toEqual([expect.objectContaining({ rule: "G7" })]);
  });
});

describe("runStaticGuardrails on fixtures", () => {
  it("passes a clean checkout-less tree and reports G1 as skipped", () => {
    const result = guardrails.runStaticGuardrails(makeTree(cleanRepo()));
    expect(result.violations).toEqual([]);
    expect(result.ok).toBe(true);
    expect(result.skipped).toEqual(["G1"]);
  });

  it("skips only top-level build and dependency directories outside a Git checkout", () => {
    const leak = `export const value = "${fakeKeys.google}";\n`;
    const root = makeTree(
      cleanRepo({
        "demo/src/generated/a.ts": leak,
        "demo/src/dist/b.ts": leak,
        "demo/server/coverage/c.ts": leak,
        "site/src/node_modules/d.ts": leak,
        "demo/node_modules/pkg/e.js": leak,
        "demo/dist/f.js": leak,
        "site/dist/g.js": leak,
        "site/generated/h.ts": leak,
      }),
    );
    const result = guardrails.runStaticGuardrails(root);
    expect(result.skipped).toEqual(["G1"]);
    expect(result.violations.map((entry) => `${entry.rule} ${entry.file}`).sort()).toEqual([
      "G5 demo/server/coverage/c.ts",
      "G5 demo/src/dist/b.ts",
      "G5 demo/src/generated/a.ts",
      "G5 site/src/node_modules/d.ts",
    ]);
  });

  it("aggregates violations across rules", () => {
    const root = makeTree(
      cleanRepo({
        "demo/server/usage.test.ts": "",
        "demo/server/x.ts": `const value = "${fakeKeys.google}";\n`,
      }),
    );
    const result = guardrails.runStaticGuardrails(root);
    expect(result.ok).toBe(false);
    const rules = result.violations.map((entry) => entry.rule);
    expect(rules).toEqual(expect.arrayContaining(["G3", "G5"]));
  });
});

describe("CLI", () => {
  const run = (args: string[]) =>
    spawnSync("node", [scriptPath, ...args], { encoding: "utf8" });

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

  it("executes when invoked through a symlinked path", () => {
    const linkDir = makeTree({});
    const symlinkPath = join(linkDir, "guardrails-link.mjs");
    symlinkSync(scriptPath, symlinkPath);
    const clean = makeTree({ "index.js": "export {};" });
    const dirty = makeTree({ "index.js": `const leaked = "${fakeKeys.openai}";` });

    const passed = spawnSync("node", [symlinkPath, "--require-bundle", "--bundle", clean], {
      encoding: "utf8",
    });
    expect(passed.status).toBe(0);
    expect(passed.stdout).toContain("Guardrails passed.");

    const failed = spawnSync("node", [symlinkPath, "--require-bundle", "--bundle", dirty], {
      encoding: "utf8",
    });
    expect(failed.status).toBe(1);
    expect(failed.stderr).toContain("G7");
  });
});

describe("V1 forbidden package paths", () => {
  it.each([
    "demo/package.json",
    "demo/server/app.ts",
    "site/index.html",
    "src/index.ts",
    "tests/a.test.ts",
    "dist/data/app.db",
    "dist/x.sqlite",
    "dist/x.sqlite3",
    "dist/x.sqlite.bak",
    "dist/x.sqlite_backup",
    "dist/x.db-wal",
    "dist/x.db-shm",
    "dist/x.db-journal",
    ".env",
    "dist/.env.local",
    "dist/auth.json",
    "pelen-kit-1.0.0.tgz",
    "dist/a.test.js",
    "dist\\a.spec.mjs",
  ])("forbids %s", (file) => {
    expect(guardrails.isForbiddenPackagePath(file)).toBe(true);
  });

  it.each([
    "dist/index.js",
    "dist/demo/index.js",
    "README.md",
    "package.json",
    "skills/pelen/SKILL.md",
  ])("allows %s", (file) => {
    expect(guardrails.isForbiddenPackagePath(file)).toBe(false);
  });

  it("lists demo/ and site/ as forbidden prefixes", () => {
    expect(guardrails.PACKAGE_FORBIDDEN_PREFIXES).toEqual(
      expect.arrayContaining(["demo/", "site/", "src/", "tests/"]),
    );
  });
});

describe("V2 tarball content scan", () => {
  it("reads entries and strips the package/ prefix", () => {
    const entries = guardrails.readTarballEntries(
      tarball({ "dist/index.js": "export {};", "README.md": "# kit" }),
    );
    expect(entries.map((entry) => entry.path)).toEqual(["dist/index.js", "README.md"]);
    expect(entries[0]?.data.toString("utf8")).toBe("export {};");
  });

  it("flags the Demo Sentinel and key shapes, skips binary entries, and only sniffs the first 8000 bytes", () => {
    const entries = guardrails.readTarballEntries(
      tarball({
        "dist/index.js": `export const leaked = "${FIXTURE_SENTINEL}";`,
        "README.md": `token ${fakeKeys.github}`,
        "dist/logo.bin": Buffer.concat([
          Buffer.from([0, 1, 2]),
          Buffer.from(FIXTURE_SENTINEL),
        ]),
        "dist/late-nul.js": Buffer.concat([
          Buffer.from(`// ${"a".repeat(8100)}\nexport const x = "${FIXTURE_SENTINEL}";\n`),
          Buffer.from([0]),
        ]),
        "dist/clean.js": "export const ok = true;",
      }),
    );
    const violations = guardrails.scanPackedEntries(entries, { sentinel: FIXTURE_SENTINEL });
    expect(violations.map((entry) => `${entry.rule} ${entry.file}`)).toEqual([
      "V2 dist/index.js",
      "V2 README.md",
      "V2 dist/late-nul.js",
    ]);
    expect(JSON.stringify(violations)).not.toContain(fakeKeys.github);
    expect(JSON.stringify(violations)).not.toContain(FIXTURE_SENTINEL);
  });

  it("reads the real Demo Sentinel and rejects a malformed fixture", () => {
    expect(guardrails.readDemoSentinel(repoRoot)).toMatch(/^pelen-demo-sentinel-[0-9a-f]{12}$/);
    const malformed = makeTree({
      "demo/shared/sentinel.ts": 'export const DEMO_SENTINEL = "short";\n',
    });
    expect(() => guardrails.readDemoSentinel(malformed)).toThrow();
  });

  it("finds verify-package wired to the shared helpers without duplicates", () => {
    const verifyPackage = readFileSync(join(repoRoot, "scripts/verify-package.mjs"), "utf8");
    expect(verifyPackage).toMatch(/from\s+["']\.\/guardrails\.mjs["']/);
    expect(verifyPackage).toContain("packedPaths.filter(isForbiddenPackagePath)");
    expect(verifyPackage).toContain("scanPackedEntries(");
    expect(verifyPackage).toContain("readTarballEntries(");
    expect(verifyPackage).toContain("readDemoSentinel(");
    expect(verifyPackage).toMatch(
      /const leaks = scanPackedEntries\(\s*readTarballEntries\([^)]*\),\s*\{\s*sentinel: readDemoSentinel\([^)]*\),?\s*\}\s*,?\s*\);/,
    );
    expect(verifyPackage).toMatch(/if \(leaks\.length > 0\) \{(?:(?!\n {4}\})[\s\S])*?\bthrow new Error\(/);
    expect(verifyPackage).not.toContain("function isForbiddenPath(");
    expect(verifyPackage).not.toContain("const FORBIDDEN_PREFIXES");
  });
});

describe("live repository policy", () => {
  it("passes static guardrails on the repository checkout", () => {
    expect(guardrails.runStaticGuardrails(repoRoot)).toEqual({
      ok: true,
      violations: [],
      skipped: [],
    });
  });

  it("wires guard scripts into package.json lifecycle hooks", () => {
    const pkg = JSON.parse(readFileSync(join(repoRoot, "package.json"), "utf8")) as {
      scripts?: Record<string, string>;
    };
    expect(pkg.scripts?.guard).toBe("node scripts/guardrails.mjs");
    expect(pkg.scripts?.["guard:bundle"]).toBe("node scripts/guardrails.mjs --require-bundle");
    expect(pkg.scripts?.prepack).toBe("npm run guard");
    expect(pkg.scripts?.prepublishOnly).toContain("npm run guard");
  });

  it("gitignores demo runtime state and secrets", () => {
    const lines = readFileSync(join(repoRoot, ".gitignore"), "utf8")
      .split(/\r?\n/)
      .map((line) => line.trim());
    for (const pattern of [
      "demo/.env",
      "demo/.env.*",
      "!demo/.env.example",
      "demo/data/",
      "demo/*.db*",
      "demo/**/*.sqlite*",
      "demo/attachments/",
      "demo/.verify/",
      "demo/bun.lock*",
    ]) {
      expect(lines, `expected .gitignore to contain ${pattern}`).toContain(pattern);
    }
  });

  it("eslint config enforces demo boundary, zero-test imports, and server logging", async () => {
    const eslint = new ESLint({ cwd: repoRoot });

    for (const path of [
      "demo/data/state.ts",
      "demo/attachments/state.ts",
      "demo/.verify/state.ts",
    ]) {
      expect(await eslint.isPathIgnored(path), `expected eslint to ignore ${path}`).toBe(true);
    }

    const restrictedImports = async (filePath: string, specifier: string) => {
      const [result] = await eslint.lintText(
        `import value from "${specifier}";\nexport const used = value;\n`,
        { filePath },
      );
      return result?.messages.map((message) => message.ruleId) ?? [];
    };

    for (const filePath of ["demo/src/app.ts", "demo/shared/x.ts", "demo/src/app.mjs"]) {
      for (const specifier of [
        "../server/app",
        "/server/app.ts",
        "node:fs",
        "bun:sqlite",
        "bun",
        "fs",
        "fs/promises",
        "path",
        "crypto",
        "process",
        "child_process",
        "@pelen/kit/server",
        "@pelen/kit/chat/server",
        "@pelen/kit/ai/fs",
        "@pelen/kit/system/native",
        "../../src/index.ts",
        "vitest",
        "@pelen/kit/testing",
      ]) {
        expect(
          await restrictedImports(filePath, specifier),
          `expected eslint to restrict ${filePath} from importing ${specifier}`,
        ).toContain("no-restricted-imports");
      }
    }

    for (const specifier of [
      "vitest",
      "vitest-axe",
      "jest",
      "mocha",
      "playwright",
      "solid-testing-library",
      "jsdom",
      "happy-dom",
      "uvu",
      "tap",
      "jasmine",
      "karma",
      "puppeteer",
      "node:test",
      "bun:test",
      "@playwright/test",
      "@testing-library/dom",
      "@pelen/kit/testing",
    ]) {
      expect(
        await restrictedImports("demo/server/app.ts", specifier),
        `expected eslint to restrict demo from importing ${specifier}`,
      ).toContain("no-restricted-imports");
    }

    expect(
      await restrictedImports("site/src/helper.mjs", "../../src/index.ts"),
      "expected eslint to restrict site .mjs files from importing ../../src/",
    ).toContain("no-restricted-imports");

    const ruleIds = async (filePath: string, source: string) => {
      const [result] = await eslint.lintText(source, { filePath });
      return result?.messages.map((message) => message.ruleId) ?? [];
    };

    for (const filePath of ["demo/src/app.ts", "demo/shared/x.ts"]) {
      const typeOnlyRules = await ruleIds(
        filePath,
        'import type { AppRouter } from "../../server/trpc.ts";\nexport type Router = AppRouter;\n',
      );
      expect(
        typeOnlyRules,
        `expected eslint to allow whole-declaration type-only imports from demo/server in ${filePath}`,
      ).not.toContain("no-restricted-imports");
      expect(
        typeOnlyRules,
        `expected eslint to allow whole-declaration type-only imports without side-effect errors in ${filePath}`,
      ).not.toContain("@typescript-eslint/no-import-type-side-effects");

      expect(
        await ruleIds(
          filePath,
          'import { type AppRouter } from "../server/trpc.ts";\nexport type Router = AppRouter;\n',
        ),
        `expected eslint to reject inline type import side effects in ${filePath}`,
      ).toContain("@typescript-eslint/no-import-type-side-effects");

      for (const globalName of ["process", "Bun", "Deno"]) {
        expect(
          await ruleIds(filePath, `export const value = ${globalName};\n`),
          `expected eslint to restrict global ${globalName} in ${filePath}`,
        ).toContain("no-restricted-globals");
      }
    }

    expect(
      await ruleIds("demo/server/app.ts", 'console.log("x");\nexport {};\n'),
      "expected no-console to be enabled for demo/server files",
    ).toContain("no-console");
    expect(
      await ruleIds("demo/server/app.mjs", 'console.log("x");\nexport {};\n'),
      "expected no-console to be enabled for demo/server .mjs files",
    ).toContain("no-console");
    expect(
      await ruleIds("demo/server/security/redact.ts", 'console.log("x");\nexport {};\n'),
      "expected no-console to be relaxed for redact.ts",
    ).not.toContain("no-console");
    expect(
      await ruleIds("demo/server/main.ts", 'console.log("x");\nexport {};\n'),
      "expected no-console to be relaxed for main.ts",
    ).not.toContain("no-console");
  });
});
