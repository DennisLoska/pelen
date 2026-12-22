import { expect, test } from "./fixture.js";

test.use({ scenario: "default" });
test("creates, completes and keeps a task", async ({ page, open, checkA11y }) => {
  const title = "Prepare the journey demo";
  const lane = (name: string) => page.locator("section").filter({
    has: page.getByRole("heading", { level: 2, name: new RegExp(`^${name}\\s*\\d+$`) }),
  });
  const card = (name: string) => lane(name).getByRole("article").filter({ hasText: title });
  await open("tasks");

  await page.getByRole("button", { name: "New Task" }).click();
  const dialog = page.getByRole("dialog", { name: "New task" });
  await dialog.getByLabel("Title", { exact: true }).fill(title);
  await dialog.getByRole("button", { name: "Create task" }).click();
  await expect(dialog).toBeHidden();
  await expect(card("Inbox")).toBeVisible();

  await page.reload();
  await expect(card("Inbox")).toBeVisible();
  // The input is visually hidden behind its styled control, so operate it like a keyboard user.
  await card("Inbox").getByRole("checkbox", { name: `Complete ${title}` }).press("Space");
  await expect(card("Done")).toBeVisible();
  await expect(card("Inbox")).toHaveCount(0);

  await page.reload();
  await expect(card("Done").getByRole("checkbox")).toBeChecked();
  await page.getByRole("searchbox", { name: "Search tasks" }).fill(title);
  await expect(page.getByRole("article")).toHaveCount(1);
  await checkA11y("tasks");
});
