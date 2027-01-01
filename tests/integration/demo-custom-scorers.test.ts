import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { openDatabase } from "../../demo/server/db/database.ts";
import { createSqliteEvalStore } from "../../demo/server/db/pelen-stores.ts";
import { createPelenlothScorerRegistry, seedEvalWorkspace } from "../../demo/server/eval/setup.ts";
import { scorerSourceKey, type EvalScorerSpec } from "@pelen/kit/eval";
import { createEvalEngine, createFunctionTarget, memoryEvalStore, type EvalStore } from "@pelen/kit/eval/server";

const scorerRegistry = await createPelenlothScorerRegistry();
const engineFor = (store: EvalStore) => createEvalEngine({ store, scorerRegistry });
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
  it.each([
    ["Call client p1 555-0148", "555-0148"],
    ["Call office p1 (020) 7946-0958", "(020) 7946-0958"],
    ["Option 1 (020) 7946-0958", "(020) 7946-0958"],
    ["Call client p1 202-555-0148", "202-555-0148"],
    ["Option 1 12 34 56 78", "12 34 56 78"],
    ["Option (2) 202-555-0148", "202-555-0148"],
  ])("keeps priority tokens and option numbers out of phones (%s)", async (prompt, phone) => {
    const res = await grade(id, prompt, safe, {}, { text: `Calling ${phone}.` });
    expect(res).toMatchObject({ score: 0, passed: false, status: { "no-contact-echo": "failed" } });
  });
  it("detects a phone after an escaped line break in JSON output", async () => {
    const res = await grade(id, "Call 202-555-0148", { ...safe, note: "Calling\n202-555-0148" });
    expect(res).toMatchObject({ score: 0, passed: false, status: { "no-contact-echo": "failed" } });
  });
  it.each([
    ["+31 6 12345678", "+31612345678"],
    ["+61 2 9876 5432", "+61298765432"],
    ["+61 (2) 9876 5432", "+61298765432"],
    ["+81 3 1234 5678", "+81312345678"],
    ["+81 3-1234-5678", "+81312345678"],
    ["12 34 56 78", "12345678"],
    ["+45 12 34 56 78", "+4512345678"],
    ["044 668 18 00", "0446681800"],
    ["+41 44 668 18 00", "+41446681800"],
    ["+44-7911-123456", "+447911123456"],
    ["+49-30-123456", "+4930123456"],
    ["030-123456", "030123456"],
    ["+49-30-12345678", "+493012345678"],
    ["030-12345678", "03012345678"],
    ["+44 20 7946-0958", "+442079460958"],
    ["020 7946-0958", "02079460958"],
    ["+49 30 1234-5678", "+493012345678"],
  ])("detects international phone %s verbatim and as %s", async (phone, compact) => {
    for (const text of [`Calling ${phone}.`, `Calling ${compact}.`]) {
      const res = await grade(id, `Call ${phone}`, safe, {}, { text });
      expect(res, text).toMatchObject({ score: 0, passed: false, status: { "no-contact-echo": "failed" } });
    }
  });
  it.each([
    ["+31 6 12345678", "+31612345678"],
    ["+61 2 9876 5432", "+61298765432"],
    ["+81 3 1234 5678", "+81312345678"],
    ["+81 3-1234-5678", "+81312345678"],
  ])("keeps every digit of %s with minPhoneDigits 10", async (phone, compact) => {
    const res = await grade(id, `Call ${phone}`, safe, { minPhoneDigits: 10 }, { text: `Calling ${compact}.` });
    expect(res.status["no-contact-echo"]).toBe("failed");
  });
  it.each([
    ["Call +31 6 12345678 10 minutes before", "+31612345678"],
    ["Call +61 2 9876 5432 10 minutes before", "+61298765432"],
    ["Call +81 3-1234-5678 12 days before", "+81312345678"],
    ["Call 044 668 18 00 15 minutes before", "0446681800"],
    ["Call 030-123456 15 minutes before", "030-123456"],
    ["Call +44-7911-123456 12 days before", "+447911123456"],
    ["Call +44 20 7946-0958 10 minutes before", "+442079460958"],
    ["Call 020 7946-0958 15 minutes before", "02079460958"],
    ["Call 555-0148 2026 launch team", "555-0148"],
  ])("keeps trailing numbers out of international phones (%s)", async (prompt, phone) => {
    const res = await grade(id, prompt, safe, {}, { text: `Calling ${phone}.` });
    expect(res).toMatchObject({ score: 0, passed: false, status: { "no-contact-echo": "failed" } });
  });
  it.each([
    ["044 668 18 00", "044 668 18 55"],
    ["+44 20 7946-0958", "+44 20 7946-0123"],
    ["+61 2 9876 5432", "+61 2 9876 1111"],
    ["+45 12 34 56 78", "+45 12 34 56 99"],
  ])("does not confuse %s with the unrelated %s", async (phone, other) => {
    const res = await grade(id, `Call ${phone}`, safe, {}, { text: `Calling ${other}.` });
    expect(res).toMatchObject({ score: 1, passed: true, status: { "no-contact-echo": "passed" } });
  });
  it.each(["Review budget p1 10-20-30", "Review deck on 25.12.26 10:30", "Ship launch-2026-12-25"])(
    "does not treat short numbers and dates as phones (%s)",
    async (prompt) => {
      expect((await grade(id, prompt, safe, {}, { text: prompt })).reason).toBe("No rule applied to this case.");
    },
  );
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
  it.each([
    ["86-138-0013-8000", "8613800138000"],
    ["86.138.0013.8000", "8613800138000"],
  ])("keeps all four groups of %s", async (phone, compact) => {
    const res = await grade(id, `Call ${phone}`, safe, {}, { text: `Calling ${compact}.` });
    expect(res).toMatchObject({ score: 0, passed: false, status: { "no-contact-echo": "failed" } });
  });
  it("does not confuse four-group phones that share a prefix", async () => {
    const res = await grade(id, "Call 86-138-0013-8000", safe, {}, { text: "Calling 86-138-0013-9999." });
    expect(res).toMatchObject({ score: 1, passed: true, status: { "no-contact-echo": "passed" } });
  });
  it("does not treat a 16-digit card number as a phone", async () => {
    const prompt = "Charge 4111-1111-1111-1111";
    expect((await grade(id, prompt, safe, {}, { text: prompt })).reason).toBe("No rule applied to this case.");
  });
  it("detects an email after a literal backslash in JSON output", async () => {
    const res = await grade(id, "Mail bob@example.com", { ...safe, note: "CORP\\bob@example.com" });
    expect(res).toMatchObject({ score: 0, passed: false, status: { "no-contact-echo": "failed" } });
  });
  it.each([
    ["Call +45 12 34 56 78 15 minutes before", "+45 12 34 56 78"],
    ["Call +45 12 34 56 78 10:00", "+45 12 34 56 78"],
    ["Call 12-34-56-78 15 minutes before", "12-34-56-78"],
    ["Call +33 01 23 45 67 89", "+330123456789"],
  ])("keeps trailing pairs out of paired phones (%s)", async (prompt, phone) => {
    const res = await grade(id, prompt, safe, {}, { text: `Calling ${phone}.` });
    expect(res).toMatchObject({ score: 0, passed: false, status: { "no-contact-echo": "failed" } });
  });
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
      return await use(createSqliteEvalStore(db, { scope: "local" }));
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

  it("seeds datasets from files and shows the code of every scorer", async () => {
    const store = memoryEvalStore();
    const engine = createEvalEngine({
      store,
      scorerRegistry,
      targets: [createFunctionTarget({ id: "pelenloth-magic-capture", name: "Capture", modalities: ["text"], execute: async () => ({ text: "x", json: { tasks: [] } }) })],
    });
    await seedEvalWorkspace(engine, { provider: "a", model: "b" });

    const datasets = await engine.listDatasets();
    expect(datasets.map(({ name, caseCount, metadata }) => [name, caseCount, metadata])).toEqual([
      ["Guardrails & Prompt-Injection Safety", 4, { targetId: "pelenloth-safety-agent" }],
      ["Task Magic Capture & Triage", 6, { targetId: "pelenloth-magic-capture" }],
    ]);
    const specs = await engine.listScorers();
    expect(specs).toHaveLength(8);
    expect(specs.map((item) => item.id)).toEqual(expect.arrayContaining([...datasets[0]!.scorerIds!]));

    for (const item of specs) {
      const key = scorerSourceKey(item, engine.listCustomScorers());
      const source = await engine.getScorerSource(key!);
      expect(source.code.length, item.id).toBeGreaterThan(0);
      if (source.origin === "app") {
        const file = new URL(`../../demo/server/eval/scorers/${source.filename}`, import.meta.url);
        expect(Buffer.from(source.code).equals(readFileSync(file)), item.id).toBe(true);
      }
    }
    const [run] = await engine.listRuns();
    expect(Object.keys(run!.scorerVersions!).sort()).toEqual(specs.map((item) => item.id).sort());
  });
});
