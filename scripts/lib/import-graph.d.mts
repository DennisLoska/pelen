export type ImportViolationReason = "builtin" | "node-types-reference" | "unresolved" | "unreadable";
export interface ImportViolation { readonly from: string; readonly specifier: string; readonly reason: ImportViolationReason }
export interface WalkImportGraphOptions {
  /** Absolute URLs (e.g. `file:///…/dist/ai/index.js`) to start from. */
  readonly entries: readonly string[];
  /** Reads a file by absolute URL; throwing reports an `unreadable` violation from the importing file with its original specifier (entries report their own URL). */
  readonly readText: (url: string) => string;
  /** Resolves a bare specifier (e.g. a `@pelen/kit/*` self-reference) to an absolute URL, or `undefined`; returning `undefined` or throwing (e.g. a wrapped `import.meta.resolve`) is reported as `unresolved`. */
  readonly resolveBare: (specifier: string, fromUrl: string) => string | undefined;
  /** Bare built-in names, e.g. `builtinModules` from `node:module`; matched exactly (`node:`-only entries never match bare names). */
  readonly builtins: readonly string[];
  /** Packages (and their subpaths) the walk never descends into, e.g. `openai` and optional peers. */
  readonly stopPackages: readonly string[];
  /** Declaration mode: maps `.js`/`.mjs`/`.cjs` to `.d.ts`/`.d.mts`/`.d.cts` and flags `reference types="node"`. @default false */
  readonly dts?: boolean;
}
export interface ImportGraphResult { readonly files: string[]; readonly violations: ImportViolation[] }
export declare function extractModuleSpecifiers(source: string): string[];
export declare function hasNodeTypesReference(source: string): boolean;
export declare function isBuiltinSpecifier(specifier: string, builtins: readonly string[]): boolean;
export declare function resolveExportTarget(exportsField: Record<string, unknown>, subpath: string, conditions: readonly string[]): string | undefined;
export declare function walkImportGraph(options: WalkImportGraphOptions): ImportGraphResult;
