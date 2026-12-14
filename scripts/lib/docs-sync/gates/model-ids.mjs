// @ts-check
import { matchesAnyGlob } from "../glob.mjs";
import { collectIgnores } from "../ignores.mjs";

/** @typedef {import("../index.d.mts").DocsFinding} DocsFinding */
/** @typedef {import("../index.d.mts").KnownModelsRegistry} KnownModelsRegistry */
/** @typedef {import("../index.d.mts").KnownModelLike} KnownModelLike */

/**
 * Finds model-ID-shaped strings on one line. Overlapping hits at the same index keep the longest
 * match; trailing `.`/`-` (sentence punctuation) is trimmed defensively.
 * @param {string} line
 * @param {readonly RegExp[]} patterns Known Model patterns (cloned with the `g` flag).
 * @returns {{ index: number; id: string }[]} Hits sorted by 0-based index.
 */
export function scanModelIds(line, patterns) {
  /** @type {Map<number, string>} */ const hits = new Map();
  for (const p of patterns) {
    const re = new RegExp(p.source, p.flags.includes("g") ? p.flags : `${p.flags}g`);
    for (const m of line.matchAll(re)) {
      const id = m[0].replace(/[.-]+$/, "");
      if (id === "") continue;
      const index = m.index ?? 0;
      const prev = hits.get(index);
      if (!prev || prev.length < id.length) hits.set(index, id);
    }
  }
  return [...hits].sort((a, b) => a[0] - b[0]).map(([index, id]) => ({ index, id }));
}

/**
 * A current Known Model ID of the same provider family as `id`.
 * @param {string} id
 * @param {KnownModelsRegistry} registry
 * @returns {string}
 */
function suggest(id, registry) {
  const current = registry.list().filter((k) => k.lifecycle === "current");
  const bare = id.replace(/^[\w-]+\//, "");
  /** @type {KnownModelLike | undefined} */ let pick;
  if (/^(?:gpt-|o\d)/.test(bare)) {
    const family = /(?:mini|nano|luna|flash)/.test(bare) ? "luna" : "sol";
    pick = current.find((k) => k.provider === "openai" && k.family === family);
  } else if (bare.startsWith("claude-")) {
    const family = ["opus", "sonnet", "haiku", "fable", "mythos"].find((f) => bare.includes(f)) ?? "sonnet";
    pick = current.find((k) => k.provider === "anthropic" && k.family === family);
  } else {
    const prefix = /^[a-z]+/.exec(bare)?.[0];
    pick = current.find((k) => k.provider === "opencode-go" && prefix !== undefined && k.id.startsWith(prefix));
  }
  return pick?.id ?? current[0]?.id ?? "a current ID";
}

/** @param {string} s */
const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/**
 * 0-based `[start, end)` line range of one provider's block in the Known Models table: either a
 * `const OPENCODE_GO … = {` declaration or an `"opencode-go": {` key, closed by the first `}` at the
 * same indentation. `undefined` when no block matches (an ID can sit under several providers, so a
 * whole-table search could point at the wrong one).
 * @param {readonly string[]} lines
 * @param {string} provider
 * @returns {[number, number] | undefined}
 */
function providerBlock(lines, provider) {
  const constName = provider.toUpperCase().replace(/-/g, "_");
  const starts = [
    new RegExp(`^(\\s*)(?:export\\s+)?const\\s+${escapeRe(constName)}\\b[^=]*=\\s*\\{`),
    new RegExp(`^(\\s*)(?:"${escapeRe(provider)}"|'${escapeRe(provider)}'|${escapeRe(provider)})\\s*:\\s*\\{`),
  ];
  for (const re of starts) {
    const start = lines.findIndex((l) => re.test(l));
    if (start < 0) continue;
    const indent = re.exec(/** @type {string} */ (lines[start]))?.[1] ?? "";
    const close = new RegExp(`^${indent}\\}`);
    const end = lines.findIndex((l, i) => i > start && close.test(l));
    return [start, end < 0 ? lines.length : end + 1];
  }
  return undefined;
}

/**
 * Docs Drift Gate `model-ids`: flags deprecated, retired and unknown model IDs in the Docs Corpus
 * (scan patterns come only from the injected Known Models registry), and Known Models entries that
 * are still `deprecated` after their `retiresOn` date (`KNOWN_MODELS_STALE`).
 * @type {import("../index.d.mts").Gate}
 */
export const modelIdsGate = {
  id: "model-ids",
  defaultOn: true,
  async run(ctx) {
    const { exclude, tablePath } = ctx.config.modelIds;
    const registry = await ctx.config.modelIds.registry(ctx);
    /** @type {DocsFinding[]} */ const findings = [];

    for (const doc of await ctx.corpus()) {
      if (matchesAnyGlob(doc.path, exclude)) continue;
      const { ignored, findings: ignoreFindings } = collectIgnores(doc, "model-ids");
      findings.push(...ignoreFindings);
      const lines = doc.text.split(/\r?\n/);
      for (let i = 0; i < lines.length; i++) {
        const line = i + 1;
        if (ignored.has(line)) continue;
        for (const { index, id } of scanModelIds(lines[i] ?? "", registry.patterns)) {
          const finding = classify(id, registry, tablePath);
          if (finding) findings.push({ gate: "model-ids", severity: "error", file: doc.path, line, column: index + 1, subject: id, ...finding });
        }
      }
    }

    const today = ctx.now.toISOString().slice(0, 10);
    const tableLines = ctx.fs.exists(tablePath) ? ctx.fs.read(tablePath).split(/\r?\n/) : [];
    for (const k of registry.list()) {
      if (k.lifecycle !== "deprecated" || !k.retiresOn || k.retiresOn > today) continue;
      const re = new RegExp(`^\\s*(?:"${escapeRe(k.id)}"|'${escapeRe(k.id)}')\\s*:\\s*\\{`);
      const block = providerBlock(tableLines, k.provider);
      const [start, end] = block ?? [0, 0];
      const idx = block ? tableLines.slice(start, end).findIndex((l) => re.test(l)) : -1;
      const entry = `KNOWN_MODELS.${k.provider}["${k.id}"]`;
      findings.push({
        gate: "model-ids",
        severity: ctx.live === true ? "error" : "warning",
        code: "KNOWN_MODELS_STALE",
        file: tablePath,
        ...(idx >= 0 ? { line: start + idx + 1 } : {}),
        message: `${entry} is still "deprecated" but its retiresOn date ${k.retiresOn} has passed.`,
        fix: `set lifecycle: "retired" for ${entry} (provider ${k.provider}) in ${tablePath} (keep replacement \`${k.replacement}\`) and update docs that still mention it.`,
        subject: `${k.provider}/${k.id}`,
      });
    }
    return findings;
  },
};

/**
 * @param {string} id
 * @param {KnownModelsRegistry} registry
 * @param {string} tablePath
 * @returns {Pick<DocsFinding, "code" | "message" | "fix"> | undefined} undefined when `id` is current.
 */
function classify(id, registry, tablePath) {
  const known = registry.find(id);
  if (known.length === 0) {
    return {
      code: "MODEL_UNKNOWN",
      message: `\`${id}\` looks like a model ID but is not in KNOWN_MODELS.`,
      fix: `add it to KNOWN_MODELS in ${tablePath} (with its lifecycle) or use \`${suggest(id, registry)}\`.`,
    };
  }
  if (known.some((x) => x.lifecycle === "current")) return undefined;
  const k = known.find((x) => x.lifecycle === "deprecated") ?? /** @type {KnownModelLike} */ (known[0]);
  return {
    code: k.lifecycle === "deprecated" ? "MODEL_DEPRECATED" : "MODEL_RETIRED",
    message: `\`${id}\` is a ${k.lifecycle} ${k.provider} model in KNOWN_MODELS.`,
    fix: `replace with \`${k.replacement ?? suggest(id, registry)}\` (${tablePath} lists current IDs).`,
  };
}
