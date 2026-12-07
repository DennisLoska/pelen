import { CSS_KEYWORDS } from "./languages.js";
import {
  createEmitter,
  isAsciiLetter,
  isDigit,
  isHexDigit,
  isWhitespace,
  scanLineEnd,
  scanNumber,
  scanQuoted,
} from "./scanner.js";
import type { CodeToken } from "./types.js";

export function tokenizeHtml(code: string): CodeToken[] {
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
        const end = scanQuoted(code, i, tc, true, false);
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

export function tokenizeCss(code: string): CodeToken[] {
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
