export const MAX_HIGHLIGHT_CHARS = 131_072;

export type SyntaxTokenType =
  | "plain"
  | "comment"
  | "keyword"
  | "string"
  | "number"
  | "function"
  | "type"
  | "operator"
  | "punctuation"
  | "tag"
  | "attr"
  | "diff-add"
  | "diff-del";

export interface CodeToken {
  type: SyntaxTokenType;
  value: string;
}

export interface SafeMediaUrlOptions {
  allowBlob?: boolean;
  allowDataImage?: boolean;
}

type CanonicalLang =
  | "ts"
  | "tsx"
  | "js"
  | "jsx"
  | "json"
  | "bash"
  | "css"
  | "html"
  | "python"
  | "sql"
  | "yaml"
  | "markdown"
  | "diff"
  | "go"
  | "rust"
  | "plain";

interface LangProfile {
  lineComment?: "//" | "#" | "--";
  blockComment?: boolean;
  backtickString?: boolean;
  singleQuoteString?: boolean;
  tripleQuotes?: boolean;
  rustLifetimes?: boolean;
  jsx?: boolean;
  caseInsensitiveKeywords?: boolean;
  allowDollarIdent?: boolean;
  pascalAsType?: boolean;
  keywords: ReadonlySet<string>;
  types: ReadonlySet<string>;
}

const DATA_RASTER_IMAGE_RE =
  /^data:image\/(?:png|jpeg|webp|gif|avif);base64,[A-Za-z0-9+/]+={0,2}$/i;

function hasAsciiControlChar(value: string): boolean {
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i);
    if (code <= 0x1f || code === 0x7f) {
      return true;
    }
  }
  return false;
}

export function safeMediaUrl(url: string, opts?: SafeMediaUrlOptions): string | null {
  if (typeof url !== "string" || hasAsciiControlChar(url)) {
    return null;
  }

  const trimmed = url.trim();
  if (trimmed.length === 0) {
    return null;
  }

  if (trimmed.startsWith("/")) {
    if (trimmed.startsWith("//") || trimmed.startsWith("/\\")) {
      return null;
    }
    return trimmed;
  }

  const lower = trimmed.toLowerCase();
  if (lower.startsWith("data:")) {
    if (opts?.allowDataImage === true && DATA_RASTER_IMAGE_RE.test(trimmed)) {
      return trimmed;
    }
    return null;
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return null;
  }

  if (parsed.protocol === "https:" || parsed.protocol === "http:") {
    return trimmed;
  }

  if (parsed.protocol === "blob:") {
    if ((opts?.allowBlob ?? true) === false) {
      return null;
    }
    const inner = lower.slice(5);
    if (
      (inner.startsWith("https://") && inner.length > 8) ||
      (inner.startsWith("http://") && inner.length > 7) ||
      (inner.startsWith("null/") && inner.length > 5)
    ) {
      return trimmed;
    }
    return null;
  }

  return null;
}

const wordSet = (words: string): ReadonlySet<string> => new Set(words.split(" "));

const LANG_ALIASES: Readonly<Record<string, CanonicalLang>> = {
  ts: "ts",
  typescript: "ts",
  tsx: "tsx",
  js: "js",
  javascript: "js",
  mjs: "js",
  cjs: "js",
  jsx: "jsx",
  json: "json",
  jsonc: "json",
  bash: "bash",
  sh: "bash",
  shell: "bash",
  zsh: "bash",
  css: "css",
  scss: "css",
  html: "html",
  xml: "html",
  svg: "html",
  python: "python",
  py: "python",
  sql: "sql",
  yaml: "yaml",
  yml: "yaml",
  markdown: "markdown",
  md: "markdown",
  diff: "diff",
  patch: "diff",
  go: "go",
  golang: "go",
  rust: "rust",
  rs: "rust",
};

function normalizeLang(lang?: string): CanonicalLang {
  if (!lang) {
    return "plain";
  }
  return LANG_ALIASES[lang.trim().toLowerCase()] ?? "plain";
}

const JS_KEYWORDS = wordSet(
  "as async await break case catch class const continue debugger default delete do else enum export extends false finally for from function get if implements import in instanceof interface keyof let namespace new null of override private protected public readonly return satisfies set static super switch this throw true try type typeof undefined var void while with yield",
);

const TS_TYPES = wordSet(
  "any bigint boolean never number object string symbol unknown void Array Date Error Map Promise Readonly ReadonlyArray ReadonlySet Record RegExp Set URL",
);

const PYTHON_KEYWORDS = wordSet(
  "False None True and as assert async await break case class continue def del elif else except finally for from global if import in is lambda match nonlocal not or pass raise return try while with yield",
);

const PYTHON_TYPES = wordSet(
  "bool bytes dict float frozenset int list object set str tuple Any Callable Dict Iterable List Mapping Optional Sequence Set Tuple Union",
);

const SQL_KEYWORDS = wordSet(
  "ADD ALL ALTER AND AS ASC BETWEEN BY CASE CHECK COLUMN CONSTRAINT CREATE CROSS DEFAULT DELETE DESC DISTINCT DROP ELSE END EXISTS FALSE FOREIGN FROM FULL GROUP HAVING IN INDEX INNER INSERT INTO IS JOIN KEY LEFT LIKE LIMIT NOT NULL OFFSET ON OR ORDER OUTER PRIMARY REFERENCES RETURNING RIGHT SELECT SET TABLE THEN TRUE UNION UNIQUE UPDATE VALUES VIEW WHEN WHERE WITH",
);

const SQL_TYPES = wordSet(
  "BIGINT BLOB BOOLEAN CHAR DATE DECIMAL DOUBLE FLOAT INT INTEGER JSON JSONB NUMERIC REAL SERIAL SMALLINT TEXT TIME TIMESTAMP UUID VARCHAR",
);

const BASH_KEYWORDS = wordSet(
  "alias break case cd continue declare do done echo elif else esac eval exec exit export false fi for function if in local printf read readonly return set shift source then trap true unset until while",
);

const GO_KEYWORDS = wordSet(
  "break case chan const continue default defer else fallthrough false for func go goto if import interface iota map nil package range return select struct switch true type var",
);

const GO_TYPES = wordSet(
  "any bool byte comparable complex64 complex128 error float32 float64 int int8 int16 int32 int64 rune string uint uint8 uint16 uint32 uint64 uintptr",
);

const RUST_KEYWORDS = wordSet(
  "Self as async await break const continue crate dyn else enum extern false fn for if impl in let loop match mod move mut pub ref return self static struct super trait true type unsafe use where while",
);

const RUST_TYPES = wordSet(
  "Box Option Result String Vec bool char f32 f64 i8 i16 i32 i64 i128 isize str u8 u16 u32 u64 u128 usize",
);

const CSS_KEYWORDS = wordSet(
  "absolute auto block border-box center column currentColor fixed flex grid hidden important inherit initial inline inline-block inline-flex none nowrap pointer relative row scroll solid sticky transparent unset visible wrap",
);

const EMPTY_SET: ReadonlySet<string> = new Set();

const GENERIC_PROFILES: Partial<Record<CanonicalLang, LangProfile>> = {
  ts: {
    lineComment: "//",
    blockComment: true,
    backtickString: true,
    singleQuoteString: true,
    allowDollarIdent: true,
    pascalAsType: true,
    keywords: JS_KEYWORDS,
    types: TS_TYPES,
  },
  tsx: {
    lineComment: "//",
    blockComment: true,
    backtickString: true,
    singleQuoteString: true,
    jsx: true,
    allowDollarIdent: true,
    pascalAsType: true,
    keywords: JS_KEYWORDS,
    types: TS_TYPES,
  },
  js: {
    lineComment: "//",
    blockComment: true,
    backtickString: true,
    singleQuoteString: true,
    allowDollarIdent: true,
    pascalAsType: true,
    keywords: JS_KEYWORDS,
    types: EMPTY_SET,
  },
  jsx: {
    lineComment: "//",
    blockComment: true,
    backtickString: true,
    singleQuoteString: true,
    jsx: true,
    allowDollarIdent: true,
    pascalAsType: true,
    keywords: JS_KEYWORDS,
    types: EMPTY_SET,
  },
  python: {
    lineComment: "#",
    singleQuoteString: true,
    tripleQuotes: true,
    pascalAsType: true,
    keywords: PYTHON_KEYWORDS,
    types: PYTHON_TYPES,
  },
  sql: {
    lineComment: "--",
    blockComment: true,
    singleQuoteString: true,
    caseInsensitiveKeywords: true,
    keywords: SQL_KEYWORDS,
    types: SQL_TYPES,
  },
  bash: {
    lineComment: "#",
    backtickString: true,
    singleQuoteString: true,
    keywords: BASH_KEYWORDS,
    types: EMPTY_SET,
  },
  go: {
    lineComment: "//",
    blockComment: true,
    backtickString: true,
    singleQuoteString: true,
    pascalAsType: true,
    keywords: GO_KEYWORDS,
    types: GO_TYPES,
  },
  rust: {
    lineComment: "//",
    blockComment: true,
    rustLifetimes: true,
    pascalAsType: true,
    keywords: RUST_KEYWORDS,
    types: RUST_TYPES,
  },
};

function createEmitter(code: string) {
  const tokens: CodeToken[] = [];
  let runType: SyntaxTokenType | null = null;
  let runStart = 0;
  let runEnd = 0;

  return {
    emit(type: SyntaxTokenType, start: number, end: number): void {
      if (end <= start) {
        return;
      }
      if (runType === type && runEnd === start) {
        runEnd = end;
        return;
      }
      if (runType !== null) {
        tokens.push({ type: runType, value: code.slice(runStart, runEnd) });
      }
      runType = type;
      runStart = start;
      runEnd = end;
    },
    finish(): CodeToken[] {
      if (runType !== null) {
        tokens.push({ type: runType, value: code.slice(runStart, runEnd) });
        runType = null;
      }
      return tokens;
    },
  };
}

function isDigit(code: number): boolean {
  return code >= 48 && code <= 57;
}

function isHexDigit(code: number): boolean {
  return (
    (code >= 48 && code <= 57) ||
    (code >= 65 && code <= 70) ||
    (code >= 97 && code <= 102)
  );
}

function isAsciiLetter(code: number): boolean {
  return (code >= 65 && code <= 90) || (code >= 97 && code <= 122);
}

function isWhitespace(code: number): boolean {
  return code === 32 || code === 9 || code === 10 || code === 13 || code === 12;
}

function isIdentStart(code: number, allowDollar: boolean): boolean {
  return isAsciiLetter(code) || code === 95 || (allowDollar && code === 36);
}

function isIdentContinue(code: number, allowDollar: boolean): boolean {
  return isIdentStart(code, allowDollar) || isDigit(code);
}

function isPascalCase(word: string): boolean {
  if (word.length < 2) {
    return false;
  }
  const first = word.charCodeAt(0);
  if (first < 65 || first > 90) {
    return false;
  }
  for (let i = 1; i < word.length; i += 1) {
    const c = word.charCodeAt(i);
    if (c >= 97 && c <= 122) {
      return true;
    }
  }
  return false;
}

function scanQuoted(code: string, start: number, quote: number, multiline: boolean): number {
  const n = code.length;
  let i = start + 1;
  while (i < n) {
    const c = code.charCodeAt(i);
    if (c === 92) {
      i += i + 1 < n ? 2 : 1;
      continue;
    }
    if (c === quote) {
      return i + 1;
    }
    if (!multiline && c === 10) {
      return i;
    }
    i += 1;
  }
  return n;
}

function scanTripleQuoted(code: string, start: number, quote: number): number {
  const n = code.length;
  let i = start + 3;
  while (i < n) {
    const c = code.charCodeAt(i);
    if (c === 92) {
      i += i + 1 < n ? 2 : 1;
      continue;
    }
    if (
      c === quote &&
      i + 2 < n &&
      code.charCodeAt(i + 1) === quote &&
      code.charCodeAt(i + 2) === quote
    ) {
      return i + 3;
    }
    i += 1;
  }
  return n;
}

function scanNumber(code: string, start: number): number {
  const n = code.length;
  let i = start;

  if (code.charCodeAt(i) === 48 && i + 1 < n) {
    const next = code.charCodeAt(i + 1);
    if (next === 120 || next === 88) {
      i += 2;
      while (i < n && (isHexDigit(code.charCodeAt(i)) || code.charCodeAt(i) === 95)) {
        i += 1;
      }
      return i;
    }
    if (next === 98 || next === 66) {
      i += 2;
      while (
        i < n &&
        (code.charCodeAt(i) === 48 || code.charCodeAt(i) === 49 || code.charCodeAt(i) === 95)
      ) {
        i += 1;
      }
      return i;
    }
    if (next === 111 || next === 79) {
      i += 2;
      while (
        i < n &&
        ((code.charCodeAt(i) >= 48 && code.charCodeAt(i) <= 55) || code.charCodeAt(i) === 95)
      ) {
        i += 1;
      }
      return i;
    }
  }

  while (i < n && (isDigit(code.charCodeAt(i)) || code.charCodeAt(i) === 95)) {
    i += 1;
  }

  if (i + 1 < n && code.charCodeAt(i) === 46 && isDigit(code.charCodeAt(i + 1))) {
    i += 2;
    while (i < n && (isDigit(code.charCodeAt(i)) || code.charCodeAt(i) === 95)) {
      i += 1;
    }
  }

  if (i < n && (code.charCodeAt(i) === 101 || code.charCodeAt(i) === 69)) {
    let exp = i + 1;
    if (exp < n && (code.charCodeAt(exp) === 43 || code.charCodeAt(exp) === 45)) {
      exp += 1;
    }
    if (exp < n && isDigit(code.charCodeAt(exp))) {
      i = exp + 1;
      while (i < n && (isDigit(code.charCodeAt(i)) || code.charCodeAt(i) === 95)) {
        i += 1;
      }
    }
  }

  if (i < n && code.charCodeAt(i) === 110) {
    i += 1;
  }

  return i;
}

function scanLineEnd(code: string, start: number): number {
  const nl = code.indexOf("\n", start);
  return nl === -1 ? code.length : nl;
}

function tokenizeDiff(code: string): CodeToken[] {
  const out = createEmitter(code);
  const n = code.length;
  let i = 0;

  while (i < n) {
    const end = scanLineEnd(code, i);
    const first = code.charCodeAt(i);
    let type: SyntaxTokenType = "plain";

    if (
      code.startsWith("+++", i) ||
      code.startsWith("---", i) ||
      code.startsWith("diff ", i) ||
      code.startsWith("index ", i)
    ) {
      type = "comment";
    } else if (code.startsWith("@@", i)) {
      type = "keyword";
    } else if (first === 43) {
      type = "diff-add";
    } else if (first === 45) {
      type = "diff-del";
    }

    out.emit(type, i, end);
    if (end < n) {
      out.emit("plain", end, end + 1);
      i = end + 1;
    } else {
      i = end;
    }
  }

  return out.finish();
}

function tokenizeHtml(code: string): CodeToken[] {
  const out = createEmitter(code);
  const n = code.length;
  let i = 0;

  while (i < n) {
    const c = code.charCodeAt(i);
    if (c !== 60) {
      const next = code.indexOf("<", i + 1);
      const end = next === -1 ? n : next;
      out.emit("plain", i, end);
      i = end;
      continue;
    }

    if (code.startsWith("<!--", i)) {
      const close = code.indexOf("-->", i + 4);
      const end = close === -1 ? n : close + 3;
      out.emit("comment", i, end);
      i = end;
      continue;
    }

    if (i + 1 < n && (code.charCodeAt(i + 1) === 33 || code.charCodeAt(i + 1) === 63)) {
      const close = code.indexOf(">", i + 2);
      const end = close === -1 ? n : close + 1;
      out.emit("comment", i, end);
      i = end;
      continue;
    }

    let tagStart = i + 1;
    if (tagStart < n && code.charCodeAt(tagStart) === 47) {
      tagStart += 1;
    }

    if (tagStart >= n || !isAsciiLetter(code.charCodeAt(tagStart))) {
      out.emit("plain", i, i + 1);
      i += 1;
      continue;
    }

    out.emit("punctuation", i, tagStart);
    i = tagStart;

    let nameEnd = i + 1;
    while (nameEnd < n) {
      const nc = code.charCodeAt(nameEnd);
      if (isAsciiLetter(nc) || isDigit(nc) || nc === 45 || nc === 95 || nc === 58 || nc === 46) {
        nameEnd += 1;
      } else {
        break;
      }
    }
    out.emit("tag", i, nameEnd);
    i = nameEnd;

    // Scan attributes inside the tag without backtracking.
    while (i < n) {
      const tc = code.charCodeAt(i);
      if (tc === 60) {
        break;
      }
      if (tc === 62) {
        out.emit("punctuation", i, i + 1);
        i += 1;
        break;
      }
      if (tc === 47 && i + 1 < n && code.charCodeAt(i + 1) === 62) {
        out.emit("punctuation", i, i + 2);
        i += 2;
        break;
      }
      if (isWhitespace(tc)) {
        let ws = i + 1;
        while (ws < n && isWhitespace(code.charCodeAt(ws))) {
          ws += 1;
        }
        out.emit("plain", i, ws);
        i = ws;
        continue;
      }
      if (tc === 61) {
        out.emit("operator", i, i + 1);
        i += 1;
        continue;
      }
      if (tc === 34 || tc === 39) {
        const end = scanQuoted(code, i, tc, true);
        out.emit("string", i, end);
        i = end;
        continue;
      }
      if (isAsciiLetter(tc) || tc === 95 || tc === 58 || tc === 64 || tc === 45) {
        let attrEnd = i + 1;
        while (attrEnd < n) {
          const ac = code.charCodeAt(attrEnd);
          if (
            isAsciiLetter(ac) ||
            isDigit(ac) ||
            ac === 45 ||
            ac === 95 ||
            ac === 58 ||
            ac === 46 ||
            ac === 64
          ) {
            attrEnd += 1;
          } else {
            break;
          }
        }
        out.emit("attr", i, attrEnd);
        i = attrEnd;
        continue;
      }
      out.emit("plain", i, i + 1);
      i += 1;
    }
  }

  return out.finish();
}

function tokenizeJson(code: string): CodeToken[] {
  const out = createEmitter(code);
  const n = code.length;
  let i = 0;

  while (i < n) {
    const c = code.charCodeAt(i);
    if (isWhitespace(c)) {
      let ws = i + 1;
      while (ws < n && isWhitespace(code.charCodeAt(ws))) {
        ws += 1;
      }
      out.emit("plain", i, ws);
      i = ws;
      continue;
    }

    if (c === 34) {
      const end = scanQuoted(code, i, 34, false);
      let peek = end;
      while (peek < n && isWhitespace(code.charCodeAt(peek))) {
        peek += 1;
      }
      out.emit(peek < n && code.charCodeAt(peek) === 58 ? "attr" : "string", i, end);
      i = end;
      continue;
    }

    if (isDigit(c) || (c === 45 && i + 1 < n && isDigit(code.charCodeAt(i + 1)))) {
      const start = i;
      if (c === 45) {
        i += 1;
      }
      const end = scanNumber(code, i);
      out.emit("number", start, end);
      i = end;
      continue;
    }

    if (isAsciiLetter(c)) {
      let end = i + 1;
      while (end < n && isAsciiLetter(code.charCodeAt(end))) {
        end += 1;
      }
      const word = code.slice(i, end);
      out.emit(word === "true" || word === "false" || word === "null" ? "keyword" : "plain", i, end);
      i = end;
      continue;
    }

    if (c === 123 || c === 125 || c === 91 || c === 93 || c === 58 || c === 44) {
      out.emit("punctuation", i, i + 1);
      i += 1;
      continue;
    }

    out.emit("plain", i, i + 1);
    i += 1;
  }

  return out.finish();
}

function tokenizeCss(code: string): CodeToken[] {
  const out = createEmitter(code);
  const n = code.length;
  let i = 0;
  let braceDepth = 0;

  while (i < n) {
    const c = code.charCodeAt(i);

    if (isWhitespace(c)) {
      let ws = i + 1;
      while (ws < n && isWhitespace(code.charCodeAt(ws))) {
        ws += 1;
      }
      out.emit("plain", i, ws);
      i = ws;
      continue;
    }

    if (c === 47 && i + 1 < n && code.charCodeAt(i + 1) === 42) {
      const close = code.indexOf("*/", i + 2);
      const end = close === -1 ? n : close + 2;
      out.emit("comment", i, end);
      i = end;
      continue;
    }

    if (c === 47 && i + 1 < n && code.charCodeAt(i + 1) === 47) {
      const end = scanLineEnd(code, i);
      out.emit("comment", i, end);
      i = end;
      continue;
    }

    if (c === 34 || c === 39) {
      const end = scanQuoted(code, i, c, false);
      out.emit("string", i, end);
      i = end;
      continue;
    }

    if (c === 64 && i + 1 < n && isAsciiLetter(code.charCodeAt(i + 1))) {
      let end = i + 2;
      while (end < n && (isAsciiLetter(code.charCodeAt(end)) || code.charCodeAt(end) === 45)) {
        end += 1;
      }
      out.emit("keyword", i, end);
      i = end;
      continue;
    }

    if (c === 35 && i + 1 < n && isHexDigit(code.charCodeAt(i + 1))) {
      let end = i + 2;
      while (end < n && isHexDigit(code.charCodeAt(end))) {
        end += 1;
      }
      out.emit("number", i, end);
      i = end;
      continue;
    }

    if (c === 45 && i + 1 < n && code.charCodeAt(i + 1) === 45) {
      let end = i + 2;
      while (
        end < n &&
        (isAsciiLetter(code.charCodeAt(end)) ||
          isDigit(code.charCodeAt(end)) ||
          code.charCodeAt(end) === 45 ||
          code.charCodeAt(end) === 95)
      ) {
        end += 1;
      }
      out.emit("attr", i, end);
      i = end;
      continue;
    }

    if (isDigit(c) || (c === 46 && i + 1 < n && isDigit(code.charCodeAt(i + 1)))) {
      let end = c === 46 ? scanNumber(code, i + 1) : scanNumber(code, i);
      while (end < n && (isAsciiLetter(code.charCodeAt(end)) || code.charCodeAt(end) === 37)) {
        end += 1;
      }
      out.emit("number", i, end);
      i = end;
      continue;
    }

    if (isAsciiLetter(c) || c === 95) {
      let end = i + 1;
      while (
        end < n &&
        (isAsciiLetter(code.charCodeAt(end)) ||
          isDigit(code.charCodeAt(end)) ||
          code.charCodeAt(end) === 45 ||
          code.charCodeAt(end) === 95)
      ) {
        end += 1;
      }
      const word = code.slice(i, end);
      if (end < n && code.charCodeAt(end) === 40) {
        out.emit("function", i, end);
      } else if (braceDepth > 0 && end < n && code.charCodeAt(end) === 58) {
        out.emit("attr", i, end);
      } else if (CSS_KEYWORDS.has(word)) {
        out.emit("keyword", i, end);
      } else if (braceDepth === 0) {
        out.emit("tag", i, end);
      } else {
        out.emit("plain", i, end);
      }
      i = end;
      continue;
    }

    if (c === 123) {
      braceDepth += 1;
      out.emit("punctuation", i, i + 1);
      i += 1;
      continue;
    }
    if (c === 125) {
      braceDepth = Math.max(0, braceDepth - 1);
      out.emit("punctuation", i, i + 1);
      i += 1;
      continue;
    }
    if (
      c === 40 ||
      c === 41 ||
      c === 91 ||
      c === 93 ||
      c === 58 ||
      c === 59 ||
      c === 44 ||
      c === 46
    ) {
      out.emit("punctuation", i, i + 1);
      i += 1;
      continue;
    }
    if (c === 62 || c === 43 || c === 126 || c === 42 || c === 61 || c === 47 || c === 33) {
      out.emit("operator", i, i + 1);
      i += 1;
      continue;
    }

    out.emit("plain", i, i + 1);
    i += 1;
  }

  return out.finish();
}

function tokenizeYaml(code: string): CodeToken[] {
  const out = createEmitter(code);
  const n = code.length;
  let i = 0;

  while (i < n) {
    const lineEnd = scanLineEnd(code, i);
    let pos = i;

    while (pos < lineEnd && (code.charCodeAt(pos) === 32 || code.charCodeAt(pos) === 9)) {
      pos += 1;
    }
    if (pos > i) {
      out.emit("plain", i, pos);
    }

    if (pos < lineEnd && code.charCodeAt(pos) === 35) {
      out.emit("comment", pos, lineEnd);
    } else {
      if (
        pos === i &&
        (code.startsWith("---", pos) || code.startsWith("...", pos)) &&
        (pos + 3 === lineEnd || isWhitespace(code.charCodeAt(pos + 3)))
      ) {
        out.emit("punctuation", pos, pos + 3);
        pos += 3;
      } else {
        if (
          pos < lineEnd &&
          code.charCodeAt(pos) === 45 &&
          (pos + 1 === lineEnd || code.charCodeAt(pos + 1) === 32)
        ) {
          out.emit("punctuation", pos, pos + 1);
          pos += 1;
          while (pos < lineEnd && code.charCodeAt(pos) === 32) {
            out.emit("plain", pos, pos + 1);
            pos += 1;
          }
        }

        // Check for mapping key `key:` on this line without crossing quotes or comments.
        if (pos < lineEnd && code.charCodeAt(pos) !== 34 && code.charCodeAt(pos) !== 39) {
          let colon = -1;
          for (let k = pos; k < lineEnd; k += 1) {
            const kc = code.charCodeAt(k);
            if (kc === 34 || kc === 39) {
              break;
            }
            if (kc === 35 && (k === pos || code.charCodeAt(k - 1) === 32)) {
              break;
            }
            if (kc === 58 && (k + 1 === lineEnd || code.charCodeAt(k + 1) === 32)) {
              colon = k;
              break;
            }
          }
          if (colon > pos) {
            out.emit("attr", pos, colon);
            out.emit("punctuation", colon, colon + 1);
            pos = colon + 1;
          }
        }
      }

      while (pos < lineEnd) {
        const c = code.charCodeAt(pos);
        if (c === 32 || c === 9) {
          let ws = pos + 1;
          while (ws < lineEnd && (code.charCodeAt(ws) === 32 || code.charCodeAt(ws) === 9)) {
            ws += 1;
          }
          out.emit("plain", pos, ws);
          pos = ws;
          continue;
        }
        if (c === 35 && (pos === i || code.charCodeAt(pos - 1) === 32)) {
          out.emit("comment", pos, lineEnd);
          break;
        }
        if (c === 34 || c === 39) {
          const end = Math.min(lineEnd, scanQuoted(code, pos, c, false));
          out.emit("string", pos, end);
          pos = end;
          continue;
        }
        if (
          isDigit(c) ||
          (c === 45 && pos + 1 < lineEnd && isDigit(code.charCodeAt(pos + 1)))
        ) {
          const start = pos;
          if (c === 45) {
            pos += 1;
          }
          const end = Math.min(lineEnd, scanNumber(code, pos));
          out.emit("number", start, end);
          pos = end;
          continue;
        }
        if (c === 91 || c === 93 || c === 123 || c === 125 || c === 44 || c === 58) {
          out.emit("punctuation", pos, pos + 1);
          pos += 1;
          continue;
        }
        if (isAsciiLetter(c) || c === 126) {
          let end = pos + 1;
          while (
            end < lineEnd &&
            (isAsciiLetter(code.charCodeAt(end)) ||
              isDigit(code.charCodeAt(end)) ||
              code.charCodeAt(end) === 95 ||
              code.charCodeAt(end) === 45)
          ) {
            end += 1;
          }
          const word = code.slice(pos, end).toLowerCase();
          out.emit(
            word === "true" ||
              word === "false" ||
              word === "null" ||
              word === "yes" ||
              word === "no" ||
              word === "~"
              ? "keyword"
              : "plain",
            pos,
            end,
          );
          pos = end;
          continue;
        }
        out.emit("plain", pos, pos + 1);
        pos += 1;
      }
    }

    if (lineEnd < n) {
      out.emit("plain", lineEnd, lineEnd + 1);
      i = lineEnd + 1;
    } else {
      i = lineEnd;
    }
  }

  return out.finish();
}

function tokenizeMarkdown(code: string): CodeToken[] {
  const out = createEmitter(code);
  const n = code.length;
  let i = 0;

  while (i < n) {
    const lineEnd = scanLineEnd(code, i);
    let pos = i;

    if (code.startsWith("```", pos) || code.startsWith("~~~", pos)) {
      out.emit("comment", pos, lineEnd);
      pos = lineEnd;
    } else if (code.charCodeAt(pos) === 35) {
      let hashes = pos;
      while (hashes < lineEnd && code.charCodeAt(hashes) === 35) {
        hashes += 1;
      }
      if (hashes - pos <= 6 && (hashes === lineEnd || code.charCodeAt(hashes) === 32)) {
        out.emit("keyword", pos, lineEnd);
        pos = lineEnd;
      }
    }

    while (pos < lineEnd) {
      const c = code.charCodeAt(pos);
      if (c === 96) {
        const close = code.indexOf("`", pos + 1);
        if (close !== -1 && close < lineEnd) {
          out.emit("string", pos, close + 1);
          pos = close + 1;
          continue;
        }
      }
      if (
        pos === i &&
        (c === 62 ||
          ((c === 45 || c === 42 || c === 43) &&
            pos + 1 < lineEnd &&
            code.charCodeAt(pos + 1) === 32))
      ) {
        out.emit("punctuation", pos, pos + 1);
        pos += 1;
        continue;
      }
      if (c === 91 || c === 93 || c === 40 || c === 41) {
        out.emit("punctuation", pos, pos + 1);
        pos += 1;
        continue;
      }
      out.emit("plain", pos, pos + 1);
      pos += 1;
    }

    if (lineEnd < n) {
      out.emit("plain", lineEnd, lineEnd + 1);
      i = lineEnd + 1;
    } else {
      i = lineEnd;
    }
  }

  return out.finish();
}

function isOperatorChar(code: number): boolean {
  return (
    code === 61 || // =
    code === 43 || // +
    code === 45 || // -
    code === 42 || // *
    code === 47 || // /
    code === 37 || // %
    code === 33 || // !
    code === 60 || // <
    code === 62 || // >
    code === 38 || // &
    code === 124 || // |
    code === 94 || // ^
    code === 126 || // ~
    code === 63 // ?
  );
}

function isPunctuationChar(code: number): boolean {
  return (
    code === 40 || // (
    code === 41 || // )
    code === 123 || // {
    code === 125 || // }
    code === 91 || // [
    code === 93 || // ]
    code === 44 || // ,
    code === 59 || // ;
    code === 58 || // :
    code === 46 // .
  );
}

function tokenizeGeneric(code: string, profile: LangProfile): CodeToken[] {
  const out = createEmitter(code);
  const n = code.length;
  const allowDollar = profile.allowDollarIdent === true;
  let i = 0;
  let prevNonWsCode = 0;
  let prevTokenType: SyntaxTokenType | null = null;

  while (i < n) {
    const c = code.charCodeAt(i);

    if (isWhitespace(c)) {
      let ws = i + 1;
      while (ws < n && isWhitespace(code.charCodeAt(ws))) {
        ws += 1;
      }
      out.emit("plain", i, ws);
      i = ws;
      continue;
    }

    // Line comments
    if (
      (profile.lineComment === "//" && c === 47 && i + 1 < n && code.charCodeAt(i + 1) === 47) ||
      (profile.lineComment === "#" && c === 35) ||
      (profile.lineComment === "--" && c === 45 && i + 1 < n && code.charCodeAt(i + 1) === 45)
    ) {
      const end = scanLineEnd(code, i);
      out.emit("comment", i, end);
      i = end;
      continue;
    }

    // Block comments /* ... */
    if (profile.blockComment && c === 47 && i + 1 < n && code.charCodeAt(i + 1) === 42) {
      const close = code.indexOf("*/", i + 2);
      const end = close === -1 ? n : close + 2;
      out.emit("comment", i, end);
      i = end;
      continue;
    }

    // Triple-quoted strings (Python)
    if (
      profile.tripleQuotes &&
      (c === 34 || c === 39) &&
      i + 2 < n &&
      code.charCodeAt(i + 1) === c &&
      code.charCodeAt(i + 2) === c
    ) {
      const end = scanTripleQuoted(code, i, c);
      out.emit("string", i, end);
      i = end;
      prevNonWsCode = c;
      prevTokenType = "string";
      continue;
    }

    // Double-quoted strings
    if (c === 34) {
      const end = scanQuoted(code, i, 34, false);
      out.emit("string", i, end);
      i = end;
      prevNonWsCode = 34;
      prevTokenType = "string";
      continue;
    }

    // Single-quoted strings & Rust lifetimes
    if (c === 39) {
      if (profile.rustLifetimes) {
        if (i + 1 < n && code.charCodeAt(i + 1) === 92) {
          const end = scanQuoted(code, i, 39, false);
          out.emit("string", i, end);
          i = end;
          prevNonWsCode = 39;
          prevTokenType = "string";
          continue;
        }
        if (i + 2 < n && code.charCodeAt(i + 2) === 39) {
          out.emit("string", i, i + 3);
          i += 3;
          prevNonWsCode = 39;
          prevTokenType = "string";
          continue;
        }
        if (i + 1 < n && isIdentStart(code.charCodeAt(i + 1), false)) {
          let end = i + 2;
          while (end < n && isIdentContinue(code.charCodeAt(end), false)) {
            end += 1;
          }
          out.emit("type", i, end);
          i = end;
          prevNonWsCode = code.charCodeAt(end - 1);
          prevTokenType = "type";
          continue;
        }
      } else if (profile.singleQuoteString) {
        const end = scanQuoted(code, i, 39, false);
        out.emit("string", i, end);
        i = end;
        prevNonWsCode = 39;
        prevTokenType = "string";
        continue;
      }
    }

    // Backtick template / raw strings
    if (profile.backtickString && c === 96) {
      const end = scanQuoted(code, i, 96, true);
      out.emit("string", i, end);
      i = end;
      prevNonWsCode = 96;
      prevTokenType = "string";
      continue;
    }

    // JSX tags (local non-backtracking scan only)
    if (profile.jsx && c === 60 && i + 1 < n) {
      const next = code.charCodeAt(i + 1);
      if (next === 47 && i + 2 < n && isAsciiLetter(code.charCodeAt(i + 2))) {
        let nameEnd = i + 3;
        while (nameEnd < n) {
          const nc = code.charCodeAt(nameEnd);
          if (isAsciiLetter(nc) || isDigit(nc) || nc === 45 || nc === 95 || nc === 46) {
            nameEnd += 1;
          } else {
            break;
          }
        }
        out.emit("punctuation", i, i + 2);
        out.emit("tag", i + 2, nameEnd);
        i = nameEnd;
        prevNonWsCode = code.charCodeAt(nameEnd - 1);
        prevTokenType = "tag";
        continue;
      }
      if (
        isAsciiLetter(next) &&
        prevTokenType !== "plain" &&
        prevTokenType !== "type" &&
        prevTokenType !== "number" &&
        prevTokenType !== "function" &&
        prevNonWsCode !== 41 &&
        prevNonWsCode !== 93
      ) {
        let nameEnd = i + 2;
        while (nameEnd < n) {
          const nc = code.charCodeAt(nameEnd);
          if (isAsciiLetter(nc) || isDigit(nc) || nc === 45 || nc === 95 || nc === 46) {
            nameEnd += 1;
          } else {
            break;
          }
        }
        const after = nameEnd < n ? code.charCodeAt(nameEnd) : 0;
        if (after === 62 || after === 47 || isWhitespace(after)) {
          out.emit("punctuation", i, i + 1);
          out.emit("tag", i + 1, nameEnd);
          i = nameEnd;
          prevNonWsCode = code.charCodeAt(nameEnd - 1);
          prevTokenType = "tag";
          continue;
        }
      }
    }

    // Numbers
    if (isDigit(c)) {
      const end = scanNumber(code, i);
      out.emit("number", i, end);
      i = end;
      prevNonWsCode = 48;
      prevTokenType = "number";
      continue;
    }

    // Identifiers, keywords, types, function calls
    if (isIdentStart(c, allowDollar)) {
      let end = i + 1;
      while (end < n && isIdentContinue(code.charCodeAt(end), allowDollar)) {
        end += 1;
      }
      const word = code.slice(i, end);
      const lookup = profile.caseInsensitiveKeywords ? word.toUpperCase() : word;
      let tokenType: SyntaxTokenType = "plain";

      if (profile.keywords.has(lookup)) {
        tokenType = "keyword";
      } else if (profile.types.has(lookup)) {
        tokenType = "type";
      } else if (end < n && code.charCodeAt(end) === 40) {
        tokenType = "function";
      } else if (profile.pascalAsType && isPascalCase(word)) {
        tokenType = "type";
      }

      out.emit(tokenType, i, end);
      i = end;
      prevNonWsCode = code.charCodeAt(end - 1);
      prevTokenType = tokenType;
      continue;
    }

    // Operators
    if (isOperatorChar(c)) {
      let end = i + 1;
      while (end < n && isOperatorChar(code.charCodeAt(end))) {
        if (
          code.charCodeAt(end) === 47 &&
          end + 1 < n &&
          ((profile.lineComment === "//" && code.charCodeAt(end + 1) === 47) ||
            (profile.blockComment && code.charCodeAt(end + 1) === 42))
        ) {
          break;
        }
        if (
          profile.lineComment === "--" &&
          code.charCodeAt(end) === 45 &&
          end + 1 < n &&
          code.charCodeAt(end + 1) === 45
        ) {
          break;
        }
        end += 1;
      }
      out.emit("operator", i, end);
      i = end;
      prevNonWsCode = code.charCodeAt(end - 1);
      prevTokenType = "operator";
      continue;
    }

    // Punctuation
    if (isPunctuationChar(c)) {
      out.emit("punctuation", i, i + 1);
      i += 1;
      prevNonWsCode = c;
      prevTokenType = "punctuation";
      continue;
    }

    out.emit("plain", i, i + 1);
    i += 1;
    prevNonWsCode = c;
    prevTokenType = "plain";
  }

  return out.finish();
}

export function tokenizeCode(code: string, lang?: string): CodeToken[] {
  if (code.length === 0) {
    return [];
  }
  if (code.length > MAX_HIGHLIGHT_CHARS) {
    return [{ type: "plain", value: code }];
  }

  const canonical = normalizeLang(lang);
  switch (canonical) {
    case "plain":
      return [{ type: "plain", value: code }];
    case "diff":
      return tokenizeDiff(code);
    case "html":
      return tokenizeHtml(code);
    case "json":
      return tokenizeJson(code);
    case "css":
      return tokenizeCss(code);
    case "yaml":
      return tokenizeYaml(code);
    case "markdown":
      return tokenizeMarkdown(code);
    default: {
      const profile = GENERIC_PROFILES[canonical];
      return profile ? tokenizeGeneric(code, profile) : [{ type: "plain", value: code }];
    }
  }
}
