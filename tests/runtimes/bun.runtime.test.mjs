import { describe, test } from "bun:test";

import { cases } from "./conformance.ts";

describe("@pelen/kit/testing on Bun", () => {
  for (const testCase of cases) {
    test(testCase.name, () => testCase.run());
  }
});
