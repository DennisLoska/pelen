import type { DocsSyncContext, Gate, RepoContextOptions } from "./lib/docs-sync/index.mjs";
/** Injectable I/O for `main` (tests replace streams, context and registry). */
export interface DocsCheckIo {
  stdout?: { write(text: string): unknown };
  stderr?: { write(text: string): unknown };
  cwd?: string;
  createContext?: (repoRoot: string, opts: RepoContextOptions) => DocsSyncContext;
  registry?: readonly Gate[];
}
/** CLI usage text. */
export declare const USAGE: string;
/** Runs docs:check; resolves to the exit code (0 ok, 1 errors found, 2 usage or config failure). */
export function main(argv: readonly string[], io?: DocsCheckIo): Promise<number>;
