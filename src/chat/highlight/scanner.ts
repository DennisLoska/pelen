import type { CodeToken, SyntaxTokenType } from "./types.js";

export interface TokenEmitter {
  emit(type: SyntaxTokenType, start: number, end: number): void;
  finish(): CodeToken[];
}

export function createEmitter(code: string): TokenEmitter {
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

export function isDigit(code: number): boolean {
  return code >= 48 && code <= 57;
}

export function isHexDigit(code: number): boolean {
  return (
    (code >= 48 && code <= 57) ||
    (code >= 65 && code <= 70) ||
    (code >= 97 && code <= 102)
  );
}

export function isAsciiLetter(code: number): boolean {
  return (code >= 65 && code <= 90) || (code >= 97 && code <= 122);
}

export function isWhitespace(code: number): boolean {
  return code === 32 || code === 9 || code === 10 || code === 13 || code === 12;
}

export function isIdentStart(code: number, allowDollar: boolean): boolean {
  return isAsciiLetter(code) || code === 95 || (allowDollar && code === 36);
}

export function isIdentContinue(code: number, allowDollar: boolean): boolean {
  return isIdentStart(code, allowDollar) || isDigit(code);
}

export function isPascalCase(word: string): boolean {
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

export function isOperatorChar(code: number): boolean {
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

export function isPunctuationChar(code: number): boolean {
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

export function scanQuoted(
  code: string,
  start: number,
  quote: number,
  multiline: boolean,
  supportsEscape = true,
): number {
  const n = code.length;
  let i = start + 1;
  while (i < n) {
    const c = code.charCodeAt(i);
    if (supportsEscape && c === 92) {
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

export function scanTripleQuoted(code: string, start: number, quote: number): number {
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

export function scanNumber(code: string, start: number): number {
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

export function scanLineEnd(code: string, start: number): number {
  const nl = code.indexOf("\n", start);
  return nl === -1 ? code.length : nl;
}

export function scanLineBounds(
  code: string,
  start: number,
): { lineEnd: number; nextLine: number } {
  const rawEnd = scanLineEnd(code, start);
  const lineEnd = rawEnd > start && code.charCodeAt(rawEnd - 1) === 13 ? rawEnd - 1 : rawEnd;
  const nextLine = rawEnd < code.length ? rawEnd + 1 : rawEnd;
  return { lineEnd, nextLine };
}
