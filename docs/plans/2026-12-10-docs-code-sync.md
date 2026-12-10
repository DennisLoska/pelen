# Docs↔code sync Implementation Plan

> **For agentic workers:** REQUIRED SKILL: invoke the dispatch skill via the skill tool to implement this plan task-by-task. Execution is subagent-driven only: never execute inline. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Keep pelen.dev, README, skills, GLOSSARY and AGENTS.md in lockstep with the code (issue #85). This means four things:
- type-checking every ts/tsx/js/jsx fence and every `components.json` usage against the built public types;
- a typed Known Models table (`ModelId<P>` completes only current IDs);
- a data-driven `npm run docs:check` gate set with seeded-drift tests;
- a CI step, complete `pages.yml` triggers and a weekly drift workflow that files a deduplicated `docs-drift` issue.

**Auto-approved:** auto-approve: true

**Architecture:** This is approach A from `docs/specs/2026-12-10-docs-code-sync-design.md`. §3 overrides §0–2.
- **Gate library.** Pure Docs Drift Gates live in `scripts/lib/docs-sync/`. They are `// @ts-check` ESM with a hand-written `index.d.mts`.
- **Shared inputs.** Gates read one injected `DocsSyncContext`:
  - a pluggable Docs Corpus, `package.json#exports`, a shrink-only baseline;
  - a lazily built TypeScript Program shared by the snippets and api-model gates;
  - injected `exec`, `fetch`, `sleep` and `now`.
- **Output.** Each gate returns `DocsFinding[]` with `file:line` and a concrete fix.
- **CLI.** `scripts/docs-check.mjs` formats findings as text, GitHub annotations or JSON. Exit codes are 0, 1 and 2.
- **Known Models.** `src/ai/models.ts` is a zero-import data module, re-exported from `@pelen/kit/ai` and `@pelen/kit`.
- **Seam for #83.** #83 plugs in through one corpus provider, one generator and `exports.enforceTypes` in `config.mjs`. It needs no gate edits.

**Tech Stack:**
- TypeScript 6.0.3: the compiler API (Program, LanguageService, TypeChecker).
- `marked` 18 lexer, used to cross-check fence parsing.
- Vitest 5, node project.
- Node ≥ 22.13 built-ins: `node:util` parseArgs, `node:child_process` execFile, `node:crypto`.
- GitHub Actions and the `gh` CLI; YAML assertions use `yaml`.

---

## Execution notes (read before dispatching)

- **Waves:**
  1. T1 ∥ T2
  2. T3 ∥ T4 ∥ T5 ∥ T7
  3. T6 ∥ T8
  4. T9
  5. T10
- **Isolation.** Every task runs `npm run build`, which starts with `npm run clean` and deletes `dist/`. Tasks in the same wave therefore MUST run with `isolation: "worktree"`. On a shared checkout, run them one after another.
- **Green commits.** Every commit must leave `npm test` green. The real-repo green test (`tests/docs-sync/repo.test.ts`) and the `ci.yml` `docs:check` step land together with the content fixes in T9. T8 never adds the ci.yml step.
- **Lint rules for `scripts/**/*.mjs`.**
  - ESLint lints these files as plain JS. The only extra globals are `console` and `process`. Never use the bare globals `URL`, `setTimeout`, `performance`, `fetch`, `Buffer` or `TextEncoder`.
  - Import `URL` and `pathToFileURL` from `node:url`, `setTimeout` from `node:timers/promises`, `performance` from `node:perf_hooks`, and `Buffer` from `node:buffer`. Use `globalThis.fetch`.
  - Every `.mjs` starts with `// @ts-check`.
- **Imports into TS tests.** Any `.mjs` imported from a TS test needs a sibling `.d.mts`. The pattern is `scripts/lib/site-docs.d.mts`. With `verbatimModuleSyntax`, type imports in tests must be written as `import type` or with inline `type` modifiers.
- **Skills.** After any `skills/*.md` edit, run `npm run skills:write`. `npm run build` runs `build-skills.mjs --check` and fails otherwise.
- **Full gates** (end of T9 and T10): `npm run typecheck && npm run lint && npm run test && npm run verify:package && npm run site:build && npm run docs:check`

## File Structure

| File | Action | Task | Responsibility |
| --- | --- | --- | --- |
| `src/ai/models.ts` | Create | T1 | Known Models: lifecycle tables, `ModelId`/`CurrentModelId`/`KnownModelId` types, `KNOWN_MODEL_PATTERNS`, lookup helpers; zero imports |
| `src/ai/types.ts` | Modify (`OpenCodeGoConfig` ~:167, `OpenAIConfig` ~:178, `AnthropicConfig` ~:184, `RequestOptions` ~:236) | T1 | Typed `defaultModel` on the 3 known-provider configs; `RequestOptions.model?: ModelId` |
| `src/ai/index.ts` | Modify (append after :96) | T1 | Re-export Known Models runtime values and types |
| `src/eval/server/scorers/llm-judge.ts` | Modify (:44-47) | T1 | `JudgeRouteConfig.model?: ModelId` |
| `tests/ai/known-models.test.ts` | Create | T1 | Table seed, helpers, patterns, pricing keys, zero-import, type-level tests |
| `tests/ai/model-ids.test.ts` | Create | T1 | LanguageService completion/diagnostic tests against built `dist` types |
| `tests/__snapshots__/public-api.test.ts.snap` | Modify | T1 | +6 runtime exports in root and `ai` |
| `scripts/lib/docs-sync/index.mjs` | Create | T2 | `runDocsCheck`, contexts, report/fingerprint/formatters, baseline prune, `GATES`, re-exports |
| `scripts/lib/docs-sync/index.d.mts` | Create | T2 | Hand-written public types and signatures (the contract for T3–T10) |
| `scripts/lib/docs-sync/errors.mjs` | Create | T2 | `DocsConfigError` (exit 2) |
| `scripts/lib/docs-sync/glob.mjs` | Create | T2 | `globToRegExp`, `matchesAnyGlob`, repo walker |
| `scripts/lib/docs-sync/fences.mjs` | Create (T2), Modify (T3) | T2/T3 | `scanFences`, `countMarkedFences` (T2); `parseFenceInfo`, `buildSnippetChains` (T3) |
| `scripts/lib/docs-sync/corpus.mjs` | Create | T2 | Corpus providers `markdown`, `componentsJson`, `source`; `findSection` |
| `scripts/lib/docs-sync/ignores.mjs` | Create | T2 | `collectIgnores` (`docs-check-ignore <gate>: <reason>`) |
| `scripts/lib/docs-sync/values.mjs` | Create | T2 | `entryPointsFromExports`, `countArrayLiteral` |
| `scripts/lib/docs-sync/config.mjs` | Create | T2 | `DOCS_SYNC_CONFIG` (corpus, sites, claims, coverage, generators, siteLive) |
| `scripts/lib/docs-sync/baseline.json` | Create (T2), Modify (T6, T9, T10) | T2/T6/T9 | Shrink-only Docs Baseline |
| `scripts/lib/docs-sync/api-model.mjs` | Create stub (T2), Modify (T3, T6) | T2/T3/T6 | `getDocsProgram` (T3), `createApiModel().exports/unionLiterals` (T6) |
| `scripts/lib/docs-sync/gates/{snippets,model-ids,entry-points,claims,exports-documented,coverage,generated,site-live}.mjs` | Create stubs (T2); each replaced by its task | T2→T3/T4/T5/T6/T7 | One Docs Drift Gate each |
| `scripts/docs-check.mjs`, `scripts/docs-check.d.mts` | Create | T2 | CLI `main(argv, io)` |
| `package.json` | Modify (`scripts`) | T2 | `"docs:check": "node scripts/docs-check.mjs"` |
| `tests/docs-sync/helpers.ts` | Create | T2 | Fixture context helpers shared by gate tests |
| `tests/docs-sync/core.test.ts`, `tests/docs-sync/cli.test.ts` | Create | T2 | Core helpers and CLI behaviour |
| `tests/docs-sync/snippets.test.ts` | Create | T3 | Snippet seeds |
| `tests/skills/skills.test.ts` | Modify: delete :284-385 (T3); trim `requiredFacts` :11-26 and THEME_IDS loop :236-241 (T6); extend `REQUIRED_GLOSSARY_TERMS` (T10) | T3/T6/T10 | |
| `tests/docs-sync/model-ids.test.ts` | Create | T4 | |
| `tests/docs-sync/entry-points.test.ts`, `tests/docs-sync/claims.test.ts` | Create | T5 | |
| `tests/workflows.test.ts` | Modify: README block :528-567 (T5); pages + derived inputs + drift workflow (T8); CI step (T9) | T5/T8/T9 | |
| `tests/docs-sync/exports-documented.test.ts`, `tests/docs-sync/coverage.test.ts` | Create | T6 | |
| `scripts/extract-api.mjs` | Modify (`main` :94-130 split) | T7 | Pure `generateSiteArtifacts` plus the writer |
| `scripts/extract-api.d.mts` | Create | T7 | Types for the test import |
| `tests/docs-sync/generated.test.ts`, `tests/docs-sync/site-live.test.ts` | Create | T7 | |
| `.github/workflows/pages.yml` | Modify (:13, :28) | T8 | `scripts/lib/**` |
| `.github/workflows/docs-drift.yml` | Create | T8 | Weekly drift workflow |
| `scripts/docs-drift-report.mjs`, `scripts/docs-drift-report.d.mts` | Create | T8 | Drift issue planner/reporter (shell-free `gh`) |
| `tests/docs-sync/drift-report.test.ts` | Create | T8 | |
| `site/content/{agents,ai,chat,eval,getting-started,rpc,index}.md`, `site/content/components.json`, `README.md`, `skills/*/SKILL.md`, `src/ui/eval/eval-scorer-studio.tsx` (:62-63), `src/skills/data.ts` | Modify | T9 | Content fixes |
| `tests/docs-sync/repo.test.ts` | Create | T9 | Real-repo green run |
| `.github/workflows/ci.yml` | Modify (after :43) | T9 | `docs:check` step, Node 24 leg |
| `docs/adr/0014-docs-code-sync-gates-and-known-models.md` | Create | T10 | ADR |
| `GLOSSARY.md`, `AGENTS.md` | Modify | T10 | Terms, rule 6 enforcement, rule 7, Key Commands |

---

### Task 1: Known Models table and typed model IDs

**Files:**
- Create: `src/ai/models.ts`
- Modify:
  - `src/ai/types.ts`: `OpenCodeGoConfig` (~:167-176), `OpenAIConfig` (~:178-182), `AnthropicConfig` (~:184-189), `RequestOptions.model` (~:237), plus an import at the top.
  - `src/ai/index.ts`: append after :96.
  - `src/eval/server/scorers/llm-judge.ts`: :44-47, plus an import.
- Modify: `tests/__snapshots__/public-api.test.ts.snap`
- Test: `tests/ai/known-models.test.ts`, `tests/ai/model-ids.test.ts`

**Depends on:** none
**Seat:** implementer-deep
**Glossary terms / seams preserved:**
- Known Model, Model Lifecycle and Current Model ID. Added to GLOSSARY in T10.
- Catalog stays the runtime-discovered set; "Registry" stays a rejected term.
- The `src/ai` boundary holds: `models.ts` has zero imports.
- The chat wire types, rpc Zod schemas, `SharedProviderConfig`, `CompatibleConfig`, `CustomProviderConfig`, `ModelDefinition.id`, `Route.model`, `ProviderStatus.defaultModel` and `UsageRecord.model` all stay `string`.

- [ ] **Step 1: Write failing tests**

`tests/ai/known-models.test.ts`:

```ts
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import ts from "typescript";
import { describe, expect, expectTypeOf, it } from "vitest";
import * as ai from "../../src/ai/index.js";
import * as root from "../../src/index.js";
import {
  KNOWN_MODELS,
  KNOWN_MODEL_PATTERNS,
  findKnownModels,
  getKnownModel,
  isCurrentModelId,
  listKnownModels,
  type CurrentModelId,
  type KnownModelId,
  type ModelId,
} from "../../src/ai/models.js";
import { DEFAULT_MODEL_PRICING } from "../../src/ai/usage/pricing.js";

const ids = (provider: "openai" | "anthropic" | "opencode-go", lifecycle?: "current" | "deprecated" | "retired") =>
  listKnownModels({ provider, ...(lifecycle ? { lifecycle } : {}) }).map((m) => m.id);

describe("Known Models", () => {
  it("seeds the 2026-12-10 lifecycle tables in table order", () => {
    expect(ids("openai", "current")).toEqual([
      "gpt-6.2-sol", "gpt-6.2-astra", "gpt-6.1-sol", "gpt-6.1-terra", "gpt-6-astra", "gpt-6-luna",
    ]);
    expect(ids("openai", "deprecated")).toEqual([
      "gpt-4o", "gpt-4.1", "gpt-5", "gpt-4o-mini", "gpt-4.1-mini", "gpt-4.1-nano", "o3-mini", "o4-mini", "gpt-5-mini",
    ]);
    expect(ids("anthropic", "current")).toEqual([
      "claude-fable-5-2", "claude-fable-5-1", "claude-fable-5",
      "claude-mythos-5-2", "claude-mythos-5-1", "claude-mythos-5",
      "claude-opus-5-5", "claude-opus-5", "claude-opus-4-8", "claude-opus-4-7", "claude-opus-4-6",
      "claude-sonnet-5-5", "claude-sonnet-5", "claude-sonnet-4-6",
      "claude-haiku-5-5", "claude-haiku-4-5",
    ]);
    expect(ids("anthropic", "deprecated")).toEqual(["claude-opus-4-5"]);
    expect(ids("anthropic", "retired")).toEqual([
      "claude-sonnet-4-5", "claude-opus-4-1", "claude-opus-4-0", "claude-opus-4", "claude-3-opus",
      "claude-sonnet-4-0", "claude-sonnet-4", "claude-3-7-sonnet-latest", "claude-3-5-sonnet-latest",
      "claude-3-5-haiku-latest", "claude-3-haiku",
    ]);
    expect(ids("opencode-go", "current")).toEqual([
      "glm-5.4", "glm-5.3", "glm-5.3-flash", "deepseek-v4-pro", "deepseek-v4.1-flash", "kimi-k3.1-pro", "kimi-k3",
      "minimax-m3", "qwen3.8-max", "qwen3.8-flash", "mimo-v2.6-pro", "hy4-flash", "gpt-6-luna", "claude-haiku-5-5",
    ]);
    expect(ids("opencode-go", "deprecated")).toEqual(["glm-5", "glm-5.2"]);
    expect(Object.keys(KNOWN_MODELS.openai)).toHaveLength(15);
    expect(Object.keys(KNOWN_MODELS.anthropic)).toHaveLength(28);
    expect(Object.keys(KNOWN_MODELS["opencode-go"])).toHaveLength(16);
  });

  it("gives every non-current entry a current replacement and well-formed dates", () => {
    for (const model of listKnownModels()) {
      for (const date of [model.deprecatedOn, model.retiresOn]) {
        if (date !== undefined) expect(date, `${model.provider}/${model.id}`).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      }
      if (model.lifecycle === "current") {
        expect(model.replacement, model.id).toBeUndefined();
        expect(model.family, `${model.id} needs a family`).toBeTruthy();
        continue;
      }
      expect(model.replacement, `${model.provider}/${model.id}`).toBeTruthy();
      expect(findKnownModels(model.replacement!).some((m) => m.lifecycle === "current"), model.replacement).toBe(true);
    }
    expect(getKnownModel("anthropic", "claude-mythos-5-2")?.note).toBe("verified organizations only");
  });

  it("looks up models by provider, with and without a provider prefix", () => {
    expect(getKnownModel("anthropic", "claude-sonnet-4-5")).toEqual({
      provider: "anthropic", id: "claude-sonnet-4-5", lifecycle: "retired", label: "Claude Sonnet 4.5",
      family: "sonnet", replacement: "claude-sonnet-5-5", retiresOn: "2026-11-30",
    });
    expect(getKnownModel("anthropic", "claude-opus-4-5")).toMatchObject({ lifecycle: "deprecated", retiresOn: "2027-01-22", replacement: "claude-opus-5-5" });
    expect(getKnownModel("opencode-go", "opencode-go/glm-5")).toMatchObject({ lifecycle: "deprecated", replacement: "glm-5.4" });
    expect(getKnownModel("openai", "nope")).toBeUndefined();
    expect(getKnownModel("nope", "gpt-6-luna")).toBeUndefined();
    expect(getKnownModel("openai", "toString")).toBeUndefined();
    expect(findKnownModels("gpt-6-luna").map((m) => m.provider)).toEqual(["openai", "opencode-go"]);
    expect(findKnownModels("opencode-go/claude-haiku-5-5").map((m) => m.provider)).toEqual(["anthropic", "opencode-go"]);
    expect(findKnownModels("claude-sonnet-5-5").map((m) => m.provider)).toEqual(["anthropic"]);
    expect(isCurrentModelId("openai", "gpt-6-luna")).toBe(true);
    expect(isCurrentModelId("openai", "gpt-4o-mini")).toBe(false);
    expect(isCurrentModelId("openai", "my-finetune")).toBe(false);
    expect(listKnownModels({ lifecycle: ["deprecated", "retired"] })).toHaveLength(23);
  });

  it("is deep-frozen", () => {
    expect(Object.isFrozen(KNOWN_MODELS)).toBe(true);
    expect(Object.isFrozen(KNOWN_MODELS.openai)).toBe(true);
    expect(Object.isFrozen(KNOWN_MODELS.openai["gpt-6-luna"])).toBe(true);
    expect(Object.isFrozen(listKnownModels())).toBe(true);
    expect(Object.isFrozen(KNOWN_MODEL_PATTERNS.openai)).toBe(true);
  });

  it("has patterns that fully match every known ID and ignore custom IDs", () => {
    const patterns = Object.values(KNOWN_MODEL_PATTERNS).flat();
    for (const model of listKnownModels()) {
      expect(patterns.some((p) => p.exec(model.id)?.[0] === model.id), model.id).toBe(true);
    }
    for (const custom of ["qwen", "local-model", "claude-code", "my-finetune"]) {
      expect(patterns.some((p) => p.test(custom)), custom).toBe(false);
    }
  });

  it("names only Known Models in DEFAULT_MODEL_PRICING", () => {
    for (const key of Object.keys(DEFAULT_MODEL_PRICING)) {
      expect(findKnownModels(key).length, `pricing key ${key} is not in KNOWN_MODELS`).toBeGreaterThan(0);
    }
  });

  it("keeps src/ai/models.ts free of imports", () => {
    const text = readFileSync(resolve(process.cwd(), "src/ai/models.ts"), "utf8");
    const sf = ts.createSourceFile("models.ts", text, ts.ScriptTarget.ES2023, true);
    const offenders: string[] = [];
    const visit = (node: ts.Node) => {
      if (ts.isImportDeclaration(node) || ts.isImportEqualsDeclaration(node)) offenders.push(node.getText(sf));
      if (ts.isExportDeclaration(node) && node.moduleSpecifier) offenders.push(node.getText(sf));
      if (ts.isCallExpression(node) && (node.expression.kind === ts.SyntaxKind.ImportKeyword || node.expression.getText(sf) === "require")) offenders.push(node.getText(sf));
      ts.forEachChild(node, visit);
    };
    visit(sf);
    expect(offenders).toEqual([]);
  });

  it("re-exports Known Models from @pelen/kit/ai and the root", () => {
    expect(ai.KNOWN_MODELS).toBe(KNOWN_MODELS);
    expect(root.getKnownModel).toBe(getKnownModel);
    for (const name of ["KNOWN_MODELS", "KNOWN_MODEL_PATTERNS", "findKnownModels", "getKnownModel", "isCurrentModelId", "listKnownModels"]) {
      expect(Object.keys(ai), name).toContain(name);
    }
  });

  it("types current, known and open model IDs", () => {
    expectTypeOf<CurrentModelId<"openai">>().toEqualTypeOf<
      "gpt-6.2-sol" | "gpt-6.2-astra" | "gpt-6.1-sol" | "gpt-6.1-terra" | "gpt-6-astra" | "gpt-6-luna"
    >();
    expectTypeOf<"gpt-4o-mini">().toMatchTypeOf<KnownModelId<"openai">>();
    expectTypeOf<"gpt-4o-mini">().not.toMatchTypeOf<CurrentModelId<"openai">>();
    expectTypeOf<"claude-sonnet-4-5">().not.toMatchTypeOf<CurrentModelId<"anthropic">>();
    expectTypeOf<"gpt-6-luna">().toMatchTypeOf<CurrentModelId<"opencode-go">>();
    expectTypeOf<"my-finetune">().toMatchTypeOf<ModelId<"openai">>();
    expectTypeOf<ModelId>().toMatchTypeOf<string>();
  });
});
```

`tests/ai/model-ids.test.ts` uses the LanguageService against the **built** dist:

```ts
import { existsSync, readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import { describe, expect, it } from "vitest";
import { listKnownModels } from "../../src/ai/models.js";

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const consumer = resolve(repoRoot, ".model-ids-check/consumer.ts");
type Provider = "openai" | "anthropic" | "opencode-go";

let text = "";
let version = 0;
const options: ts.CompilerOptions = {
  target: ts.ScriptTarget.ES2023,
  module: ts.ModuleKind.ESNext,
  moduleResolution: ts.ModuleResolutionKind.Bundler,
  lib: ["lib.es2023.d.ts", "lib.dom.d.ts"],
  types: ["node"],
  strict: true,
  noEmit: true,
  skipLibCheck: true,
  paths: {
    "@pelen/kit": [resolve(repoRoot, "dist/index.d.ts")],
    "@pelen/kit/ai": [resolve(repoRoot, "dist/ai/index.d.ts")],
    "@pelen/kit/eval/server": [resolve(repoRoot, "dist/eval/server/index.d.ts")],
  },
};
const service = ts.createLanguageService(
  {
    getCompilationSettings: () => options,
    getScriptFileNames: () => [consumer],
    getScriptVersion: (f) => (f === consumer ? String(version) : "0"),
    getScriptSnapshot: (f) => {
      const content = f === consumer ? text : ts.sys.readFile(f);
      return content === undefined ? undefined : ts.ScriptSnapshot.fromString(content);
    },
    getCurrentDirectory: () => repoRoot,
    getDefaultLibFileName: (o) => ts.getDefaultLibFilePath(o),
    fileExists: (f) => f === consumer || ts.sys.fileExists(f),
    readFile: (f) => (f === consumer ? text : ts.sys.readFile(f)),
    readDirectory: ts.sys.readDirectory,
    directoryExists: ts.sys.directoryExists,
    getDirectories: ts.sys.getDirectories,
  },
  ts.createDocumentRegistry(),
);

function setSource(source: string) {
  text = source;
  version += 1;
}
function completionsAt(source: string): string[] {
  const position = source.indexOf("|");
  setSource(source.replace("|", ""));
  const result = service.getCompletionsAtPosition(consumer, position, {});
  return (result?.entries ?? [])
    .filter((entry) => entry.kind === ts.ScriptElementKind.string)
    .map((entry) => entry.name)
    .sort();
}
const current = (provider: Provider) =>
  listKnownModels({ provider, lifecycle: "current" }).map((m) => m.id).sort();
const nonCurrent = (provider: Provider) =>
  listKnownModels({ provider, lifecycle: ["deprecated", "retired"] }).map((m) => m.id);
const allCurrent = () =>
  [...new Set(listKnownModels({ lifecycle: "current" }).map((m) => m.id))].sort();

describe("ModelId editor completion (built dist types)", () => {
  it("has built declarations", () => {
    expect(existsSync(resolve(repoRoot, "dist/ai/models.d.ts")), "run `npm run build` first").toBe(true);
  });

  it.each([
    ["openai", 'import { openai } from "@pelen/kit/ai";\nopenai({ defaultModel: "|" });\n'],
    ["anthropic", 'import { anthropic } from "@pelen/kit/ai";\nanthropic({ defaultModel: "|" });\n'],
    ["opencode-go", 'import { opencodeGo } from "@pelen/kit/ai";\nopencodeGo({ defaultModel: "|" });\n'],
    ["openai", 'import { createRouter } from "@pelen/kit";\ncreateRouter({ providers: [{ kind: "openai", defaultModel: "|" }] });\n'],
  ] as const)("completes only current %s IDs", (provider, source) => {
    const names = completionsAt(source);
    expect(names).toEqual(current(provider));
    for (const old of nonCurrent(provider)) expect(names).not.toContain(old);
  });

  it("completes every current ID for router.complete({ model }) and judge routes", () => {
    expect(
      completionsAt('import type { Router } from "@pelen/kit/ai";\ndeclare const router: Router;\nvoid router.complete({ messages: [], model: "|" });\n'),
    ).toEqual(allCurrent());
    expect(
      completionsAt('import type { JudgeRouteConfig } from "@pelen/kit/eval/server";\nconst route: JudgeRouteConfig = { model: "|" };\nvoid route;\n'),
    ).toEqual(allCurrent());
  });

  it("offers nothing for openaiCompatible and custom providers", () => {
    expect(completionsAt('import { openaiCompatible } from "@pelen/kit/ai";\nopenaiCompatible({ baseURL: "http://localhost:8000/v1", defaultModel: "|" });\n')).toEqual([]);
    expect(completionsAt('import { custom } from "@pelen/kit/ai";\ncustom({ id: "x", transport: {} as never, defaultModel: "|" });\n')).toEqual([]);
  });

  it("still compiles deprecated, retired and arbitrary IDs", () => {
    setSource(
      [
        'import { anthropic, openai } from "@pelen/kit/ai";',
        'openai({ defaultModel: "gpt-4o-mini" });',
        'openai({ defaultModel: "my-finetune" });',
        'anthropic({ defaultModel: "claude-sonnet-4-5" });',
        "",
      ].join("\n"),
    );
    const diagnostics = [...service.getSyntacticDiagnostics(consumer), ...service.getSemanticDiagnostics(consumer)];
    expect(diagnostics.map((d) => ts.flattenDiagnosticMessageText(d.messageText, " "))).toEqual([]);
  });

  it("keeps @deprecated tags and the open string branch in the emitted declarations", () => {
    const dts = readFileSync(resolve(repoRoot, "dist/ai/models.d.ts"), "utf8");
    expect(dts).toContain("@deprecated Use `gpt-6-luna`.");
    expect(dts).toContain("@deprecated Use `claude-opus-5-5`. Retires 2027-01-22.");
    expect(dts).toMatch(/CurrentModelId<P> \| \(string & \{\}\)/);
  });
});
```

- [ ] **Step 2: Run, expect failure**

```bash
npx vitest run tests/ai/known-models.test.ts
```

Expected failure: `Failed to load url ../../src/ai/models.js` (the module does not exist).

```bash
npm run build ; npx vitest run tests/ai/model-ids.test.ts
```

Expected failures: "run `npm run build` first", and the completion assertions, because `defaultModel` is still `string`. `expected [] to deeply equal [ 'gpt-6-astra', … ]`.

- [ ] **Step 3: Implement**

`src/ai/models.ts`. This is the complete seed. Its TSDoc is complete as written; keep it.

```ts
/**
 * Known Models: the static lifecycle table pelen ships for provider model IDs.
 *
 * Pure data plus helpers with zero imports, so it runs unchanged in Node, Bun, Deno,
 * edge workers and browsers. It is unrelated to the runtime Catalog (models a provider
 * reports at run time); Known Models only records what pelen documents and suggests.
 *
 * @module
 */

/**
 * Lifecycle of a Known Model as pelen documents it.
 *
 * - `"current"`: recommended; editors suggest it through {@link ModelId}.
 * - `"deprecated"`: still served, with a `replacement` and possibly a `retiresOn` date.
 * - `"retired"`: no longer served; kept so tooling can name the `replacement`.
 */
export type ModelLifecycle = "current" | "deprecated" | "retired";

/**
 * Static lifecycle metadata for one model ID inside a {@link KNOWN_MODELS} provider table.
 *
 * @typeParam L - Lifecycle literal of the entry.
 */
export interface KnownModelEntry<L extends ModelLifecycle = ModelLifecycle> {
  /** Lifecycle status. */
  readonly lifecycle: L;
  /** Human-readable model name. */
  readonly label: string;
  /** Family used for replacement suggestions, e.g. `"sonnet"` or `"luna"`. */
  readonly family?: string;
  /** Suggested current model ID when `lifecycle` is not `"current"`. */
  readonly replacement?: string;
  /** ISO date (`YYYY-MM-DD`) the vendor deprecated the model. */
  readonly deprecatedOn?: string;
  /** ISO date (`YYYY-MM-DD`) the vendor retires, or retired, the model. */
  readonly retiresOn?: string;
  /** Free-form caveat, e.g. access restrictions. */
  readonly note?: string;
}

/** OpenAI model IDs with their pelen lifecycle. */
export interface OpenAIKnownModels {
  /** GPT-6.2 Sol, the flagship model. */
  readonly "gpt-6.2-sol": KnownModelEntry<"current">;
  /** GPT-6.2 Astra. */
  readonly "gpt-6.2-astra": KnownModelEntry<"current">;
  /** GPT-6.1 Sol. */
  readonly "gpt-6.1-sol": KnownModelEntry<"current">;
  /** GPT-6.1 Terra. */
  readonly "gpt-6.1-terra": KnownModelEntry<"current">;
  /** GPT-6 Astra. */
  readonly "gpt-6-astra": KnownModelEntry<"current">;
  /** GPT-6 Luna, the small and fast model. */
  readonly "gpt-6-luna": KnownModelEntry<"current">;
  /** @deprecated Use `gpt-6.2-sol`. */
  readonly "gpt-4o": KnownModelEntry<"deprecated">;
  /** @deprecated Use `gpt-6.2-sol`. */
  readonly "gpt-4.1": KnownModelEntry<"deprecated">;
  /** @deprecated Use `gpt-6.2-sol`. */
  readonly "gpt-5": KnownModelEntry<"deprecated">;
  /** @deprecated Use `gpt-6-luna`. */
  readonly "gpt-4o-mini": KnownModelEntry<"deprecated">;
  /** @deprecated Use `gpt-6-luna`. */
  readonly "gpt-4.1-mini": KnownModelEntry<"deprecated">;
  /** @deprecated Use `gpt-6-luna`. */
  readonly "gpt-4.1-nano": KnownModelEntry<"deprecated">;
  /** @deprecated Use `gpt-6-luna`. */
  readonly "o3-mini": KnownModelEntry<"deprecated">;
  /** @deprecated Use `gpt-6-luna`. */
  readonly "o4-mini": KnownModelEntry<"deprecated">;
  /** @deprecated Use `gpt-6-luna`. */
  readonly "gpt-5-mini": KnownModelEntry<"deprecated">;
}

/** Anthropic model IDs with their pelen lifecycle. */
export interface AnthropicKnownModels {
  /** Claude Fable 5.2. */
  readonly "claude-fable-5-2": KnownModelEntry<"current">;
  /** Claude Fable 5.1. */
  readonly "claude-fable-5-1": KnownModelEntry<"current">;
  /** Claude Fable 5. */
  readonly "claude-fable-5": KnownModelEntry<"current">;
  /** Claude Mythos 5.2 (verified organizations only). */
  readonly "claude-mythos-5-2": KnownModelEntry<"current">;
  /** Claude Mythos 5.1 (verified organizations only). */
  readonly "claude-mythos-5-1": KnownModelEntry<"current">;
  /** Claude Mythos 5 (verified organizations only). */
  readonly "claude-mythos-5": KnownModelEntry<"current">;
  /** Claude Opus 5.5. */
  readonly "claude-opus-5-5": KnownModelEntry<"current">;
  /** Claude Opus 5. */
  readonly "claude-opus-5": KnownModelEntry<"current">;
  /** Claude Opus 4.8. */
  readonly "claude-opus-4-8": KnownModelEntry<"current">;
  /** Claude Opus 4.7. */
  readonly "claude-opus-4-7": KnownModelEntry<"current">;
  /** Claude Opus 4.6. */
  readonly "claude-opus-4-6": KnownModelEntry<"current">;
  /** Claude Sonnet 5.5. */
  readonly "claude-sonnet-5-5": KnownModelEntry<"current">;
  /** Claude Sonnet 5. */
  readonly "claude-sonnet-5": KnownModelEntry<"current">;
  /** Claude Sonnet 4.6. */
  readonly "claude-sonnet-4-6": KnownModelEntry<"current">;
  /** Claude Haiku 5.5. */
  readonly "claude-haiku-5-5": KnownModelEntry<"current">;
  /** Claude Haiku 4.5. */
  readonly "claude-haiku-4-5": KnownModelEntry<"current">;
  /** @deprecated Use `claude-opus-5-5`. Retires 2027-01-22. */
  readonly "claude-opus-4-5": KnownModelEntry<"deprecated">;
  /** @deprecated Retired 2026-11-30. Use `claude-sonnet-5-5`. */
  readonly "claude-sonnet-4-5": KnownModelEntry<"retired">;
  /** @deprecated Retired. Use `claude-opus-5-5`. */
  readonly "claude-opus-4-1": KnownModelEntry<"retired">;
  /** @deprecated Retired. Use `claude-opus-5-5`. */
  readonly "claude-opus-4-0": KnownModelEntry<"retired">;
  /** @deprecated Retired. Use `claude-opus-5-5`. */
  readonly "claude-opus-4": KnownModelEntry<"retired">;
  /** @deprecated Retired. Use `claude-opus-5-5`. */
  readonly "claude-3-opus": KnownModelEntry<"retired">;
  /** @deprecated Retired. Use `claude-sonnet-5-5`. */
  readonly "claude-sonnet-4-0": KnownModelEntry<"retired">;
  /** @deprecated Retired. Use `claude-sonnet-5-5`. */
  readonly "claude-sonnet-4": KnownModelEntry<"retired">;
  /** @deprecated Retired. Use `claude-sonnet-5-5`. */
  readonly "claude-3-7-sonnet-latest": KnownModelEntry<"retired">;
  /** @deprecated Retired. Use `claude-sonnet-5-5`. */
  readonly "claude-3-5-sonnet-latest": KnownModelEntry<"retired">;
  /** @deprecated Retired. Use `claude-haiku-5-5`. */
  readonly "claude-3-5-haiku-latest": KnownModelEntry<"retired">;
  /** @deprecated Retired. Use `claude-haiku-5-5`. */
  readonly "claude-3-haiku": KnownModelEntry<"retired">;
}

/** OpenCode Go model IDs (including proxied OpenAI/Anthropic IDs) with their pelen lifecycle. */
export interface OpenCodeGoKnownModels {
  /** GLM 5.4. */
  readonly "glm-5.4": KnownModelEntry<"current">;
  /** GLM 5.3. */
  readonly "glm-5.3": KnownModelEntry<"current">;
  /** GLM 5.3 Flash. */
  readonly "glm-5.3-flash": KnownModelEntry<"current">;
  /** DeepSeek V4 Pro. */
  readonly "deepseek-v4-pro": KnownModelEntry<"current">;
  /** DeepSeek V4.1 Flash. */
  readonly "deepseek-v4.1-flash": KnownModelEntry<"current">;
  /** Kimi K3.1 Pro. */
  readonly "kimi-k3.1-pro": KnownModelEntry<"current">;
  /** Kimi K3. */
  readonly "kimi-k3": KnownModelEntry<"current">;
  /** MiniMax M3. */
  readonly "minimax-m3": KnownModelEntry<"current">;
  /** Qwen 3.8 Max. */
  readonly "qwen3.8-max": KnownModelEntry<"current">;
  /** Qwen 3.8 Flash. */
  readonly "qwen3.8-flash": KnownModelEntry<"current">;
  /** MiMo V2.6 Pro. */
  readonly "mimo-v2.6-pro": KnownModelEntry<"current">;
  /** Hunyuan 4 Flash. */
  readonly "hy4-flash": KnownModelEntry<"current">;
  /** GPT-6 Luna proxied through OpenCode Go. */
  readonly "gpt-6-luna": KnownModelEntry<"current">;
  /** Claude Haiku 5.5 proxied through OpenCode Go. */
  readonly "claude-haiku-5-5": KnownModelEntry<"current">;
  /** @deprecated Use `glm-5.4`. */
  readonly "glm-5": KnownModelEntry<"deprecated">;
  /** @deprecated Use `glm-5.4`. */
  readonly "glm-5.2": KnownModelEntry<"deprecated">;
}

/** Shape of {@link KNOWN_MODELS}: one lifecycle table per provider kind. */
export interface KnownModelsTable {
  /** OpenAI (`openai()` provider). */
  readonly openai: OpenAIKnownModels;
  /** Anthropic (`anthropic()` provider). */
  readonly anthropic: AnthropicKnownModels;
  /** OpenCode Go (`opencodeGo()` provider). */
  readonly "opencode-go": OpenCodeGoKnownModels;
}

/** Provider kinds that have a Known Models table. */
export type KnownModelProvider = keyof KnownModelsTable;

/** Every model ID in the table for `P`, any lifecycle. */
export type KnownModelId<P extends KnownModelProvider = KnownModelProvider> = P extends KnownModelProvider
  ? Extract<keyof KnownModelsTable[P], string>
  : never;

/** Only `lifecycle: "current"` IDs for `P`: the set editors complete. */
export type CurrentModelId<P extends KnownModelProvider = KnownModelProvider> = P extends KnownModelProvider
  ? Extract<
      {
        [K in keyof KnownModelsTable[P]]: KnownModelsTable[P][K] extends KnownModelEntry<"current"> ? K : never;
      }[keyof KnownModelsTable[P]],
      string
    >
  : never;

/**
 * A model ID for provider `P`. It accepts any string (fine-tunes, self-hosted and brand-new
 * IDs keep compiling), but editors complete only {@link CurrentModelId} values.
 */
// eslint-disable-next-line @typescript-eslint/no-empty-object-type -- `string & {}` keeps literal completions
export type ModelId<P extends KnownModelProvider = KnownModelProvider> = CurrentModelId<P> | (string & {});

/** A {@link KnownModelEntry} together with the provider and ID it is keyed by. */
export interface KnownModel extends KnownModelEntry {
  /** Provider table the entry belongs to. */
  readonly provider: KnownModelProvider;
  /** Provider model ID, without a `<provider>/` prefix. */
  readonly id: string;
}

const OPENAI: OpenAIKnownModels = {
  "gpt-6.2-sol": { lifecycle: "current", label: "GPT-6.2 Sol", family: "sol", note: "Flagship." },
  "gpt-6.2-astra": { lifecycle: "current", label: "GPT-6.2 Astra", family: "astra" },
  "gpt-6.1-sol": { lifecycle: "current", label: "GPT-6.1 Sol", family: "sol" },
  "gpt-6.1-terra": { lifecycle: "current", label: "GPT-6.1 Terra", family: "terra" },
  "gpt-6-astra": { lifecycle: "current", label: "GPT-6 Astra", family: "astra" },
  "gpt-6-luna": { lifecycle: "current", label: "GPT-6 Luna", family: "luna", note: "Small and fast." },
  "gpt-4o": { lifecycle: "deprecated", label: "GPT-4o", replacement: "gpt-6.2-sol" },
  "gpt-4.1": { lifecycle: "deprecated", label: "GPT-4.1", replacement: "gpt-6.2-sol" },
  "gpt-5": { lifecycle: "deprecated", label: "GPT-5", replacement: "gpt-6.2-sol" },
  "gpt-4o-mini": { lifecycle: "deprecated", label: "GPT-4o mini", replacement: "gpt-6-luna" },
  "gpt-4.1-mini": { lifecycle: "deprecated", label: "GPT-4.1 mini", replacement: "gpt-6-luna" },
  "gpt-4.1-nano": { lifecycle: "deprecated", label: "GPT-4.1 nano", replacement: "gpt-6-luna" },
  "o3-mini": { lifecycle: "deprecated", label: "o3-mini", replacement: "gpt-6-luna" },
  "o4-mini": { lifecycle: "deprecated", label: "o4-mini", replacement: "gpt-6-luna" },
  "gpt-5-mini": { lifecycle: "deprecated", label: "GPT-5 mini", replacement: "gpt-6-luna" },
};

const MYTHOS_NOTE = "verified organizations only";
const ANTHROPIC: AnthropicKnownModels = {
  "claude-fable-5-2": { lifecycle: "current", label: "Claude Fable 5.2", family: "fable" },
  "claude-fable-5-1": { lifecycle: "current", label: "Claude Fable 5.1", family: "fable" },
  "claude-fable-5": { lifecycle: "current", label: "Claude Fable 5", family: "fable" },
  "claude-mythos-5-2": { lifecycle: "current", label: "Claude Mythos 5.2", family: "mythos", note: MYTHOS_NOTE },
  "claude-mythos-5-1": { lifecycle: "current", label: "Claude Mythos 5.1", family: "mythos", note: MYTHOS_NOTE },
  "claude-mythos-5": { lifecycle: "current", label: "Claude Mythos 5", family: "mythos", note: MYTHOS_NOTE },
  "claude-opus-5-5": { lifecycle: "current", label: "Claude Opus 5.5", family: "opus" },
  "claude-opus-5": { lifecycle: "current", label: "Claude Opus 5", family: "opus" },
  "claude-opus-4-8": { lifecycle: "current", label: "Claude Opus 4.8", family: "opus" },
  "claude-opus-4-7": { lifecycle: "current", label: "Claude Opus 4.7", family: "opus" },
  "claude-opus-4-6": { lifecycle: "current", label: "Claude Opus 4.6", family: "opus" },
  "claude-sonnet-5-5": { lifecycle: "current", label: "Claude Sonnet 5.5", family: "sonnet" },
  "claude-sonnet-5": { lifecycle: "current", label: "Claude Sonnet 5", family: "sonnet" },
  "claude-sonnet-4-6": { lifecycle: "current", label: "Claude Sonnet 4.6", family: "sonnet" },
  "claude-haiku-5-5": { lifecycle: "current", label: "Claude Haiku 5.5", family: "haiku" },
  "claude-haiku-4-5": { lifecycle: "current", label: "Claude Haiku 4.5", family: "haiku" },
  "claude-opus-4-5": { lifecycle: "deprecated", label: "Claude Opus 4.5", family: "opus", replacement: "claude-opus-5-5", retiresOn: "2027-01-22" },
  "claude-sonnet-4-5": { lifecycle: "retired", label: "Claude Sonnet 4.5", family: "sonnet", replacement: "claude-sonnet-5-5", retiresOn: "2026-11-30" },
  "claude-opus-4-1": { lifecycle: "retired", label: "Claude Opus 4.1", family: "opus", replacement: "claude-opus-5-5" },
  "claude-opus-4-0": { lifecycle: "retired", label: "Claude Opus 4", family: "opus", replacement: "claude-opus-5-5" },
  "claude-opus-4": { lifecycle: "retired", label: "Claude Opus 4", family: "opus", replacement: "claude-opus-5-5" },
  "claude-3-opus": { lifecycle: "retired", label: "Claude 3 Opus", family: "opus", replacement: "claude-opus-5-5" },
  "claude-sonnet-4-0": { lifecycle: "retired", label: "Claude Sonnet 4", family: "sonnet", replacement: "claude-sonnet-5-5" },
  "claude-sonnet-4": { lifecycle: "retired", label: "Claude Sonnet 4", family: "sonnet", replacement: "claude-sonnet-5-5" },
  "claude-3-7-sonnet-latest": { lifecycle: "retired", label: "Claude 3.7 Sonnet", family: "sonnet", replacement: "claude-sonnet-5-5" },
  "claude-3-5-sonnet-latest": { lifecycle: "retired", label: "Claude 3.5 Sonnet", family: "sonnet", replacement: "claude-sonnet-5-5" },
  "claude-3-5-haiku-latest": { lifecycle: "retired", label: "Claude 3.5 Haiku", family: "haiku", replacement: "claude-haiku-5-5" },
  "claude-3-haiku": { lifecycle: "retired", label: "Claude 3 Haiku", family: "haiku", replacement: "claude-haiku-5-5" },
};

const OPENCODE_GO: OpenCodeGoKnownModels = {
  "glm-5.4": { lifecycle: "current", label: "GLM 5.4", family: "glm" },
  "glm-5.3": { lifecycle: "current", label: "GLM 5.3", family: "glm" },
  "glm-5.3-flash": { lifecycle: "current", label: "GLM 5.3 Flash", family: "glm" },
  "deepseek-v4-pro": { lifecycle: "current", label: "DeepSeek V4 Pro", family: "deepseek" },
  "deepseek-v4.1-flash": { lifecycle: "current", label: "DeepSeek V4.1 Flash", family: "deepseek" },
  "kimi-k3.1-pro": { lifecycle: "current", label: "Kimi K3.1 Pro", family: "kimi" },
  "kimi-k3": { lifecycle: "current", label: "Kimi K3", family: "kimi" },
  "minimax-m3": { lifecycle: "current", label: "MiniMax M3", family: "minimax" },
  "qwen3.8-max": { lifecycle: "current", label: "Qwen 3.8 Max", family: "qwen" },
  "qwen3.8-flash": { lifecycle: "current", label: "Qwen 3.8 Flash", family: "qwen" },
  "mimo-v2.6-pro": { lifecycle: "current", label: "MiMo V2.6 Pro", family: "mimo" },
  "hy4-flash": { lifecycle: "current", label: "Hunyuan 4 Flash", family: "hy" },
  "gpt-6-luna": { lifecycle: "current", label: "GPT-6 Luna (via OpenCode Go)", family: "luna" },
  "claude-haiku-5-5": { lifecycle: "current", label: "Claude Haiku 5.5 (via OpenCode Go)", family: "haiku" },
  "glm-5": { lifecycle: "deprecated", label: "GLM 5", family: "glm", replacement: "glm-5.4" },
  "glm-5.2": { lifecycle: "deprecated", label: "GLM 5.2", family: "glm", replacement: "glm-5.4" },
};

function deepFreeze<T>(value: T): T {
  if (value !== null && typeof value === "object" && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const child of Object.values(value)) deepFreeze(child);
  }
  return value;
}

/**
 * Static lifecycle tables for every model ID pelen documents, keyed by provider kind and model ID.
 * Deep-frozen. Hover a key to see its `@deprecated` replacement.
 *
 * @example
 * ```ts
 * import { KNOWN_MODELS } from "@pelen/kit/ai";
 *
 * const luna = KNOWN_MODELS.openai["gpt-6-luna"];
 * console.log(luna.lifecycle); // "current"
 * ```
 */
export const KNOWN_MODELS: KnownModelsTable = deepFreeze({ openai: OPENAI, anthropic: ANTHROPIC, "opencode-go": OPENCODE_GO });

const PROVIDERS: readonly KnownModelProvider[] = Object.freeze(["openai", "anthropic", "opencode-go"]);

/**
 * Per-provider patterns that recognise model-ID-shaped strings (non-global RegExps; clone with
 * the `g` flag before using `matchAll`). `docs:check` uses them to find model IDs in docs.
 *
 * @example
 * ```ts
 * import { KNOWN_MODEL_PATTERNS } from "@pelen/kit/ai";
 *
 * const looksLikeOpenAI = KNOWN_MODEL_PATTERNS.openai.some((pattern) => pattern.test("gpt-6-luna"));
 * ```
 */
export const KNOWN_MODEL_PATTERNS: Readonly<Record<KnownModelProvider, readonly RegExp[]>> = Object.freeze({
  openai: Object.freeze([/\bgpt-\d[\w.-]*/, /\bo[134](?:-mini|-pro)?\b/]),
  anthropic: Object.freeze([/\bclaude-(?:opus|sonnet|haiku|fable|mythos|\d)[\w.-]*/]),
  "opencode-go": Object.freeze([
    /\bglm-\d[\w.-]*/, /\bdeepseek-[\w.-]+/, /\bkimi-[\w.-]+/, /\bhy\d+-[\w.-]+/,
    /\bqwen\d[\w.-]*/, /\bminimax-m\d[\w.-]*/, /\bmimo-v\d[\w.-]*/,
  ]),
});

const ALL: readonly KnownModel[] = Object.freeze(
  PROVIDERS.flatMap((provider) =>
    Object.entries(KNOWN_MODELS[provider] as unknown as Readonly<Record<string, KnownModelEntry>>).map(([id, entry]) =>
      Object.freeze({ provider, id, ...entry }),
    ),
  ),
);
const BY_KEY = new Map(ALL.map((model) => [`${model.provider}\u0000${model.id}`, model] as const));

/**
 * Looks up one Known Model. A leading `"<provider>/"` prefix on `id` is ignored.
 *
 * @param provider - Provider kind, e.g. `"openai"`. Unknown providers return `undefined`.
 * @param id - Model ID, optionally prefixed with `"<provider>/"`.
 * @returns The entry with `provider` and `id`, or `undefined` when pelen does not know the ID.
 * @example
 * ```ts
 * import { getKnownModel } from "@pelen/kit/ai";
 *
 * const info = getKnownModel("anthropic", "claude-sonnet-5-5");
 * if (info?.lifecycle !== "current") console.warn(`use ${info?.replacement}`);
 * ```
 */
export function getKnownModel(provider: string, id: string): KnownModel | undefined {
  const bare = id.startsWith(`${provider}/`) ? id.slice(provider.length + 1) : id;
  return BY_KEY.get(`${provider}\u0000${bare}`);
}

/**
 * Finds every provider table that lists `id` (OpenCode Go proxies OpenAI and Anthropic IDs).
 * A leading `"<known provider>/"` prefix is ignored.
 *
 * @param id - Model ID, optionally prefixed with a Known Model provider.
 * @returns Matching entries in provider order (`openai`, `anthropic`, `opencode-go`); empty when unknown.
 * @example
 * ```ts
 * import { findKnownModels } from "@pelen/kit/ai";
 *
 * const providers = findKnownModels("gpt-6-luna").map((model) => model.provider); // ["openai", "opencode-go"]
 * ```
 */
export function findKnownModels(id: string): readonly KnownModel[] {
  const slash = id.indexOf("/");
  const bare = slash > 0 && PROVIDERS.includes(id.slice(0, slash) as KnownModelProvider) ? id.slice(slash + 1) : id;
  return Object.freeze(ALL.filter((model) => model.id === bare));
}

/**
 * Checks whether `id` is a current Known Model ID for `provider` (no prefix stripping).
 *
 * @param provider - Provider kind.
 * @param id - Model ID to test.
 * @returns `true` when the ID is listed for `provider` with `lifecycle: "current"`; narrows `id`.
 * @example
 * ```ts
 * import { isCurrentModelId } from "@pelen/kit/ai";
 *
 * const ok = isCurrentModelId("openai", "gpt-6-luna"); // true
 * ```
 */
export function isCurrentModelId<P extends KnownModelProvider>(provider: P, id: string): id is CurrentModelId<P> {
  return BY_KEY.get(`${provider}\u0000${id}`)?.lifecycle === "current";
}

/**
 * Lists Known Models in table order, optionally filtered.
 *
 * @param filter - Optional filter.
 * @param filter.provider - Only this provider's table. Default: all providers.
 * @param filter.lifecycle - One lifecycle or a list of lifecycles. Default: every lifecycle.
 * @returns A frozen array of entries.
 * @example
 * ```ts
 * import { listKnownModels } from "@pelen/kit/ai";
 *
 * const current = listKnownModels({ provider: "anthropic", lifecycle: "current" }).map((model) => model.id);
 * ```
 */
export function listKnownModels(
  filter: { provider?: KnownModelProvider; lifecycle?: ModelLifecycle | readonly ModelLifecycle[] } = {},
): readonly KnownModel[] {
  const lifecycles = filter.lifecycle === undefined ? undefined : typeof filter.lifecycle === "string" ? [filter.lifecycle] : filter.lifecycle;
  return Object.freeze(
    ALL.filter((model) => (filter.provider === undefined || model.provider === filter.provider) && (lifecycles === undefined || lifecycles.includes(model.lifecycle))),
  );
}
```

Implementation notes:

1. **The `eslint-disable` line.** It is there for `@typescript-eslint/no-empty-object-type`. If `npx eslint src/ai/models.ts` reports the directive as unused, delete the comment.
2. **The `as unknown as Readonly<Record<…>>` cast.** It is needed because the interfaces have no index signature.
3. **`getKnownModel(...)` equality test.** It uses `toEqual`, so key order is irrelevant. Optional keys that an entry leaves out must stay absent (not `undefined`), and the object spread guarantees that.

`src/ai/types.ts`:
- Add `import type { ModelId } from "./models.js";` with the other imports at the top of the file.
- Redeclare `defaultModel` in the three sub-interfaces and retype `RequestOptions.model`, as below.

```ts
export interface OpenCodeGoConfig extends SharedProviderConfig {
  kind: "opencode-go";
  /** Model used when a request names none. Completes current OpenCode Go Known Model IDs; any string is accepted. */
  defaultModel: ModelId<"opencode-go">;
  // …existing fields unchanged
}
export interface OpenAIConfig extends SharedProviderConfig {
  kind: "openai";
  /** Model used when a request names none. Completes current OpenAI Known Model IDs; any string is accepted. */
  defaultModel: ModelId<"openai">;
  // …
}
export interface AnthropicConfig extends SharedProviderConfig {
  kind: "anthropic";
  /** Model used when a request names none. Completes current Anthropic Known Model IDs; any string is accepted. */
  defaultModel: ModelId<"anthropic">;
  // …
}
export interface RequestOptions {
  provider?: ProviderId;
  /** Model to request. Completes every current Known Model ID; any string (custom providers, fine-tunes) is accepted. */
  model?: ModelId;
  // …
}
```

`src/eval/server/scorers/llm-judge.ts`: add `import type { ModelId } from "../../../ai/models.js";` and change:

```ts
export interface JudgeRouteConfig {
  provider?: string;
  /** Judge model. Completes current Known Model IDs; any string is accepted. */
  model?: ModelId;
}
```

`src/ai/index.ts`, appended at the end:

```ts
export {
  KNOWN_MODELS,
  KNOWN_MODEL_PATTERNS,
  findKnownModels,
  getKnownModel,
  isCurrentModelId,
  listKnownModels,
} from "./models.js";
export type {
  AnthropicKnownModels,
  CurrentModelId,
  KnownModel,
  KnownModelEntry,
  KnownModelId,
  KnownModelProvider,
  KnownModelsTable,
  ModelId,
  ModelLifecycle,
  OpenAIKnownModels,
  OpenCodeGoKnownModels,
} from "./models.js";
```

- [ ] **Step 4: Run, expect pass**

```bash
npm run build && npx vitest run tests/ai/known-models.test.ts tests/ai/model-ids.test.ts
npx vitest run tests/public-api.test.ts -u
git diff tests/__snapshots__/public-api.test.ts.snap   # review: exactly +6 names (KNOWN_MODELS, KNOWN_MODEL_PATTERNS, findKnownModels, getKnownModel, isCurrentModelId, listKnownModels) in the root and ai snapshots, nothing else
npm run typecheck && npm run lint && npm test
```

Expected: all green. If the `.d.ts` assertion `CurrentModelId<P> | (string & {})` fails, emit has widened the type. In that case, make `ModelId` an explicit alias over an exported helper, as §2h risk 2 describes, rather than weakening the test.

- [ ] **Step 5: Commit**

```bash
git add src/ai/models.ts src/ai/types.ts src/ai/index.ts src/eval/server/scorers/llm-judge.ts tests/ai/known-models.test.ts tests/ai/model-ids.test.ts tests/__snapshots__/public-api.test.ts.snap
git commit -m "feat(ai): add Known Models table and typed ModelId completions (#85)

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 2: docs-sync core, corpus, config, CLI and stub gates

**Files:**
- Create:
  - `scripts/lib/docs-sync/`: `index.mjs`, `index.d.mts`, `errors.mjs`, `glob.mjs`, `fences.mjs`, `corpus.mjs`, `ignores.mjs`, `values.mjs`, `config.mjs`, `api-model.mjs` (stub), `baseline.json`
  - the stub gates `scripts/lib/docs-sync/gates/{snippets,model-ids,entry-points,claims,exports-documented,coverage,generated,site-live}.mjs`
  - `scripts/docs-check.mjs` and `scripts/docs-check.d.mts`
  - the test helper `tests/docs-sync/helpers.ts`
- Modify: `package.json` (`scripts`: add `"docs:check": "node scripts/docs-check.mjs"` after `"build:check-themes"`)
- Test: `tests/docs-sync/core.test.ts`, `tests/docs-sync/cli.test.ts`

**Depends on:** none
**Seat:** implementer-deep
**Glossary terms / seams preserved:**
- Terms: Docs Corpus, Docs Drift Gate, Docs Finding, Docs Baseline.
- **Corpus provider seam.** `CorpusProvider.load(ctx)` returns `CorpusDocument[]`. `documentedSymbols` is the hook #83 uses.
- **Generator seam.** Generators are listed in config.
- **Exports.** Entry Points are derived only from `package.json#exports`.
- **Off limits.** `scripts/lib/site-docs.mjs` is not touched.

- [ ] **Step 1: Write failing tests**

`tests/docs-sync/helpers.ts`:

```ts
import {
  componentsJson,
  createMemoryContext,
  markdown,
  runDocsCheck,
  source,
  type DocsFinding,
  type DocsSyncContext,
  type GateId,
  type MemoryContextOptions,
} from "../../scripts/lib/docs-sync/index.mjs";

export const FIXTURE_CORPUS = [
  markdown({ id: "docs", globs: ["docs/**/*.md"], snippets: true, documents: true, published: false }),
  componentsJson({ path: "docs/components.json" }),
  source({ id: "code", globs: ["src/**/*.{ts,tsx}"] }),
];

export function fixtureContext(
  files: Record<string, string>,
  overrides: Omit<MemoryContextOptions, "files"> = {},
): DocsSyncContext {
  return createMemoryContext({ ...overrides, files, config: { corpus: FIXTURE_CORPUS, ...overrides.config } });
}

export async function findingsOf(gate: GateId, ctx: DocsSyncContext): Promise<DocsFinding[]> {
  return [...(await runDocsCheck(ctx, { gates: [gate] })).findings];
}

export const pick = (f: DocsFinding) => ({
  gate: f.gate, severity: f.severity, code: f.code, file: f.file, line: f.line, column: f.column,
});

export const md = (lines: readonly string[]): string => `${lines.join("\n")}\n`;
````

`tests/docs-sync/core.test.ts`:

````ts
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  DocsConfigError,
  collectIgnores,
  computeFingerprint,
  countArrayLiteral,
  createMemoryContext,
  entryPointsFromExports,
  findSection,
  globToRegExp,
  matchesAnyGlob,
  pruneBaseline,
  runDocsCheck,
  scanFences,
  type DocsFinding,
} from "../../scripts/lib/docs-sync/index.mjs";
import { fixtureContext, md } from "./helpers.js";

const f = (o: Partial<DocsFinding> = {}): DocsFinding => ({
  gate: "model-ids", severity: "error", code: "MODEL_DEPRECATED", file: "a.md", line: 1, message: "m", fix: "x", ...o,
});

describe("globToRegExp", () => {
  it.each([
    ["site/**", "site/content/ai.md", true],
    ["site/**", "sites/x", false],
    ["scripts/lib/**", "scripts/lib/docs-sync/gates/snippets.mjs", true],
    ["scripts/build-*.mjs", "scripts/build-skills.mjs", true],
    ["scripts/build-*.mjs", "scripts/lib/build-x.mjs", false],
    ["tsconfig*.json", "tsconfig.build.json", true],
    ["demo/**/*.{ts,tsx}", "demo/server/settings.ts", true],
    ["demo/**/*.{ts,tsx}", "demo/app.tsx", true],
    ["demo/**/*.{ts,tsx}", "demo/app.js", false],
    ["skills/*/SKILL.md", "skills/pelen-ai/SKILL.md", true],
    ["skills/*/SKILL.md", "skills/a/b/SKILL.md", false],
    ["README.md", "README.md", true],
    ["docs/adr/**", "docs/adr/0014-x.md", true],
  ] as const)("%s ~ %s → %s", (glob, path, expected) => {
    expect(globToRegExp(glob).test(path)).toBe(expected);
  });
  it("matchesAnyGlob", () => {
    expect(matchesAnyGlob("tests/x.test.ts", ["src/**", "tests/**"])).toBe(true);
    expect(matchesAnyGlob("README.md", ["src/**"])).toBe(false);
  });
});

describe("scanFences", () => {
  it("finds fences at top level, in list items, in blockquotes, and nested longer fences", () => {
    const text = md([
      "# Title", "", "```ts continue", "const a = 1;", "```",
      "1. Step", "", "   ~~~tsx", "   <div />", "   ~~~",
      "> ```js", "> let b;", "> ```",
      "````md", "```ts", "````",
    ]);
    expect(scanFences(text)).toEqual([
      { info: "ts continue", fenceLine: 3, line: 4, endLine: 5, indent: 0, code: "const a = 1;\n" },
      { info: "tsx", fenceLine: 8, line: 9, endLine: 10, indent: 3, code: "<div />\n" },
      { info: "js", fenceLine: 11, line: 12, endLine: 13, indent: 2, code: "let b;\n" },
      { info: "md", fenceLine: 14, line: 15, endLine: 16, indent: 0, code: "```ts\n" },
    ]);
  });
});

describe("corpus providers", () => {
  it("exposes markdown snippets with 1-based doc lines", async () => {
    const ctx = fixtureContext({ "docs/a.md": md(["# A", "", "```tsx no-check: demo", "<A />", "```"]) });
    const [doc] = await ctx.corpus();
    expect(doc).toMatchObject({ path: "docs/a.md", kind: "markdown", providerId: "docs", flags: { snippets: true, documents: true, published: false } });
    expect(doc!.snippets()).toEqual([
      { docPath: "docs/a.md", lang: "tsx", info: "tsx no-check: demo", code: "<A />\n", line: 4, fenceLine: 3, indent: 0, standalone: false },
    ]);
  });

  it("rejects a fence opened on a list-marker line (scanner and marked disagree)", async () => {
    const ctx = fixtureContext({ "docs/bad.md": md(["- ```ts", "  const x = 1;", "  ```"]) });
    await expect(ctx.corpus()).rejects.toThrow(DocsConfigError);
    await expect(fixtureContext({ "docs/bad.md": md(["- ```ts", "  const x = 1;", "  ```"]) }).corpus()).rejects.toThrow(/docs\/bad\.md/);
  });

  it("exposes each components.json usage as a standalone tsx snippet at its \"usage\" line", async () => {
    const json = JSON.stringify([{ slug: "a", usage: "<A />" }, { slug: "b", usage: "<B />\n" }], null, 2);
    const ctx = fixtureContext({ "docs/components.json": json });
    const [doc] = await ctx.corpus();
    expect(doc!.kind).toBe("components-json");
    expect(doc!.snippets().map((s) => [s.label, s.line, s.code, s.standalone])).toEqual([
      ["a", 4, "<A />\n", true],
      ["b", 8, "<B />\n", true],
    ]);
  });
});

describe("collectIgnores", () => {
  const text = md([
    "<!-- docs-check-ignore model-ids: historical example -->", "Use gpt-4o.", "Still ignored.", "",
    "Not ignored.", "<!-- docs-check-ignore model-ids -->", "x",
    "<!-- docs-check-ignore model-ids: fence -->", "```ts", "const m = 1;", "", "```",
    "// docs-check-ignore claims: code form", "13 Entry Points", "14 Entry Points",
  ]);
  const doc = { path: "docs/a.md", kind: "markdown" as const, text };
  it("ignores the next block for HTML markers and reports missing reasons", () => {
    const r = collectIgnores(doc, "model-ids");
    expect([...r.ignored].sort((a, b) => a - b)).toEqual([1, 2, 3, 6, 8, 9, 10, 11, 12]);
    expect(r.findings).toEqual([
      expect.objectContaining({ gate: "model-ids", severity: "error", code: "IGNORE_WITHOUT_REASON", file: "docs/a.md", line: 6 }),
    ]);
  });
  it("ignores only the next non-blank line for code markers and only for the named gate", () => {
    expect([...collectIgnores(doc, "claims").ignored].sort((a, b) => a - b)).toEqual([13, 14]);
    expect(collectIgnores(doc, "entry-points").ignored.size).toBe(0);
  });
});

describe("findSection", () => {
  const text = md(["# T", "## Entry Points", "a", "```md", "## not a heading", "```", "### Sub", "b", "## Next", "c"]);
  it("runs to the next heading of the same or higher level, ignoring fenced headings", () => {
    expect(findSection(text, "## Entry Points")).toEqual({
      startLine: 2, endLine: 8, text: "## Entry Points\na\n```md\n## not a heading\n```\n### Sub\nb",
    });
    expect(findSection(text, "### Sub")).toEqual({ startLine: 7, endLine: 8, text: "### Sub\nb" });
    expect(findSection(text, "## Missing")).toBeUndefined();
  });
});

describe("values", () => {
  it("derives Entry Points from package.json#exports only", () => {
    const pkg = JSON.parse(readFileSync("package.json", "utf8")) as { exports: Record<string, unknown> };
    const eps = entryPointsFromExports(pkg.exports);
    expect(eps.ts).toHaveLength(13);
    expect(eps.css.map((e) => e.specifier)).toEqual([
      "@pelen/kit/themes/themes.css", "@pelen/kit/themes/tailwind.css", "@pelen/kit/ui/tailwind.css",
    ]);
    expect(eps.ts[0]).toEqual({ key: ".", specifier: "@pelen/kit", types: "./dist/index.d.ts", import: "./dist/index.js" });
    const withTesting = entryPointsFromExports({ ...pkg.exports, "./testing": { types: "./dist/testing/index.d.ts", import: "./dist/testing/index.js" } });
    expect(withTesting.ts.map((e) => e.specifier)).toContain("@pelen/kit/testing");
  });
  it("counts array literal elements and refuses spreads", () => {
    expect(countArrayLiteral('export const X: readonly string[] = ["a", "b", "c"];', "x.ts", "X")).toBe(3);
    expect(countArrayLiteral('export const X = ["a", "b"] as const;', "x.ts", "X")).toBe(2);
    expect(() => countArrayLiteral("export const X = [...A, 1];", "x.ts", "X")).toThrow(DocsConfigError);
    expect(() => countArrayLiteral("export const Y = [];", "x.ts", "X")).toThrow(/X/);
  });
});

describe("report helpers", () => {
  it("fingerprints errors and warnings by gate|code|file|message, ignoring lines and notices", () => {
    const a = computeFingerprint([f({ line: 1 }), f({ severity: "notice", code: "N", line: 3 })]);
    expect(a).toMatch(/^[0-9a-f]{64}$/);
    expect(computeFingerprint([f({ line: 99, column: 4 })])).toBe(a);
    expect(computeFingerprint([f({ message: "other" })])).not.toBe(a);
  });
  it("prunes only BASELINE_STALE subjects", () => {
    const baseline = { version: 1 as const, "exports-documented": { "@pelen/kit/ai": ["a", "b"], "@pelen/kit/x": ["c"] }, "ui-components": ["Z", "Y"] };
    const { baseline: next, removed } = pruneBaseline(baseline, [
      f({ code: "BASELINE_STALE", subject: "exports-documented:@pelen/kit/ai:a" }),
      f({ code: "BASELINE_STALE", subject: "exports-documented:@pelen/kit/x:c" }),
      f({ code: "BASELINE_STALE", subject: "ui-components::Z" }),
      f({ code: "EXPORT_UNDOCUMENTED", subject: "exports-documented:@pelen/kit/ai:b" }),
    ]);
    expect(next).toEqual({ version: 1, "exports-documented": { "@pelen/kit/ai": ["b"] }, "ui-components": ["Y"] });
    expect(removed.sort()).toEqual(["exports-documented:@pelen/kit/ai:a", "exports-documented:@pelen/kit/x:c", "ui-components::Z"]);
  });
  it("rejects unknown gates and missing fixture imports with DocsConfigError", async () => {
    const ctx = createMemoryContext({ files: {} });
    await expect(runDocsCheck(ctx, { gates: ["nope" as never] })).rejects.toThrow(/unknown gate "nope"/);
    await expect(ctx.importDist("themes")).rejects.toThrow(DocsConfigError);
    expect(ctx.baseline()).toEqual({ version: 1, "exports-documented": {}, "ui-components": [] });
  });
});
````

`tests/docs-sync/cli.test.ts`:

```ts
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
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
      const ctx = createMemoryContext({ files, ...(opts.now ? { now: opts.now } : {}) });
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
});
```

- [ ] **Step 2: Run, expect failure**

```bash
npx vitest run tests/docs-sync/core.test.ts tests/docs-sync/cli.test.ts
```

Expected failure: `Failed to load url ../../scripts/lib/docs-sync/index.mjs`.

- [ ] **Step 3: Implement**

**`scripts/lib/docs-sync/index.d.mts`** is the complete contract. Write it verbatim, with TSDoc on each export. Later tasks implement against it and never edit it.

```ts
import type ts from "typescript";

/** Identifier of one Docs Drift Gate. */
export type GateId = "snippets" | "model-ids" | "entry-points" | "claims" | "exports-documented" | "coverage" | "generated" | "site-live";
export type Severity = "error" | "warning" | "notice";

/** One gate result. `fix` is always a concrete instruction. */
export interface DocsFinding {
  gate: GateId;
  severity: Severity;
  /** e.g. "MODEL_DEPRECATED", "TS2345". */
  code: string;
  /** Repo-relative POSIX path. */
  file: string;
  /** 1-based. */
  line?: number;
  /** 1-based. */
  column?: number;
  message: string;
  fix: string;
  /** Stable machine key: baseline entry ("exports-documented:<specifier>:<name>", "ui-components::<Name>") or aggregation key (Entry Point specifier). */
  subject?: string;
}

/** A fenced code block (or components.json usage) as a corpus provider exposes it. */
export interface Snippet {
  readonly docPath: string;
  /** First word of the info string (components.json usage: "tsx"). */
  readonly lang: string;
  /** Full trimmed info string. */
  readonly info: string;
  /** Body with the fence indentation removed; ends with "\n" unless empty. */
  readonly code: string;
  /** 1-based doc line of the first body line (components.json: the "usage" key line). */
  readonly line: number;
  /** 1-based doc line of the opening fence (components.json: same as line). */
  readonly fenceLine: number;
  /** Columns removed from each body line (indentation plus blockquote prefix). */
  readonly indent: number;
  /** components.json slug. */
  readonly label?: string;
  /** true for components.json usage: directives are not parsed and it is always its own module. */
  readonly standalone: boolean;
}

/** One fenced block found by the line scanner. */
export interface FenceBlock { info: string; fenceLine: number; line: number; endLine: number; indent: number; code: string; }

export type Published = false | "site" | "npm" | "npm+site";
export interface CorpusDocument {
  path: string;
  providerId: string;
  kind: "markdown" | "components-json" | "source" | "generated";
  text: string;
  flags: { snippets: boolean; documents: boolean; published: Published };
  /** [] when flags.snippets is false. */
  snippets(): readonly Snippet[];
  /** Generated providers (#83) may assert documented names directly. */
  documentedSymbols?: ReadonlySet<string>;
}
export interface CorpusProvider { id: string; load(ctx: DocsSyncContext): Promise<CorpusDocument[]>; }

export interface FsView {
  read(path: string): string;
  exists(path: string): boolean;
  /** Repo-relative POSIX paths matching any glob, sorted. */
  glob(patterns: readonly string[]): string[];
  write(path: string, text: string): void;
}
export interface ExecResult { code: number; stdout: string; stderr: string; }

export interface EntryPointInfo { key: string; specifier: string; types?: string; import?: string; }
export interface EntryPoints { ts: readonly EntryPointInfo[]; css: readonly EntryPointInfo[]; }

export interface PublicExport { specifier: string; name: string; kind: "value" | "type"; file: string; line?: number; }
export interface ApiModel {
  /** Every public export, deduplicated by declaration (the root Entry Point is processed last). */
  exports(): Promise<readonly PublicExport[]>;
  /** String-literal values of `property` across the members of union `typeName` exported by `specifier`. */
  unionLiterals(specifier: string, typeName: string, property: string): Promise<readonly string[]>;
}

export interface DocsBaseline { version: 1; "exports-documented": Record<string, string[]>; "ui-components": string[]; }

export interface KnownModelLike {
  provider: string; id: string; lifecycle: "current" | "deprecated" | "retired";
  family?: string; replacement?: string; retiresOn?: string;
}
export interface KnownModelsRegistry {
  patterns: readonly RegExp[];
  find(id: string): readonly KnownModelLike[];
  list(): readonly KnownModelLike[];
}

export interface EntryPointSite { file: string; heading: string; require: readonly ("ts" | "css")[]; }
export interface ClaimConfig {
  id: string;
  /** Global RegExp with exactly one numeric capture group. */
  pattern: RegExp;
  mode: "exact" | "atLeast";
  required: boolean;
  /** What the derived value counts, e.g. "TypeScript Entry Points in package.json#exports". */
  describe: string;
  value(ctx: DocsSyncContext): Promise<number>;
}
export interface CoverageTarget {
  file: string;
  /** Heading line, e.g. "### Chat Event". */
  section?: string;
  /** Restrict the search to the first line containing this text. */
  line?: string;
}
export interface CoverageRule {
  id: string;
  /** Human noun for messages, e.g. "Chat Event". */
  label: string;
  /** quoted: item wrapped in ` " or '; token: item bounded by non-[\w-]. */
  match: "quoted" | "token";
  /** Check only the first and last item (e.g. --chart-0 … --chart-7). */
  range?: boolean;
  items(ctx: DocsSyncContext): Promise<readonly string[]>;
  targets: readonly CoverageTarget[];
}
export type GeneratorConfig =
  | { id: string; kind: "exec"; command: readonly string[]; file: string; fix: string }
  | { id: string; kind: "deterministic"; outDir: string; generate(ctx: DocsSyncContext): Promise<ReadonlyMap<string, string>> };

export interface DocsSyncConfig {
  corpus: readonly CorpusProvider[];
  baselinePath: string;
  modelIds: { exclude: readonly string[]; tablePath: string; registry(ctx: DocsSyncContext): Promise<KnownModelsRegistry> };
  entryPointSites: readonly EntryPointSite[];
  claims: readonly ClaimConfig[];
  exports: { enforceTypes: boolean };
  coverage: readonly CoverageRule[];
  uiComponents: { specifier: string; componentsJson: string; skill: string };
  generators: readonly GeneratorConfig[];
  siteLive: { baseUrl: string; files: readonly string[]; retryDelayMs: number; generator: string };
}

export interface DocsSyncContext {
  repoRoot: string;
  now: Date;
  fs: FsView;
  packageJson: { name?: string; exports: Record<string, unknown> };
  config: DocsSyncConfig;
  corpus(): Promise<readonly CorpusDocument[]>;
  api(): Promise<ApiModel>;
  baseline(): DocsBaseline;
  /** Imports a built Entry Point module ("ai", "themes", "skills", "." …). */
  importDist(subpath: string): Promise<Record<string, unknown>>;
  /** Per-context memo (Programs, generated artifacts). */
  cache<T>(key: string, factory: () => T): T;
  fetch?: typeof fetch;
  exec?: (cmd: readonly string[]) => Promise<ExecResult>;
  sleep(ms: number): Promise<void>;
}

export interface Gate { id: GateId; defaultOn: boolean; run(ctx: DocsSyncContext): Promise<DocsFinding[]>; }
export interface GateStats { id: GateId; ms: number; errors: number; warnings: number; notices: number; }
export interface DocsCheckReport {
  version: 1;
  ok: boolean;
  startedAt: string;
  summary: { errors: number; warnings: number; notices: number };
  gates: GateStats[];
  /** Sorted by file, line, column, gate order, code, message. */
  findings: DocsFinding[];
  /** sha256 of sorted unique `gate|code|file|message` over errors and warnings. */
  fingerprint: string;
}

export interface FenceInfo {
  lang: string;
  checked: boolean;
  continue: boolean;
  noCheck?: string;
  problems: { code: "FENCE_NO_CHECK_REASON" | "FENCE_UNKNOWN_ATTR"; message: string }[];
}
export interface SnippetSegment { snippet: Snippet; startLine: number; lineCount: number; }
export interface SnippetChain {
  docPath: string;
  lang: "ts" | "tsx" | "js" | "jsx";
  /** Repo-relative virtual file name under .docs-check/. */
  fileName: string;
  segments: SnippetSegment[];
  source: string;
}
export interface DocsProgram {
  program: ts.Program;
  chains: readonly SnippetChain[];
  directiveFindings: readonly DocsFinding[];
  /** specifier → absolute .d.ts path. */
  entryTypes: ReadonlyMap<string, string>;
}

export interface RepoContextOptions {
  now?: Date;
  config?: DocsSyncConfig;
  fetch?: typeof fetch;
  exec?: (cmd: readonly string[]) => Promise<ExecResult>;
  sleep?: (ms: number) => Promise<void>;
}
export interface MemoryContextOptions {
  files: Record<string, string>;
  packageJson?: { name?: string; exports: Record<string, unknown> };
  config?: Partial<DocsSyncConfig>;
  now?: Date;
  /** Default process.cwd(): TS lib/@types/solid-js resolve from its node_modules. */
  repoRoot?: string;
  api?: ApiModel;
  imports?: Record<string, Record<string, unknown>>;
  fetch?: typeof fetch;
  exec?: (cmd: readonly string[]) => Promise<ExecResult>;
  sleep?: (ms: number) => Promise<void>;
}

export declare class DocsConfigError extends Error {}
export declare const GATE_IDS: readonly GateId[];
export declare const GATES: readonly Gate[];
export declare const DOCS_SYNC_CONFIG: DocsSyncConfig;

export function runDocsCheck(ctx: DocsSyncContext, opts?: { gates?: readonly GateId[]; registry?: readonly Gate[] }): Promise<DocsCheckReport>;
export function createReport(gates: readonly GateStats[], findings: readonly DocsFinding[], startedAt: string): DocsCheckReport;
export function createRepoContext(repoRoot: string, opts?: RepoContextOptions): DocsSyncContext;
export function createMemoryContext(opts: MemoryContextOptions): DocsSyncContext;
export function sortFindings(findings: readonly DocsFinding[]): DocsFinding[];
export function computeFingerprint(findings: readonly DocsFinding[]): string;
export function formatText(report: DocsCheckReport, opts?: { verbose?: boolean }): string;
export function formatGithub(report: DocsCheckReport): string;
export function pruneBaseline(baseline: DocsBaseline, findings: readonly DocsFinding[]): { baseline: DocsBaseline; removed: string[] };
export function globToRegExp(glob: string): RegExp;
export function matchesAnyGlob(path: string, globs: readonly string[]): boolean;
export function scanFences(text: string): FenceBlock[];
export function findSection(text: string, heading: string): { startLine: number; endLine: number; text: string } | undefined;
export function collectIgnores(doc: Pick<CorpusDocument, "path" | "kind" | "text">, gate: GateId): { ignored: ReadonlySet<number>; findings: DocsFinding[] };
export function entryPointsFromExports(exports: Record<string, unknown>, packageName?: string): EntryPoints;
export function countArrayLiteral(text: string, fileName: string, name: string): number;
export function markdown(o: { id: string; globs: readonly string[]; snippets?: boolean; documents?: boolean; published?: Published }): CorpusProvider;
export function componentsJson(o: { path: string; published?: Published }): CorpusProvider;
export function source(o: { id: string; globs: readonly string[] }): CorpusProvider;
export function parseFenceInfo(info: string): FenceInfo;
export function buildSnippetChains(docs: readonly CorpusDocument[]): { chains: SnippetChain[]; findings: DocsFinding[] };
export function getDocsProgram(ctx: DocsSyncContext): Promise<DocsProgram>;
export function createApiModel(ctx: DocsSyncContext): ApiModel;
```

**`errors.mjs`:**

```js
// @ts-check
/** Usage or configuration failure: the CLI exits 2. */
export class DocsConfigError extends Error {
  /** @param {string} message */
  constructor(message) { super(message); this.name = "DocsConfigError"; }
}
```

**`glob.mjs`** exports `globToRegExp`, `matchesAnyGlob`, `staticPrefix` and `walkFiles`.

```js
// @ts-check
import { readdirSync } from "node:fs";
import { join } from "node:path";

/** @param {string} glob @returns {RegExp} */
export function globToRegExp(glob) {
  let re = "";
  let depth = 0;
  for (let i = 0; i < glob.length; i++) {
    const ch = glob[i];
    if (ch === "*") {
      if (glob[i + 1] === "*") {
        const atStart = i === 0 || glob[i - 1] === "/";
        if (atStart && glob[i + 2] === "/") { re += "(?:[^/]+/)*"; i += 2; continue; }
        re += ".*"; i += 1; continue;
      }
      re += "[^/]*";
    } else if (ch === "?") re += "[^/]";
    else if (ch === "{") { depth++; re += "(?:"; }
    else if (ch === "}" && depth > 0) { depth--; re += ")"; }
    else if (ch === "," && depth > 0) re += "|";
    else re += ch.replace(/[\\^$.*+?()[\]{}|/]/g, "\\$&");
  }
  return new RegExp(`^${re}$`);
}
/** @param {string} path @param {readonly string[]} globs */
export const matchesAnyGlob = (path, globs) => globs.some((g) => globToRegExp(g).test(path));
/** Directory part before the first wildcard segment ("" for root). @param {string} glob */
export function staticPrefix(glob) {
  const segs = glob.split("/");
  const out = [];
  for (const s of segs.slice(0, -1)) { if (/[*?{]/.test(s)) break; out.push(s); }
  return out.join("/");
}
const SKIP = new Set(["node_modules", ".git", "dist", "coverage", ".docs-check", "site/dist", "site/generated", "demo/node_modules", "demo/dist"]);
/** Repo-relative POSIX files under `dir`. @param {string} root @param {string} dir @returns {string[]} */
export function walkFiles(root, dir) {
  /** @type {string[]} */ const out = [];
  /** @param {string} rel */
  const walk = (rel) => {
    let entries;
    try { entries = readdirSync(join(root, rel), { withFileTypes: true }); } catch { return; }
    for (const e of entries) {
      const child = rel ? `${rel}/${e.name}` : e.name;
      if (SKIP.has(child) || SKIP.has(e.name)) continue;
      if (e.isDirectory()) walk(child); else if (e.isFile()) out.push(child);
    }
  };
  walk(dir);
  return out;
}
```

A pattern with no wildcard checks `exists`. Otherwise it walks from `staticPrefix` and filters with the RegExp. The result is the union, deduplicated and sorted.

**`fences.mjs` (T2 part).** `scanFences` and `countMarkedFences` are below. It also exports stubs:
- `parseFenceInfo`
- `buildSnippetChains`
- `CHECKED_LANGS = new Set(["ts", "tsx", "js", "jsx"])`

Each stub throws `new DocsConfigError("snippet chains are implemented in T3")`.

```js
// @ts-check
import { marked } from "marked";

const OPEN = /^( *)(`{3,}|~{3,})(.*)$/;
/** @param {string} line */
function stripQuote(line) {
  const m = /^((?: {0,3}> ?)*)/.exec(line);
  const prefix = m ? m[1] : "";
  return { rest: line.slice(prefix.length), prefixLen: prefix.length };
}
/** @param {string} text @returns {import("./index.d.mts").FenceBlock[]} */
export function scanFences(text) {
  const lines = text.split(/\r?\n/);
  /** @type {import("./index.d.mts").FenceBlock[]} */ const blocks = [];
  /** @type {{ start: number; indent: number; quote: number; char: string; len: number; info: string; body: string[] } | null} */
  let open = null;
  /** @param {NonNullable<typeof open>} o @param {number} endIdx */
  const finish = (o, endIdx) => ({
    info: o.info, fenceLine: o.start + 1, line: o.start + 2, endLine: endIdx + 1,
    indent: o.indent + o.quote, code: o.body.length ? `${o.body.join("\n")}\n` : "",
  });
  for (let i = 0; i < lines.length; i++) {
    const { rest, prefixLen } = stripQuote(lines[i] ?? "");
    if (!open) {
      const m = OPEN.exec(rest);
      if (!m) continue;
      const [, ws = "", fence = "", infoRaw = ""] = m;
      if (fence[0] === "`" && infoRaw.includes("`")) continue;
      open = { start: i, indent: ws.length, quote: prefixLen, char: fence[0] ?? "`", len: fence.length, info: infoRaw.trim(), body: [] };
      continue;
    }
    const close = /^ *(`{3,}|~{3,})\s*$/.exec(rest);
    if (close && close[1]?.[0] === open.char && (close[1]?.length ?? 0) >= open.len) { blocks.push(finish(open, i)); open = null; continue; }
    open.body.push(rest.replace(new RegExp(`^ {0,${open.indent}}`), ""));
  }
  if (open) blocks.push(finish(open, lines.length - 1));
  return blocks;
}

/** marked's view of the same fences, `${info}\0${text}` per fenced code token in document order. @param {string} text */
export function markedFenceKeys(text) {
  /** @type {string[]} */ const keys = [];
  /** @param {any[] | undefined} tokens */
  const walk = (tokens) => {
    for (const t of tokens ?? []) {
      if (t.type === "code" && t.codeBlockStyle !== "indented") keys.push(`${(t.lang ?? "").trim()}\u0000${t.text}`);
      walk(t.tokens);
      if (t.type === "list") for (const item of t.items) walk(item.tokens);
    }
  };
  walk(marked.lexer(text));
  return keys;
}
```

The text of a trailing empty last line equals `lines.length - 1` because `split` leaves a final `""` behind a trailing newline. An unterminated fence therefore closes on that line.

**`corpus.mjs`** implements `markdown`, `componentsJson`, `source` and `findSection` as specified.
- **`markdown` provider.** When `snippets` is true, it compares `scanFences(text).map(b => `${b.info}\0${b.code.replace(/\n$/, "")}`)` with `markedFenceKeys(text)`. At the first mismatch it throws `DocsConfigError(`${path}: fence parsing mismatch at block ${i + 1} (line ${blocks[i]?.fenceLine ?? "EOF"}): put each fence on its own line (not on a list-marker line) and close every fence.`)`.
- **Snippets.** Each snippet is a frozen object: `{ docPath, lang: info.split(/\s+/)[0] ?? "", info, code, line, fenceLine, indent, standalone: false }`.
- **Corpus document.** `{ path, providerId: id, kind: "markdown", text, flags: { snippets, documents, published }, snippets: () => (snippets ? list : []) }`.
- **Defaults:** `snippets = true`, `documents = true`, `published = false`.
- **`componentsJson({ path, published = "site" })`.** Its provider id is `"components"`. If the file is missing, it returns `[]`.
  - `usageLines` holds the 1-based lines matching `/^\s*"usage"\s*:/`.
  - Entries with a string `usage` must match `usageLines` in count; otherwise it throws `DocsConfigError(`${path}: expected one "usage" key per entry …`)`.
  - Snippet: `{ docPath, lang: "tsx", info: "tsx", code: usage ending in "\n", line, fenceLine: line, indent: 0, label: slug, standalone: true }`.
  - Document: `{ kind: "components-json", flags: { snippets: true, documents: true, published } }`.
- **`source({ id, globs })`.** `kind: "source"`, `flags: { snippets: false, documents: false, published: false }`, `snippets: () => []`.
- **`findSection(text, heading)`.**
  - `level` is the number of leading `#`. If there is none, throw `DocsConfigError`.
  - Lines inside `scanFences` ranges (from `fenceLine` through `endLine`) are skipped.
  - Each heading match is `/^(#{1,6})\s+(.*?)\s*#*\s*$/`. The start is the first heading whose `${m[1]} ${m[2]}` equals `heading`.
  - The section ends before the next heading with level ≤ `level`.
  - It returns `{ startLine, endLine, text }`, the 1-based inclusive range and its joined lines, or `undefined`.

**`ignores.mjs`** has the same semantics as the tests. HTML markers apply to the next block: the next fence through its closing line, or the contiguous non-blank lines. Code markers (`//` or `#`) apply to the next non-blank line only. The marker line itself is always ignored for that gate. A missing reason produces `IGNORE_WITHOUT_REASON` and the marker is not applied.

```js
const HTML_IGNORE = /<!--\s*docs-check-ignore\s+([\w-]+)\s*(?::\s*(.*?))?\s*-->/;
const CODE_IGNORE = /^\s*(?:\/\/|#)\s*docs-check-ignore\s+([\w-]+)\s*(?::\s*(.*?))?\s*$/;
// finding: { gate, severity: "error", code: "IGNORE_WITHOUT_REASON", file, line, message: `docs-check-ignore ${gate} has no reason.`,
//            fix: `write the reason after a colon: docs-check-ignore ${gate}: <why this occurrence is intentional>` }
```

**`values.mjs`:**
- `entryPointsFromExports(exports, packageName = "@pelen/kit")`. Rules:
  - Skip `./package.json`.
  - The specifier is the package name for `.`, else `${packageName}/${key.slice(2)}`.
  - A **ts** Entry Point is an object value with a string `types`; it records `types` and `import` when present.
  - A **css** subpath is a key ending in `.css`.
  - Both lists keep `package.json` order.
- `countArrayLiteral(text, fileName, name)`. It parses with `ts.createSourceFile(fileName, text, ts.ScriptTarget.ES2023, true, fileName.endsWith("x") ? ts.ScriptKind.TSX : ts.ScriptKind.TS)` and finds the `VariableDeclaration` named `name`.
  - It unwraps `AsExpression`, `SatisfiesExpression` and `ParenthesizedExpression`, then requires an `ArrayLiteralExpression`.
  - A `SpreadElement` throws `DocsConfigError(`${fileName}: ${name} uses a spread; count it explicitly`)`. A missing declaration throws `DocsConfigError(`${fileName}: no array literal ${name}`)`.
  - It returns `elements.length`.

**`config.mjs`** holds the full default `DOCS_SYNC_CONFIG`. It is data plus lazy value functions, and later tasks do not edit it.

```js
// @ts-check
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { componentsJson, markdown, source } from "./corpus.mjs";
import { countArrayLiteral, entryPointsFromExports } from "./values.mjs";

/** @typedef {import("./index.d.mts").DocsSyncContext} Ctx */
/** @param {Ctx} ctx */
const themes = async (ctx) => /** @type {Record<string, readonly string[]>} */ (/** @type {unknown} */ (await ctx.importDist("themes")));
const THEME_TARGETS = [{ file: "skills/pelen-themes/SKILL.md" }, { file: "site/content/themes.md" }];

/** @type {import("./index.d.mts").DocsSyncConfig} */
export const DOCS_SYNC_CONFIG = Object.freeze({
  corpus: [
    markdown({ id: "site", globs: ["site/content/*.md"], snippets: true, documents: true, published: "site" }),
    componentsJson({ path: "site/content/components.json" }),
    markdown({ id: "skills", globs: ["skills/*/SKILL.md"], snippets: true, documents: true, published: "npm+site" }),
    markdown({ id: "readme", globs: ["README.md"], snippets: true, documents: true, published: "npm" }),
    markdown({ id: "glossary", globs: ["GLOSSARY.md"], snippets: false, documents: true, published: false }),
    markdown({ id: "agents", globs: ["AGENTS.md"], snippets: false, documents: false, published: false }),
    source({ id: "code-strings", globs: ["src/ui/**/*.tsx", "demo/**/*.{ts,tsx}"] }),
  ],
  baselinePath: "scripts/lib/docs-sync/baseline.json",
  modelIds: {
    exclude: ["src/ai/models.ts", "src/ai/usage/pricing.ts", "docs/adr/**", "tests/**"],
    tablePath: "src/ai/models.ts",
    async registry(ctx) {
      const ai = /** @type {any} */ (await ctx.importDist("ai"));
      return { patterns: Object.values(/** @type {Record<string, RegExp[]>} */ (ai.KNOWN_MODEL_PATTERNS)).flat(), find: ai.findKnownModels, list: () => ai.listKnownModels() };
    },
  },
  entryPointSites: [
    { file: "README.md", heading: "## Entry Points", require: ["ts", "css"] },
    { file: "site/content/index.md", heading: "## Entry Points", require: ["ts"] },
    { file: "skills/pelen/SKILL.md", heading: "## Core API", require: ["ts"] },
    { file: "skills/pelen/SKILL.md", heading: "## Composition rules", require: ["ts"] },
    { file: "GLOSSARY.md", heading: "### Entry Point", require: ["ts"] },
    { file: "AGENTS.md", heading: "## Core Architectural Rules", require: ["ts"] },
  ],
  claims: [
    { id: "ts-entry-points", pattern: /\b(\d+) (?:TypeScript\/ESM )?Entry Points\b/g, mode: "exact", required: true,
      describe: "the number of TypeScript Entry Points in package.json#exports (keys with a `types` condition)",
      value: async (ctx) => entryPointsFromExports(ctx.packageJson.exports).ts.length },
    { id: "css-subpaths", pattern: /\bplus (\d+) CSS subpaths\b/g, mode: "exact", required: true,
      describe: "the number of CSS subpaths in package.json#exports",
      value: async (ctx) => entryPointsFromExports(ctx.packageJson.exports).css.length },
    { id: "themes", pattern: /\b(\d+) (?:built-in )?themes\b/gi, mode: "exact", required: true,
      describe: "THEME_IDS.length in @pelen/kit/themes", value: async (ctx) => (await themes(ctx)).THEME_IDS?.length ?? 0 },
    { id: "icons", pattern: /\b(\d+) (?:built-in |geometric )?icons\b/gi, mode: "exact", required: true,
      describe: "the number of ICON_CATALOG entries in src/ui/icons/catalog.tsx",
      value: async (ctx) => countArrayLiteral(ctx.fs.read("src/ui/icons/catalog.tsx"), "src/ui/icons/catalog.tsx", "ICON_CATALOG") },
    { id: "chat-events", pattern: /\b(\d+) (?:typed )?Chat Events\b/g, mode: "exact", required: false,
      describe: "the number of ChatEvent union members in @pelen/kit/chat",
      value: async (ctx) => (await (await ctx.api()).unionLiterals("@pelen/kit/chat", "ChatEvent", "type")).length },
    { id: "ui-components", pattern: /\b(\d+)\+ (?:UI |accessible )?components\b/gi, mode: "atLeast", required: true,
      describe: "the number of site/content/components.json entries",
      value: async (ctx) => /** @type {unknown[]} */ (JSON.parse(ctx.fs.read("site/content/components.json"))).length },
  ],
  exports: { enforceTypes: false },
  coverage: [
    { id: "chat-events", label: "Chat Event", match: "quoted",
      items: async (ctx) => (await ctx.api()).unionLiterals("@pelen/kit/chat", "ChatEvent", "type"),
      targets: [{ file: "skills/pelen-chat/SKILL.md" }, { file: "site/content/chat.md" }, { file: "GLOSSARY.md", section: "### Chat Event" }] },
    { id: "theme-ids", label: "Theme", match: "quoted", items: async (ctx) => (await themes(ctx)).THEME_IDS ?? [],
      targets: [...THEME_TARGETS, { file: "README.md", line: "@pelen/kit/themes/themes.css" }, { file: "GLOSSARY.md" }] },
    { id: "semantic-tokens", label: "Semantic Token", match: "token",
      items: async (ctx) => ((await themes(ctx)).SEMANTIC_TOKENS ?? []).map((t) => `--${t}`), targets: THEME_TARGETS },
    { id: "syntax-tokens", label: "Syntax Token", match: "token",
      items: async (ctx) => ((await themes(ctx)).SYNTAX_TOKENS ?? []).map((t) => `--syn-${t}`), targets: THEME_TARGETS },
    { id: "chart-tokens", label: "Chart token", match: "token", range: true,
      items: async (ctx) => ((await themes(ctx)).CHART_TOKENS ?? []).map((t) => `--${t}`), targets: THEME_TARGETS },
  ],
  uiComponents: { specifier: "@pelen/kit/ui", componentsJson: "site/content/components.json", skill: "skills/pelen-ui/SKILL.md" },
  generators: [
    { id: "skills-bundle", kind: "exec", command: ["node", "scripts/build-skills.mjs", "--check"], file: "src/skills/data.ts",
      fix: "run `npm run skills:write` and commit src/skills/data.ts" },
    { id: "themes-css", kind: "exec", command: ["node", "scripts/build-themes.mjs", "--check"], file: "dist/themes/themes.css",
      fix: "run `npm run build` (theme CSS is rendered from src/themes)" },
    { id: "site-artifacts", kind: "deterministic", outDir: "site/generated",
      async generate(ctx) {
        const mod = await import(pathToFileURL(resolve(ctx.repoRoot, "scripts/extract-api.mjs")).href);
        const skills = /** @type {any} */ (await ctx.importDist("skills")).PELEN_SKILLS;
        return mod.generateSiteArtifacts({ baseUrl: mod.DEFAULT_SITE_URL, loadSkills: async () => skills });
      } },
  ],
  siteLive: { baseUrl: "https://pelen.dev/", files: ["llms.txt", "llms-full.txt"], retryDelayMs: 30_000, generator: "site-artifacts" },
});
```

Verify while implementing that `dist/themes/index.js` exports `SEMANTIC_TOKENS`, `SYNTAX_TOKENS` and `CHART_TOKENS`. They live in `src/themes/tokens.ts`. If one is not re-exported, take it from the module that does export it and note it in the commit.

**`api-model.mjs` (stub).** `createApiModel(ctx)` returns `{ async exports() { throw new DocsConfigError("api-model exports() is implemented in T6"); }, async unionLiterals() { throw …same "T6"… } }`. `getDocsProgram` throws the same way with "T3".

**Gate stubs.** Each module `gates/<id>.mjs` exports `export const <camel>Gate = { id: "<id>", defaultOn: <true | false for site-live>, async run() { return []; } };`. The names are `snippetsGate`, `modelIdsGate`, `entryPointsGate`, `claimsGate`, `exportsDocumentedGate`, `coverageGate`, `generatedGate` and `siteLiveGate`.

**`baseline.json`:**

```json
{
  "version": 1,
  "exports-documented": {},
  "ui-components": []
}
```

**`index.mjs`** re-exports everything that `index.d.mts` declares:
- from `glob.mjs`: `globToRegExp`, `matchesAnyGlob`
- from `fences.mjs`: `scanFences`, `parseFenceInfo`, `buildSnippetChains`
- from `corpus.mjs`: `markdown`, `componentsJson`, `source`, `findSection`
- from `ignores.mjs`: `collectIgnores`
- from `values.mjs`: `entryPointsFromExports`, `countArrayLiteral`
- from `config.mjs`: `DOCS_SYNC_CONFIG`
- from `api-model.mjs`: `getDocsProgram`, `createApiModel`
- from `errors.mjs`: `DocsConfigError`

It also defines the following:

```js
export const GATE_IDS = Object.freeze(/** @type {const} */ (["snippets", "model-ids", "entry-points", "claims", "exports-documented", "coverage", "generated", "site-live"]));
export const GATES = Object.freeze([snippetsGate, modelIdsGate, entryPointsGate, claimsGate, exportsDocumentedGate, coverageGate, generatedGate, siteLiveGate]);

export async function runDocsCheck(ctx, opts = {}) {
  const registry = opts.registry ?? GATES;
  const wanted = opts.gates ?? registry.filter((g) => g.defaultOn).map((g) => g.id);
  for (const id of wanted) if (!registry.some((g) => g.id === id)) throw new DocsConfigError(`unknown gate "${id}". Known gates: ${registry.map((g) => g.id).join(", ")}`);
  const startedAt = new Date().toISOString();
  const stats = []; const findings = [];
  for (const gate of registry) {
    if (!wanted.includes(gate.id)) continue;
    const t0 = performance.now();
    const out = await gate.run(ctx);
    findings.push(...out);
    stats.push({ id: gate.id, ms: Math.round(performance.now() - t0), errors: count(out, "error"), warnings: count(out, "warning"), notices: count(out, "notice") });
  }
  return createReport(stats, findings, startedAt);
}
```

The remaining `index.mjs` functions:
- **`createReport`.** Sorts the findings and counts the summary. Sets `ok = errors === 0` and computes the fingerprint.
- **`sortFindings`.** Compares in this order: `file` with plain `<` (not `localeCompare`), then `line ?? 0`, `column ?? 0`, `GATE_IDS.indexOf(gate)`, `code`, `message`.
- **`computeFingerprint`.** Takes errors and warnings only and builds lines of the form `gate|code|file|message`. It deduplicates, sorts, joins with `"\n"`, hashes with `createHash("sha256")` and returns hex.
- **`formatText(report, { verbose })`.**
  - First line: `docs:check — ${e} error(s), ${w} warning(s), ${n} notice(s) (${g} gate(s), ${(totalMs / 1000).toFixed(1)}s)`. The plural `s` is dropped when the count is 1.
  - Then a blank line.
  - With zero findings the body is the single line `All docs are in sync.`
  - Each finding prints as `${severity.padEnd(6)} [${gate}] ${file}${line ? `:${line}` : ""}${column ? `:${column}` : ""} ${code}` followed by `  ${message}` and `  Fix: ${fix}`. Findings are separated by blank lines.
  - Without `verbose`, `EXPORT_TYPE_UNDOCUMENTED` notices are grouped by `subject`, one line per group in first-seen order: `notice [exports-documented] ${n} type-only exports undocumented in ${subject}; run with --verbose to list`.
- **`formatGithub(report)`.**
  - It emits one line per error or warning: `::${severity} file=${p(file)}${line ? `,line=${line}` : ""}${column ? `,col=${column}` : ""},title=${p(code)}::${d(`${message} Fix: ${fix}`)}`.
  - The escapes: `d` replaces `%`→`%25`, `\r`→`%0D`, `\n`→`%0A`. `p` applies `d` and also `:`→`%3A` and `,`→`%2C`.
  - Lines end with `"\n"`.
- **`pruneBaseline`.** As tested. Spec keys and names come out sorted, and empty specifier arrays are dropped.

**Shared context builder.** The fields of `buildContext({ repoRoot, now, fs, packageJson, config, api, importDist, fetch, exec, sleep })` are:
- **`cache`.** A `Map` memo.
- **`corpus()`.** `cache("corpus", async () => (await Promise.all(config.corpus.map((p) => p.load(ctx)))).flat())`.
- **`api()`.** `cache("api", async () => api ?? createApiModel(ctx))`.
- **`baseline()`.** `cache("baseline", …)`. It parses `config.baselinePath` when present, else returns the empty baseline. If `version !== 1` or the shape is wrong, it throws `DocsConfigError(`${path}: invalid baseline …`)`.

**`createMemoryContext(opts)`.**
- **`fs`.** Uses a `Map` from `opts.files`. `glob` filters the keys with `globToRegExp` and sorts them; `write` sets the key.
- **`packageJson`.** Defaults to `{ exports: {} }`.
- **`config`.** `{ ...DOCS_SYNC_CONFIG, ...opts.config }`.
- **Clock and root.** `now` defaults to `new Date()`; `repoRoot` defaults to `process.cwd()`.
- **`importDist(sub)`.** Returns `opts.imports?.[sub]`, or throws `DocsConfigError(`no fixture import for "${sub}"`)`.
- **`sleep`.** `opts.sleep ?? (async () => {})`.
- **`fetch` and `exec`.** Taken from `opts` as given.

**`createRepoContext(repoRoot, opts)`.**
1. Read `package.json`. Missing or invalid → `DocsConfigError`.
2. For every TS Entry Point, `existsSync(resolve(repoRoot, ep.types))`. If one is missing, throw `DocsConfigError(`dist/ is missing (${ep.types} not found). Run \`npm run build\` first.`)`.
3. **`fs`.** Uses `readFileSync`, `existsSync` and `writeFileSync`. `glob` runs `walkFiles` from `staticPrefix`, plus a direct `exists` for literal paths.
4. **`importDist(sub)`.** `ep = ts.find((e) => e.key === (sub === "." ? "." : `./${sub}`))`. If `ep.import` is missing, throw `DocsConfigError`. Otherwise `import(pathToFileURL(resolve(repoRoot, ep.import)).href)`.
5. **`exec`.** `execFile(bin === "node" ? process.execPath : bin, args, { cwd: repoRoot, maxBuffer: 16 * 1024 * 1024 }, cb)`. It resolves `{ code: err ? (typeof err.code === "number" ? err.code : 1) : 0, stdout, stderr }`.
6. **`fetch`.** `opts.fetch ?? globalThis.fetch`.
7. **`sleep`.** `opts.sleep ?? ((ms) => delay(ms).then(() => {}))`.
8. **`now`.** `opts.now ?? new Date()`.

**`scripts/docs-check.mjs`:**

```js
// @ts-check
import { dirname, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import { DocsConfigError, GATES, GATE_IDS, createReport, createRepoContext, formatGithub, formatText, pruneBaseline, runDocsCheck } from "./lib/docs-sync/index.mjs";

export const USAGE = `Usage: node scripts/docs-check.mjs [--gate <id>]... [--json] [--format text|github] [--live] [--now YYYY-MM-DD] [--prune-baseline] [--verbose]\nGates: ${GATE_IDS.join(", ")}\n`;
const scriptRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");

/** @param {readonly string[]} argv @param {import("./docs-check.d.mts").DocsCheckIo} [io] @returns {Promise<number>} */
export async function main(argv, io = {}) {
  const stdout = io.stdout ?? process.stdout;
  const stderr = io.stderr ?? process.stderr;
  const fail = (/** @type {string} */ msg) => { stderr.write(`docs:check: ${msg}\n${USAGE}`); return 2; };
  let values;
  try {
    ({ values } = parseArgs({ args: [...argv], strict: true, allowPositionals: false, options: {
      gate: { type: "string", multiple: true }, json: { type: "boolean" }, format: { type: "string", default: "text" },
      live: { type: "boolean" }, now: { type: "string" }, "prune-baseline": { type: "boolean" }, verbose: { type: "boolean" },
    } }));
  } catch (error) { return fail(/** @type {Error} */ (error).message); }
  if (values.format !== "text" && values.format !== "github") return fail("--format must be text or github");
  let now;
  if (values.now !== undefined) {
    now = new Date(`${values.now}T00:00:00.000Z`);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(values.now) || Number.isNaN(now.getTime()) || now.toISOString().slice(0, 10) !== values.now) return fail("--now must be a valid YYYY-MM-DD date");
  }
  const registry = io.registry ?? GATES;
  const gates = [...(values.gate ?? registry.filter((g) => g.defaultOn).map((g) => g.id))];
  if (values.live && !gates.includes("site-live")) gates.push("site-live");
  try {
    const ctx = (io.createContext ?? createRepoContext)(io.cwd ?? scriptRoot, now ? { now } : {});
    let report = await runDocsCheck(ctx, { gates: /** @type {any} */ (gates), registry });
    if (values["prune-baseline"]) {
      const { baseline, removed } = pruneBaseline(ctx.baseline(), report.findings);
      ctx.fs.write(ctx.config.baselinePath, `${JSON.stringify(baseline, null, 2)}\n`);
      stderr.write(`docs:check: pruned ${removed.length} stale baseline ${removed.length === 1 ? "entry" : "entries"}\n`);
      const gone = new Set(removed);
      report = createReport(report.gates, report.findings.filter((f) => !(f.code === "BASELINE_STALE" && f.subject && gone.has(f.subject))), report.startedAt);
    }
    if (values.json) stdout.write(`${JSON.stringify(report, null, 2)}\n`);
    else stdout.write(`${values.format === "github" ? formatGithub(report) : ""}${formatText(report, { verbose: values.verbose })}\n`);
    return report.ok ? 0 : 1;
  } catch (error) {
    if (error instanceof DocsConfigError) { stderr.write(`docs:check: ${error.message}\n`); return 2; }
    if (/unknown gate/.test(String(/** @type {Error} */ (error).message))) return fail(/** @type {Error} */ (error).message);
    stderr.write(`docs:check: internal error: ${/** @type {Error} */ (error).stack ?? error}\n`);
    return 2;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  process.exitCode = await main(process.argv.slice(2));
}
```

Two clarifications on this file:
- `runDocsCheck` throws `DocsConfigError` for unknown gates, so that path already returns 2. The `fail` branch adds `Usage:` for `--gate nope`.
- When pruning, `report.gates` stats keep their original counts. That is acceptable; the summary is recomputed.

**`scripts/docs-check.d.mts`:**

```ts
import type { DocsSyncContext, Gate, RepoContextOptions } from "./lib/docs-sync/index.mjs";
export interface DocsCheckIo {
  stdout?: { write(text: string): unknown };
  stderr?: { write(text: string): unknown };
  cwd?: string;
  createContext?: (repoRoot: string, opts: RepoContextOptions) => DocsSyncContext;
  registry?: readonly Gate[];
}
export declare const USAGE: string;
export function main(argv: readonly string[], io?: DocsCheckIo): Promise<number>;
```

- [ ] **Step 4: Run, expect pass**

```bash
npx vitest run tests/docs-sync/core.test.ts tests/docs-sync/cli.test.ts
npx eslint scripts/docs-check.mjs scripts/lib/docs-sync tests/docs-sync
npm run typecheck && npm test
```

Expected: all green. The stub gates return `[]`, so `npm run docs:check` after a build exits 0.

- [ ] **Step 5: Commit**

```bash
git add scripts/docs-check.mjs scripts/docs-check.d.mts scripts/lib/docs-sync package.json tests/docs-sync/helpers.ts tests/docs-sync/core.test.ts tests/docs-sync/cli.test.ts
git commit -m "feat(docs): add docs:check core, corpus providers, CLI and gate stubs (#85)

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 3: Snippets gate (Snippet Check, chains, line mapping, shared Program)

**Files:**
- Modify:
  - `scripts/lib/docs-sync/fences.mjs`: replace the stubs `parseFenceInfo` and `buildSnippetChains`.
  - `scripts/lib/docs-sync/api-model.mjs`: implement `getDocsProgram`. Leave the `createApiModel` stub alone.
  - `scripts/lib/docs-sync/gates/snippets.mjs`.
  - `tests/skills/skills.test.ts`: delete the `it("typechecks every fenced ts/tsx snippet …")` block at :284-385 and any imports it leaves unused (`ts`, plus anything else ESLint reports).
- Test: `tests/docs-sync/snippets.test.ts`

**Depends on:** T2
**Seat:** implementer-deep
**Glossary terms / seams preserved:**
- Terms: Snippet Check, Snippet Chain, Fence Directive.
- The `paths` map is derived from `package.json#exports` `types` conditions, so a new Entry Point is checked automatically.
- `doc-prose.tsx` is unchanged; the renderer still reads only the first word of the info string.

- [ ] **Step 1: Write failing tests**

`tests/docs-sync/snippets.test.ts`:

````ts
import { describe, expect, it } from "vitest";
import { buildSnippetChains, parseFenceInfo } from "../../scripts/lib/docs-sync/index.mjs";
import { findingsOf, fixtureContext, md, pick } from "./helpers.js";

const FAKE_DTS = [
  "export interface Route { provider: string; model: string }",
  'export declare function route(provider: "openai" | "anthropic", model: string): Route;',
  "export declare const router: { complete(input: { prompt: string }): Promise<string> };",
  "",
].join("\n");
const PKG = { exports: { "./fake": { types: "./__fixtures__/dist/fake.d.ts", import: "./__fixtures__/dist/fake.js" } } };
const ctxFor = (files: Record<string, string>) =>
  fixtureContext({ "__fixtures__/dist/fake.d.ts": FAKE_DTS, ...files }, { packageJson: PKG });
const snippets = async (files: Record<string, string>) => findingsOf("snippets", ctxFor(files));

describe("snippets gate", { timeout: 30_000 }, () => {
  it("maps a type error to the Markdown line and column", async () => {
    const out = await snippets({ "docs/a.md": md(["# A", "", "```ts", 'import { route } from "@pelen/kit/fake";', 'route("x", "m");', "```"]) });
    expect(out.map(pick)).toEqual([{ gate: "snippets", severity: "error", code: "TS2345", file: "docs/a.md", line: 5, column: 7 }]);
    expect(out[0]!.message).toContain(`Argument of type '"x"' is not assignable to parameter of type '"openai" | "anthropic"'`);
    expect(out[0]!.fix).toContain("`ts no-check: <reason>`");
  });

  it("requires a reason for no-check and skips reasoned no-check fences", async () => {
    expect((await snippets({ "docs/a.md": md(["```ts no-check:", "nope(", "```"]) })).map(pick)).toEqual([
      { gate: "snippets", severity: "error", code: "FENCE_NO_CHECK_REASON", file: "docs/a.md", line: 1, column: undefined },
    ]);
    expect((await snippets({ "docs/a.md": md(["```ts no-check", "nope(", "```"]) })).map((f) => f.code)).toEqual(["FENCE_NO_CHECK_REASON"]);
    expect(await snippets({ "docs/a.md": md(["```ts no-check: partial signature listing", "nope(", "```"]) })).toEqual([]);
  });

  it("rejects unknown directives", async () => {
    const out = await snippets({ "docs/a.md": md(["```ts nocheck", "const a = 1;", "```"]) });
    expect(out.map(pick)).toEqual([{ gate: "snippets", severity: "error", code: "FENCE_UNKNOWN_ATTR", file: "docs/a.md", line: 1, column: undefined }]);
    expect(out[0]!.message).toContain('"nocheck"');
  });

  it("rejects continue on the first fence, after no-check, and across languages", async () => {
    const first = await snippets({ "docs/a.md": md(["```ts continue", "const a = 1;", "```"]) });
    expect(first.map((f) => [f.code, f.line])).toEqual([["FENCE_CONTINUE_INVALID", 1]]);
    expect(first[0]!.message).toContain("first checked fence");
    const afterNoCheck = await snippets({ "docs/a.md": md(["```ts no-check: placeholder", "x", "```", "", "```ts continue", "const a = 1;", "```"]) });
    expect(afterNoCheck.map((f) => [f.code, f.line])).toEqual([["FENCE_CONTINUE_INVALID", 5]]);
    const crossLang = await snippets({ "docs/a.md": md(["```ts", "const a = 1;", "```", "", "```tsx continue", "const b = a;", "```"]) });
    expect(crossLang.map((f) => [f.code, f.line])).toEqual([["FENCE_CONTINUE_INVALID", 5]]);
    expect(crossLang[0]!.message).toContain("`ts`, not `tsx`");
  });

  it("compiles a continue chain as one module and maps errors in later segments", async () => {
    const out = await snippets({
      "docs/a.md": md([
        "```ts", 'import { router } from "@pelen/kit/fake";', 'const prompt = "hi";', "```", "", "Then:", "",
        "```ts continue", "await router.complete({ prompt });", "const n: number = prompt;", "```",
      ]),
    });
    expect(out.map(pick)).toEqual([{ gate: "snippets", severity: "error", code: "TS2322", file: "docs/a.md", line: 10, column: 7 }]);
  });

  it("isolates fences so two fences may declare the same name", async () => {
    expect(
      await snippets({
        "docs/a.md": md([
          "```ts", 'import { router } from "@pelen/kit/fake";', 'await router.complete({ prompt: "a" });', "```", "",
          "```ts", "const router = 1;", "export const two = router + 1;", "```",
        ]),
      }),
    ).toEqual([]);
  });

  it("checks each components.json usage as its own tsx module, reported at the usage line", async () => {
    const json = JSON.stringify(
      [
        { slug: "good", name: "Good", export: "Good", category: "primitives", description: "d", usage: 'import { route } from "@pelen/kit/fake";\nroute("openai", "m");', propsInterface: "GoodProps" },
        { slug: "bad", name: "Bad", export: "Bad", category: "primitives", description: "d", usage: 'import { route } from "@pelen/kit/fake";\n\nroute("nope", "m");', propsInterface: "BadProps" },
      ],
      null,
      2,
    );
    const out = await snippets({ "docs/components.json": json });
    expect(out.map(pick)).toEqual([{ gate: "snippets", severity: "error", code: "TS2345", file: "docs/components.json", line: 17, column: undefined }]);
    expect(out[0]!.message).toMatch(/\(usage of "bad", snippet line 3\)$/);
  });

  it("type-checks js fences with checkJs", async () => {
    const out = await snippets({ "docs/a.md": md(["```js", "/** @type {number} */", 'const n = "x";', "```"]) });
    expect(out.map(pick)).toEqual([{ gate: "snippets", severity: "error", code: "TS2322", file: "docs/a.md", line: 3, column: 7 }]);
  });

  it("finds fences inside list items and maps the indented column", async () => {
    const out = await snippets({ "docs/a.md": md(["# Steps", "", "1. First:", "", "   ```ts", '   const n: number = "x";', "   ```"]) });
    expect(out.map(pick)).toEqual([{ gate: "snippets", severity: "error", code: "TS2322", file: "docs/a.md", line: 6, column: 10 }]);
  });

  it("ignores other languages and resolves CSS side-effect imports", async () => {
    expect(
      await snippets({
        "docs/a.md": md(["```bash", "this is not ts (", "```", "", "```ts", 'import "@pelen/kit/themes/themes.css";', "export {};", "```"]),
      }),
    ).toEqual([]);
  });
});

describe("parseFenceInfo / buildSnippetChains", () => {
  it.each([
    ["ts", { lang: "ts", checked: true, continue: false, problems: [] }],
    ["ts continue", { continue: true, problems: [] }],
    ["tsx no-check: host placeholder", { noCheck: "host placeholder", problems: [] }],
    ["ts no-check:reason", { noCheck: "reason", problems: [] }],
    ["ts no-check", { problems: [{ code: "FENCE_NO_CHECK_REASON" }] }],
    ["ts nocheck", { problems: [{ code: "FENCE_UNKNOWN_ATTR" }] }],
    ["bash -x", { lang: "bash", checked: false, problems: [] }],
  ] as const)("parses %j", (info, expected) => {
    expect(parseFenceInfo(info)).toMatchObject(expected);
  });

  it("builds chains with virtual file names and segment tables", async () => {
    const ctx = ctxFor({ "docs/a.md": md(["```ts", "const a = 1;", "```", "```ts continue", "const b = a;", "const c = b;", "```"]) });
    const { chains, findings } = buildSnippetChains(await ctx.corpus());
    expect(findings).toEqual([]);
    expect(chains).toHaveLength(1);
    expect(chains[0]).toMatchObject({ docPath: "docs/a.md", lang: "ts", fileName: ".docs-check/docs/a.md/1.ts", source: "const a = 1;\nconst b = a;\nconst c = b;\n" });
    expect(chains[0]!.segments.map((s) => [s.startLine, s.lineCount, s.snippet.line])).toEqual([[0, 1, 2], [1, 2, 5]]);
  });
});
````

- [ ] **Step 2: Run, expect failure**

```bash
npx vitest run tests/docs-sync/snippets.test.ts
```

Expected: the gate tests fail because the stub returns `[]`, e.g. `expected [] to deeply equal [{ code: "TS2345", … }]`. The parse tests fail with `snippet chains are implemented in T3`.

- [ ] **Step 3: Implement**

`fences.mjs` gets `parseFenceInfo` and `buildSnippetChains`:

```js
export const CHECKED_LANGS = new Set(["ts", "tsx", "js", "jsx"]);
const FIXES = {
  FENCE_NO_CHECK_REASON: "write why the fence cannot compile after the colon, e.g. `ts no-check: <reason>`.",
  FENCE_UNKNOWN_ATTR: "use only `continue` or `no-check: <reason>` after the language (spelling matters: `no-check`, not `nocheck`).",
  FENCE_CONTINUE_INVALID: "remove `continue` (the fence then compiles on its own) or place it directly after a checked fence of the same language.",
};
/** @param {string} info @returns {import("./index.d.mts").FenceInfo} */
export function parseFenceInfo(info) {
  const trimmed = info.trim();
  const lang = trimmed.split(/\s+/)[0] ?? "";
  /** @type {import("./index.d.mts").FenceInfo} */
  const result = { lang, checked: CHECKED_LANGS.has(lang), continue: false, noCheck: undefined, problems: [] };
  if (!result.checked) return result;
  let rest = trimmed.slice(lang.length).trim();
  while (rest) {
    if (/^no-check(?::|\s|$)/.test(rest)) {
      const reason = rest.startsWith("no-check:") ? rest.slice("no-check:".length).trim() : "";
      if (reason) result.noCheck = reason;
      else result.problems.push({ code: "FENCE_NO_CHECK_REASON", message: `\`${trimmed}\` has no reason: write \`${lang} no-check: <reason>\`.` });
      break;
    }
    const token = /^\S+/.exec(rest)?.[0] ?? rest;
    if (token === "continue" && !result.continue) result.continue = true;
    else result.problems.push({ code: "FENCE_UNKNOWN_ATTR", message: `Unknown Fence Directive "${token}" in \`${trimmed}\`.` });
    rest = rest.slice(token.length).trim();
  }
  return result;
}
```

`buildSnippetChains(docs)` works through each doc with `flags.snippets` and its `doc.snippets()` in order, tracking `prev = { chain?, lang, noCheck }`:
1. A **standalone** snippet in a checked language becomes its own chain. Its `fileName` is `.docs-check/${docPath}/${label}.${lang}`. It does not touch `prev`.
2. Otherwise parse the info. Unchecked languages are skipped and leave `prev` unchanged.
3. Each `problems` entry becomes a finding: `{ gate: "snippets", severity: "error", code, file: docPath, line: snippet.fenceLine, message, fix: FIXES[code] }`. If there are problems, set `prev = { lang, noCheck: true }` and continue.
4. With `noCheck`, set `prev = { lang, noCheck: true }` and continue.
5. With `continue`:
   - `reason` is `"it is the first checked fence in the document"` when there is no `prev`.
   - It is `"the previous checked fence is not compiled (no-check or invalid directive)"` when `prev.noCheck`.
   - It is ``the previous checked fence is `${prev.lang}`, not `${lang}` `` when the languages differ.
   - Any reason produces `FENCE_CONTINUE_INVALID` with message `` `continue` is invalid here: ${reason}. ``, then `prev = { lang, noCheck: true }`.
   - Otherwise append the segment to `prev.chain`.
6. Otherwise start a new chain with `fileName` `.docs-check/${docPath}/${snippet.fenceLine}.${lang}` and set `prev`.

Segment `lineCount` is `code === "" ? 0 : code.split("\n").length - 1`. `startLine` is the sum of the earlier `lineCount`s. Finalise each chain with `source = segments.map((s) => s.snippet.code).join("")`.

`api-model.mjs` implements `getDocsProgram`. It caches the Promise under `ctx.cache("docs-program", …)`.

```js
import { isAbsolute, relative, resolve, sep } from "node:path";
import ts from "typescript";
import { DocsConfigError } from "./errors.mjs";
import { buildSnippetChains } from "./fences.mjs";
import { entryPointsFromExports } from "./values.mjs";

/** @param {import("./index.d.mts").DocsSyncContext} ctx @param {ts.CompilerOptions} options @param {Map<string, string>} virtual */
function overlayHost(ctx, options, virtual) {
  const host = ts.createCompilerHost(options, true);
  /** @param {string} f */
  const rel = (f) => { const r = relative(ctx.repoRoot, f); return r.startsWith("..") || isAbsolute(r) ? undefined : r.split(sep).join("/"); };
  /** @param {string} f */
  const read = (f) => {
    const abs = resolve(f);
    const v = virtual.get(abs);
    if (v !== undefined) return v;
    const r = rel(abs);
    return r !== undefined && !r.startsWith("node_modules/") && ctx.fs.exists(r) ? ctx.fs.read(r) : undefined;
  };
  const baseGet = host.getSourceFile.bind(host), baseExists = host.fileExists.bind(host), baseRead = host.readFile.bind(host);
  host.getSourceFile = (f, lv, onError) => { const t = read(f); return t !== undefined ? ts.createSourceFile(f, t, lv, true) : baseGet(f, lv, onError); };
  host.fileExists = (f) => read(f) !== undefined || baseExists(f);
  host.readFile = (f) => read(f) ?? baseRead(f);
  host.getCurrentDirectory = () => ctx.repoRoot;
  return host;
}

/** @param {import("./index.d.mts").DocsSyncContext} ctx */
export function getDocsProgram(ctx) {
  return ctx.cache("docs-program", async () => {
    const { chains, findings } = buildSnippetChains(await ctx.corpus());
    const virtual = new Map([[resolve(ctx.repoRoot, ".docs-check/__ambient__.d.ts"), 'declare module "*.css";\n']]);
    for (const chain of chains) virtual.set(resolve(ctx.repoRoot, chain.fileName), chain.source);
    const entries = entryPointsFromExports(ctx.packageJson.exports, ctx.packageJson.name);
    const entryTypes = new Map(entries.ts.map((e) => [e.specifier, resolve(ctx.repoRoot, /** @type {string} */ (e.types))]));
    /** @type {ts.CompilerOptions} */
    const options = {
      target: ts.ScriptTarget.ES2023, module: ts.ModuleKind.ESNext, moduleResolution: ts.ModuleResolutionKind.Bundler,
      lib: ["lib.es2023.d.ts", "lib.dom.d.ts"], types: ["node"], strict: true, noEmit: true, skipLibCheck: true,
      jsx: ts.JsxEmit.Preserve, jsxImportSource: "solid-js", moduleDetection: ts.ModuleDetectionKind.Force,
      allowJs: true, checkJs: true,
      paths: Object.fromEntries([...entryTypes].map(([spec, file]) => [spec, [file]])),
    };
    const host = overlayHost(ctx, options, virtual);
    const rootNames = [...virtual.keys(), ...[...entryTypes.values()].filter((f) => host.fileExists(f))];
    const program = ts.createProgram({ rootNames, options, host });
    const optionDiagnostics = [...program.getOptionsDiagnostics(), ...program.getGlobalDiagnostics()];
    if (optionDiagnostics.length > 0) {
      throw new DocsConfigError(`snippet TypeScript program is misconfigured: ${optionDiagnostics.map((d) => ts.flattenDiagnosticMessageText(d.messageText, " ")).join("; ")}`);
    }
    return { program, chains, directiveFindings: findings, entryTypes };
  });
}
```

`gates/snippets.mjs`:

```js
// @ts-check
import { resolve } from "node:path";
import ts from "typescript";
import { getDocsProgram } from "../api-model.mjs";
import { DocsConfigError } from "../errors.mjs";

/** @type {import("../index.d.mts").Gate} */
export const snippetsGate = {
  id: "snippets",
  defaultOn: true,
  async run(ctx) {
    const { program, chains, directiveFindings } = await getDocsProgram(ctx);
    const findings = [...directiveFindings];
    for (const chain of chains) {
      const sf = program.getSourceFile(resolve(ctx.repoRoot, chain.fileName));
      if (!sf) throw new DocsConfigError(`snippet program lost ${chain.fileName}`);
      for (const d of [...program.getSyntacticDiagnostics(sf), ...program.getSemanticDiagnostics(sf)]) findings.push(toFinding(chain, sf, d));
    }
    return findings;
  },
};

/** @param {import("../index.d.mts").SnippetChain} chain @param {ts.SourceFile} sf @param {ts.Diagnostic} d @returns {import("../index.d.mts").DocsFinding} */
function toFinding(chain, sf, d) {
  const { line, character } = sf.getLineAndCharacterOfPosition(d.start ?? 0);
  const seg = chain.segments.find((s) => line >= s.startLine && line < s.startLine + s.lineCount) ?? chain.segments[chain.segments.length - 1];
  const snippet = /** @type {NonNullable<typeof seg>} */ (seg).snippet;
  const message = ts.flattenDiagnosticMessageText(d.messageText, " ");
  const code = `TS${d.code}`;
  if (snippet.standalone) {
    return { gate: "snippets", severity: "error", code, file: snippet.docPath, line: snippet.line,
      message: `${message} (usage of "${snippet.label}", snippet line ${line + 1})`,
      fix: "update the usage snippet in components.json to match the public API (each usage compiles as its own .tsx module with its own imports)." };
  }
  const undeclared = d.code === 2304 || d.code === 2552;
  return { gate: "snippets", severity: "error", code, file: snippet.docPath,
    line: snippet.line + (line - /** @type {NonNullable<typeof seg>} */ (seg).startLine), column: character + 1 + snippet.indent, message,
    fix: `update the snippet to match the public API, or mark the fence \`${chain.lang} no-check: <reason>\` if it is intentionally partial.${undeclared ? ` If it builds on an earlier fence on this page, start it with \`${chain.lang} continue\`; for host placeholders add a visible \`declare\` line.` : ""}` };
}
```

The `"js checkJs"` test expects `TS2322` at the `n` declaration name. If TS reports the JSDoc-typed `const` error at another position, keep the code assertion, set the column to whatever TS reports, and note the reason in the commit.

Delete `tests/skills/skills.test.ts` lines 284-385 (the whole `it("typechecks every fenced ts/tsx snippet…")` block) and remove imports that become unused.

- [ ] **Step 4: Run, expect pass**

```bash
npx vitest run tests/docs-sync/snippets.test.ts tests/skills/skills.test.ts
npx eslint scripts/lib/docs-sync tests/docs-sync tests/skills
npm run typecheck && npm test
```

Expected: all green. The real-repo run is not part of `npm test` yet (it lands in T9).

- [ ] **Step 5: Commit**

```bash
git add scripts/lib/docs-sync/fences.mjs scripts/lib/docs-sync/api-model.mjs scripts/lib/docs-sync/gates/snippets.mjs tests/docs-sync/snippets.test.ts tests/skills/skills.test.ts
git commit -m "feat(docs): type-check every doc snippet with fence directives and chains (#85)

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 4: model-ids gate

**Files:**
- Modify: `scripts/lib/docs-sync/gates/model-ids.mjs`
- Test: `tests/docs-sync/model-ids.test.ts`

**Depends on:** T1 (tests import `src/ai/models.ts`), T2
**Seat:** implementer
**Glossary terms / seams preserved:**
- Known Model and Model Lifecycle.
- The scan patterns come only from `KNOWN_MODEL_PATTERNS`. The registry is injected through `config.modelIds.registry`.

- [ ] **Step 1: Write failing tests**

`tests/docs-sync/model-ids.test.ts`:

```ts
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { KNOWN_MODEL_PATTERNS, findKnownModels, listKnownModels } from "../../src/ai/models.js";
import { findingsOf, fixtureContext, md, pick } from "./helpers.js";

const registry = { patterns: Object.values(KNOWN_MODEL_PATTERNS).flat(), find: findKnownModels, list: () => listKnownModels() };
const modelIds = { exclude: ["src/ai/models.ts", "docs/adr/**", "tests/**"], tablePath: "src/ai/models.ts", registry: async () => registry };
const scan = (files: Record<string, string>, now = new Date("2026-12-10T00:00:00Z")) =>
  findingsOf("model-ids", fixtureContext(files, { now, config: { modelIds } }));

describe("model-ids gate", () => {
  it("flags a deprecated ID in prose with its replacement", async () => {
    const out = await scan({ "docs/a.md": md(["# AI", "", "Use gpt-4o-mini for cheap calls."]) });
    expect(out.map(pick)).toEqual([{ gate: "model-ids", severity: "error", code: "MODEL_DEPRECATED", file: "docs/a.md", line: 3, column: 5 }]);
    expect(out[0]!.message).toBe("`gpt-4o-mini` is a deprecated openai model in KNOWN_MODELS.");
    expect(out[0]!.fix).toBe("replace with `gpt-6-luna` (src/ai/models.ts lists current IDs).");
  });

  it("flags a retired ID inside a JSON string", async () => {
    const json = JSON.stringify([{ slug: "x", usage: 'route({ model: "claude-3-5-sonnet-latest" })' }], null, 2);
    const out = await scan({ "docs/components.json": json });
    expect(out.map((f) => [f.code, f.file, f.line])).toEqual([["MODEL_RETIRED", "docs/components.json", 4]]);
    expect(out[0]!.fix).toContain("`claude-sonnet-5-5`");
  });

  it("reports unknown model-shaped IDs with a family suggestion", async () => {
    const out = await scan({ "docs/a.md": md(["Try gpt-9-x today."]) });
    expect(out.map((f) => [f.code, f.line, f.column])).toEqual([["MODEL_UNKNOWN", 1, 5]]);
    expect(out[0]!.fix).toBe("add it to KNOWN_MODELS in src/ai/models.ts (with its lifecycle) or use `gpt-6.2-sol`.");
    expect((await scan({ "docs/a.md": md(["claude-3-7-sonnet-20250219"]) }))[0]!.fix).toContain("`claude-sonnet-5-5`");
  });

  it("accepts current, proxied, prefixed and custom IDs", async () => {
    expect(
      await scan({
        "docs/a.md": md([
          "Serve qwen via vLLM, or opencode-go/glm-5.4, or gpt-6-luna.",
          "opencodeGo can route claude-sonnet-5-5 too; local-model and claude-code are not model IDs.",
        ]),
      }),
    ).toEqual([]);
  });

  it("honours reasoned ignore markers and rejects reasonless ones", async () => {
    expect(await scan({ "docs/a.md": md(["<!-- docs-check-ignore model-ids: migration guide names the old ID gpt-4o -->", "Replace gpt-4o-mini with gpt-6-luna."]) })).toEqual([]);
    const out = await scan({ "docs/a.md": md(["<!-- docs-check-ignore model-ids -->", "Replace gpt-4o-mini."]) });
    expect(out.map((f) => [f.code, f.line])).toEqual([["IGNORE_WITHOUT_REASON", 1], ["MODEL_DEPRECATED", 2]]);
  });

  it("scans source strings, honours code ignore markers, and skips excluded files", async () => {
    const hint = `const hint = 'e.g. {"model":"gpt-4o-mini"}';`;
    expect((await scan({ "src/ui/x.tsx": `${hint}\n` })).map((f) => [f.code, f.file, f.line])).toEqual([["MODEL_DEPRECATED", "src/ui/x.tsx", 1]]);
    expect(await scan({ "src/ui/x.tsx": `// docs-check-ignore model-ids: fixture\n${hint}\n` })).toEqual([]);
    expect(await scan({ "src/ai/models.ts": '"gpt-4o": {}\n' })).toEqual([]);
  });

  it("reports every ID on a line with its own column", async () => {
    const out = await scan({ "docs/a.md": md(["gpt-4o and o3-mini"]) });
    expect(out.map((f) => [f.code, f.column])).toEqual([["MODEL_DEPRECATED", 1], ["MODEL_DEPRECATED", 12]]);
  });

  it("flags deprecated entries whose retiresOn has passed (KNOWN_MODELS_STALE)", async () => {
    const table = readFileSync("src/ai/models.ts", "utf8");
    const expectedLine = table.split("\n").findIndex((l) => /^\s*"claude-opus-4-5"\s*:\s*\{/.test(l)) + 1;
    const out = await scan({ "src/ai/models.ts": table }, new Date("2027-01-22T00:00:00Z"));
    expect(out.map(pick)).toEqual([{ gate: "model-ids", severity: "error", code: "KNOWN_MODELS_STALE", file: "src/ai/models.ts", line: expectedLine, column: undefined }]);
    expect(out[0]!.subject).toBe("anthropic/claude-opus-4-5");
    expect(out[0]!.fix).toContain('lifecycle: "retired"');
    expect(await scan({ "src/ai/models.ts": table }, new Date("2027-01-21T00:00:00Z"))).toEqual([]);
  });
});
```

- [ ] **Step 2: Run, expect failure**

```bash
npx vitest run tests/docs-sync/model-ids.test.ts
```

Expected: the assertions fail, e.g. `expected [] to deeply equal [{ code: "MODEL_DEPRECATED" … }]`, because the stub returns `[]`.

- [ ] **Step 3: Implement** `gates/model-ids.mjs`

```js
// @ts-check
import { collectIgnores } from "../ignores.mjs";
import { matchesAnyGlob } from "../glob.mjs";

/** @param {string} line @param {readonly RegExp[]} patterns */
export function scanModelIds(line, patterns) {
  /** @type {Map<number, string>} */ const hits = new Map();
  for (const p of patterns) {
    const re = new RegExp(p.source, p.flags.includes("g") ? p.flags : `${p.flags}g`);
    for (const m of line.matchAll(re)) {
      const id = m[0].replace(/[.-]+$/, "");
      const prev = hits.get(m.index ?? 0);
      if (!prev || prev.length < id.length) hits.set(m.index ?? 0, id);
    }
  }
  return [...hits].sort((a, b) => a[0] - b[0]).map(([index, id]) => ({ index, id }));
}

/** @param {string} id @param {import("../index.d.mts").KnownModelsRegistry} registry */
function suggest(id, registry) {
  const current = registry.list().filter((k) => k.lifecycle === "current");
  const bare = id.replace(/^[\w-]+\//, "");
  let pick;
  if (/^(?:gpt-|o\d)/.test(bare)) {
    const family = /(?:mini|nano|luna|flash)/.test(bare) ? "luna" : "sol";
    pick = current.find((k) => k.provider === "openai" && k.family === family);
  } else if (bare.startsWith("claude-")) {
    const family = ["opus", "sonnet", "haiku", "fable", "mythos"].find((f) => bare.includes(f)) ?? "sonnet";
    pick = current.find((k) => k.provider === "anthropic" && k.family === family);
  } else {
    const prefix = /^[a-z]+/.exec(bare)?.[0];
    pick = current.find((k) => k.provider === "opencode-go" && prefix !== undefined && k.id.startsWith(prefix));
  }
  return pick?.id ?? current[0]?.id ?? "a current ID";
}
```

Gate `run(ctx)`:
1. **Load inputs.** `registry = await ctx.config.modelIds.registry(ctx)`, `{ exclude, tablePath } = ctx.config.modelIds`.
2. **Scan every corpus document** whose path does not match `exclude`:
   - Collect ignores for `"model-ids"` and push their findings.
   - For each line not in `ignored`, run every `scanModelIds` hit through `classify`.
3. **`classify(id)`.** `known = registry.find(id)`. If any entry is current, there is no finding.
   - **Unknown ID** (`known.length === 0`): `MODEL_UNKNOWN`.
     - message: `` `${id}` looks like a model ID but is not in KNOWN_MODELS. ``
     - fix: `` add it to KNOWN_MODELS in ${tablePath} (with its lifecycle) or use `${suggest(id)}`. ``
   - **Known ID.** `k = known.find((x) => x.lifecycle === "deprecated") ?? known[0]`. The code is `MODEL_DEPRECATED` or `MODEL_RETIRED`.
     - message: `` `${id}` is a ${k.lifecycle} ${k.provider} model in KNOWN_MODELS. ``
     - fix: `` replace with `${k.replacement ?? suggest(id)}` (src/ai/models.ts lists current IDs). ``
     - Do not append retire dates to the message; the test pins it exactly.
   - Every finding gets `{ gate: "model-ids", severity: "error", file: doc.path, line, column: index + 1, subject: id }`.
4. **Stale entries.**
   - `today = ctx.now.toISOString().slice(0, 10)`.
   - `tableLines = ctx.fs.exists(tablePath) ? ctx.fs.read(tablePath).split(/\r?\n/) : []`.
   - For each `registry.list()` entry with `lifecycle === "deprecated" && retiresOn && retiresOn <= today`, push `KNOWN_MODELS_STALE`.
     - `file: tablePath`.
     - `line`: the first `tableLines` index matching `new RegExp(`^\\s*"${escapeRe(k.id)}"\\s*:\\s*\\{`)`, plus 1. Omit it when there is no match.
     - message: `KNOWN_MODELS.${k.provider}["${k.id}"] is still "deprecated" but its retiresOn date ${k.retiresOn} has passed (today is ${today}).`
     - fix: `` set lifecycle: "retired" for "${k.id}" in ${tablePath} (keep replacement `${k.replacement}`) and update docs that still mention it. ``
     - `subject: `${k.provider}/${k.id}``.

`escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")`.

- [ ] **Step 4: Run, expect pass**

```bash
npx vitest run tests/docs-sync/model-ids.test.ts && npx eslint scripts/lib/docs-sync/gates/model-ids.mjs tests/docs-sync && npm run typecheck && npm test
```

- [ ] **Step 5: Commit**

```bash
git add scripts/lib/docs-sync/gates/model-ids.mjs tests/docs-sync/model-ids.test.ts
git commit -m "feat(docs): flag deprecated, retired and unknown model IDs in docs (#85)

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 5: entry-points and claims gates

**Files:**
- Modify: `scripts/lib/docs-sync/gates/entry-points.mjs`, `scripts/lib/docs-sync/gates/claims.mjs`, `tests/workflows.test.ts` (:528-567)
- Test: `tests/docs-sync/entry-points.test.ts`, `tests/docs-sync/claims.test.ts`

**Depends on:** T2
**Seat:** implementer
**Glossary terms / seams preserved:**
- Entry Point and Docs Claim.
- There are no hard-coded specifier lists; the inputs are `package.json#exports` plus the `entryPointSites` files and sections.

- [ ] **Step 1: Write failing tests**

`tests/docs-sync/entry-points.test.ts`:

```ts
import { describe, expect, it } from "vitest";
import { markdown } from "../../scripts/lib/docs-sync/index.mjs";
import { findingsOf, fixtureContext, md, pick } from "./helpers.js";

const ep = (dir: string) => ({ types: `./dist/${dir}index.d.ts`, import: `./dist/${dir}index.js` });
const EXPORTS = {
  ".": ep(""), "./ai": ep("ai/"), "./system": ep("system/"), "./system/server": ep("system/server/"),
  "./themes/themes.css": "./dist/themes/themes.css", "./package.json": "./package.json",
};
const SITES = [
  { file: "README.md", heading: "## Entry Points", require: ["ts", "css"] as const },
  { file: "GLOSSARY.md", heading: "### Entry Point", require: ["ts"] as const },
];
const README = md([
  "# pelen", "", "## Entry Points", "", "| Specifier | Use |", "| --- | --- |", "| `@pelen/kit` | root |", "| `@pelen/kit/ai` | router |",
  "| `@pelen/kit/system` / `@pelen/kit/system/server` | telemetry |", "| `@pelen/kit/themes/themes.css` | CSS |", "", "## License",
]);
const GLOSSARY = md(["# Glossary", "", "### Entry Point", "", "One of `@pelen/kit`, `@pelen/kit/ai`, `@pelen/kit/system`, `@pelen/kit/system/server`.", "", "### Other"]);
const corpus = [markdown({ id: "root", globs: ["README.md", "GLOSSARY.md", "docs/**/*.md"] })];
const check = (files: Record<string, string>, exports: Record<string, unknown> = EXPORTS) =>
  findingsOf("entry-points", fixtureContext({ "README.md": README, "GLOSSARY.md": GLOSSARY, ...files }, { packageJson: { exports }, config: { entryPointSites: SITES, corpus } }));

describe("entry-points gate", () => {
  it("passes when every site lists every Entry Point (merged rows count)", async () => {
    expect(await check({})).toEqual([]);
  });

  it("names every site when package.json#exports gains an Entry Point", async () => {
    const out = await check({}, { ...EXPORTS, "./testing": ep("testing/") });
    expect(out.map(pick)).toEqual([
      { gate: "entry-points", severity: "error", code: "ENTRY_POINT_MISSING", file: "GLOSSARY.md", line: 3, column: undefined },
      { gate: "entry-points", severity: "error", code: "ENTRY_POINT_MISSING", file: "README.md", line: 3, column: undefined },
    ]);
    expect(out[1]!.message).toBe('`@pelen/kit/testing` (package.json#exports "./testing") is not listed in README.md § ## Entry Points.');
    expect(out[1]!.fix).toBe('add `@pelen/kit/testing` (in backticks) to the "## Entry Points" section of README.md.');
  });

  it("requires CSS subpaths only where configured", async () => {
    const out = await check({}, { ...EXPORTS, "./ui/tailwind.css": "./dist/ui/tailwind.css" });
    expect(out.map((f) => [f.code, f.file])).toEqual([["ENTRY_POINT_MISSING", "README.md"]]);
  });

  it("flags stale specifiers but not globs, package.json or punctuation", async () => {
    const out = await check({
      "docs/a.md": md([
        "Import `@pelen/kit/old` here.",
        "Never deep-import `@pelen/kit/dist/*` or other `@pelen/kit/*` paths.",
        "Read @pelen/kit/package.json and `@pelen/kit/ai`. Then @pelen/kit/ai.",
      ]),
    });
    expect(out.map(pick)).toEqual([{ gate: "entry-points", severity: "error", code: "ENTRY_POINT_STALE", file: "docs/a.md", line: 1, column: 9 }]);
    expect(out[0]!.message).toBe("`@pelen/kit/old` is not an Entry Point in package.json#exports.");
  });

  it("reports a missing site heading and honours ignore markers", async () => {
    expect((await check({ "GLOSSARY.md": md(["# Glossary"]) })).map((f) => [f.code, f.file])).toEqual([["ENTRY_POINT_SITE_MISSING", "GLOSSARY.md"]]);
    expect(await check({ "docs/a.md": md(["<!-- docs-check-ignore entry-points: historical changelog -->", "`@pelen/kit/old`"]) })).toEqual([]);
  });
});
```

`tests/docs-sync/claims.test.ts`:

```ts
import { describe, expect, it } from "vitest";
import { DOCS_SYNC_CONFIG, markdown, type ClaimConfig } from "../../scripts/lib/docs-sync/index.mjs";
import { findingsOf, fixtureContext, md, pick } from "./helpers.js";

const ts13 = Object.fromEntries(
  [".", "./ai", "./themes", "./chat", "./chat/server", "./system", "./system/server", "./eval", "./eval/server", "./rpc", "./rpc/server", "./ui", "./skills"].map((k) => [k, { types: `./dist/${k}.d.ts`, import: `./dist/${k}.js` }]),
);
const EXPORTS = { ...ts13, "./themes/themes.css": "x", "./themes/tailwind.css": "x", "./ui/tailwind.css": "x", "./package.json": "./package.json" };
const corpus = [markdown({ id: "all", globs: ["README.md", "docs/**/*.md"] })];
const components = (n: number) => JSON.stringify(Array.from({ length: n }, (_, i) => ({ slug: `c${i}` })));
const check = (files: Record<string, string>, claims: readonly ClaimConfig[] = DOCS_SYNC_CONFIG.claims, extra: Record<string, unknown> = {}) =>
  findingsOf(
    "claims",
    fixtureContext(
      { "site/content/components.json": components(64), "src/ui/icons/catalog.tsx": 'export const ICON_CATALOG: readonly IconMeta[] = [icon("a"), icon("b")];\n', ...files },
      {
        packageJson: { exports: EXPORTS },
        imports: { themes: { THEME_IDS: Array.from({ length: 18 }, (_, i) => `t${i}`) } },
        api: { exports: async () => [], unionLiterals: async () => ["session", "delta"] },
        config: { claims, corpus },
        ...extra,
      },
    ),
  );
const WORDING = md([
  "`@pelen/kit` publishes 13 TypeScript/ESM Entry Points (plus 3 CSS subpaths).",
  "Choose one of the 13 Entry Points. Ships all 18 themes and 18 built-in themes.",
  "2 geometric icons, 2 icons. 64+ accessible components.",
]);

describe("claims gate", () => {
  it("passes when every numeric claim matches derived values", async () => {
    expect(await check({ "README.md": WORDING })).toEqual([]);
  });

  it("reports an exact mismatch with the derived value", async () => {
    const out = await check({ "README.md": WORDING.replace("13 TypeScript", "14 TypeScript") });
    expect(out.map(pick)).toEqual([{ gate: "claims", severity: "error", code: "CLAIM_MISMATCH", file: "README.md", line: 1, column: 23 }]);
    expect(out[0]!.message).toBe('Claims "14 TypeScript/ESM Entry Points"; the number of TypeScript Entry Points in package.json#exports (keys with a `types` condition) is 13.');
    expect(out[0]!.fix).toBe("change the number to 13.");
  });

  it("treats N+ claims as lower bounds", async () => {
    expect(await check({ "README.md": WORDING, "site/content/components.json": components(70) })).toEqual([]);
    const out = await check({ "README.md": WORDING, "site/content/components.json": components(60) });
    expect(out.map((f) => [f.code, f.line])).toEqual([["CLAIM_MISMATCH", 3]]);
    expect(out[0]!.fix).toBe("lower the number to at most 60 or add the missing entries.");
  });

  it("derives themes from @pelen/kit/themes and icons from ICON_CATALOG", async () => {
    const out = await check({ "README.md": WORDING.replace("all 18 themes", "all 19 themes").replace("2 icons", "3 icons") });
    expect(out.map((f) => [f.code, f.fix])).toEqual([
      ["CLAIM_MISMATCH", "change the number to 18."],
      ["CLAIM_MISMATCH", "change the number to 2."],
    ]);
  });

  it("checks Chat Event counts through the api model", async () => {
    expect((await check({ "README.md": `${WORDING}Streams 3 typed Chat Events.\n` })).map((f) => f.fix)).toEqual(["change the number to 2."]);
  });

  it("reports a required claim whose pattern matches nothing", async () => {
    const dead: ClaimConfig = { id: "unicorns", pattern: /\b(\d+) unicorns\b/g, mode: "exact", required: true, describe: "unicorns", value: async () => 1 };
    const out = await check({ "README.md": WORDING }, [dead]);
    expect(out.map(pick)).toEqual([{ gate: "claims", severity: "error", code: "CLAIM_PATTERN_DEAD", file: "scripts/lib/docs-sync/config.mjs", line: undefined, column: undefined }]);
    expect(out[0]!.message).toContain('Claim "unicorns"');
    expect(await check({ "README.md": WORDING }, [{ ...dead, required: false }])).toEqual([]);
  });

  it("does not evaluate a claim's value unless some text matches", async () => {
    const throwing: ClaimConfig = { id: "x", pattern: /\b(\d+) zebras\b/g, mode: "exact", required: false, describe: "x", value: async () => { throw new Error("evaluated"); } };
    expect(await check({ "README.md": WORDING }, [throwing])).toEqual([]);
  });
});
```

In `tests/workflows.test.ts` (:530-546), remove the 15 `"@pelen/kit/…"` specifier strings from the `includesAll` list in `"documents every public entry point and the pelen setup path"`. Keep every other string, including `'@import "@pelen/kit/themes/tailwind.css"'`. Rename the test to `"documents the pelen setup path (Entry Points are checked by docs:check)"`.

- [ ] **Step 2: Run, expect failure**

```bash
npx vitest run tests/docs-sync/entry-points.test.ts tests/docs-sync/claims.test.ts
```

Expected: the stub gates return `[]`, so the `ENTRY_POINT_*` and `CLAIM_*` assertions fail.

- [ ] **Step 3: Implement**

**`gates/entry-points.mjs`.** `run(ctx)`:
1. **Inputs.** `{ ts, css } = entryPointsFromExports(ctx.packageJson.exports, ctx.packageJson.name)`.
2. **Per configured site:**
   - If `!ctx.fs.exists(site.file)`, push `ENTRY_POINT_SITE_MISSING` (`file: site.file`, message `${site.file} does not exist.`).
   - Else run `findSection`. If it returns `undefined`, push `ENTRY_POINT_SITE_MISSING` with message `Heading "${site.heading}" was not found in ${site.file}.`
   - Both use fix `restore the heading or update entryPointSites in scripts/lib/docs-sync/config.mjs.`
   - Otherwise, for each required Entry Point whose backticked specifier is missing from `section.text`, push `ENTRY_POINT_MISSING`:
     - `line: section.startLine`, `subject: specifier`
     - message: `` `${spec}` (package.json#exports "${key}") is not listed in ${file} § ${heading}. ``
     - fix: `` add `${spec}` (in backticks) to the "${heading}" section of ${file}${file.startsWith("skills/") ? ", then run `npm run skills:write`" : ""}. ``
3. **Stale scan** over every corpus document:
   - `known` = all `ts`/`css` specifiers, plus `${name}/package.json` when `exports["./package.json"]` exists. `name` is `ctx.packageJson.name ?? "@pelen/kit"`.
   - Use `collectIgnores(doc, "entry-points")`.
   - Each line runs `` line.matchAll(/@pelen\/kit((?:\/[\w.-]+)*)(\/\*)?/g) ``. Skip the match when `m[2]` is set (a glob mention).
   - `spec = "@pelen/kit" + m[1].replace(/\.+$/, "")`. If it is unknown, push `ENTRY_POINT_STALE`:
     - `column: m.index + 1`
     - message: `` `${spec}` is not an Entry Point in package.json#exports. ``
     - fix: `` use a published specifier (${[...known].map((s) => `\`${s}\``).join(", ")}) or remove the mention; glob mentions such as `@pelen/kit/x/*` are ignored. ``
     - `subject: spec`.

**`gates/claims.mjs`.** `run(ctx)`:
1. **Docs.** `docs` = corpus documents with `kind !== "source"`. Compute ignores per doc for `"claims"` and push their findings.
2. **Per claim:**
   - `re = new RegExp(claim.pattern.source, claim.pattern.flags.includes("g") ? claim.pattern.flags : claim.pattern.flags + "g")`.
   - `value` is computed at most once, lazily, on the first match.
   - Iterate the docs, their lines not in `ignored`, and `line.matchAll(re)`. Use `for` loops so `await` works.
   - For each match, `n = Number(m[1])`. It is ok when `claim.mode === "exact" ? n === value : value >= n`.
   - Otherwise push `CLAIM_MISMATCH`:
     - `file: doc.path`, `line`, `column: m.index + 1`
     - message: `Claims "${m[0]}"; ${claim.describe} is ${value}.`
     - fix: exact claims use `change the number to ${value}.`; atLeast claims use `lower the number to at most ${value} or add the missing entries.`
     - `subject: claim.id`.
3. **Dead patterns.** If `claim.required` and nothing matched, push `CLAIM_PATTERN_DEAD`:
   - `file: "scripts/lib/docs-sync/config.mjs"`
   - message: `Claim "${claim.id}" (${claim.pattern}) matched nothing in the Docs Corpus.`
   - fix: `restore the wording this claim checks, or update/remove the claim in scripts/lib/docs-sync/config.mjs.`

The column for `14 TypeScript…` in the test is 23: the claim starts at index 22 of ``"`@pelen/kit` publishes 14 …"``. Recount if the fixture wording changes.

- [ ] **Step 4: Run, expect pass**

```bash
npx vitest run tests/docs-sync/entry-points.test.ts tests/docs-sync/claims.test.ts tests/workflows.test.ts
npx eslint scripts/lib/docs-sync/gates tests/docs-sync tests/workflows.test.ts && npm run typecheck && npm test
```

- [ ] **Step 5: Commit**

```bash
git add scripts/lib/docs-sync/gates/entry-points.mjs scripts/lib/docs-sync/gates/claims.mjs tests/docs-sync/entry-points.test.ts tests/docs-sync/claims.test.ts tests/workflows.test.ts
git commit -m "feat(docs): check Entry Point listings and numeric doc claims from package.json#exports (#85)

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 6: exports-documented and coverage gates, api-model extraction, baseline seed

**Files:**
- Modify:
  - `scripts/lib/docs-sync/api-model.mjs`: replace the `createApiModel` stub. `getDocsProgram` stays.
  - `scripts/lib/docs-sync/gates/exports-documented.mjs`, `scripts/lib/docs-sync/gates/coverage.mjs`
  - `scripts/lib/docs-sync/baseline.json`: seed it.
  - `tests/skills/skills.test.ts`: in `requiredFacts.pelen` (:12-20), delete the 8 `@pelen/kit/*` strings and keep the other 5 facts. In the glossary test, delete the `for (const themeId of THEME_IDS)` loop (:236-238) and the now-unused `THEME_IDS` import.
- Test: `tests/docs-sync/exports-documented.test.ts`, `tests/docs-sync/coverage.test.ts`

**Depends on:** T2, T3 (shared `api-model.mjs` Program)
**Seat:** implementer-deep
**Glossary terms / seams preserved:**
- Docs Baseline (shrink-only) and Chat Event.
- Rule-6 sets are derived from code.
- `documentedSymbols` is the #83 hook. `exports.enforceTypes` stays `false`.

- [ ] **Step 1: Write failing tests**

`tests/docs-sync/exports-documented.test.ts`:

````ts
import { describe, expect, it } from "vitest";
import {
  DOCS_SYNC_CONFIG,
  createApiModel,
  markdown,
  type ApiModel,
  type CorpusProvider,
  type PublicExport,
} from "../../scripts/lib/docs-sync/index.mjs";
import { FIXTURE_CORPUS, findingsOf, fixtureContext, md, pick } from "./helpers.js";

const api = (exports: PublicExport[]): ApiModel => ({ exports: async () => exports, unionLiterals: async () => [] });
const E = (name: string, kind: "value" | "type" = "value"): PublicExport => ({ specifier: "@pelen/kit/fake", name, kind, file: "src/fake/index.ts", line: 1 });
const BASELINE_PATH = DOCS_SYNC_CONFIG.baselinePath;
const BASELINE = `${JSON.stringify({ version: 1, "exports-documented": { "@pelen/kit/fake": ["baselinedFn", "goneFn"] }, "ui-components": [] }, null, 2)}\n`;
const DOC = md(["# Fake", "", "Call `documentedFn()` first.", "", "```ts", 'import { fencedFn } from "@pelen/kit/fake";', "```"]);
const run = (exports: PublicExport[], files: Record<string, string> = {}, config: Record<string, unknown> = {}) =>
  findingsOf("exports-documented", fixtureContext({ "docs/fake.md": DOC, [BASELINE_PATH]: BASELINE, ...files }, { api: api(exports), config }));

describe("exports-documented gate", () => {
  it("passes documented, fenced and baselined values", async () => {
    expect(await run([E("documentedFn"), E("fencedFn"), E("baselinedFn"), E("goneFn")])).toEqual([]);
  });

  it("errors on a new undocumented value export", async () => {
    const out = await run([E("goneFn"), E("baselinedFn"), E("newFn")]);
    expect(out.map(pick)).toEqual([{ gate: "exports-documented", severity: "error", code: "EXPORT_UNDOCUMENTED", file: "src/fake/index.ts", line: 1, column: undefined }]);
    expect(out[0]!.subject).toBe("exports-documented:@pelen/kit/fake:newFn");
    expect(out[0]!.fix).toContain(BASELINE_PATH);
  });

  it("emits a notice for type-only exports unless enforceTypes is on", async () => {
    const base = [E("goneFn"), E("baselinedFn"), E("NewType", "type")];
    expect((await run(base)).map((f) => [f.severity, f.code, f.subject])).toEqual([["notice", "EXPORT_TYPE_UNDOCUMENTED", "@pelen/kit/fake"]]);
    expect((await run(base, {}, { exports: { enforceTypes: true } })).map((f) => [f.severity, f.code])).toEqual([["error", "EXPORT_UNDOCUMENTED"]]);
  });

  it("reports stale baseline entries (no longer exported, or now documented)", async () => {
    const gone = await run([E("baselinedFn")]);
    expect(gone.map(pick)).toEqual([{ gate: "exports-documented", severity: "error", code: "BASELINE_STALE", file: BASELINE_PATH, line: 6, column: undefined }]);
    expect(gone[0]!.message).toBe("Baselined `goneFn` is no longer exported from @pelen/kit/fake.");
    expect(gone[0]!.fix).toBe("run `npm run docs:check -- --prune-baseline` to shrink the baseline.");
    const documented = await run([E("baselinedFn"), E("goneFn")], { "docs/more.md": md(["Use `baselinedFn`."]) });
    expect(documented.map((f) => [f.code, f.subject])).toEqual([["BASELINE_STALE", "exports-documented:@pelen/kit/fake:baselinedFn"]]);
  });

  it("accepts documentedSymbols from a generated provider and ignores documents:false docs", async () => {
    const reference: CorpusProvider = {
      id: "reference",
      load: async () => [{ path: "site/generated/reference/fake.md", providerId: "reference", kind: "generated", text: "", flags: { snippets: false, documents: true, published: "site" }, snippets: () => [], documentedSymbols: new Set(["newFn"]) }],
    };
    expect(await run([E("goneFn"), E("baselinedFn"), E("newFn")], {}, { corpus: [...FIXTURE_CORPUS, reference] })).toEqual([]);
    const agents = markdown({ id: "agents", globs: ["AGENTS.md"], snippets: false, documents: false });
    const out = await run([E("goneFn"), E("baselinedFn"), E("newFn")], { "AGENTS.md": "Use `newFn`.\n" }, { corpus: [...FIXTURE_CORPUS, agents] });
    expect(out.map((f) => f.code)).toEqual(["EXPORT_UNDOCUMENTED"]);
  });
});

describe("api model", { timeout: 30_000 }, () => {
  const files = {
    "__fixtures__/dist/index.d.ts": 'export * from "./ai/index.js";\n',
    "__fixtures__/dist/ai/index.d.ts": [
      "export declare function createThing(): void;",
      "export declare const VALUE: 1;",
      "export interface ThingOptions { a: string }",
      'export type ChatEvent = { type: "session" } | { type: "delta"; text: string } | { type: "done" };',
      "export declare class Widget {}",
      "",
    ].join("\n"),
  };
  const packageJson = { exports: { ".": { types: "./__fixtures__/dist/index.d.ts" }, "./ai": { types: "./__fixtures__/dist/ai/index.d.ts" } } };

  it("lists exports once (root re-exports are attributed to the specific Entry Point)", async () => {
    const model = createApiModel(fixtureContext(files, { packageJson }));
    const list = [...(await model.exports())].sort((a, b) => (a.name < b.name ? -1 : 1));
    expect(list.map((e) => [e.specifier, e.name, e.kind, e.file])).toEqual([
      ["@pelen/kit/ai", "ChatEvent", "type", "__fixtures__/dist/ai/index.d.ts"],
      ["@pelen/kit/ai", "ThingOptions", "type", "__fixtures__/dist/ai/index.d.ts"],
      ["@pelen/kit/ai", "VALUE", "value", "__fixtures__/dist/ai/index.d.ts"],
      ["@pelen/kit/ai", "Widget", "value", "__fixtures__/dist/ai/index.d.ts"],
      ["@pelen/kit/ai", "createThing", "value", "__fixtures__/dist/ai/index.d.ts"],
    ]);
  });

  it("reads union discriminants", async () => {
    const model = createApiModel(fixtureContext(files, { packageJson }));
    expect(await model.unionLiterals("@pelen/kit/ai", "ChatEvent", "type")).toEqual(["session", "delta", "done"]);
  });
});
````

`tests/docs-sync/coverage.test.ts`:

```ts
import { describe, expect, it } from "vitest";
import { DOCS_SYNC_CONFIG, type ApiModel, type CoverageRule, type PublicExport } from "../../scripts/lib/docs-sync/index.mjs";
import { findingsOf, fixtureContext, md, pick } from "./helpers.js";

const BASELINE_PATH = DOCS_SYNC_CONFIG.baselinePath;
const ui = (names: [string, "value" | "type"][]): PublicExport[] => names.map(([name, kind]) => ({ specifier: "@pelen/kit/ui", name, kind, file: "src/ui/index.ts" }));
const UI_EXPORTS = ui([
  ["Button", "value"], ["ButtonProps", "type"], ["Card", "value"], ["CardProps", "type"], ["CardHeader", "value"], ["CardHeaderProps", "type"],
  ["Fancy", "value"], ["FancyProps", "type"], ["ShellLink", "value"], ["ShellLinkProps", "type"], ["cn", "value"],
]);
const entry = (slug: string, exp: string) => ({ slug, name: exp, export: exp, category: "primitives", description: "d", usage: `<${exp} />`, propsInterface: `${exp}Props` });
const COMPONENTS = JSON.stringify([entry("button", "Button"), entry("card", "Card")], null, 2);
const api = (exports: PublicExport[] = UI_EXPORTS): ApiModel => ({ exports: async () => exports, unionLiterals: async () => [] });
const uiComponents = { specifier: "@pelen/kit/ui", componentsJson: "docs/components.json", skill: "skills/pelen-ui/SKILL.md" };
const baseFiles = {
  "docs/components.json": COMPONENTS,
  "skills/pelen-ui/SKILL.md": md(["Use `Button` and `Card`."]),
  [BASELINE_PATH]: JSON.stringify({ version: 1, "exports-documented": {}, "ui-components": ["ShellLink"] }, null, 2),
};
const run = (files: Record<string, string>, coverage: CoverageRule[] = [], exports?: PublicExport[]) =>
  findingsOf("coverage", fixtureContext({ ...baseFiles, ...files }, { api: api(exports), config: { coverage, uiComponents } }));

describe("coverage gate", () => {
  it("is green for the base fixture (subparts by prefix, baselined components)", async () => {
    expect(await run({})).toEqual([]);
  });

  it("requires every Chat Event in each target, honouring GLOSSARY sections", async () => {
    const rule: CoverageRule = {
      id: "chat-events", label: "Chat Event", match: "quoted", items: async () => ["delta", "media", "brand_new"],
      targets: [{ file: "skills/pelen-chat/SKILL.md" }, { file: "GLOSSARY.md", section: "### Chat Event" }],
    };
    const out = await run({
      "skills/pelen-chat/SKILL.md": md(["Events: `delta`, `media`."]),
      "GLOSSARY.md": md(["# Glossary", "", "### Chat Event", "", "One of `delta` or `brand_new`.", "", "### Other", "", "`media` appears here only."]),
    }, [rule]);
    expect(out.map(pick)).toEqual([
      { gate: "coverage", severity: "error", code: "COVERAGE_MISSING", file: "GLOSSARY.md", line: 3, column: undefined },
      { gate: "coverage", severity: "error", code: "COVERAGE_MISSING", file: "skills/pelen-chat/SKILL.md", line: undefined, column: undefined },
    ]);
    expect(out[0]!.message).toBe('Chat Event "media" (rule chat-events) is not mentioned in GLOSSARY.md § ### Chat Event.');
    expect(out[1]!.subject).toBe("chat-events:brand_new");
    expect(out[1]!.fix).toBe("mention `brand_new` in skills/pelen-chat/SKILL.md, then run `npm run skills:write`.");
  });

  it("checks range rules by first and last item and line-scoped targets", async () => {
    const chart: CoverageRule = { id: "chart-tokens", label: "Chart token", match: "token", range: true, items: async () => Array.from({ length: 9 }, (_, i) => `--chart-${i}`), targets: [{ file: "docs/themes.md" }] };
    const themes: CoverageRule = { id: "theme-ids", label: "Theme", match: "quoted", items: async () => ["tokyo-night", "new-theme"], targets: [{ file: "README.md", line: "@pelen/kit/themes/themes.css" }] };
    const out = await run({
      "docs/themes.md": md(["`--chart-0` through `--chart-7`."]),
      "README.md": md(["| `@pelen/kit/themes/themes.css` | `tokyo-night` |", "`new-theme` elsewhere"]),
    }, [chart, themes]);
    expect(out.map((f) => [f.file, f.line, f.subject])).toEqual([
      ["README.md", 1, "theme-ids:new-theme"],
      ["docs/themes.md", undefined, "chart-tokens:--chart-8"],
    ]);
  });

  it("flags a new UI component with Props and no components.json entry", async () => {
    const out = await run({ [BASELINE_PATH]: JSON.stringify({ version: 1, "exports-documented": {}, "ui-components": ["ShellLink", "Removed"] }, null, 2) });
    expect(out.map((f) => [f.code, f.subject])).toEqual([
      ["UI_COMPONENT_UNLISTED", "ui-components::Fancy"],
      ["BASELINE_STALE", "ui-components::Removed"],
    ].sort((a, b) => (a[0]! < b[0]! ? 1 : -1)));
  });

  it("flags components.json entries that are not exported or not in the pelen-ui skill", async () => {
    const withGhost = JSON.stringify([entry("button", "Button"), entry("card", "Card"), entry("ghost", "Ghost")], null, 2);
    const out = await run({ "docs/components.json": withGhost, "skills/pelen-ui/SKILL.md": md(["Use `Button`, `Ghost`."]) });
    expect(out.map((f) => [f.code, f.file, f.line])).toEqual([
      ["COMPONENT_EXPORT_MISSING", "docs/components.json", 22],
      ["COMPONENT_EXPORT_MISSING", "docs/components.json", 26],
      ["COVERAGE_MISSING", "skills/pelen-ui/SKILL.md", undefined],
    ]);
    expect(out[2]!.subject).toBe("ui-skill:Card");
  });
});
```

Notes for the tester seat:
1. **The `UI_COMPONENT_UNLISTED` / `BASELINE_STALE` ordering test.** It relies on `sortFindings`: both have `file` values (`docs/components.json` and the baseline path) that sort `"docs/" < "scripts/"`. Write the expected array explicitly as `[["UI_COMPONENT_UNLISTED", "ui-components::Fancy"], ["BASELINE_STALE", "ui-components::Removed"]]` rather than the `.sort` expression shown.
2. **The `COMPONENT_EXPORT_MISSING` lines (22 and 26).** These are the `"export": "Ghost"` and `"propsInterface": "GhostProps"` lines of the third entry in `JSON.stringify(…, null, 2)`. Recompute them if the fixture shape changes.

- [ ] **Step 2: Run, expect failure**

```bash
npx vitest run tests/docs-sync/exports-documented.test.ts tests/docs-sync/coverage.test.ts
```

Expected:
- The gate assertions fail because the stubs return `[]`.
- The api model tests fail with `api-model exports() is implemented in T6`.

- [ ] **Step 3: Implement**

**`api-model.mjs` `createApiModel(ctx)`.**

`exports()` memoizes under `ctx.cache("api-exports", …)`:
1. Get `{ program, entryTypes }` from `getDocsProgram`, and `checker = program.getTypeChecker()`.
2. Order the specifiers with the root (`ctx.packageJson.name ?? "@pelen/kit"`) last.
3. For each specifier:
   - `sf = program.getSourceFile(entryTypes.get(spec))`. If it is missing, throw `DocsConfigError(`${spec}: ${rel} is missing. Run \`npm run build\` first.`)`.
   - `moduleSymbol = checker.getSymbolAtLocation(sf)`. Skip the specifier if it is undefined.
   - The barrel is the `types` path, rewritten from a `./dist/…` prefix to `src/…` and from `.d.ts` to `.ts`, with a fallback to `.tsx` when `.ts` does not exist. When `types` is not under `./dist/`, the barrel is the types path itself.
4. For each symbol of `checker.getExportsOfModule(moduleSymbol)`:
   - `target = sym.flags & ts.SymbolFlags.Alias ? checker.getAliasedSymbol(sym) : sym`.
   - The dedupe key is `${decl.getSourceFile().fileName}:${decl.pos}:${sym.name}`, using the first declaration.
   - `kind = target.flags & ts.SymbolFlags.Value ? "value" : "type"`.
   - `line` is the first line of the barrel text (via `ctx.fs`) matching `\b${name}\b`, plus 1. Omit it when nothing matches.
   - Emit `{ specifier, name: sym.name, kind, file, line }`.

`unionLiterals(spec, typeName, prop)`:
1. Resolve the export by name. Throw `DocsConfigError` if the Entry Point or type is missing.
2. `type = checker.getDeclaredTypeOfSymbol(target)`; the members are `type.isUnion() ? type.types : [type]`.
3. For each member: `p = checker.getPropertyOfType(m, prop)`, `t = checker.getTypeOfSymbolAtLocation(p, sf)`. Push `t.value` when `t.isStringLiteral()`.
4. Return the values in declaration order.

**`gates/exports-documented.mjs`:**

`collectDocumentedNames(docs)` builds a `Set<string>`:
- Only documents with `flags.documents` count.
- Add every entry of `documentedSymbols`.
- For `components-json` documents, add the identifiers (`/[A-Za-z_$][\w$]*/g`) in each entry's `export`, `propsInterface` and `usage`.
- For `markdown` and `generated` documents, add the identifiers in every `scanFences(text)` block's `code`. Then, on the text with all fence lines removed, add the identifiers inside each inline code span `` /`([^`\n]+)`/g ``.

`run(ctx)`:
1. **Inputs.** `exports = await (await ctx.api()).exports()`, `documented`, `baseline = ctx.baseline()["exports-documented"]`, `enforceTypes = ctx.config.exports.enforceTypes`, `baselinePath = ctx.config.baselinePath`.
2. **Per export:**
   - Track `exported[spec]` as a `Set` of names.
   - Skip it when it is documented or baselined.
   - **A type-only export with `!enforceTypes`** → notice `EXPORT_TYPE_UNDOCUMENTED`:
     - `file`, `line`, `subject: specifier`
     - message: ``Type `${name}` (${specifier}) is not documented yet.``
     - fix: `document it, or leave it to the generated API reference (#83), which will make type exports enforced.`
   - **Otherwise** → error `EXPORT_UNDOCUMENTED`:
     - message: `` `${name}` (${kind} export of ${specifier}) is not mentioned in any documentation (site pages, skills, README, GLOSSARY, components.json). ``
     - fix: `` document `${name}` where readers of ${specifier} look (inline code or a snippet in site/content or skills/), or add it to ${baselinePath} → exports-documented["${specifier}"] with a reason in the PR description. ``
     - `subject: exports-documented:${specifier}:${name}`.
3. **Stale baseline.** For each `[spec, names]` in the baseline and each name: `gone = !exported.get(spec)?.has(name)`. When `gone || documented.has(name)`, push `BASELINE_STALE`:
   - `file: baselinePath`
   - `line`: the index of the `"${spec}": [` line, then the next line containing `"${name}"`, plus 1.
   - message: if gone, ``Baselined `${name}` is no longer exported from ${spec}.``; otherwise ``Baselined `${name}` (${spec}) is now documented.``
   - fix: ``run `npm run docs:check -- --prune-baseline` to shrink the baseline.``
   - `subject` as above.

**`gates/coverage.mjs`.** Rule checks:
- **Items.** `items = rule.range ? [first, last] : all`.
- **Matching.** `quoted` tests `` new RegExp(`[\`"']${esc(item)}[\`"']`) ``. `token` tests `` new RegExp(`(?<![\\w-])${esc(item)}(?![\\w-])`) ``.
- **Scope of a target.**
  - With `section`, the scope is `findSection` and the reported line is `startLine`.
  - With `line`, the scope is the first line containing that text and the reported line is that line.
  - Otherwise the scope is the whole file and there is no line.
  - A missing file, section or line produces `COVERAGE_TARGET_MISSING`. message: `${target.file}${target.section ? ` § ${target.section}` : ""}${target.line ? ` (line containing "${target.line}")` : ""} was not found.` fix: `restore it or update the coverage targets in scripts/lib/docs-sync/config.mjs.`
- **`COVERAGE_MISSING`:**
  - message: `${rule.label} "${item}" (rule ${rule.id}) is not mentioned in ${file}${section ? ` § ${section}` : ""}.`
  - fix: ``mention `${item}` in ${file}${file.startsWith("skills/") ? ", then run `npm run skills:write`" : ""}.``
  - `subject: ${rule.id}:${item}`.

UI component checks (`ctx.config.uiComponents`):
- `exports` are those with `specifier === uiComponents.specifier`.
- A component is a value export `N` where `${N}Props` is also exported.
- `covered(N)` holds when `N` is listed as an `export`, or when `N !== e.export && N.startsWith(e.export)` for some entry.
- **`UI_COMPONENT_UNLISTED`** for an uncovered, non-baselined component:
  - `file: componentsJson`
  - message: `` `${N}` is exported from ${specifier} with `${N}Props` but has no components.json entry. ``
  - fix: `add a components.json entry for ${N} (slug, name, export, category, description, usage, propsInterface) so pelen.dev documents it, or, if it is a subpart, add "${N}" to ${baselinePath} → ui-components.`
  - `subject: ui-components::${N}`.
- **`BASELINE_STALE`** for a baselined name that is no longer a component, or is now covered:
  - `line`: the line of `"${N}"` after the `"ui-components"` line.
  - message: ``Baselined UI component `${N}` is no longer exported with a Props type.`` or ``Baselined UI component `${N}` now has a components.json entry.``
  - fix: the prune hint.
- **`COMPONENT_EXPORT_MISSING`** for each entry whose `export` or `propsInterface` is not exported:
  - `line`: the line containing `"${key}": "${value}"`.
  - message: `` components.json entry "${slug}" names ${key} `${value}`, which ${specifier} does not export. ``
  - fix: `` fix the "${key}" value or export `${value}` from src/ui/index.ts. ``
  - `subject: ${slug}:${key}`.
- **`COVERAGE_MISSING`** for each entry `export` that is not token-matched in the skill:
  - message: ``components.json component `${export}` is not mentioned in ${skill}.``
  - fix: ``mention `${export}` in ${skill}, then run `npm run skills:write`.``
  - `subject: ui-skill:${export}`.

**Seed the baseline.** This is a one-off and is not committed as a script.

```bash
npm run build
node --input-type=module -e '
import { writeFileSync } from "node:fs";
import { createRepoContext, runDocsCheck } from "./scripts/lib/docs-sync/index.mjs";
const r = await runDocsCheck(createRepoContext(process.cwd()), { gates: ["exports-documented", "coverage"] });
const b = { version: 1, "exports-documented": {}, "ui-components": [] };
for (const f of r.findings) {
  if (f.code === "EXPORT_UNDOCUMENTED") { const [, spec, name] = f.subject.split(":"); (b["exports-documented"][spec] ??= []).push(name); }
  if (f.code === "UI_COMPONENT_UNLISTED") b["ui-components"].push(f.subject.split("::")[1]);
}
for (const k of Object.keys(b["exports-documented"])) b["exports-documented"][k].sort();
b["exports-documented"] = Object.fromEntries(Object.entries(b["exports-documented"]).sort(([a], [c]) => (a < c ? -1 : 1)));
b["ui-components"].sort();
writeFileSync("scripts/lib/docs-sync/baseline.json", JSON.stringify(b, null, 2) + "\n");
console.log("values:", Object.values(b["exports-documented"]).flat().length, "ui-components:", b["ui-components"].length);'
```

Review the output. Expect about 160–180 value names; the T1 Known Models exports are included and get documented and pruned in T9. Expect about 10 UI components (e.g. `ShellLink`, `Sparkline`, `Eval*` workspace pieces). If any baselined name is an obvious documentation bug rather than intentional debt, still baseline it; T9 decides. Record the two counts in the commit message.

- [ ] **Step 4: Run, expect pass**

```bash
npx vitest run tests/docs-sync/exports-documented.test.ts tests/docs-sync/coverage.test.ts tests/skills/skills.test.ts
npx eslint scripts/lib/docs-sync tests/docs-sync tests/skills && npm run typecheck && npm test
```

- [ ] **Step 5: Commit**

```bash
git add scripts/lib/docs-sync/api-model.mjs scripts/lib/docs-sync/gates/exports-documented.mjs scripts/lib/docs-sync/gates/coverage.mjs scripts/lib/docs-sync/baseline.json tests/docs-sync/exports-documented.test.ts tests/docs-sync/coverage.test.ts tests/skills/skills.test.ts
git commit -m "feat(docs): ratchet undocumented exports and derive rule-6 coverage from code (#85)

Baseline seeded with <N> value exports and <M> UI components.

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 7: generated and site-live gates; `generateSiteArtifacts` refactor

**Files:**
- Modify: `scripts/extract-api.mjs` (`main` :94-130), `scripts/lib/docs-sync/gates/generated.mjs`, `scripts/lib/docs-sync/gates/site-live.mjs`
- Create: `scripts/extract-api.d.mts`
- Test: `tests/docs-sync/generated.test.ts`, `tests/docs-sync/site-live.test.ts`

**Depends on:** T2
**Seat:** implementer
**Glossary terms / seams preserved:**
- The `extract-api.mjs` CLI output stays byte-identical and still writes `site/generated/`.
- `scripts/lib/site-docs.mjs` is untouched.
- #83 adds a generator entry and no gate edits.
- `site-live` stays `defaultOn: false`.

- [ ] **Step 1: Write failing tests**

`tests/docs-sync/generated.test.ts`:

```ts
import { existsSync, readFileSync, statSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { generateSiteArtifacts } from "../../scripts/extract-api.mjs";
import type { ExecResult, GeneratorConfig } from "../../scripts/lib/docs-sync/index.mjs";
import { findingsOf, fixtureContext, pick } from "./helpers.js";

const SKILLS: GeneratorConfig = { id: "skills-bundle", kind: "exec", command: ["node", "scripts/build-skills.mjs", "--check"], file: "src/skills/data.ts", fix: "run `npm run skills:write` and commit src/skills/data.ts" };
const run = (generators: GeneratorConfig[], exec?: (cmd: readonly string[]) => Promise<ExecResult>) =>
  findingsOf("generated", fixtureContext({}, { config: { generators }, ...(exec ? { exec } : {}) }));

describe("generated gate", () => {
  it("reports a failing --check generator with its stderr and fix", async () => {
    const out = await run([SKILLS], async () => ({ code: 1, stdout: "", stderr: "src/skills/data.ts is out of date. Run `npm run skills:write`.\n" }));
    expect(out.map(pick)).toEqual([{ gate: "generated", severity: "error", code: "GENERATED_OUT_OF_DATE", file: "src/skills/data.ts", line: undefined, column: undefined }]);
    expect(out[0]!.message).toBe("skills-bundle: `node scripts/build-skills.mjs --check` exited 1: src/skills/data.ts is out of date. Run `npm run skills:write`.");
    expect(out[0]!.fix).toBe(SKILLS.fix);
  });

  it("passes a clean --check generator", async () => {
    expect(await run([SKILLS], async () => ({ code: 0, stdout: "ok", stderr: "" }))).toEqual([]);
  });

  it("detects nondeterministic output and names the first differing line", async () => {
    let n = 0;
    const flaky: GeneratorConfig = { id: "site-artifacts", kind: "deterministic", outDir: "site/generated", generate: async () => new Map([["api.json", "{}\n"], ["llms.txt", `# pelen\nbuild ${n++}\n`]]) };
    const out = await run([flaky]);
    expect(out.map(pick)).toEqual([{ gate: "generated", severity: "error", code: "GENERATED_NONDETERMINISTIC", file: "site/generated/llms.txt", line: 2, column: undefined }]);
    expect(out[0]!.message).toBe('site-artifacts produced different output for llms.txt on two runs (line 2: "build 0" vs "build 1").');
  });

  it("reports a file present in only one run at line 1, and a throwing generator", async () => {
    let first = true;
    const partial: GeneratorConfig = { id: "g", kind: "deterministic", outDir: "out", generate: async () => { const m = new Map([["a.txt", "a\n"]]); if (!first) m.set("b.txt", "b\n"); first = false; return m; } };
    expect((await run([partial])).map((f) => [f.code, f.file, f.line])).toEqual([["GENERATED_NONDETERMINISTIC", "out/b.txt", 1]]);
    const broken: GeneratorConfig = { id: "g", kind: "deterministic", outDir: "out", generate: async () => { throw new Error("props interfaces not exported from src/ui/index.ts: XProps"); } };
    const out = await run([broken]);
    expect(out.map((f) => [f.code, f.file])).toEqual([["GENERATED_FAILED", "out"]]);
    expect(out[0]!.message).toContain("XProps");
  });

  it("generateSiteArtifacts is deterministic and writes nothing", async () => {
    const repoRoot = process.cwd();
    const marker = resolve(repoRoot, "site/generated/llms.txt");
    const before = existsSync(marker) ? statSync(marker).mtimeMs : undefined;
    const skills = (await import("../../dist/skills/index.js")).PELEN_SKILLS;
    const a = await generateSiteArtifacts({ loadSkills: async () => skills });
    const b = await generateSiteArtifacts({ loadSkills: async () => skills });
    expect([...a.keys()].sort()).toEqual([...b.keys()].sort());
    for (const [key, value] of a) expect(b.get(key), key).toBe(value);
    const first = (JSON.parse(readFileSync(resolve(repoRoot, "site/content/components.json"), "utf8")) as { slug: string }[])[0]!.slug;
    for (const key of ["api.json", "llms.txt", "llms-full.txt", `docs/components/${first}.md`]) expect(a.has(key), key).toBe(true);
    expect(a.get("llms.txt")).toContain("https://pelen.dev/");
    expect(existsSync(marker) ? statSync(marker).mtimeMs : undefined).toBe(before);
  }, 60_000);
});
```

`tests/docs-sync/site-live.test.ts`:

```ts
import { describe, expect, it } from "vitest";
import { GATES, type GeneratorConfig } from "../../scripts/lib/docs-sync/index.mjs";
import { findingsOf, fixtureContext, pick } from "./helpers.js";

const ARTIFACTS = new Map([["llms.txt", "# pelen\nA\n"], ["llms-full.txt", "full\n"]]);
const generators: GeneratorConfig[] = [{ id: "site-artifacts", kind: "deterministic", outDir: "site/generated", generate: async () => ARTIFACTS }];
const siteLive = { baseUrl: "https://pelen.dev/", files: ["llms.txt"], retryDelayMs: 30_000, generator: "site-artifacts" };

function fakeFetch(bodies: (string | number | Error)[]) {
  const urls: string[] = [];
  const fn = (async (input: string | URL | Request) => {
    urls.push(String(input));
    const next = bodies.shift();
    if (next instanceof Error) throw next;
    if (typeof next === "number") return new Response("", { status: next });
    return new Response(next ?? "", { status: 200 });
  }) as typeof fetch;
  return { fn, urls };
}
async function live(bodies: (string | number | Error)[]) {
  const sleeps: number[] = [];
  const fetcher = fakeFetch(bodies);
  const out = await findingsOf("site-live", fixtureContext({}, {
    now: new Date("2026-12-14T06:17:00Z"), fetch: fetcher.fn, sleep: async (ms) => { sleeps.push(ms); },
    config: { generators, siteLive },
  }));
  return { out, sleeps, urls: fetcher.urls };
}

describe("site-live gate", () => {
  it("is off by default", () => {
    expect(GATES.find((g) => g.id === "site-live")!.defaultOn).toBe(false);
  });

  it("reports SITE_STALE when two cache-busted fetches 30 s apart both differ", async () => {
    const { out, sleeps, urls } = await live(["# pelen\nOLD\n", "# pelen\nOLD\n"]);
    expect(out.map(pick)).toEqual([{ gate: "site-live", severity: "error", code: "SITE_STALE", file: "site/generated/llms.txt", line: 2, column: undefined }]);
    expect(out[0]!.message).toContain("https://pelen.dev/llms.txt");
    expect(out[0]!.fix).toBe("pelen.dev is behind main: re-run the Pages workflow (workflow_dispatch); see `.agents/skills/pelen-site-deploy`.");
    expect(sleeps).toEqual([30_000]);
    expect(urls).toHaveLength(2);
    for (const url of urls) expect(url).toMatch(/^https:\/\/pelen\.dev\/llms\.txt\?docs-drift=\d+-[12]$/);
  });

  it("passes when the second fetch matches, or the first", async () => {
    expect((await live(["stale\n", "# pelen\nA\n"])).out).toEqual([]);
    const first = await live(["# pelen\nA\n"]);
    expect(first.out).toEqual([]);
    expect(first.sleeps).toEqual([]);
  });

  it("downgrades network and HTTP failures to SITE_UNREACHABLE warnings", async () => {
    expect((await live([new Error("getaddrinfo ENOTFOUND")])).out.map((f) => [f.severity, f.code])).toEqual([["warning", "SITE_UNREACHABLE"]]);
    expect((await live([503])).out.map((f) => [f.severity, f.code])).toEqual([["warning", "SITE_UNREACHABLE"]]);
  });
});
```

- [ ] **Step 2: Run, expect failure**

```bash
npm run build && npx vitest run tests/docs-sync/generated.test.ts tests/docs-sync/site-live.test.ts
```

Expected:
- `generateSiteArtifacts` is not exported (`SyntaxError: … does not provide an export named 'generateSiteArtifacts'`).
- The stub gates return `[]`.

- [ ] **Step 3: Implement**

Before editing, snapshot the current output to compare against later. The `$SCRATCH` directory is any empty temp directory, e.g. `mktemp -d`.

```bash
npm run build && node scripts/extract-api.mjs && rm -rf "$SCRATCH/generated-before" && cp -r site/generated "$SCRATCH/generated-before"
```

In `scripts/extract-api.mjs`, add `generateSiteArtifacts` and turn `main` into a writer. `dirname` is already imported.

```js
/**
 * Builds every site/generated artifact in memory, without touching the filesystem.
 * @param {{ baseUrl?: string, loadSkills?: () => Promise<readonly { name: string; description: string; content: string }[]> }} [options]
 * @returns {Promise<Map<string, string>>} relative path (under site/generated/) → file content
 */
export async function generateSiteArtifacts({ baseUrl = DEFAULT_SITE_URL, loadSkills } = {}) {
  const components = readComponents();
  const docs = readDocs();
  const skills = loadSkills
    ? (await loadSkills()).map((skill) => ({ name: skill.name, description: skill.description, content: skill.content }))
    : await readSkills();
  const api = extractApi(resolve(repoRoot, "src/ui/index.ts"));
  const missing = components.filter((component) => !api[component.propsInterface]);
  if (missing.length > 0) {
    throw new Error(`props interfaces not exported from src/ui/index.ts: ${missing.map((c) => c.propsInterface).join(", ")}`);
  }
  /** @type {Map<string, string>} */
  const files = new Map();
  files.set("api.json", `${JSON.stringify(api, null, 2)}\n`);
  for (const component of components) files.set(`docs/components/${component.slug}.md`, renderComponentMarkdown(component, api));
  files.set("llms.txt", buildLlmsTxt({ baseUrl, docs, components, skills }));
  files.set("llms-full.txt", buildLlmsFull({ docs, components, api, skills }));
  return files;
}

export async function main() {
  if (!existsSync(resolve(repoRoot, "dist/ui/index.jsx")) || !existsSync(resolve(repoRoot, "dist/skills/index.js"))) {
    console.error("extract-api: dist/ is missing. Run `npm run build` first.");
    process.exit(1);
  }
  const baseUrl = process.env.PELEN_SITE_URL || DEFAULT_SITE_URL;
  let files;
  try {
    files = await generateSiteArtifacts({ baseUrl });
  } catch (error) {
    console.error(`extract-api: ${/** @type {Error} */ (error).message}`);
    process.exit(1);
  }
  rmSync(generatedDir, { recursive: true, force: true });
  mkdirSync(resolve(generatedDir, "docs/components"), { recursive: true });
  for (const [rel, content] of files) {
    mkdirSync(dirname(resolve(generatedDir, rel)), { recursive: true });
    writeFileSync(resolve(generatedDir, rel), content);
  }
  const propsCount = Object.keys(JSON.parse(/** @type {string} */ (files.get("api.json")))).length;
  const componentPages = [...files.keys()].filter((key) => key.startsWith("docs/components/")).length;
  console.log(
    `extract-api: ${propsCount} props interfaces, ${componentPages} component pages, ${readDocs().length} docs, ${(await readSkills()).length} skills -> site/generated/`,
  );
}
```

`scripts/extract-api.d.mts`:

```ts
import type { ComponentEntry, DocPage, SkillDoc } from "./lib/site-docs.d.mts";
export declare const DEFAULT_SITE_URL: string;
export function readDocs(): DocPage[];
export function readComponents(): ComponentEntry[];
export function readSkills(): Promise<SkillDoc[]>;
export function generateSiteArtifacts(options?: {
  baseUrl?: string;
  loadSkills?: () => Promise<readonly { name: string; description: string; content: string }[]>;
}): Promise<Map<string, string>>;
export function main(): Promise<void>;
```

`gates/generated.mjs` exports `generatedGate`, `getGeneratedArtifacts(ctx, generator)` and `firstDifference(a, b)`.

```js
// @ts-check
/** First run is memoized so site-live reuses it. @param {import("../index.d.mts").DocsSyncContext} ctx @param {Extract<import("../index.d.mts").GeneratorConfig, { kind: "deterministic" }>} g */
export const getGeneratedArtifacts = (ctx, g) => ctx.cache(`generated:${g.id}`, () => g.generate(ctx));
/** @param {ReadonlyMap<string, string>} a @param {ReadonlyMap<string, string>} b */
export function firstDifference(a, b) {
  for (const path of [...new Set([...a.keys(), ...b.keys()])].sort()) {
    const x = a.get(path), y = b.get(path);
    if (x === y) continue;
    if (x === undefined || y === undefined) return { path, line: 1, a: x ?? "<missing>", b: y ?? "<missing>" };
    const la = x.split("\n"), lb = y.split("\n");
    for (let i = 0; i < Math.max(la.length, lb.length); i++) if (la[i] !== lb[i]) return { path, line: i + 1, a: la[i] ?? "", b: lb[i] ?? "" };
  }
  return undefined;
}
const trunc = (/** @type {string} */ s, n = 80) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);
```

`run(ctx)` walks each generator:
- **`exec` kind.** If there is no `ctx.exec`, throw `DocsConfigError("generated: this context cannot run commands")`. Run `r = await ctx.exec(g.command)`. When `r.code !== 0`, push `GENERATED_OUT_OF_DATE`:
  - `file: g.file`, `fix: g.fix`, `subject: g.id`
  - message: ``${g.id}: `${g.command.join(" ")}` exited ${r.code}: ${trunc((r.stderr || r.stdout || "no output").trim(), 500)}``
- **`deterministic` kind.** Compute `a = await getGeneratedArtifacts(ctx, g)` and `b = await g.generate(ctx)` inside a `try`.
  - If either throws, push `GENERATED_FAILED`: `file: g.outDir`, message `${g.id}: generator threw: ${err.message}`, fix ``run `npm run site:build` locally to see the full error and fix the source it names.``
  - Else run `diff = firstDifference(a, b)`. If there is a diff, push `GENERATED_NONDETERMINISTIC`:
    - `file: ${g.outDir}/${diff.path}`, `line: diff.line`, `subject: g.id`
    - message: `${g.id} produced different output for ${diff.path} on two runs (line ${diff.line}: ${JSON.stringify(trunc(diff.a))} vs ${JSON.stringify(trunc(diff.b))}).`
    - fix: `remove timestamps, random values, absolute paths and unordered iteration from the generator so the same inputs give byte-identical output.`

`gates/site-live.mjs` (`defaultOn: false`):
1. **Inputs.**
   - `cfg = ctx.config.siteLive`.
   - `gen` = the generator with `id === cfg.generator && kind === "deterministic"`. If it is missing, throw `DocsConfigError`.
   - If `!ctx.fetch`, throw `DocsConfigError("site-live: no fetch available")`.
   - `artifacts = await getGeneratedArtifacts(ctx, gen)`.
2. **Fetching a file at a given attempt:**
   - `url = new URL(file, cfg.baseUrl)` and `url.searchParams.set("docs-drift", `${ctx.now.getTime()}-${attempt}`)`. `URL` comes from `node:url`.
   - Call `ctx.fetch(url.href, { headers: { "cache-control": "no-cache" } })`.
   - A non-ok response gives `{ error: `HTTP ${res.status}` }`. A thrown error gives `{ error: err.message }`.
3. **Per file in `cfg.files`:**
   - `expected = artifacts.get(file)`. If it is missing, throw `DocsConfigError`.
   - Fetch attempt 1. On error, push `SITE_UNREACHABLE` and continue. On a match, continue.
   - Otherwise `await ctx.sleep(cfg.retryDelayMs)` and fetch attempt 2, with the same error and match handling.
   - If it still differs, compute `d = firstDifference(new Map([[file, live]]), new Map([[file, expected]]))` and push `SITE_STALE` (error):
     - `file: ${gen.outDir}/${file}`, `line: d.line`, `subject: file`
     - message: `${url.origin}${url.pathname} differs from main at line ${d.line} (live: ${JSON.stringify(trunc(d.a))}, main: ${JSON.stringify(trunc(d.b))}).`
     - fix: ``pelen.dev is behind main: re-run the Pages workflow (workflow_dispatch); see `.agents/skills/pelen-site-deploy`.``
4. **`SITE_UNREACHABLE` (warning).**
   - `file: ${gen.outDir}/${file}`
   - message: `Could not fetch ${url.origin}${url.pathname}: ${error}.`
   - fix: `retry later; if pelen.dev stays unreachable, check the Cloudflare Pages project (see .agents/skills/pelen-site-deploy).`

- [ ] **Step 4: Run, expect pass, and prove byte-identical output**

```bash
npm run build && npx vitest run tests/docs-sync/generated.test.ts tests/docs-sync/site-live.test.ts
node scripts/extract-api.mjs && diff -r "$SCRATCH/generated-before" site/generated && echo IDENTICAL
npx eslint scripts/extract-api.mjs scripts/lib/docs-sync tests/docs-sync && npm run typecheck && npm test && npm run site:build
```

Expected:
- Green.
- `IDENTICAL` is printed.
- `npm run site:build` passes and its `extract-api` log line is unchanged.

- [ ] **Step 5: Commit**

```bash
git add scripts/extract-api.mjs scripts/extract-api.d.mts scripts/lib/docs-sync/gates/generated.mjs scripts/lib/docs-sync/gates/site-live.mjs tests/docs-sync/generated.test.ts tests/docs-sync/site-live.test.ts
git commit -m "feat(docs): check generated artifacts and live pelen.dev against main (#85)

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 8: pages.yml coverage, docs-drift workflow and drift reporter

**Files:**
- Modify: `.github/workflows/pages.yml` (:13 and :28: `"scripts/lib/site-docs.*"` → `"scripts/lib/**"`), `tests/workflows.test.ts` (types :12-47, pages test :166-181, plus new tests)
- Create: `.github/workflows/docs-drift.yml`, `scripts/docs-drift-report.mjs`, `scripts/docs-drift-report.d.mts`
- Test: `tests/docs-sync/drift-report.test.ts`, `tests/workflows.test.ts`

**Depends on:** T2 (report format, `matchesAnyGlob`), T5 (same `tests/workflows.test.ts`; run after it)
**Seat:** implementer
**Glossary terms / seams preserved:**
- Docs Drift Report.
- Secrets: only `github.token`. There is no `NPM_TOKEN` or Cloudflare token (AGENTS.md hard rules).
- `release.yml` is untouched.
- This task does **not** add the `ci.yml` step; that lands in T9.

- [ ] **Step 1: Write failing tests**

`tests/docs-sync/drift-report.test.ts`:

```ts
import { describe, expect, it } from "vitest";
import { lastFingerprint, planDriftIssueAction, renderDriftBody, runDriftReport } from "../../scripts/docs-drift-report.mjs";
import type { DocsCheckReport, DocsFinding } from "../../scripts/lib/docs-sync/index.mjs";

const RUN = "https://github.com/DennisLoska/pelen/actions/runs/42";
const err = (o: Partial<DocsFinding> = {}): DocsFinding => ({
  gate: "model-ids", severity: "error", code: "MODEL_DEPRECATED", file: "site/content/ai.md", line: 14,
  message: "`gpt-4o-mini` | deprecated", fix: "replace with `gpt-6-luna`", ...o,
});
const report = (findings: DocsFinding[], fingerprint = "a".repeat(64)): DocsCheckReport => ({
  version: 1, ok: !findings.some((f) => f.severity === "error"), startedAt: "2026-12-14T06:17:00.000Z",
  summary: { errors: findings.filter((f) => f.severity === "error").length, warnings: findings.filter((f) => f.severity === "warning").length, notices: 0 },
  gates: [], findings, fingerprint,
});
const issue = (number: number, body: string, comments: string[] = []) => ({ number, body, comments: comments.map((c) => ({ body: c })) });

describe("planDriftIssueAction", () => {
  it("creates an issue with a findings table and fingerprint marker", () => {
    const plan = planDriftIssueAction({ report: report([err()]), openIssues: [], runUrl: RUN });
    expect(plan).toMatchObject({ action: "create", title: "Docs drift detected" });
    const body = (plan as { body: string }).body;
    expect(body).toContain("| error | model-ids | `site/content/ai.md:14` | `gpt-4o-mini` \\| deprecated | replace with `gpt-6-luna` |");
    expect(body).toContain(`<!-- docs-drift:fingerprint=${"a".repeat(64)} -->`);
    expect(body).toContain(RUN);
  });

  it("comments on the oldest open issue when the fingerprint changed, and skips when unchanged", () => {
    const open = [issue(9, "x"), issue(7, `<!-- docs-drift:fingerprint=${"b".repeat(64)} -->`)];
    expect(planDriftIssueAction({ report: report([err()]), openIssues: open, runUrl: RUN })).toMatchObject({ action: "comment", issue: 7 });
    const same = [issue(7, `<!-- docs-drift:fingerprint=${"b".repeat(64)} -->`, [`<!-- docs-drift:fingerprint=${"a".repeat(64)} -->`])];
    expect(planDriftIssueAction({ report: report([err()]), openIssues: same, runUrl: RUN })).toEqual({ action: "skip", issue: 7, reason: "same fingerprint as the last report" });
    expect(lastFingerprint(same[0]!)).toBe("a".repeat(64));
  });

  it("closes the open issue when green, and does nothing when green without one", () => {
    expect(planDriftIssueAction({ report: report([]), openIssues: [issue(7, "x")], runUrl: RUN })).toEqual({ action: "close", issue: 7, body: `Docs drift resolved by ${RUN}.` });
    expect(planDriftIssueAction({ report: report([]), openIssues: [], runUrl: RUN })).toEqual({ action: "none" });
  });

  it("reports a crashed docs:check run", () => {
    const plan = planDriftIssueAction({ report: null, openIssues: [], runUrl: RUN }) as { action: string; body: string };
    expect(plan.action).toBe("create");
    expect(plan.body).toContain("did not produce a report");
    expect(plan.body).toContain("<!-- docs-drift:fingerprint=docs-check-crashed -->");
  });

  it("caps the table at 100 rows", () => {
    const body = renderDriftBody(report(Array.from({ length: 150 }, (_, i) => err({ line: i + 1 }))), RUN);
    expect(body.match(/^\| error \|/gm)).toHaveLength(100);
    expect(body).toContain("…and 50 more findings; see the run log.");
  });
});

describe("runDriftReport", () => {
  const env = { GITHUB_SERVER_URL: "https://github.com", GITHUB_REPOSITORY: "DennisLoska/pelen", GITHUB_RUN_ID: "42" };
  it("calls gh shell-free: label, list, create", async () => {
    const calls: string[][] = [];
    const gh = async (args: readonly string[]) => {
      calls.push([...args]);
      return { code: 0, stdout: args[0] === "issue" && args[1] === "list" ? "[]" : "", stderr: "" };
    };
    const result = await runDriftReport({ reportPath: "r.json", env, gh, readFile: () => JSON.stringify(report([err()])) });
    expect(calls.map((c) => c.slice(0, 2))).toEqual([["label", "create"], ["issue", "list"], ["issue", "create"]]);
    expect(calls[0]).toEqual(expect.arrayContaining(["docs-drift", "--force"]));
    expect(calls[1]).toEqual(["issue", "list", "--label", "docs-drift", "--state", "open", "--json", "number,body,comments", "--limit", "20"]);
    expect(calls[2]).toEqual(expect.arrayContaining(["--title", "Docs drift detected", "--label", "docs-drift"]));
    expect(result).toMatchObject({ plan: { action: "create" }, exitCode: 1 });
  });

  it("closes with comment + close when green and exits 0", async () => {
    const calls: string[][] = [];
    const gh = async (args: readonly string[]) => {
      calls.push([...args]);
      return { code: 0, stdout: args[1] === "list" ? JSON.stringify([issue(7, "x")]) : "", stderr: "" };
    };
    const result = await runDriftReport({ reportPath: "r.json", env, gh, readFile: () => JSON.stringify(report([])) });
    expect(calls.slice(2)).toEqual([["issue", "comment", "7", "--body", `Docs drift resolved by ${"https://github.com/DennisLoska/pelen/actions/runs/42"}.`], ["issue", "close", "7", "--reason", "completed"]]);
    expect(result.exitCode).toBe(0);
  });

  it("throws with gh stderr when a gh call fails", async () => {
    const gh = async () => ({ code: 1, stdout: "", stderr: "HTTP 403: Resource not accessible" });
    await expect(runDriftReport({ reportPath: "r.json", env, gh, readFile: () => "{}" })).rejects.toThrow(/HTTP 403/);
  });
});
```

`tests/workflows.test.ts` changes:
1. Extend the interfaces:
   - `WorkflowFile.on` gets `schedule?: { cron?: string }[]`.
   - `WorkflowStep` gets `"continue-on-error"?: boolean`.
2. In the pages test, change `"scripts/lib/site-docs.*"` to `"scripts/lib/**"` in `expectedPaths`.
3. Add these imports and tests:

```ts
import { existsSync } from "node:fs";
import { dirname as dirnameOf, relative } from "node:path";
import { matchesAnyGlob } from "../scripts/lib/docs-sync/index.mjs";

const toRepoPath = (abs: string) => relative(repoRoot, abs).split("\\").join("/");
function collectSiteBuildInputs(): string[] {
  const pkg = JSON.parse(readRepoFile("package.json")) as { scripts: Record<string, string> };
  const commands = `${pkg.scripts.build} && ${pkg.scripts["site:build"]}`;
  const inputs = new Set<string>(["site/vite.config.ts", "src/index.ts", "skills/pelen/SKILL.md", "package.json", "package-lock.json"]);
  for (const m of commands.matchAll(/-p ([\w./-]+\.json)/g)) inputs.add(m[1]!);
  const queue = [...commands.matchAll(/node (scripts\/[\w./-]+\.mjs)/g)].map((m) => m[1]!);
  const seen = new Set<string>();
  while (queue.length > 0) {
    const file = queue.shift()!;
    if (seen.has(file)) continue;
    seen.add(file);
    inputs.add(file);
    for (const m of readRepoFile(file).matchAll(/(?:from\s+|import\s*\(\s*|import\s+)["'](\.{1,2}\/[^"']+)["']/g)) {
      const target = toRepoPath(resolve(repoRoot, dirnameOf(file), m[1]!));
      if (target.startsWith("dist/") || !existsSync(resolve(repoRoot, target))) continue;
      if (target.endsWith(".mjs")) queue.push(target);
      else inputs.add(target);
    }
  }
  for (const m of readRepoFile("site/vite.config.ts").matchAll(/new URL\(\s*["'](\.\.\/[^"']+)["']/g)) {
    const target = toRepoPath(resolve(repoRoot, "site", m[1]!)).replace(/\/$/, "");
    if (target !== "dist" && !target.startsWith("dist/")) inputs.add(target);
  }
  return [...inputs].sort();
}
const uncovered = (inputs: string[], globs: string[]) => inputs.filter((input) => !matchesAnyGlob(input, globs));

it("pages.yml paths cover every input of `npm run build` and `npm run site:build`", () => {
  const pages = readWorkflow(".github/workflows/pages.yml");
  const inputs = collectSiteBuildInputs();
  expect(inputs).toEqual(expect.arrayContaining(["scripts/extract-api.mjs", "scripts/lib/site-docs.mjs", "scripts/site-postbuild.mjs", "tsconfig.build.json"]));
  for (const trigger of [pages.on?.push?.paths, pages.on?.pull_request?.paths]) {
    expect(uncovered(inputs, trigger ?? []), "add these to pages.yml paths (push and pull_request) and to the expected list above").toEqual([]);
  }
  // Seeded drift: dropping scripts/lib/** must be caught.
  expect(uncovered(inputs, (pages.on?.push?.paths ?? []).filter((p) => p !== "scripts/lib/**"))).toContain("scripts/lib/site-docs.mjs");
});

it("runs a weekly docs drift check on main that files a deduplicated issue with only the GitHub token", () => {
  const raw = readRepoFile(".github/workflows/docs-drift.yml");
  const wf = readWorkflow(".github/workflows/docs-drift.yml");
  expect(wf.on?.schedule).toEqual([{ cron: "17 6 * * 1" }]);
  expect(wf.on).toHaveProperty("workflow_dispatch");
  expect(wf.on?.push).toBeUndefined();
  expect(wf.on?.pull_request).toBeUndefined();
  expect(wf.permissions).toEqual({ contents: "read", issues: "write" });
  expect(wf.concurrency).toEqual({ group: "docs-drift", "cancel-in-progress": false });
  expect(raw).not.toMatch(/secrets\./);
  const job = wf.jobs?.drift;
  expect(job?.if).toBe("github.repository == 'DennisLoska/pelen'");
  const steps = job?.steps ?? [];
  const checkout = steps.find((s) => s.uses?.startsWith("actions/checkout@"));
  expect(checkout?.with).toMatchObject({ ref: "main", "persist-credentials": false });
  const runs = steps.map((s) => s.run?.trim() ?? "");
  const idx = (cmd: string) => runs.indexOf(cmd);
  expect(idx("npm ci")).toBeGreaterThanOrEqual(0);
  expect(idx("npm run build")).toBeGreaterThan(idx("npm ci"));
  expect(idx("npm run site:build")).toBeGreaterThan(idx("npm run build"));
  const check = steps.find((s) => s.id === "check");
  expect(check?.run?.trim()).toBe("node scripts/docs-check.mjs --json --live > docs-check.json");
  expect(check?.["continue-on-error"]).toBe(true);
  const report = steps.find((s) => s.run?.trim() === "node scripts/docs-drift-report.mjs docs-check.json");
  expect(report?.env).toEqual({ GH_TOKEN: "${{ github.token }}", GH_REPO: "${{ github.repository }}" });
  expect(steps.indexOf(report!)).toBeGreaterThan(steps.indexOf(check!));
});
```

- [ ] **Step 2: Run, expect failure**

```bash
npx vitest run tests/docs-sync/drift-report.test.ts tests/workflows.test.ts
```

Expected:
- The drift-report module fails to load.
- The pages paths do not yet contain `scripts/lib/**` (exact list mismatch).
- `docs-drift.yml` is missing (`ENOENT`).

- [ ] **Step 3: Implement**

In `pages.yml`, replace `"scripts/lib/site-docs.*"` with `"scripts/lib/**"` in both `push.paths` and `pull_request.paths`.

`.github/workflows/docs-drift.yml`:

```yaml
name: Docs drift

on:
  schedule:
    - cron: "17 6 * * 1"
  workflow_dispatch: {}

permissions:
  contents: read
  issues: write

concurrency:
  group: docs-drift
  cancel-in-progress: false

jobs:
  drift:
    name: Docs drift on main
    if: github.repository == 'DennisLoska/pelen'
    runs-on: ubuntu-latest
    steps:
      - name: Checkout main
        uses: actions/checkout@v4
        with:
          ref: main
          persist-credentials: false

      - name: Setup Node.js 24
        uses: actions/setup-node@v4
        with:
          node-version: 24
          cache: npm

      - name: Install dependencies
        run: npm ci

      - name: Build
        run: npm run build

      - name: Build docs site
        env:
          PELEN_BASE: /
          PELEN_SITE_URL: https://pelen.dev/
        run: npm run site:build

      - name: Check docs/code sync (including live pelen.dev)
        id: check
        continue-on-error: true
        run: node scripts/docs-check.mjs --json --live > docs-check.json

      - name: Report docs drift
        env:
          GH_TOKEN: ${{ github.token }}
          GH_REPO: ${{ github.repository }}
        run: node scripts/docs-drift-report.mjs docs-check.json
```

`scripts/docs-drift-report.mjs`:

```js
// @ts-check
import { execFile } from "node:child_process";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

export const DRIFT_LABEL = "docs-drift";
export const DRIFT_TITLE = "Docs drift detected";
const MARKER = /<!-- docs-drift:fingerprint=([\w-]+) -->/g;
const MAX_ROWS = 100;
const cell = (/** @type {string} */ s) => s.replace(/\|/g, "\\|").replace(/\r?\n/g, "<br>");

/** @param {{ body?: string | null; comments?: { body?: string | null }[] }} issue */
export function lastFingerprint(issue) {
  let fp;
  for (const text of [issue.body ?? "", ...(issue.comments ?? []).map((c) => c.body ?? "")]) for (const m of text.matchAll(MARKER)) fp = m[1];
  return fp;
}

/** @param {import("./lib/docs-sync/index.d.mts").DocsCheckReport | null} report @param {string} runUrl */
export function renderDriftBody(report, runUrl) {
  if (!report) {
    return [
      "## Docs drift on `main`", "",
      `\`docs:check\` did not produce a report (it exited with a usage or configuration failure). See the [run log](${runUrl}).`, "",
      "<!-- docs-drift:fingerprint=docs-check-crashed -->", "",
    ].join("\n");
  }
  const rows = report.findings.filter((f) => f.severity !== "notice")
    .sort((a, b) => (a.severity === b.severity ? 0 : a.severity === "error" ? -1 : 1));
  const shown = rows.slice(0, MAX_ROWS);
  return [
    "## Docs drift on `main`", "",
    `\`npm run docs:check\` found ${report.summary.errors} error(s) and ${report.summary.warnings} warning(s) in the [scheduled run](${runUrl}).`, "",
    "| Severity | Gate | Location | Problem | Fix |", "| --- | --- | --- | --- | --- |",
    ...shown.map((f) => `| ${f.severity} | ${f.gate} | \`${f.file}${f.line ? `:${f.line}` : ""}\` | ${cell(f.message)} | ${cell(f.fix)} |`),
    ...(rows.length > MAX_ROWS ? ["", `_…and ${rows.length - MAX_ROWS} more findings; see the run log._`] : []),
    "", "Reproduce locally: `npm run build && npm run docs:check` (add `--live` to compare pelen.dev).", "",
    `<!-- docs-drift:fingerprint=${report.fingerprint} -->`, "",
  ].join("\n");
}

/** @param {{ report: import("./lib/docs-sync/index.d.mts").DocsCheckReport | null; openIssues: readonly { number: number; body?: string | null; comments?: { body?: string | null }[] }[]; runUrl: string }} input */
export function planDriftIssueAction({ report, openIssues, runUrl }) {
  const issue = [...openIssues].sort((a, b) => a.number - b.number)[0];
  if (report && report.ok) return issue ? { action: "close", issue: issue.number, body: `Docs drift resolved by ${runUrl}.` } : { action: "none" };
  const fingerprint = report ? report.fingerprint : "docs-check-crashed";
  const body = renderDriftBody(report, runUrl).slice(0, 60_000);
  if (!issue) return { action: "create", title: DRIFT_TITLE, body };
  if (lastFingerprint(issue) === fingerprint) return { action: "skip", issue: issue.number, reason: "same fingerprint as the last report" };
  return { action: "comment", issue: issue.number, body };
}

/** @param {readonly string[]} args @returns {Promise<{ code: number; stdout: string; stderr: string }>} */
const execGh = (args) => new Promise((done) => {
  execFile("gh", [...args], { maxBuffer: 16 * 1024 * 1024 }, (error, stdout, stderr) =>
    done({ code: error ? (typeof error.code === "number" ? error.code : 1) : 0, stdout: String(stdout), stderr: String(stderr) }));
});

/** @param {{ reportPath: string; env?: Record<string, string | undefined>; gh?: (args: readonly string[]) => Promise<{ code: number; stdout: string; stderr: string }>; readFile?: (path: string) => string }} options */
export async function runDriftReport({ reportPath, env = process.env, gh = execGh, readFile = (p) => readFileSync(p, "utf8") }) {
  /** @type {any} */ let report = null;
  try { const raw = readFile(reportPath); report = raw.trim() ? JSON.parse(raw) : null; if (report?.version !== 1) report = null; } catch { report = null; }
  const runUrl = `${env.GITHUB_SERVER_URL ?? "https://github.com"}/${env.GITHUB_REPOSITORY ?? "DennisLoska/pelen"}/actions/runs/${env.GITHUB_RUN_ID ?? "local"}`;
  /** @param {readonly string[]} args */
  const must = async (args) => {
    const r = await gh(args);
    if (r.code !== 0) throw new Error(`gh ${args.slice(0, 2).join(" ")} failed (${r.code}): ${r.stderr.trim()}`);
    return r;
  };
  await must(["label", "create", DRIFT_LABEL, "--color", "D93F0B", "--description", "Docs drift found by the weekly docs:check run", "--force"]);
  const list = await must(["issue", "list", "--label", DRIFT_LABEL, "--state", "open", "--json", "number,body,comments", "--limit", "20"]);
  const plan = planDriftIssueAction({ report, openIssues: JSON.parse(list.stdout || "[]"), runUrl });
  if (plan.action === "create") await must(["issue", "create", "--title", plan.title, "--label", DRIFT_LABEL, "--body", plan.body]);
  if (plan.action === "comment") await must(["issue", "comment", String(plan.issue), "--body", plan.body]);
  if (plan.action === "close") {
    await must(["issue", "comment", String(plan.issue), "--body", plan.body]);
    await must(["issue", "close", String(plan.issue), "--reason", "completed"]);
  }
  return { plan, exitCode: report && report.ok ? 0 : 1 };
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const { plan, exitCode } = await runDriftReport({ reportPath: process.argv[2] ?? "docs-check.json" });
  console.log(`docs-drift-report: ${plan.action}`);
  process.exitCode = exitCode;
}
```

`scripts/docs-drift-report.d.mts`:

```ts
import type { DocsCheckReport } from "./lib/docs-sync/index.mjs";
export interface DriftIssue { number: number; body?: string | null; comments?: { body?: string | null }[] }
export type DriftPlan =
  | { action: "create"; title: string; body: string }
  | { action: "comment"; issue: number; body: string }
  | { action: "close"; issue: number; body: string }
  | { action: "skip"; issue: number; reason: string }
  | { action: "none" };
export declare const DRIFT_LABEL: string;
export declare const DRIFT_TITLE: string;
export function lastFingerprint(issue: DriftIssue): string | undefined;
export function renderDriftBody(report: DocsCheckReport | null, runUrl: string): string;
export function planDriftIssueAction(input: { report: DocsCheckReport | null; openIssues: readonly DriftIssue[]; runUrl: string }): DriftPlan;
export function runDriftReport(options: {
  reportPath: string;
  env?: Record<string, string | undefined>;
  gh?: (args: readonly string[]) => Promise<{ code: number; stdout: string; stderr: string }>;
  readFile?: (path: string) => string;
}): Promise<{ plan: DriftPlan; exitCode: number }>;
```

- [ ] **Step 4: Run, expect pass**

```bash
npx vitest run tests/docs-sync/drift-report.test.ts tests/workflows.test.ts
npx eslint scripts/docs-drift-report.mjs tests && npm run typecheck && npm test
```

- [ ] **Step 5: Commit**

```bash
git add .github/workflows/pages.yml .github/workflows/docs-drift.yml scripts/docs-drift-report.mjs scripts/docs-drift-report.d.mts tests/docs-sync/drift-report.test.ts tests/workflows.test.ts
git commit -m "ci(docs): cover every site-build input in pages.yml and add weekly docs drift workflow (#85)

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 9: Content fixes, real-repo green run and CI step

**Files:**
- Modify:
  - `site/content/{agents,ai,chat,eval,getting-started,rpc}.md` (plus any other page triage touches) and `site/content/components.json`
  - `README.md`
  - `skills/{pelen,pelen-ai,pelen-chat,pelen-eval}/SKILL.md` (plus others triage touches)
  - `src/ui/eval/eval-scorer-studio.tsx` (:62-63)
  - `src/skills/data.ts` (via `npm run skills:write`)
  - `scripts/lib/docs-sync/baseline.json` (prune)
  - `.github/workflows/ci.yml` (after :43)
  - `tests/workflows.test.ts` (CI test :75-95)
- Create: `tests/docs-sync/repo.test.ts`

**Depends on:** T1, T3, T4, T5, T6, T7, T8
**Seat:** implementer. Escalate to implementer-deep if `--gate snippets` reports more than about 15 distinct latent type errors after the known fixes below.
**Glossary terms / seams preserved:**
- Model IDs in docs come only from current `KNOWN_MODELS` entries.
- `qwen` (the vLLM custom ID) stays.
- `no-check: <reason>` is used only for intentionally partial code.
- AGENTS rule 5 holds: docs import public specifiers only.

- [ ] **Step 1: Write the failing real-repo test and CI assertion**

`tests/docs-sync/repo.test.ts`:

```ts
import { describe, expect, it } from "vitest";
import { createRepoContext, formatText, runDocsCheck } from "../../scripts/lib/docs-sync/index.mjs";

describe("docs:check on the real repository", () => {
  it("passes every default Docs Drift Gate", async () => {
    const report = await runDocsCheck(createRepoContext(process.cwd()));
    expect(report.gates.map((gate) => gate.id)).toEqual([
      "snippets", "model-ids", "entry-points", "claims", "exports-documented", "coverage", "generated",
    ]);
    expect(report.summary.errors, formatText(report)).toBe(0);
    expect(report.summary.warnings, formatText(report)).toBe(0);
  }, 60_000);
});
```

In `tests/workflows.test.ts`, in `"runs the full Node, Bun, and demo checks in CI"`:
- Add `"npm run docs:check -- --format github"` to the command list.
- Add these assertions:

```ts
    const nodeSteps = ci.jobs?.node?.steps ?? [];
    const docsStep = nodeSteps.find((step) => step.run?.trim() === "npm run docs:check -- --format github");
    expect(docsStep?.name).toBe("Check docs/code sync");
    expect(docsStep?.if).toBe("matrix.node-version == 24");
    const runIdx = (cmd: string) => nodeSteps.findIndex((step) => step.run?.trim() === cmd);
    expect(runIdx("npm run docs:check -- --format github")).toBeGreaterThan(runIdx("npm run build:check-themes"));
    expect(runIdx("npm run docs:check -- --format github")).toBeLessThan(runIdx("npm run test:coverage"));
```

- [ ] **Step 2: Run, expect failure**

```bash
npm run build && npx vitest run tests/docs-sync/repo.test.ts tests/workflows.test.ts
npm run docs:check   # inventory of real drift
```

Expected:
- `repo.test.ts` fails. Its message is the formatted report: `MODEL_*` for the 31 occurrences in §2f, `TS2304` for the 7 continuation fences and the 4 placeholders, `TS2304`/`TS2552` for `chat.md:75`, `BASELINE_STALE` if any, and possibly latent `TS*` errors.
- The workflows test fails: `expected CI workflow to run "npm run docs:check -- --format github"`.

- [ ] **Step 3: Fix content until `npm run docs:check` is clean**

1. **Model IDs** (§2f):

   | File | Old → new |
   | --- | --- |
   | `site/content/agents.md` | `claude-sonnet-4-5` → `claude-sonnet-5-5`; `gpt-5-mini` → `gpt-6-luna` |
   | `site/content/ai.md` | `claude-3-5-sonnet-latest` → `claude-sonnet-5-5`; `glm-5` → `glm-5.4`; `gpt-4o-mini` ×2 → `gpt-6-luna` |
   | `site/content/chat.md` | `gpt-4o-mini` ×2 → `gpt-6-luna` |
   | `site/content/components.json` | `claude-sonnet-4-5` ×2 → `claude-sonnet-5-5`; `gpt-5-mini` ×2 → `gpt-6-luna` |
   | `site/content/eval.md`, `site/content/rpc.md` | `claude-sonnet-4-5` → `claude-sonnet-5-5`; `gpt-5-mini` → `gpt-6-luna` |
   | `site/content/getting-started.md` | `claude-3-5-sonnet-latest` → `claude-sonnet-5-5`; `gpt-4o-mini` → `gpt-6-luna` |
   | `skills/pelen-ai/SKILL.md` | `claude-3-5-sonnet-latest` → `claude-sonnet-5-5`; `glm-5` → `glm-5.4`; `gpt-4o-mini` → `gpt-6-luna` (`qwen` stays) |
   | `skills/pelen-chat/SKILL.md` | `gpt-4o-mini` ×2 → `gpt-6-luna` |
   | `skills/pelen-eval/SKILL.md` | `claude-sonnet-4-5` → `claude-sonnet-5-5`; `gpt-5-mini` → `gpt-6-luna` |
   | `skills/pelen/SKILL.md` | `claude-3-5-sonnet-latest` → `claude-sonnet-5-5`; `gpt-4o-mini` → `gpt-6-luna` |
   | `src/ui/eval/eval-scorer-studio.tsx:62-63` | `"model":"gpt-4o-mini"` ×2 → `"model":"gpt-6-luna"` |

   In `skills/pelen-ai/SKILL.md`, rewrite the cost example to use caller-supplied pricing:

   ```ts
   import { DEFAULT_MODEL_PRICING, estimateUsageCostUsd, type ModelPricing } from "@pelen/kit/ai";

   declare const yourContractPricing: ModelPricing;
   const cost = estimateUsageCostUsd("gpt-6-luna", 1_000, 500, { ...DEFAULT_MODEL_PRICING, "gpt-6-luna": yourContractPricing });
   ```

   Check that `estimateUsageCostUsd`'s real signature matches (`src/ai/usage/pricing.ts`) and adapt the argument order if it differs.

2. **Fence Directives.**
   - Change the opener to ```` ```ts continue ```` at `site/content/ai.md:60,70,88`, `site/content/agents.md:93`, `site/content/chat.md:150`, `site/content/eval.md:100` and `skills/pelen-ai/SKILL.md:66`.
   - Re-locate each line with `grep -n '^```' <file>` first, because step 1 edits don't shift lines but step 3 edits might.

3. **Placeholders and missing imports.**
   - Add visible `declare` lines at the top of `site/content/chat.md:95` (`verifyAdmin`, `db`), `README.md:60` (`verifySessionUserId`) and `site/content/agents.md:136` (`response`). Each declare gets the minimal real type the snippet needs. Example: `declare function verifySessionUserId(request: Request): Promise<string | undefined>;`. Follow the `skills/pelen-chat` `verifySessionCookie` convention.
   - Add `import type { ChatSessionSummary, StoredChatMessage } from "@pelen/kit/chat/server";` to `site/content/chat.md:75`.

4. **Triage the remaining findings**, using `npm run docs:check -- --gate snippets` and `--verbose`.
   - Fix each snippet to the real public API: read the built `.d.ts` under `dist/` for the specifier.
   - Use ```` ```ts no-check: <reason> ```` only for intentionally partial code, such as signature listings or pseudo-code. Each reason names why the code is partial.
   - Record the list of `no-check` fences in the PR description.

5. **Known Models documentation.** These lines document the six new value exports.
   - In `site/content/ai.md`, add a new `## Model IDs` section after the provider configuration section:

     ````md
     ## Model IDs

     `@pelen/kit/ai` ships **Known Models**: `KNOWN_MODELS`, a static lifecycle table for the OpenAI, Anthropic and OpenCode Go model IDs pelen documents. Every entry is `current`, `deprecated` (still served, with a `replacement` and possibly a `retiresOn` date) or `retired`.

     `openai()`, `anthropic()` and `opencodeGo()` type `defaultModel` as `ModelId<"openai">`, `ModelId<"anthropic">` and `ModelId<"opencode-go">`; `router.complete({ model })` and judge routes accept `ModelId`. Editors autocomplete only `CurrentModelId` values, but any string still compiles, so fine-tunes, self-hosted and brand-new IDs keep working. `openaiCompatible()` and `custom()` stay plain `string`.

     ```ts
     import { findKnownModels, getKnownModel, isCurrentModelId, KNOWN_MODEL_PATTERNS, listKnownModels, openai } from "@pelen/kit/ai";

     const provider = openai({ defaultModel: "gpt-6.2-sol" });

     const info = getKnownModel("anthropic", "claude-sonnet-5-5");
     console.log(info?.lifecycle); // "current"

     if (!isCurrentModelId("openai", provider.defaultModel)) {
       console.warn(`${provider.defaultModel} is not current; see getKnownModel(...).replacement`);
     }

     const glmFamily = findKnownModels("glm-5.4").map((model) => model.provider); // ["opencode-go"]
     const looksLikeModelId = KNOWN_MODEL_PATTERNS.openai.some((pattern) => pattern.test("gpt-6-luna"));
     const currentOpenCode = listKnownModels({ provider: "opencode-go", lifecycle: "current" }).map((model) => model.id);
     ```

     Vendors change lifecycles over time. pelen's own docs are kept on current IDs by `npm run docs:check` (contributors), and a weekly job flags deprecated entries whose `retiresOn` date has passed.
     ````

   - **`skills/pelen-ai/SKILL.md` Core API.** Add a bullet: ``- Known Models: `KNOWN_MODELS`, `getKnownModel`, `findKnownModels`, `isCurrentModelId`, `listKnownModels`, `KNOWN_MODEL_PATTERNS`; `ModelId<P>` completes only current IDs while any string compiles.``
   - **`skills/pelen-ai/SKILL.md` Composition rules.** Add a bullet: ``- Prefer current model IDs; check `getKnownModel(provider, id)?.lifecycle` and use its `replacement` when it is not `"current"`.`` Keep the file under 12 KB.
   - **`skills/pelen/SKILL.md` Composition rules.** Append: ``- Contributing to pelen itself: run `npm run build && npm run docs:check` so snippets, model IDs, Entry Point lists and skills stay in sync with the code.``
   - **`README.md` `## Development`.** Add `npm run docs:check` to the command list. Add a short "Docs stay in sync" paragraph saying that every snippet in README, site pages and skills is type-checked against the built package, and that `docs:check` runs in CI and weekly against pelen.dev (ADR 0014).

6. **Other gates.** Fix what remains in the source document, never in the gate:
   - `ENTRY_POINT_*`: add the missing backticked specifiers.
   - `CLAIM_*`: correct the numbers.
   - `COVERAGE_*`: add the missing mentions.

   An `@pelen/kit/dist/*` mention is already ignored as a glob. If a model ID must stay for a documented reason (for example, a migration note), use `<!-- docs-check-ignore model-ids: <reason> -->`. Never put that marker in `skills/` list items, because HTML comments break list rendering there.

7. **Regenerate and prune.**

   ```bash
   npm run skills:write
   npm run build && npm run docs:check -- --prune-baseline
   git diff scripts/lib/docs-sync/baseline.json   # must only remove entries (shrink-only); the 6 Known Models values must be gone
   ```

8. **CI step.** In `.github/workflows/ci.yml`, in the `node` job after "Check theme CSS synchronization", add:

   ```yaml
      - name: Check docs/code sync
        if: matrix.node-version == 24
        run: npm run docs:check -- --format github
   ```

- [ ] **Step 4: Run, expect pass**

```bash
npm run build && npm run docs:check && npx vitest run tests/docs-sync/repo.test.ts tests/workflows.test.ts tests/skills/skills.test.ts
npm run typecheck && npm run lint && npm run test && npm run verify:package && npm run site:build && npm run docs:check
```

Expected:
- `docs:check — 0 errors, 0 warnings, N notices`, with type-only notices aggregated per Entry Point.
- Every gate is green.

- [ ] **Step 5: Commit**

```bash
git add site/content README.md skills src/skills/data.ts src/ui/eval/eval-scorer-studio.tsx scripts/lib/docs-sync/baseline.json .github/workflows/ci.yml tests/docs-sync/repo.test.ts tests/workflows.test.ts
git commit -m "docs: sync site, README and skills with code and gate them in CI (#85)

Replaces deprecated/retired model IDs with current Known Models, adds
Fence Directives and visible host placeholders, documents Known Models,
prunes the docs baseline and runs docs:check in CI (Node 24 leg).

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 10: ADR 0014, GLOSSARY, AGENTS.md and final verification

**Files:**
- Create: `docs/adr/0014-docs-code-sync-gates-and-known-models.md`
- Modify:
  - `GLOSSARY.md`: `### Model` (:15), `### Catalog` (~:109), `### Entry Point` (:127), plus new terms
  - `AGENTS.md`: rule 6 (~:40), a new rule 7, Key Commands (:56-66)
  - `tests/skills/skills.test.ts`: `REQUIRED_GLOSSARY_TERMS`
  - `scripts/lib/docs-sync/baseline.json`: prune only, if the GLOSSARY now documents baselined names

**Depends on:** T3 and T6 (same test file), T9 (the coverage and claims gates must stay green)
**Seat:** implementer
**Glossary terms / seams preserved:** every §2g term. "Registry" stays a rejected synonym under Catalog.

- [ ] **Step 1: Write the failing test**

In `tests/skills/skills.test.ts`, append to `REQUIRED_GLOSSARY_TERMS`:

```ts
  "Known Model",
  "Model Lifecycle",
  "Current Model ID",
  "Docs Corpus",
  "Docs Drift Gate",
  "Docs Finding",
  "Snippet Check",
  "Snippet Chain",
  "Fence Directive",
  "Docs Claim",
  "Docs Baseline",
  "Docs Drift Report",
```

Add this test to the `"packaged skills"` describe block:

```ts
  it("records docs/code sync in AGENTS.md and ADR 0014", () => {
    const agents = readFileSync(resolve(repoRoot, "AGENTS.md"), "utf8");
    expect(agents).toContain("npm run docs:check");
    expect(agents).toMatch(/enforced by `npm run docs:check` \(ADR 0014\)/);
    expect(agents).toMatch(/^7\. \*\*Known Model IDs in docs\.\*\*/m);
    const adr = readFileSync(resolve(repoRoot, "docs/adr/0014-docs-code-sync-gates-and-known-models.md"), "utf8");
    expect(adr).toMatch(/^# ADR-0014: /m);
    expect(adr).toContain("**Status:** accepted");
    const glossary = readFileSync(resolve(repoRoot, "GLOSSARY.md"), "utf8");
    const catalog = glossary.slice(glossary.indexOf("### Catalog"), glossary.indexOf("\n### ", glossary.indexOf("### Catalog") + 5));
    expect(catalog).toContain("Registry");
    expect(catalog).toContain("Known Model");
  });
```

- [ ] **Step 2: Run, expect failure**

```bash
npx vitest run tests/skills/skills.test.ts
```

Expected:
- `GLOSSARY.md missing heading "### Known Model"`.
- The AGENTS assertions fail.
- The ADR read fails with `ENOENT`.

- [ ] **Step 3: Implement**

`docs/adr/0014-docs-code-sync-gates-and-known-models.md`:

```md
# ADR-0014: Docs↔code sync through Docs Drift Gates and Known Models

`pelen` keeps docs and code in sync by **checking**, not generating. A pluggable Docs Corpus (site pages, `components.json`, skills, README, GLOSSARY, AGENTS, code strings, and later generated references) is evaluated by pure Docs Drift Gates through `npm run docs:check`. The gates run in CI on every PR and push, and weekly against `main` and the live pelen.dev. Model IDs in docs come from Known Models (`KNOWN_MODELS` in `@pelen/kit/ai`). `ModelId<P>` completes only current IDs while any string still compiles.

**Status:** accepted

**Considered Options:**
- **All checks as vitest assertions:** Rejected. Hand-maintained lists drift themselves, assertion diffs are not fix instructions, there is no JSON output for the weekly issue, and no live-site check.
- **Docs generated from templates/include directives:** Rejected for #85. It churns authoring, the renderer, `llms*.txt` and the skills bundle, and prose claims stay unchecked. It remains the model for #83's generated API reference, which plugs in as a corpus provider.
- **Twoslash-style hidden snippet preludes:** Rejected. They need renderer, llms and skills changes, and readers would see code that differs from what was checked. Fences are isolated by default, with visible `continue` and `no-check: <reason>` Fence Directives.
- **"Model Registry" naming:** Rejected. GLOSSARY already rejects "Registry" as a synonym for Catalog.
- **Strict model-ID type mode (`PelenTypeConfig` augmentation):** Deferred. The `model-ids` text scan already catches every literal in docs.
- **Docs Drift Gates + Docs Corpus + Known Models (chosen).**

**Consequences:**
- New Entry Points, Chat Events, themes, tokens and UI components fail CI until they are documented. Gates derive these sets from `package.json#exports` and the code, never from hard-coded lists.
- Every ts/tsx/js/jsx fence and every `components.json` usage type-checks against built public types, or carries `no-check: <reason>`.
- Deprecated and retired model IDs are never suggested by editors, and docs naming them fail `docs:check`.
- The undocumented-exports and unlisted-component Docs Baseline can only shrink (`--prune-baseline`).
- CI gets about 15 s slower on the Node 24 leg.
- `KNOWN_MODELS` must be edited when vendors change lifecycles. The weekly job catches passed `retiresOn` dates but not unannounced vendor changes (follow-up: live catalog diff).
```

`GLOSSARY.md`:
- **`### Model`:** append the sentence `See Known Model for the static lifecycle table pelen ships for documented model IDs.`
- **`### Catalog`:** add `Distinct from Known Models, the static lifecycle table shipped in \`KNOWN_MODELS\`.` Keep `_Considered_: Registry, inventory.`
- **New terms after `### Catalog`:** `### Known Model`, `### Model Lifecycle`, `### Current Model ID`.
- **New terms at the end of the file:** the nine Docs terms. Each uses the format `### <Term>` + blank + the one-line definition from spec §2g + blank + `_Considered_: <alternatives>`:
  - Known Model: "Model Registry, model list"
  - Model Lifecycle: "model status"
  - Current Model ID: "recommended model, latest model"
  - Docs Corpus: "docs set"
  - Docs Drift Gate: "docs check, lint rule"
  - Docs Finding: "violation, error"
  - Snippet Check: "doctest, twoslash"
  - Snippet Chain: "page module, merged snippets"
  - Fence Directive: "fence attribute, meta string"
  - Docs Claim: "doc assertion"
  - Docs Baseline: "allowlist, ignore list"
  - Docs Drift Report: "drift ticket"
- **Constraint:** none of these definitions may contain a deprecated or retired model ID.

`AGENTS.md`:
- **Rule 6:** end the paragraph with ` This is enforced by \`npm run docs:check\` (ADR 0014): new Entry Points, Chat Events, theme tokens and UI components fail CI until \`skills/\`, the site and \`GLOSSARY.md\` cover them.`
- **New rule 7:** ``7. **Known Model IDs in docs.** Model IDs in `site/`, `skills/`, `README.md`, `src/ui` strings and `demo/` must be current `KNOWN_MODELS` IDs (`src/ai/models.ts`); update a lifecycle there when a vendor deprecates or retires a model, and every doc snippet must type-check or carry `no-check: <reason>`.``
- **Key Commands:** add ``- `npm run docs:check` — Docs↔code sync gates (snippets, model IDs, Entry Points, numeric claims, exported-API docs, rule-6 coverage, generated artifacts); run `npm run build` first. `--live` also compares pelen.dev, `--prune-baseline` shrinks the Docs Baseline (ADR 0014)``.
- **Claim check:** the "13 Entry Points" claim must stay correct; leave it untouched.

- [ ] **Step 4: Run the full gates**

```bash
npm run build && npm run docs:check -- --prune-baseline && git diff --stat scripts/lib/docs-sync/baseline.json
npm run typecheck && npm run lint && npm run test && npm run verify:package && npm run site:build && npm run docs:check
```

Expected:
- All green.
- `docs:check` reports 0 errors and 0 warnings.
- Any baseline diff only removes entries.

- [ ] **Step 5: Commit**

```bash
git add docs/adr/0014-docs-code-sync-gates-and-known-models.md GLOSSARY.md AGENTS.md tests/skills/skills.test.ts scripts/lib/docs-sync/baseline.json
git commit -m "docs: record ADR 0014, docs-sync glossary terms and AGENTS rules (#85)

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

## Self-review

| Spec requirement | Implemented by |
| --- | --- |
| §3.3 Every ts/tsx/js/jsx fence (site, README, skills) and every `components.json` usage type-checks against built types, or carries `no-check: <reason>` | T3 (gate, directives, chains, components usage, js checkJs), T9 (content triage, `repo.test.ts`, CI step) |
| §3.3 `ModelId<P>` completes current IDs, proven by a LanguageService test on built dist | T1 (`tests/ai/model-ids.test.ts`) |
| §3.3 No deprecated, retired or unknown model ID in docs, skills, README, `src/ui` strings or demo | T4 (gate), T9 (fixes, green repo run) |
| §3.3 `docs:check` runs in CI and fails on each drift category, each proven by seeded drift | T2 (CLI and exit codes), T3–T7 (one seed per §2d row), T9 (CI step) |
| §3.3 `pages.yml` covers every site-build input (derived-set test); `docs-drift.yml` exists and is structurally tested | T8 |
| §3.3 ADR 0014, GLOSSARY, AGENTS, skills and README updated; `skills:write` clean | T9 (skills, README, `data.ts`), T10 (ADR, GLOSSARY, AGENTS) |
| §3.3 Full gate chain green | T9 Step 4, T10 Step 4 |
| §2a Fence grammar (`continue`, `no-check: <reason>`, `FENCE_*` codes), isolation, ambient `*.css`, virtual files and line mapping, shared Program, one marked-backed scanner | T2 (`scanFences` plus marked cross-check), T3 |
| §2a Replace the skills snippet test at `skills.test.ts:284` | T3 (delete), T9 (`repo.test.ts` restores coverage in `npm test`) |
| §2b Known Models table, types, helpers, `KNOWN_MODEL_PATTERNS`, TSDoc and `@deprecated`, typed fields, pricing-key test, zero imports, public-api snapshot; §3.1 OpenCode Go and OpenAI sets, Mythos note | T1 |
| §2c CLI flags (`--gate`, `--json`, `--format`, `--live`, `--now`, `--prune-baseline`, `--verbose`), exit codes 0/1/2, report and fingerprint, text format; §3.2 notice aggregation | T2 |
| §2c model-ids gate (patterns, codes, suppression, `KNOWN_MODELS_STALE`) | T4 |
| §2c entry-points gate (data-driven, sites table, stale scan) and claims gate (`exact`/`atLeast`, dead pattern) | T5 |
| §2c exports-documented ratchet (values enforced, types as notices, `BASELINE_STALE`, `documentedSymbols`) | T6 |
| §2c coverage (chat events, theme IDs, semantic/syntax/chart tokens, ui-components, `components.json` consistency); trimming `requiredFacts` and the glossary THEME_IDS test | T6 |
| §2c generated gate (skills bundle, themes CSS, byte-identical site artifacts; §3.2 no writes) | T7 |
| §2c site-live (opt-in, two fetches 30 s apart, cache-busting, warning on network errors) | T7 |
| §2c Sibling Entry Points picked up automatically (§3.2), #83 corpus/generator seam | T2 (config, `entryPointsFromExports`), T5, T6 (`documentedSymbols`) |
| §2d Seeded-drift tests per gate, CLI and drift reporter; real-repo green run | T2–T8 seeds, T9 `repo.test.ts` |
| §2e `ci.yml` step (Node 24 only, §3.2), `pages.yml` `scripts/lib/**`, derived-inputs test, `docs-drift.yml`, reporter create/comment/skip/close (§3.1 auto-close) | T9 (ci.yml), T8 (the rest) |
| §2f Model ID replacements, cost-example rewrite, `continue` markers, `declare` placeholders, `chat.md:75` import, Known Models docs, `docs:check` notes, `skills:write`, snapshot | T9 (content), T1 (snapshot) |
| §2g ADR 0014 and GLOSSARY terms, Model/Catalog cross-references | T10 |

Deviations from the spec, each made deliberately:
1. **`DocsFinding.subject`** is an extra optional field. It carries baseline and aggregation keys.
2. **The fingerprint covers errors and warnings only.** That way type-only notices do not cause churn on the drift issue.
3. **The `ci.yml` step moves from T8 to T9.** This keeps every commit green.
4. **`fences.mjs`, `errors.mjs` and `values.mjs` are added** to the spec's layout. They keep T2's stubs file-disjoint from the gate tasks and avoid an import cycle between api-model and the snippets gate.
5. **`docs-drift.yml` also runs `npm run site:build`**, as the context file requires.
6. **`ENTRY_POINT_STALE` ignores glob-style mentions** such as `@pelen/kit/dist/*`. This avoids putting HTML-comment markers inside skills lists.
