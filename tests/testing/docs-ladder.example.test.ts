// docs:start
import { test } from "vitest"; // or bun:test, Jest, Deno.test
import { createTestRouter, expectRoutes, fail, reply, scriptedProvider } from "../../src/testing/index.js";

const ask = { messages: [{ role: "user" as const, content: "hi" }] };

test("falls down the ladder, then recovers when the cooldown expires", async () => {
  const t = createTestRouter({ providers: [
    scriptedProvider("opencode-go", [fail.rateLimited({ retryAfterMs: 30_000 }), reply.text("go is back")]),
    scriptedProvider("openai", [fail.unavailable()]),               // 60s default cooldown
    scriptedProvider("anthropic", [reply.text("claude"), reply.text("claude again")]),
  ] });
  expectRoutes(await t.router.complete(ask)).toHaveAttempted(["opencode-go", "openai", "anthropic"])
    .toHaveFailedWith("opencode-go", "rate_limited").toHaveSucceededOn("anthropic");
  t.clock.advance(29_999);                                          // both cooldowns still active
  expectRoutes(await t.router.complete(ask)).toHaveSkipped("opencode-go", "cooldown").toHaveSucceededOn("anthropic");
  t.clock.advance(1);                                               // the 30s Retry-After has elapsed
  expectRoutes(await t.router.complete(ask)).toHaveSucceededOn("opencode-go");
  t.verify();
});
// docs:end

import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { expect } from "vitest";

test("site/content/testing.md shows this exact ladder snippet in under 30 lines", () => {
  const here = fileURLToPath(import.meta.url);
  const source = readFileSync(here, "utf8");
  const start = source.indexOf("// docs:start\n") + "// docs:start\n".length;
  const end = source.indexOf("// docs:end");
  const snippet = source.slice(start, end).replace('"../../src/testing/index.js"', '"@pelen/kit/testing"').trimEnd();
  const page = readFileSync(resolve(dirname(here), "../../site/content/testing.md"), "utf8");
  expect(page).toContain("```ts\n" + snippet + "\n```");
  expect(snippet.split("\n").length).toBeLessThan(30);
});
