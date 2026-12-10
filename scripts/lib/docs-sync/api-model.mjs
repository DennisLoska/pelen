// @ts-check
import { isAbsolute, relative, resolve, sep } from "node:path";
import ts from "typescript";
import { DocsConfigError } from "./errors.mjs";
import { buildSnippetChains } from "./fences.mjs";
import { entryPointsFromExports } from "./values.mjs";

/**
 * Public API model over the built `dist` types (implemented in T6).
 * @type {(ctx: import("./index.d.mts").DocsSyncContext) => import("./index.d.mts").ApiModel}
 */
export function createApiModel() {
  return {
    async exports() {
      throw new DocsConfigError("api-model exports() is implemented in T6");
    },
    async unionLiterals() {
      throw new DocsConfigError("api-model unionLiterals() is implemented in T6");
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
