// @ts-check
import { scanFences } from "./fences.mjs";

const HTML_IGNORE = /<!--\s*docs-check-ignore\s+([\w-]+)\s*(?::\s*(.*?))?\s*-->/;
const CODE_IGNORE = /^\s*(?:\/\/|#)\s*docs-check-ignore\s+([\w-]+)\s*(?::\s*(.*?))?\s*$/;

/**
 * 1-based lines that `gate` must skip in `doc`, plus IGNORE_WITHOUT_REASON findings.
 * - `<!-- docs-check-ignore <gate>: <reason> -->` ignores the next block: the next fence through
 *   its closing line, or the next run of contiguous non-blank lines.
 * - `// docs-check-ignore <gate>: <reason>` (or `#`) ignores the next non-blank line only.
 * The marker line itself is always ignored for that gate; a marker without a reason is not applied.
 * @param {Pick<import("./index.d.mts").CorpusDocument, "path" | "kind" | "text">} doc
 * @param {import("./index.d.mts").GateId} gate
 * @returns {{ ignored: ReadonlySet<number>; findings: import("./index.d.mts").DocsFinding[] }}
 */
export function collectIgnores(doc, gate) {
  const lines = doc.text.split(/\r?\n/);
  /** @type {Set<number>} */ const ignored = new Set();
  /** @type {import("./index.d.mts").DocsFinding[]} */ const findings = [];
  /** @type {Map<number, number> | undefined} */ let fenceEnds;
  const fenceEndAt = (/** @type {number} */ lineNo) => {
    fenceEnds ??= new Map(scanFences(doc.text).map((b) => [b.fenceLine, b.endLine]));
    return fenceEnds.get(lineNo);
  };
  const blank = (/** @type {number} */ idx) => (lines[idx] ?? "").trim() === "";
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i] ?? "";
    const html = HTML_IGNORE.exec(line);
    const code = html ? null : CODE_IGNORE.exec(line);
    const m = html ?? code;
    if (!m || m[1] !== gate) continue;
    const lineNo = i + 1;
    ignored.add(lineNo);
    if (!m[2]?.trim()) {
      findings.push({
        gate,
        severity: "error",
        code: "IGNORE_WITHOUT_REASON",
        file: doc.path,
        line: lineNo,
        message: `docs-check-ignore ${gate} has no reason.`,
        fix: `write the reason after a colon: docs-check-ignore ${gate}: <why this occurrence is intentional>`,
      });
      continue;
    }
    let j = i + 1;
    while (j < lines.length && blank(j)) j++;
    if (j >= lines.length) continue;
    if (code) {
      ignored.add(j + 1);
      continue;
    }
    const fenceEnd = fenceEndAt(j + 1);
    if (fenceEnd !== undefined) {
      for (let l = j + 1; l <= fenceEnd; l++) ignored.add(l);
      continue;
    }
    for (; j < lines.length && !blank(j); j++) ignored.add(j + 1);
  }
  return { ignored, findings };
}
