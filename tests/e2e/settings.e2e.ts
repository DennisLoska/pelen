import { expect, test } from "./fixture.js";

test.use({ scenario: "default" });
test("pins a model, keeps it and resets it", async ({ page, open, restart, checkA11y }) => {
  const pinned = page.getByText("Chat is pinned to pelenloth-fast-v1");
  await open("settings");

  await page.getByRole("button", { name: /pelenloth-fast-v1/ }).click();
  await page.getByRole("button", { name: "Save Override" }).click();
  await expect(pinned).toBeVisible();
  await page.reload();
  await expect(pinned).toBeVisible();
  // A reload alone passes with an in-memory store. Only a restart proves persistence.
  await restart("settings");
  await expect(pinned).toBeVisible();
  await checkA11y("settings");

  await page.getByRole("button", { name: "Reset to Defaults", exact: true }).click();
  await expect(pinned).toHaveCount(0);

  await page.getByRole("tab", { name: "Usage & Cost" }).click();
  await expect(page.getByRole("heading", { name: "Usage & cost" })).toBeVisible();
  await expect(page.getByText("Requests", { exact: true }).first()).toBeVisible();
  await checkA11y("settings");
});

test("shows the prompts and the packaged skills", async ({ page, open, checkA11y }) => {
  await open("settings");
  await page.getByRole("tab", { name: "Prompts & Guardrails" }).click();
  await expect(page.getByText("prompts/todo-assistant.md")).toBeVisible();
  await page.getByRole("tab", { name: "Pelen Skills" }).click();
  await page.getByRole("button", { name: "pelen-ui", exact: true }).click();
  await expect(page.getByRole("heading", { level: 2, name: "pelen-ui" })).toBeVisible();
  await checkA11y("settings");
});

test("pins a live model, then disables and re-enables it", async ({ page, open, restart, checkA11y }) => {
  const row = page.getByRole("button", { name: /pelenloth-reasoning-v1/ });
  const providerTabs = page.getByRole("tablist", { name: "Provider" });
  const control = page.getByRole("switch", { name: "Enable pelenloth-reasoning-v1 from pelenloth-local" });
  const pinned = page.getByText("Chat is pinned to pelenloth-reasoning-v1");
  await open("settings");

  await expect(providerTabs.getByRole("tab", { name: "pelenloth-local" })).toHaveAttribute("aria-selected", "true");
  await row.click();
  await page.getByRole("button", { name: "Save Override" }).click();
  await expect(pinned).toBeVisible();
  await expect(page.getByText("Active model unavailable")).toHaveCount(0);
  await expect(control).toHaveAttribute("aria-disabled", "true");
  await expect(control).toHaveAccessibleDescription("Used by the active model override.");
  await checkA11y("settings");

  await page.getByRole("button", { name: "Reset to Defaults", exact: true }).click();
  await expect(pinned).toHaveCount(0);
  await control.click();
  await expect(page.getByText("pelenloth-reasoning-v1 disabled.")).toBeAttached();
  await expect(row).toHaveCount(0);

  await restart("settings");
  await expect(control).toHaveAttribute("aria-checked", "false");
  await expect(row).toHaveCount(0);
  await control.click();
  await expect(row).toBeVisible();
  await checkA11y("settings");
});

test("changes the UI language, persists across reload, and syncs html lang", async ({ page, open, checkA11y }) => {
  await open("settings");

  const trigger = page.getByRole("button", { name: /^Language:/ });
  await expect(trigger).toBeVisible();
  await expect(trigger).toContainText("English");

  await trigger.click();
  const search = page.getByRole("combobox", { name: "Search languages…" });
  await expect(search).toBeFocused();
  await search.fill("francais");
  await page.getByRole("option", { name: /Français/ }).click();

  await expect(trigger).toContainText("Français");
  await expect.poll(() => page.evaluate(() => document.documentElement.lang)).toBe("fr");
  await checkA11y("settings");

  await page.reload();
  await expect(page.getByRole("button", { name: /^Language:/ })).toContainText("Français");
  await expect.poll(() => page.evaluate(() => document.documentElement.lang)).toBe("fr");

  // Reset back to English
  await page.getByRole("button", { name: /^Language:/ }).click();
  await page.getByRole("combobox", { name: "Search languages…" }).fill("english");
  await page.getByRole("option", { name: /English/ }).click();
  await expect(page.getByRole("button", { name: /^Language:/ })).toContainText("English");
  await expect.poll(() => page.evaluate(() => document.documentElement.lang)).toBe("en");
});

test("adds, reorders, keeps, removes and resets a second step of one provider", async ({ page, open, restart, checkA11y }) => {
  const steps = page.getByRole("list", { name: "Fallback routes" }).getByRole("listitem");
  const addToggle = page.getByRole("button", { name: "Add fallback step" });
  const summary = page.getByText("pelenloth-local/pelenloth-fast-v1 → pelenloth-local/pelenloth-smart-v1");

  await open("settings");
  await expect(steps).toHaveCount(1);

  await addToggle.click();
  const addGroup = page.getByRole("group", { name: "Add fallback step" });
  await expect(addGroup.getByRole("combobox", { name: "Provider" })).toBeFocused();

  const modelSelect = addGroup.getByRole("combobox", { name: "Model" });
  await expect(modelSelect).toContainText("Pelenloth Local Fast");
  await modelSelect.click();
  await page.getByRole("option", { name: /Pelenloth Reasoning/ }).click();
  await expect(modelSelect).toContainText("Pelenloth Reasoning");
  await modelSelect.click();
  await page.getByRole("option", { name: /Pelenloth Local Fast/ }).click();
  await expect(modelSelect).toContainText("Pelenloth Local Fast");
  await expect(modelSelect).toHaveAttribute("aria-expanded", "false");
  await checkA11y("settings");

  await addGroup.getByRole("button", { name: "Add step" }).click();
  await expect(steps).toHaveCount(2);
  await expect(addToggle).toBeFocused();

  // Every ladder step's model dropdown must share the exact same x position and width
  const firstSelectBox = await steps.nth(0).getByRole("combobox").boundingBox();
  const secondSelectBox = await steps.nth(1).getByRole("combobox").boundingBox();
  expect(firstSelectBox).not.toBeNull();
  expect(secondSelectBox).not.toBeNull();
  expect(Math.abs(firstSelectBox!.x - secondSelectBox!.x)).toBeLessThanOrEqual(1);
  expect(Math.abs(firstSelectBox!.width - secondSelectBox!.width)).toBeLessThanOrEqual(1);

  // Verify no horizontal overflow at narrow split/sidebar widths (~582px) and @2xl lower edge (~700px),
  // and verify the default provider name does not truncate in the 672-767px @2xl band
  const originalViewport = page.viewportSize();
  for (const width of [920, 1080]) {
    await page.setViewportSize({ width, height: originalViewport?.height ?? 800 });
    const layoutCheck = await page.getByRole("list", { name: "Fallback routes" }).evaluate((ol) => {
      const olRect = ol.getBoundingClientRect();
      return {
        olWidth: Math.round(olRect.width),
        rows: Array.from(ol.querySelectorAll(":scope > li")).map((li) => {
          const rect = li.getBoundingClientRect();
          const providerSpan = li.querySelector<HTMLElement>("span.truncate");
          return {
            rightOverflow: Math.round(rect.right - olRect.right),
            scrollOverflow: Math.round(li.scrollWidth - li.clientWidth),
            nameTruncated: providerSpan ? providerSpan.scrollWidth > providerSpan.clientWidth + 1 : null,
          };
        }),
      };
    });
    if (width === 1080) {
      expect(layoutCheck.olWidth).toBeGreaterThanOrEqual(672);
      expect(layoutCheck.olWidth).toBeLessThanOrEqual(767);
    }
    for (const row of layoutCheck.rows) {
      expect(row.rightOverflow).toBeLessThanOrEqual(1);
      expect(row.scrollOverflow).toBeLessThanOrEqual(1);
      if (width === 1080) {
        expect(row.nameTruncated).toBe(false);
      }
    }
  }
  if (originalViewport) await page.setViewportSize(originalViewport);

  await page.getByRole("button", { name: "Move pelenloth-local pelenloth-fast-v1 up" }).click();
  await page.getByRole("button", { name: "Save ladder" }).click();
  await expect(summary).toBeVisible();

  await page.reload();
  await expect(summary).toBeVisible();

  await restart("settings");
  await expect(steps).toHaveCount(2);
  await expect(steps.first().getByRole("button", { name: "Move pelenloth-local pelenloth-fast-v1 down" })).toBeVisible();
  await checkA11y("settings");

  // Select a different model from an existing draggable ladder row's dropdown and persist it
  const firstRowModelSelect = steps.first().getByRole("combobox");
  await firstRowModelSelect.click();
  await page.getByRole("option", { name: /Pelenloth Reasoning/ }).click();
  await expect(firstRowModelSelect).toContainText("Pelenloth Reasoning");
  await expect(firstRowModelSelect).toHaveAttribute("data-value", "pelenloth-reasoning-v1");
  await expect(firstRowModelSelect).toHaveAttribute("aria-expanded", "false");
  const reasoningSummary = page.getByText("pelenloth-local/pelenloth-reasoning-v1 → pelenloth-local/pelenloth-smart-v1");
  await page.getByRole("button", { name: "Save ladder" }).click();
  await expect(reasoningSummary).toBeVisible();
  await restart("settings");
  await expect(reasoningSummary).toBeVisible();

  // Switch back to Pelenloth Local Fast via the same dropdown before drag-and-drop check
  const restoredRowSelect = steps.first().getByRole("combobox");
  await restoredRowSelect.click();
  await page.getByRole("option", { name: /Pelenloth Local Fast/ }).click();
  await expect(restoredRowSelect).toHaveAttribute("data-value", "pelenloth-fast-v1");
  await page.getByRole("button", { name: "Save ladder" }).click();
  await expect(summary).toBeVisible();

  // Reorder back via pointer drag-and-drop on the drag handle and verify persistence
  const firstHandle = steps.first().locator('[data-drag-handle="true"]');
  const firstBox = await firstHandle.boundingBox();
  const secondBox = await steps.nth(1).boundingBox();
  expect(firstBox).not.toBeNull();
  expect(secondBox).not.toBeNull();
  await page.mouse.move(firstBox!.x + firstBox!.width / 2, firstBox!.y + firstBox!.height / 2);
  await page.mouse.down();
  await page.mouse.move(
    firstBox!.x + firstBox!.width / 2,
    secondBox!.y + secondBox!.height * 0.75,
    { steps: 8 },
  );
  await page.mouse.up();
  await expect(steps.first().getByRole("button", { name: "Move pelenloth-local pelenloth-smart-v1 down" })).toBeVisible();
  const postDragSummary = page.getByText("pelenloth-local/pelenloth-smart-v1 → pelenloth-local/pelenloth-fast-v1");
  await page.getByRole("button", { name: "Save ladder" }).click();
  await expect(postDragSummary).toBeVisible();

  await page.getByRole("button", { name: "Remove pelenloth-local pelenloth-fast-v1" }).click();
  await page.getByRole("button", { name: "Save ladder" }).click();
  await expect(steps).toHaveCount(1);
  await expect(postDragSummary).toHaveCount(0);

  await page.getByRole("button", { name: "Reset to defaults", exact: true }).click();
  await expect(steps.first()).toContainText(/pelenloth-smart-v1|Pelenloth Local Agent/);
});

test("aligns the Providers refresh button with the card header and refreshes", async ({ page, open, checkA11y }) => {
  await open("settings");
  const heading = page.getByRole("heading", { name: "Providers", exact: true });
  const refresh = page.getByRole("button", { name: "Refresh", exact: true });
  await expect(heading).toBeVisible();
  await expect(refresh).toBeVisible();

  const headingBox = await heading.boundingBox();
  const refreshBox = await refresh.boundingBox();
  expect(headingBox).not.toBeNull();
  expect(refreshBox).not.toBeNull();
  expect(refreshBox!.x).toBeGreaterThanOrEqual(headingBox!.x + headingBox!.width);
  expect(refreshBox!.y).toBeLessThan(headingBox!.y + headingBox!.height);
  expect(headingBox!.y).toBeLessThan(refreshBox!.y + refreshBox!.height);

  const refreshed = page.waitForResponse(
    (response) =>
      response.request().method() === "GET" &&
      new URL(response.url()).pathname.endsWith("/api/ai/settings") &&
      response.ok(),
  );
  await refresh.click();
  await refreshed;
  await expect(refresh).toBeEnabled();
  await checkA11y("settings");
});

test("configures voice settings in the Chat tab across all 3 modes and persists the server voice override across a restart", async ({ page, open, restart, checkA11y }) => {
  await open("settings");

  // Voice settings no longer live inside AI Providers & Ladder
  await expect(page.getByRole("heading", { name: "Voice & Speech-to-Text" })).toHaveCount(0);

  await page.getByRole("tab", { name: "Chat", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Voice & Speech-to-Text" })).toBeVisible();

  // Option 2: Provider API (Server) is default in demo; verify provider tabs + search filter, then save override
  const providerTab = page.getByRole("tab", { name: "Provider API (Server)" });
  await expect(providerTab).toHaveAttribute("aria-selected", "true");
  const sttProviderTabs = page.getByRole("tablist", { name: "Transcription providers" });
  await expect(sttProviderTabs.getByRole("tab", { name: "pelenloth-local" })).toHaveAttribute("aria-selected", "true");
  const sttSearch = page.getByLabel("Search transcription models");
  await sttSearch.fill("accurate");
  await expect(page.getByRole("radio", { name: /Pelenloth Local STT Accurate/ })).toBeVisible();
  await expect(page.getByRole("radio", { name: /Pelenloth Local STT Fast/ })).toHaveCount(0);
  await sttSearch.clear();

  await page.getByRole("radio", { name: /Pelenloth Local STT Accurate/ }).click();
  await page.getByRole("button", { name: "Save Voice Override" }).click();
  await expect(page.getByText("Voice Override", { exact: true })).toBeVisible();
  await expect(page.getByText("pelenloth-local / pelenloth-stt-accurate").first()).toBeVisible();

  await restart("settings");
  await page.getByRole("tab", { name: "Chat", exact: true }).click();
  await expect(page.getByText("Voice Override", { exact: true })).toBeVisible();
  await expect(page.getByText("pelenloth-local / pelenloth-stt-accurate").first()).toBeVisible();
  await checkA11y("settings");

  // Reset server voice override back to defaults
  await page.getByRole("button", { name: "Reset Voice Override" }).click();
  await expect(page.getByText("Voice Override", { exact: true })).toHaveCount(0);

  // Option 1: Browser (Web Speech API)
  await page.getByRole("tab", { name: "Browser (Web Speech API)" }).click();
  await expect(page.getByText("Browser compatibility")).toBeVisible();
  await expect(page.getByText("Microphone permission")).toBeVisible();
  await checkA11y("settings");

  // Option 3: Local in Browser (WebGPU)
  await page.getByRole("tab", { name: "Local in Browser (WebGPU)" }).click();
  const parakeetItem = page.locator('[data-local-model-id="parakeet-tdt-0.6b-v2-int8"]');
  await expect(parakeetItem.getByText("NVIDIA Parakeet TDT 0.6B v2 (INT8)")).toBeVisible();
  await expect(parakeetItem.getByText("Recommended", { exact: true })).toBeVisible();
  await expect(parakeetItem.getByText("CC-BY-4.0", { exact: true })).toBeVisible();
  await expect(parakeetItem.getByText("~616 MB download")).toBeVisible();
  await expect(parakeetItem.getByText("616.2 MB", { exact: true })).toBeVisible();
  await expect(parakeetItem.getByRole("button", { name: "Download", exact: true })).toBeVisible();
  await expect(parakeetItem.getByText("Active", { exact: true })).toHaveCount(0);
  await expect(parakeetItem).not.toHaveClass(/border-primary/);
  await checkA11y("settings");

  // Restore demo default provider mode so subsequent tests start cleanly
  await providerTab.click();
});

test("toggles Chat settings and propagates them to the floating launcher, voice card, and chat composer", async ({ page, open, checkA11y }) => {
  await open("settings");
  await page.getByRole("tab", { name: "Chat", exact: true }).click();

  const floatingSwitch = page.getByRole("switch", { name: "Floating chat button" });
  const attachmentsSwitch = page.getByRole("switch", { name: "File uploads" });
  const sttSwitch = page.getByRole("switch", { name: "Speech-to-text" });
  const voiceHeading = page.getByRole("heading", { name: "Voice & Speech-to-Text" });
  const launcher = page.getByRole("button", { name: "Open assistant" });

  await expect(floatingSwitch).toHaveAttribute("aria-checked", "true");
  await expect(attachmentsSwitch).toHaveAttribute("aria-checked", "true");
  await expect(sttSwitch).toHaveAttribute("aria-checked", "true");
  await expect(voiceHeading).toBeVisible();
  await expect(launcher).toBeVisible();
  await checkA11y("settings");

  // Toggling Speech-to-text OFF hides VoiceSettingsCard; toggling back ON reveals it
  await sttSwitch.click();
  await expect(sttSwitch).toHaveAttribute("aria-checked", "false");
  await expect(voiceHeading).toHaveCount(0);
  await checkA11y("settings");

  await sttSwitch.click();
  await expect(sttSwitch).toHaveAttribute("aria-checked", "true");
  await expect(voiceHeading).toBeVisible();

  // Toggling Floating chat button OFF hides the floating launcher immediately
  await floatingSwitch.click();
  await expect(floatingSwitch).toHaveAttribute("aria-checked", "false");
  await expect(launcher).toHaveCount(0);

  // Toggling File uploads and Speech-to-text OFF hides upload and mic controls in /chat
  await attachmentsSwitch.click();
  await expect(attachmentsSwitch).toHaveAttribute("aria-checked", "false");
  await sttSwitch.click();
  await expect(sttSwitch).toHaveAttribute("aria-checked", "false");

  await page.getByRole("link", { name: "AI Copilot" }).click();
  await expect(page.getByRole("heading", { name: "Pelenloth AI" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Attach files" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Start voice input" })).toHaveCount(0);

  // Settings persist across reload
  await page.reload();
  await expect(page.getByRole("button", { name: "Attach files" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Start voice input" })).toHaveCount(0);

  // Restore all toggles ON and verify launcher + composer controls return
  await page.getByRole("link", { name: "Settings" }).click();
  await page.getByRole("tab", { name: "Chat", exact: true }).click();
  await floatingSwitch.click();
  await attachmentsSwitch.click();
  await sttSwitch.click();
  await expect(launcher).toBeVisible();
  await expect(voiceHeading).toBeVisible();

  await page.getByRole("link", { name: "AI Copilot" }).click();
  await expect(page.getByRole("button", { name: "Attach files" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Start voice input" })).toBeVisible();
});

test("collapses and expands settings cards across AI Providers & Ladder and Chat tabs", async ({ page, open, checkA11y }) => {
  await open("settings");

  // AI Providers & Ladder tab: verify cards start expanded and can collapse/expand
  const providersTrigger = page.getByRole("button", { name: "Providers", exact: true });
  const modelsTrigger = page.getByRole("button", { name: "Models", exact: true });
  await expect(providersTrigger).toHaveAttribute("aria-expanded", "true");
  await expect(modelsTrigger).toHaveAttribute("aria-expanded", "true");

  // Clicking Refresh in the Providers header must not collapse the card
  await page.getByRole("button", { name: "Refresh", exact: true }).click();
  await expect(providersTrigger).toHaveAttribute("aria-expanded", "true");

  await modelsTrigger.click();
  await expect(modelsTrigger).toHaveAttribute("aria-expanded", "false");
  await expect(page.getByRole("tablist", { name: "Provider" })).toHaveCount(0);
  await checkA11y("settings");

  await modelsTrigger.click();
  await expect(modelsTrigger).toHaveAttribute("aria-expanded", "true");
  await expect(page.getByRole("tablist", { name: "Provider" })).toBeVisible();

  // Chat tab: collapse and re-expand Voice & Speech-to-Text and Chat cards
  await page.getByRole("tab", { name: "Chat", exact: true }).click();
  const chatTrigger = page.getByRole("button", { name: "Chat", exact: true });
  const voiceTrigger = page.getByRole("button", { name: "Voice & Speech-to-Text", exact: true });
  await expect(chatTrigger).toHaveAttribute("aria-expanded", "true");
  await expect(voiceTrigger).toHaveAttribute("aria-expanded", "true");

  await voiceTrigger.click();
  await expect(voiceTrigger).toHaveAttribute("aria-expanded", "false");
  await expect(page.getByRole("tab", { name: "Provider API (Server)" })).toHaveCount(0);
  await checkA11y("settings");

  await voiceTrigger.click();
  await expect(voiceTrigger).toHaveAttribute("aria-expanded", "true");
  await expect(page.getByRole("tab", { name: "Provider API (Server)" })).toBeVisible();
});
