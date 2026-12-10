// @ts-check
import { URL } from "node:url";
import { DocsConfigError } from "../errors.mjs";
import { GENERATED_FAILED_FIX, firstDifference, getGeneratedArtifacts, trunc } from "./generated.mjs";

/** @typedef {import("../index.d.mts").DocsFinding} DocsFinding */
/** @typedef {import("../index.d.mts").DocsSyncContext} DocsSyncContext */

const STALE_FIX = "pelen.dev is behind main: re-run the Pages workflow (workflow_dispatch); see `.agents/skills/pelen-site-deploy`.";
const UNREACHABLE_FIX = "retry later; if pelen.dev stays unreachable, check the Cloudflare Pages project (see .agents/skills/pelen-site-deploy).";

const FETCH_TIMEOUT_MS = 30_000;

/**
 * Fetches one live file with a cache-busting query and a 30 s timeout.
 * @param {DocsSyncContext} ctx
 * @param {NonNullable<DocsSyncContext["fetch"]>} fetcher
 * @param {URL} url
 * @param {1 | 2} attempt
 * @returns {Promise<{ body: string } | { error: string; gone?: true }>} `gone` for HTTP 404/410.
 */
async function fetchLive(ctx, fetcher, url, attempt) {
  url.searchParams.set("docs-drift", `${ctx.now.getTime()}-${attempt}`);
  try {
    const res = await fetcher(url.href, { headers: { "cache-control": "no-cache" }, signal: globalThis.AbortSignal.timeout(FETCH_TIMEOUT_MS) });
    if (res.status === 404 || res.status === 410) return { error: `HTTP ${res.status}`, gone: true };
    if (!res.ok) return { error: `HTTP ${res.status}` };
    return { body: await res.text() };
  } catch (error) {
    return { error: error instanceof Error ? error.message : String(error) };
  }
}

/**
 * Docs Drift Gate `site-live` (opt-in via `--live`): the published pelen.dev artifacts must match
 * what main generates. Two cache-busted fetches `retryDelayMs` apart must both differ before it
 * reports `SITE_STALE` (as does HTTP 404/410 on both fetches); network failures, timeouts and other
 * HTTP errors are `SITE_UNREACHABLE` warnings. A throwing generator is one `GENERATED_FAILED` error.
 * @type {import("../index.d.mts").Gate}
 */
export const siteLiveGate = {
  id: "site-live",
  defaultOn: false,
  async run(ctx) {
    const cfg = ctx.config.siteLive;
    const gen = ctx.config.generators.find((g) => g.id === cfg.generator && g.kind === "deterministic");
    if (!gen || gen.kind !== "deterministic") {
      throw new DocsConfigError(`site-live: no deterministic generator "${cfg.generator}" in config.generators`);
    }
    const fetcher = ctx.fetch;
    if (!fetcher) throw new DocsConfigError("site-live: no fetch available");
    /** @type {ReadonlyMap<string, string>} */ let artifacts;
    try {
      artifacts = await getGeneratedArtifacts(ctx, gen);
    } catch (error) {
      return [
        {
          gate: "site-live",
          severity: "error",
          code: "GENERATED_FAILED",
          file: gen.outDir,
          subject: gen.id,
          message: `${gen.id}: generator threw: ${trunc(error instanceof Error ? error.message : String(error), 500)}`,
          fix: GENERATED_FAILED_FIX,
        },
      ];
    }

    /** @type {DocsFinding[]} */ const findings = [];
    for (const file of cfg.files) {
      const expected = artifacts.get(file);
      if (expected === undefined) {
        throw new DocsConfigError(`site-live: generator "${gen.id}" does not produce ${file}`);
      }
      const url = new URL(file, cfg.baseUrl);
      const where = `${url.origin}${url.pathname}`;
      /** @param {string} error */
      const unreachable = (error) =>
        findings.push({
          gate: "site-live",
          severity: "warning",
          code: "SITE_UNREACHABLE",
          file: `${gen.outDir}/${file}`,
          message: `Could not fetch ${where}: ${error}.`,
          fix: UNREACHABLE_FIX,
        });

      let res = await fetchLive(ctx, fetcher, url, 1);
      if ("error" in res && !res.gone) {
        unreachable(res.error);
        continue;
      }
      if ("body" in res && res.body === expected) continue;
      const firstGone = "error" in res;
      await ctx.sleep(cfg.retryDelayMs);
      res = await fetchLive(ctx, fetcher, url, 2);
      if ("error" in res) {
        if (!res.gone) {
          unreachable(res.error);
          continue;
        }
        findings.push({
          gate: "site-live",
          severity: "error",
          code: "SITE_STALE",
          file: `${gen.outDir}/${file}`,
          subject: file,
          message: `${where} returned ${res.error} ${firstGone ? "on two fetches" : "on retry"}, but main generates it.`,
          fix: STALE_FIX,
        });
        continue;
      }
      if (res.body === expected) continue;
      const d = firstDifference(new Map([[file, res.body]]), new Map([[file, expected]]));
      if (!d) continue;
      findings.push({
        gate: "site-live",
        severity: "error",
        code: "SITE_STALE",
        file: `${gen.outDir}/${file}`,
        line: d.line,
        subject: file,
        message: `${where} differs from main at line ${d.line} (live: ${JSON.stringify(trunc(d.a))}, main: ${JSON.stringify(trunc(d.b))}).`,
        fix: STALE_FIX,
      });
    }
    return findings;
  },
};
