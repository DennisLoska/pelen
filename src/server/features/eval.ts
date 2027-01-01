/**
 * `evalFeature`: the evaluation Pelen Feature (`{basePath}/eval/*`).
 *
 * @module
 */
import { evalEngineLookup, type EvalEngineSource } from "../../eval/server/engine-source.js";
import { createEvalHandler } from "../../eval/server/http.js";
import { JSON_ONLY, MOUNT, type InternalFeature } from "../internal.js";
import type { PelenFeature } from "../types.js";

const DEFAULT_EVAL_MAX_BODY_BYTES = 2_097_152;
const JSONL_TYPES: readonly string[] = Object.freeze([
  "application/json",
  "application/x-ndjson",
  "application/jsonl",
  "text/plain",
]);
const CANCEL_RE = /^runs\/[^/]+\/cancel$/;
const IMPORT_RE = /^datasets\/[^/]+\/import\.jsonl$/;

/**
 * Eval bodies require JSON except for two POST routes. Run cancellation skips the content-type
 * check and JSONL import also accepts NDJSON, JSONL and plain text.
 */
function evalContentTypes(method: string, rest: string): readonly string[] | undefined {
  if (method !== "POST") return JSON_ONLY;
  if (CANCEL_RE.test(rest)) return undefined;
  if (IMPORT_RE.test(rest)) return JSONL_TYPES;
  return JSON_ONLY;
}

/**
 * Options for {@link evalFeature}: one shared `engine` (from `createEvalEngine`), or `workspaces` (from
 * `createEvalWorkspaces`) that give each principal their own data. Both come from `@pelen/kit/eval/server`.
 *
 * @typeParam Ctx - The principal type resolved by the Pelen Server's `authorize`.
 *
 * @example
 * ```ts
 * import { createEvalEngine } from "@pelen/kit/eval/server";
 * import type { EvalFeatureOptions } from "@pelen/kit/server";
 *
 * const options: EvalFeatureOptions = { engine: createEvalEngine(), maxBodyBytes: 4_194_304 };
 * ```
 */
export type EvalFeatureOptions<Ctx = undefined> = EvalEngineSource<Ctx> & {
  /**
   * Declared and streamed request body cap for eval POST/PUT bodies, in bytes (a positive integer);
   * larger bodies get 413.
   * @default 2_097_152
   */
  maxBodyBytes?: number;
};

/**
 * Creates the evaluation Pelen Feature for the `eval` slot of `createPelenServer`. It mounts
 * `GET`/`POST`/`PUT`/`DELETE {basePath}/eval/*`, sub-routed by the eval HTTP handler (datasets,
 * cases, runs, run SSE streams with the server's `heartbeatMs`, scorers, …). POST/PUT bodies must be
 * JSON, except `POST /eval/runs/:id/cancel` (not checked) and `POST /eval/datasets/:id/import.jsonl`
 * (JSON, NDJSON, JSONL or plain text). Engine errors are sanitized and reported to the server
 * `onError` with `feature: "eval"`.
 *
 * A Custom Route may shadow part of the wildcard, e.g. `chatRoute({ path: "/eval/copilot", … })`.
 *
 * **Ids with separators:** the Pelen Server rejects encoded `/` and `\` inside path segments, so an
 * eval id containing `/` or `\` (for example a scorer id like `judge/v1`) is unreachable under
 * `/eval/*` and answers 404. Use ids without separators (`judge-v1`).
 *
 * @typeParam Ctx - The principal type resolved by the Pelen Server's `authorize`.
 * @param options - The Eval Engine or Eval Workspaces, and the body cap.
 * @returns A Pelen Feature for `createPelenServer({ eval })`.
 * @remarks With `workspaces`, the principal from `authorize` selects the workspace of each request. Throws a
 * `TypeError` unless exactly one of `engine` and `workspaces` is given, or if `maxBodyBytes` is not a positive
 * safe integer.
 *
 * @example
 * ```ts
 * import { createEvalEngine } from "@pelen/kit/eval/server";
 * import { createPelenServer, evalFeature } from "@pelen/kit/server";
 *
 * export const server = createPelenServer({ eval: evalFeature({ engine: createEvalEngine() }) });
 * ```
 */
export function evalFeature<Ctx = undefined>(options: EvalFeatureOptions<Ctx>): PelenFeature<"eval", Ctx> {
  const engineFor = evalEngineLookup<Ctx>(options, "evalFeature()");
  const maxBodyBytes = options.maxBodyBytes ?? DEFAULT_EVAL_MAX_BODY_BYTES;
  if (typeof maxBodyBytes !== "number" || !Number.isSafeInteger(maxBodyBytes) || maxBodyBytes <= 0) {
    throw new TypeError("evalFeature: maxBodyBytes must be a positive integer.");
  }

  const feature: InternalFeature = {
    name: "eval",
    [MOUNT]: (env) => {
      // No inner `authorize`: the Pelen Server has already authorized every request it dispatches.
      const handler = createEvalHandler({
        engine: (req) => engineFor(env.ctxOf(req) as Ctx),
        basePath: `${env.basePath}/eval`,
        maxBodyBytes,
        heartbeatMs: env.heartbeatMs,
        onError: (err) => env.report(err, { feature: "eval" }),
      });
      return {
        routes: [
          {
            feature: "eval",
            methods: ["GET", "POST", "PUT", "DELETE"],
            pattern: "/eval/*",
            contentTypes: (method, params) => evalContentTypes(method, params["*"] ?? ""),
            maxBodyBytes,
            handler: (req) => handler(req),
          },
        ],
        features: ["eval"],
      };
    },
  };
  return feature as unknown as PelenFeature<"eval", Ctx>;
}
