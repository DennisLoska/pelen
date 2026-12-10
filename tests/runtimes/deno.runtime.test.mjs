import { cases } from "./conformance.ts";

for (const testCase of cases) {
  Deno.test({
    name: `@pelen/kit/testing on Deno: ${testCase.name}`,
    fn: () => testCase.run(),
  });
}
