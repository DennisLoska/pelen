import { expect, test } from "./fixture.js";

test.use({ scenario: "default" });
test("launches a run and keeps it", async ({ page, open, restart, checkA11y }) => {
  const run = page.getByRole("button", { name: /Journey run[\s\S]*completed/ });
  const assertRunVisible = async () => {
    await expect(page.getByRole("tab", { name: "Overview" })).toHaveAttribute("aria-selected", "true");
    await expect(page.getByText("Recent Runs")).toBeVisible();
    await expect(run).toBeVisible();
  };
  await open("eval");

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
  await checkA11y("eval");
});
