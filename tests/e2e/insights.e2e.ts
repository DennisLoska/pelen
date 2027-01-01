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
  expect(priorityBarWidths.every((w) => w === 8)).toBe(true);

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

  const minimalAudio = gallery.getByRole("group", { name: "Audio player: Anchor of the Soul (Minimal)" });
  await expect(minimalAudio).toBeVisible();
  const minimalRowCheck = await minimalAudio.evaluate((root) => {
    const rootRect = root.getBoundingClientRect();
    const play = root.querySelector<HTMLElement>('button[aria-label="Play audio"]');
    const slider = root.querySelector<HTMLElement>('[role="slider"]');
    const rate = root.querySelector<HTMLElement>('button[aria-label^="Playback rate"]');
    const mute = root.querySelector<HTMLElement>('button[aria-label="Mute audio"]');
    const download = root.querySelector<HTMLElement>('a[download]');
    if (!play || !slider || !rate || !mute || !download) return null;
    const boxes = [play, slider, rate, mute, download].map((el) => el.getBoundingClientRect());
    const centers = boxes.map((box) => box.top + box.height / 2);
    const maxCenterDrift = Math.max(...centers) - Math.min(...centers);
    const strictlyOrdered = boxes.every((box, i) => i === 0 || boxes[i - 1]!.right <= box.left + 1);
    const fitsInside = boxes.every((box) => box.left >= rootRect.left - 1 && box.right <= rootRect.right + 1);
    return {
      height: rootRect.height,
      sliderWidth: boxes[1]!.width,
      maxCenterDrift,
      strictlyOrdered,
      fitsInside,
    };
  });
  expect(minimalRowCheck).not.toBeNull();
  expect(minimalRowCheck!.height).toBeLessThanOrEqual(60);
  expect(minimalRowCheck!.sliderWidth).toBeGreaterThan(40);
  expect(minimalRowCheck!.maxCenterDrift).toBeLessThanOrEqual(3);
  expect(minimalRowCheck!.strictlyOrdered).toBe(true);
  expect(minimalRowCheck!.fitsInside).toBe(true);

  const reducedMotion = await page.evaluate(
    () => window.matchMedia("(prefers-reduced-motion: reduce)").matches,
  );

  await minimalAudio.getByRole("button", { name: "Play audio" }).click();
  await expect(minimalAudio.getByRole("button", { name: "Pause audio" })).toBeVisible();
  await expect(minimalAudio).toHaveAttribute("data-playing", "true");
  expect(
    await minimalAudio
      .locator("[data-waveform-bar]")
      .first()
      .evaluate((el) => window.getComputedStyle(el).animationName),
  ).toBe(reducedMotion ? "none" : "pelen-audio-wave");
  await expect
    .poll(() =>
      minimalAudio.locator("audio").evaluate((el: HTMLAudioElement) => el.currentTime),
    )
    .toBeGreaterThan(0);
  await minimalAudio.getByRole("button", { name: "Pause audio" }).click();
  await expect(minimalAudio.getByRole("button", { name: "Play audio" })).toBeVisible();
  await expect(minimalAudio).toHaveAttribute("data-playing", "false");

  const audioCard = gallery.getByRole("article").filter({
    has: page.getByRole("heading", { level: 3, name: "Anchor of the Soul" }),
  });
  const gridAudioPlay = audioCard.getByRole("button", { name: "Play Anchor of the Soul" });
  await gridAudioPlay.click();
  const gridAudioPause = audioCard.getByRole("button", { name: "Pause Anchor of the Soul" });
  await expect(gridAudioPause).toBeVisible();
  await expect(audioCard.locator("[data-audio-waveform]")).toHaveAttribute("data-playing", "true");
  expect(
    await audioCard
      .locator("[data-waveform-bar]")
      .first()
      .evaluate((el) => window.getComputedStyle(el).animationName),
  ).toBe(reducedMotion ? "none" : "pelen-audio-wave");
  await expect
    .poll(() =>
      audioCard.locator("audio").evaluate((el: HTMLAudioElement) => el.currentTime),
    )
    .toBeGreaterThan(0);
  await gridAudioPause.click();
  await expect(gridAudioPlay).toBeVisible();
  await expect(audioCard.locator("[data-audio-waveform]")).toHaveAttribute("data-playing", "false");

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
  for (const name of ["Play video", "Skip back 10 seconds", "Skip forward 10 seconds", "Unmute video", "Video settings", "Fullscreen"]) {
    const box = (await player.getByRole("button", { name }).boundingBox())!;
    expect(box.width).toBeGreaterThanOrEqual(44);
    expect(box.height).toBeGreaterThanOrEqual(44);
    expect(box.x + box.width).toBeLessThanOrEqual(frame.x + frame.width);
  }
  await page.mouse.click(frame.x + frame.width / 2, frame.y + frame.height / 2);
  await expect(player.getByRole("button", { name: "Pause video" })).toBeVisible();
  await page.mouse.click(frame.x + frame.width / 2, frame.y + frame.height / 2);
  await expect(player.getByRole("button", { name: "Play video" })).toBeVisible();

  const minimalAudio = page.getByRole("group", { name: "Audio player: Anchor of the Soul (Minimal)" });
  await minimalAudio.scrollIntoViewIfNeeded();
  const mobileRow = await minimalAudio.evaluate((root) => {
    const rootRect = root.getBoundingClientRect();
    const play = root.querySelector<HTMLElement>('button[aria-label="Play audio"]');
    const slider = root.querySelector<HTMLElement>('[role="slider"]');
    const rate = root.querySelector<HTMLElement>('button[aria-label^="Playback rate"]');
    const mute = root.querySelector<HTMLElement>('button[aria-label="Mute audio"]');
    const download = root.querySelector<HTMLElement>('a[download]');
    if (!play || !slider || !rate || !mute || !download) return null;
    const boxes = [play, slider, rate, mute, download].map((el) => el.getBoundingClientRect());
    const centers = boxes.map((box) => box.top + box.height / 2);
    return {
      height: rootRect.height,
      sliderWidth: boxes[1]!.width,
      maxCenterDrift: Math.max(...centers) - Math.min(...centers),
      strictlyOrdered: boxes.every((box, i) => i === 0 || boxes[i - 1]!.right <= box.left + 1),
      fitsInside: boxes.every((box) => box.left >= rootRect.left - 1 && box.right <= rootRect.right + 1),
      noHorizontalOverflow: root.scrollWidth <= root.clientWidth + 1,
    };
  });
  expect(mobileRow).not.toBeNull();
  expect(mobileRow!.height).toBeLessThanOrEqual(60);
  expect(mobileRow!.sliderWidth).toBeGreaterThan(40);
  expect(mobileRow!.maxCenterDrift).toBeLessThanOrEqual(3);
  expect(mobileRow!.strictlyOrdered).toBe(true);
  expect(mobileRow!.fitsInside).toBe(true);
  expect(mobileRow!.noHorizontalOverflow).toBe(true);
});

test("draws thin bars at one chart unit per pixel at desktop and phone width", async ({ page, open }) => {
  for (const width of [1280, 390]) {
    await page.setViewportSize({ width, height: 844 });
    await open("insights");
    for (const [name, edge] of [["Tasks by status", "height"], ["Tasks by priority", "width"]] as const) {
      const chart = page.getByRole("img", { name });
      await expect
        .poll(() => chart.evaluate((svg) => svg.getBoundingClientRect().width / Number(svg.getAttribute("width"))))
        .toBeCloseTo(1, 2);
      // A zero value draws nothing, so only rects with an area have a thickness to measure.
      const bars = await chart
        .locator('rect:not([width="0"])')
        .evaluateAll((rects, side) => rects.map((rect) => rect.getBoundingClientRect()[side as "width" | "height"]), edge);
      expect(bars.length).toBeGreaterThan(0);
      for (const bar of bars) expect(bar).toBeCloseTo(8, 0);
    }
  }
});

test("hides the fullscreen video controls while the pointer is still", async ({ page, open }) => {
  await open("insights");
  const player = page.getByRole("group", { name: "Video player", exact: true });
  await player.scrollIntoViewIfNeeded();
  const video = player.locator("video");
  await player.getByRole("button", { name: "Fullscreen" }).click();
  await expect(player.getByRole("button", { name: "Exit fullscreen" })).toBeVisible();
  await player.getByRole("button", { name: "Skip forward 10 seconds" }).click();
  await expect.poll(() => video.evaluate((el: HTMLVideoElement) => el.currentTime)).toBeGreaterThan(4);
  await player.getByRole("button", { name: "Skip back 10 seconds" }).click();
  await expect.poll(() => video.evaluate((el: HTMLVideoElement) => el.currentTime)).toBeLessThan(1);

  await player.getByRole("button", { name: "Play video" }).click();
  await expect(player).toHaveAttribute("data-controls", "visible");
  await expect(player).toHaveAttribute("data-controls", "hidden", { timeout: 4000 });
  await expect(video).toHaveCSS("cursor", "none");
  await page.mouse.move(200, 200);
  await expect(player).toHaveAttribute("data-controls", "visible");
});

test.describe("on a touch screen", () => {
  test.use({ hasTouch: true });

  test("spends the first tap on hidden video controls on revealing them", async ({ page, open }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await open("insights");
    const player = page.getByRole("group", { name: "Video player", exact: true });
    // Looping keeps the clip playing, so the controls stay hidden for as long as the taps take.
    await player.locator("video").evaluate((el: HTMLVideoElement) => {
      el.loop = true;
    });
    await player.scrollIntoViewIfNeeded();
    const mute = (await player.getByRole("button", { name: "Unmute video" }).boundingBox())!;
    const tapMute = () => page.touchscreen.tap(mute.x + mute.width / 2, mute.y + mute.height / 2);
    await player.getByRole("button", { name: "Play video" }).tap();
    await expect(player).toHaveAttribute("data-controls", "hidden", { timeout: 5000 });

    await tapMute();
    await expect(player).toHaveAttribute("data-controls", "visible");
    await expect(player.getByRole("button", { name: "Unmute video" })).toBeVisible();
    await tapMute();
    await expect(player.getByRole("button", { name: "Mute video", exact: true })).toBeVisible();
  });
});

test("keeps a chart inside its panel when the window shrinks", async ({ page, open }) => {
  await open("insights");
  const chart = page.getByRole("img", { name: "Tasks by status" });
  await expect(chart).toBeVisible();
  for (const width of [390, 1280, 390]) {
    await page.setViewportSize({ width, height: 844 });
    await expect
      .poll(() =>
        chart.evaluate((svg) => {
          const panel = svg.closest("section")!.getBoundingClientRect();
          const drawn = svg.getBoundingClientRect();
          return drawn.right <= panel.right && drawn.width > panel.width * 0.7 && panel.right <= window.innerWidth;
        }),
      )
      .toBe(true);
  }
});
