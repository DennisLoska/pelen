import { expect, sendChat, test } from "./fixture.js";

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

test("captures, triages and breaks down tasks with AI", async ({ page, open }) => {
  const title = "Call the printer";
  await open("tasks");

  await page.getByRole("textbox", { name: "Capture tasks" }).fill(`${title} tomorrow p1 15m`);
  await page.getByRole("button", { name: "Instant Capture" }).click();
  const card = page.getByRole("article").filter({ hasText: title });
  await expect(card).toBeVisible();

  await page.getByRole("button", { name: "AI Triage Backlog" }).click();
  const triage = page.getByRole("dialog", { name: "AI Triage Backlog" });
  await triage.getByRole("button", { name: "Apply Triage" }).click();
  await expect(triage).toBeHidden();

  await card.getByRole("button", { name: "Break down" }).click();
  const inspector = page.getByRole("dialog", { name: "Task inspector" });
  await expect(inspector.getByText("Execution plan")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(inspector).toBeHidden();

  await page.getByRole("tab", { name: "Table" }).click();
  await expect(page.getByRole("row").filter({ hasText: title })).toContainText("To do");
});

test("asks the assistant in the sidebar", async ({ page, open, checkA11y }) => {
  const launcher = page.getByRole("button", { name: "Open assistant" });
  const sidebar = page.getByRole("complementary", { name: "Pelenloth AI" });
  const main = page.getByRole("main");
  await open("tasks");
  await expect(sidebar).toHaveCount(0);

  const viewport = page.viewportSize()!;
  const isDesktop = viewport.width >= 768;
  const closedMainBox = (await main.boundingBox())!;

  await launcher.click();
  await expect(sidebar).toBeVisible();
  await expect(sidebar).toHaveAttribute("data-mode", "push");
  await expect(launcher).toHaveCount(0);

  if (isDesktop) {
    // Wait for the 200ms slide-in and push transition to finish at the resting 420px position
    await expect.poll(async () => {
      const mainBox = await main.boundingBox();
      const sidebarBox = await sidebar.boundingBox();
      if (!mainBox || !sidebarBox) return false;
      return (
        Math.abs(sidebarBox.x - (viewport.width - 420)) <= 2 &&
        Math.abs((mainBox.x + mainBox.width) - sidebarBox.x) <= 2
      );
    }).toBe(true);

    const pushedOverflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    expect(pushedOverflow).toBeLessThanOrEqual(1);

    // Pointer drag resizes live without transition lag and keeps main/sidebar edges aligned
    const separator = sidebar.getByRole("separator", { name: "Resize assistant" });
    const sepBox = (await separator.boundingBox())!;
    const startX = sepBox.x + sepBox.width / 2;
    const midY = sepBox.y + sepBox.height / 2;
    await page.mouse.move(startX, midY);
    await page.mouse.down();
    await page.mouse.move(startX - 80, midY, { steps: 4 });
    expect(await page.evaluate(() => document.documentElement.dataset.pelenChatResizing)).toBe("true");
    await page.mouse.up();
    expect(await page.evaluate(() => document.documentElement.dataset.pelenChatResizing)).toBeUndefined();
    await expect.poll(async () => {
      const mainBox = await main.boundingBox();
      const sidebarBox = await sidebar.boundingBox();
      if (!mainBox || !sidebarBox) return false;
      return sidebarBox.width >= 490 && Math.abs((mainBox.x + mainBox.width) - sidebarBox.x) <= 2;
    }).toBe(true);

    // Double-click resets back to default width, then keyboard resize widens smoothly
    await separator.dblclick();
    await expect.poll(async () => {
      const mainBox = await main.boundingBox();
      const sidebarBox = await sidebar.boundingBox();
      if (!mainBox || !sidebarBox) return false;
      return Math.abs(sidebarBox.width - 420) <= 2 && Math.abs((mainBox.x + mainBox.width) - sidebarBox.x) <= 2;
    }).toBe(true);

    await separator.focus();
    await page.keyboard.press("Shift+ArrowLeft");
    await expect.poll(async () => {
      const mainBox = await main.boundingBox();
      const sidebarBox = await sidebar.boundingBox();
      if (!mainBox || !sidebarBox) return false;
      return sidebarBox.width >= 480 && Math.abs((mainBox.x + mainBox.width) - sidebarBox.x) <= 2;
    }).toBe(true);

    await separator.dblclick();
    await expect.poll(async () => {
      const mainBox = await main.boundingBox();
      const sidebarBox = await sidebar.boundingBox();
      if (!mainBox || !sidebarBox) return false;
      return Math.abs(sidebarBox.width - 420) <= 2 && Math.abs((mainBox.x + mainBox.width) - sidebarBox.x) <= 2;
    }).toBe(true);
  } else {
    // Mobile (< md) falls back to full-width overlay drawer without publishing push inset
    const inset = await page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue("--pelen-chat-inset").trim());
    expect(inset === "" || inset === "0px").toBe(true);
    const sidebarBox = (await sidebar.boundingBox())!;
    expect(sidebarBox.width).toBeCloseTo(viewport.width, 0);
  }

  await sendChat(page, "Break down Send the beta access links");
  await expect(sidebar.getByRole("log").getByText("Send the beta access links", { exact: true })).toBeVisible();
  await checkA11y("tasks");

  await sidebar.getByRole("button", { name: "Close assistant" }).click();
  await expect(sidebar).toHaveCount(0);
  await expect(launcher).toBeFocused();

  if (isDesktop) {
    await expect.poll(async () => {
      const restoredBox = await main.boundingBox();
      return Math.abs((restoredBox?.width ?? 0) - closedMainBox.width);
    }).toBeLessThanOrEqual(2);
  }
});

test("changes the theme and keeps it", async ({ page, open }) => {
  const html = page.locator("html");
  await open("tasks");
  await page.getByRole("button", { name: "Change theme" }).click();
  await page.getByRole("radio", { name: "Tokyo Night" }).click();
  await expect(html).toHaveAttribute("data-theme", "tokyo-night");
  await page.reload();
  await expect(html).toHaveAttribute("data-theme", "tokyo-night");
});

test("keeps the desktop sidebar full-height, theme footer labeled, and all five Kanban lanes visible", async ({ page, open }) => {
  await open("tasks");
  const viewport = page.viewportSize();
  expect(viewport).not.toBeNull();
  if (!viewport || viewport.width < 1280) return;

  const aside = page.locator("aside");
  await expect(aside).toBeVisible();
  await expect(aside.getByText("Theme", { exact: true })).toBeVisible();
  await expect(aside.getByRole("button", { name: "Change theme" })).toBeVisible();

  const doneLane = page.locator("section").filter({
    has: page.getByRole("heading", { level: 2, name: /^Done\s*\d+$/ }),
  });
  await expect(page.getByRole("region", { name: "Workspace metrics" })).toBeVisible();
  await expect(doneLane.getByRole("article").first()).toBeVisible();

  const metrics = await page.evaluate(() => {
    const asideEl = document.querySelector("aside");
    const rootEl = asideEl?.parentElement ?? null;
    const stickyEl = asideEl?.firstElementChild ?? null;
    const boardEl = document.querySelector(".board");
    return {
      rootHeight: rootEl?.getBoundingClientRect().height ?? 0,
      asideHeight: asideEl?.getBoundingClientRect().height ?? 0,
      stickyHeight: stickyEl?.getBoundingClientRect().height ?? 0,
      boardScrollWidth: boardEl?.scrollWidth ?? 0,
      boardClientWidth: boardEl?.clientWidth ?? 0,
    };
  });

  expect(metrics.rootHeight).toBeGreaterThan(viewport.height);
  expect(metrics.asideHeight).toBeGreaterThanOrEqual(metrics.rootHeight - 1);
  expect(metrics.stickyHeight).toBeLessThanOrEqual(viewport.height + 1);
  expect(metrics.boardScrollWidth).toBeLessThanOrEqual(metrics.boardClientWidth + 1);

  const doneBox = await doneLane.boundingBox();
  expect(doneBox).not.toBeNull();
  expect((doneBox?.x ?? 0) + (doneBox?.width ?? 0)).toBeLessThanOrEqual(viewport.width + 1);
});
