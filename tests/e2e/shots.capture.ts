import { join } from "node:path";
import type { Page } from "@playwright/test";
import { SURFACES, type SurfaceId } from "../../scripts/lib/verification-matrix.mjs";
import { expect, sendChat, settle, test } from "./fixture.js";

// Captures also run against an older base, so they check as little as possible.
test.use({ strict: false });

const shotsDir = process.env.PELEN_VERIFY_SHOTS_DIR;
const requested = (process.env.PELEN_VERIFY_SHOTS ?? "").split(",");

/** Brings a surface into the state worth looking at, waiting for loaded content instead of skeletons. */
const ready: Record<SurfaceId, (page: Page) => Promise<void>> = {
  async tasks(page) {
    await expect(page.getByRole("article").first()).toBeVisible();
    await expect(page.getByRole("region", { name: "Workspace metrics" })).toBeVisible();
  },
  async chat(page) {
    const question = "Show my overdue tasks";
    await sendChat(page, question);
    await expect(page.getByRole("log").getByRole("heading", { name: "Overdue tasks · 1" })).toBeVisible();
    if ((page.viewportSize()?.width ?? 0) >= 1280) {
      await expect(
        page.getByRole("navigation", { name: "Conversations" }).getByRole("button", { name: question, exact: true }),
      ).toBeVisible();
    }
  },
  async insights(page) {
    await expect(page.getByRole("img", { name: "Tasks by status" })).toBeVisible();
    await expect(page.getByRole("img", { name: "Tasks by priority" })).toBeVisible();
    const velocity = page.getByRole("img", { name: "Tasks completed per day over the past 14 days" });
    await expect(velocity).toBeVisible();
    await expect.poll(() => velocity.evaluate((image: HTMLImageElement) => image.naturalWidth)).toBeGreaterThan(0);
  },
  async eval(page) {
    await expect(page.getByRole("tab", { name: "Overview" })).toBeVisible();
    await expect(page.getByRole("heading", { level: 3, name: "Recent Runs", exact: true })).toBeVisible();
    await expect(page.getByRole("button", { name: /\bcompleted\b/i }).first()).toBeVisible();
  },
  async settings(page) {
    await expect(page.getByRole("button", { name: /pelenloth-fast-v1/ })).toBeVisible();
    await expect(page.getByRole("button", { name: "Save Override", exact: true })).toBeVisible();
    const providersCard = page
      .locator("div")
      .filter({ has: page.getByRole("heading", { level: 3, name: "Providers", exact: true }) })
      .filter({ has: page.getByRole("list") })
      .last();
    await expect(
      providersCard.getByRole("listitem").filter({ hasText: "pelenloth-local" }).filter({ hasText: "ready" }),
    ).toBeVisible();
  },
  async system(page) {
    await expect(page.getByRole("progressbar", { name: "Memory usage", exact: true })).toBeVisible();
    await expect(page.getByRole("heading", { name: "SQLite database" })).toBeVisible();
    await expect(page.getByRole("row", { name: /^todos \d+$/ })).toBeVisible();
    await expect(page.getByRole("heading", { name: "Pelen capability spectrum" })).toBeVisible();
  },
};

/** Waits until a surface and the shell telemetry strip show loaded content instead of skeletons. */
export async function waitForSurfaceReady(page: Page, id: SurfaceId): Promise<void> {
  await ready[id](page);
  await expect(page.getByRole("button", { name: "Loading system telemetry" })).toHaveCount(0);
}

for (const { id } of SURFACES.filter((surface) => requested.includes(surface.id))) {
  test(`captures ${id}`, async ({ page, open, colorScheme, viewport }) => {
    if (!shotsDir) throw new Error("PELEN_VERIFY_SHOTS_DIR is not set");
    await open(id);
    await waitForSurfaceReady(page, id);
    await settle(page);
    await page.screenshot({
      path: join(shotsDir, `${id}-${colorScheme}-${viewport!.width}.png`),
      fullPage: true,
      animations: "disabled",
    });
  });
}
