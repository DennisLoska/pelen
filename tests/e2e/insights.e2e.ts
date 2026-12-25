import { expect, test } from "./fixture.js";

test.use({ scenario: "default" });
test("briefs on the workspace and opens a focus task", async ({ page, open, checkA11y }) => {
  const briefing = page.locator("section").filter({ has: page.getByRole("heading", { level: 2, name: "AI Daily Briefing" }) });
  await open("insights");

  await briefing.getByRole("button", { name: "Generate briefing" }).click();
  const headline = briefing.getByRole("heading", { level: 3, name: /^Start with / });
  await expect(headline).toBeVisible();
  await expect(briefing.getByRole("button", { name: "Refresh briefing" })).toBeVisible();

  await expect(page.getByRole("img", { name: "Tasks by status" })).toBeVisible();
  await expect(page.getByRole("img", { name: "Tasks by priority" })).toBeVisible();
  const velocity = page.getByRole("img", { name: "Tasks completed per day over the past 14 days" });
  await expect.poll(() => velocity.evaluate((image: HTMLImageElement) => image.naturalWidth)).toBeGreaterThan(0);

  const gallery = page.locator("section").filter({ has: page.getByRole("heading", { level: 2, name: "Media Gallery" }) });
  await expect(gallery).toBeVisible();
  const poppyImg = gallery.getByRole("img", { name: "Poppy Meadow · Watercolor Path" });
  await expect.poll(() => poppyImg.evaluate((image: HTMLImageElement) => image.naturalWidth)).toBeGreaterThan(0);
  await gallery.getByRole("button", { name: "Video settings" }).click();
  await expect(gallery.getByRole("menu", { name: "Video settings menu" })).toBeVisible();
  await gallery.getByRole("button", { name: "Video settings" }).click();
  await gallery.getByRole("button", { name: "Open Poppy Meadow · Watercolor Path" }).click();
  const lightbox = page.getByRole("dialog", { name: "Poppy Meadow · Watercolor Path" });
  await expect(lightbox).toBeVisible();
  await lightbox.getByRole("button", { name: "Close image viewer" }).click();
  await expect(lightbox).toBeHidden();

  await checkA11y("insights");

  const focus = (await headline.innerText()).replace(/^Start with /, "");
  await briefing.getByRole("button", { name: focus, exact: true }).click();
  const inspector = page.getByRole("dialog", { name: "Task inspector" });
  await expect(inspector).toBeVisible();
  await expect(inspector.getByLabel("Title", { exact: true })).toHaveValue(focus);
});
