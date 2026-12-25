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

test("pins a live model, then disables and re-enables it", async ({ page, open, restart, checkA11y }) => {
  const row = page.getByRole("button", { name: /pelenloth-reasoning-v1/ });
  const control = page.getByRole("switch", { name: "Enable pelenloth-reasoning-v1 from pelenloth-local" });
  const pinned = page.getByText("Chat is pinned to pelenloth-reasoning-v1");
  await open("settings");

  await row.click();
  await page.getByRole("button", { name: "Save Override" }).click();
  await expect(pinned).toBeVisible();
  await expect(page.getByText("Active model unavailable")).toHaveCount(0);
  await expect(control).toHaveAttribute("aria-disabled", "true");
  await expect(control).toHaveAccessibleDescription("Used by the active model override.");
  await checkA11y("settings");

  await page.getByRole("button", { name: "Reset to Defaults", exact: true }).click();
  await expect(pinned).toHaveCount(0);
  await control.click();
  await expect(page.getByText("pelenloth-reasoning-v1 disabled.")).toBeAttached();
  await expect(row).toHaveCount(0);

  await restart("settings");
  await expect(control).toHaveAttribute("aria-checked", "false");
  await expect(row).toHaveCount(0);
  await control.click();
  await expect(row).toBeVisible();
  await checkA11y("settings");
});

test("changes the UI language, persists across reload, and syncs html lang", async ({ page, open, checkA11y }) => {
  await open("settings");

  const trigger = page.getByRole("button", { name: /^Language:/ });
  await expect(trigger).toBeVisible();
  await expect(trigger).toContainText("English");

  await trigger.click();
  const search = page.getByRole("combobox", { name: "Search languages…" });
  await expect(search).toBeFocused();
  await search.fill("francais");
  await page.getByRole("option", { name: /Français/ }).click();

  await expect(trigger).toContainText("Français");
  await expect.poll(() => page.evaluate(() => document.documentElement.lang)).toBe("fr");
  await checkA11y("settings");

  await page.reload();
  await expect(page.getByRole("button", { name: /^Language:/ })).toContainText("Français");
  await expect.poll(() => page.evaluate(() => document.documentElement.lang)).toBe("fr");

  // Reset back to English
  await page.getByRole("button", { name: /^Language:/ }).click();
  await page.getByRole("combobox", { name: "Search languages…" }).fill("english");
  await page.getByRole("option", { name: /English/ }).click();
  await expect(page.getByRole("button", { name: /^Language:/ })).toContainText("English");
  await expect.poll(() => page.evaluate(() => document.documentElement.lang)).toBe("en");
});
