import { safeMediaUrl } from "../../chat/index.js";

const SAFE_PROTOCOLS: ReadonlySet<string> = new Set(["http:", "https:", "mailto:"]);
// eslint-disable-next-line no-control-regex
const CONTROL_CHARS = /[\u0000-\u001f\u007f]/;
export const MAX_DEPTH = 8;

/**
 * Returns the trimmed `href` when it is an absolute `http:`, `https:` or
 * `mailto:` URL, otherwise `null`. Rejects `javascript:`, `data:`, `vbscript:`,
 * relative URLs and anything containing control characters.
 *
 * @param href - Link target to validate.
 * @returns The trimmed `href` when it is safe to render as a link, otherwise `null`.
 * @example
 * ```ts
 * import { safeHref } from "@pelen/kit/ui";
 *
 * safeHref(" https://example.com/docs "); // "https://example.com/docs"
 * safeHref("javascript:alert(1)"); // null
 * ```
 */
export function safeHref(href: string): string | null {
  const trimmed = href.trim();
  if (trimmed.length === 0 || CONTROL_CHARS.test(trimmed)) {
    return null;
  }
  try {
    return SAFE_PROTOCOLS.has(new URL(trimmed).protocol) ? trimmed : null;
  } catch {
    return null;
  }
}

export type Inline =
  | { type: "text"; text: string }
  | { type: "code"; text: string }
  | { type: "strong"; children: Inline[] }
  | { type: "em"; children: Inline[] }
  | { type: "del"; children: Inline[] }
  | { type: "link"; href: string; children: Inline[] }
  | { type: "image"; src: string; alt: string };

const ESCAPABLE = "\\`*_[]()#>-+.!~|";

/**
 * Whether the character at `index` is backslash-escaped. Escape status is a
 * local property: an odd run of backslashes right before it (`\\` always pairs).
 */
export function isEscaped(src: string, index: number): boolean {
  let count = 0;
  for (let k = index - 1; k >= 0 && src.charCodeAt(k) === 92; k -= 1) {
    count += 1;
  }
  return count % 2 === 1;
}

function isWhitespace(ch: string): boolean {
  return ch === "" || /\s/.test(ch);
}

/**
 * Pairs every unescaped `openCh` with its nesting-aware `closeCh` in one pass,
 * so link and image detection stays linear even for thousands of unmatched brackets.
 */
function matchPairs(src: string, openCh: string, closeCh: string): Map<number, number> {
  const pairs = new Map<number, number>();
  const stack: number[] = [];
  for (let i = 0; i < src.length; i += 1) {
    const ch = src[i];
    if (ch === "\\") {
      i += 1;
    } else if (ch === openCh) {
      stack.push(i);
    } else if (ch === closeCh) {
      const open = stack.pop();
      if (open !== undefined) {
        pairs.set(open, i);
      }
    }
  }
  return pairs;
}

/** Length of the run of unescaped `*` starting at `start` (0 if none). */
function starRun(src: string, start: number): number {
  let end = start;
  while (src[end] === "*" && (end === start ? !isEscaped(src, end) : true)) {
    end += 1;
  }
  return end - start;
}

type Need = 1 | 2 | 3;

/**
 * Finds the closing delimiter for an emphasis of `need` stars searched from
 * `from`. Failed searches record a watermark so parsing stays linear.
 */
function createCloserFinder(src: string): (from: number, need: Need) => number {
  const failedFrom: Record<Need, number> = { 1: Infinity, 2: Infinity, 3: Infinity };
  return (from, need) => {
    if (from >= failedFrom[need]) {
      return -1;
    }
    let j = from;
    while (j < src.length) {
      const ch = src[j];
      if (ch === "\\") {
        j += ESCAPABLE.includes(src.charAt(j + 1)) ? 2 : 1;
        continue;
      }
      if (ch !== "*") {
        j += 1;
        continue;
      }
      const run = starRun(src, j);
      const canClose = !isWhitespace(src.charAt(j - 1));
      if (canClose) {
        if (need === 1 && run !== 2) {
          return j + run - 1;
        }
        if (need === 2 && run >= 2) {
          return j + run - 2;
        }
        if (need === 3 && run >= 3) {
          return j + run - 3;
        }
      }
      j += run;
    }
    failedFrom[need] = Math.min(failedFrom[need], from);
    return -1;
  };
}

/**
 * Linear-time closer finder for GFM `~~strikethrough~~` delimiters.
 * Failed searches record a watermark so unmatched `~~` never goes quadratic.
 */
function createStrikeCloserFinder(src: string): (from: number) => number {
  let failedFrom = Infinity;
  return (from) => {
    if (from >= failedFrom) {
      return -1;
    }
    let j = from;
    while (j < src.length - 1) {
      const ch = src[j];
      if (ch === "\\") {
        j += ESCAPABLE.includes(src.charAt(j + 1)) ? 2 : 1;
        continue;
      }
      if (ch === "~" && src[j + 1] === "~" && !isWhitespace(src.charAt(j - 1))) {
        return j;
      }
      j += 1;
    }
    failedFrom = Math.min(failedFrom, from);
    return -1;
  };
}

function unescapeText(raw: string): string {
  let out = "";
  for (let i = 0; i < raw.length; i += 1) {
    const ch = raw.charAt(i);
    const next = raw.charAt(i + 1);
    if (ch === "\\" && next !== "" && ESCAPABLE.includes(next)) {
      out += next;
      i += 1;
    } else {
      out += ch;
    }
  }
  return out;
}

export function parseInline(src: string, depth = 0): Inline[] {
  const out: Inline[] = [];
  let buf = "";
  const flush = (): void => {
    if (buf.length > 0) {
      out.push({ type: "text", text: buf });
      buf = "";
    }
  };
  const nested = depth < MAX_DEPTH;
  const brackets = matchPairs(src, "[", "]");
  const parens = matchPairs(src, "(", ")");
  const findCloser = createCloserFinder(src);
  const findStrikeCloser = createStrikeCloserFinder(src);
  let i = 0;
  while (i < src.length) {
    const ch = src.charAt(i);
    const nextCh = src.charAt(i + 1);
    if (ch === "\\" && nextCh !== "" && ESCAPABLE.includes(nextCh)) {
      buf += nextCh;
      i += 2;
      continue;
    }
    if (ch === "`") {
      const end = src.indexOf("`", i + 1);
      if (end > i + 1) {
        flush();
        out.push({ type: "code", text: src.slice(i + 1, end) });
        i = end + 1;
        continue;
      }
    }
    if (ch === "~" && nextCh === "~") {
      const contentStart = i + 2;
      if (nested && !isWhitespace(src.charAt(contentStart))) {
        const closer = findStrikeCloser(contentStart);
        if (closer > contentStart) {
          flush();
          out.push({
            type: "del",
            children: parseInline(src.slice(contentStart, closer), depth + 1),
          });
          i = closer + 2;
          continue;
        }
      }
      buf += "~~";
      i = contentStart;
      continue;
    }
    if (ch === "*") {
      // Never zero: an escaped `*` was already consumed by the escape branch above.
      const run = Math.max(1, starRun(src, i));
      const contentStart = i + run;
      if (nested && !isWhitespace(src.charAt(contentStart))) {
        let matched = false;
        for (let need = Math.min(run, 3); need >= 1; need -= 1) {
          const closer = findCloser(contentStart, need as Need);
          if (closer === -1) {
            continue;
          }
          buf += "*".repeat(run - need);
          flush();
          const children = parseInline(src.slice(contentStart, closer), depth + 1);
          if (need === 3) {
            out.push({ type: "strong", children: [{ type: "em", children }] });
          } else {
            out.push({ type: need === 2 ? "strong" : "em", children });
          }
          i = closer + need;
          matched = true;
          break;
        }
        if (matched) {
          continue;
        }
      }
      buf += "*".repeat(run);
      i = contentStart;
      continue;
    }
    if (ch === "!" && nextCh === "[") {
      const altEnd = brackets.get(i + 1) ?? -1;
      const urlEnd =
        altEnd !== -1 && src[altEnd + 1] === "(" ? (parens.get(altEnd + 1) ?? -1) : -1;
      if (urlEnd !== -1) {
        const rawUrl = src.slice(altEnd + 2, urlEnd);
        const safeSrc = safeMediaUrl(rawUrl, { allowBlob: false });
        if (safeSrc !== null) {
          flush();
          out.push({
            type: "image",
            src: safeSrc,
            alt: unescapeText(src.slice(i + 2, altEnd)),
          });
        } else {
          buf += src.slice(i, urlEnd + 1);
        }
        i = urlEnd + 1;
        continue;
      }
    }
    if (ch === "[") {
      const labelEnd = brackets.get(i) ?? -1;
      const hrefEnd =
        labelEnd !== -1 && src[labelEnd + 1] === "(" ? (parens.get(labelEnd + 1) ?? -1) : -1;
      if (hrefEnd !== -1) {
        const href = safeHref(src.slice(labelEnd + 2, hrefEnd));
        if (href !== null && nested) {
          flush();
          out.push({
            type: "link",
            href,
            children: parseInline(src.slice(i + 1, labelEnd), depth + 1),
          });
        } else {
          buf += src.slice(i, hrefEnd + 1);
        }
        i = hrefEnd + 1;
        continue;
      }
    }
    buf += ch;
    i += 1;
  }
  flush();
  return out;
}
