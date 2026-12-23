export interface TextSink { write(text: string): unknown }
/** Runs one command and returns its exit code: 0 success, 1 failed check, 2 usage or git error. */
export declare function main(
  argv: readonly string[],
  io?: { cwd?: string; stdout?: TextSink; stderr?: TextSink },
): 0 | 1 | 2;
