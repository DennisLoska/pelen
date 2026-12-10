// @ts-check
import { DocsConfigError } from "./errors.mjs";

/**
 * Public API model over the built `dist` types (implemented in T6).
 * @type {(ctx: import("./index.d.mts").DocsSyncContext) => import("./index.d.mts").ApiModel}
 */
export function createApiModel() {
  return {
    async exports() {
      throw new DocsConfigError("api-model exports() is implemented in T6");
    },
    async unionLiterals() {
      throw new DocsConfigError("api-model unionLiterals() is implemented in T6");
    },
  };
}

/**
 * Shared TypeScript Program for the snippets and api-model gates (implemented in T3).
 * @type {(ctx: import("./index.d.mts").DocsSyncContext) => Promise<import("./index.d.mts").DocsProgram>}
 */
export async function getDocsProgram() {
  throw new DocsConfigError("getDocsProgram is implemented in T3");
}
