import {
  isAsciiLetter,
  isDigit,
  isWhitespace,
  scanLineEnd,
  scanQuoted,
  type TokenEmitter,
} from "./scanner.js";
import type { SyntaxTokenType } from "./types.js";

export interface JsxState {
  inTag: boolean;
  braceDepth: number;
  resumeAtBraceDepth: number[];
  prevNonWsCode: number;
  prevTokenType: SyntaxTokenType | null;
}

function isJsxTagNameChar(code: number): boolean {
  return isAsciiLetter(code) || isDigit(code) || code === 45 || code === 95 || code === 46;
}

function isJsxAttrNameChar(code: number): boolean {
  return (
    isAsciiLetter(code) ||
    isDigit(code) ||
    code === 45 ||
    code === 95 ||
    code === 58 ||
    code === 36 ||
    code === 46
  );
}

/**
 * Advances one token inside an open JSX tag (`<Tag ...>`).
 * Returns the next cursor index (unchanged if `<` terminates an unclosed tag).
 */
export function scanJsxTagBody(
  code: string,
  i: number,
  out: TokenEmitter,
  state: JsxState,
): number {
  const n = code.length;
  const c = code.charCodeAt(i);

  if (c === 60) {
    state.inTag = false;
    return i;
  }
  if (c === 62) {
    out.emit("punctuation", i, i + 1);
    state.inTag = false;
    state.prevNonWsCode = 62;
    state.prevTokenType = "punctuation";
    return i + 1;
  }
  if (c === 47 && i + 1 < n && code.charCodeAt(i + 1) === 62) {
    out.emit("punctuation", i, i + 2);
    state.inTag = false;
    state.prevNonWsCode = 62;
    state.prevTokenType = "punctuation";
    return i + 2;
  }
  if (c === 47 && i + 1 < n && code.charCodeAt(i + 1) === 47) {
    const end = scanLineEnd(code, i);
    out.emit("comment", i, end);
    return end;
  }
  if (c === 47 && i + 1 < n && code.charCodeAt(i + 1) === 42) {
    const close = code.indexOf("*/", i + 2);
    const end = close === -1 ? n : close + 2;
    out.emit("comment", i, end);
    return end;
  }
  if (c === 61) {
    out.emit("operator", i, i + 1);
    state.prevNonWsCode = 61;
    state.prevTokenType = "operator";
    return i + 1;
  }
  if (c === 34 || c === 39) {
    const end = scanQuoted(code, i, c, true, false);
    out.emit("string", i, end);
    state.prevNonWsCode = c;
    state.prevTokenType = "string";
    return end;
  }
  if (c === 123) {
    out.emit("punctuation", i, i + 1);
    state.resumeAtBraceDepth.push(state.braceDepth);
    state.braceDepth += 1;
    state.inTag = false;
    state.prevNonWsCode = 123;
    state.prevTokenType = "punctuation";
    return i + 1;
  }
  if (isAsciiLetter(c) || c === 95 || c === 36) {
    let attrEnd = i + 1;
    while (attrEnd < n && isJsxAttrNameChar(code.charCodeAt(attrEnd))) {
      attrEnd += 1;
    }
    out.emit("attr", i, attrEnd);
    state.prevNonWsCode = code.charCodeAt(attrEnd - 1);
    state.prevTokenType = "attr";
    return attrEnd;
  }

  out.emit("plain", i, i + 1);
  state.prevNonWsCode = c;
  state.prevTokenType = "plain";
  return i + 1;
}

/**
 * Attempts to scan a JSX opening (`<Tag`) or closing (`</Tag>`) tag at `i`.
 * Returns the next cursor index if matched, or `-1` if `<` is not a JSX tag.
 */
export function tryScanJsxTagStart(
  code: string,
  i: number,
  out: TokenEmitter,
  state: JsxState,
): number {
  const n = code.length;
  if (i + 1 >= n) {
    return -1;
  }
  const next = code.charCodeAt(i + 1);

  if (next === 47 && i + 2 < n && isAsciiLetter(code.charCodeAt(i + 2))) {
    let nameEnd = i + 3;
    while (nameEnd < n && isJsxTagNameChar(code.charCodeAt(nameEnd))) {
      nameEnd += 1;
    }
    out.emit("punctuation", i, i + 2);
    out.emit("tag", i + 2, nameEnd);
    let pos = nameEnd;
    const wsStart = pos;
    while (pos < n && isWhitespace(code.charCodeAt(pos))) {
      pos += 1;
    }
    if (pos > wsStart) {
      out.emit("plain", wsStart, pos);
    }
    if (pos < n && code.charCodeAt(pos) === 62) {
      out.emit("punctuation", pos, pos + 1);
      pos += 1;
      state.prevNonWsCode = 62;
      state.prevTokenType = "punctuation";
    } else {
      state.prevNonWsCode = code.charCodeAt(nameEnd - 1);
      state.prevTokenType = "tag";
    }
    return pos;
  }

  if (
    isAsciiLetter(next) &&
    state.prevTokenType !== "plain" &&
    state.prevTokenType !== "type" &&
    state.prevTokenType !== "number" &&
    state.prevTokenType !== "function" &&
    state.prevNonWsCode !== 41 &&
    state.prevNonWsCode !== 93
  ) {
    let nameEnd = i + 2;
    while (nameEnd < n && isJsxTagNameChar(code.charCodeAt(nameEnd))) {
      nameEnd += 1;
    }
    const after = nameEnd < n ? code.charCodeAt(nameEnd) : 0;
    if (after === 62 || after === 47 || isWhitespace(after)) {
      out.emit("punctuation", i, i + 1);
      out.emit("tag", i + 1, nameEnd);
      state.inTag = true;
      state.prevNonWsCode = code.charCodeAt(nameEnd - 1);
      state.prevTokenType = "tag";
      return nameEnd;
    }
  }

  return -1;
}
