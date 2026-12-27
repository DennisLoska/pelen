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
  const priorityChart = page.getByRole("img", { name: "Tasks by priority" });
  await expect(priorityChart).toBeVisible();
  const priorityBarWidths = await priorityChart.locator("rect").evaluateAll((rects) =>
    rects.map((rect) => Number(rect.getAttribute("width"))),
  );
  expect(priorityBarWidths.length).toBeGreaterThan(0);
  expect(priorityBarWidths.every((w) => w === 34)).toBe(true);

  const completionBar = page.getByRole("progressbar", { name: "Completion progress" });
  await expect(completionBar).toBeVisible();
  await expect(completionBar).toHaveAttribute("aria-valuetext", /^\d+%$/);
  const completedCountBar = page.getByRole("progressbar", { name: "Tasks completed" });
  await expect(completedCountBar).toBeVisible();
  await expect(completedCountBar).toHaveAttribute("aria-valuetext", /^\d+\/\d+$/);
  const activeWorkloadBar = page.getByRole("progressbar", { name: "Active workload share" });
  await expect(activeWorkloadBar).toBeVisible();
  await expect(activeWorkloadBar).toHaveAttribute("aria-valuetext", /^\d+\/\d+$/);

  const focusSchedule = briefing.locator('[data-orientation="vertical"]');
  await expect(focusSchedule).toBeVisible();
  const railGaps = await focusSchedule.evaluate((root) => {
    const items = Array.from(root.querySelectorAll("ol > li"));
    const gaps: Array<{ topGap: number; bottomGap: number }> = [];
    for (let i = 0; i < items.length - 1; i += 1) {
      const node = items[i]?.querySelector("[data-sequence-node]");
      const rail = items[i]?.querySelector("[data-sequence-rail]");
      const nextNode = items[i + 1]?.querySelector("[data-sequence-node]");
      if (!node || !rail || !nextNode) continue;
      const nRect = node.getBoundingClientRect();
      const rRect = rail.getBoundingClientRect();
      const nextRect = nextNode.getBoundingClientRect();
      gaps.push({
        topGap: Math.abs(rRect.top - nRect.bottom),
        bottomGap: Math.abs(nextRect.top - rRect.bottom),
      });
    }
    return gaps;
  });
  expect(railGaps.length).toBeGreaterThan(0);
  for (const gap of railGaps) {
    expect(gap.topGap).toBeLessThanOrEqual(1);
    expect(gap.bottomGap).toBeLessThanOrEqual(1);
  }
  const velocity = page.getByRole("img", { name: "Tasks completed per day over the past 14 days" });
  await expect.poll(() => velocity.evaluate((image: HTMLImageElement) => image.naturalWidth)).toBeGreaterThan(0);

  const gallery = page.locator("section").filter({ has: page.getByRole("heading", { level: 2, name: "Media Gallery" }) });
  await expect(gallery).toBeVisible();
  const poppyImg = gallery.getByRole("img", { name: "Poppy Meadow · Watercolor Path" });
  await expect.poll(() => poppyImg.evaluate((image: HTMLImageElement) => image.naturalWidth)).toBeGreaterThan(0);
  await gallery.getByRole("button", { name: "Video settings" }).click();
  await expect(page.getByRole("dialog", { name: "Video settings menu" })).toBeVisible();
  await gallery.getByRole("button", { name: "Video settings" }).click();
  await gallery.getByRole("button", { name: "Open Poppy Meadow · Watercolor Path" }).click();
  const lightbox = page.getByRole("dialog", { name: "Poppy Meadow · Watercolor Path" });
  await expect(lightbox).toBeVisible();
  await lightbox.getByRole("button", { name: "Close image viewer" }).click();
  await expect(lightbox).toBeHidden();

  const gridVideoPlay = gallery.getByRole("button", { name: "Play Autumn Forest · Watercolor" });
  await gridVideoPlay.click();
  const gridVideoPause = gallery.getByRole("button", { name: "Pause Autumn Forest · Watercolor" });
  await expect(gridVideoPause).toBeVisible();
  await gridVideoPause.click();
  await expect(gridVideoPlay).toBeVisible();

  const poppyCard = gallery.getByRole("article").filter({
    has: page.getByRole("heading", { level: 3, name: "Poppy Meadow · Watercolor Path" }),
  });
  const actions = poppyCard.getByRole("button", { name: "Actions for Poppy Meadow · Watercolor Path" });
  const metadata = poppyCard.getByRole("button", { name: "Metadata", exact: true });
  await metadata.click();
  await poppyCard.evaluate((card) => void Object.assign(card, { mountProbe: true }));
  await actions.click();
  await page.getByRole("menuitem", { name: "Flag for review" }).click();
  await expect(poppyCard.getByText("Cold-press watercolor landscape · Flagged")).toBeVisible();
  await expect(poppyCard.getByText("Needs review")).toBeVisible();
  await expect(metadata).toHaveAttribute("aria-expanded", "true");
  await expect(actions).toBeFocused();
  expect(await poppyCard.evaluate((card) => "mountProbe" in card)).toBe(true);
  await actions.click();
  await page.getByRole("menuitem", { name: "Clear review flag" }).click();
  await expect(poppyCard.getByText("Approved")).toBeVisible();

  await checkA11y("insights");

  const focus = (await headline.innerText()).replace(/^Start with /, "");
  await briefing.getByRole("button", { name: focus, exact: true }).click();
  const inspector = page.getByRole("dialog", { name: "Task inspector" });
  await expect(inspector).toBeVisible();
  await expect(inspector.getByLabel("Title", { exact: true })).toHaveValue(focus);
});

test("keeps the video controls at 44px on a phone", async ({ page, open }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await open("insights");
  const player = page.getByRole("group", { name: "Video player", exact: true });
  await player.scrollIntoViewIfNeeded();
  const frame = (await player.boundingBox())!;
  for (const name of ["Play video", "Unmute video", "Video settings", "Fullscreen"]) {
    const box = (await player.getByRole("button", { name }).boundingBox())!;
    expect(box.width).toBeGreaterThanOrEqual(44);
    expect(box.height).toBeGreaterThanOrEqual(44);
    expect(box.x + box.width).toBeLessThanOrEqual(frame.x + frame.width);
  }
  await page.mouse.click(frame.x + frame.width / 2, frame.y + frame.height / 2);
  await expect(player.getByRole("button", { name: "Pause video" })).toBeVisible();
  await page.mouse.click(frame.x + frame.width / 2, frame.y + frame.height / 2);
  await expect(player.getByRole("button", { name: "Play video" })).toBeVisible();
});
