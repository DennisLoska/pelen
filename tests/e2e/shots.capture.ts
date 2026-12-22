import { join } from "node:path";
import type { Page } from "@playwright/test";
import { SURFACES, type SurfaceId } from "../../scripts/lib/verification-matrix.mjs";
import { expect, sendChat, settle, test } from "./fixture.js";

// Captures also run against an older base, so they check as little as possible.
test.use({ strict: false });

const shotsDir = process.env.PELEN_VERIFY_SHOTS_DIR;
const requested = (process.env.PELEN_VERIFY_SHOTS ?? "").split(",");

/** Brings a surface into the state worth looking at. */
const ready: Record<SurfaceId, (page: Page) => Promise<unknown>> = {
  tasks: (page) => expect(page.getByRole("article").first()).toBeVisible(),
  chat: (page) => sendChat(page, "Show my overdue tasks"),
  insights: (page) => expect(page.getByRole("img", { name: "Tasks by status" })).toBeVisible(),
  eval: (page) => expect(page.getByRole("tab", { name: "Overview" })).toBeVisible(),
  settings: () => Promise.resolve(),
  system: (page) => expect(page.getByRole("progressbar", { name: "Memory usage", exact: true })).toBeVisible(),
};

for (const { id } of SURFACES.filter((surface) => requested.includes(surface.id))) {
  test(`captures ${id}`, async ({ page, open, colorScheme, viewport }) => {
    if (!shotsDir) throw new Error("PELEN_VERIFY_SHOTS_DIR is not set");
    await open(id);
    await ready[id](page);
    await settle(page);
    await page.screenshot({
      path: join(shotsDir, `${id}-${colorScheme}-${viewport!.width}.png`),
      fullPage: true,
      animations: "disabled",
    });
  });
}
