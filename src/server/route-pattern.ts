/**
 * Base Path normalization and route pattern compilation for the Pelen Server router.
 *
 * Patterns are matched against the path relative to the Base Path. Supported segments: literals,
 * `:name` params (non-empty, percent-decoded) and a trailing `*` rest segment.
 *
 * @module
 */

const PARAM_NAME_RE = /^[A-Za-z_][A-Za-z0-9_]*$/;
const BASE_PATH_FORBIDDEN_RE = /[?#\s]/;

/**
 * Normalizes the Pelen Server `basePath` option.
 *
 * @param input - The configured Base Path; must start with `/` and contain no `?`, `#` or whitespace.
 *   @default "/api"
 * @returns The Base Path without trailing slashes; `"/"` becomes `""` (mounted at the root).
 * @throws {TypeError} When `input` is not a string starting with `/`, or contains `?`, `#` or whitespace.
 *
 * @example
 * ```ts
 * normalizeBasePath();         // "/api"
 * normalizeBasePath("/v1/");   // "/v1"
 * normalizeBasePath("/");      // ""
 * ```
 */
export function normalizeBasePath(input?: string): string {
  if (input === undefined) return "/api";
  if (typeof input !== "string" || !input.startsWith("/") || BASE_PATH_FORBIDDEN_RE.test(input)) {
    throw new TypeError(
      `Invalid basePath ${JSON.stringify(input)}: expected a path starting with "/" and without "?", "#" or whitespace.`,
    );
  }
  let end = input.length;
  while (end > 0 && input.charCodeAt(end - 1) === 47 /* "/" */) end -= 1;
  return input.slice(0, end);
}

/**
 * Resolves a request pathname relative to a normalized Base Path.
 *
 * @param pathname - The request URL pathname (still percent-encoded).
 * @param basePath - A Base Path returned by {@link normalizeBasePath}.
 * @returns The path below `basePath` (always starting with `/`; `"/"` for the Base Path itself), or
 *   `null` when `pathname` is outside the Base Path (`/apix` is not under `/api`).
 *
 * @example
 * ```ts
 * relativePath("/api/chat", "/api"); // "/chat"
 * relativePath("/api", "/api");      // "/"
 * relativePath("/apix", "/api");     // null
 * ```
 */
export function relativePath(pathname: string, basePath: string): string | null {
  if (basePath === "") return pathname;
  if (pathname === basePath) return "/";
  if (pathname.startsWith(`${basePath}/`)) return pathname.slice(basePath.length);
  return null;
}

/**
 * A compiled route pattern, produced by {@link compilePattern}.
 */
export interface CompiledPattern {
  /** The source pattern, e.g. `"/chat/sessions/:id"`. */
  readonly pattern: string;
  /**
   * Structural conflict key: param names are erased (`/a/:x` and `/a/:y` share the key `/a/:`), so two
   * routes with the same method and key are duplicates.
   */
  readonly key: string;
  /** Whether the pattern ends with the `*` rest segment. */
  readonly hasRest: boolean;
  /**
   * Matches a path relative to the Base Path.
   *
   * @param relative - A path returned by {@link relativePath} (starts with `/`).
   * @returns Decoded params (`"*"` holds the decoded rest, joined by `/`), or `null` on no match or
   *   when a segment cannot be percent-decoded.
   */
  match(relative: string): Record<string, string> | null;
}

type FixedSegment = { kind: "literal"; value: string } | { kind: "param"; name: string };
type Segment = FixedSegment | { kind: "rest" };

function invalidPattern(pattern: unknown, reason: string): TypeError {
  return new TypeError(`Invalid route pattern ${JSON.stringify(pattern)}: ${reason}.`);
}

function safeDecode(segment: string): string | null {
  try {
    return decodeURIComponent(segment);
  } catch {
    return null;
  }
}

/**
 * Compiles and validates a route pattern for the Pelen Server router (feature routes and Custom
 * Routes).
 *
 * A pattern starts with `/` and has no `?`, `#` or empty segment (`"/"` alone is the root pattern).
 * Each segment is a literal (no `:` or `*`), a `:name` param (`[A-Za-z_][A-Za-z0-9_]*`, unique within
 * the pattern), or `*` (only as the last segment, matching zero or more remaining segments).
 *
 * @param pattern - The route pattern, e.g. `"/chat/sessions/:id"` or `"/eval/*"`.
 * @returns The compiled pattern with its conflict key and matcher.
 * @throws {TypeError} When the pattern is invalid.
 *
 * @example
 * ```ts
 * compilePattern("/chat/sessions/:id").match("/chat/sessions/a%20b"); // { id: "a b" }
 * compilePattern("/eval/*").match("/eval/runs/r1");                   // { "*": "runs/r1" }
 * ```
 */
export function compilePattern(pattern: string): CompiledPattern {
  if (typeof pattern !== "string" || !pattern.startsWith("/")) throw invalidPattern(pattern, 'must start with "/"');
  if (/[?#]/.test(pattern)) throw invalidPattern(pattern, 'must not contain "?" or "#"');
  const raw = pattern === "/" ? [] : pattern.slice(1).split("/");
  const names = new Set<string>();
  const segments: Segment[] = raw.map((part, index) => {
    if (part === "") throw invalidPattern(pattern, "must not contain empty segments");
    if (part === "*") {
      if (index !== raw.length - 1) throw invalidPattern(pattern, '"*" is only allowed as the last segment');
      return { kind: "rest" };
    }
    if (part.startsWith(":")) {
      const name = part.slice(1);
      if (!PARAM_NAME_RE.test(name)) throw invalidPattern(pattern, `invalid param name ${JSON.stringify(name)}`);
      if (names.has(name)) throw invalidPattern(pattern, `duplicate param ${JSON.stringify(name)}`);
      names.add(name);
      return { kind: "param", name };
    }
    if (part.includes(":") || part.includes("*")) {
      throw invalidPattern(pattern, `literal segment ${JSON.stringify(part)} must not contain ":" or "*"`);
    }
    return { kind: "literal", value: part };
  });
  const hasRest = segments.at(-1)?.kind === "rest";
  // "*" is validated to be last, so dropping it leaves exactly the fixed prefix.
  const fixed = segments.filter((s): s is FixedSegment => s.kind !== "rest");
  const key = `/${segments.map((s) => (s.kind === "literal" ? s.value : s.kind === "param" ? ":" : "*")).join("/")}`;

  const match = (relative: string): Record<string, string> | null => {
    if (!relative.startsWith("/")) return null;
    const parts = relative === "/" ? [] : relative.slice(1).split("/");
    if (hasRest ? parts.length < fixed.length : parts.length !== fixed.length) return null;
    // Object.fromEntries defines own data properties, so a param named "__proto__" stays a plain value.
    const entries: [string, string][] = [];
    for (let i = 0; i < fixed.length; i += 1) {
      const segment = fixed[i]!;
      const part = parts[i]!;
      if (segment.kind === "literal") {
        if (part !== segment.value) return null;
        continue;
      }
      if (part === "") return null;
      const decoded = safeDecode(part);
      if (decoded === null) return null;
      entries.push([segment.name, decoded]);
    }
    if (hasRest) {
      const rest: string[] = [];
      for (const part of parts.slice(fixed.length)) {
        const decoded = safeDecode(part);
        if (decoded === null) return null;
        rest.push(decoded);
      }
      entries.push(["*", rest.join("/")]);
    }
    return Object.fromEntries(entries);
  };

  return { pattern, key, hasRest, match };
}
