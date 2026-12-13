/**
 * `evalFeature`: the evaluation Pelen Feature (`{basePath}/eval/*`).
 *
 * @module
 */
import type { EvalEngine } from "../../eval/server/engine.js";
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
 * Options for {@link evalFeature}.
 *
 * @example
 * ```ts
 * import { createEvalEngine } from "@pelen/kit/eval/server";
 * import type { EvalFeatureOptions } from "@pelen/kit/server";
 *
 * const options: EvalFeatureOptions = { engine: createEvalEngine(), maxBodyBytes: 4_194_304 };
 * ```
 */
export interface EvalFeatureOptions {
  /** The Eval Engine (from `createEvalEngine` in `@pelen/kit/eval/server`) serving every eval route. */
  engine: EvalEngine;
  /**
   * Declared and streamed request body cap for eval POST/PUT bodies, in bytes (a positive integer);
   * larger bodies get 413.
   * @default 2_097_152
   */
  maxBodyBytes?: number;
}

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
 * @param options - The Eval Engine and body cap.
 * @returns A Pelen Feature for `createPelenServer({ eval })`.
 * @remarks Throws a `TypeError` if `engine` is null or not an object, or if
 * `maxBodyBytes` is not a positive safe integer.
 *
 * @example
 * ```ts
 * import { createEvalEngine } from "@pelen/kit/eval/server";
 * import { createPelenServer, evalFeature } from "@pelen/kit/server";
 *
 * export const server = createPelenServer({ eval: evalFeature({ engine: createEvalEngine() }) });
 * ```
 */
export function evalFeature<Ctx = undefined>(options: EvalFeatureOptions): PelenFeature<"eval", Ctx> {
  const engine = (options as Partial<EvalFeatureOptions> | undefined)?.engine;
  if (typeof engine !== "object" || engine === null) {
    throw new TypeError("evalFeature({ engine }) requires an Eval Engine created by createEvalEngine().");
  }
  const maxBodyBytes = options.maxBodyBytes ?? DEFAULT_EVAL_MAX_BODY_BYTES;
  if (typeof maxBodyBytes !== "number" || !Number.isSafeInteger(maxBodyBytes) || maxBodyBytes <= 0) {
    throw new TypeError("evalFeature: maxBodyBytes must be a positive integer.");
  }

  const feature: InternalFeature = {
    name: "eval",
    [MOUNT]: (env) => {
      // No inner `authorize`: the Pelen Server has already authorized every request it dispatches.
      const handler = createEvalHandler({
        engine,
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
