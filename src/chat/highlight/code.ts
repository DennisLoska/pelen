import { scanJsxTagBody, tryScanJsxTagStart, type JsxState } from "./jsx.js";
import {
  createEmitter,
  isDigit,
  isIdentContinue,
  isIdentStart,
  isOperatorChar,
  isPascalCase,
  isPunctuationChar,
  isWhitespace,
  scanLineEnd,
  scanNumber,
  scanQuoted,
  scanTripleQuoted,
} from "./scanner.js";
import type { CodeToken, LangProfile, SyntaxTokenType } from "./types.js";

export function tokenizeGeneric(code: string, profile: LangProfile): CodeToken[] {
  const out = createEmitter(code);
  const n = code.length;
  const allowDollar = profile.allowDollarIdent === true;
  let i = 0;
  const jsx: JsxState = {
    inTag: false,
    braceDepth: 0,
    resumeAtBraceDepth: [],
    prevNonWsCode: 0,
    prevTokenType: null,
  };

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

    if (jsx.inTag) {
      i = scanJsxTagBody(code, i, out, jsx);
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
      jsx.prevNonWsCode = c;
      jsx.prevTokenType = "string";
      continue;
    }

    // Double-quoted strings
    if (c === 34) {
      const end = scanQuoted(code, i, 34, false);
      out.emit("string", i, end);
      i = end;
      jsx.prevNonWsCode = 34;
      jsx.prevTokenType = "string";
      continue;
    }

    // Single-quoted strings & Rust lifetimes
    if (c === 39) {
      if (profile.rustLifetimes) {
        if (i + 1 < n && code.charCodeAt(i + 1) === 92) {
          const end = scanQuoted(code, i, 39, false);
          out.emit("string", i, end);
          i = end;
          jsx.prevNonWsCode = 39;
          jsx.prevTokenType = "string";
          continue;
        }
        if (i + 2 < n && code.charCodeAt(i + 2) === 39) {
          out.emit("string", i, i + 3);
          i += 3;
          jsx.prevNonWsCode = 39;
          jsx.prevTokenType = "string";
          continue;
        }
        if (i + 1 < n && isIdentStart(code.charCodeAt(i + 1), false)) {
          let end = i + 2;
          while (end < n && isIdentContinue(code.charCodeAt(end), false)) {
            end += 1;
          }
          out.emit("type", i, end);
          i = end;
          jsx.prevNonWsCode = code.charCodeAt(end - 1);
          jsx.prevTokenType = "type";
          continue;
        }
      } else if (profile.singleQuoteString) {
        const end = scanQuoted(code, i, 39, false);
        out.emit("string", i, end);
        i = end;
        jsx.prevNonWsCode = 39;
        jsx.prevTokenType = "string";
        continue;
      }
    }

    // Backtick template / raw strings
    if (profile.backtickString && c === 96) {
      const end = scanQuoted(code, i, 96, true, profile.backtickSupportsEscape ?? true);
      out.emit("string", i, end);
      i = end;
      jsx.prevNonWsCode = 96;
      jsx.prevTokenType = "string";
      continue;
    }

    // JSX opening / closing tags
    if (profile.jsx && c === 60) {
      const nextPos = tryScanJsxTagStart(code, i, out, jsx);
      if (nextPos !== -1) {
        i = nextPos;
        continue;
      }
    }

    // Numbers
    if (isDigit(c)) {
      const end = scanNumber(code, i);
      out.emit("number", i, end);
      i = end;
      jsx.prevNonWsCode = 48;
      jsx.prevTokenType = "number";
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
      jsx.prevNonWsCode = code.charCodeAt(end - 1);
      jsx.prevTokenType = tokenType;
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
      jsx.prevNonWsCode = code.charCodeAt(end - 1);
      jsx.prevTokenType = "operator";
      continue;
    }

    // Punctuation
    if (isPunctuationChar(c)) {
      out.emit("punctuation", i, i + 1);
      if (profile.jsx && jsx.resumeAtBraceDepth.length > 0) {
        if (c === 123) {
          jsx.braceDepth += 1;
        } else if (c === 125) {
          jsx.braceDepth -= 1;
          if (jsx.braceDepth === jsx.resumeAtBraceDepth[jsx.resumeAtBraceDepth.length - 1]) {
            jsx.resumeAtBraceDepth.pop();
            jsx.inTag = true;
          }
        }
      }
      i += 1;
      jsx.prevNonWsCode = c;
      jsx.prevTokenType = "punctuation";
      continue;
    }

    out.emit("plain", i, i + 1);
    i += 1;
    jsx.prevNonWsCode = c;
    jsx.prevTokenType = "plain";
  }

  return out.finish();
}
