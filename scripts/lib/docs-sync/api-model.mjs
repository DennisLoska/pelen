// @ts-check
import { isAbsolute, relative, resolve, sep } from "node:path";
import ts from "typescript";
import { DocsConfigError } from "./errors.mjs";
import { buildSnippetChains } from "./fences.mjs";
import { entryPointsFromExports } from "./values.mjs";

/** @typedef {import("./index.d.mts").DocsSyncContext} DocsSyncContext */
/** @typedef {import("./index.d.mts").PublicExport} PublicExport */

/**
 * Source barrel for an Entry Point `types` path: `./dist/x/index.d.ts` → `src/x/index.ts` (or `.tsx`);
 * a types path outside `./dist/` is its own barrel.
 * @param {DocsSyncContext} ctx
 * @param {string} types
 */
function barrelOf(ctx, types) {
  const rel = types.replace(/^\.\//, "");
  if (!rel.startsWith("dist/")) return rel;
  const tsPath = `src/${rel.slice("dist/".length).replace(/\.d\.ts$/, ".ts")}`;
  if (ctx.fs.exists(tsPath)) return tsPath;
  const tsx = tsPath.replace(/\.ts$/, ".tsx");
  return ctx.fs.exists(tsx) ? tsx : tsPath;
}

/** @param {string} s */
const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/**
 * Whether an export symbol is exported type-only (`export type { X }` / `export type * from`).
 * @param {ts.Symbol} sym
 */
function isTypeOnlyExport(sym) {
  return (sym.declarations ?? []).some(
    (d) => (ts.isExportSpecifier(d) && (d.isTypeOnly || d.parent.parent.isTypeOnly)) || (ts.isExportDeclaration(d) && d.isTypeOnly),
  );
}

/**
 * Resolved module symbols per Entry Point specifier (root last), built over the shared Docs Program.
 * @param {DocsSyncContext} ctx
 */
function apiModules(ctx) {
  return ctx.cache("api-modules", async () => {
    const { program, entryTypes } = await getDocsProgram(ctx);
    const checker = program.getTypeChecker();
    const root = ctx.packageJson.name ?? "@pelen/kit";
    const entries = entryPointsFromExports(ctx.packageJson.exports, root).ts;
    const ordered = [...entries.filter((e) => e.specifier !== root), ...entries.filter((e) => e.specifier === root)];
    /** @type {{ specifier: string; sf: ts.SourceFile; moduleSymbol: ts.Symbol; barrel: string }[]} */
    const modules = [];
    for (const ep of ordered) {
      const abs = entryTypes.get(ep.specifier);
      const sf = abs ? program.getSourceFile(abs) : undefined;
      if (!sf) {
        throw new DocsConfigError(`${ep.specifier}: ${ep.types?.replace(/^\.\//, "")} is missing. Run \`npm run build\` first.`);
      }
      const moduleSymbol = checker.getSymbolAtLocation(sf);
      if (!moduleSymbol) continue;
      modules.push({ specifier: ep.specifier, sf, moduleSymbol, barrel: barrelOf(ctx, /** @type {string} */ (ep.types)) });
    }
    return { checker, modules };
  });
}

/**
 * Public API model over the built `dist` types of every TypeScript Entry Point, reusing the shared
 * Docs Program (`getDocsProgram`). Exports are deduplicated by declaration, so the root Entry Point
 * re-exporting `ai` attributes each name to the specific Entry Point.
 * @param {DocsSyncContext} ctx
 * @returns {import("./index.d.mts").ApiModel}
 */
export function createApiModel(ctx) {
  /**
   * @param {ts.TypeChecker} checker
   * @param {{ specifier: string; moduleSymbol: ts.Symbol; barrel: string }} mod
   * @param {Set<string>} [seen] declaration keys already attributed (deduplication across Entry Points)
   * @returns {PublicExport[]}
   */
  const exportsOfModule = (checker, { specifier, moduleSymbol, barrel }, seen) => {
    const barrelLines = ctx.fs.exists(barrel) ? ctx.fs.read(barrel).split(/\r?\n/) : [];
    /** @type {PublicExport[]} */ const out = [];
    for (const sym of checker.getExportsOfModule(moduleSymbol)) {
      const target = sym.flags & ts.SymbolFlags.Alias ? checker.getAliasedSymbol(sym) : sym;
      if (seen) {
        const decl = target.declarations?.[0];
        const key = decl ? `${decl.getSourceFile().fileName}:${decl.pos}:${sym.name}` : `${specifier}:${sym.name}`;
        if (seen.has(key)) continue;
        seen.add(key);
      }
      const kind = target.flags & ts.SymbolFlags.Value && !isTypeOnlyExport(sym) ? "value" : "type";
      const re = new RegExp(`\\b${escapeRe(sym.name)}\\b`);
      const idx = barrelLines.findIndex((l) => re.test(l));
      /** @type {PublicExport} */ const e = { specifier, name: sym.name, kind, file: barrel };
      if (idx >= 0) e.line = idx + 1;
      out.push(e);
    }
    return out;
  };

  return {
    exports() {
      return ctx.cache("api-exports", async () => {
        const { checker, modules } = await apiModules(ctx);
        /** @type {Set<string>} */ const seen = new Set();
        return Object.freeze(modules.flatMap((m) => exportsOfModule(checker, m, seen)));
      });
    },
    exportsOf(specifier) {
      return ctx.cache(`api-exports:${specifier}`, async () => {
        const { checker, modules } = await apiModules(ctx);
        const mod = modules.find((m) => m.specifier === specifier);
        if (!mod) throw new DocsConfigError(`exportsOf: Entry Point ${specifier} not found in package.json#exports`);
        return Object.freeze(exportsOfModule(checker, mod));
      });
    },
    async unionLiterals(specifier, typeName, prop) {
      const { checker, modules } = await apiModules(ctx);
      const mod = modules.find((m) => m.specifier === specifier);
      if (!mod) throw new DocsConfigError(`unionLiterals: Entry Point ${specifier} not found in package.json#exports`);
      const sym = checker.getExportsOfModule(mod.moduleSymbol).find((s) => s.name === typeName);
      if (!sym) throw new DocsConfigError(`unionLiterals: ${specifier} does not export ${typeName}`);
      const target = sym.flags & ts.SymbolFlags.Alias ? checker.getAliasedSymbol(sym) : sym;
      const type = checker.getDeclaredTypeOfSymbol(target);
      /** @type {string[]} */ const values = [];
      for (const member of type.isUnion() ? type.types : [type]) {
        const p = checker.getPropertyOfType(member, prop);
        const t = p ? checker.getTypeOfSymbolAtLocation(p, mod.sf) : undefined;
        const literals = t ? (t.isUnion() ? t.types : [t]) : [];
        if (literals.length === 0 || !literals.every((l) => l.isStringLiteral())) {
          throw new DocsConfigError(
            `unionLiterals: a member of ${specifier} ${typeName} has no string-literal "${prop}" discriminant (${checker.typeToString(member)})`,
          );
        }
        for (const l of literals) if (l.isStringLiteral()) values.push(l.value);
      }
      return values;
    },
  };
}

/**
 * Compiler host that serves virtual snippet modules first, then repo files through `ctx.fs`
 * (so in-memory fixture contexts work), and falls back to disk for node_modules and TS libs.
 * @param {import("./index.d.mts").DocsSyncContext} ctx
 * @param {ts.CompilerOptions} options
 * @param {ReadonlyMap<string, string>} virtual absolute path → source
 */
function overlayHost(ctx, options, virtual) {
  const host = ts.createCompilerHost(options, true);
  /** @param {string} f */
  const rel = (f) => {
    const r = relative(ctx.repoRoot, f);
    return r.startsWith("..") || isAbsolute(r) ? undefined : r.split(sep).join("/");
  };
  /** @param {string} f @returns {string | undefined} */
  const read = (f) => {
    const abs = resolve(f);
    const v = virtual.get(abs);
    if (v !== undefined) return v;
    const r = rel(abs);
    if (r === undefined || r === "" || r.startsWith("node_modules/") || r.includes("/node_modules/")) return undefined;
    return ctx.fs.exists(r) ? ctx.fs.read(r) : undefined;
  };
  const baseGet = host.getSourceFile.bind(host);
  const baseExists = host.fileExists.bind(host);
  const baseRead = host.readFile.bind(host);
  host.getSourceFile = (f, lv, onError) => {
    const t = read(f);
    return t !== undefined ? ts.createSourceFile(f, t, lv, true) : baseGet(f, lv, onError);
  };
  host.fileExists = (f) => read(f) !== undefined || baseExists(f);
  // Module resolution probes a directory before its files, so directories that exist only in
  // `ctx.fs` (in-memory fixtures) or as virtual modules must count too.
  /** @type {Map<string, boolean>} */ const dirs = new Map();
  const baseDirExists = host.directoryExists?.bind(host);
  host.directoryExists = (d) => {
    const abs = resolve(d);
    const known = dirs.get(abs);
    if (known !== undefined) return known;
    let found = baseDirExists ? baseDirExists(d) : false;
    if (!found) {
      const r = rel(abs);
      found =
        [...virtual.keys()].some((k) => k.startsWith(`${abs}${sep}`)) ||
        (r !== undefined && r !== "" && !r.startsWith("node_modules/") && !r.includes("/node_modules/") && ctx.fs.glob([`${r}/**`]).length > 0);
    }
    dirs.set(abs, found);
    return found;
  };
  host.readFile = (f) => read(f) ?? baseRead(f);
  host.getCurrentDirectory = () => ctx.repoRoot;
  return host;
}

/**
 * Shared TypeScript Program over every Snippet Chain plus the Entry Point `.d.ts` files.
 * Built lazily once per context (cached as "docs-program") and reused by the snippets and api-model gates.
 * Entry Point specifiers map to their `package.json#exports` `types` conditions, so a new Entry Point is
 * checked automatically.
 * @param {import("./index.d.mts").DocsSyncContext} ctx
 * @returns {Promise<import("./index.d.mts").DocsProgram>}
 */
export function getDocsProgram(ctx) {
  return ctx.cache("docs-program", async () => {
    const { chains, findings } = buildSnippetChains(await ctx.corpus());
    /** @type {Map<string, string>} */
    const virtual = new Map([[resolve(ctx.repoRoot, ".docs-check/__ambient__.d.ts"), 'declare module "*.css";\n']]);
    for (const chain of chains) virtual.set(resolve(ctx.repoRoot, chain.fileName), chain.source);
    const entries = entryPointsFromExports(ctx.packageJson.exports, ctx.packageJson.name);
    /** @type {Map<string, string>} */
    const entryTypes = new Map(entries.ts.map((e) => [e.specifier, resolve(ctx.repoRoot, /** @type {string} */ (e.types))]));
    /** @type {ts.CompilerOptions} */
    const options = {
      target: ts.ScriptTarget.ES2023,
      module: ts.ModuleKind.ESNext,
      moduleResolution: ts.ModuleResolutionKind.Bundler,
      lib: ["lib.es2023.d.ts", "lib.dom.d.ts"],
      types: ["node"],
      strict: true,
      noEmit: true,
      skipLibCheck: true,
      jsx: ts.JsxEmit.Preserve,
      jsxImportSource: "solid-js",
      moduleDetection: ts.ModuleDetectionKind.Force,
      allowJs: true,
      checkJs: true,
      paths: Object.fromEntries([...entryTypes].map(([spec, file]) => [spec, [file]])),
    };
    const host = overlayHost(ctx, options, virtual);
    const rootNames = [...virtual.keys(), ...[...entryTypes.values()].filter((f) => host.fileExists(f))];
    const program = ts.createProgram({ rootNames, options, host });
    const optionDiagnostics = [...program.getOptionsDiagnostics(), ...program.getGlobalDiagnostics()];
    if (optionDiagnostics.length > 0) {
      throw new DocsConfigError(
        `snippet TypeScript program is misconfigured: ${optionDiagnostics.map((d) => ts.flattenDiagnosticMessageText(d.messageText, " ")).join("; ")}`,
      );
    }
    return { program, chains, directiveFindings: findings, entryTypes };
  });
}
