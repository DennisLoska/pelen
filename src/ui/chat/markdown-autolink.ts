/** Autolinks and character references of the Markdown subset. Every scan here is linear. */

const ANGLE_RE = /<([^<>\s]+)>/y;
const ANGLE_SCHEME_RE = /^(?:https?|mailto):/i;
const EMAIL_RE =
  /^[a-z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)*$/i;
const BARE_START_RE = /(?:https?:\/\/|mailto:)/iy;
// Where a bare URL ends: space, the ends of an HTML tag or attribute, code and full-width punctuation.
const BARE_STOP_RE = /[\s<>"`。，！？；：、「」『』（）【】]/;
// Only these make a URL part of a word; Chinese and Japanese text has no space before it.
const WORD_BEFORE_RE = /[a-z0-9]/i;
const ENTITY_NAME_CHAR_RE = /[a-z0-9#]/i;
const TRAILING_PUNCTUATION = "?!.,:*_~'\";";
const ENTITY_RE = /&(#[xX][0-9a-fA-F]{1,6}|#[0-9]{1,7}|[a-zA-Z][a-zA-Z0-9]{1,31});/y;

const ENTITIES: Readonly<Record<string, string>> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  nbsp: "\u00a0",
  copy: "\u00a9",
  reg: "\u00ae",
  trade: "\u2122",
  hellip: "\u2026",
  mdash: "\u2014",
  ndash: "\u2013",
  lsquo: "\u2018",
  rsquo: "\u2019",
  ldquo: "\u201c",
  rdquo: "\u201d",
  times: "\u00d7",
  divide: "\u00f7",
  plusmn: "\u00b1",
  deg: "\u00b0",
  middot: "\u00b7",
  bull: "\u2022",
  larr: "\u2190",
  uarr: "\u2191",
  rarr: "\u2192",
  darr: "\u2193",
  harr: "\u2194",
  le: "\u2264",
  ge: "\u2265",
  ne: "\u2260",
  infin: "\u221e",
  check: "\u2713",
  cross: "\u2717",
  euro: "\u20ac",
  pound: "\u00a3",
  yen: "\u00a5",
  cent: "\u00a2",
  sect: "\u00a7",
  para: "\u00b6",
  micro: "\u00b5",
  frac12: "\u00bd",
  frac14: "\u00bc",
  frac34: "\u00be",
};

/** The text of the character reference at `index`, such as `&amp;` or `&#169;`, and its end. */
export function matchEntity(src: string, index: number): { text: string; end: number } | null {
  ENTITY_RE.lastIndex = index;
  const match = ENTITY_RE.exec(src);
  if (!match) return null;
  const name = match[1] ?? "";
  if (name.charAt(0) !== "#") {
    const text = Object.prototype.hasOwnProperty.call(ENTITIES, name) ? ENTITIES[name] : undefined;
    return text === undefined ? null : { text, end: ENTITY_RE.lastIndex };
  }
  const hex = name.charAt(1) === "x" || name.charAt(1) === "X";
  const code = Number.parseInt(name.slice(hex ? 2 : 1), hex ? 16 : 10);
  const valid = code > 0 && code <= 0x10ffff && (code < 0xd800 || code > 0xdfff);
  return { text: valid ? String.fromCodePoint(code) : "\ufffd", end: ENTITY_RE.lastIndex };
}

export interface Autolink {
  /** The address as written. */
  text: string;
  /** The address to open, before `safeHref`. */
  url: string;
  end: number;
}

/** `<https://…>`, `<mailto:…>` or `<name@host>` at `index`. */
export function matchAngleAutolink(src: string, index: number): Autolink | null {
  ANGLE_RE.lastIndex = index;
  const text = ANGLE_RE.exec(src)?.[1];
  if (text === undefined) return null;
  if (ANGLE_SCHEME_RE.test(text)) return { text, url: text, end: ANGLE_RE.lastIndex };
  return EMAIL_RE.test(text) ? { text, url: `mailto:${text}`, end: ANGLE_RE.lastIndex } : null;
}

/** How much of a bare URL belongs to it: not the punctuation or bracket that ends the sentence. */
function bareLength(url: string): number {
  let open = 0;
  let close = 0;
  for (let i = 0; i < url.length; i += 1) {
    const ch = url.charAt(i);
    if (ch === "(") open += 1;
    else if (ch === ")") close += 1;
  }
  let end = url.length;
  while (end > 0) {
    const last = url.charAt(end - 1);
    if (last === ")" && close > open) {
      close -= 1;
      end -= 1;
    } else if (last === ";") {
      // A character reference such as `&amp;` goes as a whole.
      let start = end - 2;
      while (start >= 0 && ENTITY_NAME_CHAR_RE.test(url.charAt(start))) start -= 1;
      end = url.charAt(start) === "&" ? start : end - 1;
    } else if (TRAILING_PUNCTUATION.includes(last)) {
      end -= 1;
    } else {
      break;
    }
  }
  return end;
}

export interface BareAutolink {
  /** `null` when what starts here is no address. */
  link: Autolink | null;
  /** Up to where the source was read. No other bare URL starts before it if `link` is not used. */
  scanned: number;
}

/** A bare `http:`, `https:` or `mailto:` URL that starts at `index`, not inside a word. */
export function matchBareAutolink(src: string, index: number): BareAutolink | null {
  if (WORD_BEFORE_RE.test(src.charAt(index - 1))) return null;
  BARE_START_RE.lastIndex = index;
  if (!BARE_START_RE.test(src)) return null;
  let scanned = BARE_START_RE.lastIndex;
  /** Square brackets open inside the URL. The first `]` too many ends it. */
  let square = 0;
  while (scanned < src.length) {
    const ch = src.charAt(scanned);
    if (BARE_STOP_RE.test(ch) || (ch === "]" && square === 0)) break;
    if (ch === "[") square += 1;
    else if (ch === "]") square -= 1;
    scanned += 1;
  }
  const found = src.slice(index, scanned);
  const text = found.slice(0, bareLength(found));
  const noAddress = /^mailto:/i.test(text) && !text.includes("@");
  return { link: noAddress ? null : { text, url: text, end: index + text.length }, scanned };
}
