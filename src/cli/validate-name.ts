const RESERVED_NAMES = new Set(["node_modules", "favicon.ico"]);
const VALID_NAME = /^[a-z0-9][a-z0-9._~-]*$/;

/**
 * Checks that a Starter App directory name is a valid unscoped npm package name. The Scaffold CLI
 * uses the target directory's basename as the generated `package.json` `name`.
 *
 * Checks run in order: empty, longer than 214 characters, not lowercase, leading `.` or `_`,
 * reserved (`node_modules`, `favicon.ico`), then the URL-safe character set `[a-z0-9._~-]`.
 *
 * @param name - Candidate package name (the target directory's basename).
 * @returns `undefined` when valid, otherwise a human-readable reason.
 *
 * @example
 * ```ts
 * validatePackageName("my-app"); // undefined
 * validatePackageName("MyApp"); // "name must be lowercase"
 * ```
 */
export function validatePackageName(name: string): string | undefined {
  if (name.length === 0) return "name must not be empty";
  if (name.length > 214) return "name must be at most 214 characters";
  if (name !== name.toLowerCase()) return "name must be lowercase";
  if (name.startsWith(".") || name.startsWith("_")) return "name must not start with . or _";
  if (RESERVED_NAMES.has(name)) return `"${name}" is a reserved name`;
  if (!VALID_NAME.test(name)) return "name may only contain lowercase letters, digits and . _ ~ -";
  return undefined;
}
