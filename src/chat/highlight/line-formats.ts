import {
  createEmitter,
  isAsciiLetter,
  isDigit,
  isWhitespace,
  scanLineBounds,
  scanNumber,
  scanQuoted,
} from "./scanner.js";
import type { CodeToken, SyntaxTokenType } from "./types.js";

export function tokenizeDiff(code: string): CodeToken[] {
  const out = createEmitter(code);
  const n = code.length;
  let i = 0;

  while (i < n) {
    const { lineEnd, nextLine } = scanLineBounds(code, i);
    const first = i < lineEnd ? code.charCodeAt(i) : 0;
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

    out.emit(type, i, lineEnd);
    if (nextLine > lineEnd) {
      out.emit("plain", lineEnd, nextLine);
    }
    i = nextLine;
  }

  return out.finish();
}

export function tokenizeJson(code: string): CodeToken[] {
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
      out.emit(
        word === "true" || word === "false" || word === "null" ? "keyword" : "plain",
        i,
        end,
      );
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

export function tokenizeYaml(code: string): CodeToken[] {
  const out = createEmitter(code);
  const n = code.length;
  let i = 0;

  while (i < n) {
    const { lineEnd, nextLine } = scanLineBounds(code, i);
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

    if (nextLine > lineEnd) {
      out.emit("plain", lineEnd, nextLine);
    }
    i = nextLine;
  }

  return out.finish();
}

export function tokenizeMarkdown(code: string): CodeToken[] {
  const out = createEmitter(code);
  const n = code.length;
  let i = 0;

  while (i < n) {
    const { lineEnd, nextLine } = scanLineBounds(code, i);
    let pos = i;

    if (code.startsWith("```", pos) || code.startsWith("~~~", pos)) {
      out.emit("comment", pos, lineEnd);
      pos = lineEnd;
    } else if (pos < lineEnd && code.charCodeAt(pos) === 35) {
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

    if (nextLine > lineEnd) {
      out.emit("plain", lineEnd, nextLine);
    }
    i = nextLine;
  }

  return out.finish();
}
