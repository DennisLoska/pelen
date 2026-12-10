import { cases } from "./conformance.ts";

for (const testCase of cases) {
  Deno.test({
    name: `@pelen/kit/testing on Deno: ${testCase.name}`,
    // fail.hang() and attempt deadlines leave abort listeners/timers that settle after the case resolves.
    sanitizeOps: false,
    sanitizeResources: false,
    fn: () => testCase.run(),
  });
}
