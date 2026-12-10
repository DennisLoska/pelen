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

/** Patterns matching imports of any `host` Entry Point (Host Entry Point), derived from {@link ENTRY_POINTS}. */
export interface HostImportGuard {
  /** Matches a Host Entry Point's public specifier and its subpaths, e.g. `@pelen/kit/system/native`. Not global (`test` is stateless). */
  readonly specifier: RegExp;
  /** Matches a `dist/`- or `src/`-relative path inside a Host Entry Point, e.g. `system/native/index.js`. Not global. */
  readonly relative: RegExp;
}

/**
 * Builds regular expressions that recognise imports of Host Entry Points, so
 * web-only consumers (e.g. the `@pelen/kit/rpc` client) can forbid them without
 * hard-coding the host list.
 *
 * @returns Fresh, non-global patterns for public specifiers and Entry-Point-relative paths.
 * @example
 * ```ts
 * import { hostImportGuard } from "./entry-points.mjs";
 * const guard = hostImportGuard();
 * guard.specifier.test("@pelen/kit/system/native"); // true
 * guard.specifier.test("@pelen/kit/system"); // false
 * guard.relative.test("eval/fs/index.js"); // true
 * ```
 */
export declare function hostImportGuard(): HostImportGuard;
