import { expect, test } from "./fixture.js";

test.use({ scenario: "default" });
test("pins a model, keeps it and resets it", async ({ page, open, restart, checkA11y }) => {
  const pinned = page.getByText("Chat is pinned to pelenloth-fast-v1");
  await open("settings");

  await page.getByRole("button", { name: /pelenloth-fast-v1/ }).click();
  await page.getByRole("button", { name: "Save Override" }).click();
  await expect(pinned).toBeVisible();
  await page.reload();
  await expect(pinned).toBeVisible();
  // A reload alone passes with an in-memory store. Only a restart proves persistence.
  await restart("settings");
  await expect(pinned).toBeVisible();
  await checkA11y("settings");

  await page.getByRole("button", { name: "Reset to Defaults", exact: true }).click();
  await expect(pinned).toHaveCount(0);

  await page.getByRole("tab", { name: "Usage & Cost" }).click();
  await expect(page.getByRole("heading", { name: "Usage & cost" })).toBeVisible();
  await expect(page.getByText("Requests", { exact: true }).first()).toBeVisible();
  await checkA11y("settings");
});

test("shows the prompts and the packaged skills", async ({ page, open, checkA11y }) => {
  await open("settings");
  await page.getByRole("tab", { name: "Prompts & Guardrails" }).click();
  await expect(page.getByText("prompts/todo-assistant.md")).toBeVisible();
  await page.getByRole("tab", { name: "Pelen Skills" }).click();
  await page.getByRole("button", { name: "pelen-ui", exact: true }).click();
  await expect(page.getByRole("heading", { level: 2, name: "pelen-ui" })).toBeVisible();
  await checkA11y("settings");
});
