import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import {
  decodeVlq,
  exportAnchor,
  groupedHomeSymbols,
  headingSlug,
  loadApiModel,
  typesEntries,
} from "../../scripts/lib/api-model.mjs";

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const fixtureRoot = resolve(repoRoot, "tests/fixtures/api-model");
const fixturePkg = JSON.parse(readFileSync(resolve(fixtureRoot, "package.json"), "utf8")) as {
  name: string;
  exports: Record<string, unknown>;
};
const model = loadApiModel({ packageRoot: fixtureRoot });
const sym = (id: string) => {
  const symbol = model.symbols[id];
  if (!symbol) throw new Error(`missing symbol ${id}`);
  return symbol;
};
const entry = (slug: string) => {
  const found = model.entries.find((candidate) => candidate.slug === slug);
  if (!found) throw new Error(`missing entry ${slug}`);
  return found;
};

describe("typesEntries", () => {
  it("lists one descriptor per exports entry with a types condition, in exports order", () => {
    expect(typesEntries(fixturePkg, fixtureRoot)).toEqual([
      { key: ".", specifier: "@fixture/kit", slug: "kit", typesFile: resolve(fixtureRoot, "lib/index.d.ts") },
      { key: "./core", specifier: "@fixture/kit/core", slug: "core", typesFile: resolve(fixtureRoot, "lib/core/index.d.ts") },
      { key: "./extra", specifier: "@fixture/kit/extra", slug: "extra", typesFile: resolve(fixtureRoot, "lib/extra/index.d.ts") },
      { key: "./ui", specifier: "@fixture/kit/ui", slug: "ui", typesFile: resolve(fixtureRoot, "lib/ui/index.d.ts") },
    ]);
  });

  it("derives nested slugs and skips CSS and package.json entries", () => {
    const pkg = {
      name: "@x/y",
      exports: {
        "./chat/server": { types: "./dist/chat/server/index.d.ts", import: "./dist/chat/server/index.js" },
        "./a.css": "./dist/a.css",
        "./package.json": "./package.json",
      },
    };
    expect(typesEntries(pkg, "/root")).toEqual([
      { key: "./chat/server", specifier: "@x/y/chat/server", slug: "chat-server", typesFile: resolve("/root", "dist/chat/server/index.d.ts") },
    ]);
  });
});

describe("loadApiModel on the fixture package", { timeout: 30_000 }, () => {
  it("reads package metadata and entries in exports order", () => {
    expect(model.packageName).toBe("@fixture/kit");
    expect(model.version).toBe("1.2.3");
    expect(model.entries.map((e) => e.slug)).toEqual(["kit", "core", "extra", "ui"]);
    expect(entry("core").typesFile).toBe("lib/core/index.d.ts");
  });

  it("reads @packageDocumentation summaries and detects alias entries", () => {
    expect(entry("core").summary).toBe("Core utilities of the fixture kit.");
    expect(entry("ui").summary).toBe("Fixture UI components.");
    expect(entry("extra").summary).toBeUndefined();
    expect(entry("kit").aliasOf).toBe("core");
    expect(entry("core").aliasOf).toBeUndefined();
    expect(entry("extra").aliasOf).toBeUndefined();
  });

  it("assigns Canonical Homes and lists re-exports, renamed re-exports, and external re-exports", () => {
    expect(entry("extra").exports).toEqual([
      { name: "ClassValue", symbolId: "external:clsx#ClassValue", canonical: false },
      { name: "createWidget", symbolId: "core#createWidget", canonical: false },
      { name: "double", symbolId: "extra#double", canonical: true },
      { name: "formatValue", symbolId: "core#format", canonical: false },
    ]);
    expect(sym("external:clsx#ClassValue").external).toBe("clsx");
    expect(sym("core#createWidget").home).toBe("core");
    expect(entry("kit").exports.every((e) => !e.canonical)).toBe(true);
  });

  it("classifies kinds, callables, components, icons and error classes", () => {
    const kinds = Object.fromEntries(
      ["createWidget", "format", "quickFormat", "WidgetCache", "KitError", "NotAllowedError", "WidgetOptions",
        "WidgetEvent", "WidgetSize", "DEFAULT_OPTIONS", "WidgetSchema"].map((n) => [n, sym(`core#${n}`).kind]),
    );
    expect(kinds).toEqual({
      createWidget: "function", format: "function", quickFormat: "const", WidgetCache: "class", KitError: "class",
      NotAllowedError: "class", WidgetOptions: "interface", WidgetEvent: "type", WidgetSize: "enum",
      DEFAULT_OPTIONS: "const", WidgetSchema: "const",
    });
    expect(sym("core#quickFormat").callable).toBe(true);
    expect(sym("core#WidgetCache").callable).toBe(false);
    expect(sym("core#KitError").isError).toBe(true);
    expect(sym("core#NotAllowedError").isError).toBe(true);
    expect(sym("core#WidgetCache").isError).toBe(false);
    expect(sym("ui#Panel").kind).toBe("component");
    expect(sym("ui#Badge").kind).toBe("component");
    expect(sym("ui#IconDot").kind).toBe("icon");
    expect(sym("ui#createIcon").kind).toBe("function");
    expect(sym("ui#Panel").returnKind).toBe("element");
    expect(sym("core#promiseVoid").returnKind).toBe("void");
    expect(sym("core#createWidget").returnKind).toBe("value");
  });

  it("prints every overload signature with comments removed", () => {
    expect(sym("core#format").signatures).toEqual([
      "function format(value: number): string;",
      "function format(value: number, digits: number): string;",
    ]);
    expect(sym("core#quickFormat").signatures).toEqual(["const quickFormat: (value: number) => string;"]);
    expect(sym("core#WidgetCache").signatures).toEqual(["class WidgetCache"]);
    expect(sym("core#format").params.map((p) => p.name)).toEqual(["value", "digits"]);
    expect(sym("core#withBinding").params).toEqual([
      { name: "{ a, b }", type: "Pair", optional: false, binding: true, doc: "The pair to sum." },
    ]);
  });

  it("walks own, nested, inherited-hidden, class, enum and union-arm members", () => {
    const paths = (id: string) => sym(id).members.map((m) => m.path);
    expect(paths("core#WidgetOptions")).toEqual([
      "name", "retries", "size", "label", "onRender", "retry", "retry.maxAttempts", "retry.backoff",
    ]);
    expect(paths("core#WidgetCache")).toEqual(["constructor", "count", "clear"]);
    expect(paths("core#WidgetSize")).toEqual(["Small", "Large"]);
    expect(paths("core#Child")).toEqual(["name", "id"]);
    expect(paths("core#WidgetSchema")).toEqual([]);
    expect(paths("core#DEFAULT_OPTIONS")).toEqual([]);
    const event = sym("core#WidgetEvent").members;
    expect(event.map((m) => [m.path, m.discriminant])).toEqual([
      ['[type="open"].type', true],
      ['[type="open"].at', false],
      ['[type="close"].type', true],
      ['[type="close"].reason', false],
    ]);
    const retries = sym("core#WidgetOptions").members.find((m) => m.path === "retries")!;
    expect(retries).toMatchObject({ optional: true, readonly: false, type: "number", kind: "property" });
    expect(retries.doc.default).toBe("3");
    const maxAttempts = sym("core#WidgetOptions").members.find((m) => m.path === "retry.maxAttempts")!;
    expect(maxAttempts.doc).toMatchObject({ summary: "Maximum attempts.", default: "2" });
    const ctor = sym("core#WidgetCache").members[0]!;
    expect(ctor.params).toEqual([{ name: "size", type: "number", optional: false, binding: false, doc: "Maximum entries." }]);
  });

  it("parses docs, resolves links, and slices @example text raw", () => {
    const doc = sym("core#createWidget").doc;
    expect(doc.summary).toBe("Creates a widget.");
    expect(doc.body).toBe("Widgets render once per call.");
    expect(doc.paramDocs).toEqual({ options: "Widget options." });
    expect(doc.returnsDoc).toBe("The new widget.");
    expect(doc.throws).toEqual([
      { target: "core#KitError", text: "[`KitError`](/api/core#kiterror) when `options.name` is empty." },
    ]);
    expect(doc.examples).toHaveLength(1);
    expect(doc.examples[0]!.title).toBe("Basic usage");
    const block = doc.examples[0]!.blocks[0]!;
    expect(block.lang).toBe("ts");
    expect(block.code).toContain("if (widget) {\n    widget.render();\n}");
    const dtsLines = readFileSync(resolve(fixtureRoot, "lib/core/fns.d.ts"), "utf8").split("\n");
    expect(dtsLines[block.line - 1]).toContain('import { createWidget } from "@fixture/kit/core";');

    expect(sym("core#WidgetOptions").doc.summary).toBe("Options for [`createWidget`](/api/core#createwidget).");
    expect(sym("core#NotAllowedError").doc.summary).toBe("Raised when [a name](/api/core#widgetoptions) is not allowed.");
    expect(sym("core#badLink").doc.links).toEqual([
      { raw: "nowhere", text: "nowhere", external: false },
      { raw: "Hidden", text: "Hidden", private: true, external: false },
    ]);
    expect(sym("core#badLink").doc.summary).toBe("Calls `nowhere` and `Hidden`.");
    expect(sym("core#badTag").doc.tags).toEqual(["since", "return", "example"]);
    expect(sym("core#deprecatedNoReason").doc.deprecated).toBe("");
    expect(sym("core#internalFn").doc.internal).toBe(true);
    expect(sym("core#badExampleFence").doc.examples[0]!.blocks).toEqual([]);
  });

  it("assigns page anchors that match DocProse heading ids, deduplicating case collisions", () => {
    expect(headingSlug("`createWidget`")).toBe("createwidget");
    expect(exportAnchor("THEME_INLINE_SCRIPT")).toBe("themeinlinescript");
    expect(sym("core#widgetEvent").anchor).toBe("widgetevent");
    expect(sym("core#WidgetEvent").anchor).toBe("widgetevent-2");
    expect(sym("core#DEFAULT_OPTIONS").anchor).toBe("defaultoptions");
    expect(sym("ui#IconDot").anchor).toBe("icons");
    expect(groupedHomeSymbols(model, "core").map((g) => g.title)).toEqual([
      "Functions", "Classes", "Constants", "Interfaces", "Types", "Enums",
    ]);
    expect(groupedHomeSymbols(model, "ui").map((g) => g.title)).toEqual(["Functions", "Components", "Interfaces", "Icons"]);
  });

  it("maps declarations back to source lines through .d.ts.map", () => {
    expect(decodeVlq("AAoBA")).toEqual([0, 0, 20, 0]);
    expect(decodeVlq("D")).toEqual([-1]);
    const location = sym("core#createWidget").location;
    expect(location.dts).toBe("lib/core/fns.d.ts");
    expect(location.src).toBe("src/core/fns.ts");
    expect(location.srcLine).toBe(location.line + 20);
    expect(sym("core#KitError").location.src).toBeUndefined();
  });

  it("is JSON-serializable", () => {
    expect(JSON.parse(JSON.stringify(model))).toEqual(model);
  });

  it("fails clearly when a types file is missing", () => {
    const dir = mkdtempSync(join(tmpdir(), "api-model-missing-"));
    try {
      mkdirSync(join(dir, "lib"));
      writeFileSync(join(dir, "package.json"), JSON.stringify({ name: "@x/y", version: "0.0.0", exports: { ".": { types: "./lib/missing.d.ts" } } }));
      expect(() => loadApiModel({ packageRoot: dir })).toThrow(/types file missing: lib\/missing\.d\.ts\. Run `npm run build` first\./);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("loadApiModel review fixes (T1a)", { timeout: 30_000 }, () => {
  const reviewRoot = resolve(fixtureRoot, "review");
  const review = loadApiModel({ packageRoot: reviewRoot });
  const rsym = (name: string) => {
    const symbol = review.symbols[`kit#${name}`];
    if (!symbol) throw new Error(`missing review symbol ${name}`);
    return symbol;
  };
  const member = (name: string, path: string) => {
    const found = rsym(name).members.find((m) => m.path === path);
    if (!found) throw new Error(`missing member ${name}.${path}`);
    return found;
  };
  const reviewLine = (file: string, needle: string, nth = 0) => {
    const lines = readFileSync(resolve(reviewRoot, "lib", file), "utf8").split("\n");
    const hits = lines.flatMap((l, i) => (l.includes(needle) ? [i + 1] : []));
    return hits[nth];
  };

  it("follows union, intersection and bare-alias references into hidden interfaces and aliases", () => {
    expect(rsym("HandlerOptions").members.map((m) => m.path)).toEqual([
      "[0].engine", "[0].router", "[0].authorize", "[0].onValue", "[0].name", "[0].maybe", "[0].fetch",
      "[1].engine", "[1].router", "[1].authorize", "[1].mode", "[1].verbose",
    ]);
    expect(rsym("BareOptions").members.map((m) => m.path)).toEqual([
      "engine", "router", "authorize", "onValue", "name", "maybe", "fetch",
    ]);
    expect(rsym("MixedOptions").members.map((m) => m.path)).toEqual(["mixed"]);
    expect(member("HandlerOptions", "[1].verbose").doc.summary).toBe("Verbose logging.");
  });

  it("keeps all method signatures even when only the first overload has docs", () => {
    expect(member("MixedRunner", "run").signatures).toEqual(["run(): void", "run(a: number): number"]);
  });

  it("adopts the first documented overload's doc and location for members", () => {
    const run = member("Runner", "run");
    expect(run.doc.summary).toBe("Runs with two values.");
    expect(run.params).toEqual([
      { name: "a", type: "number", optional: false, binding: false, doc: "First value." },
      { name: "b", type: "number", optional: false, binding: false, doc: "Second value." },
    ]);
    expect(run.location.line).toBe(reviewLine("overloads.d.ts", "run(a: number, b: number)"));
  });

  it("keeps nested discriminants and picks a discriminant with unique literals", () => {
    const flags = (name: string) => rsym(name).members.map((m) => [m.path, m.discriminant]);
    expect(flags("Nested")).toEqual([
      ['[kind="a"].kind', true],
      ['[kind="a"].inner', false],
      ['[kind="a"].inner.[mode="x"].mode', true],
      ['[kind="a"].inner.[mode="x"].x', false],
      ['[kind="a"].inner.[mode="y"].mode', true],
      ['[kind="a"].inner.[mode="y"].y', false],
      ['[kind="b"].kind', true],
      ['[kind="b"].b', false],
    ]);
    expect(flags("SharedFirst")).toEqual([
      ['[type="a"].ver', true],
      ['[type="a"].type', true],
      ['[type="a"].a', false],
      ['[type="b"].ver', true],
      ['[type="b"].type', true],
      ['[type="b"].b', false],
    ]);
    expect(flags("NoUnique")).toEqual([
      ["[0].ver", true],
      ["[0].value", false],
      ["[1].ver", true],
      ["[1].value", false],
    ]);
  });

  it("reads @example titles written on the lines after the tag", () => {
    const [example] = rsym("titled").doc.examples;
    expect(example?.title).toBe("Multi-line title text");
    expect(example?.blocks).toHaveLength(1);
  });

  it("marks callable members", () => {
    const callable = Object.fromEntries(rsym("BareOptions").members.map((m) => [m.path, m.callable]));
    expect(callable).toEqual({
      engine: false, router: false, authorize: true, onValue: true, name: false, maybe: false, fetch: true,
    });
    expect(member("Runner", "run").callable).toBe(true);
  });

  it("concatenates examples and throws across overloads, deduplicating identical ones", () => {
    const doc = rsym("parse").doc;
    expect(doc.examples.map((e) => e.title)).toEqual(["First", "Second"]);
    expect(doc.throws).toEqual([
      { target: "kit#ParseError", text: "[`ParseError`](/api/kit#parseerror) when the text is empty." },
      { target: "kit#RadixError", text: "[`RadixError`](/api/kit#radixerror) when the radix is invalid." },
    ]);
  });

  it("resolves links in @default values and entry summaries", () => {
    const mode = member("HandlerOptions", "[1].mode");
    expect(mode.doc.default).toBe("[`DEFAULT_MODE`](/api/kit#defaultmode)");
    expect(mode.doc.links).toEqual([{ raw: "DEFAULT_MODE", text: "DEFAULT_MODE", target: "kit#DEFAULT_MODE", external: false }]);
    const kit = review.entries.find((e) => e.slug === "kit")!;
    expect(kit.summary).toBe("Review fixtures built around [`HandlerOptions`](/api/kit#handleroptions).");
    expect(kit.links).toEqual([
      { raw: "HandlerOptions", text: "HandlerOptions", target: "kit#HandlerOptions", external: false },
    ]);
  });

  it("leaves code spans alone and verifies member links", () => {
    const doc = rsym("linkSpans").doc;
    expect(doc.summary).toBe("Uses `{@link SharedOptions}` literally and links [`SharedOptions`](/api/kit#sharedoptions).");
    expect(doc.body).toBe("Links [a member](/api/kit#runner) and `a stale member`.");
    expect(doc.links).toEqual([
      { raw: "SharedOptions", text: "SharedOptions", target: "kit#SharedOptions", external: false },
      { raw: "Runner.run", text: "a member", target: "kit#Runner", external: false },
      { raw: "Runner.stale", text: "a stale member", external: false },
    ]);
  });

  it("prints renamed exports under their public name", () => {
    expect(rsym("renamedValue").signatures).toEqual(["const renamedValue: number;"]);
    expect(rsym("renamedFn").signatures).toEqual(["function renamedFn(): void;"]);
  });

  it("inlines a hidden type at every use, not only the first, and terminates on cycles", () => {
    expect(rsym("Siblings").members.map((m) => m.path)).toEqual(["from", "from.a", "from.id", "to", "to.b", "to.id"]);
    expect(member("Siblings", "to.id").doc.summary).toBe("Shared id.");
    expect(rsym("Reused").members.map((m) => m.path)).toEqual(["nested", "nested.x", "nested.id", "id"]);
    expect(rsym("Tree").members.map((m) => m.path)).toEqual([
      "root", "root.top", "root.value", "root.child", "root.child.deep",
    ]);
  });

  it("walks the resolved apparent type of a hidden conditional alias, skipping exported owners", () => {
    expect(rsym("ConditionalOptions").members.map((m) => m.path)).toEqual(["endpoint", "createContext"]);
    const createContext = member("ConditionalOptions", "createContext");
    expect(createContext).toMatchObject({ kind: "property", optional: true, callable: true });
    expect(createContext.doc.summary).toBe("Builds the request context.");
    expect(createContext.location.line).toBe(reviewLine("conditional.d.ts", "createContext?:"));
  });

  it("never pairs code-span backticks across a blank line", () => {
    const doc = rsym("strayTick").doc;
    expect(doc.body).toBe("A stray ` backtick.\n\nSee [`Siblings`](/api/kit#siblings) and `code`.");
    expect(doc.links).toEqual([{ raw: "Siblings", text: "Siblings", target: "kit#Siblings", external: false }]);
  });

  it("resolves links inside escaped backticks while leaving real code spans after even backslashes untouched", () => {
    const doc = rsym("escapedBacktickLinks").doc;
    expect(doc.summary).toBe("Resolves \\`[`Plain`](/api/kit#plain)\\` and ignores \\\\`{@link Plain}` as code.");
    expect(doc.links).toEqual([{ raw: "Plain", text: "Plain", target: "kit#Plain", external: false }]);
  });

  it("fails clearly on stale or partial build output", () => {
    const dir = mkdtempSync(join(tmpdir(), "api-model-stale-"));
    try {
      mkdirSync(join(dir, "lib"));
      writeFileSync(join(dir, "package.json"), JSON.stringify({ name: "@x/y", version: "0.0.0", exports: { ".": { types: "./lib/index.d.ts" } } }));
      writeFileSync(join(dir, "lib/index.d.ts"), 'export * from "./gone.js";\n');
      expect(() => loadApiModel({ packageRoot: dir })).toThrow(/lib\/index\.d\.ts: cannot resolve "\.\/gone\.js".*npm run build/);
      writeFileSync(join(dir, "lib/index.d.ts"), "declare const x: number;\n");
      expect(() => loadApiModel({ packageRoot: dir })).toThrow(/lib\/index\.d\.ts is not a module.*npm run build/);
      writeFileSync(join(dir, "lib/a.d.ts"), "export declare const kept: number;\n");
      writeFileSync(join(dir, "lib/index.d.ts"), 'export { kept, Gone } from "./a.js";\n');
      expect(() => loadApiModel({ packageRoot: dir })).toThrow(/lib\/index\.d\.ts: "Gone" is not exported by "\.\/a\.js".*npm run build/);
      writeFileSync(join(dir, "lib/index.d.ts"), 'import { Gone } from "./a.js";\nexport declare const y: Gone;\n');
      expect(() => loadApiModel({ packageRoot: dir })).toThrow(/lib\/index\.d\.ts: "Gone" is not exported by "\.\/a\.js".*npm run build/);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("overload and parameter documentation", () => {
  const { symbols } = loadApiModel({ packageRoot: resolve(fixtureRoot, "r1-model") });

  it("reserves named parameter tags before attaching binding-pattern docs", () => {
    expect(symbols["kit#take"]!.params.map((p) => p.doc)).toEqual([undefined, "Maximum count."]);
  });

  it("uses the value-returning overload's type and docs after a void overload", () => {
    expect(symbols["kit#run"]!.returns).toEqual({ type: "number", doc: "The result." });
  });

  it("parenthesizes low-precedence overload return types in unions", () => {
    expect(symbols["kit#choose"]!.returns?.type).toBe("(() => string) | number");
    expect(symbols["kit#construct"]!.returns?.type).toBe("(new () => Pair) | (T extends string ? string : number)");
  });

  it("excludes shadowed hidden methods while retaining inherited overloads", () => {
    const members = symbols["kit#Child"]!.members;
    const read = members.find((m) => m.path === "read")!;
    expect(read.signatures ?? [read.type]).toEqual(["read(): string"]);
    expect(read.doc.deprecated).toBeUndefined();
    expect(members.find((m) => m.path === "fetch")?.signatures).toEqual(["fetch(): string", "fetch(index: number): number"]);
  });

  it("pools secondary overload flags and tags", () => {
    expect(symbols["kit#run"]!.doc).toMatchObject({
      internal: true, experimental: true, deprecated: "", tags: expect.arrayContaining(["since", "internal"]),
    });
  });

  it("resolves merged method links in the declaring file's scope", () => {
    const method = symbols["kit#Runner"]!.members[0]!;
    expect(method.params?.[0]?.doc).toBe("A [`LocalPair`](/api/kit#pair).");
    expect(method.doc.returnsDoc).toBe("The [`LocalPair`](/api/kit#pair).");
    expect(method.doc.links).toContainEqual(expect.objectContaining({ raw: "MissingMemberTarget" }));
  });
});

describe("loadApiModel on the real @pelen/kit package", { timeout: 30_000 }, () => {
  it("reports both pelen return types in overload order", () => {
    const real = loadApiModel({ packageRoot: repoRoot });
    expect(real.symbols["ai#pelen"]?.returns?.type).toBe("RouterBuilder | Router & TextEmbedder");
  });

  it("loads every Entry Point within budget with Canonical Homes, aliases and collision-safe anchors", () => {
    const started = performance.now();
    const real = loadApiModel({ packageRoot: repoRoot });
    // Spec budget is 3 s; the guard is generous for slow CI runners.
    expect(performance.now() - started).toBeLessThan(10_000);
    expect(real.entries.find((e) => e.key === "./chat/server")?.slug).toBe("chat-server");
    expect(real.entries.find((e) => e.slug === "kit")?.aliasOf).toBe("ai");
    expect(real.symbols["ai#PelenError"]?.isError).toBe(true);
    expect(real.symbols["chat#reduceChat"]?.location.src).toBe("src/chat/reducer.ts");
    expect(real.symbols["ai#toolMediaResult"]?.anchor).toBe("toolmediaresult");
    expect(real.symbols["ai#ToolMediaResult"]?.anchor).toBe("toolmediaresult-2");
    expect(real.symbols["ui#IconBot"]?.kind).toBe("icon");
    expect(real.symbols["ui#Button"]?.kind).toBe("component");
    expect(real.entries.find((e) => e.slug === "ui")?.exports.find((e) => e.name === "ClassValue")?.symbolId).toBe(
      "external:clsx#ClassValue",
    );
  }, 30_000);

  it("walks hidden union-arm interfaces and marks callable members", () => {
    const real = loadApiModel({ packageRoot: repoRoot });
    const names = (real.symbols["chat-server#CreateChatHandlerOptions"]?.members ?? []).map((m) => m.path.replace(/^\[[^\]]*\]\./, ""));
    expect(names).toEqual(expect.arrayContaining(["engine", "router", "authorize"]));
    const authorize = real.symbols["eval-server#CreateEvalHandlerOptions"]?.members.find((m) => m.path === "authorize");
    expect(authorize?.callable).toBe(true);
    const fetchMember = real.symbols["ui#CreateAiSettingsOptions"]?.members.find((m) => m.path.endsWith(".fetch"));
    expect(fetchMember?.callable).toBe(true);
  }, 30_000);
});

describe("loadApiModel review fixes (T1b)", () => {
  const review = loadApiModel({ packageRoot: resolve(fixtureRoot, "review") });

  it("prefers a conditional branch whose property type is not never/undefined", () => {
    const symbol = review.symbols["kit#ModeOptions"]!;
    expect(symbol.members.map((m) => m.path)).toEqual(["mode"]);
    expect(symbol.members[0]).toMatchObject({ type: '"a" | "b"', optional: true });
    expect(symbol.members[0]!.doc.summary).toBe("Selected mode.");
  });
});

describe("signature and @default parsing (T3)", () => {
  const review = loadApiModel({ packageRoot: resolve(fixtureRoot, "review") });
  const truncated = loadApiModel({ packageRoot: resolve(fixtureRoot, "truncated") });

  /** Net nesting depth of `{}`, `()` and `[]` outside string literals. */
  const delimiterDepth = (text: string) =>
    [...text.replace(/"(?:[^"\\]|\\.)*"/g, '""')].reduce((depth, char) => {
      if (char === "{" || char === "(" || char === "[") return depth + 1;
      if (char === "}" || char === ")" || char === "]") return depth - 1;
      return depth;
    }, 0);

  it("joins a continued @default with a space when the first line already carries prose", () => {
    const options = review.symbols["kit#ContinuationOptions"];
    if (!options) throw new Error("missing ContinuationOptions");
    expect(Object.fromEntries(options.members.map((member) => [member.path, member.doc.default]))).toEqual({
      client: "undefined — no client is selected; with <EvalLab client> it picks the first available one.",
      retries: "3 — Uses the documented retry count.",
    });
  });

  it("truncates a long union signature only at a union-arm boundary", () => {
    const symbol = truncated.symbols["kit#LongUnion"];
    if (!symbol) throw new Error("missing LongUnion");
    const [signature] = symbol.signatures;
    expect(signature).toBeDefined();
    const lines = signature!.split("\n");
    expect(lines.at(-1)).toBe("// … truncated");
    const body = lines.slice(0, -1).join("\n");
    // No arm is cut mid-way: every opened delimiter is closed again.
    expect(delimiterDepth(body)).toBe(0);
    expect(body.trimEnd().endsWith("}")).toBe(true);
    const arms = [...body.matchAll(/kind: "(arm\d+)";/g)].map((match) => match[1]);
    expect(arms.length).toBeGreaterThanOrEqual(10);
    expect(arms).toEqual(arms.map((_, index) => `arm${String(index).padStart(2, "0")}`));
  });

  it("keeps a signature that fits within the line budget untouched", () => {
    const symbol = truncated.symbols["kit#ShortUnion"];
    if (!symbol) throw new Error("missing ShortUnion");
    expect(symbol.signatures[0]).not.toContain("truncated");
    expect(symbol.signatures[0]).toContain('kind: "only";');
  });
});

describe("merged declarations and private member links (final review)", () => {
  const review = loadApiModel({ packageRoot: resolve(fixtureRoot, "review") });
  const rsym = (name: string) => {
    const symbol = review.symbols[`kit#${name}`];
    if (!symbol) throw new Error(`missing review symbol ${name}`);
    return symbol;
  };

  it("collects and deduplicates members across all merged declarations in declaration order", () => {
    const merged = rsym("MergedRecord");
    expect(merged.members.map((m) => m.path)).toEqual(["a", "shared", "b", "c"]);
    expect(merged.members.find((m) => m.path === "shared")?.doc.summary).toBe(
      "Shared field documented on the first declaration.",
    );
    expect(merged.members.find((m) => m.path === "c")?.doc.summary).toBe("Third field on the second declaration.");
    expect(rsym("MergedToken").members.map((m) => m.path)).toEqual(["label"]);
  });

  it("prioritizes own members in later merged declarations over inherited members", () => {
    const { members } = rsym("MergedOverrideChild");
    expect(members.find((member) => member.path === "value")).toMatchObject({
      type: "string",
      doc: { summary: "Child doc." },
    });
  });

  it("prioritizes a merged hidden base's own members while preserving member order", () => {
    const { members } = rsym("InheritsMergedOverride");
    expect(members.find((member) => member.path === "value")).toMatchObject({
      type: "string",
      doc: { summary: "Hidden override doc." },
    });
    expect(members.map((member) => member.path)).toEqual(["label", "value", "firstInherited", "secondInherited"]);
  });

  it("keeps public and inherited public member links resolving", () => {
    const doc = rsym("PublicMemberLinks").doc;
    expect(doc.links).toEqual([
      { raw: "Box.visible", text: "Box.visible", target: "kit#Box", external: false },
      { raw: "Box.inheritedPublic", text: "Box.inheritedPublic", target: "kit#Box", external: false },
      { raw: "Box.publicStatic", text: "Box.publicStatic", target: "kit#Box", external: false },
    ]);
    expect(doc.summary).toBe(
      "Links [`Box.visible`](/api/kit#box), [`Box.inheritedPublic`](/api/kit#box), and [`Box.publicStatic`](/api/kit#box).",
    );
  });

  it("marks private, protected, ES private, and @internal member links as private and does not rewrite them", () => {
    const doc = rsym("PrivateMemberLinks").doc;
    const expectedRaws = [
      "Box.hidden",
      "Box.guarded",
      "Box.#secret",
      "Box.internalMember",
      "Box.hiddenStatic",
      "Box.inheritedProtected",
      "Box.inheritedPrivate",
      "Box.inheritedInternal",
    ];
    expect(doc.links).toEqual(
      expectedRaws.map((raw) => ({ raw, text: raw, external: false, private: true })),
    );
    expect(doc.summary).not.toContain("/api/");
    for (const raw of expectedRaws) expect(doc.summary).toContain(`\`${raw}\``);

    expect(rsym("MissingMemberLink").doc.links).toEqual([
      { raw: "Box.doesNotExist", text: "Box.doesNotExist", external: false },
    ]);
  });
});
