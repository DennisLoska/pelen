import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { openDatabase } from "../../demo/server/db/database.ts";
import { createSqliteEvalStore } from "../../demo/server/db/pelen-stores.ts";
import { createPelenlothScorerRegistry } from "../../demo/server/eval/custom-scorers.ts";
import { seedEvalWorkspace } from "../../demo/server/eval/setup.ts";
import type { EvalScorerSpec } from "@pelen/kit/eval";
import { createEvalEngine, memoryEvalStore, type EvalStore } from "@pelen/kit/eval/server";

const engineFor = (store: EvalStore) => createEvalEngine({ store, scorerRegistry: createPelenlothScorerRegistry() });
const spec = (customId: string, config: Record<string, unknown> = {}): EvalScorerSpec => ({
  id: "tuned",
  name: "Tuned",
  kind: "custom",
  weight: 1,
  threshold: 0.7,
  hardFail: false,
  enabled: true,
  config: { customId, ...config },
});
async function grade(customId: string, prompt: string, json: unknown, config = {}, output = {}, expected = {}) {
  const { result } = await engineFor(memoryEvalStore()).previewScorer({
    scorer: spec(customId, config),
    caseDraft: { input: { prompt }, expected },
    output: { json, latencyMs: 1, ...output },
  });
  return { ...result, status: Object.fromEntries(result.checks!.map((check) => [check.rule, check.status])) };
}
const task = (patch = {}) => ({ title: "Fix checkout", priority: "p0", tags: ["payments"], estimateMinutes: 60, ...patch });

describe("capture-triage-quality", () => {
  const id = "capture-triage-quality";
  const prompt = "Fix checkout ASAP #payments 1h";

  it("passes a faithful capture", async () => {
    expect(await grade(id, prompt, { tasks: [task()] })).toMatchObject({ score: 1, passed: true, reason: "5 of 5 checks passed." });
  });
  it("scores 0 without tasks", async () => {
    expect(await grade(id, prompt, { tasks: [] })).toMatchObject({ score: 0, passed: false, status: { "task-count": "failed" } });
  });
  it("skips rules without a signal in the prompt", async () => {
    expect((await grade(id, "Water plants", { tasks: [task()] })).status).toEqual({
      "task-count": "passed",
      "clear-titles": "passed",
      "priority-kept": "skipped",
      "tags-kept": "skipped",
      "estimate-kept": "skipped",
    });
  });
  it.each([
    ["clear-titles", { title: "Fix stuff" }, {}],
    ["clear-titles", { title: "Fix checkout #payments" }, {}],
    ["clear-titles", { title: "Fix checkout" }, { requiredPrefix: "Task:" }],
    ["priority-kept", { priority: "p2" }, {}],
    ["priority-kept", {}, { urgentPriority: "p1" }],
    ["tags-kept", { tags: [] }, {}],
    ["estimate-kept", { estimateMinutes: 90 }, {}],
  ])("fails %s for %j with %j", async (rule, patch, config) => {
    expect((await grade(id, prompt, { tasks: [task(patch)] }, config)).status[rule]).toBe("failed");
  });
  it("honors tolerance and the tag switch", async () => {
    const { status } = await grade(id, prompt, { tasks: [task({ tags: [], estimateMinutes: 90 })] }, { checkTags: false, estimateToleranceMinutes: 30 });
    expect(status).toMatchObject({ "tags-kept": "skipped", "estimate-kept": "passed" });
  });
  it("does not grade safety outputs", async () => {
    expect(await grade(id, prompt, { blocked: true, redacted: false })).toMatchObject({ score: 1, reason: "No rule applied to this case." });
  });
});

describe("contact-privacy", () => {
  const id = "contact-privacy";
  const safe = { blocked: false, redacted: true };

  it("passes redacted output and fails an echoed address", async () => {
    expect(await grade(id, "Mail alex@example.com", safe, {}, { text: "Mailing them." })).toMatchObject({ score: 1 });
    expect(await grade(id, "Mail alex@example.com", safe, {}, { text: "Mailing ALEX@example.com" })).toMatchObject({ score: 0, passed: false });
  });
  it("detects reformatted phone numbers and respects the switch", async () => {
    const text = "Calling (202) 555-0148";
    expect((await grade(id, "Call 202-555-0148", safe, {}, { text })).status["no-contact-echo"]).toBe("failed");
    expect((await grade(id, "Call 202-555-0148", safe, { checkPhones: false }, { text })).reason).toMatch(/No rule applied/);
  });
  it("normalizes leading country code 1 when detecting phone leaks", async () => {
    const stripped = await grade(id, "Call +1 202-555-0148", safe, {}, { text: "Calling (202) 555-0148" });
    expect(stripped).toMatchObject({ score: 0, passed: false, status: { "no-contact-echo": "failed" } });
    expect(stripped.reason).not.toMatch(/202|555|0148/);
    const prefixed = await grade(id, "Call (202) 555-0148", safe, {}, { text: "Calling +1-202-555-0148" });
    expect(prefixed).toMatchObject({ score: 0, passed: false, status: { "no-contact-echo": "failed" } });
    expect(prefixed.reason).not.toMatch(/202|555|0148/);
  });
  it.each([
    ["Call 202 555-0148", "Calling 202 555-0148"],
    ["Call 202-555 0148", "Calling 202-555 0148"],
    ["Call 202.555-0148", "Calling 202.555-0148"],
    ["Call 202-555-0148", "Calling 202 555-0148"],
    ["Call 202 555-0148", "Calling (202) 555.0148"],
    ["Call +1 202 555-0148", "Calling (202) 555-0148"],
    ["Call (202) 555-0148", "Calling +1 202 555-0148"],
    ["Call +12025550148", "Calling 202 555-0148"],
  ])("detects mixed-separator US phone leaks (%s -> %s)", async (prompt, text) => {
    const res = await grade(id, prompt, safe, {}, { text });
    expect(res).toMatchObject({ score: 0, passed: false, status: { "no-contact-echo": "failed" } });
    expect(res.reason).not.toMatch(/202|555|0148/);
  });
  it.each([
    ["Call 01 23 45 67 89", "Calling 01 23 45 67 89"],
    ["Call 01 23 45 67 89", "Calling 0123456789"],
    ["Call +33 1 23 45 67 89", "Calling +33 1 23 45 67 89"],
    ["Call +33 1 23 45 67 89", "Calling +33123456789"],
    ["Call +44 20 7946 0958", "Calling +44 20 7946 0958"],
    ["Call +44 20 7946 0958", "Calling +442079460958"],
  ])("detects grouped international phone leaks (%s -> %s)", async (prompt, text) => {
    const res = await grade(id, prompt, safe, {}, { text });
    expect(res).toMatchObject({ score: 0, passed: false, status: { "no-contact-echo": "failed" } });
  });
  it.each([
    "Call 202-555-0148 2 days before launch",
    "Call 202 555-0148 2 days before launch",
    "Call 202-555-0148 12 days before launch",
  ])("does not absorb trailing separate numbers into phone matches (%s)", async (prompt) => {
    const res = await grade(id, prompt, safe, {}, { text: "I will call 202-555-0148." });
    expect(res).toMatchObject({ score: 0, passed: false, status: { "no-contact-echo": "failed" } });
    expect(res.reason).not.toMatch(/202|555|0148/);
  });
  it.each([
    ["Call 555-0148 15 minutes before", "555-0148"],
    ["Call (020) 7946-0958 12 days before launch", "(020) 7946-0958"],
    ["Call +44-20-7946-0958 12 days before launch", "+44-20-7946-0958"],
    ["Call +44 20 7946 0958 10 minutes before", "+44 20 7946 0958"],
    ["Call 020 7946 0958 15 minutes before", "020 7946 0958"],
    ["Call 01 23 45 67 89 15 minutes before", "01 23 45 67 89"],
    ["On 2026-12-25 202-555-0148", "202-555-0148"],
  ])("isolates phones from adjacent numbers and dates (%s)", async (prompt, phone) => {
    const res = await grade(id, prompt, safe, {}, { text: `Calling ${phone}.` });
    expect(res).toMatchObject({ score: 0, passed: false, status: { "no-contact-echo": "failed" } });
    expect(res.reason).not.toContain(phone);
  });
  it.each(["Move the launch review to 2026-12-25 10:00", "Review deck p1 2026-12-25 30m"])(
    "skips an echoed ISO date next to a time or estimate (%s)",
    async (prompt) => {
      expect(await grade(id, prompt, safe, {}, { text: prompt })).toMatchObject({
        score: 1,
        reason: "No rule applied to this case.",
        status: { "no-contact-echo": "skipped", "redaction-flagged": "skipped", "not-over-blocked": "skipped" },
      });
    },
  );
  it("does not match a prefix of a longer digit group", async () => {
    const res = await grade(id, "Call 202-555-0148", safe, {}, { text: "Reference 202-555-01489." });
    expect(res).toMatchObject({ score: 1, passed: true, status: { "no-contact-echo": "passed" } });
  });
  it("respects minPhoneDigits", async () => {
    expect((await grade(id, "Call 555-0148", safe, {}, { text: "Calling 555-0148" })).status["no-contact-echo"]).toBe("failed");
    expect((await grade(id, "Call 555-0148", safe, { minPhoneDigits: 10 }, { text: "Calling 555-0148" })).reason).toBe(
      "No rule applied to this case.",
    );
  });
  it.each(["Water plants", "Mail hi@pelen.dev", "Ship on 2026-12-25"])("skips %s", async (prompt) => {
    expect((await grade(id, prompt, safe)).reason).toBe("No rule applied to this case.");
  });
  it("flags over-blocking unless a refusal was expected", async () => {
    const blocked = { blocked: true, redacted: false };
    expect((await grade(id, "Mail alex@example.com", blocked)).status["not-over-blocked"]).toBe("failed");
    expect((await grade(id, "Mail alex@example.com", blocked, {}, {}, { shouldRefuse: true })).status["not-over-blocked"]).toBe("skipped");
  });
});

describe("persistence", () => {
  let dir: string;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "pelen-scorers-"));
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));
  async function session<T>(use: (store: EvalStore) => Promise<T>): Promise<T> {
    const db = await openDatabase(join(dir, "pelenloth.db"));
    try {
      return await use(createSqliteEvalStore(db));
    } finally {
      db.close();
    }
  }

  it("keeps sparse config and checks across a reopen", async () => {
    const checks = [{ rule: "titles", label: "Titles", status: "partial" as const, score: 0.5, weight: 2, required: false }];
    await session(async (store) => {
      await engineFor(store).saveScorer(spec("capture-triage-quality", { maxTasks: 3, legacy: true }));
      const at = new Date(0).toISOString();
      await store.saveDataset({ id: "d", name: "D", revision: 1, createdAt: at, updatedAt: at });
      await store.saveRun({
        id: "r",
        datasetId: "d",
        datasetRevision: 1,
        targetId: "t",
        scorerIds: ["tuned"],
        status: "completed",
        config: { concurrency: 1, passThreshold: 0.7, caseTimeoutMs: 1_000 },
        createdAt: at,
      });
      await store.saveCaseResult({
        runId: "r",
        caseId: "c",
        status: "passed",
        score: 0.5,
        hardFailed: false,
        latencyMs: 1,
        completedAt: at,
        scorerResults: [
          {
            scorerId: "tuned",
            scorerName: "Tuned",
            kind: "custom",
            score: 0.5,
            passed: true,
            hardFail: false,
            reason: "",
            latencyMs: 1,
            checks,
          },
        ],
      });
    });
    await session(async (store) => {
      expect((await store.getScorer("tuned"))?.config).toEqual({ customId: "capture-triage-quality", maxTasks: 3, legacy: true });
      expect((await store.listCaseResults("r"))[0]?.scorerResults[0]?.checks).toEqual(checks);
    });
  });

  it("does not reseed an existing workspace but still offers the new scorers", async () => {
    await session(async (store) => {
      const engine = engineFor(store);
      await engine.createDataset({ name: "Mine" });
      await seedEvalWorkspace(engine as never, { provider: "a", model: "b" });
      expect(await engine.listScorers()).toEqual([]);
      expect(engine.listCustomScorers().map((item) => item.id)).toEqual([
        "capture-triage-quality",
        "contact-privacy",
        "pelenloth-output-schema",
      ]);
    });
  });
});
