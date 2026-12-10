import { homedir } from "node:os";

/**
 * Home directory honoring `HOME`/`USERPROFILE` overrides (tests, containers).
 *
 * @returns `USERPROFILE` then `HOME` on Windows, `HOME` then `USERPROFILE`
 *   elsewhere, falling back to `os.homedir()`.
 * @throws When env access is denied (Deno without `--allow-env=HOME,USERPROFILE`);
 *   callers that promise never to reject must call it inside their guard.
 * @internal Shared by the `@pelen/kit/ai/fs` modules; not exported.
 */
export function resolveHomeDir(): string {
  const fromEnv =
    process.platform === "win32"
      ? process.env.USERPROFILE?.trim() || process.env.HOME?.trim()
      : process.env.HOME?.trim() || process.env.USERPROFILE?.trim();
  return fromEnv || homedir();
}
