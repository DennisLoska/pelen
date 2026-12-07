import "vitest";
import type { NoViolationsMatcherResult } from "vitest-axe/dist/matchers.js";

// vitest-axe@0.1 augments the legacy global `Vi` namespace; register the matcher
// on the `vitest` module interfaces used by Vitest 5.
declare module "vitest" {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any, @typescript-eslint/no-unused-vars -- must match Vitest's own `Assertion<T = any>` declaration.
  interface Assertion<T = any> {
    toHaveNoViolations(): NoViolationsMatcherResult;
  }
  interface AsymmetricMatchersContaining {
    toHaveNoViolations(): NoViolationsMatcherResult;
  }
}
