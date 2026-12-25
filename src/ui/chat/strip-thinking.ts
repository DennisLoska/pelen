import { FENCE_RE, isClosingFence } from "./markdown-blocks.js";

const TAG_HINT_RE = /<\/?think(?:ing)?\b/i;
const TAG_RE = /<(\/?)(think(?:ing)?)\s*>/iy;
const THINK_CLOSER_RE = /<\/think\s*>/gi;
const THINKING_CLOSER_RE = /<\/thinking\s*>/gi;
const NON_SPACE_RE = /\S/;
const LONGEST_OPENER = "<thinking>";

/** Whether `tail` is an opening tag that is still being streamed, such as `<thi`. */
function isPartialOpener(tail: string): boolean {
  return (
    tail.length >= 2 &&
    tail.length < LONGEST_OPENER.length &&
    LONGEST_OPENER.startsWith(tail.toLowerCase())
  );
}

function lineEnd(src: string, from: number): number {
  const end = src.indexOf("\n", from);
  return end === -1 ? src.length : end;
}

function backtickRun(src: string, start: number): number {
  let end = start;
  while (src.charAt(end) === "`") end += 1;
  return end - start;
}

/** End of the fenced block whose marker starts at `start`, or -1 when no fence opens there. */
function fencedBlockEnd(src: string, start: number): number {
  let end = lineEnd(src, start);
  const fence = FENCE_RE.exec(src.slice(start, end));
  if (!fence) return -1;
  const marker = fence[1] ?? fence[3] ?? "```";
  while (end < src.length) {
    const next = end + 1;
    end = lineEnd(src, next);
    if (isClosingFence(src.slice(next, end), marker)) return end;
  }
  return src.length;
}

/** Finds same-line code span ends; indexing each line once keeps unmatched backticks linear. */
function createCodeSpanFinder(src: string): (start: number) => number {
  const lastRunByLength = new Map<number, number>();
  let indexedTo = 0;
  return (start) => {
    if (start >= indexedTo) {
      lastRunByLength.clear();
      indexedTo = lineEnd(src, start);
      for (let j = start; j < indexedTo; ) {
        const run = backtickRun(src, j);
        if (run > 0) lastRunByLength.set(run, j);
        j += Math.max(1, run);
      }
    }
    const length = backtickRun(src, start);
    const contentStart = start + length;
    if ((lastRunByLength.get(length) ?? -1) <= start) return contentStart;
    for (let j = contentStart; j < indexedTo; ) {
      const run = backtickRun(src, j);
      if (run === length) return j + run;
      j += Math.max(1, run);
    }
    return contentStart;
  };
}

/** Finds the end of the first matching closer; a failed search is remembered per tag name. */
function createCloserFinder(src: string): (name: string, from: number) => number {
  const missing = new Set<string>();
  return (name, from) => {
    if (missing.has(name)) return -1;
    const re = name === "thinking" ? THINKING_CLOSER_RE : THINK_CLOSER_RE;
    re.lastIndex = from;
    if (re.exec(src)) return re.lastIndex;
    missing.add(name);
    return -1;
  };
}

/**
 * Removes `<think>` and `<thinking>` reasoning from Markdown source in linear time.
 * Fenced code and same-line code spans stay verbatim. An unclosed opener hides the rest of the
 * text only when nothing visible precedes it.
 */
export function stripThinking(input: string): string {
  if (!TAG_HINT_RE.test(input) && !isPartialOpener(input.trimStart())) return input;

  const src = input.replace(/\r\n?/g, "\n");
  const codeSpanEnd = createCodeSpanFinder(src);
  const closerEnd = createCloserFinder(src);
  let out = "";
  let copied = 0;
  let i = 0;
  let visible = false;
  // Whether the current output line is blank so far: only then can a fence open.
  let lineBlank = true;

  const drop = (end: number): void => {
    out += src.slice(copied, i);
    copied = end;
    i = end;
  };

  while (i < src.length) {
    const ch = src.charAt(i);
    if (ch === "\n") {
      lineBlank = true;
      i += 1;
      continue;
    }
    if (lineBlank && (ch === "`" || ch === "~")) {
      const end = fencedBlockEnd(src, i);
      if (end !== -1) {
        visible = true;
        i = end;
        continue;
      }
    }
    if (ch === "<") {
      TAG_RE.lastIndex = i;
      const tag = TAG_RE.exec(src);
      if (tag) {
        const afterTag = i + tag[0].length;
        if (tag[1] === "/") {
          drop(afterTag);
          continue;
        }
        const end = closerEnd((tag[2] ?? "").toLowerCase(), afterTag);
        if (end === -1 && !visible) return out + src.slice(copied, i);
        drop(end === -1 ? afterTag : end);
        continue;
      }
      if (!visible && src.length - i < LONGEST_OPENER.length && isPartialOpener(src.slice(i))) {
        return out + src.slice(copied, i);
      }
    }
    if (NON_SPACE_RE.test(ch)) {
      visible = true;
      lineBlank = false;
    }
    const next = src.charAt(i + 1);
    if (ch === "`") {
      i = codeSpanEnd(i);
    } else if (ch === "\\" && (next === "`" || next === "\\")) {
      i += 2;
    } else {
      i += 1;
    }
  }
  return out + src.slice(copied);
}
