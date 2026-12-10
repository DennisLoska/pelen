import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const root = resolve(import.meta.dirname, "../..");
const doc = readFileSync(resolve(root, "site/content/ai.md"), "utf8");
const skill = readFileSync(resolve(root, "skills/pelen-ai/SKILL.md"), "utf8");

describe("AI router docs: Cloudflare Workers", () => {
  const worker = doc.slice(doc.indexOf("Where there is no process environment")).match(/```ts\n([\s\S]*?)```/)![1]!;
  const moduleScope = worker.slice(0, worker.indexOf("export default"));
  const handlerBody = worker.slice(worker.indexOf("export default"));

  it("builds the router once per env with module-scope cooldowns, never per request", () => {
    expect(moduleScope).toContain("const cooldowns = memoryCooldownStore()");
    expect(moduleScope).toContain("new WeakMap<object, Router>()");
    expect(handlerBody).toContain("routers.get(env)");
    expect(handlerBody).toContain("routers.set(env, router)");
    expect(handlerBody).toContain("pelen({ env, cooldowns,");
    expect(handlerBody).not.toContain("memoryCooldownStore(");
  });

  it("teaches the same pattern in the pelen-ai skill", () => {
    expect(skill).toContain("const cooldowns = memoryCooldownStore()");
    expect(skill).toContain("once per `env`");
    expect(skill).not.toContain("cooldowns: memoryCooldownStore()");
  });
});
