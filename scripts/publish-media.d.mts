import type { TextSink } from "./verify-matrix.mjs";

/** Runs the command and returns its exit code: 0 done, 1 not publishable, 2 usage, 3 blocked by the remote. */
export declare function main(
  argv: readonly string[],
  io?: { cwd?: string; env?: Readonly<Record<string, string | undefined>>; stdout?: TextSink; stderr?: TextSink },
): Promise<0 | 1 | 2 | 3>;
