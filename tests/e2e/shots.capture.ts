import { join } from "node:path";
import type { Page } from "@playwright/test";
import { SURFACES } from "../../scripts/lib/verification-matrix.mjs";
import { expect, test, type PageGuard } from "./fixture.js";

// Captures also run against an older base and with every Seed Scenario, so they rely on structure, never on product copy.
test.use({ strict: false });

const shotsDir = process.env.PELEN_VERIFY_SHOTS_DIR;
const requested = (process.env.PELEN_VERIFY_SHOTS ?? "").split(",");
/** How the kit marks loading: skeletons, spinners and busy regions. */
const LOADING = ".animate-pulse, .animate-spin, [aria-busy=true], [data-indeterminate]";
const QUIET_MS = 500;
/** The telemetry strip of the shell: its values, and even its number of rows, differ in every run. */
const STRIP = ":has(> [data-metric])";

/** Boxes of all elements, ignoring transforms, once fonts and images are ready, or undefined while a loading indicator is visible. */
function measureLayout(loading: string): Promise<string | undefined> {
  const images = Array.from(document.images, (image) => {
    image.loading = "eager"; // A full-page capture also shows images that are still below the fold.
    return image.decode().catch(() => undefined); // A broken image is worth capturing.
  });
  return Promise.all([document.fonts.ready, ...images]).then(() => {
    if (Array.from(document.querySelectorAll(loading)).some((element) => element.checkVisibility())) return undefined;
    return Array.from(document.body.querySelectorAll<HTMLElement>("*"), (element) =>
      [element.offsetLeft, element.offsetTop, element.offsetWidth, element.offsetHeight].join()).join(" ");
  });
}

/** Waits until nothing is requested, loading or moving for a while, since one response often triggers the next request. */
async function waitUntilLoaded(page: Page, guard: PageGuard): Promise<void> {
  let previous: string | undefined;
  let since = Date.now();
  await expect.poll(async () => {
    const layout = await page.evaluate(measureLayout, LOADING);
    const requests = guard.pendingRequests();
    const moved = layout !== previous;
    previous = layout;
    if (moved || layout === undefined || requests.length > 0) since = Date.now();
    if (requests.length > 0) return `waiting for ${requests.join(", ")}`;
    if (layout === undefined) return "a loading indicator is visible";
    return Date.now() - since < QUIET_MS ? "the layout still changes" : "loaded";
  }, { timeout: 30_000, intervals: [100] }).toBe("loaded");
}

for (const { id } of SURFACES.filter((surface) => requested.includes(surface.id))) {
  test(`captures ${id}`, async ({ page, open, guard, colorScheme, viewport }) => {
    if (!shotsDir) throw new Error("PELEN_VERIFY_SHOTS_DIR is not set");
    await open(id);
    if (id === "chat") {
      const question = "Show my overdue tasks";
      await page.locator("textarea").last().fill(question);
      await page.keyboard.press("Enter");
      await expect(page.getByRole("log")).toContainText(question);
    }
    await waitUntilLoaded(page, guard);
    // On the system surface the telemetry is the content.
    const masked = id !== "system";
    await page.screenshot({
      path: join(shotsDir, `${id}-${colorScheme}-${viewport!.width}.png`),
      fullPage: true,
      animations: "disabled",
      mask: masked ? [page.locator(STRIP)] : [],
      maskColor: "#808080",
      style: masked ? `${STRIP} { height: 4rem !important; overflow: hidden !important; }` : "",
    });
  });
}
