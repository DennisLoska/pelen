import { execFileSync } from "node:child_process";

export type TestRuntime = "node" | "bun" | "deno";

/** Runtime executing this test file (Deno and Bun expose their own globals). */
export function currentRuntime(
  globals: { readonly Deno?: unknown; readonly Bun?: unknown } = globalThis as never,
): TestRuntime {
  if (globals.Deno !== undefined) return "deno";
  if (globals.Bun !== undefined) return "bun";
  return "node";
}

/** Command + args that run an ES module file on `runtime` (`process.execPath` is node, bun or deno). */
export function scriptRunnerArgs(
  scriptPath: string,
  runtime: TestRuntime = currentRuntime(),
  execPath: string = process.execPath,
): { command: string; args: string[] } {
  return runtime === "deno"
    ? { command: execPath, args: ["run", "-A", scriptPath] }
    : { command: execPath, args: [scriptPath] };
}

/** Env entries a child runtime needs besides PATH/HOME (Deno's cache dir survives a HOME override). */
export function runtimeChildEnv(runtime: TestRuntime = currentRuntime()): Record<string, string> {
  if (runtime !== "deno") return {};
  const denoDir =
    process.env.DENO_DIR ??
    (JSON.parse(execFileSync(process.execPath, ["info", "--json"], { encoding: "utf8" })) as { denoDir: string })
      .denoDir;
  return { DENO_DIR: denoDir };
}
