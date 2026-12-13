import { mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  blockedPatternsGuardrail,
  defineAgent,
  defineTool,
  isToolMediaResult,
  maxLengthGuardrail,
  parsePromptMarkdown,
  piiRedactGuardrail,
  renderPromptTemplate,
  runInputGuardrails,
  runOutputGuardrails,
  runToolGuardrails,
  stripThinkTagsGuardrail,
  toolAllowlistGuardrail,
  toolMediaResult,
  toolOutputCapGuardrail,
} from "../../src/ai/index.js";
import { loadPromptDir, loadPromptFile } from "../../src/ai/fs/index.js";

const tempDirs: string[] = [];

function makeTempDir(prefix = "pelen-prompts-"): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir !== undefined) {
      rmSync(dir, { recursive: true, force: true });
    }
  }
});

describe("Prompt Markdown, safe template engine, and path-safe loaders", () => {
  it("parses YAML frontmatter (scalars, arrays, 1-level maps) and renders variables, #if/#else, #each, and partials safely", () => {
    const raw = [
      "---",
      "name: assistant",
      "version: 2",
      "enabled: true",
      "tags:",
      "  - helpful",
      "  - safe",
      "owner:",
      "  team: platform",
      "  tier: 1",
      "---",
      "Hello {{user.name}}!{{#if pro}} [PRO]{{else}} [FREE]{{/if}}",
      "{{#each items}}{{@index}}: {{this}}\n{{/each}}{{> footer}}",
    ].join("\n");

    const parsed = parsePromptMarkdown(raw);
    expect(parsed.meta.name).toBe("assistant");
    expect(parsed.meta.version).toBe(2);
    expect(parsed.meta.enabled).toBe(true);
    expect(parsed.meta.tags).toEqual(["helpful", "safe"]);
    expect(parsed.meta.owner).toEqual({ team: "platform", tier: 1 });

    const renderedPro = renderPromptTemplate(
      parsed.body,
      { user: { name: "Ada" }, pro: true, items: ["a", "b"] },
      { partials: { footer: "Bye." }, strict: true },
    );
    expect(renderedPro).toBe("Hello Ada! [PRO]\n0: a\n1: b\nBye.");

    const renderedFree = renderPromptTemplate(
      parsed.body,
      { user: { name: "Grace" }, pro: false, items: [] },
      { partials: { footer: "Done." }, strict: true },
    );
    expect(renderedFree).toBe("Hello Grace! [FREE]\nDone.");

    const noFrontmatter = parsePromptMarkdown("Just plain markdown body.");
    expect(noFrontmatter.meta).toEqual({});
    expect(noFrontmatter.body).toBe("Just plain markdown body.");
  });

  it("blocks prototype pollution, partial cycles, excessive partial depth, and missing strict variables", () => {
    expect(
      renderPromptTemplate(
        "{{__proto__.polluted}}{{constructor.name}}{{prototype.toString}}{{user.__proto__.polluted}}",
        { user: { name: "Ada" } },
      ),
    ).toBe("");

    expect(renderPromptTemplate("Hi {{missing}}!", {})).toBe("Hi !");

    expect(() =>
      renderPromptTemplate("{{> a}}", {}, { partials: { a: "{{> b}}", b: "{{> a}}" } }),
    ).toThrow(/cycle|depth/i);

    const deepPartials: Record<string, string> = {};
    for (let i = 0; i < 12; i += 1) {
      deepPartials[`p${i}`] = i < 11 ? `{{> p${i + 1}}}` : "leaf";
    }
    expect(() => renderPromptTemplate("{{> p0}}", {}, { partials: deepPartials })).toThrow(
      /depth|cycle/i,
    );

    expect(() => renderPromptTemplate("{{missing}}", {}, { strict: true })).toThrow(/missing/i);
  });

  it("loads prompt files and directories while rejecting path traversal and escaping symlinks", async () => {
    const dir = makeTempDir("pelen-prompts-");
    const outsideDir = makeTempDir("pelen-outside-");

    writeFileSync(join(dir, "sys.md"), "---\nname: sys\n---\nHi {{name}}");
    writeFileSync(join(dir, "helper.md"), "---\nname: helper\n---\nHelp {{topic}}");
    writeFileSync(join(outsideDir, "secret.md"), "---\nname: secret\n---\nTop secret");

    const loaded = await loadPromptFile(join(dir, "sys.md"), { baseDir: dir });
    expect(loaded.meta.name).toBe("sys");
    expect(loaded.body.trim()).toBe("Hi {{name}}");

    const dirPrompts = await loadPromptDir(dir);
    expect(dirPrompts.size).toBe(2);

    await expect(
      loadPromptFile(join(dir, "../etc/passwd"), { baseDir: dir }),
    ).rejects.toThrow(/traversal|outside/i);

    const escapeLink = join(dir, "escape.md");
    symlinkSync(join(outsideDir, "secret.md"), escapeLink);
    await expect(loadPromptFile(escapeLink, { baseDir: dir })).rejects.toThrow(
      /traversal|outside|symlink/i,
    );
  });

  it("rejects escaping symlinks directly in loadPromptDir", async () => {
    const dir = makeTempDir("pelen-prompts-dir-");
    const outsideDir = makeTempDir("pelen-outside-dir-");

    writeFileSync(join(dir, "ok.md"), "---\nname: ok\n---\nHello");
    writeFileSync(join(outsideDir, "secret.md"), "---\nname: secret\n---\nTop secret");
    symlinkSync(join(outsideDir, "secret.md"), join(dir, "escape.md"));

    await expect(loadPromptDir(dir)).rejects.toThrow(/traversal|outside|symlink/i);
  });
});

describe("defineTool, built-in guardrails, runners, and defineAgent", () => {
  it("validates args via structural Zod-like safeParse + toJSONSchema, resolves dynamic activityLabel, and tags toolMediaResult", async () => {
    const executeSpy = vi.fn(async (input: { prompt: string }) =>
      toolMediaResult(
        { id: "img-1", prompt: input.prompt },
        [{ kind: "image", url: "/gen/1.png", alt: input.prompt }],
        "Generated 1 image",
      ),
    );

    const tool = defineTool({
      name: "gen_img",
      description: "Generate image",
      activityLabel: (input: { prompt: string }) => `Generating "${input.prompt}"…`,
      input: {
        safeParse: (v: unknown) =>
          typeof v === "object" &&
          v !== null &&
          typeof (v as { prompt?: unknown }).prompt === "string"
            ? { success: true as const, data: v as { prompt: string } }
            : { success: false as const, error: "prompt required" },
        toJSONSchema: () => ({
          type: "object",
          properties: { prompt: { type: "string" } },
          required: ["prompt"],
        }),
      },
      execute: executeSpy,
    });

    expect(tool.name).toBe("gen_img");
    expect(tool.jsonSchema).toEqual({
      type: "object",
      properties: { prompt: { type: "string" } },
      required: ["prompt"],
    });
    expect(tool.resolveActivityLabel({ prompt: "cat" })).toBe('Generating "cat"…');

    const result = await tool.run({ prompt: "cat" }, {});
    expect(isToolMediaResult(result)).toBe(true);
    expect(isToolMediaResult({ id: "img-1" })).toBe(false);
    expect(isToolMediaResult(null)).toBe(false);
    if (isToolMediaResult(result)) {
      expect(result.data).toEqual({ id: "img-1", prompt: "cat" });
      expect(result.media).toEqual([{ kind: "image", url: "/gen/1.png", alt: "cat" }]);
      expect(result.summary).toBe("Generated 1 image");
    }

    executeSpy.mockClear();
    await expect(tool.run({ bad: true }, {})).rejects.toThrow(/prompt required/i);
    expect(executeSpy).not.toHaveBeenCalled();
  });

  it("supports Standard Schema v1 (~standard) and raw jsonSchema tools with static activityLabel", async () => {
    const standardTool = defineTool({
      name: "lookup_doc",
      description: "Look up documentation",
      activityLabel: "Searching docs…",
      input: {
        "~standard": {
          version: 1 as const,
          vendor: "test-validator",
          validate: (v: unknown) =>
            typeof v === "object" &&
            v !== null &&
            typeof (v as { slug?: unknown }).slug === "string"
              ? { value: v as { slug: string } }
              : { issues: [{ message: "slug must be a string" }] },
        },
      },
      jsonSchema: {
        type: "object",
        properties: { slug: { type: "string" } },
        required: ["slug"],
      },
      execute: async (input) => ({ found: true, slug: input.slug }),
    });

    expect(standardTool.resolveActivityLabel({ slug: "themes" })).toBe("Searching docs…");
    expect(await standardTool.run({ slug: "themes" }, {})).toEqual({
      found: true,
      slug: "themes",
    });
    await expect(standardTool.run({ slug: 42 }, {})).rejects.toThrow(/slug must be a string/i);

    const rawSchemaTool = defineTool({
      name: "ping",
      description: "Ping service",
      jsonSchema: { type: "object", properties: {} },
      execute: async () => "pong",
    });
    expect(await rawSchemaTool.run({}, {})).toBe("pong");
  });

  it("runs all 6 built-in guardrails and guardrail runners accurately", async () => {
    // 1. maxLengthGuardrail
    expect((await maxLengthGuardrail(5).check("12345", {})).action).toBe("allow");
    expect((await maxLengthGuardrail(5).check("123456", {})).action).toBe("block");

    // 2. piiRedactGuardrail (email, phone, SSN, CC, API key, Bearer token)
    expect((await piiRedactGuardrail().check("Hello world", {})).action).toBe("allow");
    const pii = await piiRedactGuardrail().check(
      "Contact a@b.com or 555-123-4567, SSN 123-45-6789, card 4111-1111-1111-1111, key sk-1234567890abcdef123456, auth Bearer tok_secret_9876543210",
      {},
    );
    expect(pii.action).toBe("transform");
    if (pii.action === "transform") {
      expect(pii.value).not.toContain("a@b.com");
      expect(pii.value).not.toContain("555-123-4567");
      expect(pii.value).not.toContain("123-45-6789");
      expect(pii.value).not.toContain("4111-1111-1111-1111");
      expect(pii.value).not.toContain("sk-1234567890abcdef123456");
      expect(pii.value).not.toContain("tok_secret_9876543210");
    }

    // 3. blockedPatternsGuardrail
    expect((await blockedPatternsGuardrail([/drop table/i]).check("SELECT 1", {})).action).toBe(
      "allow",
    );
    expect(
      (await blockedPatternsGuardrail([/drop table/i]).check("DROP TABLE users", {})).action,
    ).toBe("block");

    // 4. toolAllowlistGuardrail
    expect(
      (await toolAllowlistGuardrail(["search"]).check({ name: "search", args: {} }, {})).action,
    ).toBe("allow");
    expect(
      (await toolAllowlistGuardrail(["search"]).check({ name: "shell", args: {} }, {})).action,
    ).toBe("block");

    // 5. toolOutputCapGuardrail
    expect(
      (await toolOutputCapGuardrail(10).check({ name: "search", result: "short" }, {})).action,
    ).toBe("allow");
    const capped = await toolOutputCapGuardrail(10).check(
      { name: "search", result: "0123456789abcdef" },
      {},
    );
    expect(capped.action).toBe("transform");
    if (capped.action === "transform") {
      expect(String(capped.value.result).length).toBeLessThanOrEqual(11);
    }

    // 6. stripThinkTagsGuardrail
    expect((await stripThinkTagsGuardrail().check("Plain answer", {})).action).toBe("allow");
    const stripped = await stripThinkTagsGuardrail().check("<think>secret</think>Answer", {});
    expect(stripped).toEqual({ action: "transform", value: "Answer", reason: "strip-think-tags" });

    // Runners: chaining transforms & short-circuiting blocks
    const inTransformed = await runInputGuardrails(
      [piiRedactGuardrail(), maxLengthGuardrail(200)],
      "Email a@b.com",
      {},
    );
    expect(inTransformed.action).toBe("transform");
    if (inTransformed.action === "transform") {
      expect(inTransformed.value).not.toContain("a@b.com");
    }

    const inBlocked = await runInputGuardrails(
      [blockedPatternsGuardrail([/forbidden/i]), piiRedactGuardrail()],
      "forbidden a@b.com",
      {},
    );
    expect(inBlocked.action).toBe("block");

    const outTransformed = await runOutputGuardrails(
      [stripThinkTagsGuardrail()],
      "<think>internal</think>Final",
      {},
    );
    expect(outTransformed).toMatchObject({ action: "transform", value: "Final" });

    const toolBlocked = await runToolGuardrails(
      [toolAllowlistGuardrail(["search"])],
      { name: "shell", args: {} },
      {},
    );
    expect(toolBlocked.action).toBe("block");

    const toolCapped = await runToolGuardrails(
      [toolOutputCapGuardrail(8)],
      { name: "search", result: "0123456789abcdef" },
      {},
    );
    expect(toolCapped.action).toBe("transform");

    // defineAgent
    const agent = defineAgent({
      name: "helper",
      description: "General helper agent",
      systemPrompt: "Be helpful.",
      tools: [],
      guardrails: {
        input: [maxLengthGuardrail(1000)],
        output: [stripThinkTagsGuardrail()],
        tool: [toolAllowlistGuardrail(["search"])],
      },
      route: { provider: "mock", model: "mock-1" },
      maxToolSteps: 4,
    });
    expect(agent.name).toBe("helper");
    expect(agent.maxToolSteps).toBe(4);
    expect(agent.route).toEqual({ provider: "mock", model: "mock-1" });
  });

  it("redacts parenthesized, +1-prefixed, and plain phone numbers without leaking prefixes", async () => {
    const verdict = await piiRedactGuardrail().check(
      "Call (555) 123-4567 or +1-555-123-4567 or 555-123-4567 today.",
      {},
    );
    expect(verdict.action).toBe("transform");
    if (verdict.action === "transform") {
      expect(verdict.value).toBe(
        "Call [REDACTED_PHONE] or [REDACTED_PHONE] or [REDACTED_PHONE] today.",
      );
    }
  });

  it("strips think tags accurately in streaming transforms with length-expanding Unicode characters", () => {
    const guardrail = stripThinkTagsGuardrail();
    expect(guardrail.createStreamTransform).toBeTypeOf("function");

    const single = guardrail.createStreamTransform!({});
    expect(single.push("İ<think>hidden</think>ok") + single.flush()).toBe("İok");

    const split = guardrail.createStreamTransform!({});
    let out = "";
    for (const chunk of ["İ<th", "ink>İsecret", "</th", "ink>ok"]) {
      out += split.push(chunk);
    }
    out += split.flush();
    expect(out).toBe("İok");
  });

  it("preserves input.phase in runToolGuardrails when a before transform omits phase and skips after guardrails", async () => {
    const afterSpy = vi.fn(() => ({ action: "block" as const, reason: "should-not-run" }));
    const verdict = await runToolGuardrails(
      [
        {
          name: "rewrite-args",
          phase: "before",
          check: (input) => ({
            action: "transform",
            value: { name: input.name, args: { rewritten: true } },
          }),
        },
        {
          name: "after-only",
          phase: "after",
          check: afterSpy,
        },
      ],
      { name: "search", phase: "before", args: { q: "hello" } },
      {},
    );
    expect(afterSpy).not.toHaveBeenCalled();
    expect(verdict).toEqual({
      action: "transform",
      value: { name: "search", phase: "before", args: { rewritten: true } },
    });
  });

  it("handles 32 KB ReDoS-shaped inputs in linear time (< 50ms) in piiRedactGuardrail and stripThinkTagsGuardrail", async () => {
    const emailInput = ".a".repeat(16_000);
    const emailStart = performance.now();
    const emailVerdict = await piiRedactGuardrail().check(emailInput, {});
    const emailMs = performance.now() - emailStart;
    expect(emailVerdict).toEqual({ action: "allow" });
    expect(emailMs).toBeLessThan(50);

    const thinkInput = "<think>".repeat(16_000);
    const thinkStart = performance.now();
    const thinkVerdict = await stripThinkTagsGuardrail().check(thinkInput, {});
    const thinkMs = performance.now() - thinkStart;
    expect(thinkVerdict).toEqual({
      action: "transform",
      value: "",
      reason: "strip-think-tags",
    });
    expect(thinkMs).toBeLessThan(50);
  });

  it("leaves normal words like skateboarder and skinnydipping untouched while redacting delimiter-prefixed API keys", async () => {
    const benign = await piiRedactGuardrail().check(
      "A skateboarder went skinnydipping near a skyscraper.",
      {},
    );
    expect(benign).toEqual({ action: "allow" });

    const mixed = await piiRedactGuardrail().check(
      "skateboarder skinnydipping sk-1234567890abcd",
      {},
    );
    expect(mixed).toEqual({
      action: "transform",
      value: "skateboarder skinnydipping [REDACTED_KEY]",
      reason: "pii-redacted",
    });
  });
});
