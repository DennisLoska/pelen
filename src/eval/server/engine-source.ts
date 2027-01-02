// Kept apart from workspaces.ts so that `@pelen/kit/server` does not load the Eval Engine and its dependencies.
import type { EvalEngine } from "./engine.js";
import type { EvalWorkspaces } from "./workspaces.js";

/**
 * Where an eval surface finds the Eval Engine of a request: one shared `engine`, or the `workspaces` of its
 * principals. Exactly one is required.
 *
 * @typeParam Ctx - Principal type resolved by the host.
 */
export type EvalEngineSource<Ctx = undefined> =
  | {
      /** One Eval Engine shared by every principal. */
      engine: EvalEngine;
      /**
       * Not used with `engine`.
       * @default undefined
       */
      workspaces?: undefined;
    }
  | {
      /**
       * Not used with `workspaces`.
       * @default undefined
       */
      engine?: undefined;
      /** Eval Workspaces that keep the data of each principal apart. */
      workspaces: EvalWorkspaces<Ctx>;
    };

/** Checks that `source` has exactly one of `engine` and `workspaces`, and returns the lookup for a principal. */
export function evalEngineLookup<Ctx>(source: EvalEngineSource<Ctx>, caller: string): (ctx: Ctx) => EvalEngine {
  const { engine, workspaces } = (source ?? {}) as Partial<Record<"engine" | "workspaces", unknown>>;
  if (engine !== undefined && workspaces === undefined && typeof engine === "object" && engine !== null) {
    return () => engine as EvalEngine;
  }
  if (engine === undefined && typeof (workspaces as EvalWorkspaces<Ctx> | null | undefined)?.for === "function") {
    return (ctx) => (workspaces as EvalWorkspaces<Ctx>).for(ctx);
  }
  throw new TypeError(
    `${caller} requires either an engine from createEvalEngine() or workspaces from createEvalWorkspaces().`,
  );
}
