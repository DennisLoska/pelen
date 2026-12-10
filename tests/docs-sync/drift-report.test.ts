import { describe, expect, it } from "vitest";
import { lastFingerprint, planDriftIssueAction, renderDriftBody, runDriftReport } from "../../scripts/docs-drift-report.mjs";
import type { DocsCheckReport, DocsFinding } from "../../scripts/lib/docs-sync/index.mjs";

const RUN = "https://github.com/DennisLoska/pelen/actions/runs/42";
const err = (o: Partial<DocsFinding> = {}): DocsFinding => ({
  gate: "model-ids", severity: "error", code: "MODEL_DEPRECATED", file: "site/content/ai.md", line: 14,
  message: "`gpt-4o-mini` | deprecated", fix: "replace with `gpt-6-luna`", ...o,
});
const report = (findings: DocsFinding[], fingerprint = "a".repeat(64)): DocsCheckReport => ({
  version: 1, ok: !findings.some((f) => f.severity === "error"), startedAt: "2026-12-14T06:17:00.000Z",
  summary: { errors: findings.filter((f) => f.severity === "error").length, warnings: findings.filter((f) => f.severity === "warning").length, notices: 0 },
  gates: [], findings, fingerprint,
});
const issue = (number: number, body: string, comments: string[] = []) => ({ number, body, comments: comments.map((c) => ({ body: c })) });

describe("planDriftIssueAction", () => {
  it("creates an issue with a findings table and fingerprint marker", () => {
    const plan = planDriftIssueAction({ report: report([err()]), openIssues: [], runUrl: RUN });
    expect(plan).toMatchObject({ action: "create", title: "Docs drift detected" });
    const body = (plan as { body: string }).body;
    expect(body).toContain("| error | model-ids | `site/content/ai.md:14` | `gpt-4o-mini` \\| deprecated | replace with `gpt-6-luna` |");
    expect(body).toContain(`<!-- docs-drift:fingerprint=${"a".repeat(64)} -->`);
    expect(body).toContain(RUN);
  });

  it("comments on the oldest open issue when the fingerprint changed, and skips when unchanged", () => {
    const open = [issue(9, "x"), issue(7, `<!-- docs-drift:fingerprint=${"b".repeat(64)} -->`)];
    expect(planDriftIssueAction({ report: report([err()]), openIssues: open, runUrl: RUN })).toMatchObject({ action: "comment", issue: 7 });
    const same = [issue(7, `<!-- docs-drift:fingerprint=${"b".repeat(64)} -->`, [`<!-- docs-drift:fingerprint=${"a".repeat(64)} -->`])];
    expect(planDriftIssueAction({ report: report([err()]), openIssues: same, runUrl: RUN })).toEqual({ action: "skip", issue: 7, reason: "same fingerprint as the last report" });
    expect(lastFingerprint(same[0]!)).toBe("a".repeat(64));
  });

  it("closes the open issue when green, and does nothing when green without one", () => {
    expect(planDriftIssueAction({ report: report([]), openIssues: [issue(7, "x")], runUrl: RUN })).toEqual({ action: "close", issue: 7, body: `Docs drift resolved by ${RUN}.` });
    expect(planDriftIssueAction({ report: report([]), openIssues: [], runUrl: RUN })).toEqual({ action: "none" });
  });

  it("reports a crashed docs:check run", () => {
    const plan = planDriftIssueAction({ report: null, openIssues: [], runUrl: RUN }) as { action: string; body: string };
    expect(plan.action).toBe("create");
    expect(plan.body).toContain("did not produce a report");
    expect(plan.body).toContain("<!-- docs-drift:fingerprint=docs-check-crashed -->");
  });

  it("caps the table at 100 rows", () => {
    const body = renderDriftBody(report(Array.from({ length: 150 }, (_, i) => err({ line: i + 1 }))), RUN);
    expect(body.match(/^\| error \|/gm)).toHaveLength(100);
    expect(body).toContain("…and 50 more findings; see the run log.");
  });
});

describe("runDriftReport", () => {
  const env = { GITHUB_SERVER_URL: "https://github.com", GITHUB_REPOSITORY: "DennisLoska/pelen", GITHUB_RUN_ID: "42" };
  it("calls gh shell-free: label, list, create", async () => {
    const calls: string[][] = [];
    const gh = async (args: readonly string[]) => {
      calls.push([...args]);
      return { code: 0, stdout: args[0] === "issue" && args[1] === "list" ? "[]" : "", stderr: "" };
    };
    const result = await runDriftReport({ reportPath: "r.json", env, gh, readFile: () => JSON.stringify(report([err()])) });
    expect(calls.map((c) => c.slice(0, 2))).toEqual([["label", "create"], ["issue", "list"], ["issue", "create"]]);
    expect(calls[0]).toEqual(expect.arrayContaining(["docs-drift", "--force"]));
    expect(calls[1]).toEqual(["issue", "list", "--label", "docs-drift", "--state", "open", "--json", "number,body,comments", "--limit", "20"]);
    expect(calls[2]).toEqual(expect.arrayContaining(["--title", "Docs drift detected", "--label", "docs-drift"]));
    expect(result).toMatchObject({ plan: { action: "create" }, exitCode: 1 });
  });

  it("closes with comment + close when green and exits 0", async () => {
    const calls: string[][] = [];
    const gh = async (args: readonly string[]) => {
      calls.push([...args]);
      return { code: 0, stdout: args[1] === "list" ? JSON.stringify([issue(7, "x")]) : "", stderr: "" };
    };
    const result = await runDriftReport({ reportPath: "r.json", env, gh, readFile: () => JSON.stringify(report([])) });
    expect(calls.slice(2)).toEqual([["issue", "comment", "7", "--body", `Docs drift resolved by ${"https://github.com/DennisLoska/pelen/actions/runs/42"}.`], ["issue", "close", "7", "--reason", "completed"]]);
    expect(result.exitCode).toBe(0);
  });

  it("throws with gh stderr when a gh call fails", async () => {
    const gh = async () => ({ code: 1, stdout: "", stderr: "HTTP 403: Resource not accessible" });
    await expect(runDriftReport({ reportPath: "r.json", env, gh, readFile: () => "{}" })).rejects.toThrow(/HTTP 403/);
  });
});
