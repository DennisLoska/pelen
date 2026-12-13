import { spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { loadApiModel } from "../../scripts/lib/api-model.mjs";
import {
  checkDocCoverage,
  coverageRows,
  formatViolation,
  unmatchedDeclPaths,
  violationId,
} from "../../scripts/lib/doc-rules.mjs";

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const fixtureRoot = resolve(repoRoot, "tests/fixtures/api-model");
const model = loadApiModel({ packageRoot: fixtureRoot });
const violations = checkDocCoverage(model);
const rulesFor = (symbol: string) =>
  [...new Set(violations.filter((v) => v.symbol === symbol).map((v) => v.rule))].sort();
const idsFor = (symbol: string) => violations.filter((v) => v.symbol === symbol).map(violationId).sort();

describe("coverage across declarations", () => {
  const cases = checkDocCoverage(loadApiModel({ packageRoot: resolve(fixtureRoot, "r1-model") }));
  const forRun = cases.filter((v) => v.symbol === "run").map(violationId);

  it.each([
    "internal-export|@fixture/model#run",
    "unknown-tag|@fixture/model#run:since",
    "deprecated-reason|@fixture/model#run",
    "unresolved-link|@fixture/model#run:MissingTarget",
  ])("checks secondary overloads for %s", (id) => {
    expect(forRun).toContain(id);
  });

  it("accepts @returns on the value-returning overload after a void overload", () => {
    expect(forRun).not.toContain("returns|@fixture/model#run");
  });

  it("requires a replacement in every deprecated overload even with a valid primary", () => {
    const deprecated = cases.filter((v) => v.rule === "deprecated-reason").map((v) => v.symbol);
    expect(deprecated).toContain("vagueOld");
    expect(deprecated).not.toContain("clearOld");
  });

  it("reports an undocumented binding when the only @param belongs to a named parameter", () => {
    expect(cases.filter((v) => v.rule === "param" && v.symbol === "take").map((v) => v.detail)).toEqual(["{ a }"]);
  });

  it("requires examples for public implicit and inherited constructors, exempting abstract and inaccessible ones", () => {
    const classes = ["ImplicitCtor", "InheritedCtor", "AbstractBase", "PrivateCtor", "ProtectedCtor", "InheritedProtected"];
    expect(cases.filter((v) => v.rule === "example-required" && classes.includes(v.symbol)).map((v) => v.symbol))
      .toEqual(["ImplicitCtor", "InheritedCtor"]);
  });
});

describe("checkDocCoverage on the fixture package", () => {
  it.each(["Panel", "IconDot"])("rejects parameter and return tags hidden on %s", (name) => {
    const symbol = Object.values(model.symbols).find((s) => s.name === name)!;
    const doc = { ...symbol.doc, paramDocs: { props: "Props." }, returnsDoc: "An element." };
    const symbols = { ...model.symbols, [symbol.id]: { ...symbol, doc } };
    expect(checkDocCoverage({ ...model, symbols }).filter((v) => v.symbol === name).map(violationId)).toEqual([
      `unrendered-tag|@fixture/kit/ui#${name}:param:props`,
      `unrendered-tag|@fixture/kit/ui#${name}:returns`,
    ]);
  });

  it.each([
    ["createWidget", []], ["format", []], ["widgetEvent", []], ["quickFormat", []], ["promiseVoid", []],
    ["withBinding", []], ["WidgetCache", []], ["KitError", []], ["NotAllowedError", []], ["KitErrorCode", []],
    ["DEFAULT_OPTIONS", []], ["WidgetSchema", []], ["Widget", []], ["WidgetProps", []], ["Pair", []], ["Child", []],
    ["Panel", []], ["IconDot", []], ["createIcon", []], ["PanelProps", []], ["IconProps", []], ["double", []],
    ["badExampleImport", []], ["badExampleCompile", []],
    ["noSummary", ["example-required", "summary"]],
    ["noPeriod", ["summary"]],
    ["missingParam", ["param", "param-unknown"]],
    ["voidWithReturns", ["returns-void"]],
    ["noReturns", ["returns"]],
    ["badThrows", ["throws-format"]],
    ["badThrowsNonError", ["throws-format"]],
    ["badTag", ["unknown-tag"]],
    ["badLink", ["link-private", "unresolved-link"]],
    ["deprecatedNoReason", ["deprecated-reason"]],
    ["internalFn", ["internal-export"]],
    ["badExampleFence", ["example-fence"]],
    ["WidgetOptions", ["default-required", "member-summary"]],
    ["WidgetEvent", ["member-summary"]],
    ["WidgetSize", ["member-summary"]],
    ["Badge", ["example-required"]],
  ] as const)("%s → %j", (symbol, expected) => {
    expect(rulesFor(symbol)).toEqual([...expected]);
  });

  it("emits stable, detailed violation ids", () => {
    expect(idsFor("missingParam")).toEqual([
      "param-unknown|@fixture/kit/core#missingParam:c",
      "param|@fixture/kit/core#missingParam:b",
    ]);
    expect(idsFor("WidgetOptions")).toEqual([
      "default-required|@fixture/kit/core#WidgetOptions.label",
      "default-required|@fixture/kit/core#WidgetOptions.retry.backoff",
      "default-required|@fixture/kit/core#WidgetOptions.size",
      "member-summary|@fixture/kit/core#WidgetOptions.retry.backoff",
      "member-summary|@fixture/kit/core#WidgetOptions.size",
    ]);
    expect(idsFor("WidgetEvent")).toEqual(['member-summary|@fixture/kit/core#WidgetEvent.[type="close"].reason']);
    expect(idsFor("badTag")).toEqual([
      "unknown-tag|@fixture/kit/core#badTag:return",
      "unknown-tag|@fixture/kit/core#badTag:since",
    ]);
    expect(idsFor("badLink")).toEqual([
      "link-private|@fixture/kit/core#badLink:Hidden",
      "unresolved-link|@fixture/kit/core#badLink:nowhere",
    ]);
    expect(idsFor("badExampleFence")).toEqual(["example-fence|@fixture/kit/core#badExampleFence:1"]);
  });

  it("requires @packageDocumentation on non-alias entries only", () => {
    expect(violations.filter((v) => v.rule === "entry-summary").map(violationId)).toEqual([
      "entry-summary|@fixture/kit/extra",
    ]);
  });

  it("checks each symbol once under its Canonical Home and never checks external re-exports", () => {
    expect(violations.every((v) => v.specifier !== "@fixture/kit")).toBe(true);
    expect(violations.filter((v) => v.specifier === "@fixture/kit/extra").map((v) => v.rule)).toEqual(["entry-summary"]);
    expect(violations.some((v) => v.symbol === "ClassValue" || v.symbol === "formatValue")).toBe(false);
  });

  it("filters by entry and by declaring file prefix", () => {
    expect(checkDocCoverage(model, { entries: ["ui"] }).map(violationId)).toEqual([
      "example-required|@fixture/kit/ui#Badge",
    ]);
    expect(checkDocCoverage(model, { entries: ["./ui"] }).map(violationId)).toEqual([
      "example-required|@fixture/kit/ui#Badge",
    ]);
    const onlyTypes = checkDocCoverage(model, { declPath: ["lib/core/types.d.ts"] });
    expect(new Set(onlyTypes.map((v) => v.symbol))).toEqual(new Set(["WidgetOptions", "WidgetEvent", "WidgetSize"]));
  });

  it("formats violations with declaration and source locations", () => {
    const noPeriod = violations.find((v) => v.symbol === "noPeriod")!;
    const lines = readFileSync(resolve(fixtureRoot, "lib/core/bad.d.ts"), "utf8").split("\n");
    const line = lines.findIndex((l) => l.startsWith("export declare function noPeriod")) + 1;
    expect(formatViolation(noPeriod)).toBe(
      `@fixture/kit/core#noPeriod summary: summary must end with ".", "!" or "?" (lib/core/bad.d.ts:${line})`,
    );
    const mapped = checkDocCoverage(model, { declPath: ["lib/core/fns.d.ts"] });
    expect(mapped).toEqual([]);
    const fake = { ...noPeriod, location: { dts: "lib/core/fns.d.ts", line: 3, src: "src/core/fns.ts", srcLine: 23 } };
    expect(formatViolation(fake)).toMatch(/\(lib\/core\/fns\.d\.ts:3 → src\/core\/fns\.ts:23\)$/);
  });

  it("reports per-entry coverage rows", () => {
    expect(coverageRows(model, violations).map((r) => [r.slug, r.violations > 0])).toEqual([
      ["core", true], ["extra", true], ["ui", true],
    ]);
    const ui = coverageRows(model, violations).find((r) => r.slug === "ui")!;
    expect(ui).toMatchObject({ specifier: "@fixture/kit/ui", exports: 6, documented: 5, violations: 1 });
  });
});

describe("rule amendments (driver)", () => {
  const reviewModel = loadApiModel({ packageRoot: resolve(repoRoot, "tests/fixtures/api-model/review") });
  const reviewViolations = checkDocCoverage(reviewModel);
  const memberRules = (symbol: string, member: string) =>
    [...new Set(reviewViolations.filter((v) => v.symbol === symbol && v.member === member).map((v) => v.rule))].sort();

  it("does not require @default on callable optional option members", () => {
    // `authorize?: AuthorizeFn` (named function alias) and `fetch?: typeof fetch` are callable.
    expect(memberRules("AmendOptions", "authorize")).not.toContain("default-required");
    expect(memberRules("AmendOptions", "fetch")).not.toContain("default-required");
    // A plain optional option member without `@default` still violates.
    expect(memberRules("AmendOptions", "label")).toEqual(["default-required"]);
  });

  it("does not require @default on optional members typed `undefined` or `never`", () => {
    // Exclusion markers in mutually exclusive option unions can only ever be `undefined`.
    expect(memberRules("AmendOptions", "engine")).toEqual([]);
    expect(memberRules("AmendOptions", "legacy")).toEqual([]);
  });

  it("exempts callable members that use a named alias or typeof fetch in the existing review fixture", () => {
    expect(memberRules("BareOptions", "onValue")).not.toContain("default-required");
    expect(memberRules("BareOptions", "authorize")).not.toContain("default-required");
    expect(memberRules("BareOptions", "fetch")).not.toContain("default-required");
    expect(memberRules("BareOptions", "name")).toContain("default-required");
  });

  it("reports an unresolved link in an Entry Point summary with an empty symbol", () => {
    const entrySummary = reviewViolations.filter((v) => v.specifier === "@fixture/review/amend" && v.symbol === "");
    expect(entrySummary.map(violationId)).toEqual(["unresolved-link|@fixture/review/amend:NoSuchSymbol"]);
    expect(entrySummary[0]).toMatchObject({
      rule: "unresolved-link",
      specifier: "@fixture/review/amend",
      symbol: "",
      detail: "NoSuchSymbol",
      // Entry-level messages name the file to edit (T1b fix 2, finding 5).
      message: "unresolved {@link NoSuchSymbol} in the @packageDocumentation comment at the top of lib/amend/index.d.ts",
      location: { dts: "lib/amend/index.d.ts", line: 1 },
    });
  });

  it("reports an unresolved link inside a member's @default", () => {
    const modeIds = reviewViolations
      .filter((v) => v.symbol === "AmendOptions" && v.member === "mode")
      .map(violationId);
    expect(modeIds).toEqual(["unresolved-link|@fixture/review/amend#AmendOptions.mode:NoSuchSymbol"]);
  });
});

describe("rule review fixes (T1b)", () => {
  const reviewModel = loadApiModel({ packageRoot: resolve(repoRoot, "tests/fixtures/api-model/review") });
  const reviewViolations = checkDocCoverage(reviewModel);
  const symbolViolations = (symbol: string) => reviewViolations.filter((v) => v.symbol === symbol && !v.member);

  it.each([
    ["oldLabeled", "labeled symbol link"],
    ["oldMember", "labeled member link"],
    ["oldUrl", "URL link"],
  ])("accepts @deprecated naming the replacement with a %s (%s)", (symbol) => {
    expect(symbolViolations(symbol).map((v) => v.rule)).toEqual([]);
  });

  it("still rejects @deprecated without a replacement", () => {
    expect(symbolViolations("oldVague").map(violationId)).toEqual(["deprecated-reason|@fixture/review#oldVague"]);
  });

  it("reports the unterminated fence instead of a missing fence", () => {
    const fence = symbolViolations("unterminated").filter((v) => v.rule === "example-fence");
    expect(fence.map((v) => [violationId(v), v.message])).toEqual([
      ["example-fence|@fixture/review#unterminated:1", "@example 1: unterminated fence"],
    ]);
  });
});

describe("rule hardening (T1b fix 2)", () => {
  const reviewModel = loadApiModel({ packageRoot: resolve(repoRoot, "tests/fixtures/api-model/review") });
  const reviewViolations = checkDocCoverage(reviewModel);
  const of = (symbol: string, member?: string) =>
    reviewViolations.filter((v) => v.symbol === symbol && v.member === member);
  const ids = (symbol: string, member?: string) => of(symbol, member).map(violationId);
  const message = (symbol: string, rule: string, member?: string) =>
    of(symbol, member).find((v) => v.rule === rule)?.message;

  it("rejects hidden tags on function type aliases and accepts matching type parameters", () => {
    expect(ids("Transform")).toEqual([
      "unrendered-tag|@fixture/review#Transform:default",
      "unrendered-tag|@fixture/review#Transform:param:input",
      "unrendered-tag|@fixture/review#Transform:returns",
      "unrendered-tag|@fixture/review#Transform:typeParam:U",
    ]);
  });

  it("rejects hidden member tags while allowing rendered callback returns", () => {
    expect(ids("TransformHost", "convert")).toEqual(["unrendered-tag|@fixture/review#TransformHost.convert:param:value"]);
    expect(ids("TransformHost", "size")).toEqual(["unrendered-tag|@fixture/review#TransformHost.size:returns"]);
    expect(ids("TransformHost", "clear")).toEqual(["unrendered-tag|@fixture/review#TransformHost.clear:param:stale"]);
  });

  it("finds a symbol-level default even when only a secondary overload carries it", () => {
    expect(ids("clearEntry")).toContain("unrendered-tag|@fixture/review#clearEntry:default");
  });

  it("checks supplied method parameters without requiring tags for all of them", () => {
    expect(ids("TransformHost", "record")).toEqual([
      "param-unknown|@fixture/review#TransformHost.record:stale",
      "unrendered-tag|@fixture/review#TransformHost.record:typeParam:T",
    ]);
  });

  it("checks member summary punctuation, returns-void, throws-format and example-fence", () => {
    expect(ids("Gadget", "label")).toEqual(["member-summary|@fixture/review#Gadget.label"]);
    expect(message("Gadget", "member-summary", "label")).toBe('summary must end with ".", "!" or "?"');
    expect(ids("Gadget", "run")).toEqual(["returns-void|@fixture/review#Gadget.run"]);
    expect(ids("Gadget", "flush")).toEqual(["returns-void|@fixture/review#Gadget.flush"]);
    expect(message("Gadget", "returns-void", "run")).toMatch(/remove the @returns tag/);
    expect(ids("Gadget", "stop")).toEqual(["throws-format|@fixture/review#Gadget.stop:1"]);
    expect(ids("Gadget", "start")).toEqual(["example-fence|@fixture/review#Gadget.start:1"]);
    expect(ids("Gadget", "compute")).toEqual([]);
  });

  it("counts empty @default, @returns, @param and example code as missing", () => {
    expect(ids("EmptyTagOptions", "size")).toEqual(["default-required|@fixture/review#EmptyTagOptions.size"]);
    expect(message("EmptyTagOptions", "default-required", "size")).toMatch(/empty @default/);
    expect(ids("EmptyTagOptions", "count")).toEqual([]);
    expect(of("emptyTags").map((v) => [violationId(v), v.message])).toEqual([
      ["example-fence|@fixture/review#emptyTags:1", "@example 1 has an empty code block"],
      ["param|@fixture/review#emptyTags:x", "empty @param x"],
      ["returns|@fixture/review#emptyTags", "empty @returns"],
    ]);
  });

  it("accepts optional option members typed only with never/undefined unions", () => {
    expect(ids("EmptyTagOptions", "gone")).toEqual([]);
  });

  it("gives actionable messages", () => {
    const unknown = Object.fromEntries(
      of("aliasTags").filter((v) => v.rule === "unknown-tag").map((v) => [v.detail, v.message]),
    );
    expect(unknown).toEqual({
      alpha: "unknown tag @alpha; use @experimental",
      beta: "unknown tag @beta; use @experimental",
      defaultValue: "unknown tag @defaultValue; use @default",
      since: expect.stringMatching(/unknown tag @since; .*code span/),
      template: "unknown tag @template; use @typeParam",
    });
    const badTag = violations.find((v) => v.symbol === "badTag" && v.detail === "return")!;
    expect(badTag.message).toBe("unknown tag @return; use @returns");
    expect(message("AmendOptions", "default-required", "label")).toMatch(/@default undefined — <why>/);
    expect(message("vagueThrows", "throws-format")).toMatch(/TypeError, RangeError, SyntaxError, Error, TRPCError.*@remarks/);
    expect(message("oldVague", "deprecated-reason")).toMatch(/\{@link X\} or a code span/);
  });

  it("names the source file to edit for Entry Point violations", () => {
    const extra = violations.find((v) => v.rule === "entry-summary")!;
    expect(extra.message).toMatch(/add a @packageDocumentation comment at the top of lib\/extra\/index\.d\.ts$/);
    const distModel = {
      ...model,
      entries: model.entries.map((e) => ({ ...e, typesFile: e.typesFile.replace(/^lib\//, "dist/") })),
    };
    const dist = checkDocCoverage(distModel).find((v) => v.rule === "entry-summary")!;
    expect(dist.message).toBe(
      "missing @packageDocumentation summary; add a @packageDocumentation comment at the top of src/extra/index.ts",
    );
    const root = { ...distModel, entries: distModel.entries.map((e) => (e.key === "./extra" ? { ...e, typesFile: "dist/index.d.ts" } : e)) };
    expect(checkDocCoverage(root).find((v) => v.rule === "entry-summary")!.message).toMatch(/at the top of src\/index\.ts$/);
  });

  it("normalizes a leading ./ in declPath and reports prefixes that match no declaration", () => {
    const plain = checkDocCoverage(model, { declPath: ["lib/core/types.d.ts"] }).map(violationId);
    expect(checkDocCoverage(model, { declPath: ["./lib/core/types.d.ts"] }).map(violationId)).toEqual(plain);
    expect(unmatchedDeclPaths(model, ["./lib/core/types.d.ts", "lib/core/", "lib/nope/", "./src/x.ts"])).toEqual([
      "lib/nope/",
      "./src/x.ts",
    ]);
    expect(unmatchedDeclPaths(model, ["lib/extra/index.d.ts"])).toEqual([]);
  });
});

describe("rule review fixes (T3)", () => {
  const reviewModel = loadApiModel({ packageRoot: resolve(repoRoot, "tests/fixtures/api-model/review") });
  const reviewViolations = checkDocCoverage(reviewModel);
  const unknownTags = (symbol: string) =>
    reviewViolations.filter((v) => v.symbol === symbol && v.rule === "unknown-tag").map(violationId);

  it("ignores inline tags inside code spans but still flags a bare one", () => {
    expect(unknownTags("codeSpanTag")).toEqual([]);
    expect(unknownTags("bareInlineTag")).toEqual(["unknown-tag|@fixture/review#bareInlineTag:index"]);
  });

  it("respects CommonMark backslash escaping around inline code-span delimiters", () => {
    expect(unknownTags("escapedBacktickTag")).toEqual(["unknown-tag|@fixture/review#escapedBacktickTag:index"]);
    expect(unknownTags("evenBackslashCodeSpanTag")).toEqual([]);
    expect(unknownTags("trailingBackslashCodeSpanTag")).toEqual([
      "unknown-tag|@fixture/review#trailingBackslashCodeSpanTag:index",
    ]);
  });
});

const cli = (args: string[]) =>
  spawnSync(process.execPath, [resolve(repoRoot, "scripts/doc-coverage.mjs"), ...args], { cwd: repoRoot, encoding: "utf8" });

describe("doc-coverage CLI", { timeout: 30_000 }, () => {
  it.each([
    ["update", "baseline", false],
    ["baseline", "dir", true],
  ])("rejects the retired %s %s option without changing the target directory", (first, second, takesDirectory) => {
    const root = mkdtempSync(join(tmpdir(), "doc-cli-retired-option-"));
    try {
      cpSync(fixtureRoot, root, { recursive: true });
      const target = join(root, "scripts", "doc-coverage-baseline");
      mkdirSync(target, { recursive: true });
      const sentinel = join(target, "UI.json");
      const contents = '{"notes":"keep this file"}';
      writeFileSync(sentinel, contents);
      const flag = `--${first}-${second}`;
      const args = ["--root", root, flag];
      if (takesDirectory) args.push(target);

      const run = cli(args);
      expect(run.status).toBe(2);
      expect(run.stderr).toContain(`Unknown option '${flag}'`);
      expect(readdirSync(target)).toEqual(["UI.json"]);
      expect(readFileSync(sentinel, "utf8")).toBe(contents);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("prints a coverage table and violations, exiting 1", () => {
    const run = cli(["--root", "tests/fixtures/api-model", "--entry", "ui", "--strict"]);
    expect(run.status).toBe(1);
    expect(run.stdout).toContain("Entry Point");
    expect(run.stdout).toContain("@fixture/kit/ui#Badge example-required:");
  });

  it("emits JSON", () => {
    const run = cli(["--root", "tests/fixtures/api-model", "--entry", "ui", "--strict", "--json"]);
    const parsed = JSON.parse(run.stdout) as { violations: { rule: string }[]; coverage: { slug: string }[] };
    expect(parsed.violations.map((v) => v.rule)).toEqual(["example-required"]);
    expect(parsed.coverage.map((c) => c.slug)).toEqual(["ui"]);
  });

  it("rejects unknown entries", () => {
    const unknown = cli(["--root", "tests/fixtures/api-model", "--entry", "nope"]);
    expect(unknown.status).toBe(2);
    expect(unknown.stderr).toContain("unknown entry nope (expected one of: kit, core, extra, ui)");
  });
});

describe("CLI amendments (driver)", { timeout: 30_000 }, () => {
  type Run = { status: number | null; stdout: string; stderr: string };
  const parseJson = (run: Run) => {
    const stdout = run.stdout.trim();
    expect(stdout, `expected JSON on stdout; stderr was: ${run.stderr}`).not.toBe("");
    return JSON.parse(stdout) as { violations: { rule: string; symbol?: string }[] };
  };
  const fixtureArgs = ["--root", fixtureRoot];

  it("exits 2 when a --decl-path matches no declaration", () => {
    const run = cli([...fixtureArgs, "--decl-path", "lib/nope/"]);
    expect(run.status).toBe(2);
    expect(run.stderr).toContain("matches no declaration");
  });

  it("treats a leading ./ in --decl-path like the plain prefix", () => {
    const plain = cli([...fixtureArgs, "--decl-path", "lib/core/", "--json"]);
    const dotted = cli([...fixtureArgs, "--decl-path", "./lib/core/", "--json"]);
    const rules = (run: Run) => parseJson(run).violations.map((v) => `${v.rule}|${v.symbol ?? ""}`);
    const plainRules = rules(plain);
    expect(plainRules.length).toBeGreaterThan(0);
    expect(dotted.status).toBe(plain.status);
    expect(rules(dotted)).toEqual(plainRules);
  });

  it("reports a summary made of punctuation only as a summary violation", () => {
    const reviewRoot = "tests/fixtures/api-model/review";
    const reviewModel = loadApiModel({ packageRoot: resolve(repoRoot, reviewRoot) });
    const own = checkDocCoverage(reviewModel).filter((v) => v.symbol === "punctuationSummary");
    expect(own.map((v) => v.rule)).toEqual(["summary"]);
    // And the CLI surfaces it through --decl-path on the review fixture.
    const run = cli(["--root", reviewRoot, "--decl-path", "lib/punctuation.d.ts"]);
    expect(run.stdout + run.stderr, run.stderr).toMatch(/@fixture\/review#punctuationSummary summary:/);
  });
});

describe("doc-rules review fixes (driver amendment C)", () => {
  const reviewModel = loadApiModel({ packageRoot: resolve(repoRoot, "tests/fixtures/api-model/review") });
  const idsIn = (filter: Parameters<typeof checkDocCoverage>[1], symbol: string) =>
    checkDocCoverage(reviewModel, filter).filter((v) => v.symbol === symbol).map(violationId);

  it("names the problem of a punctuation-only summary (amendment B)", () => {
    const own = checkDocCoverage(reviewModel).filter((v) => v.symbol === "punctuationSummary");
    expect(own.map((v) => v.message)).toEqual(["summary must be a sentence"]);
  });

  it("flags member returns-void only when every overload returns void", () => {
    expect(idsIn(undefined, "MixedRunner")).toEqual([]);
    expect(idsIn(undefined, "VoidRunner")).toEqual(["returns-void|@fixture/review#VoidRunner.stop"]);
  });

  it("scopes member checks by the member's own declaration file", () => {
    const inherited = "member-summary|@fixture/review#ScopedChild.note";
    expect(idsIn(undefined, "ScopedChild")).toEqual([inherited]);
    expect(unmatchedDeclPaths(reviewModel, ["lib/scoped/base.d.ts"])).toEqual([]);
    expect(idsIn({ declPath: ["lib/scoped/base.d.ts"] }, "ScopedChild")).toEqual([inherited]);
    expect(idsIn({ declPath: ["lib/scoped/child.d.ts"] }, "ScopedChild")).toEqual([]);
  });

  it("flags undocumented members on merged interface declarations", () => {
    expect(idsIn(undefined, "MergedRecord")).toEqual(["member-summary|@fixture/review#MergedRecord.b"]);
    expect(idsIn(undefined, "MergedToken")).toEqual([]);
  });

  it("reports link-private for private, protected, ES private, and @internal member links while allowing public inherited ones", () => {
    expect(idsIn(undefined, "PublicMemberLinks")).toEqual([]);
    expect(idsIn(undefined, "PrivateMemberLinks")).toEqual([
      "link-private|@fixture/review#PrivateMemberLinks:Box.#secret",
      "link-private|@fixture/review#PrivateMemberLinks:Box.guarded",
      "link-private|@fixture/review#PrivateMemberLinks:Box.hidden",
      "link-private|@fixture/review#PrivateMemberLinks:Box.hiddenStatic",
      "link-private|@fixture/review#PrivateMemberLinks:Box.inheritedInternal",
      "link-private|@fixture/review#PrivateMemberLinks:Box.inheritedPrivate",
      "link-private|@fixture/review#PrivateMemberLinks:Box.inheritedProtected",
      "link-private|@fixture/review#PrivateMemberLinks:Box.internalMember",
    ]);
    expect(idsIn(undefined, "MissingMemberLink")).toEqual([
      "unresolved-link|@fixture/review#MissingMemberLink:Box.doesNotExist",
    ]);
  });
});

describe("CLI spec-review fixes (T1c)", { timeout: 30_000 }, () => {
  const fixtureArgs = ["--root", fixtureRoot];
  type CoverageJson = { slug: string; exports: number; documented: number; violations: number }[];

  it("resolves an alias entry to its target and says so on stderr", () => {
    const alias = cli([...fixtureArgs, "--entry", "kit", "--strict", "--json"]);
    const target = cli([...fixtureArgs, "--entry", "core", "--strict", "--json"]);
    expect(alias.stderr).toContain("doc-coverage: entry kit is an alias of core; checking core");
    expect(alias.status).toBe(target.status);
    expect(alias.status).toBe(1);
    const parsedAlias = JSON.parse(alias.stdout) as { violations: unknown[]; coverage: { slug: string }[] };
    expect(parsedAlias).toEqual(JSON.parse(target.stdout));
    expect(parsedAlias.violations.length).toBeGreaterThan(0);
    expect(parsedAlias.coverage.map((c) => c.slug)).toEqual(["core"]);
  });

  it("reports every violation and the same coverage with or without --strict", () => {
    const strict = cli([...fixtureArgs, "--strict", "--json"]);
    const defaultRun = cli([...fixtureArgs, "--json"]);
    expect(strict.status).toBe(1);
    expect(defaultRun.status).toBe(1);
    expect(defaultRun.stdout).toBe(strict.stdout);
    const parsed = JSON.parse(defaultRun.stdout) as { violations: unknown[]; coverage: CoverageJson };
    expect(parsed.violations).toHaveLength(violations.length);
    expect(parsed.coverage).toEqual(coverageRows(model, violations));

    const text = cli(fixtureArgs);
    expect(text.status).toBe(1);
    expect(text.stdout).toContain(`doc-coverage: ${violations.length} violation(s)`);
    const core = text.stdout.split("\n").find((line) => line.startsWith("@fixture/kit/core "))!;
    const stats = core.slice("@fixture/kit/core".length).trim();
    expect(text.stdout).toContain(`${stats}  (alias of @fixture/kit/core)`);
  });

  it("emits complete JSON through a pipe for the real package", () => {
    const real = loadApiModel({ packageRoot: repoRoot });
    const expected = checkDocCoverage(real).length;
    const run = spawnSync(
      "/bin/sh",
      ["-c", `"${process.execPath}" scripts/doc-coverage.mjs --strict --json | cat`],
      { cwd: repoRoot, encoding: "utf8", maxBuffer: 256 * 1024 * 1024 },
    );
    const parsed = JSON.parse(run.stdout) as { violations: unknown[] };
    expect(parsed.violations.length).toBe(expected);
  }, 60_000);
});

describe("CLI quality-review fixes (T1c fix 2)", { timeout: 30_000 }, () => {
  const fixture = ["--root", "tests/fixtures/api-model"];

  it("exits 2 when a combined filter selects nothing (finding 7)", () => {
    const run = cli([...fixture, "--entry", "ui", "--decl-path", "lib/core/", "--examples", "--strict"]);
    expect(run.status).toBe(2);
    expect(run.stderr).toContain("doc-coverage: the filter matches no declaration");
    expect(run.stdout).toBe("");
    // Each filter alone still selects something.
    expect(cli([...fixture, "--entry", "ui", "--strict"]).status).toBe(1);
    expect(cli([...fixture, "--entry", "core", "--decl-path", "lib/core/types.d.ts", "--strict"]).status).toBe(1);
  });

  it.each([["--help"], ["-h"]])("prints usage listing every flag for %s and exits 0 (finding 8)", (flag) => {
    const run = cli([flag]);
    expect(run.status).toBe(0);
    expect(run.stdout).toMatch(/^usage: node scripts\/doc-coverage\.mjs /);
    for (const option of [
      "--entry",
      "--decl-path",
      "--examples",
      "--json",
      "--strict",
      "--root",
      "--help",
    ]) {
      expect(run.stdout).toContain(option);
    }
  });

  it("prints the usage line on usage errors (finding 8)", () => {
    const unknownFlag = cli([...fixture, "--nope"]);
    expect(unknownFlag.status).toBe(2);
    expect(unknownFlag.stderr).toMatch(/^doc-coverage: .*--nope/m);
    expect(unknownFlag.stderr).toMatch(/^usage: node scripts\/doc-coverage\.mjs /m);
    const unknownEntry = cli([...fixture, "--entry", "nope"]);
    expect(unknownEntry.stderr).toMatch(/^usage: node scripts\/doc-coverage\.mjs /m);
  });
});

describe("real @pelen/kit package", () => {
  it("ships at 100%: no temporary baseline and zero doc violations", () => {
    expect(existsSync(resolve(repoRoot, "scripts/doc-coverage-baseline"))).toBe(false);
    const real = loadApiModel({ packageRoot: repoRoot });
    expect(checkDocCoverage(real).map(formatViolation)).toEqual([]);
  }, 20_000);
});
