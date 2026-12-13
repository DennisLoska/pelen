/**
 * Base Path normalization and route pattern compilation for the Pelen Server router.
 *
 * Patterns are matched against the path relative to the Base Path. Supported segments: literals,
 * `:name` params (non-empty, percent-decoded) and a trailing `*` rest segment.
 *
 * Matching is segment-wise on percent-decoded values: every request segment is decoded on its own
 * before it is compared with a literal or captured as a param, so `/%64atasets` matches the literal
 * `datasets`. A request path with an empty segment (`//`, a trailing `/`) or a segment that decodes
 * to `/`, `\`, `.` or `..` never matches any pattern, so encoded or empty segments cannot be used to
 * skip a more specific route and fall through to a wildcard.
 *
 * @module
 */

const PARAM_NAME_RE = /^[A-Za-z_][A-Za-z0-9_]*$/;
const BASE_PATH_FORBIDDEN_RE = /[?#\s]/;
// Require printable ASCII without spaces and reject raw characters URL parsers encode or normalize.
// Node 22 preserves "^" in pathnames, while newer versions encode it as "%5E".
const NON_CANONICAL_PATH_CHAR_RE = /[^\x21-\x7e]|["<>\\^`{}]/;

/**
 * Whether `path` is a canonical URL pathname across supported runtimes. The URL round trip also
 * rejects dot segments (`/a/../b`), including percent-encoded ones. `:name` and `*` survive unchanged.
 */
function isCanonicalPathname(path: string): boolean {
  if (NON_CANONICAL_PATH_CHAR_RE.test(path)) return false;
  try {
    return new URL(`http://pelen.invalid${path}`).pathname === path;
  } catch {
    return false;
  }
}

/**
 * Normalizes the Pelen Server `basePath` option.
 *
 * @param input - The configured Base Path; must start with `/`, contain no `?`, `#`, whitespace or
 *   empty inner segment, and already be in canonical `URL.pathname` form (percent-encode non-ASCII
 *   yourself: `"/caf%C3%A9"`, not `"/café"`).
 *   @default "/api"
 * @returns The Base Path without trailing slashes; `"/"` becomes `""` (mounted at the root).
 * @throws {TypeError} When `input` is not a string starting with `/`, contains `?`, `#`, whitespace or
 *   an empty inner segment (`"/a//b"`), or is not a canonical pathname (`"/café"`, `"/a/../b"`,
 *   `"/a\\b"`, `"/a^b"`) across supported runtimes. Also throws if a segment has malformed
 *   percent encoding or contains an encoded path separator.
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
  const normalized = input.slice(0, end);
  if (normalized.includes("//") || !isCanonicalPathname(input)) {
    throw new TypeError(
      `Invalid basePath ${JSON.stringify(input)}: expected a canonical URL pathname without empty segments (percent-encode non-ASCII characters; no ".", ".." or backslash segments).`,
    );
  }
  if (normalized !== "") {
    for (const segment of normalized.slice(1).split("/")) {
      if (decodeSegment(segment) === null) {
        throw new TypeError(
          `Invalid basePath segment ${JSON.stringify(segment)}: malformed percent encoding or encoded path separator.`,
        );
      }
    }
  }
  return normalized;
}

/**
 * Resolves a request pathname relative to a normalized Base Path.
 *
 * @param pathname - The request URL pathname (still percent-encoded).
 * @param basePath - A Base Path returned by {@link normalizeBasePath}.
 * @returns The path below `basePath` (always starting with `/`; `"/"` for the Base Path itself), or
 *   `null` when `pathname` is outside the Base Path (`/apix` is not under `/api`).
 * @remarks Base Path segments are matched after percent-decoding each segment separately, while the
 *   returned remainder retains its original encoding for the route matcher.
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
  if (!pathname.startsWith("/")) return null;

  const incoming = pathname.slice(1).split("/");
  const prefix = basePath.slice(1).split("/");
  if (incoming.length < prefix.length) return null;

  for (let index = 0; index < prefix.length; index += 1) {
    const actual = decodeSegment(incoming[index]!);
    const expected = decodeSegment(prefix[index]!);
    if (actual === null || expected === null || actual !== expected) return null;
  }

  return `/${incoming.slice(prefix.length).join("/")}`;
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
   * Each request segment is percent-decoded on its own; literals are compared with the decoded value.
   * The returned params are decoded, **untrusted client input**: validate them before using them as
   * identifiers, and never pass them to a filesystem or shell. A decoded param never contains `/` or
   * `\` and is never `.` or `..`.
   *
   * @param relative - A path returned by {@link relativePath} (starts with `/`).
   * @returns Decoded params (`"*"` holds the decoded rest segments, joined by `/`), or `null` on no
   *   match, when the path has an empty segment (`//` or a trailing `/`; the root `"/"` itself is
   *   fine), or when a segment cannot be percent-decoded or decodes to `/`, `\`, `.` or `..`.
   */
  match(relative: string): Record<string, string> | null;
}

type FixedSegment = { kind: "literal"; value: string } | { kind: "param"; name: string };
type Segment = FixedSegment | { kind: "rest" };

function invalidPattern(pattern: unknown, reason: string): TypeError {
  return new TypeError(`Invalid route pattern ${JSON.stringify(pattern)}: ${reason}.`);
}

/**
 * Percent-decodes one path segment. Returns `null` for malformed encoding and for any value that
 * could change the path structure once decoded: an embedded `/` or `\` (`%2F`, `%5C`) or a dot
 * segment (`.`, `..`).
 */
function decodeSegment(segment: string): string | null {
  let decoded: string;
  try {
    decoded = decodeURIComponent(segment);
  } catch {
    return null;
  }
  if (decoded.includes("/") || decoded.includes("\\") || decoded === "." || decoded === "..") return null;
  return decoded;
}

/**
 * Compiles and validates a route pattern for the Pelen Server router (feature routes and Custom
 * Routes).
 *
 * A pattern starts with `/`, has no `?`, `#` or empty segment (`"/"` alone is the root pattern) and is
 * already in canonical `URL.pathname` form (no non-ASCII, dot segments or backslashes; percent-encode
 * yourself). Each segment is a literal (no `:` or `*`, compared percent-decoded), a `:name` param
 * (`[A-Za-z_][A-Za-z0-9_]*`, unique within the pattern), or `*` (only as the last segment, matching
 * zero or more remaining non-empty segments).
 *
 * @param pattern - The route pattern, e.g. `"/chat/sessions/:id"` or `"/eval/*"`.
 * @returns The compiled pattern with its conflict key and matcher.
 * @throws {TypeError} When the pattern is invalid, including a non-canonical pathname
 *   (`"/café"`, `"/a/../b"`, `"/a\\b"`, `"/a^b"`) or a literal whose decoded value is malformed or
 *   contains `/`, `\`, `:` or `*`.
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
  if (!isCanonicalPathname(pattern)) {
    throw invalidPattern(pattern, 'must be a canonical URL pathname (percent-encode non-ASCII; no ".", ".." or backslash segments)');
  }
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
    // Literals are compared with decoded request segments, so decode them once here.
    const value = decodeSegment(part);
    if (value === null || value.includes(":") || value.includes("*")) {
      throw invalidPattern(pattern, `literal segment ${JSON.stringify(part)} must decode to a plain segment`);
    }
    return { kind: "literal", value };
  });
  const hasRest = segments.at(-1)?.kind === "rest";
  // "*" is validated to be last, so dropping it leaves exactly the fixed prefix.
  const fixed = segments.filter((s): s is FixedSegment => s.kind !== "rest");
  const key = `/${segments.map((s) => (s.kind === "literal" ? s.value : s.kind === "param" ? ":" : "*")).join("/")}`;

  const match = (relative: string): Record<string, string> | null => {
    if (!relative.startsWith("/")) return null;
    const encoded = relative === "/" ? [] : relative.slice(1).split("/");
    if (hasRest ? encoded.length < fixed.length : encoded.length !== fixed.length) return null;
    // Decode every segment up front: an empty, malformed or structure-changing segment anywhere
    // (fixed part or rest) is no match, so it cannot skip a shadowing route and reach a wildcard.
    const parts: string[] = [];
    for (const part of encoded) {
      if (part === "") return null;
      const decoded = decodeSegment(part);
      if (decoded === null) return null;
      parts.push(decoded);
    }
    // Object.fromEntries defines own data properties, so a param named "__proto__" stays a plain value.
    const entries: [string, string][] = [];
    for (let i = 0; i < fixed.length; i += 1) {
      const segment = fixed[i]!;
      const part = parts[i]!;
      if (segment.kind === "literal") {
        if (part !== segment.value) return null;
        continue;
      }
      entries.push([segment.name, part]);
    }
    if (hasRest) entries.push(["*", parts.slice(fixed.length).join("/")]);
    return Object.fromEntries(entries);
  };

  return { pattern, key, hasRest, match };
}
