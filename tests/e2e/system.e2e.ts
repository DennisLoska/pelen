import { expect, test } from "./fixture.js";

test.use({ scenario: "default" });
test("shows live telemetry and the workspace database", async ({ page, open, checkA11y }) => {
  await open("system");

  for (const name of ["CPU", "Memory", "Storage"]) {
    await expect(page.getByRole("heading", { level: 3, name, exact: true })).toBeVisible();
  }
  // The first sample draws two points. Rates, such as disk throughput, need a later one.
  const cpu = page.locator("section").filter({ has: page.getByRole("heading", { level: 3, name: "CPU", exact: true }) });
  await expect.poll(async () => (await cpu.locator("polyline").getAttribute("points"))?.split(" ").length).toBeGreaterThan(2);
  await expect(page.getByRole("progressbar", { name: "Memory usage", exact: true })).toBeVisible();
  await expect(page.getByRole("heading", { name: "SQLite database" })).toBeVisible();
  await expect(page.getByRole("row", { name: /^todos 12$/ })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Pelen capability spectrum" })).toBeVisible();
  await checkA11y("system");
});
