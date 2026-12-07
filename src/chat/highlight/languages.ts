import type { CanonicalLang, LangProfile } from "./types.js";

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

export function normalizeLang(lang?: string): CanonicalLang {
  if (!lang) {
    return "plain";
  }
  const key = lang.trim().toLowerCase();
  return Object.hasOwn(LANG_ALIASES, key) ? LANG_ALIASES[key]! : "plain";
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

export const CSS_KEYWORDS = wordSet(
  "absolute auto block border-box center column currentColor fixed flex grid hidden important inherit initial inline inline-block inline-flex none nowrap pointer relative row scroll solid sticky transparent unset visible wrap",
);

const EMPTY_SET: ReadonlySet<string> = new Set();

export const GENERIC_PROFILES: Partial<Record<CanonicalLang, LangProfile>> = {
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
    backtickSupportsEscape: false,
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
