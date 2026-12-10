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

  it("trims table rows, not the final string, so the fingerprint marker survives and the body fits (H10)", () => {
    const long = Array.from({ length: 40 }, (_, i) =>
      err({ line: i + 1, message: "m".repeat(2_000), fix: "f".repeat(2_000) }),
    );
    const body = renderDriftBody(report(long), RUN);
    expect(body.length).toBeLessThanOrEqual(60_000);
    expect(body).toContain(`<!-- docs-drift:fingerprint=${"a".repeat(64)} -->`);
    expect(body).toMatch(/more findings omitted/);
  });

  it("does not close an open issue when the only findings are SITE_UNREACHABLE warnings (H11)", () => {
    const warn = report([
      err({
        gate: "site-live",
        severity: "warning",
        code: "SITE_UNREACHABLE",
        message: "Could not fetch https://pelen.dev/llms.txt: HTTP 503.",
      }),
    ]);
    expect(warn.ok).toBe(true);
    const open = [issue(7, `<!-- docs-drift:fingerprint=${"b".repeat(64)} -->`)];
    const plan = planDriftIssueAction({ report: warn, openIssues: open, runUrl: RUN });
    expect(["comment", "skip"]).toContain(plan.action);
  });

  it("escapes HTML and neutralizes mentions in table cells outside code spans (H12)", () => {
    const plan = planDriftIssueAction({
      report: report([
        err({
          message: "Ping @octocat and check <script> but keep `@pelen/kit/ui` and `<App />`",
          fix: "ask @team in <b>docs</b>",
        }),
      ]),
      openIssues: [],
      runUrl: RUN,
    }) as { body: string };
    const row = plan.body.split("\n").find((line) => line.startsWith("| error |"))!;
    expect(row).toContain("&lt;script>");
    expect(row).not.toContain("<script>");
    expect(row).toContain("`@pelen/kit/ui`");
    expect(row).toContain("`<App />`");
    expect(row).toMatch(/@\u200Boctocat|`@octocat`/);
    expect(row).not.toContain("<b>docs</b>");
  });

  it("pairs code-span backticks across newlines so text between spans is escaped (A1)", () => {
    const body = renderDriftBody(report([err({ message: "a `x\ny` @octocat <img> `z`", fix: "f" })]), RUN);
    const row = body.split("\n").find((line) => line.startsWith("| error |"))!;
    expect(row).toContain("@\u200Boctocat");
    expect(row).toContain("&lt;img>");
    expect(row).not.toContain("<img>");
    expect(row).toContain("`x<br>y`");
    expect(row).toContain("`z`");
  });

  it("skips an oversized row instead of emptying the rest of the table (A3)", () => {
    const body = renderDriftBody(
      report([err({ line: 1, message: "m".repeat(70_000) }), err({ line: 2 }), err({ line: 3 })]),
      RUN,
    );
    expect(body.length).toBeLessThanOrEqual(60_000);
    expect(body).toContain("`site/content/ai.md:2`");
    expect(body).toContain("`site/content/ai.md:3`");
    expect(body).not.toContain("`site/content/ai.md:1`");
    expect(body).toContain("…1 more findings omitted");
  });

  it("closes the oldest marked issue when green, falling back to the oldest open issue (A2)", () => {
    const marked = `<!-- docs-drift:fingerprint=${"b".repeat(64)} -->`;
    expect(planDriftIssueAction({ report: report([]), openIssues: [issue(9, marked), issue(3, "unmarked")], runUrl: RUN })).toMatchObject({ action: "close", issue: 9 });
    expect(planDriftIssueAction({ report: report([]), openIssues: [issue(7, "x")], runUrl: RUN })).toMatchObject({ action: "close", issue: 7 });
  });

  it("only adopts an open issue whose body carries the fingerprint marker (H13)", () => {
    const plan = planDriftIssueAction({
      report: report([err()]),
      openIssues: [issue(7, "A docs-drift issue without any fingerprint marker.")],
      runUrl: RUN,
    });
    expect(plan).toMatchObject({ action: "create", title: "Docs drift detected" });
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

  it("comments the new body on the issue carrying the last fingerprint (H15)", async () => {
    const calls: string[][] = [];
    const gh = async (args: readonly string[]) => {
      calls.push([...args]);
      return {
        code: 0,
        stdout: args[0] === "issue" && args[1] === "list" ? JSON.stringify([issue(7, `<!-- docs-drift:fingerprint=${"b".repeat(64)} -->`)]) : "",
        stderr: "",
      };
    };
    const result = await runDriftReport({ reportPath: "r.json", env, gh, readFile: () => JSON.stringify(report([err()])) });
    expect(calls.map((c) => c.slice(0, 2))).toEqual([["label", "create"], ["issue", "list"], ["issue", "comment"]]);
    expect(calls[2]!.slice(0, 4)).toEqual(["issue", "comment", "7", "--body"]);
    expect(calls[2]![4]).toContain(`<!-- docs-drift:fingerprint=${"a".repeat(64)} -->`);
    expect(result.exitCode).toBe(1);
  });

  it("skips a same-fingerprint report without a write call and exits 1 on errors (H15)", async () => {
    const calls: string[][] = [];
    const gh = async (args: readonly string[]) => {
      calls.push([...args]);
      return {
        code: 0,
        stdout: args[0] === "issue" && args[1] === "list" ? JSON.stringify([issue(7, `<!-- docs-drift:fingerprint=${"a".repeat(64)} -->`)]) : "",
        stderr: "",
      };
    };
    const result = await runDriftReport({ reportPath: "r.json", env, gh, readFile: () => JSON.stringify(report([err()])) });
    expect(calls.map((c) => c.slice(0, 2))).toEqual([["label", "create"], ["issue", "list"]]);
    expect(result).toMatchObject({ plan: { action: "skip" }, exitCode: 1 });
  });

  it("logs the action and the skip reason so a stuck-open issue is visible in the run log (A4)", async () => {
    const lines: string[] = [];
    const gh = async (args: readonly string[]) => ({
      code: 0,
      stdout: args[0] === "issue" && args[1] === "list" ? JSON.stringify([issue(7, `<!-- docs-drift:fingerprint=${"a".repeat(64)} -->`)]) : "",
      stderr: "",
    });
    await runDriftReport({ reportPath: "r.json", env, gh, readFile: () => JSON.stringify(report([err()])), log: (line) => lines.push(line) });
    expect(lines).toEqual(["docs-drift-report: skip #7 (same fingerprint as the last report)"]);
    const created: string[] = [];
    const empty = async (args: readonly string[]) => ({ code: 0, stdout: args[1] === "list" ? "[]" : "", stderr: "" });
    await runDriftReport({ reportPath: "r.json", env, gh: empty, readFile: () => JSON.stringify(report([err()])), log: (line) => created.push(line) });
    expect(created).toEqual(["docs-drift-report: create"]);
  });

  it.each([
    ["missing", (): string => { throw new Error("ENOENT: no such file or directory"); }],
    ["empty", (): string => ""],
    ["bad JSON", (): string => "{"],
    ["wrong version", (): string => JSON.stringify({ version: 2, ok: true })],
  ] as const)("files a crashed issue when the report is %s (H15)", async (_label, readFile) => {
    const calls: string[][] = [];
    const gh = async (args: readonly string[]) => {
      calls.push([...args]);
      return { code: 0, stdout: args[0] === "issue" && args[1] === "list" ? "[]" : "", stderr: "" };
    };
    const result = await runDriftReport({ reportPath: "r.json", env, gh, readFile });
    expect(result.plan).toMatchObject({ action: "create" });
    const create = calls.find((c) => c[0] === "issue" && c[1] === "create")!;
    expect(create[create.indexOf("--body") + 1]).toContain("<!-- docs-drift:fingerprint=docs-check-crashed -->");
  });
});
