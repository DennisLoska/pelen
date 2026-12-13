# Runtime-agnostic Core Implementation Plan

> **For agentic workers:** REQUIRED SKILL: invoke the dispatch skill via the skill tool to implement this plan task-by-task. Execution is subagent-driven only: never execute inline. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make every `web` Entry Point of `@pelen/kit` Web-standard (Node, Bun, Deno, Cloudflare Workers without `nodejs_compat`, Vercel Edge), move filesystem/OS/subprocess features into three capability-named Host Entry Points (`@pelen/kit/ai/fs`, `@pelen/kit/eval/fs`, `@pelen/kit/system/native`), add the Env Source / Credential Source seam, enforce it with a manifest-driven boundary test plus tarball consumers on Bun, Deno and an edge bundle, and document the Runtimes (issue #87, spec `docs/specs/2026-12-10-runtime-agnostic-core-design.md`, ADR-0015).
**Auto-approved:** auto-approve: true
**Architecture:** `scripts/lib/entry-points.mjs` (Entry Point Manifest) classifies 17 Entry Points as `web`/`host` and drives the boundary test, the `package.json#exports` sync test, `verify-package.mjs` and the Runtimes docs matrix. A shrinking `KNOWN_VIOLATIONS` ledger lets the strict boundary test land first; each move task deletes its ledger lines; the ledger is removed when empty. Environment access goes only through `src/ai/env.ts`. A dependency-free import-graph walker (`scripts/lib/import-graph.mjs`) proves the packed tarball is leak-free on Node (dist), Bun and Deno; esbuild `platform: "neutral"` + a Web-globals-only `node:vm` run proves the edge bundle.
**Tech Stack:** TypeScript 6 (NodeNext, strict), Vitest 5 (`node` project), Node 22/24, Bun ≥1.2, Deno 2.x, esbuild 0.28.2 (pinned devDependency), GitHub Actions.
---

## Conventions for every task

- Work in the existing worktree on branch `dx/87-runtime-agnostic`; never touch `/home/dennis/work/pelen`. Never `npm publish`, never bump the version.
- Green gate at every commit: `npm run build && npx vitest run --project node` and `npm run typecheck`.
- Public-API snapshot updates: `npm run build && npx vitest run --project node tests/public-api.test.ts -u`, then review `git diff tests/__snapshots__/public-api.test.ts.snap` (only the intended keys may change).
- Skills edits: after editing any `skills/*/SKILL.md`, run `npm run skills:write` (regenerates `src/skills/data.ts`; `npm run build` runs `build-skills --check`). Each `SKILL.md` must stay < 12000 bytes (`wc -c skills/*/SKILL.md`).
- Canary secrets are fake strings only (`sk-test-…`). Servers bind `127.0.0.1` on port `0`.
- Every commit message ends with a blank line and `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.
- New/moved public APIs carry full TSDoc: summary, `@param`, `@returns`, `@throws` (when it throws), `@default` on option fields, and an `@example` that compiles against the public specifiers.
- One-row-per-entry edits in `package.json#exports`, the manifest, `site/tsconfig.json`, `site/vite.config.ts` and `REQUIRED_FILES` (includes #86 `testing`, ready for #84 `server`).
- Ledger tasks (T2–T9) share `tests/boundaries.test.ts`, `package.json` and `tests/public-api.test.ts`: run them serially in the shared checkout (or in `isolation: "worktree"` and rebase).

## File Structure

| Path | Action | Responsibility |
| --- | --- | --- |
| `scripts/lib/entry-points.mjs` / `.d.mts` | Create | Entry Point Manifest (14 rows in T1, 17 after T8) + helpers `publicSpecifier`, `entryPointForSourcePath`, `distEntryFile` |
| `tests/scripts/entry-points.test.ts` | Create | Manifest ↔ `package.json#exports` sync, srcDir existence, host nesting, `tsconfig.web.json` sync |
| `tests/boundaries.test.ts` | Modify | Manifest-derived areas, builtin + Node-globals detection, web→host rule, `KNOWN_VIOLATIONS` ledger (removed in T9) |
| `src/ai/env.ts` | Create | `EnvSource`, `readEnv`, `CredentialSource`, `CredentialSourceContext`, internal detection, `envAccessDenied`, `withProcessEnvMasked` |
| `src/ai/errors.ts` | Modify | `PelenErrorOptions.hint` appended to message; `PelenError.hint` |
| `src/ai/types.ts`, `src/ai/builder.ts`, `src/ai/config.ts`, `src/ai/router/router.ts` | Modify | `RouterConfig.env`, builder `.env()`, provider `env`/`credentialSource`, `authFile?: never` + runtime rejection, `globalThis.crypto.randomUUID` |
| `src/ai/providers/credentials.ts`, `src/ai/providers/index.ts` | Modify | Credential order `apiKey → env → credentialSource`, missing-key diagnostics, no file access |
| `src/ai/transports/openai-chat.ts` | Modify | `withProcessEnvMasked("OPENAI_CUSTOM_HEADERS", …)` |
| `src/ai/fs/{index,home,opencode-auth,prompts}.ts`, `src/ai/fs/cooldowns/{file,lock}.ts` | Create/Move | Host Entry Point `@pelen/kit/ai/fs` |
| `src/eval/server/body.ts` | Create | `readTextCapped`, `utf8ByteLength` (Web streams, no `Buffer`) |
| `src/eval/fs/{index,file-store}.ts` | Create/Move | Host Entry Point `@pelen/kit/eval/fs` |
| `src/system/native/{index,types,sampler,probe,os-utils,macos,linux,linux-parsers,gpu}.ts` | Create/Move | Host Entry Point `@pelen/kit/system/native` |
| `src/system/server/{index,types,sampler}.ts` | Modify | Probe-required `createSystemSampler`, native types removed |
| `tsconfig.web.json` | Create | `types: []` typecheck of web srcDirs (except `ui`) |
| `scripts/lib/import-graph.mjs` / `.d.mts` | Create | Dependency-free ESM/d.ts import-graph walker |
| `tests/scripts/import-graph.test.ts`, `tests/fixtures/node-leak/{index.js,lib/inner.js}` | Create | Walker unit tests + shared leak canary |
| `scripts/lib/runtime-flags.mjs` / `.d.mts`, `tests/scripts/runtime-flags.test.ts` | Create | `--runtimes`, `--require-runtimes`, `--runtime-only`, `--bun` parsing/selection |
| `scripts/consumers/{canary.mjs,runtime-smoke.mjs,edge-worker.mjs,bun-consumer.mjs,deno-consumer.ts}` | Create | Shared smoke + per-runtime consumer harnesses |
| `scripts/verify-package.mjs` | Modify | Flags, dist web-graph check, Edge/Bun-only/Deno consumers, moved-symbol sources |
| `tests/helpers/runtime.ts`, `tests/helpers/runtime.test.ts` | Create | `currentRuntime()`, `scriptRunnerArgs()` |
| `tests/ai/security.test.ts` | Modify | Cold-import test runs a temp `.mjs` with the runtime-appropriate runner |
| `.github/workflows/ci.yml`, `.github/workflows/release.yml`, `tests/workflows.test.ts` | Modify | Edge/Bun-only/Deno verification + Deno job |
| `package.json` | Modify | 3 exports, `engines`, keywords, `test:deno`, `typecheck`, `esbuild` devDependency |
| `site/content/runtimes.md`, `site/src/routes/runtimes.tsx`, `tests/site/runtimes-doc.test.ts` | Create | Runtimes page + manifest-checked matrix |
| `site/src/app.tsx`, `scripts/lib/site-docs.mjs`, `scripts/extract-api.mjs`, `tests/site/site-docs.test.ts` | Modify | Register `/runtimes`, flip `nodejs_compat` assertion |
| `README.md`, `AGENTS.md`, `CHANGELOG.md` (new), `docs/adr/0004*,0010*,0013*`, `site/content/*.md`, `skills/{pelen,pelen-ai,pelen-chat,pelen-eval}/SKILL.md`, `src/skills/data.ts`, `tests/skills/skills.test.ts` | Modify/Create | Docs, migration table, skills, invariants |
| `demo/server/{agent,app}.ts`, `demo/tests/{agent,server-trpc}.test.ts` | Modify | New specifiers |
| `site/tsconfig.json`, `site/vite.config.ts` | Modify | Paths/aliases for 3 host Entry Points |

---

### Task 1: Entry Point Manifest and exports sync test

**Files:** Create `scripts/lib/entry-points.mjs`, `scripts/lib/entry-points.d.mts`; Test `tests/scripts/entry-points.test.ts`
**Glossary/seam:** Entry Point Manifest, Entry Point, Host Entry Point, Host Capability
**Depends on:** none
**Parallel-safe with:** T10, T17 (disjoint files)
**Complexity:** standard

Decision: T1 lists only the 14 existing Entry Points. Each host task (T5, T7, T8) adds its manifest row, `package.json` export and `index.ts` in the same commit, so the sync test is green at every commit.

- [ ] **Step 1: Write failing test** `tests/scripts/entry-points.test.ts`:

```ts
import { existsSync, readFileSync, statSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import {
  ENTRY_POINTS,
  distEntryFile,
  entryPointForSourcePath,
  publicSpecifier,
} from "../../scripts/lib/entry-points.mjs";

const root = resolve(import.meta.dirname, "../..");
const pkg = JSON.parse(readFileSync(resolve(root, "package.json"), "utf8")) as {
  exports: Record<string, string | { types?: string; import?: string }>;
};
const codeExportKeys = Object.keys(pkg.exports).filter(
  (key) => key !== "./package.json" && !key.endsWith(".css"),
);

describe("Entry Point Manifest", () => {
  it("lists exactly the package.json code exports", () => {
    expect(ENTRY_POINTS.map((entry) => entry.specifier).sort()).toEqual([...codeExportKeys].sort());
  });

  it("points every srcDir at existing source with an index", () => {
    for (const entry of ENTRY_POINTS) {
      const path = resolve(root, "src", entry.srcDir);
      expect(existsSync(path), entry.srcDir).toBe(true);
      if (statSync(path).isDirectory()) {
        expect(existsSync(resolve(path, "index.ts")) || existsSync(resolve(path, "index.tsx")), entry.srcDir).toBe(true);
      }
    }
  });

  it("maps every entry to the dist files package.json exports", () => {
    for (const entry of ENTRY_POINTS) {
      const target = pkg.exports[entry.specifier];
      expect(typeof target, entry.specifier).toBe("object");
      expect((target as { import?: string }).import).toBe(`./${distEntryFile(entry, "js")}`);
      expect((target as { types?: string }).types).toBe(`./${distEntryFile(entry, "dts")}`);
    }
  });

  it("nests host entries under a web parent and names their capabilities", () => {
    for (const entry of ENTRY_POINTS.filter((candidate) => candidate.runtime === "host")) {
      expect(entry.capabilities?.length ?? 0, entry.specifier).toBeGreaterThan(0);
      const parent = entryPointForSourcePath(entry.srcDir.split("/").slice(0, -1).join("/") + "/index.ts");
      expect(parent?.runtime, entry.specifier).toBe("web");
    }
    for (const entry of ENTRY_POINTS.filter((candidate) => candidate.runtime === "web")) {
      expect(entry.capabilities, entry.specifier).toBeUndefined();
    }
  });

  it("resolves source paths to the longest srcDir prefix", () => {
    expect(entryPointForSourcePath("index.ts")?.specifier).toBe(".");
    expect(entryPointForSourcePath("chat/server/chat-engine.ts")?.specifier).toBe("./chat/server");
    expect(entryPointForSourcePath("chat/reducer.ts")?.specifier).toBe("./chat");
    expect(entryPointForSourcePath("ai\\router\\router.ts")?.specifier).toBe("./ai");
    expect(entryPointForSourcePath("chatty/x.ts")).toBeUndefined();
  });

  it("derives public specifiers", () => {
    expect(ENTRY_POINTS.map(publicSpecifier)).toContain("@pelen/kit");
    expect(ENTRY_POINTS.map(publicSpecifier)).toContain("@pelen/kit/chat/server");
  });
});
```

- [ ] **Step 2: Run** `npx vitest run --project node tests/scripts/entry-points.test.ts` → FAIL: `Cannot find module '../../scripts/lib/entry-points.mjs'`.

- [ ] **Step 3: Implement** `scripts/lib/entry-points.mjs`:

```js
/** @typedef {import("./entry-points.d.mts").EntryPointSpec} EntryPointSpec */

/**
 * Entry Point Manifest: the single source of truth classifying every public
 * Entry Point as `web` (Web-standard APIs only, every Runtime) or `host`
 * (needs host built-ins; Node, Bun and Deno). One row per Entry Point.
 * @type {readonly EntryPointSpec[]}
 */
export const ENTRY_POINTS = Object.freeze([
  { specifier: ".", srcDir: "index.ts", runtime: "web" },
  { specifier: "./ai", srcDir: "ai", runtime: "web" },
  { specifier: "./themes", srcDir: "themes", runtime: "web" },
  { specifier: "./chat", srcDir: "chat", runtime: "web" },
  { specifier: "./chat/server", srcDir: "chat/server", runtime: "web" },
  { specifier: "./system", srcDir: "system", runtime: "web" },
  { specifier: "./system/server", srcDir: "system/server", runtime: "web" },
  { specifier: "./eval", srcDir: "eval", runtime: "web" },
  { specifier: "./eval/server", srcDir: "eval/server", runtime: "web" },
  { specifier: "./rpc", srcDir: "rpc", runtime: "web" },
  { specifier: "./rpc/server", srcDir: "rpc/server", runtime: "web" },
  { specifier: "./ui", srcDir: "ui", runtime: "web" },
  { specifier: "./skills", srcDir: "skills", runtime: "web" },
  { specifier: "./testing", srcDir: "testing", runtime: "web" },
]);

/** @param {EntryPointSpec} entry */
export function publicSpecifier(entry) {
  return entry.specifier === "." ? "@pelen/kit" : `@pelen/kit/${entry.specifier.slice(2)}`;
}

/** @param {string} relPath path relative to `src/` */
export function entryPointForSourcePath(relPath) {
  const normalized = relPath.replaceAll("\\", "/");
  /** @type {EntryPointSpec | undefined} */
  let best;
  for (const entry of ENTRY_POINTS) {
    const owns = normalized === entry.srcDir || normalized.startsWith(`${entry.srcDir}/`);
    if (owns && (best === undefined || entry.srcDir.length > best.srcDir.length)) best = entry;
  }
  return best;
}

/** @param {EntryPointSpec} entry @param {"js" | "dts"} [kind] */
export function distEntryFile(entry, kind = "js") {
  const stem = entry.srcDir === "index.ts" ? "dist/index" : `dist/${entry.srcDir}/index`;
  return kind === "dts" ? `${stem}.d.ts` : `${stem}.js`;
}
```

`scripts/lib/entry-points.d.mts`:

```ts
export type EntryPointRuntime = "web" | "host";
export type HostCapability = "fs" | "os" | "child_process";
export interface EntryPointSpec {
  readonly specifier: string;
  readonly srcDir: string;
  readonly runtime: EntryPointRuntime;
  readonly capabilities?: readonly HostCapability[];
}
export declare const ENTRY_POINTS: readonly EntryPointSpec[];
export declare function publicSpecifier(entry: EntryPointSpec): string;
export declare function entryPointForSourcePath(relPath: string): EntryPointSpec | undefined;
export declare function distEntryFile(entry: EntryPointSpec, kind?: "js" | "dts"): string;
```

- [ ] **Step 4: Run** `npx vitest run --project node tests/scripts/entry-points.test.ts` → PASS (6 tests); `npm run typecheck` → PASS.
- [ ] **Step 5: Commit**

```bash
git add scripts/lib/entry-points.mjs scripts/lib/entry-points.d.mts tests/scripts/entry-points.test.ts
git commit -m "feat(scripts): add Entry Point Manifest with exports sync test (#87)

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 2: Manifest-driven boundary test with Node-globals scan and KNOWN_VIOLATIONS ledger

**Files:** Modify `tests/boundaries.test.ts`
**Glossary/seam:** Web-standard Core, Host Entry Point, Entry Point Manifest
**Depends on:** T1
**Parallel-safe with:** T10, T17
**Complexity:** complex

- [ ] **Step 1: Write the new tests first (red).** Replace `tests/boundaries.test.ts` lines 1–145 (imports through `FORBIDDEN_RPC_CLIENT_SPECIFIER`) and the first `it("keeps source imports within the allowed dependency matrix")` with the code below. Keep every other existing `it` block (dist UI-peer test, extraction tests, UI externalization, RPC client dist test, forbidden-pattern test) unchanged; they keep using `collect`, `importsOf`, `importsOfSource`, `FORBIDDEN_RPC_CLIENT_SPECIFIER`. Start with an **empty** `KNOWN_VIOLATIONS` array.

```ts
import { readFileSync, readdirSync } from "node:fs";
import { builtinModules } from "node:module";
import { dirname, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import { describe, expect, it } from "vitest";
import { ENTRY_POINTS, entryPointForSourcePath, type EntryPointSpec } from "../scripts/lib/entry-points.mjs";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const srcRoot = resolve(root, "src");
const toPosix = (path: string): string => path.replaceAll("\\", "/");
const collect = /* unchanged from the current file */ (dir: string, extensions: readonly string[] = [".ts", ".tsx"]): string[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = resolve(dir, entry.name);
    return entry.isDirectory()
      ? collect(path, extensions)
      : extensions.some((ext) => entry.name.endsWith(ext)) ? [path] : [];
  });
const files = collect(srcRoot);

const entryOf = (path: string): EntryPointSpec => {
  const entry = entryPointForSourcePath(toPosix(relative(srcRoot, path)));
  if (entry === undefined) throw new Error(`No Entry Point owns ${toPosix(relative(root, path))}`);
  return entry;
};
const areaOf = (path: string): string => entryOf(path).srcDir;
const runtimeOfArea = (area: string) => ENTRY_POINTS.find((entry) => entry.srcDir === area)!.runtime;
const isWebFile = (path: string): boolean => entryOf(path).runtime === "web";

const BUILTIN_SPECIFIERS = new Set(
  builtinModules.flatMap((name) => {
    const bare = name.replace(/^node:/, "");
    return [bare, `node:${bare}`];
  }),
);
const isBuiltinSpecifier = (specifier: string): boolean =>
  specifier.startsWith("node:") || BUILTIN_SPECIFIERS.has(specifier);

// importDetailsOfSource / importsOfSource / importsOf / importDetailsOf: unchanged.

const resolveInternal = (from: string, specifier: string): string | undefined => {
  if (!specifier.startsWith(".")) return undefined;
  const target = resolve(dirname(from), specifier.replace(/\.js$/, ".ts").replace(/\.jsx$/, ".tsx"));
  return areaOf(target);
};

const NONE = (): boolean => false;
const PEERS_ALLOWED: Record<string, (name: string, typeOnly: boolean) => boolean> = {
  "index.ts": NONE,
  ai: (name) => name === "openai" || name.startsWith("openai/"),
  themes: NONE,
  chat: NONE,
  "chat/server": NONE,
  system: NONE,
  "system/server": NONE,
  eval: NONE,
  "eval/server": NONE,
  rpc: (name, typeOnly) =>
    name === "zod" || name.startsWith("zod/") || name === "@trpc/client" || name.startsWith("@trpc/client/") ||
    (typeOnly && name === "@trpc/server"),
  "rpc/server": (name) =>
    name === "zod" || name.startsWith("zod/") || name === "@trpc/server" || name.startsWith("@trpc/server/"),
  ui: (name) =>
    ["solid-js", "solid-js/web", "solid-js/store", "@kobalte/core", "clsx", "tailwind-merge", "class-variance-authority"].some(
      (allowed) => name === allowed || (allowed === "@kobalte/core" && name.startsWith(`${allowed}/`)),
    ),
  skills: NONE,
  testing: NONE,
};
const INTERNAL_ALLOWED: Record<string, readonly string[]> = {
  "index.ts": ["ai"],
  ai: ["ai"],
  themes: ["themes"],
  chat: ["chat"],
  "chat/server": ["chat", "chat/server", "ai"],
  system: ["system"],
  "system/server": ["system", "system/server"],
  eval: ["eval"],
  "eval/server": ["eval", "eval/server", "ai"],
  rpc: ["rpc", "chat", "system", "eval", "themes"],
  "rpc/server": ["rpc", "rpc/server", "chat", "chat/server", "ai", "system", "system/server", "eval", "eval/server"],
  ui: ["ui", "themes", "chat", "system", "eval"],
  skills: ["skills"],
  testing: ["testing", "ai", "chat", "chat/server", "system", "system/server", "eval", "eval/server"],
};

type ViolationKind = "builtin" | "global";
interface Violation { readonly file: string; readonly kind: ViolationKind; readonly name: string }
const violationKey = (violation: Violation): string => `${violation.file} ${violation.kind} ${violation.name}`;

/**
 * Shrinking ledger of known web-area Node usage. Every entry must still be
 * detected (stale entries fail) and every detection must be listed. Tasks
 * T3–T8 delete their lines; T9 deletes the ledger.
 */
const KNOWN_VIOLATIONS: readonly string[] = [];

/** Only file allowed to touch runtime env globals (it uses structural `globalThis` types). */
const NODE_GLOBAL_EXEMPT = new Set(["src/ai/env.ts"]);
const NODE_TYPES_DIR = "/node_modules/@types/node/";
const SCANNER_OPTIONS: ts.CompilerOptions = {
  target: ts.ScriptTarget.ES2022,
  module: ts.ModuleKind.NodeNext,
  moduleResolution: ts.ModuleResolutionKind.NodeNext,
  lib: ["lib.es2022.d.ts", "lib.dom.d.ts", "lib.dom.iterable.d.ts"],
  types: ["node"],
  strict: true,
  noEmit: true,
  skipLibCheck: true,
  jsx: ts.JsxEmit.Preserve,
  jsxImportSource: "solid-js",
};

const isNodeOnlySymbol = (symbol: ts.Symbol | undefined): boolean => {
  const declarations = symbol?.declarations ?? [];
  return declarations.length > 0 &&
    declarations.every((declaration) => toPosix(declaration.getSourceFile().fileName).includes(NODE_TYPES_DIR));
};

const symbolForIdentifier = (checker: ts.TypeChecker, node: ts.Identifier): ts.Symbol | undefined => {
  const parent = node.parent;
  if (ts.isPropertyAccessExpression(parent) && parent.name === node) return undefined;
  if (ts.isQualifiedName(parent) && parent.right === node) return undefined;
  if (ts.isJsxAttribute(parent)) return undefined;
  if (
    (ts.isPropertyAssignment(parent) || ts.isPropertyDeclaration(parent) || ts.isPropertySignature(parent) ||
      ts.isMethodDeclaration(parent) || ts.isMethodSignature(parent) || ts.isGetAccessorDeclaration(parent) ||
      ts.isSetAccessorDeclaration(parent) || ts.isEnumMember(parent)) &&
    parent.name === node
  ) return undefined;
  if (ts.isShorthandPropertyAssignment(parent) && parent.name === node) {
    return checker.getShorthandAssignmentValueSymbol(parent);
  }
  return checker.getSymbolAtLocation(node);
};

/** Identifiers whose declarations all live in @types/node (none in lib.*.d.ts). Aliases are not resolved: imports are governed by the import rules. */
const scanNodeGlobals = (program: ts.Program, fileNames: readonly string[]): Map<string, string[]> => {
  const checker = program.getTypeChecker();
  const result = new Map<string, string[]>();
  for (const fileName of fileNames) {
    const sourceFile = program.getSourceFile(fileName);
    if (sourceFile === undefined) throw new Error(`Missing source file ${fileName}`);
    const found = new Set<string>();
    const visit = (node: ts.Node): void => {
      if (ts.isIdentifier(node) && isNodeOnlySymbol(symbolForIdentifier(checker, node))) found.add(node.text);
      ts.forEachChild(node, visit);
    };
    visit(sourceFile);
    result.set(fileName, [...found].sort());
  }
  return result;
};

const scanVirtual = (sources: Record<string, string>): Record<string, string[]> => {
  const names = Object.keys(sources);
  const fileNames = names.map((name) => resolve(root, "__boundary_fixture__", name));
  const virtual = new Map(fileNames.map((fileName, index) => [fileName, sources[names[index]!]!]));
  const host = ts.createCompilerHost(SCANNER_OPTIONS);
  const getSourceFile = host.getSourceFile.bind(host);
  const fileExists = host.fileExists.bind(host);
  const readFile = host.readFile.bind(host);
  host.getSourceFile = (fileName, languageVersion, onError) => {
    const content = virtual.get(resolve(fileName));
    return content !== undefined
      ? ts.createSourceFile(fileName, content, languageVersion, true)
      : getSourceFile(fileName, languageVersion, onError);
  };
  host.fileExists = (fileName) => virtual.has(resolve(fileName)) || fileExists(fileName);
  host.readFile = (fileName) => virtual.get(resolve(fileName)) ?? readFile(fileName);
  const scanned = scanNodeGlobals(ts.createProgram(fileNames, SCANNER_OPTIONS, host), fileNames);
  return Object.fromEntries(names.map((name, index) => [name, scanned.get(fileNames[index]!) ?? []]));
};

const collectViolations = (): Violation[] => {
  const webFiles = files.filter(isWebFile);
  const violations = new Map<string, Violation>();
  const add = (violation: Violation): void => void violations.set(violationKey(violation), violation);
  for (const file of webFiles) {
    for (const { specifier } of importDetailsOf(file)) {
      if (isBuiltinSpecifier(specifier)) add({ file: toPosix(relative(root, file)), kind: "builtin", name: specifier });
    }
  }
  for (const [file, names] of scanNodeGlobals(ts.createProgram(webFiles, SCANNER_OPTIONS), webFiles)) {
    const rel = toPosix(relative(root, file));
    if (NODE_GLOBAL_EXEMPT.has(rel)) continue;
    for (const name of names) add({ file: rel, kind: "global", name });
  }
  return [...violations.values()].sort((a, b) => violationKey(a).localeCompare(violationKey(b)));
};

describe("module boundaries", () => {
  it("covers every manifest area in the dependency matrix", () => {
    const areas = ENTRY_POINTS.map((entry) => entry.srcDir).sort();
    expect(Object.keys(PEERS_ALLOWED).sort()).toEqual(areas);
    expect(Object.keys(INTERNAL_ALLOWED).sort()).toEqual(areas);
  });

  it("keeps source imports within the allowed dependency matrix", () => {
    for (const file of files) {
      const area = areaOf(file);
      for (const { specifier, typeOnly } of importDetailsOf(file)) {
        const label = `${toPosix(relative(root, file))} -> ${specifier}`;
        const target = resolveInternal(file, specifier);
        if (target !== undefined) {
          expect(INTERNAL_ALLOWED[area], label).toContain(target);
          if (runtimeOfArea(area) === "web") expect(runtimeOfArea(target), `${label} (web must not import host)`).toBe("web");
          if (area === "ui" && ["themes", "chat", "system", "eval"].includes(target)) {
            expect(specifier).toMatch(/\/(?:themes|chat|system|eval)\/index\.js$/);
          }
          if (area === "index.ts") expect(specifier).toBe("./ai/index.js");
        } else if (isBuiltinSpecifier(specifier)) {
          continue; // host areas may; web areas are checked by the ledger test below
        } else {
          expect(PEERS_ALLOWED[area]!(specifier, typeOnly), label).toBe(true);
        }
      }
    }
  });

  it("classifies node: and bare built-in specifiers", () => {
    for (const builtin of ["node:fs", "fs", "fs/promises", "node:test", "crypto", "perf_hooks"]) {
      expect(isBuiltinSpecifier(builtin), builtin).toBe(true);
    }
    for (const notBuiltin of ["openai", "zod", "@trpc/server", "./fs.js", "fsx"]) {
      expect(isBuiltinSpecifier(notBuiltin), notBuiltin).toBe(false);
    }
  });

  it("detects Node-only globals, ignores Web/shared globals and respects shadowing", () => {
    expect(
      scanVirtual({
        "uses.ts": [
          "export const a = process.env.X;",
          "export const b = Buffer.byteLength('x');",
          "export const c = typeof setImmediate;",
          "export type T = NodeJS.Timeout;",
          "export const d = typeof __dirname;",
        ].join("\n"),
        "web.ts": [
          "export const a = globalThis.crypto.randomUUID();",
          "export const b = setTimeout(() => {}, 1);",
          "export const c = new TextEncoder().encode('x');",
          "export const d = performance.now();",
          "export const e = structuredClone({ a: 1 });",
          "export const f = { process: 1 }.process;",
        ].join("\n"),
        "shadow.ts": [
          "const process = { env: {} as Record<string, string> };",
          "export const a = process.env.X;",
          "export function f(Buffer: string): string { return Buffer; }",
        ].join("\n"),
      }),
    ).toEqual({
      "uses.ts": ["Buffer", "NodeJS", "__dirname", "process", "setImmediate"],
      "web.ts": [],
      "shadow.ts": [],
    });
  });

  it("forbids Node built-ins and Node globals in web Entry Points except the shrinking ledger", () => {
    const detected = collectViolations().map(violationKey);
    const known = [...KNOWN_VIOLATIONS].sort();
    expect(detected.filter((key) => !known.includes(key)), "new web-area Node usage: use Web APIs or a Host Entry Point").toEqual([]);
    expect(known.filter((key) => !detected.includes(key)), "stale KNOWN_VIOLATIONS entries: delete them").toEqual([]);
  }, 120_000);

  // …existing dist/extraction/RPC tests unchanged…
});
```

- [ ] **Step 2: Run** `npm run build && npx vitest run --project node tests/boundaries.test.ts` → FAIL only in "forbids Node built-ins…": `new web-area Node usage` lists the current violations (fixture, matrix and classification tests PASS).
- [ ] **Step 3: Fill the ledger** with exactly the detected set. Expected (36 entries):

```ts
const KNOWN_VIOLATIONS: readonly string[] = [
  "src/ai/cooldowns/file.ts builtin node:crypto",        // T5
  "src/ai/cooldowns/file.ts builtin node:fs/promises",   // T5
  "src/ai/cooldowns/file.ts builtin node:os",            // T5
  "src/ai/cooldowns/file.ts builtin node:path",          // T5
  "src/ai/cooldowns/file.ts global process",             // T5
  "src/ai/cooldowns/lock.ts builtin node:crypto",        // T5
  "src/ai/cooldowns/lock.ts builtin node:fs",            // T5
  "src/ai/cooldowns/lock.ts builtin node:fs/promises",   // T5
  "src/ai/cooldowns/lock.ts builtin node:path",          // T5
  "src/ai/cooldowns/lock.ts builtin node:perf_hooks",    // T5
  "src/ai/cooldowns/lock.ts global process",             // T5
  "src/ai/prompts/loaders.ts builtin node:fs/promises",  // T5
  "src/ai/prompts/loaders.ts builtin node:path",         // T5
  "src/ai/providers/credentials.ts builtin node:fs/promises", // T5
  "src/ai/providers/credentials.ts builtin node:os",     // T5
  "src/ai/providers/credentials.ts builtin node:path",   // T5
  "src/ai/providers/credentials.ts global process",      // T5
  "src/ai/router/router.ts builtin node:crypto",         // T4
  "src/ai/transports/openai-chat.ts global process",     // T3
  "src/eval/server/engine.ts builtin node:crypto",       // T6
  "src/eval/server/http.ts global Buffer",               // T6
  "src/eval/server/stores/file.ts builtin node:crypto",  // T7
  "src/eval/server/stores/file.ts builtin node:fs/promises", // T7
  "src/eval/server/stores/file.ts builtin node:path",    // T7
  "src/eval/server/stores/file.ts global Buffer",        // T7
  "src/eval/server/stores/file.ts global process",       // T7
  "src/eval/server/stores/helpers.ts builtin node:crypto", // T6
  "src/eval/server/targets.ts global Buffer",            // T6
  "src/system/server/gpu.ts builtin node:child_process", // T8
  "src/system/server/linux.ts builtin node:fs/promises", // T8
  "src/system/server/linux.ts builtin node:os",          // T8
  "src/system/server/macos.ts builtin node:os",          // T8
  "src/system/server/os-utils.ts builtin node:os",       // T8
  "src/system/server/probe.ts builtin node:os",          // T8
  "src/system/server/probe.ts global process",           // T8
];
```

If the detector reports an entry not in this list: if it is in a file moved by T5/T7/T8, add it with that task's comment; otherwise fix it in this task with a Web-standard API (do not ledger it). If an expected entry is not detected, investigate the scanner (it is a bug) rather than dropping the line.

- [ ] **Step 4: Run** `npm run build && npx vitest run --project node tests/boundaries.test.ts` → PASS; `npx vitest run --project node` → PASS; `npm run typecheck` → PASS.
- [ ] **Step 5: Commit**

```bash
git add tests/boundaries.test.ts
git commit -m "test(boundaries): derive areas from the Entry Point Manifest and ledger web-area Node usage (#87)

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 3: Env Source seam (`src/ai/env.ts`)

**Files:** Create `src/ai/env.ts`; Modify `src/ai/index.ts`, `src/ai/transports/openai-chat.ts:606-634`, `tests/boundaries.test.ts` (ledger), `tests/public-api.test.ts` (ai list), `tests/__snapshots__/public-api.test.ts.snap`; Test `tests/ai/env.test.ts`
**Glossary/seam:** Env Source, Credential Source
**Depends on:** T2
**Parallel-safe with:** T10, T17
**Complexity:** complex

- [ ] **Step 1: Write failing tests** `tests/ai/env.test.ts`. Runtime-global detection is tested through the injected-globals seam `detectEnvIn` so the test never stubs the real `Deno`/`Bun`/`process` (that would break Vitest under Deno/Bun).

```ts
import { afterEach, describe, expect, it, vi } from "vitest";
import { detectEnvIn, envAccessDenied, readEnv, withProcessEnvMasked } from "../../src/ai/env.js";
import * as ai from "../../src/ai/index.js";

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("readEnv", () => {
  it("reads trimmed non-empty strings from a record source", () => {
    expect(readEnv("KEY", { KEY: "  value  " })).toBe("value");
    expect(readEnv("KEY", { KEY: "   " })).toBeUndefined();
    expect(readEnv("MISSING", { KEY: "x" })).toBeUndefined();
  });

  it("ignores non-string values such as Workers bindings and prototype members", () => {
    expect(readEnv("KV", { KV: { get: async () => null } })).toBeUndefined();
    expect(readEnv("NUM", { NUM: 42 })).toBeUndefined();
    expect(readEnv("constructor", {})).toBeUndefined();
    expect(readEnv("toString", {})).toBeUndefined();
  });

  it("reads lookup functions and swallows their errors", () => {
    expect(readEnv("A", (name) => (name === "A" ? " a " : undefined))).toBe("a");
    expect(readEnv("A", () => { throw new Error("vault down"); })).toBeUndefined();
  });

  it("treats an explicit source as authoritative", () => {
    vi.stubEnv("PELEN_ENV_TEST", "from-process");
    expect(readEnv("PELEN_ENV_TEST", {})).toBeUndefined();
    expect(readEnv("PELEN_ENV_TEST")).toBe("from-process");
  });

  it("never caches, so rotated secrets are seen", () => {
    const env: Record<string, string> = { KEY: "one" };
    expect(readEnv("KEY", env)).toBe("one");
    env.KEY = "two";
    expect(readEnv("KEY", env)).toBe("two");
    vi.stubEnv("PELEN_ENV_ROTATE", "first");
    expect(readEnv("PELEN_ENV_ROTATE")).toBe("first");
    vi.stubEnv("PELEN_ENV_ROTATE", "second");
    expect(readEnv("PELEN_ENV_ROTATE")).toBe("second");
  });

  it("returns undefined for empty names", () => {
    expect(readEnv("", { "": "x" })).toBeUndefined();
  });

  it("is exported from @pelen/kit/ai", () => {
    expect(ai.readEnv).toBe(readEnv);
  });
});

describe("runtime env detection", () => {
  it("prefers Deno.env, then process.env, then Bun.env", () => {
    const globals = {
      Deno: { env: { get: (name: string) => (name === "SHARED" || name === "ONLY_DENO" ? "deno" : undefined) } },
      process: { env: { SHARED: "process", ONLY_PROCESS: "process" } },
      Bun: { env: { SHARED: "bun", ONLY_BUN: " bun " } },
    };
    expect(detectEnvIn(globals, "SHARED")).toBe("deno");
    expect(detectEnvIn(globals, "ONLY_DENO")).toBe("deno");
    expect(detectEnvIn(globals, "ONLY_PROCESS")).toBe("process");
    expect(detectEnvIn(globals, "ONLY_BUN")).toBe("bun");
  });

  it("returns undefined and remembers the denial when Deno.env.get throws", () => {
    const notCapable = Object.assign(new Error("Requires env access to \"PELEN_DENIED\""), { name: "NotCapable" });
    const globals = { Deno: { env: { get: () => { throw notCapable; } } } };
    expect(detectEnvIn(globals, "PELEN_DENIED")).toBeUndefined();
    expect(envAccessDenied("PELEN_DENIED")).toBe(true);
    expect(envAccessDenied("PELEN_NOT_DENIED")).toBe(false);
  });

  it("survives throwing process.env proxies and missing globals", () => {
    const hostile = { process: { env: new Proxy({}, { get: () => { throw new Error("denied"); } }) } };
    expect(detectEnvIn(hostile, "ANY")).toBeUndefined();
    expect(detectEnvIn({}, "PATH")).toBeUndefined();
  });
});

describe("withProcessEnvMasked", () => {
  it("hides the variable during fn and restores it afterwards", () => {
    vi.stubEnv("PELEN_MASK_TEST", "secret");
    expect(withProcessEnvMasked("PELEN_MASK_TEST", () => process.env.PELEN_MASK_TEST)).toBeUndefined();
    expect(process.env.PELEN_MASK_TEST).toBe("secret");
  });

  it("restores the variable when fn throws", () => {
    vi.stubEnv("PELEN_MASK_TEST", "secret");
    expect(() => withProcessEnvMasked("PELEN_MASK_TEST", () => { throw new Error("boom"); })).toThrow("boom");
    expect(process.env.PELEN_MASK_TEST).toBe("secret");
  });

  it("leaves absent variables absent and returns fn's value", () => {
    delete process.env.PELEN_MASK_ABSENT;
    expect(withProcessEnvMasked("PELEN_MASK_ABSENT", () => 42)).toBe(42);
    expect(Object.hasOwn(process.env, "PELEN_MASK_ABSENT")).toBe(false);
  });
});
```

- [ ] **Step 2: Run** `npx vitest run --project node tests/ai/env.test.ts` → FAIL: `Cannot find module '../../src/ai/env.js'`.
- [ ] **Step 3: Implement** `src/ai/env.ts`:

```ts
import type { ProviderConfig } from "./types.js";

/**
 * Where the Router and providers read environment variables from: a record
 * (`process.env`, `Bun.env`, Cloudflare Workers `env` bindings) or a lookup
 * function (`(name) => Deno.env.get(name)`). When omitted, the runtime's
 * environment is detected (`Deno.env`, then `process.env`, then `Bun.env`).
 */
export type EnvSource = Readonly<Record<string, unknown>> | ((name: string) => string | undefined);

/** Context passed to a {@link CredentialSource}. */
export interface CredentialSourceContext {
  /** Provider id, for example `"openai"` or a custom `id`. */
  readonly provider: string;
  /** Provider kind. */
  readonly kind: ProviderConfig["kind"];
  /** The Env Source in effect for this provider, if any. */
  readonly env: EnvSource | undefined;
}

/**
 * Lazy resolver consulted for a provider key after the explicit `apiKey` and
 * the Env Source. Called at operation time (never at construction). A source
 * that throws or returns a blank string is treated as "no key".
 */
export type CredentialSource = (
  context: CredentialSourceContext,
) => string | undefined | Promise<string | undefined>;

interface RuntimeEnvGlobals {
  readonly Deno?: { readonly env?: { get?(name: string): string | undefined } };
  readonly process?: { readonly env?: Record<string, string | undefined> };
  readonly Bun?: { readonly env?: Record<string, string | undefined> };
}

const deniedNames = new Set<string>();

function normalize(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

function readFromSource(name: string, source: EnvSource): string | undefined {
  try {
    return typeof source === "function"
      ? normalize(source(name))
      : normalize((source as Readonly<Record<string, unknown>>)[name]);
  } catch {
    return undefined;
  }
}

/** @internal Detects `name` in the given runtime globals. Exposed for tests. */
export function detectEnvIn(globals: object, name: string): string | undefined {
  const runtime = globals as RuntimeEnvGlobals;
  const denoGet = runtime.Deno?.env?.get;
  if (typeof denoGet === "function") {
    try {
      const value = normalize(denoGet.call(runtime.Deno?.env, name));
      deniedNames.delete(name);
      if (value !== undefined) return value;
    } catch {
      deniedNames.add(name);
    }
  }
  try {
    const value = normalize(runtime.process?.env?.[name]);
    if (value !== undefined) return value;
  } catch {
    // Restricted env object (Deno --deny-env proxy, sandboxed runtimes).
  }
  try {
    return normalize(runtime.Bun?.env?.[name]);
  } catch {
    return undefined;
  }
}

/**
 * Reads one environment variable without throwing and without caching.
 *
 * @param name - Variable name, for example `"OPENAI_API_KEY"`.
 * @param source - Explicit Env Source. When given, only this source is read.
 *   When omitted, `Deno.env`, then `process.env`, then `Bun.env` are tried.
 * @returns The trimmed value, or `undefined` when missing, blank, not a string
 *   (for example a Workers KV binding) or not readable (Deno permission denied).
 * @example
 * ```ts
 * import { readEnv } from "@pelen/kit/ai";
 *
 * export default {
 *   fetch(_request: Request, env: Record<string, unknown>): Response {
 *     const key = readEnv("OPENAI_API_KEY", env);
 *     return new Response(key === undefined ? "missing" : "configured");
 *   },
 * };
 * ```
 */
export function readEnv(name: string, source?: EnvSource): string | undefined {
  if (typeof name !== "string" || name.length === 0) return undefined;
  return source !== undefined ? readFromSource(name, source) : detectEnvIn(globalThis, name);
}

/** @internal `true` when the last detected read of `name` was denied by Deno permissions. */
export function envAccessDenied(name: string): boolean {
  return deniedNames.has(name);
}

/**
 * @internal Runs `fn` with `process.env[name]` temporarily removed (restored in
 * `finally`). No-op where `process.env` is missing or not writable.
 */
export function withProcessEnvMasked<T>(name: string, fn: () => T): T {
  let env: Record<string, string | undefined> | undefined;
  let previous: string | undefined;
  let masked = false;
  try {
    env = (globalThis as RuntimeEnvGlobals).process?.env;
    if (env !== undefined && Object.hasOwn(env, name)) {
      previous = env[name];
      if (previous !== undefined) {
        delete env[name];
        masked = true;
      }
    }
  } catch {
    masked = false;
  }
  try {
    return fn();
  } finally {
    if (masked && env !== undefined) {
      try {
        env[name] = previous;
      } catch {
        // Ignore restore errors on restricted env objects.
      }
    }
  }
}
```

`src/ai/index.ts` — add after the `PelenError` exports (line 38):

```ts
export { readEnv } from "./env.js";
export type { CredentialSource, CredentialSourceContext, EnvSource } from "./env.js";
```

`src/ai/transports/openai-chat.ts` — add `import { withProcessEnvMasked } from "../env.js";` and replace the body of `createIsolatedOpenAIClient` (606-634) with:

```ts
function createIsolatedOpenAIClient(options: ClientOptions, apiKey: string): OpenAI {
  // IsolatedOpenAI also resets _options.defaultHeaders when masking is impossible.
  return withProcessEnvMasked("OPENAI_CUSTOM_HEADERS", () => new IsolatedOpenAI(options, apiKey));
}
```

Ledger: delete `"src/ai/transports/openai-chat.ts global process"`. `tests/public-api.test.ts`: add `"readEnv"` to the `ai` `arrayContaining` list.

- [ ] **Step 4: Run** `npm run build && npx vitest run --project node tests/public-api.test.ts -u` (snapshot gains `readEnv` for root and ai only), then `npx vitest run --project node` → PASS (incl. existing `OPENAI_CUSTOM_HEADERS` isolation tests in `tests/ai/transports/`); `npm run typecheck` → PASS.
- [ ] **Step 5: Commit**

```bash
git add src/ai/env.ts src/ai/index.ts src/ai/transports/openai-chat.ts tests/ai/env.test.ts tests/boundaries.test.ts tests/public-api.test.ts tests/__snapshots__/public-api.test.ts.snap
git commit -m "feat(ai): add Env Source seam with readEnv and masked OPENAI_CUSTOM_HEADERS (#87)

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 4: Credential plumbing, missing-key diagnostics and Web UUIDs in the router

**Files:** Modify `src/ai/types.ts` (156-165, 210-235), `src/ai/builder.ts`, `src/ai/config.ts` (44-55, 253-288, 441-452), `src/ai/errors.ts` (106-155), `src/ai/providers/credentials.ts`, `src/ai/providers/index.ts` (51-191), `src/ai/router/router.ts` (1, 348-363), `tests/boundaries.test.ts`; Test `tests/ai/providers/credentials.test.ts`, `tests/ai/builder.test.ts`, `tests/ai/errors.test.ts`, `tests/ai/router/router-uuid.test.ts`
**Glossary/seam:** Env Source, Credential Source (`resolveCredential(config, options?)`)
**Depends on:** T3
**Parallel-safe with:** T10, T17
**Complexity:** complex

Decisions: (a) provider `env` overrides router `env`; with an explicit Env Source, `process.env` is never consulted. (b) A throwing Credential Source counts as "no key" (its message never surfaces). (c) `openai-compatible` order is `apiKey → credentialSource → "local"`. (d) Until T5, OpenCode Go keeps its legacy `auth.json` read as the last step (removed in T5). (e) `PelenErrorOptions.hint` appends `". " + hint` to the fixed message; the hint contains only static text and env var names. Verified: `toChatError` (`src/chat/server/error-map.ts:71-88`) maps `PelenError` to `SAFE_CHAT_ERROR_MESSAGES`, `llm-judge.ts:185` maps codes to static strings, and `rpc/server` routers never forward `PelenError.message`; no sanitization change needed.

- [ ] **Step 1: Write failing tests.**

`tests/ai/providers/credentials.test.ts` — append (file already restores `MANAGED_ENV_KEYS` after each test and imports `vi`, `PelenError`, `createRuntimeProvider`, `openai`, `anthropic`):

```ts
describe("Env Source and Credential Source order", () => {
  it("prefers apiKey, then the Env Source, then the Credential Source", async () => {
    const source = vi.fn(async () => "from-source");
    await expect(
      resolveCredential(openai({ defaultModel: "m", apiKey: "explicit", credentialSource: source }), { env: { OPENAI_API_KEY: "from-env" } }),
    ).resolves.toBe("explicit");
    await expect(
      resolveCredential(openai({ defaultModel: "m", credentialSource: source }), { env: { OPENAI_API_KEY: "from-env" } }),
    ).resolves.toBe("from-env");
    await expect(resolveCredential(openai({ defaultModel: "m", credentialSource: source }), { env: {} })).resolves.toBe("from-source");
    expect(source).toHaveBeenCalledTimes(1);
    expect(source).toHaveBeenCalledWith({ provider: "openai", kind: "openai", env: {} });
  });

  it("lets a provider env override the router env and never falls back to process.env", async () => {
    process.env.ANTHROPIC_API_KEY = "process-key";
    await expect(
      resolveCredential(anthropic({ defaultModel: "m", env: { ANTHROPIC_API_KEY: "provider-env" } }), { env: { ANTHROPIC_API_KEY: "router-env" } }),
    ).resolves.toBe("provider-env");
    await expect(resolveCredential(anthropic({ defaultModel: "m" }), { env: {} })).resolves.toBeUndefined();
    await expect(resolveCredential(anthropic({ defaultModel: "m" }))).resolves.toBe("process-key");
  });

  it("treats a throwing or blank Credential Source as missing", async () => {
    await expect(
      resolveCredential(openai({ defaultModel: "m", credentialSource: () => { throw new Error("vault down sk-test-leak"); } }), { env: {} }),
    ).resolves.toBeUndefined();
    await expect(resolveCredential(openai({ defaultModel: "m", credentialSource: () => "  " }), { env: {} })).resolves.toBeUndefined();
  });

  it("consults the Credential Source for openai-compatible before the local placeholder", async () => {
    await expect(
      resolveCredential(openaiCompatible({ id: "c", baseURL: "http://127.0.0.1:1/v1", defaultModel: "m", credentialSource: () => "sk-test-compat" })),
    ).resolves.toBe("sk-test-compat");
  });

  it("describes missing credentials by source name only", async () => {
    const runtime = createRuntimeProvider(openai({ defaultModel: "m" }), { env: { OPENAI_API_KEY: " " } });
    const error = await runtime.transportFor({ provider: "openai", model: "m" }).catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(PelenError);
    expect((error as PelenError).code).toBe("auth");
    expect((error as PelenError).message).toBe(
      "Provider authentication failed. Checked apiKey, the explicit Env Source (OPENAI_API_KEY) and no credentialSource is configured.",
    );
    expect((error as PelenError).hint).toBe(
      "Checked apiKey, the explicit Env Source (OPENAI_API_KEY) and no credentialSource is configured.",
    );
  });

  it("uses the router env for isConfigured", async () => {
    const runtime = createRuntimeProvider(anthropic({ defaultModel: "m" }), { env: { ANTHROPIC_API_KEY: "sk-test-router" } });
    delete process.env.ANTHROPIC_API_KEY;
    await expect(runtime.isConfigured()).resolves.toBe(true);
  });
});
```

`tests/ai/errors.test.ts` — append:

```ts
describe("PelenError hint", () => {
  it("appends the hint to the fixed message and exposes it", () => {
    const error = new PelenError("auth", { hint: "Checked apiKey." });
    expect(error.message).toBe("Provider authentication failed. Checked apiKey.");
    expect(error.hint).toBe("Checked apiKey.");
    expect(error.toJSON()).toMatchObject({ message: "Provider authentication failed. Checked apiKey.", code: "auth" });
  });

  it("keeps the fixed message without a hint", () => {
    const error = new PelenError("auth");
    expect(error.message).toBe("Provider authentication failed");
    expect(error.hint).toBeUndefined();
  });
});
```

`tests/ai/builder.test.ts` — append (add imports `createRecordingFetch` from `./helpers/fetch.js`, `createRouter`, `openai`, `pelen` from `../../src/ai/index.js` if missing):

```ts
const COMPLETION = {
  id: "chatcmpl-env", object: "chat.completion", created: 0, model: "gpt-test",
  choices: [{ index: 0, finish_reason: "stop", message: { role: "assistant", content: "ok" } }],
  usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 },
};

describe("Env Source plumbing", () => {
  it("passes .env() through to provider credential resolution", async () => {
    const recording = createRecordingFetch([{ json: COMPLETION }]);
    const router = pelen()
      .use(openai({ defaultModel: "gpt-test", fetch: recording.fetch }))
      .env({ OPENAI_API_KEY: "sk-test-builder-env" })
      .build();
    await router.complete({ messages: [{ role: "user", content: "hi" }] });
    expect(recording.requests[0]?.headers.authorization).toBe("Bearer sk-test-builder-env");
  });

  it("accepts a lookup function on RouterConfig.env", async () => {
    const recording = createRecordingFetch([{ json: COMPLETION }]);
    const router = createRouter({
      providers: [openai({ defaultModel: "gpt-test", fetch: recording.fetch })],
      env: (name) => (name === "OPENAI_API_KEY" ? "sk-test-fn-env" : undefined),
    });
    await router.complete({ messages: [{ role: "user", content: "hi" }] });
    expect(recording.requests[0]?.headers.authorization).toBe("Bearer sk-test-fn-env");
  });
});
```

`tests/ai/router/router-uuid.test.ts`:

```ts
import { describe, expect, it, vi } from "vitest";
import { createRouter, opencodeGo } from "../../../src/ai/index.js";

describe("router default session", () => {
  it("creates the OpenCode Go default session with globalThis.crypto.randomUUID", () => {
    const spy = vi.spyOn(globalThis.crypto, "randomUUID");
    try {
      createRouter({ providers: [opencodeGo({ defaultModel: "deepseek-v4.1-flash", apiKey: "sk-test-go" })] });
      expect(spy).toHaveBeenCalledTimes(1);
    } finally {
      spy.mockRestore();
    }
  });
});
```

- [ ] **Step 2: Run** `npx vitest run --project node tests/ai/providers/credentials.test.ts tests/ai/errors.test.ts tests/ai/builder.test.ts tests/ai/router/router-uuid.test.ts` → FAIL (`hint` undefined, `.env` is not a function, `credentialSource` ignored, spy not called); `npm run typecheck` fails on the unknown `env`/`credentialSource`/`hint` properties.
- [ ] **Step 3: Implement.**

`src/ai/types.ts` — add `import type { CredentialSource, EnvSource } from "./env.js";`; in `SharedProviderConfig` add:

```ts
  /**
   * Env Source for this provider's key; overrides `RouterConfig.env`.
   * @default the Router's `env`, else the detected runtime environment
   */
  env?: EnvSource;
  /**
   * Lazy Credential Source consulted after `apiKey` and the Env Source.
   * @default undefined
   */
  credentialSource?: CredentialSource;
```

In `RouterConfig` add `env?: EnvSource;` (TSDoc: "Env Source for provider keys (Workers: pass the `env` binding). @default detected runtime environment"); in `RouterBuilder` add `env(source: EnvSource): RouterBuilder;`.

`src/ai/builder.ts` — add `let envSource: EnvSource | undefined;`, method `env(source: EnvSource): RouterBuilder { envSource = source; return builder; }`, and in `build()` `if (envSource !== undefined) { draft.env = envSource; }`. Import `EnvSource` type from `./env.js`.

`src/ai/config.ts` — `NormalizedRouterConfig` gains `readonly env?: EnvSource;`; `snapshotConfig` adds `if (config.env !== undefined) { snapshot.env = config.env; }` (kept by reference so rotated bindings are seen); `normalizeConfig` result adds `...(snapshot.env !== undefined ? { env: snapshot.env } : {})`.

`src/ai/errors.ts`:

```ts
export interface PelenErrorOptions {
  route?: Route;
  status?: number;
  retryAfterMs?: number;
  /**
   * Static diagnostic appended to the message as `"<message>. <hint>"`.
   * Never include secret values.
   * @default undefined
   */
  hint?: string;
}
// in class PelenError:
  readonly hint?: string;
  constructor(code: ErrorCode, options?: PelenErrorOptions) {
    const hint = options?.hint?.trim();
    super(hint ? `${ERROR_MESSAGES[code]}. ${hint}` : ERROR_MESSAGES[code]);
    // …existing assignments…
    if (hint) {
      this.hint = hint;
    }
```

`src/ai/providers/credentials.ts` — replace `resolveCredential` (keep the node imports, `resolveHomeDir` and `readOpenCodeGoAuthKey` until T5):

```ts
import { providerId } from "../config.js";
import { envAccessDenied, readEnv, type EnvSource } from "../env.js";

/** Env variables read for keyed providers. */
export const CREDENTIAL_ENV_VARS = {
  "opencode-go": "OPENCODE_API_KEY",
  openai: "OPENAI_API_KEY",
  anthropic: "ANTHROPIC_API_KEY",
} as const;

export interface ResolveCredentialOptions {
  /** Router-level Env Source; `config.env` wins when both are set. */
  readonly env?: EnvSource;
}

async function fromCredentialSource(config: ProviderConfig, env: EnvSource | undefined): Promise<string | undefined> {
  if (config.credentialSource === undefined) return undefined;
  try {
    return nonEmpty(await config.credentialSource({ provider: providerId(config), kind: config.kind, env }));
  } catch {
    return undefined;
  }
}

/**
 * Resolves a provider key: explicit `apiKey`, then the Env Source, then the
 * Credential Source. Never reads files.
 */
export async function resolveCredential(config: ProviderConfig, options?: ResolveCredentialOptions): Promise<string | undefined> {
  const env = config.env ?? options?.env;
  switch (config.kind) {
    case "custom":
      return undefined;
    case "openai-compatible":
      return nonEmpty(config.apiKey) ?? (await fromCredentialSource(config, env)) ?? LOCAL_PLACEHOLDER_KEY;
    case "opencode-go":
    case "openai":
    case "anthropic": {
      const resolved =
        nonEmpty(config.apiKey) ??
        readEnv(CREDENTIAL_ENV_VARS[config.kind], env) ??
        (await fromCredentialSource(config, env));
      if (resolved !== undefined || config.kind !== "opencode-go") return resolved;
      return readOpenCodeGoAuthKey(config); // legacy fallback, removed in T5
    }
  }
}

/** Static, value-free diagnostic for a keyed provider whose key did not resolve. */
export function describeMissingCredential(config: ProviderConfig, options?: ResolveCredentialOptions): string | undefined {
  if (config.kind !== "openai" && config.kind !== "anthropic" && config.kind !== "opencode-go") return undefined;
  const env = config.env ?? options?.env;
  const variable = CREDENTIAL_ENV_VARS[config.kind];
  let hint = `Checked apiKey, the ${env === undefined ? "detected runtime environment" : "explicit Env Source"} (${variable}) and ${
    config.credentialSource === undefined ? "no credentialSource is configured" : "the configured credentialSource"
  }.`;
  if (env === undefined && envAccessDenied(variable)) {
    hint += ` Deno denied environment access; run with --allow-env=${variable}.`;
  }
  if (config.kind === "opencode-go" && config.credentialSource === undefined) {
    hint += ' On Node, Bun or Deno, read OpenCode\'s auth.json with credentialSource: openCodeAuthFile() from "@pelen/kit/ai/fs".';
  }
  return hint;
}
```

`src/ai/providers/index.ts` — `RuntimeProviderOptions` gains `readonly env?: EnvSource;`; inside `createRuntimeProvider` define `const credentialOptions = { ...(runtimeOptions?.env !== undefined ? { env: runtimeOptions.env } : {}) };`, call `resolveCredential(config, credentialOptions)` at all five call sites (74, 83, 102, 129, 145), and replace the three `throw new PelenError("auth", { route })` with:

```ts
            throw new PelenError("auth", { route, hint: describeMissingCredential(config, credentialOptions) });
```

(`PelenErrorOptions.hint` is optional, so passing `undefined` is fine under `exactOptionalPropertyTypes: false`.)

`src/ai/router/router.ts` — delete line 1 (`import { randomUUID } from "node:crypto";`); line 352 becomes `? { defaultSession: globalThis.crypto.randomUUID() }`; in the `createRuntimeProvider` options object (355-363) add `...(config.env !== undefined ? { env: config.env } : {}),`.

Ledger: delete `"src/ai/router/router.ts builtin node:crypto"`.

- [ ] **Step 4: Run** `npm run build && npx vitest run --project node` → PASS (if an existing test asserted the bare `"Provider authentication failed"` message for a missing key, update it to the hinted message — the code stays `auth`); `npm run typecheck` → PASS.
- [ ] **Step 5: Commit**

```bash
git add src/ai/types.ts src/ai/builder.ts src/ai/config.ts src/ai/errors.ts src/ai/providers/credentials.ts src/ai/providers/index.ts src/ai/router/router.ts tests/ai/providers/credentials.test.ts tests/ai/errors.test.ts tests/ai/builder.test.ts tests/ai/router/router-uuid.test.ts tests/boundaries.test.ts
git commit -m "feat(ai): resolve keys via apiKey, Env Source, Credential Source with value-free diagnostics (#87)

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

(Also `git add` any existing test file whose auth message assertion was updated.)

---

### Task 5: Host Entry Point `@pelen/kit/ai/fs`

**Files:** Move `src/ai/cooldowns/file.ts` → `src/ai/fs/cooldowns/file.ts`, `src/ai/cooldowns/lock.ts` → `src/ai/fs/cooldowns/lock.ts`, `src/ai/prompts/loaders.ts` → `src/ai/fs/prompts.ts`; Create `src/ai/fs/index.ts`, `src/ai/fs/home.ts`, `src/ai/fs/opencode-auth.ts`; Modify `src/ai/cooldowns/index.ts`, `src/ai/prompts/index.ts`, `src/ai/index.ts`, `src/ai/types.ts` (`OpenCodeGoConfig.authFile`), `src/ai/config.ts`, `src/ai/providers/credentials.ts`, `scripts/lib/entry-points.mjs`, `package.json`, `scripts/verify-package.mjs`, `site/tsconfig.json`, `site/vite.config.ts`, `skills/pelen-ai/SKILL.md`, `src/skills/data.ts`, `demo/server/agent.ts`, `demo/tests/agent.test.ts`, `demo/tests/server-trpc.test.ts`, `tests/boundaries.test.ts`, `tests/public-api.test.ts`, snapshot; Test `tests/ai/cooldowns/file.test.ts`, `tests/ai/cooldowns/memory.test.ts`, `tests/ai/fixtures/cooldown-worker.mjs`, `tests/ai/public-api.test.ts`, `tests/ai/public-exports.test.ts`, `tests/consumers/telos.test.ts`, `tests/ai/framework.test.ts`, `tests/ai/providers/credentials.test.ts`, `tests/ai/providers/opencode-go.test.ts`, `tests/ai/security.test.ts`, `tests/ai/config.test.ts`, `tests/ai/types.test.ts`
**Glossary/seam:** Host Entry Point (`ai/fs`, capability `fs`), Credential Source (`openCodeAuthFile`)
**Depends on:** T4
**Parallel-safe with:** T10, T17
**Complexity:** complex

- [ ] **Step 1: Write failing tests.**

`tests/ai/providers/credentials.test.ts` — add `import { openCodeAuthFile } from "../../../src/ai/fs/index.js";`. Rewrite every `opencodeGo({ …, authFile })` case (lines 160-235, 370-375) to `opencodeGo({ …, credentialSource: openCodeAuthFile({ path: authFile }) })` with identical expectations; rewrite "reads the default auth path under the isolated home directory" (236-252) to use `credentialSource: openCodeAuthFile()`. Add:

```ts
  it("core never reads auth.json without a Credential Source", async () => {
    const home = await makeDirectory();
    await mkdir(join(home, ".local", "share", "opencode"), { recursive: true });
    await writeFile(join(home, ".local", "share", "opencode", "auth.json"), JSON.stringify({ "opencode-go": { key: "home-key" } }), "utf8");
    await withEnv({ HOME: home, USERPROFILE: home, OPENCODE_API_KEY: undefined }, async () => {
      await expect(resolveCredential(opencodeGo({ defaultModel: "deepseek-v4.1-flash" }))).resolves.toBeUndefined();
      await expect(
        resolveCredential(opencodeGo({ defaultModel: "deepseek-v4.1-flash", credentialSource: openCodeAuthFile() })),
      ).resolves.toBe("home-key");
    });
  });

  it("adds the openCodeAuthFile migration hint for OpenCode Go", async () => {
    const runtime = createRuntimeProvider(opencodeGo({ defaultModel: "deepseek-v4.1-flash" }), { env: {} });
    const error = (await runtime.transportFor({ provider: "opencode-go", model: "deepseek-v4.1-flash" }).catch((caught: unknown) => caught)) as PelenError;
    expect(error.code).toBe("auth");
    expect(error.message).toContain('credentialSource: openCodeAuthFile() from "@pelen/kit/ai/fs"');
  });
```

`tests/ai/config.test.ts` — append (import `PelenError`, `createRouter`, `opencodeGo`, type `ProviderConfig` from `../../src/ai/index.js`):

```ts
describe("removed OpenCode Go authFile", () => {
  it("rejects authFile at router construction with a value-free migration hint", () => {
    const legacy = { ...opencodeGo({ defaultModel: "deepseek-v4.1-flash" }), authFile: "/tmp/secret-auth.json" } as unknown as ProviderConfig;
    const error = (() => { try { createRouter({ providers: [legacy] }); } catch (caught) { return caught; } return undefined; })() as PelenError;
    expect(error).toBeInstanceOf(PelenError);
    expect(error.code).toBe("configuration");
    expect(error.message).toContain('credentialSource: openCodeAuthFile({ path }) from "@pelen/kit/ai/fs"');
    expect(error.message).not.toContain("/tmp/secret-auth.json");
  });
});
```

`tests/ai/types.test.ts` — append a compile-time check (type-checked by `npm run typecheck`):

```ts
it("types OpenCodeGoConfig.authFile as never", () => {
  const build = () =>
    // @ts-expect-error authFile was removed; use credentialSource: openCodeAuthFile({ path })
    opencodeGo({ defaultModel: "deepseek-v4.1-flash", authFile: "/tmp/auth.json" });
  expect(typeof build).toBe("function");
});
```

`tests/public-api.test.ts` — remove `"fileCooldownStore"`, `"loadPromptFile"`, `"loadPromptDir"` from the ai `arrayContaining` list and add a new `it`:

```ts
  it("exports Host Entry Point surfaces", async () => {
    const [ai, aiFs] = await Promise.all([import("../dist/ai/index.js"), import("../dist/ai/fs/index.js")]);
    expect(Object.keys(aiFs).sort()).toEqual(["fileCooldownStore", "loadPromptDir", "loadPromptFile", "openCodeAuthFile"]);
    for (const moved of Object.keys(aiFs)) expect(Object.keys(ai)).not.toContain(moved);
  });
```

- [ ] **Step 2: Run** `npm run build && npx vitest run --project node tests/ai/providers/credentials.test.ts tests/ai/config.test.ts tests/public-api.test.ts` → FAIL (`Cannot find module '../../../src/ai/fs/index.js'`, `dist/ai/fs/index.js` missing, authFile accepted).
- [ ] **Step 3: Implement.**

Moves:

```bash
mkdir -p src/ai/fs/cooldowns
git mv src/ai/cooldowns/file.ts src/ai/fs/cooldowns/file.ts
git mv src/ai/cooldowns/lock.ts src/ai/fs/cooldowns/lock.ts
git mv src/ai/prompts/loaders.ts src/ai/fs/prompts.ts
```

Import rewrites: `src/ai/fs/cooldowns/file.ts`: `"../types.js"` → `"../../types.js"`; delete its local `resolveHomeDir` and `import { homedir } from "node:os"`, add `import { resolveHomeDir } from "../home.js";` (`./lock.js` unchanged). `src/ai/fs/prompts.ts`: `"./frontmatter.js"` → `"../prompts/frontmatter.js"`.

`src/ai/fs/home.ts`:

```ts
import { homedir } from "node:os";

/** Home directory honoring `HOME`/`USERPROFILE` overrides (tests, containers). */
export function resolveHomeDir(): string {
  const fromEnv =
    process.platform === "win32"
      ? process.env.USERPROFILE?.trim() || process.env.HOME?.trim()
      : process.env.HOME?.trim() || process.env.USERPROFILE?.trim();
  return fromEnv || homedir();
}
```

`src/ai/fs/opencode-auth.ts` (parsing moved verbatim from `credentials.ts:29-58`):

```ts
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import type { CredentialSource } from "../env.js";
import { resolveHomeDir } from "./home.js";

/** Options for {@link openCodeAuthFile}. */
export interface OpenCodeAuthFileOptions {
  /**
   * Path to OpenCode's `auth.json`.
   * @default `<home>/.local/share/opencode/auth.json`, resolved on every call
   */
  readonly path?: string;
}

function nonEmpty(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * Credential Source reading the OpenCode Go key (`"opencode-go".key`) from
 * OpenCode's `auth.json`. Reads lazily on every resolution (never at
 * construction), so rotated keys are seen. Node, Bun and Deno (`--allow-read`).
 *
 * @param options - Optional explicit `path`.
 * @returns A Credential Source resolving to the key, or `undefined` when the
 *   file is missing, unreadable, not JSON or has no `opencode-go` key.
 * @example
 * ```ts
 * import { opencodeGo, pelen } from "@pelen/kit/ai";
 * import { openCodeAuthFile } from "@pelen/kit/ai/fs";
 *
 * const router = pelen()
 *   .use(opencodeGo({ defaultModel: "glm-5", credentialSource: openCodeAuthFile() }))
 *   .build();
 * ```
 */
export function openCodeAuthFile(options?: OpenCodeAuthFileOptions): CredentialSource {
  const explicitPath = nonEmpty(options?.path);
  return async () => {
    const authPath = explicitPath ?? join(resolveHomeDir(), ".local", "share", "opencode", "auth.json");
    let raw: string;
    try {
      raw = await readFile(authPath, "utf8");
    } catch {
      return undefined;
    }
    let parsed: unknown;
    try {
      parsed = JSON.parse(raw) as unknown;
    } catch {
      return undefined;
    }
    if (!isRecord(parsed) || !Object.hasOwn(parsed, "opencode-go")) return undefined;
    const entry = parsed["opencode-go"];
    if (!isRecord(entry) || !Object.hasOwn(entry, "key")) return undefined;
    return nonEmpty(entry.key);
  };
}
```

`src/ai/fs/index.ts` (add full TSDoc with `@example` on `fileCooldownStore`, `loadPromptFile`, `loadPromptDir` in their moved files: `@param`, `@returns`, `@throws` for loaders' path-escape errors, `@default` on `path`/`lockTimeoutMs`/`baseDir`):

```ts
/**
 * Host Entry Point `@pelen/kit/ai/fs` (capability `fs`): filesystem-backed
 * cooldowns, Markdown prompt loaders and the OpenCode auth.json Credential
 * Source. Runs on Node, Bun and Deno; never import it from edge bundles.
 * @packageDocumentation
 */
export { fileCooldownStore } from "./cooldowns/file.js";
export type { FileCooldownStoreOptions } from "./cooldowns/file.js";
export { loadPromptDir, loadPromptFile } from "./prompts.js";
export type { LoadPromptFileOptions } from "./prompts.js";
export { openCodeAuthFile } from "./opencode-auth.js";
export type { OpenCodeAuthFileOptions } from "./opencode-auth.js";
```

Export-list diffs: `src/ai/cooldowns/index.ts` becomes only `export { memoryCooldownStore } from "./memory.js";`. `src/ai/prompts/index.ts` drops lines 11-12. `src/ai/index.ts`: line 14 → `export { memoryCooldownStore } from "./cooldowns/index.js";`, delete line 15; in the prompts block delete `loadPromptDir,` `loadPromptFile,` and `LoadPromptFileOptions,`.

`src/ai/providers/credentials.ts`: delete the `node:*` imports, `resolveHomeDir`, `readOpenCodeGoAuthKey`, `isRecord`; the opencode-go branch becomes `return nonEmpty(config.apiKey) ?? readEnv(…) ?? (await fromCredentialSource(config, env));` for all three keyed kinds.

`src/ai/types.ts` — in `OpenCodeGoConfig` replace `authFile?: string;` with:

```ts
  /**
   * @deprecated Removed: the core never reads files. Use
   * `credentialSource: openCodeAuthFile({ path })` from `@pelen/kit/ai/fs`.
   */
  authFile?: never;
```

`src/ai/config.ts` — module constant and check inside the provider loop of `normalizeConfig` (after the duplicate-id check):

```ts
const AUTH_FILE_MIGRATION_HINT =
  'OpenCodeGoConfig.authFile was removed; use credentialSource: openCodeAuthFile({ path }) from "@pelen/kit/ai/fs"';
// …
    if (provider.kind === "opencode-go" && (provider as { authFile?: unknown }).authFile !== undefined) {
      throw new PelenError("configuration", { hint: AUTH_FILE_MIGRATION_HINT });
    }
```

Manifest row (after `./ai`): `{ specifier: "./ai/fs", srcDir: "ai/fs", runtime: "host", capabilities: ["fs"] },`. `package.json#exports` (after `"./ai"`):

```json
    "./ai/fs": {
      "types": "./dist/ai/fs/index.d.ts",
      "import": "./dist/ai/fs/index.js"
    },
```

`tests/boundaries.test.ts`: add `"ai/fs": NONE` to `PEERS_ALLOWED`, `"ai/fs": ["ai", "ai/fs"]` to `INTERNAL_ALLOWED`; delete all 17 ledger lines tagged `// T5`.

`scripts/verify-package.mjs`: `REQUIRED_FILES` add `"dist/ai/fs/index.js"`, `"dist/ai/fs/index.d.ts"`, `"dist/ai/fs/index.js.map"`, `"dist/ai/fs/index.d.ts.map"` after the `dist/ai` rows; in `SERVER_TYPECHECK_SOURCE` delete `fileCooldownStore,` from the `@pelen/kit/ai` import (line ~736) and add `import { fileCooldownStore, openCodeAuthFile } from "@pelen/kit/ai/fs";` plus `import type { CredentialSource } from "@pelen/kit/ai";` and a statement `const goCredential: CredentialSource = openCodeAuthFile({ path: "/tmp/pelen-auth.json" });` followed by `void goCredential;`.

`site/tsconfig.json` paths: add `"@pelen/kit/ai/fs": ["../src/ai/fs/index.ts"],` after `@pelen/kit/ai`. `site/vite.config.ts` aliases: add `{ find: /^@pelen\/kit\/ai\/fs$/, replacement: `${dist}ai/fs/index.js` },` before the `(chat|system|eval|rpc)\/server` row.

Tests: `tests/ai/cooldowns/file.test.ts:20-21` → `../../../src/ai/fs/cooldowns/file.js` / `lock.js`; `tests/ai/fixtures/cooldown-worker.mjs:10` → `../../../dist/ai/fs/cooldowns/file.js`; `tests/ai/cooldowns/memory.test.ts:4` → `import * as aiFs from "../../../src/ai/fs/index.js";` and line 130 → `expect(Object.keys(cooldownFactories)).toEqual(["memoryCooldownStore"]); expect(typeof aiFs.fileCooldownStore).toBe("function");`; `tests/ai/public-api.test.ts`: drop `fileCooldownStore` import (line 7) and its `runtimeExports` entry (line 95); `tests/ai/public-exports.test.ts`: add `import * as aiFs from "../../src/ai/fs/index.js";` and use `aiFs.fileCooldownStore()` at line ~71; `tests/consumers/telos.test.ts:10` → import `fileCooldownStore` from `../../src/ai/fs/index.js`; `tests/ai/framework.test.ts:10-11` → move `loadPromptDir`, `loadPromptFile` into `import { loadPromptDir, loadPromptFile } from "../../src/ai/fs/index.js";`; `tests/ai/providers/opencode-go.test.ts:313-317` → `opencodeGo({ defaultModel: "deepseek-v4.1-flash", credentialSource: openCodeAuthFile({ path: authFile }) })` with the same import.

`tests/ai/security.test.ts` cold-import script (519-629): add `const distAiFsUrl = pathToFileURL(resolve(process.cwd(), "dist/ai/fs/index.js")).href;`; in the script after `const sdk = await import(…)` add `const fsKit = await import(${JSON.stringify(distAiFsUrl)});`; replace `sdk.fileCooldownStore(` with `fsKit.fileCooldownStore(`; replace both `authFile: ${JSON.stringify(authFile)}` with `credentialSource: fsKit.openCodeAuthFile({ path: ${JSON.stringify(authFile)} })`.

Skills: in `skills/pelen-ai/SKILL.md` first `ts` block remove `fileCooldownStore,` from the `@pelen/kit/ai` import, add `import { fileCooldownStore, openCodeAuthFile } from "@pelen/kit/ai/fs";`, and change `.use(opencodeGo({ defaultModel: "glm-5" }))` to `.use(opencodeGo({ defaultModel: "glm-5", credentialSource: openCodeAuthFile() }))`; in the tools/prompts block remove `loadPromptDir,` `loadPromptFile,` from the `@pelen/kit/ai` import and add `import { loadPromptDir, loadPromptFile } from "@pelen/kit/ai/fs";`; line 155 bullet starts "`memoryCooldownStore()` (`@pelen/kit/ai`) / `fileCooldownStore({ path?, lockTimeoutMs? })` (`@pelen/kit/ai/fs`, Node/Bun/Deno)"; line 158 "Helper exports" drop `loadPromptFile`, `loadPromptDir` and append "; `loadPromptFile`/`loadPromptDir` live in `@pelen/kit/ai/fs`". Run `npm run skills:write`.

Demo: `demo/server/agent.ts` move `loadPromptFile` to `import { loadPromptFile } from "@pelen/kit/ai/fs";`; `demo/tests/server-trpc.test.ts:4` → `import { renderPromptTemplate } from "@pelen/kit/ai"; import { loadPromptFile } from "@pelen/kit/ai/fs";`; `demo/tests/agent.test.ts:8-17` → `vi.mock("@pelen/kit/ai/fs", async (importOriginal) => { const actual = await importOriginal<typeof import("@pelen/kit/ai/fs")>(); return { ...actual, loadPromptFile: (...args: Parameters<typeof actual.loadPromptFile>) => loadPromptFileMock(...args) }; });` and `import { loadPromptFile as realLoadPromptFile } from "@pelen/kit/ai/fs";` (and the `actualAi` helper at ~line 46 imports `@pelen/kit/ai/fs`).

- [ ] **Step 4: Run** `npm run build && npx vitest run --project node tests/public-api.test.ts -u` (root/ai snapshots lose the 3 moved keys), then `npx vitest run --project node` → PASS; `npm run typecheck` → PASS; if `demo/node_modules` exists: `npm --prefix demo run typecheck && npm --prefix demo test` → PASS.
- [ ] **Step 5: Commit**

```bash
git add src/ai scripts/lib/entry-points.mjs package.json scripts/verify-package.mjs site/tsconfig.json site/vite.config.ts skills/pelen-ai/SKILL.md src/skills/data.ts demo/server/agent.ts demo/tests/agent.test.ts demo/tests/server-trpc.test.ts tests/boundaries.test.ts tests/public-api.test.ts tests/__snapshots__/public-api.test.ts.snap tests/ai tests/consumers/telos.test.ts
git commit -m "feat(ai)!: move file cooldowns, prompt loaders and OpenCode auth.json to @pelen/kit/ai/fs (#87)

BREAKING CHANGE: fileCooldownStore, loadPromptFile and loadPromptDir moved to
@pelen/kit/ai/fs; OpenCodeGoConfig.authFile was removed in favour of
credentialSource: openCodeAuthFile({ path }).

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 6: Web-standard eval bodies and UUIDs

**Files:** Create `src/eval/server/body.ts`; Modify `src/eval/server/http.ts:84-136`, `src/eval/server/targets.ts:325-380`, `src/eval/server/engine.ts:1,263,650,867`, `src/eval/server/stores/helpers.ts:1,112`, `tests/boundaries.test.ts`; Test `tests/eval/body.test.ts`, `tests/eval/uuid.test.ts`
**Glossary/seam:** Web-standard Core
**Depends on:** T2 (serial after T5 in the shared checkout because of the ledger)
**Parallel-safe with:** T10, T17
**Complexity:** standard

- [ ] **Step 1: Write failing tests.** `tests/eval/body.test.ts`:

```ts
import { describe, expect, it } from "vitest";
import { readTextCapped, utf8ByteLength } from "../../src/eval/server/body.js";

const overflow = (): Error => new Error("too large");
const streamOf = (chunks: Uint8Array[]): ReadableStream<Uint8Array> =>
  new ReadableStream({ start(controller) { for (const chunk of chunks) controller.enqueue(chunk); controller.close(); } });

describe("utf8ByteLength", () => {
  it("matches TextEncoder for ASCII, multi-byte, astral and lone surrogates", () => {
    for (const sample of ["", "abc", "é", "€", "😀", "a😀é€", "\ud800", "x\udc00y"]) {
      expect(utf8ByteLength(sample), JSON.stringify(sample)).toBe(new TextEncoder().encode(sample).byteLength);
    }
  });
});

describe("readTextCapped", () => {
  it("decodes multi-byte characters split across chunks", async () => {
    const bytes = new TextEncoder().encode("héllo 😀");
    const response = new Response(streamOf([bytes.slice(0, 2), bytes.slice(2, 8), bytes.slice(8)]));
    await expect(readTextCapped(response, 64, overflow)).resolves.toBe("héllo 😀");
  });

  it("accepts a body exactly at the cap and rejects cap + 1", async () => {
    const atCap = "é".repeat(5);
    await expect(readTextCapped(new Request("http://x/", { method: "POST", body: atCap }), 10, overflow)).resolves.toBe(atCap);
    await expect(readTextCapped(new Request("http://x/", { method: "POST", body: `${atCap}a` }), 10, overflow)).rejects.toThrow("too large");
  });

  it("rejects a declared content-length above the cap and cancels the body", async () => {
    let cancelled = false;
    const body = new ReadableStream<Uint8Array>({ pull(controller) { controller.enqueue(new Uint8Array(1)); }, cancel() { cancelled = true; } });
    await expect(readTextCapped(new Response(body, { headers: { "content-length": "11" } }), 10, overflow)).rejects.toThrow("too large");
    expect(cancelled).toBe(true);
  });

  it("stops reading as soon as the running total exceeds the cap", async () => {
    let pulls = 0;
    const body = new ReadableStream<Uint8Array>({ pull(controller) { pulls += 1; controller.enqueue(new Uint8Array(4)); } });
    await expect(readTextCapped(new Response(body), 10, overflow)).rejects.toThrow("too large");
    expect(pulls).toBeLessThanOrEqual(4);
  });

  it("falls back to text() for body-less sources and caps by UTF-8 bytes", async () => {
    const fake = { headers: new Headers(), body: null, text: async () => "éé" } as unknown as Response;
    await expect(readTextCapped(fake, 4, overflow)).resolves.toBe("éé");
    await expect(readTextCapped(fake, 3, overflow)).rejects.toThrow("too large");
  });

  it("preserves a leading BOM like Buffer#toString did", async () => {
    await expect(readTextCapped(new Response(new Uint8Array([0xef, 0xbb, 0xbf, 0x61])), 10, overflow)).resolves.toBe("﻿a");
  });
});
```

`tests/eval/uuid.test.ts`:

```ts
import { afterEach, describe, expect, it, vi } from "vitest";
import { createEvalEngine, memoryEvalStore } from "../../src/eval/server/index.js";

afterEach(() => vi.restoreAllMocks());

describe("eval ids", () => {
  it("generates dataset and case ids with globalThis.crypto.randomUUID", async () => {
    const spy = vi.spyOn(globalThis.crypto, "randomUUID");
    const generated = (): unknown[] => spy.mock.results.map((result) => result.value);
    const engine = createEvalEngine({ store: memoryEvalStore() });
    const dataset = await engine.createDataset({ name: "uuid" });
    expect(generated()).toContain(dataset.id);
    const [evalCase] = await engine.upsertCases(dataset.id, [{ input: { text: "hi" } }]);
    expect(generated()).toContain(evalCase?.id);
  });
});
```

(If `EvalCaseDraft` requires more fields than `input.text`, use the minimal draft shape from `tests/eval/copilot.test.ts`.)

- [ ] **Step 2: Run** `npx vitest run --project node tests/eval/body.test.ts tests/eval/uuid.test.ts` → FAIL (`Cannot find module …/body.js`; the spy records no calls because ids still come from `node:crypto`).
- [ ] **Step 3: Implement** `src/eval/server/body.ts`:

```ts
/** Exact UTF-8 byte length of `text` (lone surrogates count as U+FFFD, 3 bytes). */
export function utf8ByteLength(text: string): number {
  let bytes = 0;
  for (let index = 0; index < text.length; index += 1) {
    const code = text.charCodeAt(index);
    if (code < 0x80) bytes += 1;
    else if (code < 0x800) bytes += 2;
    else if (code >= 0xd800 && code <= 0xdbff && index + 1 < text.length) {
      const next = text.charCodeAt(index + 1);
      if (next >= 0xdc00 && next <= 0xdfff) {
        bytes += 4;
        index += 1;
      } else {
        bytes += 3;
      }
    } else bytes += 3;
  }
  return bytes;
}

/**
 * Reads a Request/Response body as UTF-8 text, failing fast once more than
 * `maxBytes` bytes are seen (declared `content-length`, running stream total,
 * or the decoded text for body-less sources). Uses only Web Streams and
 * `TextDecoder` (BOM preserved).
 */
export async function readTextCapped(
  source: Request | Response,
  maxBytes: number,
  onOverflow: () => Error,
): Promise<string> {
  const declaredHeader = source.headers?.get("content-length") ?? null;
  if (declaredHeader !== null) {
    const declared = Number(declaredHeader);
    if (Number.isFinite(declared) && declared > maxBytes) {
      await source.body?.cancel().catch(() => {});
      throw onOverflow();
    }
  }

  const body = source.body;
  if (body !== null && body !== undefined && typeof body.getReader === "function") {
    const reader = body.getReader();
    const decoder = new TextDecoder("utf-8", { ignoreBOM: true });
    let totalBytes = 0;
    let text = "";
    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        if (value) {
          totalBytes += value.byteLength;
          if (totalBytes > maxBytes) {
            await reader.cancel().catch(() => {});
            throw onOverflow();
          }
          text += decoder.decode(value, { stream: true });
        }
      }
    } finally {
      reader.releaseLock();
    }
    return text + decoder.decode();
  }

  const text = await source.text();
  if (utf8ByteLength(text) > maxBytes) throw onOverflow();
  return text;
}
```

`http.ts` — replace `readTextBounded` (84-136) with:

```ts
function readTextBounded(req: Request, maxBytes: number): Promise<string> {
  return readTextCapped(req, maxBytes, () => new EvalEngineError({
    code: "payload_too_large",
    status: 413,
    message: `Request body exceeds maximum allowed size of ${maxBytes} bytes.`,
  }));
}
```

`targets.ts` — replace `readResponseTextBounded` (325-380) with the same shape using message `` `Target HTTP response exceeds maximum allowed size of ${maxBytes} bytes.` `` and `retryable: false`. Both import `{ readTextCapped } from "./body.js"`.

`engine.ts` and `stores/helpers.ts`: delete the `node:crypto` import; replace each `randomUUID()` with `globalThis.crypto.randomUUID()`.

Ledger: delete the four `// T6` lines.

- [ ] **Step 4: Run** `npx vitest run --project node` → PASS (existing 413 tests in `tests/eval/` and `tests/rpc/` still pass with identical codes/messages); `npm run typecheck` → PASS.
- [ ] **Step 5: Commit**

```bash
git add src/eval/server/body.ts src/eval/server/http.ts src/eval/server/targets.ts src/eval/server/engine.ts src/eval/server/stores/helpers.ts tests/eval/body.test.ts tests/eval/uuid.test.ts tests/boundaries.test.ts
git commit -m "refactor(eval): read capped bodies with Web Streams and use globalThis.crypto UUIDs (#87)

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 7: Host Entry Point `@pelen/kit/eval/fs`

**Files:** Move `src/eval/server/stores/file.ts` → `src/eval/fs/file-store.ts`; Create `src/eval/fs/index.ts`; Modify `src/eval/server/index.ts:11`, `scripts/lib/entry-points.mjs`, `package.json`, `scripts/verify-package.mjs`, `site/tsconfig.json`, `site/vite.config.ts`, `skills/pelen-eval/SKILL.md`, `src/skills/data.ts`, `tests/boundaries.test.ts`, `tests/public-api.test.ts`, snapshot; Test `tests/eval/store-targets-ingestion.test.ts:37`
**Glossary/seam:** Host Entry Point (`eval/fs`, capability `fs`), EvalStore
**Depends on:** T5, T6
**Parallel-safe with:** T10, T17
**Complexity:** standard

- [ ] **Step 1: Write failing tests.** In `tests/public-api.test.ts` "exports Host Entry Point surfaces" add:

```ts
    const [evalServer, evalFs] = await Promise.all([import("../dist/eval/server/index.js"), import("../dist/eval/fs/index.js")]);
    expect(Object.keys(evalFs).sort()).toEqual(["fileEvalStore"]);
    expect(Object.keys(evalServer)).not.toContain("fileEvalStore");
```

and remove `"fileEvalStore"` from the `evalServer` expected list (~line 196). Change `tests/eval/store-targets-ingestion.test.ts:37` to `import { fileEvalStore } from "../../src/eval/fs/index.js";`.
- [ ] **Step 2: Run** `npm run build && npx vitest run --project node tests/public-api.test.ts tests/eval/store-targets-ingestion.test.ts` → FAIL (`dist/eval/fs/index.js` / `src/eval/fs/index.js` not found).
- [ ] **Step 3: Implement.**

```bash
mkdir -p src/eval/fs
git mv src/eval/server/stores/file.ts src/eval/fs/file-store.ts
```

Import rewrites in `src/eval/fs/file-store.ts`: `"../../index.js"` → `"../index.js"`; `"../errors.js"` → `"../server/errors.js"`; `"./helpers.js"` → `"../server/stores/helpers.js"`; `"./types.js"` → `"../server/stores/types.js"`; replace `randomUUID()` with `globalThis.crypto.randomUUID()` and delete the `node:crypto` import (keeps `fs`/`path` + `process.pid`/`Buffer.byteLength`, allowed in a host area). Add TSDoc + `@example` to `fileEvalStore`/`FileEvalStoreOptions` (`@default 20971520` on `maxBytesPerFile`).

`src/eval/fs/index.ts`:

```ts
/**
 * Host Entry Point `@pelen/kit/eval/fs` (capability `fs`): JSON-on-disk EvalStore.
 * Runs on Node, Bun and Deno.
 * @packageDocumentation
 */
export { fileEvalStore } from "./file-store.js";
export type { FileEvalStoreOptions } from "./file-store.js";
```

`src/eval/server/index.ts`: delete line 11. Manifest row after `./eval/server`: `{ specifier: "./eval/fs", srcDir: "eval/fs", runtime: "host", capabilities: ["fs"] },`. `package.json#exports` after `"./eval/server"`: `"./eval/fs": { "types": "./dist/eval/fs/index.d.ts", "import": "./dist/eval/fs/index.js" },`. Boundaries: `PEERS_ALLOWED["eval/fs"] = NONE`, `INTERNAL_ALLOWED["eval/fs"] = ["eval", "eval/server", "eval/fs"]`; delete the five `// T7` ledger lines. `REQUIRED_FILES`: add the four `dist/eval/fs/index.{js,d.ts,js.map,d.ts.map}` rows. `SERVER_TYPECHECK_SOURCE`: remove `fileEvalStore,` from the `@pelen/kit/eval/server` import and add `import { fileEvalStore } from "@pelen/kit/eval/fs";`. `site/tsconfig.json`: `"@pelen/kit/eval/fs": ["../src/eval/fs/index.ts"],`. `site/vite.config.ts`: `{ find: /^@pelen\/kit\/eval\/fs$/, replacement: `${dist}eval/fs/index.js` },`. `skills/pelen-eval/SKILL.md:28` → "Ships with `memoryEvalStore()` and `fileEvalStore({ dir })` from `@pelen/kit/eval/fs` (Node, Bun, Deno)."; `npm run skills:write`.
- [ ] **Step 4: Run** `npm run build && npx vitest run --project node tests/public-api.test.ts -u` (only `evalServer` snapshot loses `fileEvalStore`), `npx vitest run --project node` → PASS; `npm run typecheck` → PASS.
- [ ] **Step 5: Commit**

```bash
git add src/eval scripts/lib/entry-points.mjs package.json scripts/verify-package.mjs site/tsconfig.json site/vite.config.ts skills/pelen-eval/SKILL.md src/skills/data.ts tests/boundaries.test.ts tests/public-api.test.ts tests/__snapshots__/public-api.test.ts.snap tests/eval/store-targets-ingestion.test.ts
git commit -m "feat(eval)!: move fileEvalStore to @pelen/kit/eval/fs (#87)

BREAKING CHANGE: fileEvalStore and FileEvalStoreOptions moved from
@pelen/kit/eval/server to @pelen/kit/eval/fs.

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 8: Host Entry Point `@pelen/kit/system/native` and probe-required sampler

**Files:** Move `src/system/server/{probe,os-utils,macos,linux,linux-parsers,gpu}.ts` → `src/system/native/`; Create `src/system/native/{index,types,sampler}.ts`; Modify `src/system/server/{index,types,sampler}.ts`, `scripts/lib/entry-points.mjs`, `package.json`, `scripts/verify-package.mjs`, `site/tsconfig.json`, `site/vite.config.ts`, `demo/server/app.ts`, `tests/boundaries.test.ts`, `tests/public-api.test.ts`, snapshot; Test `tests/system/native-sampler.test.ts`, `tests/system/system-server.test.ts:3-19`, `tests/system/system-edge-cases.test.ts:10-25`
**Glossary/seam:** Host Entry Point (`system/native`, capabilities `os`, `fs`, `child_process`), System Probe, System Sampler
**Depends on:** T7
**Parallel-safe with:** T10, T17
**Complexity:** complex

Decisions: `linux-parsers.ts` moves too (only consumer is `linux.ts`; pure parsers stay importable for tests). Native-only types (`ExecFileOptions`, `ExecFileResult`, `ExecFileLike`, `StatFsResult`, `NativeSystemProbeDeps`) move to `src/system/native/types.ts` and are exported from `@pelen/kit/system/native` (removed from `system/server`). `SystemProbe`, `SystemProbeOptions`, `SystemSampler`, `CreateSystemSamplerOptions` stay in `system/server`.

- [ ] **Step 1: Write failing tests** `tests/system/native-sampler.test.ts`:

```ts
import { describe, expect, it } from "vitest";
import { createSystemSampler } from "../../src/system/server/index.js";
import { createNativeSystemProbe, createNativeSystemSampler } from "../../src/system/native/index.js";

describe("createSystemSampler probe requirement", () => {
  it("throws a TypeError with a migration hint when no probe is given", () => {
    expect(() => createSystemSampler(undefined as never)).toThrow(TypeError);
    expect(() => createSystemSampler({} as never)).toThrow(
      'createSystemSampler requires a probe. On Node/Bun/Deno use createNativeSystemSampler() from "@pelen/kit/system/native"; on edge runtimes pass a custom SystemProbe.',
    );
  });
});

describe("@pelen/kit/system/native", () => {
  it("samples through the native probe with injected deps", async () => {
    const sampler = createNativeSystemSampler({ minIntervalMs: 0, enableGpu: false, deps: { platform: "win32" } });
    const snapshot = await sampler.sample();
    expect(snapshot.platform).toBe("win32");
    expect(snapshot.memory.totalBytes).toBeGreaterThan(0);
  });

  it("still exports createNativeSystemProbe", async () => {
    const snapshot = await createNativeSystemProbe({ platform: "win32" }).sample({ enableGpu: false });
    expect(snapshot.hostname).toBeUndefined();
  });
});
```

`tests/public-api.test.ts` host `it` add `import("../dist/system/native/index.js")` → `expect(Object.keys(systemNative).sort()).toEqual(["createNativeSystemProbe", "createNativeSystemSampler"]);` and remove `"createNativeSystemProbe"` from the `systemServer` expected list (~line 162).
- [ ] **Step 2: Run** `npm run build && npx vitest run --project node tests/system/native-sampler.test.ts` → FAIL (`Cannot find module '../../src/system/native/index.js'`).
- [ ] **Step 3: Implement.**

```bash
mkdir -p src/system/native
for f in probe os-utils macos linux linux-parsers gpu; do git mv "src/system/server/$f.ts" "src/system/native/$f.ts"; done
```

Import rewrites (`"../index.js"` stays — it still resolves to `src/system/index.ts`): `probe.ts:18` → `import type { NativeSystemProbeDeps } from "./types.js"; import type { SystemProbe, SystemProbeOptions } from "../server/types.js";`. `macos.ts`, `linux.ts`, `gpu.ts` keep `"./types.js"` (now native types). Move lines 3-19 (`ExecFileOptions`, `ExecFileResult`, `ExecFileLike`) and 70-84 (`StatFsResult`, `NativeSystemProbeDeps`) of `src/system/server/types.ts` verbatim into `src/system/native/types.ts`, plus:

```ts
import type { CreateSystemSamplerOptions } from "../server/types.js";

/** Options for {@link createNativeSystemSampler}. */
export interface CreateNativeSystemSamplerOptions extends Omit<CreateSystemSamplerOptions, "probe"> {
  /**
   * Dependency overrides forwarded to `createNativeSystemProbe` (tests, custom platforms).
   * @default real `node:os`, `node:fs/promises` and `node:child_process`
   */
  deps?: NativeSystemProbeDeps;
}
```

In `src/system/server/types.ts` make `CreateSystemSamplerOptions.probe` required: `probe: SystemProbe;` (TSDoc: "System Probe to sample. Use `createNativeSystemProbe()` from `@pelen/kit/system/native` on Node/Bun/Deno").

`src/system/server/sampler.ts`: delete `import { createNativeSystemProbe } from "./probe.js";`; change signature and probe line:

```ts
const MISSING_PROBE_MESSAGE =
  'createSystemSampler requires a probe. On Node/Bun/Deno use createNativeSystemSampler() from "@pelen/kit/system/native"; on edge runtimes pass a custom SystemProbe.';

/**
 * …existing summary…
 * @throws {TypeError} When `options.probe` is missing.
 */
export function createSystemSampler(options: CreateSystemSamplerOptions): SystemSampler {
  const probe = options?.probe;
  if (probe === undefined || probe === null || typeof probe.sample !== "function") {
    throw new TypeError(MISSING_PROBE_MESSAGE);
  }
```

`src/system/native/sampler.ts`:

```ts
import { createSystemSampler } from "../server/sampler.js";
import type { SystemSampler } from "../server/types.js";
import { createNativeSystemProbe } from "./probe.js";
import type { CreateNativeSystemSamplerOptions } from "./types.js";

/**
 * System Sampler backed by the native OS/GPU probe (Node, Bun, Deno).
 *
 * @param options - Sampler options plus optional native probe `deps`.
 * @returns A coalescing, rate-limited System Sampler.
 * @example
 * ```ts
 * import { createSystemHandler } from "@pelen/kit/system/server";
 * import { createNativeSystemSampler } from "@pelen/kit/system/native";
 *
 * export const handleSystem = createSystemHandler({ sampler: createNativeSystemSampler({ minIntervalMs: 1_000 }) });
 * ```
 */
export function createNativeSystemSampler(options: CreateNativeSystemSamplerOptions = {}): SystemSampler {
  const { deps, ...samplerOptions } = options;
  return createSystemSampler({ ...samplerOptions, probe: createNativeSystemProbe(deps) });
}
```

`src/system/native/index.ts`:

```ts
/**
 * Host Entry Point `@pelen/kit/system/native` (capabilities `os`, `fs`,
 * `child_process`): native System Probe and Sampler. Node, Bun and Deno.
 * @packageDocumentation
 */
export { createNativeSystemProbe } from "./probe.js";
export { createNativeSystemSampler } from "./sampler.js";
export type {
  CreateNativeSystemSamplerOptions,
  ExecFileLike,
  ExecFileOptions,
  ExecFileResult,
  NativeSystemProbeDeps,
  StatFsResult,
} from "./types.js";
```

Add full TSDoc + `@example` to `createNativeSystemProbe`. `src/system/server/index.ts`: remove `ExecFileLike`, `ExecFileOptions`, `ExecFileResult`, `NativeSystemProbeDeps`, `StatFsResult` from the type export and delete line 16.

Manifest row after `./system/server`: `{ specifier: "./system/native", srcDir: "system/native", runtime: "host", capabilities: ["os", "fs", "child_process"] },`. `package.json#exports` after `"./system/server"`: `"./system/native": { "types": "./dist/system/native/index.d.ts", "import": "./dist/system/native/index.js" },`. Boundaries: `PEERS_ALLOWED["system/native"] = NONE`, `INTERNAL_ALLOWED["system/native"] = ["system", "system/server", "system/native"]`; delete the seven `// T8` ledger lines (ledger is now `[]`). `REQUIRED_FILES`: 4 `dist/system/native/index.*` rows. `SERVER_TYPECHECK_SOURCE` (~810): drop `createNativeSystemProbe,` from the `system/server` import; add `import { createNativeSystemProbe, createNativeSystemSampler } from "@pelen/kit/system/native";` and `const nativeSampler: SystemSampler = createNativeSystemSampler({ minIntervalMs: 1_000 }); void nativeSampler;`. Site: `"@pelen/kit/system/native": ["../src/system/native/index.ts"],` and alias `{ find: /^@pelen\/kit\/system\/native$/, replacement: `${dist}system/native/index.js` },`.

Tests: `tests/system/system-server.test.ts` — `createNativeSystemProbe` import from `../../src/system/native/index.js`; lines 10-19 paths `../../src/system/native/gpu.js`, `../../src/system/native/linux.js`. `tests/system/system-edge-cases.test.ts` — same for `createNativeSystemProbe`, `type ExecFileLike` (from native index), lines 18-25 → `../../src/system/native/{gpu,linux,macos}.js`. `tests/rpc/trpc-*.test.ts` already pass probes (no change). Demo: `demo/server/app.ts:26-32` drop `createNativeSystemProbe,` from the `system/server` import, add `import { createNativeSystemSampler } from "@pelen/kit/system/native";`, line 158 → `const sampler = createNativeSystemSampler({ minIntervalMs: 1_000 });` and remove `createSystemSampler` from the import if now unused.

- [ ] **Step 4: Run** `npm run build && npx vitest run --project node tests/public-api.test.ts -u` (systemServer snapshot loses `createNativeSystemProbe`), `npx vitest run --project node` → PASS; `npm run typecheck` → PASS; demo typecheck/test if `demo/node_modules` exists → PASS.
- [ ] **Step 5: Commit**

```bash
git add src/system scripts/lib/entry-points.mjs package.json scripts/verify-package.mjs site/tsconfig.json site/vite.config.ts demo/server/app.ts tests/boundaries.test.ts tests/public-api.test.ts tests/__snapshots__/public-api.test.ts.snap tests/system
git commit -m "feat(system)!: move native probe to @pelen/kit/system/native and require a sampler probe (#87)

BREAKING CHANGE: createNativeSystemProbe and native probe types moved to
@pelen/kit/system/native (new createNativeSystemSampler); createSystemSampler
now requires options.probe.

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 9: Enforcement closure — empty ledger and `tsconfig.web.json`

**Files:** Create `tsconfig.web.json`; Modify `tests/boundaries.test.ts`, `package.json` (`typecheck`), `tests/scripts/entry-points.test.ts`
**Glossary/seam:** Web-standard Core
**Depends on:** T3, T4, T5, T6, T7, T8
**Parallel-safe with:** T10, T17
**Complexity:** standard

- [ ] **Step 1: Write failing test** — append to `tests/scripts/entry-points.test.ts`:

```ts
  it("type-checks every web srcDir except ui with types: [] and excludes host srcDirs", () => {
    const config = JSON.parse(readFileSync(resolve(root, "tsconfig.web.json"), "utf8")) as {
      compilerOptions: { types: string[]; lib: string[] };
      include: string[];
      exclude: string[];
    };
    expect(config.compilerOptions.types).toEqual([]);
    expect(config.compilerOptions.lib).toEqual(expect.arrayContaining(["ES2022", "DOM", "DOM.Iterable"]));
    const expectedInclude = ENTRY_POINTS.filter((entry) => entry.runtime === "web" && entry.srcDir !== "ui").map((entry) =>
      entry.srcDir === "index.ts" ? "src/index.ts" : `src/${entry.srcDir}/**/*.ts`,
    );
    expect([...config.include].sort()).toEqual(expectedInclude.sort());
    for (const host of ENTRY_POINTS.filter((entry) => entry.runtime === "host")) {
      expect(config.exclude, host.srcDir).toContain(`src/${host.srcDir}/**`);
    }
  });
```

and in `tests/boundaries.test.ts` replace the ledger test body with a strict assertion (delete `KNOWN_VIOLATIONS`):

```ts
  it("forbids Node built-ins and Node globals in web Entry Points", () => {
    expect(collectViolations().map(violationKey)).toEqual([]);
  }, 120_000);
```

- [ ] **Step 2: Run** `npx vitest run --project node tests/scripts/entry-points.test.ts` → FAIL (`ENOENT … tsconfig.web.json`).
- [ ] **Step 3: Implement** `tsconfig.web.json`:

```json
{
  "extends": "./tsconfig.json",
  "compilerOptions": {
    "types": [],
    "lib": ["ES2022", "DOM", "DOM.Iterable"],
    "noEmit": true,
    "skipLibCheck": true
  },
  "include": [
    "src/index.ts",
    "src/ai/**/*.ts",
    "src/themes/**/*.ts",
    "src/chat/**/*.ts",
    "src/chat/server/**/*.ts",
    "src/system/**/*.ts",
    "src/system/server/**/*.ts",
    "src/eval/**/*.ts",
    "src/eval/server/**/*.ts",
    "src/rpc/**/*.ts",
    "src/rpc/server/**/*.ts",
    "src/skills/**/*.ts",
    "src/testing/**/*.ts"
  ],
  "exclude": ["src/ai/fs/**", "src/eval/fs/**", "src/system/native/**", "src/ui/**", "dist", "node_modules"]
}
```

`package.json` `typecheck` → `"npm run build && tsc --noEmit -p tsconfig.json && tsc --noEmit -p tsconfig.web.json && tsc --noEmit -p site/tsconfig.json"`. If `tsc -p tsconfig.web.json` reports a missing DOM lib type for async-iterable streams, add `"DOM.AsyncIterable"` to `lib` (and to the test's `arrayContaining`); any other error is a real Node-type dependency: replace it with a Web API in this task.
- [ ] **Step 4: Run** `npm run typecheck` → PASS; `npx vitest run --project node` → PASS.
- [ ] **Step 5: Commit**

```bash
git add tsconfig.web.json package.json tests/boundaries.test.ts tests/scripts/entry-points.test.ts
git commit -m "test(boundaries): close the violation ledger and type-check web Entry Points without Node types (#87)

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 10: Dependency-free import-graph walker

**Files:** Create `scripts/lib/import-graph.mjs`, `scripts/lib/import-graph.d.mts`, `tests/fixtures/node-leak/index.js`, `tests/fixtures/node-leak/lib/inner.js`; Test `tests/scripts/import-graph.test.ts`
**Glossary/seam:** Entry Point Manifest (consumers), Web-standard Core
**Depends on:** none
**Parallel-safe with:** T1–T9, T11, T17 (new files only)
**Complexity:** complex

Design: scans tsc-emitted ESM with line-anchored regexes (tsc emits every top-level `import`/`export … from` at column 0, so JSDoc `@example` imports inside ` * ` comment lines and escaped strings in `dist/skills/data.js` never match); dynamic `import("x")` is matched on lines not starting with `*` or `//`. Uses only `URL` (no `node:*`), so the file is copied verbatim into Bun/Deno consumers.

- [ ] **Step 1: Write failing tests** `tests/scripts/import-graph.test.ts`:

```ts
import { readFileSync } from "node:fs";
import { builtinModules } from "node:module";
import { fileURLToPath, pathToFileURL } from "node:url";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import {
  extractModuleSpecifiers,
  hasNodeTypesReference,
  isBuiltinSpecifier,
  resolveExportTarget,
  walkImportGraph,
} from "../../scripts/lib/import-graph.mjs";

const reader = (files: Record<string, string>) => (url: string): string => {
  const text = files[url];
  if (text === undefined) throw new Error(`missing ${url}`);
  return text;
};
const base = "file:///pkg/dist/";

describe("extractModuleSpecifiers", () => {
  it("finds static, re-export, side-effect, multiline and dynamic imports", () => {
    const source = [
      'import { a } from "./a.js";',
      'import * as b from "./b.js";',
      'import c, { d } from "openai";',
      'export * from "./e.js";',
      'export { f } from "./f.js";',
      'export * as g from "./g.js";',
      'import "./side.js";',
      "import {",
      "  h,",
      "  i,",
      '} from "./multi.js";',
      'const lazy = () => import("./lazy.js");',
    ].join("\n");
    expect(extractModuleSpecifiers(source)).toEqual([
      "./a.js", "./b.js", "openai", "./e.js", "./f.js", "./g.js", "./multi.js", "./side.js", "./lazy.js",
    ]);
  });

  it("ignores JSDoc examples, comments and escaped string contents", () => {
    const source = [
      "/**",
      " * @example",
      ' * import { openCodeAuthFile } from "@pelen/kit/ai/fs";',
      ' * const x = await import("node:fs");',
      " */",
      '// import { y } from "node:os";',
      'export const doc = "import { z } from \\"node:path\\"; import(\\"node:fs\\")";',
    ].join("\n");
    expect(extractModuleSpecifiers(source)).toEqual([]);
  });
});

describe("helpers", () => {
  it("detects reference types=node in declarations", () => {
    expect(hasNodeTypesReference('/// <reference types="node" />\nexport {};')).toBe(true);
    expect(hasNodeTypesReference('/// <reference lib="dom" />\nexport {};')).toBe(false);
  });

  it("classifies built-ins", () => {
    for (const s of ["node:fs", "fs", "fs/promises", "bun:sqlite"]) expect(isBuiltinSpecifier(s, builtinModules), s).toBe(true);
    for (const s of ["openai", "fsx", "./fs.js", "@pelen/kit/ai"]) expect(isBuiltinSpecifier(s, builtinModules), s).toBe(false);
  });

  it("resolves package exports for condition lists", () => {
    const exportsField = {
      ".": { types: "./dist/index.d.ts", import: "./dist/index.js" },
      "./ui": { types: "./dist/ui/index.d.ts", solid: "./dist/ui/index.jsx", import: "./dist/ui/index.js" },
      "./css": "./dist/x.css",
      "./nested": { import: { types: "./n.d.ts", default: "./n.js" } },
    };
    expect(resolveExportTarget(exportsField, ".", ["import", "default"])).toBe("./dist/index.js");
    expect(resolveExportTarget(exportsField, "./ui", ["import", "default"])).toBe("./dist/ui/index.js");
    expect(resolveExportTarget(exportsField, "./ui", ["types"])).toBe("./dist/ui/index.d.ts");
    expect(resolveExportTarget(exportsField, "./css", ["import"])).toBe("./dist/x.css");
    expect(resolveExportTarget(exportsField, "./nested", ["import", "default"])).toBe("./n.js");
    expect(resolveExportTarget(exportsField, "./missing", ["import"])).toBeUndefined();
  });
});

describe("walkImportGraph", () => {
  it("follows relative imports, stops at allowed packages and reports built-ins with their importer", () => {
    const files = {
      [`${base}index.js`]: 'export * from "./a.js";\nimport "openai";\nimport "zod/v4";',
      [`${base}a.js`]: 'import { b } from "./b.js";\nexport const a = b;',
      [`${base}b.js`]: 'import { readFile } from "node:fs/promises";\nimport "./a.js";\nexport const b = readFile;',
    };
    const result = walkImportGraph({
      entries: [`${base}index.js`],
      readText: reader(files),
      resolveBare: () => undefined,
      builtins: builtinModules,
      stopPackages: ["openai", "zod"],
    });
    expect(result.files).toEqual([`${base}index.js`, `${base}a.js`, `${base}b.js`]);
    expect(result.violations).toEqual([{ from: `${base}b.js`, specifier: "node:fs/promises", reason: "builtin" }]);
  });

  it("reports unresolved bare packages and resolves self-references", () => {
    const files = {
      [`${base}index.js`]: 'import "left-pad";\nimport "@pelen/kit/themes";',
      [`${base}themes/index.js`]: "export const t = 1;",
    };
    const result = walkImportGraph({
      entries: [`${base}index.js`],
      readText: reader(files),
      resolveBare: (specifier: string) => (specifier === "@pelen/kit/themes" ? `${base}themes/index.js` : undefined),
      builtins: builtinModules,
      stopPackages: [],
    });
    expect(result.files).toContain(`${base}themes/index.js`);
    expect(result.violations).toEqual([{ from: `${base}index.js`, specifier: "left-pad", reason: "unresolved" }]);
  });

  it("maps .js to .d.ts and flags node type references in dts mode", () => {
    const files = {
      [`${base}index.d.ts`]: 'export * from "./a.js";',
      [`${base}a.d.ts`]: '/// <reference types="node" />\nexport type A = import("node:fs").Stats;',
    };
    const result = walkImportGraph({
      entries: [`${base}index.d.ts`], readText: reader(files), resolveBare: () => undefined, builtins: builtinModules, stopPackages: [], dts: true,
    });
    expect(result.violations).toEqual([
      { from: `${base}a.d.ts`, specifier: "node", reason: "node-types-reference" },
      { from: `${base}a.d.ts`, specifier: "node:fs", reason: "builtin" },
    ]);
  });

  it("fails on the shared node-leak canary fixture", () => {
    const entry = pathToFileURL(resolve(import.meta.dirname, "../fixtures/node-leak/index.js")).href;
    const result = walkImportGraph({
      entries: [entry],
      readText: (url: string) => readFileSync(fileURLToPath(url), "utf8"),
      resolveBare: () => undefined,
      builtins: builtinModules,
      stopPackages: [],
    });
    expect(result.violations.map((violation) => violation.specifier)).toEqual(["node:fs"]);
  });
});
```

Fixtures — `tests/fixtures/node-leak/index.js`: `export { leak } from "./lib/inner.js";`; `tests/fixtures/node-leak/lib/inner.js`: `import { readFileSync } from "node:fs";\n\nexport const leak = () => readFileSync;`.

- [ ] **Step 2: Run** `npx vitest run --project node tests/scripts/import-graph.test.ts` → FAIL (`Cannot find module '../../scripts/lib/import-graph.mjs'`).
- [ ] **Step 3: Implement** `scripts/lib/import-graph.mjs`:

```js
// Dependency-free import-graph walker over tsc-emitted ESM and .d.ts files.
// Web-standard only (URL); copied verbatim into Bun/Deno tarball consumers.

const STATIC_FROM =
  /^(?:import|export)\s+(?:type\s+)?(?:\*(?:\s+as\s+[\w$]+)?|\{[^}]*\}|[\w$]+(?:\s*,\s*(?:\{[^}]*\}|\*\s+as\s+[\w$]+))?)\s*from\s*["']([^"'\n]+)["']/gm;
const SIDE_EFFECT = /^import\s*["']([^"'\n]+)["']/gm;
const DYNAMIC = /\bimport\s*\(\s*["']([^"'\\\n]+)["']\s*\)/g;
const NODE_TYPES_REFERENCE = /^\/\/\/\s*<reference\s+types\s*=\s*["']node["']/m;
const RUNTIME_PREFIXES = ["node:", "bun:"];

/** @param {string} source */
export function extractModuleSpecifiers(source) {
  const found = [];
  for (const match of source.matchAll(STATIC_FROM)) found.push(match[1]);
  for (const match of source.matchAll(SIDE_EFFECT)) found.push(match[1]);
  for (const line of source.split("\n")) {
    if (/^\s*(?:\*|\/\/|\/\*)/.test(line)) continue;
    for (const match of line.matchAll(DYNAMIC)) found.push(match[1]);
  }
  return found;
}

/** @param {string} source */
export function hasNodeTypesReference(source) {
  return NODE_TYPES_REFERENCE.test(source);
}

/** @param {string} specifier @param {readonly string[]} builtins */
export function isBuiltinSpecifier(specifier, builtins) {
  if (RUNTIME_PREFIXES.some((prefix) => specifier.startsWith(prefix))) return true;
  return builtins.some((name) => name.replace(/^node:/, "") === specifier);
}

/** @param {unknown} target @param {readonly string[]} conditions @returns {string | undefined} */
function pickTarget(target, conditions) {
  if (typeof target === "string") return target;
  if (target === null || typeof target !== "object" || Array.isArray(target)) return undefined;
  for (const [condition, value] of Object.entries(target)) {
    if (conditions.includes(condition)) {
      const picked = pickTarget(value, conditions);
      if (picked !== undefined) return picked;
    }
  }
  return undefined;
}

/** @param {Record<string, unknown>} exportsField @param {string} subpath @param {readonly string[]} conditions */
export function resolveExportTarget(exportsField, subpath, conditions) {
  if (!Object.hasOwn(exportsField, subpath)) return undefined;
  return pickTarget(exportsField[subpath], conditions);
}

/** @param {string} specifier @param {readonly string[]} stopPackages */
function isStopped(specifier, stopPackages) {
  return stopPackages.some((name) => specifier === name || specifier.startsWith(`${name}/`));
}

/**
 * @param {import("./import-graph.d.mts").WalkImportGraphOptions} options
 * @returns {import("./import-graph.d.mts").ImportGraphResult}
 */
export function walkImportGraph({ entries, readText, resolveBare, builtins, stopPackages, dts = false }) {
  const files = [];
  const violations = [];
  const seen = new Set();
  const queue = [...entries];
  while (queue.length > 0) {
    const url = queue.shift();
    if (seen.has(url)) continue;
    seen.add(url);
    let source;
    try {
      source = readText(url);
    } catch {
      violations.push({ from: url, specifier: url, reason: "unreadable" });
      continue;
    }
    files.push(url);
    if (dts && hasNodeTypesReference(source)) violations.push({ from: url, specifier: "node", reason: "node-types-reference" });
    for (const specifier of extractModuleSpecifiers(source)) {
      if (specifier.startsWith("./") || specifier.startsWith("../") || specifier.startsWith("file:")) {
        const target = dts ? specifier.replace(/\.jsx?$/, ".d.ts") : specifier;
        queue.push(new URL(target, url).href);
      } else if (isBuiltinSpecifier(specifier, builtins)) {
        violations.push({ from: url, specifier, reason: "builtin" });
      } else if (!isStopped(specifier, stopPackages)) {
        const resolved = resolveBare(specifier, url);
        if (resolved === undefined) violations.push({ from: url, specifier, reason: "unresolved" });
        else queue.push(resolved);
      }
    }
  }
  return { files, violations };
}
```

Note the extraction order in the first test: all static matches, then side-effect matches, then dynamic matches (`./multi.js` precedes `./side.js`) — the test encodes that order. `scripts/lib/import-graph.d.mts`:

```ts
export type ImportViolationReason = "builtin" | "node-types-reference" | "unresolved" | "unreadable";
export interface ImportViolation { readonly from: string; readonly specifier: string; readonly reason: ImportViolationReason }
export interface WalkImportGraphOptions {
  readonly entries: readonly string[];
  readonly readText: (url: string) => string;
  readonly resolveBare: (specifier: string, fromUrl: string) => string | undefined;
  readonly builtins: readonly string[];
  readonly stopPackages: readonly string[];
  readonly dts?: boolean;
}
export interface ImportGraphResult { readonly files: string[]; readonly violations: ImportViolation[] }
export declare function extractModuleSpecifiers(source: string): string[];
export declare function hasNodeTypesReference(source: string): boolean;
export declare function isBuiltinSpecifier(specifier: string, builtins: readonly string[]): boolean;
export declare function resolveExportTarget(exportsField: Record<string, unknown>, subpath: string, conditions: readonly string[]): string | undefined;
export declare function walkImportGraph(options: WalkImportGraphOptions): ImportGraphResult;
```

- [ ] **Step 4: Run** `npx vitest run --project node tests/scripts/import-graph.test.ts` → PASS; `npm run typecheck`, `npm run lint` → PASS.
- [ ] **Step 5: Commit**

```bash
git add scripts/lib/import-graph.mjs scripts/lib/import-graph.d.mts tests/scripts/import-graph.test.ts tests/fixtures/node-leak
git commit -m "feat(scripts): add dependency-free import-graph walker with node-leak canary (#87)

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 11: Runtime-aware tests and `test:deno`

**Files:** Create `tests/helpers/runtime.ts`; Modify `tests/ai/security.test.ts:519-616`, `package.json` (scripts); Test `tests/helpers/runtime.test.ts`
**Glossary/seam:** Runtime
**Depends on:** T5 (same security test block)
**Parallel-safe with:** T10, T17
**Complexity:** standard

- [ ] **Step 1: Write failing test** `tests/helpers/runtime.test.ts`:

```ts
import { describe, expect, it } from "vitest";
import { currentRuntime, scriptRunnerArgs } from "./runtime.js";

describe("runtime helpers", () => {
  it("detects the runtime from globals", () => {
    expect(currentRuntime({})).toBe("node");
    expect(currentRuntime({ Bun: {} })).toBe("bun");
    expect(currentRuntime({ Deno: {}, Bun: {} })).toBe("deno");
    expect(currentRuntime()).toBe(process.versions.deno ? "deno" : process.versions.bun ? "bun" : "node");
  });

  it("builds a script invocation per runtime", () => {
    expect(scriptRunnerArgs("/tmp/x.mjs", "node", "/bin/node")).toEqual({ command: "/bin/node", args: ["/tmp/x.mjs"] });
    expect(scriptRunnerArgs("/tmp/x.mjs", "bun", "/bin/bun")).toEqual({ command: "/bin/bun", args: ["/tmp/x.mjs"] });
    expect(scriptRunnerArgs("/tmp/x.mjs", "deno", "/bin/deno")).toEqual({ command: "/bin/deno", args: ["run", "-A", "/tmp/x.mjs"] });
  });
});
```

- [ ] **Step 2: Run** `npx vitest run --project node tests/helpers/runtime.test.ts` → FAIL (`Cannot find module './runtime.js'`).
- [ ] **Step 3: Implement** `tests/helpers/runtime.ts`:

```ts
import { execFileSync } from "node:child_process";

export type TestRuntime = "node" | "bun" | "deno";

/** Runtime executing this test file (Deno and Bun expose their own globals). */
export function currentRuntime(globals: { readonly Deno?: unknown; readonly Bun?: unknown } = globalThis as never): TestRuntime {
  if (globals.Deno !== undefined) return "deno";
  if (globals.Bun !== undefined) return "bun";
  return "node";
}

/** Command + args that run an ES module file on `runtime` (`process.execPath` is node, bun or deno). */
export function scriptRunnerArgs(
  scriptPath: string,
  runtime: TestRuntime = currentRuntime(),
  execPath: string = process.execPath,
): { command: string; args: string[] } {
  return runtime === "deno"
    ? { command: execPath, args: ["run", "-A", scriptPath] }
    : { command: execPath, args: [scriptPath] };
}

/** Env entries a child runtime needs besides PATH/HOME (Deno's cache dir survives a HOME override). */
export function runtimeChildEnv(runtime: TestRuntime = currentRuntime()): Record<string, string> {
  if (runtime !== "deno") return {};
  const denoDir =
    process.env.DENO_DIR ??
    (JSON.parse(execFileSync(process.execPath, ["info", "--json"], { encoding: "utf8" })) as { denoDir: string }).denoDir;
  return { DENO_DIR: denoDir };
}
```

`tests/ai/security.test.ts`: import `{ currentRuntime, runtimeChildEnv, scriptRunnerArgs } from "../helpers/runtime.js"`; in the script text replace `module.syncBuiltinESMExports();` with `module.syncBuiltinESMExports?.();`; replace the `execFileAsync(process.execPath, ["--input-type=module", "-e", script], {…})` call with:

```ts
    const scriptPath = join(tempDir, "cold-import.mjs");
    await writeFile(scriptPath, script, "utf8");
    const runtime = currentRuntime();
    const { command, args } = scriptRunnerArgs(scriptPath, runtime);
    const { stdout } = await execFileAsync(command, args, {
      cwd: process.cwd(),
      env: { PATH: process.env.PATH ?? "", HOME: tempDir, ...runtimeChildEnv(runtime) },
      timeout: 30_000,
    });
```

(`cwd` = repo root so Bun/Deno resolve `openai` from the repo's `node_modules`; the temp script path lives outside `dist/`/`node_modules`, and loader reads of it are Rust-side on Deno.)

`package.json` scripts: add `"test:deno": "npm run build && deno run -A npm:vitest run --project node"` after `test:bun`.
- [ ] **Step 4: Run** `npx vitest run --project node` → PASS; `bun --bun run test:bun` → PASS (if bun installed); `npm run test:deno` → PASS 100% (previously 1264/1265; if deno is not installed locally, record that and rely on the T16 CI job); `npm run typecheck` → PASS.
- [ ] **Step 5: Commit**

```bash
git add tests/helpers/runtime.ts tests/helpers/runtime.test.ts tests/ai/security.test.ts package.json
git commit -m "test: run the cold-import security test on Node, Bun and Deno and add test:deno (#87)

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 12: Runtime selection flags and dist web-graph check in `verify-package`

**Files:** Create `scripts/lib/runtime-flags.mjs`, `scripts/lib/runtime-flags.d.mts`; Modify `scripts/verify-package.mjs` (11, 210-294, 374-379, 1565-1570, 1613-1620, 1933-2024); Test `tests/scripts/runtime-flags.test.ts`
**Glossary/seam:** Runtime, Entry Point Manifest
**Depends on:** T9, T10
**Parallel-safe with:** T17
**Complexity:** standard

Decision: `--bun` stays the CI-compatible alias for `--runtimes=bun --require-runtimes` (today it already fails when bun is missing). Unknown flags fail fast.

- [ ] **Step 1: Write failing test** `tests/scripts/runtime-flags.test.ts`:

```ts
import { describe, expect, it } from "vitest";
import { parseRuntimeFlags, resolveRuntimeSelection } from "../../scripts/lib/runtime-flags.mjs";

const available = (names: string[]) => (runtime: string) => runtime === "edge" || names.includes(runtime);

describe("parseRuntimeFlags", () => {
  it("defaults to every available runtime", () => {
    expect(parseRuntimeFlags([])).toEqual({ runtimes: undefined, requireRuntimes: false, runtimeOnly: false });
  });
  it("parses lists, requirement and runtime-only", () => {
    expect(parseRuntimeFlags(["--runtimes=deno,edge", "--require-runtimes", "--runtime-only"])).toEqual({
      runtimes: ["deno", "edge"], requireRuntimes: true, runtimeOnly: true,
    });
  });
  it("keeps --bun as an alias for --runtimes=bun --require-runtimes", () => {
    expect(parseRuntimeFlags(["--bun"])).toEqual({ runtimes: ["bun"], requireRuntimes: true, runtimeOnly: false });
  });
  it("rejects unknown runtimes, empty lists and unknown flags", () => {
    expect(() => parseRuntimeFlags(["--runtimes=workerd"])).toThrow('Unknown runtime "workerd"');
    expect(() => parseRuntimeFlags(["--runtimes="])).toThrow("--runtimes= needs at least one of bun, deno, edge");
    expect(() => parseRuntimeFlags(["--fast"])).toThrow("Unknown verify-package flag: --fast");
  });
});

describe("resolveRuntimeSelection", () => {
  it("selects available runtimes by default and skips missing ones", () => {
    expect(resolveRuntimeSelection(parseRuntimeFlags([]), available(["bun"]))).toEqual({ selected: ["bun", "edge"], skipped: [], runtimeOnly: false });
    expect(resolveRuntimeSelection(parseRuntimeFlags(["--runtimes=deno"]), available([]))).toEqual({ selected: [], skipped: ["deno"], runtimeOnly: false });
  });
  it("fails when a required runtime binary is missing", () => {
    expect(() => resolveRuntimeSelection(parseRuntimeFlags(["--runtimes=deno", "--require-runtimes"]), available([]))).toThrow(
      "deno runtime required by --require-runtimes but its binary was not found",
    );
  });
  it("refuses --runtime-only with nothing selected", () => {
    expect(() => resolveRuntimeSelection(parseRuntimeFlags(["--runtimes=bun", "--runtime-only"]), available([]))).toThrow(
      "--runtime-only selected no runtime to verify",
    );
  });
});
```

- [ ] **Step 2: Run** `npx vitest run --project node tests/scripts/runtime-flags.test.ts` → FAIL (module missing).
- [ ] **Step 3: Implement** `scripts/lib/runtime-flags.mjs`:

```js
export const RUNTIMES = Object.freeze(["bun", "deno", "edge"]);

/** @param {readonly string[]} argv */
export function parseRuntimeFlags(argv) {
  /** @type {Set<string> | undefined} */
  let runtimes;
  let requireRuntimes = false;
  let runtimeOnly = false;
  for (const arg of argv) {
    if (arg === "--bun") {
      runtimes = new Set([...(runtimes ?? []), "bun"]);
      requireRuntimes = true;
    } else if (arg === "--require-runtimes") {
      requireRuntimes = true;
    } else if (arg === "--runtime-only") {
      runtimeOnly = true;
    } else if (arg.startsWith("--runtimes=")) {
      const names = arg.slice("--runtimes=".length).split(",").map((name) => name.trim()).filter(Boolean);
      if (names.length === 0) throw new Error("--runtimes= needs at least one of bun, deno, edge");
      for (const name of names) {
        if (!RUNTIMES.includes(name)) throw new Error(`Unknown runtime "${name}" in --runtimes (expected bun, deno, edge)`);
      }
      runtimes = new Set([...(runtimes ?? []), ...names]);
    } else {
      throw new Error(`Unknown verify-package flag: ${arg}`);
    }
  }
  return { runtimes: runtimes === undefined ? undefined : [...runtimes].sort(), requireRuntimes, runtimeOnly };
}

/** @param {ReturnType<typeof parseRuntimeFlags>} flags @param {(runtime: string) => boolean} isAvailable */
export function resolveRuntimeSelection(flags, isAvailable) {
  const requested = flags.runtimes ?? RUNTIMES.filter((runtime) => isAvailable(runtime));
  const selected = [];
  const skipped = [];
  for (const runtime of requested) {
    if (isAvailable(runtime)) selected.push(runtime);
    else if (flags.requireRuntimes) throw new Error(`${runtime} runtime required by --require-runtimes but its binary was not found`);
    else skipped.push(runtime);
  }
  if (flags.runtimeOnly && selected.length === 0) throw new Error("--runtime-only selected no runtime to verify");
  return { selected, skipped, runtimeOnly: flags.runtimeOnly };
}
```

`runtime-flags.d.mts`: `export type RuntimeName = "bun" | "deno" | "edge"; export interface RuntimeFlags { readonly runtimes: RuntimeName[] | undefined; readonly requireRuntimes: boolean; readonly runtimeOnly: boolean } export interface RuntimeSelection { readonly selected: RuntimeName[]; readonly skipped: RuntimeName[]; readonly runtimeOnly: boolean } export declare const RUNTIMES: readonly RuntimeName[]; export declare function parseRuntimeFlags(argv: readonly string[]): RuntimeFlags; export declare function resolveRuntimeSelection(flags: RuntimeFlags, isAvailable: (runtime: RuntimeName) => boolean): RuntimeSelection;`

`scripts/verify-package.mjs`:
- Imports: add `readFileSync` to the `node:fs` import, `builtinModules` from `node:module`, `pathToFileURL` to the `node:url` import, `{ ENTRY_POINTS, distEntryFile } from "./lib/entry-points.mjs"`, `{ resolveExportTarget, walkImportGraph } from "./lib/import-graph.mjs"`, `{ parseRuntimeFlags, resolveRuntimeSelection } from "./lib/runtime-flags.mjs"`.
- Line 11 → `const runtimeFlags = parseRuntimeFlags(process.argv.slice(2));`. Replace `hasBun()` with `function hasBinary(name) { const probe = spawnSync(name, ["--version"], { stdio: "ignore" }); return !probe.error && probe.status === 0; }`.
- In `main()` before `verifyDistBoundaries()`: `const selection = resolveRuntimeSelection(runtimeFlags, (runtime) => runtime === "edge" || hasBinary(runtime)); console.log(`Runtime consumers: ${selection.selected.join(", ") || "none"}${selection.skipped.length ? ` (skipped, binary missing: ${selection.skipped.join(", ")})` : ""}`);`. Pass `selection` into `verifyBareServerConsumer`/`verifyServerConsumer`; their Bun branches become `if (selection.selected.includes("bun")) { runCommand("bun", …) }` (drop the `runBunRequired` throws and the "skipping Bun smoke" log). Wrap bare/server/react/solid/site calls in `if (!selection.runtimeOnly) { … }`. Add the runtime-consumer dispatch used by T13–T15: after the standard consumers add `for (const runtime of selection.selected) await RUNTIME_CONSUMERS[runtime](await createTempDir(`pelen-verify-${runtime}-`), tarballPath, pkg);` with `const RUNTIME_CONSUMERS = {};` declared above `main()` (T13–T15 add keys; until then the loop finds no handler — guard with `const verify = RUNTIME_CONSUMERS[runtime]; if (verify === undefined) { console.log(`${runtime} consumer not implemented yet`); continue; }`, which T15 removes).
- At the end of `verifyDistBoundaries()` add:

```js
  const pkg = JSON.parse(await readFile(join(repoRoot, "package.json"), "utf8"));
  const stopPackages = [...Object.keys(pkg.dependencies ?? {}), ...Object.keys(pkg.peerDependencies ?? {})];
  const graphOffenders = [];
  for (const entry of ENTRY_POINTS.filter((candidate) => candidate.runtime === "web")) {
    for (const mode of ["js", "dts"]) {
      const conditions = mode === "dts" ? ["types"] : ["import", "default"];
      const result = walkImportGraph({
        entries: [pathToFileURL(join(repoRoot, distEntryFile(entry, mode))).href],
        readText: (url) => readFileSync(fileURLToPath(url), "utf8"),
        resolveBare: (specifier) => {
          if (specifier !== pkg.name && !specifier.startsWith(`${pkg.name}/`)) return undefined;
          const target = resolveExportTarget(pkg.exports, specifier === pkg.name ? "." : `./${specifier.slice(pkg.name.length + 1)}`, conditions);
          return target === undefined ? undefined : pathToFileURL(join(repoRoot, target)).href;
        },
        builtins: builtinModules,
        stopPackages,
        dts: mode === "dts",
      });
      for (const violation of result.violations) {
        graphOffenders.push(`${entry.specifier} (${mode}): ${relative(repoRoot, fileURLToPath(violation.from))} -> ${violation.specifier} [${violation.reason}]`);
      }
    }
  }
  if (graphOffenders.length > 0) {
    throw new Error(`web Entry Points reach host built-ins:\n${graphOffenders.join("\n")}`);
  }
  console.log(`Verified dist import graphs of ${ENTRY_POINTS.filter((e) => e.runtime === "web").length} web Entry Points (JS + d.ts): no node:/built-in imports or node type references.`);
```

- [ ] **Step 4: Run** `npx vitest run --project node tests/scripts/runtime-flags.test.ts tests/workflows.test.ts` → PASS (shell-free assertions hold); `npm run verify:package -- --runtimes=edge` → PASS through the dist graph check and standard consumers (prints "edge consumer not implemented yet"); `npm run typecheck && npm run lint` → PASS.
- [ ] **Step 5: Commit**

```bash
git add scripts/lib/runtime-flags.mjs scripts/lib/runtime-flags.d.mts scripts/verify-package.mjs tests/scripts/runtime-flags.test.ts
git commit -m "feat(scripts): add runtime selection flags and dist web-graph check to verify-package (#87)

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 13: Shared runtime smoke and Edge consumer

**Files:** Create `scripts/consumers/canary.mjs`, `scripts/consumers/runtime-smoke.mjs`, `scripts/consumers/edge-worker.mjs`; Modify `scripts/verify-package.mjs`, `package.json`/`package-lock.json` (`esbuild` devDependency), `eslint.config.mjs`
**Glossary/seam:** Runtime (Cloudflare Workers, Vercel Edge), Env Source
**Depends on:** T12
**Parallel-safe with:** T17
**Complexity:** complex

- [ ] **Step 1: Red check first.** Add the edge consumer registration `RUNTIME_CONSUMERS.edge = verifyEdgeConsumer;` with a `verifyEdgeConsumer` that only installs the tarball and runs the canary bundle (Step 3 code, canary part only) but with the canary expectation inverted to prove the harness detects the leak: run `npm run verify:package -- --runtimes=edge --runtime-only` → FAIL with `Edge canary: esbuild reported Could not resolve "node:fs"` (proves esbuild neutral fails on a built-in). Then restore the correct expectation.
- [ ] **Step 2: Install esbuild pinned:** `npm install --save-dev --save-exact esbuild@0.28.2` (already in the lockfile transitively; diff limited to `package.json` devDependencies + lockfile root entry).
- [ ] **Step 3: Implement.**

`scripts/consumers/canary.mjs`:

```js
/** Fake key; consumers assert it never appears in any response body. */
export const CANARY_KEY = "sk-test-canary-runtime-smoke";
```

`scripts/consumers/runtime-smoke.mjs` (imports only web Entry Points):

```js
import { createRouter, memoryCooldownStore, openai, readEnv } from "@pelen/kit/ai";
import { createChatHandler, memorySessionStore } from "@pelen/kit/chat/server";
import { createEvalEngine, createEvalHandler, memoryEvalStore } from "@pelen/kit/eval/server";
import { createSystemHandler, createSystemSampler } from "@pelen/kit/system/server";
import { CANARY_KEY } from "./canary.mjs";

const SMOKE_TEXT = "smoke-ok";
const chunk = (delta, finishReason) =>
  `data: ${JSON.stringify({ id: "chatcmpl-smoke", object: "chat.completion.chunk", created: 0, model: "gpt-smoke", choices: [{ index: 0, delta, finish_reason: finishReason }] })}\n\n`;
const STREAM_BODY = `${chunk({ role: "assistant", content: SMOKE_TEXT }, null)}${chunk({}, "stop")}data: [DONE]\n\n`;
const COMPLETION_BODY = JSON.stringify({
  id: "chatcmpl-smoke", object: "chat.completion", created: 0, model: "gpt-smoke",
  choices: [{ index: 0, finish_reason: "stop", message: { role: "assistant", content: SMOKE_TEXT } }],
  usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 },
});

/** Canned OpenAI endpoint: 401 unless the canary key is sent; SSE for stream requests. */
export function cannedOpenAIFetch() {
  return async (input, init) => {
    const request = new Request(input, init);
    if (request.headers.get("authorization") !== `Bearer ${CANARY_KEY}`) {
      return new Response(JSON.stringify({ error: { message: "invalid key" } }), { status: 401, headers: { "content-type": "application/json" } });
    }
    const payload = await request.json();
    return payload.stream === true
      ? new Response(STREAM_BODY, { status: 200, headers: { "content-type": "text/event-stream" } })
      : new Response(COMPLETION_BODY, { status: 200, headers: { "content-type": "application/json" } });
  };
}

export function createSmokeRouter({ env } = {}) {
  return createRouter({
    providers: [openai({ defaultModel: "gpt-smoke", fetch: cannedOpenAIFetch() })],
    cooldowns: memoryCooldownStore(),
    ...(env !== undefined ? { env } : {}),
  });
}

export function createSmokeChatHandler(options = {}) {
  return createChatHandler({ router: createSmokeRouter(options), store: memorySessionStore(), heartbeatMs: 0 });
}

export function chatRequestInit() {
  return { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ message: { content: "hi" } }) };
}

export async function assertChatResponse(response, label) {
  const body = await response.text();
  if (response.status !== 200 || !body.includes(`"text":"${SMOKE_TEXT}"`)) {
    throw new Error(`${label}: chat SSE round-trip failed (status ${response.status})`);
  }
  if (body.includes(CANARY_KEY)) throw new Error(`${label}: canary key leaked into a chat response`);
}

const SNAPSHOT = {
  timestamp: 1_700_000_000_000, platform: "linux", uptimeSec: 60,
  cpu: { usagePercent: 10, cores: [10], loadAvg: [0.1, 0.1, 0.1] },
  memory: { totalBytes: 8 * 1024 ** 3, usedBytes: 4 * 1024 ** 3, freeBytes: 4 * 1024 ** 3, cachedBytes: 0, swapTotalBytes: 0, swapUsedBytes: 0 },
  gpus: [], disks: [],
};

/** Runs every Web-standard smoke check; throws on the first failure. */
export async function runRuntimeSmoke({ label, env = { OPENAI_API_KEY: CANARY_KEY } }) {
  const checks = [];
  if (readEnv("OPENAI_API_KEY", { OPENAI_API_KEY: ` ${CANARY_KEY} ` }) !== CANARY_KEY) throw new Error(`${label}: readEnv record failed`);
  if (readEnv("KV", { KV: { get() { return null; } } }) !== undefined) throw new Error(`${label}: readEnv returned a binding`);
  checks.push("readEnv");

  const completion = await createSmokeRouter({ env }).complete({ messages: [{ role: "user", content: "hi" }] });
  if (completion.text !== SMOKE_TEXT) throw new Error(`${label}: router.complete failed`);
  if (JSON.stringify(completion).includes(CANARY_KEY)) throw new Error(`${label}: canary key leaked into a completion`);
  checks.push("router.complete");

  await assertChatResponse(await createSmokeChatHandler({ env })(new Request("http://127.0.0.1/api/chat", chatRequestInit())), label);
  checks.push("chat SSE");

  // {"name":""} = 11 bytes + 26 × "é" (52) + "a" (1) = 64 bytes exactly.
  const evalHandler = createEvalHandler({ engine: createEvalEngine({ store: memoryEvalStore() }), basePath: "/api/eval", maxBodyBytes: 64 });
  const post = (suffix) => evalHandler(new Request("http://127.0.0.1/api/eval/datasets", {
    method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ name: `${"é".repeat(26)}a${suffix}` }),
  }));
  const atCap = await post("");
  const overCap = await post("a");
  if (atCap.status >= 300 || overCap.status !== 413) throw new Error(`${label}: eval body cap failed (${atCap.status}/${overCap.status})`);
  checks.push("eval body cap");

  const systemHandler = createSystemHandler({ sampler: createSystemSampler({ probe: { sample: async () => SNAPSHOT }, minIntervalMs: 0 }) });
  const systemResponse = await systemHandler(new Request("http://127.0.0.1/api/system"));
  const systemJson = await systemResponse.json();
  if (systemResponse.status !== 200 || systemJson.cpu?.usagePercent !== 10) throw new Error(`${label}: system handler failed`);
  checks.push("system handler");
  return { checks };
}
```

`scripts/consumers/edge-worker.mjs`:

```js
import * as root from "@pelen/kit";
import * as ai from "@pelen/kit/ai";
import * as themes from "@pelen/kit/themes";
import * as chat from "@pelen/kit/chat";
import * as chatServer from "@pelen/kit/chat/server";
import * as system from "@pelen/kit/system";
import * as systemServer from "@pelen/kit/system/server";
import * as evalClient from "@pelen/kit/eval";
import * as evalServer from "@pelen/kit/eval/server";
import * as rpc from "@pelen/kit/rpc";
import * as rpcServer from "@pelen/kit/rpc/server";
import * as skills from "@pelen/kit/skills";
import * as testing from "@pelen/kit/testing";
import { createSmokeChatHandler, runRuntimeSmoke } from "./runtime-smoke.mjs";

const MODULES = [root, ai, themes, chat, chatServer, system, systemServer, evalClient, evalServer, rpc, rpcServer, skills, testing];

export default {
  async fetch(request, env) {
    const { pathname } = new URL(request.url);
    if (pathname === "/smoke") {
      const { checks } = await runRuntimeSmoke({ label: "edge", env });
      return Response.json({ ok: true, checks, modules: MODULES.filter((mod) => Object.keys(mod).length > 0).length });
    }
    if (pathname === "/api/chat") return createSmokeChatHandler({ env })(request);
    return new Response("not found", { status: 404 });
  },
};
```

`scripts/verify-package.mjs` — add `import vm from "node:vm";`, `cp` to the `node:fs/promises` import, `import { CANARY_KEY } from "./consumers/canary.mjs";`, then:

```js
const EDGE_CONDITION_SETS = [
  ["workerd", ["workerd", "worker", "browser", "import", "default"]],
  ["edge-light", ["edge-light", "browser", "import", "default"]],
];
const WEB_GLOBAL_NAMES = [
  "Request", "Response", "Headers", "ReadableStream", "WritableStream", "TransformStream", "TextEncoder", "TextDecoder",
  "TextEncoderStream", "TextDecoderStream", "URL", "URLSearchParams", "AbortController", "AbortSignal", "Blob", "FormData",
  "File", "Event", "EventTarget", "DOMException", "crypto", "console", "setTimeout", "clearTimeout", "setInterval",
  "clearInterval", "queueMicrotask", "structuredClone", "atob", "btoa", "performance",
  // Same-realm typed arrays so Web streams/encoders and bundled code agree on instanceof checks.
  "ArrayBuffer", "Uint8Array", "DataView",
];
const NODE_ONLY_GLOBALS = ["process", "Buffer", "require", "global", "setImmediate", "module", "__dirname"];
const CONSUMER_STOP_PACKAGES = ["openai", "zod", "@trpc/server", "@trpc/client"];

function createWebGlobalsContext() {
  const sandbox = Object.fromEntries(WEB_GLOBAL_NAMES.map((name) => [name, globalThis[name]]));
  sandbox.fetch = async () => { throw new Error("edge smoke: unexpected network fetch"); };
  const context = vm.createContext(sandbox);
  for (const name of NODE_ONLY_GLOBALS) {
    if (vm.runInContext(`typeof ${name}`, context) !== "undefined") throw new Error(`Edge vm context leaks ${name}`);
  }
  return context;
}

async function writeRuntimeConsumerPackage(consumerDir, tarballPath, pkg, name) {
  await writeFile(join(consumerDir, "package.json"), `${JSON.stringify({
    name, private: true, type: "module",
    dependencies: {
      "@pelen/kit": `file:${tarballPath}`,
      zod: pkg.devDependencies.zod,
      "@trpc/server": pkg.devDependencies["@trpc/server"],
      "@trpc/client": pkg.devDependencies["@trpc/client"],
    },
  }, null, 2)}\n`, "utf8");
}

async function copyConsumerFiles(consumerDir, names) {
  for (const name of names) await cp(join(repoRoot, "scripts/consumers", name), join(consumerDir, name));
  await cp(join(repoRoot, "scripts/lib/import-graph.mjs"), join(consumerDir, "import-graph.mjs"));
  await cp(join(repoRoot, "tests/fixtures/node-leak"), join(consumerDir, "canary"), { recursive: true });
}

async function verifyEdgeConsumer(consumerDir, tarballPath, pkg) {
  await writeRuntimeConsumerPackage(consumerDir, tarballPath, pkg, "pelen-edge-consumer");
  runNpm(["install", "--no-audit", "--no-fund"], { cwd: consumerDir });
  await copyConsumerFiles(consumerDir, ["canary.mjs", "runtime-smoke.mjs", "edge-worker.mjs"]);
  const esbuild = await import("esbuild");
  const bundle = (entry, conditions) => esbuild.build({
    entryPoints: [join(consumerDir, entry)], absWorkingDir: consumerDir, bundle: true, platform: "neutral",
    format: "iife", globalName: "__pelenWorker", mainFields: ["module", "main"], conditions,
    target: "es2022", write: false, logLevel: "silent",
  });

  let canaryError = "";
  try {
    await bundle("canary/index.js", EDGE_CONDITION_SETS[0][1]);
  } catch (error) {
    canaryError = String(error?.message ?? error);
  }
  if (!canaryError.includes("node:fs")) throw new Error("Edge canary: esbuild bundled a node:fs import under platform neutral");

  const leakContext = createWebGlobalsContext();
  let leakThrew = false;
  try { vm.runInContext("process.env", leakContext); } catch { leakThrew = true; }
  if (!leakThrew) throw new Error("Edge canary: vm context exposed process");

  for (const [label, conditions] of EDGE_CONDITION_SETS) {
    const result = await bundle("edge-worker.mjs", conditions);
    const context = createWebGlobalsContext();
    new vm.Script(result.outputFiles[0].text, { filename: `edge-worker.${label}.js` }).runInContext(context);
    const worker = context.__pelenWorker?.default;
    if (typeof worker?.fetch !== "function") throw new Error(`Edge ${label}: bundle has no default fetch export`);
    const env = { OPENAI_API_KEY: CANARY_KEY };
    const smoke = await worker.fetch(new Request("https://edge.test/smoke"), env);
    const smokeText = await smoke.text();
    if (smoke.status !== 200 || !smokeText.includes('"ok":true') || smokeText.includes(CANARY_KEY)) {
      throw new Error(`Edge ${label}: smoke failed (${smoke.status}) ${smokeText.slice(0, 200)}`);
    }
    const chatResponse = await worker.fetch(new Request("https://edge.test/api/chat", {
      method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ message: { content: "hi" } }),
    }), env);
    const chatText = await chatResponse.text();
    if (chatResponse.status !== 200 || !chatText.includes('"text":"smoke-ok"') || chatText.includes(CANARY_KEY)) {
      throw new Error(`Edge ${label}: chat round-trip failed (${chatResponse.status})`);
    }
    console.log(`Edge consumer (${label}): neutral bundle resolved with no built-ins and ran in a Web-globals-only vm context.`);
  }
}
RUNTIME_CONSUMERS.edge = verifyEdgeConsumer;
```

`eslint.config.mjs` — add a block so consumer harnesses lint:

```js
  {
    files: ["scripts/consumers/**/*.{mjs,ts}"],
    languageOptions: {
      globals: {
        Bun: "readonly", Deno: "readonly", fetch: "readonly", Request: "readonly", Response: "readonly",
        Headers: "readonly", URL: "readonly", ReadableStream: "readonly", TextEncoder: "readonly",
        TextDecoder: "readonly", console: "readonly", process: "readonly",
      },
    },
  },
```

- [ ] **Step 4: Run** `npm run verify:package -- --runtimes=edge --require-runtimes --runtime-only` → PASS (both condition sets + canaries); `npm run lint && npm run typecheck && npx vitest run --project node` → PASS. If the vm run fails on a cross-realm `instanceof`, add the offending constructor (e.g. `Uint8ClampedArray`, `Error`) to `WEB_GLOBAL_NAMES` and note it in the commit body; never add a Node-only global.
- [ ] **Step 5: Commit**

```bash
git add scripts/consumers/canary.mjs scripts/consumers/runtime-smoke.mjs scripts/consumers/edge-worker.mjs scripts/verify-package.mjs package.json package-lock.json eslint.config.mjs
git commit -m "feat(scripts): verify an edge consumer via esbuild neutral bundles in a Web-globals-only vm (#87)

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 14: Bun-only consumer

**Files:** Create `scripts/consumers/bun-consumer.mjs`; Modify `scripts/verify-package.mjs`
**Glossary/seam:** Runtime (Bun)
**Depends on:** T13
**Parallel-safe with:** T17
**Complexity:** complex

- [ ] **Step 1: Red check.** Register `RUNTIME_CONSUMERS.bun` (Step 3) but temporarily make `bun-consumer.mjs` walk `./canary/index.js` as if it were a package entry and require zero violations; run `npm run verify:package -- --runtimes=bun --require-runtimes --runtime-only` → FAIL with `Bun consumer: … -> node:fs [builtin]`. Restore the real logic.
- [ ] **Step 2:** none (no new dependency).
- [ ] **Step 3: Implement** `scripts/consumers/bun-consumer.mjs`:

```js
import { readFileSync } from "node:fs";
import { builtinModules } from "node:module";
import { fileURLToPath, pathToFileURL } from "node:url";
import { CANARY_KEY } from "./canary.mjs";
import { walkImportGraph } from "./import-graph.mjs";
import { assertChatResponse, chatRequestInit, createSmokeChatHandler, runRuntimeSmoke } from "./runtime-smoke.mjs";

const STOP = ["openai", "zod", "@trpc/server", "@trpc/client"];
const entries = JSON.parse(readFileSync(new URL("./entries.json", import.meta.url), "utf8"));
// Bun may return a path or a file: URL from import.meta.resolve; normalize to URLs.
const resolveUrl = (specifier) => {
  const resolved = import.meta.resolve(specifier);
  return resolved.startsWith("file:") ? resolved : pathToFileURL(resolved).href;
};
const walk = (entryUrls) => walkImportGraph({
  entries: entryUrls,
  readText: (url) => readFileSync(fileURLToPath(url), "utf8"),
  resolveBare: (specifier) => (specifier.startsWith("@pelen/kit") ? resolveUrl(specifier) : undefined),
  builtins: builtinModules,
  stopPackages: STOP,
});

const graph = walk(entries.map(resolveUrl));
if (graph.violations.length > 0) {
  throw new Error(`Bun consumer: web Entry Points reach built-ins:\n${graph.violations.map((v) => `${v.from} -> ${v.specifier} [${v.reason}]`).join("\n")}`);
}
const canary = walk([new URL("./canary/index.js", import.meta.url).href]);
if (!canary.violations.some((violation) => violation.specifier === "node:fs")) throw new Error("Bun consumer: canary leak not detected");

const server = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch: createSmokeChatHandler({ env: { OPENAI_API_KEY: CANARY_KEY } }) });
try {
  await assertChatResponse(await fetch(`http://127.0.0.1:${server.port}/api/chat`, chatRequestInit()), "bun");
} finally {
  server.stop(true);
}
const { checks } = await runRuntimeSmoke({ label: "bun" });
console.log(`Bun-only consumer: ${graph.files.length} modules leak-free; Bun.serve round-trip; ${checks.join(", ")}.`);
```

`scripts/verify-package.mjs` — add `delimiter` to the `node:path` import and:

```js
function resolveBunPath() {
  const result = runCommand("bun", ["-e", "console.log(process.execPath)"], { capture: true });
  return result.stdout.trim();
}

async function verifyBunConsumer(consumerDir, tarballPath, pkg) {
  await writeRuntimeConsumerPackage(consumerDir, tarballPath, pkg, "pelen-bun-consumer");
  const bunPath = resolveBunPath();
  const stubDir = join(consumerDir, ".node-stub");
  await mkdir(stubDir, { recursive: true });
  await writeFile(join(stubDir, "node"), "#!/bin/sh\necho 'node must not run in the Bun-only consumer' >&2\nexit 97\n", { mode: 0o755 });
  const env = { ...process.env, PATH: `${stubDir}${delimiter}${process.env.PATH ?? ""}` };
  runCommand(bunPath, ["install"], { cwd: consumerDir, env });
  await copyConsumerFiles(consumerDir, ["canary.mjs", "runtime-smoke.mjs", "bun-consumer.mjs"]);
  await writeFile(join(consumerDir, "entries.json"), JSON.stringify(webConsumerSpecifiers()), "utf8");
  runCommand(bunPath, ["bun-consumer.mjs"], { cwd: consumerDir, env });
}
RUNTIME_CONSUMERS.bun = verifyBunConsumer;

function webConsumerSpecifiers() {
  return ENTRY_POINTS.filter((entry) => entry.runtime === "web" && entry.srcDir !== "ui").map(publicSpecifier);
}
```

(Import `publicSpecifier` from `./lib/entry-points.mjs`. On `win32` skip the stub with a logged note; CI is Linux.)
- [ ] **Step 4: Run** `npm run verify:package -- --runtimes=bun --require-runtimes --runtime-only` → PASS (requires a local bun; otherwise record "bun not installed" and rely on CI T16); `npm run lint && npx vitest run --project node` → PASS.
- [ ] **Step 5: Commit**

```bash
git add scripts/consumers/bun-consumer.mjs scripts/verify-package.mjs
git commit -m "feat(scripts): verify a Bun-only tarball consumer with a failing node stub (#87)

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 15: Deno consumer

**Files:** Create `scripts/consumers/deno-consumer.ts`; Modify `scripts/verify-package.mjs`
**Glossary/seam:** Runtime (Deno), Env Source (Deno permission denial)
**Depends on:** T14
**Parallel-safe with:** T17
**Complexity:** complex

- [ ] **Step 1: Red check.** Register `RUNTIME_CONSUMERS.deno` (Step 3) and first run the detected-env pass without `--allow-env=OPENAI_API_KEY` → FAIL (`deno detected-env: readEnv did not see OPENAI_API_KEY`), proving the permission check is real. Then add the flag.
- [ ] **Step 2:** none.
- [ ] **Step 3: Implement** `scripts/consumers/deno-consumer.ts`:

```ts
import { readFileSync } from "node:fs";
import { builtinModules } from "node:module";
import { fileURLToPath } from "node:url";
import { readEnv } from "npm:@pelen/kit/ai";
import { createChatHandler, memorySessionStore } from "npm:@pelen/kit/chat/server";
import { CANARY_KEY } from "./canary.mjs";
import { resolveExportTarget, walkImportGraph } from "./import-graph.mjs";
import { assertChatResponse, chatRequestInit, createSmokeRouter, runRuntimeSmoke } from "./runtime-smoke.mjs";

const mode = Deno.args.includes("--mode=detected-env") ? "detected-env" : "explicit-env";
const STOP = ["openai", "zod", "@trpc/server", "@trpc/client"];
const pkgUrl = new URL("./node_modules/@pelen/kit/package.json", import.meta.url);
const pkg = JSON.parse(readFileSync(pkgUrl, "utf8"));

function resolveEntry(specifier: string): string | undefined {
  const viaRuntime = import.meta.resolve(specifier);
  if (viaRuntime.startsWith("file:")) return viaRuntime;
  const subpath = specifier === "@pelen/kit" ? "." : `./${specifier.slice("@pelen/kit/".length)}`;
  const target = resolveExportTarget(pkg.exports, subpath, ["deno", "import", "default"]);
  return target === undefined ? undefined : new URL(target, pkgUrl).href;
}
const walk = (entries: string[]) => walkImportGraph({
  entries,
  readText: (url: string) => readFileSync(fileURLToPath(url), "utf8"),
  resolveBare: (specifier: string) => (specifier.startsWith("@pelen/kit") ? resolveEntry(specifier) : undefined),
  builtins: builtinModules,
  stopPackages: STOP,
});

if (mode === "explicit-env") {
  const specifiers: string[] = JSON.parse(readFileSync(new URL("./entries.json", import.meta.url), "utf8"));
  const graph = walk(specifiers.map((specifier) => {
    const url = resolveEntry(specifier);
    if (url === undefined) throw new Error(`deno: cannot resolve ${specifier}`);
    return url;
  }));
  if (graph.violations.length > 0) {
    throw new Error(`deno: web Entry Points reach built-ins:\n${graph.violations.map((v) => `${v.from} -> ${v.specifier}`).join("\n")}`);
  }
  if (!walk([new URL("./canary/index.js", import.meta.url).href]).violations.some((v) => v.specifier === "node:fs")) {
    throw new Error("deno: canary leak not detected");
  }
  if (readEnv("OPENAI_API_KEY") !== undefined) throw new Error("deno explicit-env: --deny-env should hide OPENAI_API_KEY");
} else if (readEnv("OPENAI_API_KEY") !== CANARY_KEY) {
  throw new Error("deno detected-env: readEnv did not see OPENAI_API_KEY");
}

const env = mode === "explicit-env" ? { OPENAI_API_KEY: CANARY_KEY } : undefined;
const handler = createChatHandler({ router: createSmokeRouter({ env }), store: memorySessionStore(), heartbeatMs: 0 });
const server = Deno.serve({ hostname: "127.0.0.1", port: 0, onListen() {} }, handler);
try {
  const { port } = server.addr as { port: number };
  await assertChatResponse(await fetch(`http://127.0.0.1:${port}/api/chat`, chatRequestInit()), `deno ${mode}`);
} finally {
  await server.shutdown();
}
if (mode === "explicit-env") await runRuntimeSmoke({ label: "deno" });
console.log(`Deno consumer (${mode}): passed.`);
```

`scripts/verify-package.mjs`:

```js
async function verifyDenoConsumer(consumerDir, tarballPath, pkg) {
  await writeRuntimeConsumerPackage(consumerDir, tarballPath, pkg, "pelen-deno-consumer");
  runNpm(["install", "--no-audit", "--no-fund"], { cwd: consumerDir });
  await writeFile(join(consumerDir, "deno.json"), `${JSON.stringify({ nodeModulesDir: "manual" }, null, 2)}\n`, "utf8");
  await copyConsumerFiles(consumerDir, ["canary.mjs", "runtime-smoke.mjs", "deno-consumer.ts"]);
  await writeFile(join(consumerDir, "entries.json"), JSON.stringify(webConsumerSpecifiers()), "utf8");
  const base = ["run", "--no-prompt", "--allow-net=127.0.0.1", "--allow-read", "--deny-write", "--deny-run", "--deny-ffi", "--deny-sys"];
  const parentEnv = { ...process.env };
  delete parentEnv.OPENAI_API_KEY;
  runCommand("deno", [...base, "--deny-env", "deno-consumer.ts", "--mode=explicit-env"], { cwd: consumerDir, env: parentEnv });
  runCommand("deno", [...base, "--allow-env=OPENAI_API_KEY", "deno-consumer.ts", "--mode=detected-env"], {
    cwd: consumerDir,
    env: { ...parentEnv, OPENAI_API_KEY: CANARY_KEY },
  });
}
RUNTIME_CONSUMERS.deno = verifyDenoConsumer;
```

Remove the "consumer not implemented yet" guard from the `main()` loop (all three runtimes now have handlers).
- [ ] **Step 4: Run** `npm run verify:package -- --runtimes=deno --require-runtimes --runtime-only` → PASS (requires local deno 2.x; otherwise record and rely on CI); `npm run verify:package` (default selection) → PASS; `npm run lint && npx vitest run --project node` → PASS.
- [ ] **Step 5: Commit**

```bash
git add scripts/consumers/deno-consumer.ts scripts/verify-package.mjs
git commit -m "feat(scripts): verify a Deno tarball consumer under deny-env and allow-env permissions (#87)

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 16: CI, release workflow and package metadata

**Files:** Modify `.github/workflows/ci.yml`, `.github/workflows/release.yml`, `package.json` (`engines`, `keywords`), `tests/workflows.test.ts` (78-97, 334-526)
**Glossary/seam:** Runtime
**Depends on:** T11, T15
**Parallel-safe with:** T17
**Complexity:** standard

- [ ] **Step 1: Write failing tests** in `tests/workflows.test.ts`:
  - In "runs the full Node, Bun, and demo checks in CI": replace `"npm run verify:package"` with `"npm run verify:package -- --runtimes=edge --require-runtimes"` and add `"npm run verify:package -- --runtimes=bun --require-runtimes --runtime-only"`, `"npm run test:deno"`, `"npm run verify:package -- --runtimes=deno --require-runtimes --runtime-only"` to the command list. Append:

```ts
    const denoSteps = ci.jobs?.deno?.steps ?? [];
    const setupDenoStep = denoSteps.find((step) => step.uses?.startsWith("denoland/setup-deno@v2"));
    expect(setupDenoStep?.with?.["deno-version"]).toBe("v2.x");
    const denoCiIdx = denoSteps.findIndex((step) => step.run?.trim() === "npm ci");
    const denoBuildIdx = denoSteps.findIndex((step) => step.run?.trim() === "npm run build");
    const denoTestIdx = denoSteps.findIndex((step) => step.run?.trim() === "npm run test:deno");
    const denoVerifyIdx = denoSteps.findIndex(
      (step) => step.run?.trim() === "npm run verify:package -- --runtimes=deno --require-runtimes --runtime-only",
    );
    expect(denoSteps.some((step) => step.uses?.startsWith("actions/setup-node"))).toBe(true);
    expect(denoBuildIdx).toBeGreaterThan(denoCiIdx);
    expect(denoTestIdx).toBeGreaterThan(denoBuildIdx);
    expect(denoVerifyIdx).toBeGreaterThan(denoTestIdx);
    expect((ci.jobs?.bun?.steps ?? []).some(
      (step) => step.run?.trim() === "npm run verify:package -- --runtimes=bun --require-runtimes --runtime-only",
    )).toBe(true);
```

  - In the release test: change the `verifyIdx` predicate to `"npm run verify:package -- --runtimes=bun,deno,edge --require-runtimes"`; add `const setupDenoIdx = buildSteps.findIndex((step) => Boolean(step.uses?.startsWith("denoland/setup-deno@v2")));` and `const denoTestIdx = buildSteps.findIndex((step) => step.run?.trim() === "npm run test:deno");` with `expect(setupDenoIdx).toBeGreaterThan(setupBunIdx); expect(ciIdx).toBeGreaterThan(setupDenoIdx); expect(denoTestIdx).toBeGreaterThan(bunTestIdx); expect(verifyIdx).toBeGreaterThan(denoTestIdx);` (replace the old `verifyIdx > bunTestIdx` message accordingly).
  - Append `it("declares Node, Bun and Deno engines and runtime keywords", …)`: `expect(pkg.engines).toEqual({ node: ">=22.13.0", bun: ">=1.2.0", deno: ">=2.1.0" }); expect(pkg.keywords).toEqual(expect.arrayContaining(["bun", "deno", "cloudflare-workers", "edge"]));` (read `package.json` with `readRepoFile`).
- [ ] **Step 2: Run** `npx vitest run --project node tests/workflows.test.ts` → FAIL (old commands, no deno job, engines missing).
- [ ] **Step 3: Implement.** `ci.yml`: node job "Verify publishable package" `run: npm run verify:package -- --runtimes=edge --require-runtimes`; bun job last step renamed "Verify Bun-only consumer" `run: npm run verify:package -- --runtimes=bun --require-runtimes --runtime-only`; new job after `bun`:

```yaml
  deno:
    name: Deno
    runs-on: ubuntu-latest
    steps:
      - name: Checkout repository
        uses: actions/checkout@v4

      - name: Setup Node.js 24
        uses: actions/setup-node@v4
        with:
          node-version: 24
          cache: npm

      - name: Setup Deno
        uses: denoland/setup-deno@v2
        with:
          deno-version: v2.x

      - name: Install dependencies
        run: npm ci

      - name: Build
        run: npm run build

      - name: Test under Deno runtime
        run: npm run test:deno

      - name: Verify Deno consumer
        run: npm run verify:package -- --runtimes=deno --require-runtimes --runtime-only
```

`release.yml` build job: after "Setup Bun" add `- name: Setup Deno` / `uses: denoland/setup-deno@v2` / `with: { deno-version: v2.x }` (block style); after "Run Bun test suite" add `- name: Run Deno test suite` / `run: npm run test:deno`; change the verify step to `- name: Verify publishable package (Node, edge, Bun, Deno)` / `run: npm run verify:package -- --runtimes=bun,deno,edge --require-runtimes`. `package.json`: `"engines": { "node": ">=22.13.0", "bun": ">=1.2.0", "deno": ">=2.1.0" }`; keywords append `"bun", "deno", "cloudflare-workers", "edge"`.
- [ ] **Step 4: Run** `npx vitest run --project node tests/workflows.test.ts` → PASS; `npx vitest run --project node && npm run typecheck` → PASS.
- [ ] **Step 5: Commit**

```bash
git add .github/workflows/ci.yml .github/workflows/release.yml package.json tests/workflows.test.ts
git commit -m "ci: verify edge, Bun-only and Deno consumers and run the suite on Deno (#87)

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 17: Runtimes docs page and site registration

**Files:** Create `site/content/runtimes.md`, `site/src/routes/runtimes.tsx`, `tests/site/runtimes-doc.test.ts`; Modify `scripts/lib/site-docs.mjs` (117-133, 180), `scripts/extract-api.mjs` (23-36), `site/src/app.tsx` (5-16, 28-45, 48-64, 81-95, 184-197), `tests/site/site-docs.test.ts` (85-91, 124-143)
**Glossary/seam:** Runtime, Host Entry Point, Host Capability, Entry Point Manifest
**Depends on:** T9 (content describes final layout; file set is disjoint from T10–T16)
**Parallel-safe with:** T10–T16
**Complexity:** standard

- [ ] **Step 1: Write failing tests.** `tests/site/runtimes-doc.test.ts`:

```ts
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
});
```

In `tests/site/site-docs.test.ts` insert `"/runtimes"` after `"/getting-started"` in the `siteRoutes` expectation (85-91) and `"runtimes"` after `"getting-started"` in the `readDocs` slug list (124-143).
- [ ] **Step 2: Run** `npx vitest run --project node tests/site/runtimes-doc.test.ts tests/site/site-docs.test.ts` → FAIL (`ENOENT runtimes.md`, route lists differ).
- [ ] **Step 3: Implement** `site/content/runtimes.md` (first line `# Runtimes`, second paragraph is the summary used by `readDocs`):

~~~~md
# Runtimes

`@pelen/kit` runs on Node 22+, Bun 1.2+, Deno 2.1+, Cloudflare Workers and Vercel Edge. Every `web` Entry Point uses only Web-standard APIs; three Host Entry Points add filesystem, OS and subprocess features on Node, Bun and Deno.

## Runtime matrix

| Entry Point | Kind | Needs | Node | Bun | Deno | Workers | Vercel Edge |
| --- | --- | --- | --- | --- | --- | --- | --- |
| `@pelen/kit` | web | — | ✓ | ✓ | ✓ | ✓ | ✓ |
| `@pelen/kit/ai` | web | — | ✓ | ✓ | ✓ | ✓ | ✓ |
| `@pelen/kit/ai/fs` | host | `fs` | ✓ | ✓ | ✓ | — | — |
| `@pelen/kit/themes` | web | — | ✓ | ✓ | ✓ | ✓ | ✓ |
| `@pelen/kit/chat` | web | — | ✓ | ✓ | ✓ | ✓ | ✓ |
| `@pelen/kit/chat/server` | web | — | ✓ | ✓ | ✓ | ✓ | ✓ |
| `@pelen/kit/system` | web | — | ✓ | ✓ | ✓ | ✓ | ✓ |
| `@pelen/kit/system/server` | web | — | ✓ | ✓ | ✓ | ✓ | ✓ |
| `@pelen/kit/system/native` | host | `os`, `fs`, `child_process` | ✓ | ✓ | ✓ | — | — |
| `@pelen/kit/eval` | web | — | ✓ | ✓ | ✓ | ✓ | ✓ |
| `@pelen/kit/eval/server` | web | — | ✓ | ✓ | ✓ | ✓ | ✓ |
| `@pelen/kit/eval/fs` | host | `fs` | ✓ | ✓ | ✓ | — | — |
| `@pelen/kit/rpc` | web | — | ✓ | ✓ | ✓ | ✓ | ✓ |
| `@pelen/kit/rpc/server` | web | — | ✓ | ✓ | ✓ | ✓ | ✓ |
| `@pelen/kit/ui` | web | — | ✓ | ✓ | ✓ | ✓ | ✓ |
| `@pelen/kit/skills` | web | — | ✓ | ✓ | ✓ | ✓ | ✓ |
| `@pelen/kit/testing` | web | — | ✓ | ✓ | ✓ | ✓ | ✓ |

## Environment and credentials

Provider keys resolve as explicit `apiKey`, then the Env Source, then an optional Credential Source. Without an explicit `env`, pelen reads `Deno.env`, then `process.env`, then `Bun.env`. Pass `env` explicitly where there is no process environment (Cloudflare Workers bindings): `pelen({ env, providers })` or `pelen().env(env)`.

## Servers

### Node

```ts
import { createServer } from "node:http";
import { openai, pelen } from "@pelen/kit/ai";
import { createChatHandler, memorySessionStore } from "@pelen/kit/chat/server";

const MAX_BODY_BYTES = 1_000_000; // createChatHandler's default limits.maxBodyBytes

const handleChat = createChatHandler({
  router: pelen().use(openai({ defaultModel: "gpt-4o-mini" })).build(),
  store: memorySessionStore(),
});

createServer(async (req, res) => {
  const abort = new AbortController();
  res.on("close", () => {
    if (!res.writableFinished) abort.abort(); // client left: cancel the model call
  });
  try {
    const chunks: Buffer[] = [];
    let size = 0;
    for await (const chunk of req as AsyncIterable<Buffer>) {
      size += chunk.length;
      if (size > MAX_BODY_BYTES) {
        res.writeHead(413, { connection: "close" }).end();
        return; // leaving the loop stops reading the body
      }
      chunks.push(chunk);
    }
    const response = await handleChat(
      new Request(`http://localhost${req.url}`, {
        method: req.method,
        headers: req.headers as Record<string, string>,
        body: req.method === "POST" ? Buffer.concat(chunks) : undefined,
        signal: abort.signal,
      }),
    );
    res.writeHead(response.status, Object.fromEntries(response.headers));
    for await (const chunk of response.body ?? []) res.write(chunk);
    res.end();
  } catch {
    // A dropped upload or a method Fetch rejects (such as TRACE) must not crash the process.
    if (!res.headersSent) res.writeHead(500, { connection: "close" }).end();
    else res.destroy();
  }
}).listen(3000);
```

### Bun

```ts
import { openai, pelen } from "@pelen/kit/ai";
import { createChatHandler, memorySessionStore } from "@pelen/kit/chat/server";

const handleChat = createChatHandler({ router: pelen().use(openai({ defaultModel: "gpt-4o-mini" })).build(), store: memorySessionStore() });
Bun.serve({ port: 3000, idleTimeout: 30, fetch: handleChat });
```

Bun closes a connection after `idleTimeout` seconds without traffic (default 10), while the chat stream sends a heartbeat every 15 seconds (`createChatHandler`'s `heartbeatMs`, default `15000`), so keep `idleTimeout` above the heartbeat interval or lower `heartbeatMs` below it.

### Deno

```ts
import { openai, pelen } from "npm:@pelen/kit/ai";
import { createChatHandler, memorySessionStore } from "npm:@pelen/kit/chat/server";

const handleChat = createChatHandler({ router: pelen().use(openai({ defaultModel: "gpt-4o-mini" })).build(), store: memorySessionStore() });
Deno.serve({ port: 3000 }, handleChat);
```

Run with `deno run --allow-net --allow-env=OPENAI_API_KEY server.ts`. Without env permission, keys read as missing: a pinned request fails with an `auth` error whose `hint` names `--allow-env=OPENAI_API_KEY`, while an unpinned one, such as this handler's default route, fails with `routes_exhausted` and no `hint`.

### Cloudflare Workers

```ts
import { openai, pelen } from "@pelen/kit/ai";
import { createChatHandler, memorySessionStore } from "@pelen/kit/chat/server";

// Module scope, so follow-up turns served by this isolate find their session.
const store = memorySessionStore();

export default {
  fetch(request: Request, env: Record<string, unknown>): Promise<Response> {
    const router = pelen({ env, providers: [openai({ defaultModel: "gpt-4o-mini" })] });
    return createChatHandler({ router, store })(request);
  },
};
```

The session store must outlive a single request: a store created inside `fetch` is empty on the next turn, which then fails with `404 Chat session not found`. Memory is not shared across isolates and is lost when one is evicted, so production Workers need a durable `ChatSessionStore` (for example on KV, D1 or a Durable Object). No compatibility flags are required. Use `memoryCooldownStore()` or a KV/D1-backed `CooldownStore`.

### Vercel Edge

```ts
import { openai, pelen } from "@pelen/kit/ai";
import { createChatHandler, memorySessionStore } from "@pelen/kit/chat/server";

export const runtime = "edge";
const handleChat = createChatHandler({ router: pelen().use(openai({ defaultModel: "gpt-4o-mini" })).build(), store: memorySessionStore() });
export const POST = (request: Request) => handleChat(request);
```

## Host features (Node, Bun, Deno)

- `@pelen/kit/ai/fs`: `fileCooldownStore()`, `loadPromptFile()`, `loadPromptDir()`, and `openCodeAuthFile()` (use as `opencodeGo({ credentialSource: openCodeAuthFile() })`).
- `@pelen/kit/eval/fs`: `fileEvalStore({ dir })`.
- `@pelen/kit/system/native`: `createNativeSystemProbe()` and `createNativeSystemSampler()`.

## Migrating from 0.1

| Before | After |
| --- | --- |
| `fileCooldownStore` from `@pelen/kit/ai` | `fileCooldownStore` from `@pelen/kit/ai/fs` |
| `loadPromptFile`, `loadPromptDir` from `@pelen/kit/ai` | same names from `@pelen/kit/ai/fs` |
| `opencodeGo({ authFile })` or implicit `~/.local/share/opencode/auth.json` | `opencodeGo({ credentialSource: openCodeAuthFile({ path }) })` |
| `fileEvalStore` from `@pelen/kit/eval/server` | `fileEvalStore` from `@pelen/kit/eval/fs` |
| `createNativeSystemProbe` from `@pelen/kit/system/server` | `createNativeSystemProbe` from `@pelen/kit/system/native` |
| `createSystemSampler()` without a probe | `createNativeSystemSampler()` from `@pelen/kit/system/native`, or `createSystemSampler({ probe })` |
~~~~

`site/src/routes/runtimes.tsx`:

```tsx
import markdown from "../../content/runtimes.md?raw";
import { DocPage } from "../docs/doc-page";

export function Runtimes() {
  return <DocPage markdown={markdown} docPath="docs/runtimes.md" eyebrow="Guide · Runtimes" />;
}
```

`site/src/app.tsx`: add `IconServer` to the `@pelen/kit/ui` icon import; `import { Runtimes } from "./routes/runtimes";`; nav item after Getting started `{ href: "/runtimes", label: "Runtimes", icon: IconServer },`; `KNOWN_PATHS` `"/runtimes",` after `"/getting-started"`; `<Route path="/runtimes" component={Runtimes} />` after the getting-started route. `scripts/lib/site-docs.mjs`: `siteRoutes` add `"/runtimes",` after `"/getting-started"`; llms summary (line 180) append before `and agent skills`: `host Entry Points for Node, Bun and Deno (\`@pelen/kit/ai/fs\`, \`@pelen/kit/eval/fs\`, \`@pelen/kit/system/native\`), `. `scripts/extract-api.mjs` `DOC_ORDER`: `"runtimes",` after `"getting-started"`.
- [ ] **Step 4: Run** `npx vitest run --project node tests/site` → PASS; `npm run typecheck` → PASS; `npm run site:build` → PASS (route `/runtimes` rendered).
- [ ] **Step 5: Commit**

```bash
git add site/content/runtimes.md site/src/routes/runtimes.tsx site/src/app.tsx scripts/lib/site-docs.mjs scripts/extract-api.mjs tests/site/runtimes-doc.test.ts tests/site/site-docs.test.ts
git commit -m "docs(site): add Runtimes page with manifest-checked runtime matrix (#87)

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 18: README, site content, skills, AGENTS.md, CHANGELOG and ADR amendments

**Files:** Create `CHANGELOG.md`; Modify `README.md` (11-22, 55-110, 241-262), `AGENTS.md` (9-39), `docs/adr/0004-*.md`, `docs/adr/0010-*.md`, `docs/adr/0013-*.md`, `site/content/{ai,agents,chat,system,eval,rpc,getting-started}.md`, `skills/{pelen,pelen-ai,pelen-chat}/SKILL.md`, `src/skills/data.ts`, `tests/skills/skills.test.ts` (11-48), `tests/site/site-docs.test.ts` (270-287), `tests/workflows.test.ts` (528-566)
**Glossary/seam:** Runtime, Host Entry Point, Env Source, Credential Source (GLOSSARY.md already updated; no name changes)
**Depends on:** T16, T17
**Parallel-safe with:** none
**Complexity:** standard

- [ ] **Step 1: Write failing tests.**
  - `tests/site/site-docs.test.ts` (270-287) replace the `nodejs_compat`/`fileCooldownStore` expectations with:

```ts
    expect(chatDoc).not.toContain("nodejs_compat");
    expect(chatDoc).toContain("CooldownStore");
    expect(chatDoc).toContain("@pelen/kit/ai/fs");
    expect(chatDoc).toContain("/runtimes");
```

  (keep the other assertions; rename the test to "accurately describes Fetch-standard handlers and runtime support in chat docs").
  - `tests/workflows.test.ts` README test: remove `"nodejs_compat"` from `includesAll`; add `"@pelen/kit/ai/fs"`, `"@pelen/kit/eval/fs"`, `"@pelen/kit/system/native"`, `"https://pelen.dev/runtimes"`, `"CHANGELOG.md"`; add `expect(readme).not.toContain("nodejs_compat");` and `expect(readme).toContain("17 TypeScript/ESM Entry Points");`.
  - `tests/skills/skills.test.ts` `requiredFacts`: `pelen` add `"@pelen/kit/ai/fs"`, `"@pelen/kit/eval/fs"`, `"@pelen/kit/system/native"`, `"17 Entry Points"`; `pelen-ai` add `"readEnv"`, `"credentialSource"`, `"openCodeAuthFile"`, `"@pelen/kit/ai/fs"`; `pelen-eval` add `"@pelen/kit/eval/fs"`; `pelen-chat` add `"Cloudflare Workers"`.
  - Append to `tests/scripts/entry-points.test.ts`: `it("keeps AGENTS.md and CHANGELOG.md in sync with the manifest", …)` asserting `AGENTS.md` contains `"17 Entry Points"` and every `publicSpecifier(entry)`, and `CHANGELOG.md` contains `"## Unreleased"` plus `"@pelen/kit/ai/fs"`, `"@pelen/kit/eval/fs"`, `"@pelen/kit/system/native"`, `"openCodeAuthFile"`.
- [ ] **Step 2: Run** `npm run build && npx vitest run --project node tests/site tests/workflows.test.ts tests/skills tests/scripts/entry-points.test.ts` → FAIL on each new expectation.
- [ ] **Step 3: Implement.**
  - `CHANGELOG.md`:

```md
# Changelog

## Unreleased

### Breaking changes

`@pelen/kit` is runtime-agnostic: every `web` Entry Point runs on Node, Bun, Deno, Cloudflare Workers and Vercel Edge. Filesystem, OS and subprocess features moved to Host Entry Points (Node, Bun, Deno). See https://pelen.dev/runtimes.

| Before | After |
| --- | --- |
| `fileCooldownStore` from `@pelen/kit/ai` | `@pelen/kit/ai/fs` |
| `loadPromptFile`, `loadPromptDir` from `@pelen/kit/ai` | `@pelen/kit/ai/fs` |
| `opencodeGo({ authFile })` / implicit `auth.json` lookup | `opencodeGo({ credentialSource: openCodeAuthFile({ path }) })` from `@pelen/kit/ai/fs` |
| `fileEvalStore` from `@pelen/kit/eval/server` | `@pelen/kit/eval/fs` |
| `createNativeSystemProbe` (and native probe types) from `@pelen/kit/system/server` | `@pelen/kit/system/native` |
| `createSystemSampler()` without `probe` | `createNativeSystemSampler()` from `@pelen/kit/system/native` or `createSystemSampler({ probe })` |

### Added

- `readEnv`, `EnvSource`, `CredentialSource` and `RouterConfig.env` / `pelen().env()` / provider `env` and `credentialSource` in `@pelen/kit/ai`.
- `PelenError.hint`: missing-key errors name the checked sources (never values).
- `createNativeSystemSampler` in `@pelen/kit/system/native`.
- CI verifies Bun-only, Deno and edge consumers of the packed tarball.
```

  - `README.md`: Features bullet for chat → "…and a Fetch-standard handler for every Runtime (Node, Bun, Deno, Cloudflare Workers, Vercel Edge)."; after the `openai is the only hard dependency` paragraph add "Every Entry Point except the three Host Entry Points runs on Node, Bun, Deno, Cloudflare Workers and Vercel Edge; see [Runtimes](https://pelen.dev/runtimes). Upgrading from 0.1? See [CHANGELOG.md](CHANGELOG.md)."; in the router snippet (55-80) move `fileCooldownStore` to `import { fileCooldownStore } from "@pelen/kit/ai/fs";`; replace line 105's Workers sentence with "On Cloudflare Workers, pass bindings with `pelen({ env, providers })` and use `memoryCooldownStore()` or a custom `CooldownStore`; `fileCooldownStore()` lives in `@pelen/kit/ai/fs` for Node, Bun and Deno."; Entry Points heading "`@pelen/kit` publishes 17 TypeScript/ESM Entry Points (plus 3 CSS subpaths):" and add rows after their parents: `| \`@pelen/kit/ai/fs\` | Host (Node/Bun/Deno, \`fs\`): \`fileCooldownStore\`, \`loadPromptFile\`, \`loadPromptDir\`, \`openCodeAuthFile\` | None |`, `| \`@pelen/kit/system/native\` | Host (Node/Bun/Deno, \`os\`/\`fs\`/\`child_process\`): \`createNativeSystemProbe\`, \`createNativeSystemSampler\` | None |`, `| \`@pelen/kit/eval/fs\` | Host (Node/Bun/Deno, \`fs\`): \`fileEvalStore\` | None |`; in the `system/server` row replace "Host telemetry probe (`createNativeSystemProbe`), sampler" with "Probe-driven sampler"; in the `eval/server` row drop `fileEvalStore`; "None (Node / Bun server)" → "None (any Runtime)".
  - `AGENTS.md` rule 1: "Root `package.json` publishes `@pelen/kit` with 17 Entry Points listed in the Entry Point Manifest (`scripts/lib/entry-points.mjs`), 14 `web` and 3 `host`…"; add bullets `@pelen/kit/ai/fs` (host: `fileCooldownStore`, prompt loaders, `openCodeAuthFile`), `@pelen/kit/eval/fs` (host: `fileEvalStore`), `@pelen/kit/system/native` (host: native probe + sampler); change `@pelen/kit/system/server` to "probe-driven sampler and Fetch-standard HTTP/SSE handlers". Rule 2: replace "`src/ai` imports only `openai` and `node:*`" with "`src/ai` imports only `openai`"; replace every "and `node:*`" in `chat/server`, `system/server`, `eval/server`, `rpc/server`, `skills` bullets with nothing; add bullets: "Web areas (every `src/<area>` whose manifest row is `web`) never import `node:*`/built-ins (including type-only) and never reference Node globals; only `src/ai/env.ts` touches runtime env globals." / "`src/ai/fs` imports only `ai` and `node:*`; `src/eval/fs` imports only `eval`, `eval/server` and `node:*`; `src/system/native` imports only `system`, `system/server` and `node:*`." / "No web area imports a host area."
  - ADRs: append to `docs/adr/0004-*.md`: "**Amended by ADR-0015:** `fileCooldownStore` lives in the Host Entry Point `@pelen/kit/ai/fs`; the Web-standard core ships only `memoryCooldownStore`." `0010-*.md`: "**Amended by ADR-0015:** the native probe lives in `@pelen/kit/system/native` (with `createNativeSystemSampler`); `createSystemSampler` requires an explicit `probe`." `0013-*.md`: "**Amended by ADR-0015:** `fileEvalStore` lives in `@pelen/kit/eval/fs`."
  - `site/content/chat.md` line 24 → "`createChatHandler` and `createAiSettingsHandler` return Fetch-standard `(req: Request) => Promise<Response>` handlers, whereas `createSSEResponse` returns a Fetch `Response` directly, streaming SSE events via a `ReadableStream`. They run on every supported Runtime (Node 22+, Bun, Deno, Cloudflare Workers and Vercel Edge; see [Runtimes](/runtimes)). Persist cooldowns with `memoryCooldownStore` or a custom `CooldownStore`; the file-backed store is `fileCooldownStore` from `@pelen/kit/ai/fs` on Node, Bun and Deno."
  - `site/content/ai.md:41-51`: `fileCooldownStore` bullet gains "(from `@pelen/kit/ai/fs`, Node/Bun/Deno)" and the snippet imports it from `@pelen/kit/ai/fs`; add a short "Environment" section showing `pelen({ env, providers })`, `readEnv("OPENAI_API_KEY", env)` and `opencodeGo({ credentialSource: openCodeAuthFile() })`. `site/content/agents.md:59-71`: import `loadPromptDir`, `loadPromptFile` from `@pelen/kit/ai/fs`. `site/content/system.md:10-24`: table row `@pelen/kit/system/server` → "Any Runtime | `createSystemSampler({ probe })`, `createSystemHandler`, `createSystemSSEHandler`", new row "`@pelen/kit/system/native` | Node 22+, Bun, Deno | `createNativeSystemProbe`, `createNativeSystemSampler`"; snippet uses `createNativeSystemSampler` from `@pelen/kit/system/native`. `site/content/eval.md:9`: "`fileEvalStore({ dir })` from `@pelen/kit/eval/fs` for local JSON-on-disk storage (Node, Bun, Deno)". `site/content/rpc.md:44`: `const systemSampler = createNativeSystemSampler();` with `import { createNativeSystemSampler } from "@pelen/kit/system/native";`. `site/content/getting-started.md`: add one line under install: "Runs on Node 22+, Bun, Deno, Cloudflare Workers and Vercel Edge ([Runtimes](/runtimes))."
  - Skills: `skills/pelen/SKILL.md` line 12 "14 Entry Points" → "17 Entry Points"; table Target column: `ai`, `chat/server`, `system/server`, `eval/server`, `rpc/server` → "Server (any Runtime)"; add rows `@pelen/kit/ai/fs` (Host: Node / Bun / Deno; `fileCooldownStore`, `loadPromptFile`, `loadPromptDir`, `openCodeAuthFile`), `@pelen/kit/system/native` (Host; `createNativeSystemProbe`, `createNativeSystemSampler`), `@pelen/kit/eval/fs` (Host; `fileEvalStore`); remove `createNativeSystemProbe` from the system/server row and `fileEvalStore` from eval/server; composition rules list the 3 new specifiers and add "Keep Host Entry Points (`@pelen/kit/ai/fs`, `@pelen/kit/eval/fs`, `@pelen/kit/system/native`) out of Cloudflare Workers / Vercel Edge bundles; pass Workers bindings with `pelen({ env, providers })`."; anti-patterns add "Importing a Host Entry Point from edge or browser bundles." `skills/pelen-ai/SKILL.md` lines 12/21 → "…on Node, Bun, Deno, Cloudflare Workers or Vercel Edge…" / "`@pelen/kit/ai` depends only on `openai` and Web-standard APIs; host features live in `@pelen/kit/ai/fs`."; composition rules: replace the env bullet with "Supply keys via the runtime environment or an explicit Env Source (`pelen({ env, providers })`, `readEnv(name, env)`); add `credentialSource` (e.g. `openCodeAuthFile()` from `@pelen/kit/ai/fs`) for file-based keys." `skills/pelen-chat/SKILL.md:22` → "`@pelen/kit/chat/server` runs on Node, Bun, Deno, Cloudflare Workers and Vercel Edge with zero UI or RPC dependencies." Run `npm run skills:write`; confirm every `SKILL.md` < 12000 bytes.
- [ ] **Step 4: Run** `npm run build && npx vitest run --project node` → PASS; `npm run typecheck && npm run lint` → PASS; `npm run site:build` → PASS.
- [ ] **Step 5: Commit**

```bash
git add CHANGELOG.md README.md AGENTS.md docs/adr site/content skills/pelen/SKILL.md skills/pelen-ai/SKILL.md skills/pelen-chat/SKILL.md src/skills/data.ts tests/skills/skills.test.ts tests/site/site-docs.test.ts tests/workflows.test.ts tests/scripts/entry-points.test.ts
git commit -m "docs: document runtime-agnostic core, Host Entry Points and migration (#87)

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 19: Final verification

**Files:** none (fixes only if a gate fails, each fix as its own commit through `implementer`)
**Glossary/seam:** —
**Depends on:** T1–T18
**Parallel-safe with:** none
**Complexity:** standard (`tester` seat)

- [ ] **Step 1:** `npm run typecheck` → PASS (tsconfig, tsconfig.web, site).
- [ ] **Step 2:** `npm run lint` → PASS.
- [ ] **Step 3:** `npm run test` → PASS (node + dom + ui projects; coverage thresholds via `npm run test:coverage` → lines ≥ 90, branches ≥ 85).
- [ ] **Step 4:** `bun --bun run test:bun` → PASS; `npm run test:deno` → PASS (1265+/1265+).
- [ ] **Step 5:** `npm run verify:package -- --runtimes=bun,deno,edge --require-runtimes` → PASS (dist graph check, standard consumers, edge ×2 condition sets, Bun-only, Deno explicit/detected env, all canaries).
- [ ] **Step 6:** `npm run site:build` → PASS; `npm --prefix demo install && npm --prefix demo run typecheck && npm --prefix demo test` → PASS.
- [ ] **Step 7:** Acceptance greps: `grep -rnE 'from "node:|import\("node:' src --include=*.ts | grep -vE '^src/(ai/fs|eval/fs|system/native)/'` → no output; `grep -n "nodejs_compat" README.md site/content/chat.md` → no output.
- [ ] **Step 8:** Runtime cleanup per `verify`: confirm no leftover `pelen-verify-*` temp dirs or listening servers owned by this run.
