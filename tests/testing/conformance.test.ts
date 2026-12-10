import { describe, it } from "vitest";

import { cases } from "../runtimes/conformance.js";

describe("@pelen/kit/testing runtime conformance (Node, built dist)", () => {
  for (const testCase of cases) {
    it(testCase.name, () => testCase.run());
  }
});
