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

test("drags the chat launcher within viewport bounds without accidentally opening chat", async ({ page, open }) => {
  const launcher = page.getByRole("button", { name: "Open assistant" });
  const sidebar = page.getByRole("complementary", { name: "Pelenloth AI" });
  await open("tasks");
  await expect(launcher).toBeVisible();
  await expect(sidebar).toHaveCount(0);

  const viewport = page.viewportSize()!;
  const initialBox = (await launcher.boundingBox())!;
  const startX = initialBox.x + initialBox.width / 2;
  const startY = initialBox.y + initialBox.height / 2;
  const targetX = Math.max(80, startX - Math.min(260, Math.floor(viewport.width * 0.45)));
  const targetY = Math.max(80, startY - Math.min(240, Math.floor(viewport.height * 0.35)));

  // Smooth pointer drag moves the launcher without opening the chat sidebar
  await page.mouse.move(startX, startY);
  await page.mouse.down();
  await page.mouse.move(targetX, targetY, { steps: 14 });
  await expect(launcher).toHaveAttribute("data-dragging", "true");
  await page.mouse.up();
  await expect(launcher).not.toHaveAttribute("data-dragging");
  await expect(sidebar).toHaveCount(0);

  const movedBox = (await launcher.boundingBox())!;
  expect(Math.abs(movedBox.x - initialBox.x)).toBeGreaterThan(60);
  expect(Math.abs(movedBox.y - initialBox.y)).toBeGreaterThan(60);
  expect(movedBox.x).toBeGreaterThanOrEqual(15);
  expect(movedBox.y).toBeGreaterThanOrEqual(15);
  expect(movedBox.x + movedBox.width).toBeLessThanOrEqual(viewport.width - 15);
  expect(movedBox.y + movedBox.height).toBeLessThanOrEqual(viewport.height - 15);

  const clearedInset = await page.evaluate(() =>
    document.documentElement.style.getPropertyValue("--pelen-launcher-inset").trim(),
  );
  expect(clearedInset).toBe("");

  // Dragging past the top-left viewport edge clamps cleanly to the 16px safe margin
  const movedCenterX = movedBox.x + movedBox.width / 2;
  const movedCenterY = movedBox.y + movedBox.height / 2;
  await page.mouse.move(movedCenterX, movedCenterY);
  await page.mouse.down();
  await page.mouse.move(-100, -100, { steps: 10 });
  await page.mouse.up();
  await expect(sidebar).toHaveCount(0);

  const clampedBox = (await launcher.boundingBox())!;
  expect(clampedBox.x).toBeGreaterThanOrEqual(15);
  expect(clampedBox.x).toBeLessThanOrEqual(18);
  expect(clampedBox.y).toBeGreaterThanOrEqual(15);
  expect(clampedBox.y).toBeLessThanOrEqual(18);

  // Dragging past the bottom-right viewport edge clamps cleanly inside the layout viewport (excluding scrollbar)
  const layoutViewport = await page.evaluate(() => ({
    width: document.documentElement.clientWidth,
    height: document.documentElement.clientHeight,
  }));
  await page.mouse.move(clampedBox.x + clampedBox.width / 2, clampedBox.y + clampedBox.height / 2);
  await page.mouse.down();
  await page.mouse.move(viewport.width + 200, viewport.height + 200, { steps: 10 });
  await page.mouse.up();
  await expect(sidebar).toHaveCount(0);

  const bottomRightBox = (await launcher.boundingBox())!;
  expect(bottomRightBox.x + bottomRightBox.width).toBeLessThanOrEqual(layoutViewport.width - 15);
  expect(bottomRightBox.y + bottomRightBox.height).toBeLessThanOrEqual(layoutViewport.height - 15);

  // Drag back to top-left so click + focus restoration verify a non-default dragged coordinate
  await page.mouse.move(bottomRightBox.x + bottomRightBox.width / 2, bottomRightBox.y + bottomRightBox.height / 2);
  await page.mouse.down();
  await page.mouse.move(-100, -100, { steps: 10 });
  await page.mouse.up();

  // Clicking at the dragged position opens the sidebar and closing restores focus there
  await launcher.click();
  await expect(sidebar).toBeVisible();
  await sidebar.getByRole("button", { name: "Close assistant" }).click();
  await expect(sidebar).toHaveCount(0);
  await expect(launcher).toBeFocused();
  const afterCloseBox = (await launcher.boundingBox())!;
  expect(Math.abs(afterCloseBox.x - clampedBox.x)).toBeLessThanOrEqual(2);
  expect(Math.abs(afterCloseBox.y - clampedBox.y)).toBeLessThanOrEqual(2);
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

test("keeps the desktop sidebar viewport-anchored, collapsible to an icon rail, and all five Kanban lanes visible", async ({ page, open, checkA11y }) => {
  await open("tasks");
  const viewport = page.viewportSize();
  expect(viewport).not.toBeNull();
  if (!viewport || viewport.width < 1280) return;

  const aside = page.locator("aside");
  const main = page.getByRole("main");
  await expect(aside).toBeVisible();
  await expect(aside.getByText("Workspace", { exact: true })).toBeVisible();
  await expect(aside.getByText("Operations", { exact: true })).toBeVisible();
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
    const boardEl = document.querySelector(".board");
    const asideRect = asideEl?.getBoundingClientRect();
    return {
      rootHeight: rootEl?.getBoundingClientRect().height ?? 0,
      asideTop: asideRect?.top ?? -1,
      asideHeight: asideRect?.height ?? 0,
      asideWidth: asideRect?.width ?? 0,
      asidePosition: asideEl ? getComputedStyle(asideEl).position : "",
      boardScrollWidth: boardEl?.scrollWidth ?? 0,
      boardClientWidth: boardEl?.clientWidth ?? 0,
    };
  });

  expect(metrics.rootHeight).toBeGreaterThan(viewport.height);
  expect(metrics.asidePosition).toBe("fixed");
  expect(Math.abs(metrics.asideTop)).toBeLessThanOrEqual(1);
  expect(Math.abs(metrics.asideHeight - viewport.height)).toBeLessThanOrEqual(1);
  expect(Math.abs(metrics.asideWidth - 240)).toBeLessThanOrEqual(2);
  expect(metrics.boardScrollWidth).toBeLessThanOrEqual(metrics.boardClientWidth + 1);

  // Scrolling the page down keeps the fixed sidebar pinned to the top and full viewport height
  await page.evaluate(() => window.scrollTo(0, 240));
  const scrolled = await page.evaluate(() => {
    const asideRect = document.querySelector("aside")?.getBoundingClientRect();
    return {
      scrollY: window.scrollY,
      asideTop: asideRect?.top ?? -1,
      asideHeight: asideRect?.height ?? 0,
    };
  });
  expect(scrolled.scrollY).toBeGreaterThan(0);
  expect(Math.abs(scrolled.asideTop)).toBeLessThanOrEqual(1);
  expect(Math.abs(scrolled.asideHeight - viewport.height)).toBeLessThanOrEqual(1);
  await page.evaluate(() => window.scrollTo(0, 0));

  const doneBox = await doneLane.boundingBox();
  expect(doneBox).not.toBeNull();
  expect((doneBox?.x ?? 0) + (doneBox?.width ?? 0)).toBeLessThanOrEqual(viewport.width + 1);

  // Collapse the desktop sidebar to the compact 64px icon rail
  const collapseBtn = aside.getByRole("button", { name: "Collapse sidebar" });
  await collapseBtn.click();
  await expect(aside).toHaveAttribute("data-collapsed", "true");
  await expect(aside.getByRole("button", { name: "Expand sidebar" })).toBeVisible();
  await expect(aside.getByText("Workspace", { exact: true })).toHaveCount(0);
  await expect(aside.getByText("Operations", { exact: true })).toHaveCount(0);
  await expect(aside.getByRole("separator")).toHaveCount(1);
  await expect(aside.getByRole("button", { name: "Change theme" })).toBeVisible();

  await expect.poll(async () => {
    const asideBox = await aside.boundingBox();
    const mainBox = await main.boundingBox();
    if (!asideBox || !mainBox) return false;
    return Math.abs(asideBox.width - 64) <= 2 && Math.abs(mainBox.x - 64) <= 2;
  }).toBe(true);

  // Hovering an icon-only link reveals its accessible tooltip
  const settingsLink = aside.getByRole("link", { name: "Settings" });
  await settingsLink.hover();
  await expect(page.getByRole("tooltip")).toHaveText("Settings");
  await checkA11y("tasks");

  // Expanding restores the 240px sidebar and section headings
  await aside.getByRole("button", { name: "Expand sidebar" }).click();
  await expect(aside).not.toHaveAttribute("data-collapsed", "true");
  await expect(aside.getByText("Workspace", { exact: true })).toBeVisible();
  await expect.poll(async () => {
    const asideBox = await aside.boundingBox();
    const mainBox = await main.boundingBox();
    if (!asideBox || !mainBox) return false;
    return Math.abs(asideBox.width - 240) <= 2 && Math.abs(mainBox.x - 240) <= 2;
  }).toBe(true);
});
