/** Scalar frontmatter value: a string, number, boolean or `null`. */
export type PromptScalar = string | number | boolean | null;

/** Frontmatter value: a scalar, a string list, or a one-level map of scalars. */
export type PromptFrontmatterValue =
  | PromptScalar
  | string[]
  | Record<string, PromptScalar>;

/** Frontmatter metadata of a Prompt Template, keyed by top-level YAML key. */
export type PromptMeta = Record<string, PromptFrontmatterValue>;

/** Parsed Markdown prompt document containing YAML frontmatter metadata and template body. */
export interface PromptTemplate {
  /** Parsed frontmatter; empty when the document has none. */
  readonly meta: PromptMeta;
  /** Template body after the closing `---` fence. */
  readonly body: string;
  /** Canonical file path, set when loaded from disk. */
  readonly sourcePath?: string;
}

/** Result of {@link parsePromptMarkdown}; same shape as {@link PromptTemplate}. */
export type ParsedPromptMarkdown = PromptTemplate;

const FORBIDDEN_KEYS = new Set(["__proto__", "prototype", "constructor"]);
const NUMERIC_RE = /^-?(?:0|[1-9]\d*)(?:\.\d+)?$/;
const FENCE_RE = /^---[ \t]*$/;
const TOP_LEVEL_KEY_RE = /^([A-Za-z0-9_.-]+)[ \t]*:(.*)$/;
const INDENTED_LIST_ITEM_RE = /^[ \t]+-[ \t]+(.*)$/;
const INDENTED_MAP_ENTRY_RE = /^[ \t]+([A-Za-z0-9_.-]+)[ \t]*:(.*)$/;

function unquote(raw: string): string {
  if (raw.length >= 2) {
    const first = raw[0];
    const last = raw[raw.length - 1];
    if (first === '"' && last === '"') {
      return raw
        .slice(1, -1)
        .replace(/\\(["\\ntr])/g, (_, ch: string) => {
          if (ch === "n") return "\n";
          if (ch === "t") return "\t";
          if (ch === "r") return "\r";
          return ch;
        });
    }
    if (first === "'" && last === "'") {
      return raw.slice(1, -1).replace(/''/g, "'");
    }
  }
  return raw;
}

function parseScalar(raw: string): PromptScalar {
  const trimmed = raw.trim();
  if (trimmed.length === 0) {
    return "";
  }
  if (
    (trimmed.startsWith('"') && trimmed.endsWith('"') && trimmed.length >= 2) ||
    (trimmed.startsWith("'") && trimmed.endsWith("'") && trimmed.length >= 2)
  ) {
    return unquote(trimmed);
  }
  if (trimmed === "true") return true;
  if (trimmed === "false") return false;
  if (trimmed === "null" || trimmed === "~") return null;
  if (NUMERIC_RE.test(trimmed)) {
    const num = Number(trimmed);
    if (Number.isFinite(num)) {
      return num;
    }
  }
  return trimmed;
}

function parseInlineArray(raw: string): string[] {
  const inner = raw.slice(1, -1).trim();
  if (inner.length === 0) {
    return [];
  }
  return inner
    .split(",")
    .map((part) => unquote(part.trim()))
    .filter((part) => part.length > 0);
}

function parseYamlSubset(lines: readonly string[]): PromptMeta {
  const meta: PromptMeta = {};
  let i = 0;

  while (i < lines.length) {
    const line = lines[i]!;
    const trimmed = line.trim();
    if (trimmed.length === 0 || trimmed.startsWith("#")) {
      i += 1;
      continue;
    }

    const match = TOP_LEVEL_KEY_RE.exec(line);
    if (match === null) {
      i += 1;
      continue;
    }

    const key = match[1]!;
    const rest = match[2]!.trim();
    i += 1;

    if (FORBIDDEN_KEYS.has(key)) {
      // Skip any indented block belonging to a forbidden key.
      while (i < lines.length && /^[ \t]+/.test(lines[i]!)) {
        i += 1;
      }
      continue;
    }

    if (rest.length > 0) {
      if (rest.startsWith("[") && rest.endsWith("]")) {
        meta[key] = parseInlineArray(rest);
      } else {
        meta[key] = parseScalar(rest);
      }
      continue;
    }

    // Collect indented block (string array or 1-level nested map).
    const blockLines: string[] = [];
    while (i < lines.length) {
      const next = lines[i]!;
      const nextTrimmed = next.trim();
      if (nextTrimmed.length === 0 || nextTrimmed.startsWith("#")) {
        i += 1;
        continue;
      }
      if (!/^[ \t]+/.test(next)) {
        break;
      }
      blockLines.push(next);
      i += 1;
    }

    if (blockLines.length === 0) {
      meta[key] = "";
      continue;
    }

    if (INDENTED_LIST_ITEM_RE.test(blockLines[0]!)) {
      const arr: string[] = [];
      for (const itemLine of blockLines) {
        const itemMatch = INDENTED_LIST_ITEM_RE.exec(itemLine);
        if (itemMatch !== null) {
          arr.push(unquote(itemMatch[1]!.trim()));
        }
      }
      meta[key] = arr;
    } else {
      const nested: Record<string, PromptScalar> = {};
      for (const mapLine of blockLines) {
        const mapMatch = INDENTED_MAP_ENTRY_RE.exec(mapLine);
        if (mapMatch !== null) {
          const subKey = mapMatch[1]!;
          if (!FORBIDDEN_KEYS.has(subKey)) {
            nested[subKey] = parseScalar(mapMatch[2]!);
          }
        }
      }
      meta[key] = nested;
    }
  }

  return meta;
}

/**
 * Parses a Markdown prompt file with optional YAML frontmatter (`---` fences supporting scalars,
 * string arrays, and 1-level nested maps) into `{ meta, body }`.
 *
 * @param raw - Markdown source.
 * @returns The Prompt Template; without a complete frontmatter block, `meta` is empty and `body`
 * is the unchanged input.
 * @remarks Dependency-free and environment-neutral, but shipped only in the server-only
 * `@pelen/kit/ai` Entry Point. Only a safe YAML subset is parsed, and the keys
 * `__proto__`, `prototype` and `constructor` are ignored.
 * @example
 * ```ts
 * import { parsePromptMarkdown, renderPromptTemplate } from "@pelen/kit/ai";
 *
 * const prompt = parsePromptMarkdown(`---
 * name: support
 * tags: [billing, refunds]
 * ---
 * You help {{customer}} with billing questions.`);
 *
 * const system = renderPromptTemplate(prompt.body, { customer: "Ada" });
 * ```
 */
export function parsePromptMarkdown(raw: string): PromptTemplate {
  const normalized = raw.replace(/\r\n/g, "\n");
  const lines = normalized.split("\n");
  if (lines.length === 0 || !FENCE_RE.test(lines[0]!)) {
    return { meta: {}, body: raw };
  }

  let closingIndex = -1;
  for (let i = 1; i < lines.length; i += 1) {
    if (FENCE_RE.test(lines[i]!)) {
      closingIndex = i;
      break;
    }
  }

  if (closingIndex === -1) {
    return { meta: {}, body: raw };
  }

  const meta = parseYamlSubset(lines.slice(1, closingIndex));
  const body = lines.slice(closingIndex + 1).join("\n");
  return { meta, body };
}
