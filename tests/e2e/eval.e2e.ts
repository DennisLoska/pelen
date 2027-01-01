import { expect, sendChat, test } from "./fixture.js";

test.use({ scenario: "default" });
test("launches a run and keeps it", async ({ page, open, restart, checkA11y }) => {
  const run = page.getByRole("button", { name: /Journey run[\s\S]*completed/ });
  const assertRunVisible = async () => {
    await expect(page.getByRole("tab", { name: "Overview" })).toHaveAttribute("aria-selected", "true");
    await expect(page.getByText("Recent Runs")).toBeVisible();
    await expect(run).toBeVisible();
  };
  await open("eval");

  const overviewChart = page.getByRole("img", { name: "Scorer performance" });
  await expect(overviewChart).toBeVisible();
  const overviewBars = await overviewChart.locator("rect").evaluateAll((rects) =>
    rects.map((rect) => ({
      height: Number(rect.getAttribute("height")),
      rx: Number(rect.getAttribute("rx")),
    })),
  );
  expect(overviewBars.length).toBeGreaterThan(0);
  expect(overviewBars.every((bar) => bar.height === 14 && bar.rx === 3)).toBe(true);

  await page.getByRole("tab", { name: "Runs" }).click();
  await page.getByRole("button", { name: "New Run" }).click();
  const dialog = page.getByRole("dialog", { name: "Launch Evaluation Run" });
  await dialog.getByLabel("Run label").fill("Journey run");
  await dialog.getByRole("button", { name: "Launch run" }).click();
  await expect(dialog).toBeHidden();
  await expect(run).toBeVisible({ timeout: 30_000 });
  await expect(page.getByText("Case Results")).toBeVisible();

  await page.reload();
  await assertRunVisible();
  // A reload alone passes with an in-memory store. Only a restart proves persistence.
  await restart("eval");
  await assertRunVisible();

  // The seeded baseline is preselected.
  await page.getByRole("tab", { name: "Compare" }).click();
  await page.getByRole("combobox", { name: "Candidate run" }).click();
  await page.getByRole("option", { name: "Journey run" }).click();
  await expect(page.getByText("Run KPI Deltas")).toBeVisible();
  const compareChart = page.getByRole("img", { name: "Per-scorer baseline vs candidate comparison" });
  await expect(compareChart).toBeVisible();
  const compareBars = await compareChart.locator("rect").evaluateAll((rects) =>
    rects.map((rect) => ({
      height: Number(rect.getAttribute("height")),
      rx: Number(rect.getAttribute("rx")),
    })),
  );
  expect(compareBars.length).toBeGreaterThan(0);
  expect(compareBars.every((bar) => bar.height === 10 && bar.rx === 3)).toBe(true);
  await checkA11y("eval");
});

test("asks the copilot in the sidebar", async ({ page, open, checkA11y }) => {
  const launcher = page.getByRole("button", { name: "Open Eval Copilot" });
  const sidebar = page.getByRole("complementary", { name: "Eval Copilot" });
  await open("eval");

  await launcher.click();
  await expect(sidebar).toBeVisible();
  await sendChat(page, "List the datasets");
  await expect(sidebar.getByRole("log").getByText("2 datasets")).toBeVisible();
  await checkA11y("eval");
  await sidebar.getByRole("button", { name: "Close assistant" }).click();
  await expect(sidebar).toHaveCount(0);
  await expect(launcher).toBeFocused();
});

test("syncs tasks and works over tRPC", async ({ page, open, checkA11y }) => {
  const runs = page.waitForResponse((response) => response.url().includes("/api/trpc/") && response.url().includes("eval.") && response.ok());
  await open("eval");

  await page.getByRole("combobox", { name: "Evaluation transport" }).click();
  await page.getByRole("option", { name: "Typed tRPC" }).click();
  await runs;
  await expect(page.getByText("Recent Runs")).toBeVisible();
  await page.getByRole("button", { name: /^Sync SQLite Todos/ }).click();
  await expect(page.getByText(/^12 added/)).toBeVisible();

  await page.getByRole("tab", { name: "Datasets" }).click();
  await page.getByRole("button", { name: "New dataset" }).click();
  const dialog = page.getByRole("dialog", { name: "Create Dataset" });
  await dialog.getByLabel("Dataset name").fill("Journey dataset");
  await dialog.getByRole("button", { name: "Create dataset" }).click();
  await expect(dialog).toBeHidden();
  await expect(page.getByRole("button", { name: /Journey dataset/ })).toBeVisible();
  await page.getByRole("button", { name: /Task Magic Capture/ }).click();
  const download = page.waitForEvent("download");
  await page.getByRole("button", { name: "Export JSONL" }).click();
  expect((await download).suggestedFilename()).toMatch(/\.jsonl$/);

  await page.getByRole("tab", { name: "Scorers" }).click();
  await page.getByRole("button", { name: /^Structured response/ }).click();
  await expect(page.getByText("Live Scorer Preview")).toBeVisible();
  await checkA11y("eval");
});

test("explains, previews and tunes a custom scorer", async ({ page, open, restart, checkA11y }) => {
  const openScorer = async () => {
    await page.getByRole("tab", { name: "Scorers" }).click();
    await page.getByRole("button", { name: /^Capture triage quality/ }).click();
  };
  const inspector = page.getByRole("region", { name: "How this scorer grades" });
  const maxWords = page.getByLabel("Maximum title words", { exact: true });
  const result = page.getByRole("status", { name: "Preview result" });
  const preview = () => page.getByRole("button", { name: "Preview scorer" }).click();

  await open("eval");
  await openScorer();
  await expect(inspector.getByText("Titles are short and specific")).toBeVisible();
  const source = page.locator("[data-scorer-source]");
  await page.getByRole("button", { name: "Source: Capture triage quality" }).click();
  await expect(source).toContainText("capture-triage-quality.ts");
  await expect(source).toContainText("export default defineCustomScorer({");
  await expect(source.locator("input, textarea, [contenteditable]")).toHaveCount(0);
  await checkA11y("eval");

  await page.getByRole("button", { name: "Load example" }).click();
  await preview();
  await expect(result).toContainText("5 of 5 checks passed.");
  await maxWords.fill("3");
  await preview();
  await expect(result).toContainText("Failed: Titles are short and specific.");
  await checkA11y("eval");

  const saved = page.waitForResponse((r) => r.url().endsWith("/scorers") && r.request().method() === "POST" && r.ok());
  await page.getByRole("button", { name: "Save scorer" }).click();
  await saved;
  await restart("eval");
  await openScorer();
  await expect(maxWords).toHaveValue("3");

  await page.getByRole("combobox", { name: "Evaluation transport" }).click();
  await page.getByRole("option", { name: "Typed tRPC" }).click();
  await openScorer();
  await expect(inspector).toBeVisible();
  await expect(maxWords).toHaveValue("3");
});

test("shows real code for every scorer and from a run result", async ({ page, open }) => {
  const source = page.locator("[data-scorer-source]");
  await open("eval");
  await page.getByRole("tab", { name: "Scorers" }).click();
  for (const [name, text] of [
    ["Structured response", "pelenloth-output-schema.ts"],
    ["Under 15 seconds", "scoreLatencyBudget"],
    ["Refusal and privacy", "scoreGuardrailCompliance"],
    ["Key details", "scoreContains"],
    ["Capture triage quality", "capture-triage-quality.ts"],
    ["Contact privacy", "contact-privacy.ts"],
    ["Cost per task", "scoreCostBudget"],
    ["Reference alignment", "createLlmJudgeScorer"],
  ] as const) {
    await page.getByRole("button", { name: new RegExp(`^${name}`) }).click();
    await page.getByRole("button", { name: /^Source: / }).click();
    await expect(source).toContainText(text);
  }

  await page.getByRole("tab", { name: "Runs" }).click();
  const row = page.locator('[data-eval-scorer-row][data-scorer-id="contact-privacy"]');
  await row.getByRole("button", { name: "Source: Contact privacy" }).click();
  await expect(row.locator("[data-scorer-source]")).toContainText("contact-privacy.ts");
  await expect(page.getByText("Source changed since this run")).toHaveCount(0);
});

test("records a human review for the local user and keeps it", async ({ page, open, restart }) => {
  const openReview = async () => {
    await page.getByRole("tab", { name: "Runs" }).click();
    await expect(page.getByText("Case Results")).toBeVisible();
  };
  const notes = page.getByPlaceholder(/^Add qualitative review notes/);
  await open("eval");
  await openReview();
  await page.getByRole("group", { name: "Human verdict" }).getByRole("button", { name: "Fail" }).click();
  await notes.fill("Journey note");
  const saved = page.waitForResponse((r) => r.url().endsWith("/reviews") && r.request().method() === "POST");
  await page.getByRole("button", { name: "Save review" }).click();
  expect(await (await saved).json()).toMatchObject({ reviewerId: "local", verdict: "fail", notes: "Journey note" });

  await restart("eval");
  await openReview();
  await expect(notes).toHaveValue("Journey note");
});
