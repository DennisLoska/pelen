import type { Locator, Page } from "@playwright/test";
import { expect, injectFailure, test } from "./fixture.js";

test.use({ scenario: "default" });

/** Text that names a provider and a model in the "Active ... model" block. */
const activeRoute = (page: Page, model: string) =>
  page.getByText(`pelenloth-local / ${model}`, { exact: true });
const ladderOf = (page: Page, capability: string) =>
  page.getByRole("group", { name: `${capability} fallback ladder`, exact: true });
/** Model IDs of the ladder steps in display order. */
const order = (ladder: Locator) =>
  ladder.locator("li [data-model]").evaluateAll((buttons) => buttons.map((button) => button.getAttribute("data-model")));
/** Chooses a model in the list that `trigger` opens. */
async function chooseModel(page: Page, trigger: Locator, model: string): Promise<void> {
  await trigger.scrollIntoViewIfNeeded();
  const scrollY = await page.evaluate(() => window.scrollY);
  await trigger.click();
  await expect(page.getByRole("listbox")).toBeVisible();
  // Opening the list leaves the page where it is.
  expect(await page.evaluate(() => window.scrollY)).toBe(scrollY);
  await page.getByRole("listbox").locator(`[role=option][data-model="${model}"]`).click();
  await expect(page.getByRole("listbox")).toHaveCount(0);
}
/** The picker of a capability, not the pickers of its ladder steps. */
const pickerOf = (page: Page, capability: string) =>
  page.getByRole("group", { name: `${capability} model`, exact: true }).getByRole("button");

test("answers chat from a picked model, keeps it across a restart and resets", async ({ page, open, restart, checkA11y }) => {
  const route = activeRoute(page, "pelenloth-fast-v1");
  const ladder = ladderOf(page, "Text");
  const requests: string[] = [];
  page.on("request", (request) => {
    if (new URL(request.url()).pathname === "/api/ai/settings") requests.push(request.method());
  });
  await open("settings");
  await expect(activeRoute(page, "pelenloth-smart-v1")).toBeVisible();
  // Every block on the page shares one request.
  expect(requests).toEqual(["GET"]);

  // By keyboard: open, search, choose.
  await pickerOf(page, "Text").focus();
  await page.keyboard.press("Enter");
  const search = page.getByRole("combobox", { name: "Search text models" });
  await expect(search).toBeFocused();
  await search.fill("local fast");
  await expect(page.getByRole("option")).toHaveCount(1);
  await checkA11y("settings");
  await page.keyboard.press("Enter");
  await expect(route).toBeVisible();
  await expect(pickerOf(page, "Text")).toBeFocused();
  await expect(ladder.getByText("Saved ladder", { exact: true })).toBeVisible();
  // A reload alone passes with an in-memory store. Only a restart proves persistence.
  await restart("settings");
  await expect(route).toBeVisible();
  expect(await order(ladder)).toEqual(["pelenloth-fast-v1"]);
  await checkA11y("settings");

  await open("chat");
  await page.getByRole("textbox", { name: "Message", exact: true }).fill("Which model answers?");
  await page.getByRole("button", { name: "Send message" }).click();
  // The answer names the model that wrote it.
  await expect(page.getByText("pelenloth-fast-v1", { exact: true })).toBeVisible();

  await open("settings");
  await page.getByRole("button", { name: "Reset text ladder to defaults" }).click();
  await expect(activeRoute(page, "pelenloth-smart-v1")).toBeVisible();
  await expect(ladder.getByText("Saved ladder", { exact: true })).toHaveCount(0);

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

test("disables a discovered model in every list until it is enabled again", async ({ page, open, restart, checkA11y }) => {
  const control = page.getByRole("switch", { name: "Enable pelenloth-reasoning-v1 from pelenloth-local" });
  const option = page.getByRole("listbox").locator('[data-model="pelenloth-reasoning-v1"]');
  await open("settings");

  // A model in use stays enabled, and says why.
  await chooseModel(page, pickerOf(page, "Text"), "pelenloth-reasoning-v1");
  await expect(activeRoute(page, "pelenloth-reasoning-v1")).toBeVisible();
  await expect(control).toHaveAttribute("aria-disabled", "true");
  await expect(control).toHaveAccessibleDescription("Used by a fallback ladder. Change the ladder first.");
  await checkA11y("settings");

  await page.getByRole("button", { name: "Reset text ladder to defaults" }).click();
  await expect(activeRoute(page, "pelenloth-smart-v1")).toBeVisible();
  await control.click();
  await expect(page.getByText("pelenloth-reasoning-v1 disabled.")).toBeAttached();

  await restart("settings");
  await expect(control).toHaveAttribute("aria-checked", "false");
  for (const trigger of [pickerOf(page, "Text"), page.getByRole("button", { name: "Add step to the text ladder" })]) {
    await trigger.click();
    await expect(page.getByRole("option").first()).toBeVisible();
    await expect(page.getByText("Loading models…")).toHaveCount(0);
    await expect(option).toHaveCount(0);
    await page.keyboard.press("Escape");
    await expect(page.getByRole("listbox")).toHaveCount(0);
  }
  await control.click();
  await expect(control).toHaveAttribute("aria-checked", "true");
  await pickerOf(page, "Text").click();
  await expect(option).toBeVisible();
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

test("edits a ladder by button, keyboard and pointer, and keeps the draft across tabs", async ({ page, open, restart, checkA11y }) => {
  const ladder = ladderOf(page, "Text");
  const save = page.getByRole("button", { name: "Save text ladder" });
  const [smart, fast, reasoning] = ["pelenloth-smart-v1", "pelenloth-fast-v1", "pelenloth-reasoning-v1"];
  await open("settings");
  await expect(save).toBeDisabled();

  await chooseModel(page, page.getByRole("button", { name: "Add step to the text ladder" }), fast);
  await chooseModel(page, page.getByRole("button", { name: "Add step to the text ladder" }), reasoning);
  expect(await order(ladder)).toEqual([smart, fast, reasoning]);
  await expect(ladder.getByText("Unsaved", { exact: true })).toBeVisible();
  await checkA11y("settings");

  // The draft belongs to the page, not to the editor.
  await page.getByRole("tab", { name: "Chat", exact: true }).click();
  await expect(ladder).toHaveCount(0);
  await page.getByRole("tab", { name: "AI Models" }).click();
  expect(await order(ladder)).toEqual([smart, fast, reasoning]);

  await page.getByRole("button", { name: "Move Pelenloth Local Fast up" }).click();
  expect(await order(ladder)).toEqual([fast, smart, reasoning]);
  const handle = page.getByRole("button", { name: "Reorder Pelenloth Reasoning" });
  await handle.focus();
  await page.keyboard.press("Home");
  await expect(handle).toBeFocused();
  expect(await order(ladder)).toEqual([reasoning, fast, smart]);
  await save.click();
  await expect(ladder).toBeFocused();
  await expect(activeRoute(page, reasoning)).toBeVisible();

  await restart("settings");
  await expect.poll(() => order(ladder)).toEqual([reasoning, fast, smart]);

  // Drag the first step to the end.
  await handle.scrollIntoViewIfNeeded();
  const from = (await handle.boundingBox())!;
  const last = (await ladder.getByRole("listitem").nth(2).boundingBox())!;
  const x = from.x + from.width / 2;
  await page.mouse.move(x, from.y + from.height / 2);
  await page.mouse.down();
  await page.mouse.move(x, last.y + last.height * 0.75, { steps: 8 });
  await expect(ladder.locator("[data-dragging=true]")).toHaveCount(1);
  await page.mouse.up();
  await expect.poll(() => order(ladder)).toEqual([fast, smart, reasoning]);

  // No row leaves the editor at narrow widths.
  const viewport = page.viewportSize()!;
  for (const width of [390, 768, 1080]) {
    await page.setViewportSize({ width, height: viewport.height });
    const overflow = await ladder.evaluate((root) => Array.from(root.querySelectorAll("li, li *"), (element) =>
      Math.round(element.getBoundingClientRect().right - root.getBoundingClientRect().right)).filter((value) => value > 1));
    expect(overflow).toEqual([]);
  }
  await page.setViewportSize(viewport);

  await page.getByRole("button", { name: "Remove Pelenloth Reasoning" }).click();
  await save.click();
  await expect(activeRoute(page, fast)).toBeVisible();
  await page.reload();
  await expect(activeRoute(page, fast)).toBeVisible();
  expect(await order(ladder)).toEqual([fast, smart]);
  await page.getByRole("button", { name: "Reset text ladder to defaults" }).click();
  await expect.poll(() => order(ladder)).toEqual([smart]);
});

test("shows a ladder that another tab changed, and replaces it on request", async ({ page, context, open, checkA11y, guard }) => {
  // The refused save is a deliberate 409.
  guard.expectFailure("/api/ai/settings/ladders");
  const ladder = ladderOf(page, "Text");
  await open("settings");
  await chooseModel(page, page.getByRole("button", { name: "Add step to the text ladder" }), "pelenloth-fast-v1");

  const other = await context.newPage();
  await other.goto(page.url());
  await chooseModel(other, pickerOf(other, "Text"), "pelenloth-reasoning-v1");
  await expect(activeRoute(other, "pelenloth-reasoning-v1")).toBeVisible();
  await other.close();

  await page.getByRole("button", { name: "Save text ladder" }).click();
  const notice = ladder.getByRole("alert");
  await expect(notice).toContainText("1. Pelenloth Reasoning (pelenloth-local)");
  expect(await order(ladder)).toEqual(["pelenloth-smart-v1", "pelenloth-fast-v1"]);
  await checkA11y("settings");
  await notice.getByRole("button", { name: "Replace with my changes" }).click();
  await expect(notice).toHaveCount(0);
  await expect(activeRoute(page, "pelenloth-smart-v1")).toBeVisible();
  await expect(ladder.getByText("Saved ladder", { exact: true })).toBeVisible();
});

test("recovers from a failed load with one alert, and refreshes the providers", async ({ page, open, checkA11y, guard }) => {
  guard.expectFailure("/api/ai/settings");
  await injectFailure(page, "**/api/ai/settings", "http-500");
  await open("settings");
  await expect(page.getByRole("alert")).toHaveCount(1);
  await expect(page.getByText("The text settings could not be loaded.").first()).toBeVisible();
  await checkA11y("settings");
  await page.unroute("**/api/ai/settings");
  await page.getByRole("button", { name: "Try again" }).click();
  await expect(activeRoute(page, "pelenloth-smart-v1")).toBeVisible();
  await expect(page.getByRole("alert")).toHaveCount(0);

  const refresh = page.getByRole("button", { name: "Refresh providers" });
  const refreshed = page.waitForResponse((response) => new URL(response.url()).pathname === "/api/ai/settings" && response.ok());
  await refresh.click();
  await refreshed;
  await expect(refresh).toBeEnabled();
});

test("configures voice input in the Chat tab in all 3 modes and keeps the transcription model across a restart", async ({ page, open, restart, checkA11y }) => {
  await open("settings");

  // Voice settings live in the Chat tab, not with the AI models
  await expect(page.getByRole("heading", { name: "Voice input" })).toHaveCount(0);

  await page.getByRole("tab", { name: "Chat", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Voice input" })).toBeVisible();

  // Option 2: Provider API (Server) is default in demo
  const mode = (name: string) => page.getByRole("radio", { name });
  // The input is invisible; users click its label.
  const choose = (name: string) => page.getByText(name, { exact: true }).click();
  await expect(mode("Provider API (Server)")).toBeChecked();
  await pickerOf(page, "Speech-to-text").click();
  await page.getByRole("combobox", { name: "Search speech-to-text models" }).fill("accurate");
  await expect(page.getByRole("option")).toHaveCount(1);
  await page.getByRole("option", { name: /Pelenloth Local STT Accurate/ }).click();
  await expect(activeRoute(page, "pelenloth-stt-accurate")).toBeVisible();

  await restart("settings");
  await page.getByRole("tab", { name: "Chat", exact: true }).click();
  await expect(activeRoute(page, "pelenloth-stt-accurate")).toBeVisible();
  await checkA11y("settings");

  // Return to the deployment ladder
  await page.getByRole("button", { name: "Reset speech-to-text ladder to defaults" }).click();
  await expect(activeRoute(page, "pelenloth-stt-fast")).toBeVisible();

  // Option 1: Browser (Web Speech API)
  await choose("Browser (Web Speech API)");
  await expect(page.getByText("Browser compatibility")).toBeVisible();
  await expect(page.getByText("Microphone permission")).toBeVisible();
  await checkA11y("settings");

  // Option 3: Local in Browser (WebGPU)
  await choose("Local in Browser (WebGPU)");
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
  await choose("Provider API (Server)");
  await expect(mode("Provider API (Server)")).toBeChecked();
});

test("toggles Chat settings and propagates them to the floating launcher, voice settings, and chat composer", async ({ page, open, checkA11y }) => {
  await open("settings");
  await page.getByRole("tab", { name: "Chat", exact: true }).click();

  const floatingSwitch = page.getByRole("switch", { name: "Floating chat button" });
  const attachmentsSwitch = page.getByRole("switch", { name: "File uploads" });
  const sttSwitch = page.getByRole("switch", { name: "Speech-to-text" });
  const voiceHeading = page.getByRole("heading", { name: "Voice input" });
  const launcher = page.getByRole("button", { name: "Open assistant" });

  await expect(floatingSwitch).toHaveAttribute("aria-checked", "true");
  await expect(attachmentsSwitch).toHaveAttribute("aria-checked", "true");
  await expect(sttSwitch).toHaveAttribute("aria-checked", "true");
  await expect(voiceHeading).toBeVisible();
  await expect(launcher).toBeVisible();
  await checkA11y("settings");

  // Toggling Speech-to-text OFF hides the voice settings; toggling back ON reveals it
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

  // Only what the user changed is stored, so later defaults still apply.
  const stored = () => page.evaluate(() => JSON.parse(localStorage.getItem("pelen-chat-preferences") ?? "null") as unknown);
  expect(await stored()).toEqual({ sttEnabled: false, showFloatingButton: false, allowAttachments: false });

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

test("releases the microphone when speech-to-text or hands-free is turned off", async ({ page, open }) => {
  // A microphone that counts how often it is open, because headless browsers have none.
  await page.addInitScript(() => {
    const open = new Set<MediaStreamTrack>();
    Object.assign(window, { openMicrophones: () => open.size, microphoneRequests: 0 });
    navigator.mediaDevices.getUserMedia = async () => {
      (window as unknown as { microphoneRequests: number }).microphoneRequests += 1;
      const stream = new AudioContext().createMediaStreamDestination().stream;
      for (const track of stream.getTracks()) {
        open.add(track);
        const stop = track.stop.bind(track);
        track.stop = () => { open.delete(track); stop(); };
      }
      return stream;
    };
  });
  const microphones = () => page.evaluate(() => (window as unknown as { openMicrophones: () => number }).openMicrophones());
  await open("settings");
  await page.getByRole("tab", { name: "Chat", exact: true }).click();
  const handsFree = page.getByRole("switch", { name: "Voice activity detection" });
  const speech = page.getByRole("switch", { name: "Speech-to-text" });
  const start = page.getByRole("button", { name: "Start voice activity detection" });

  await handsFree.click();
  for (const name of ["Browser (Web Speech API)", "Local in Browser (WebGPU)", "Provider API (Server)"]) {
    await page.getByText(name, { exact: true }).click();
  }
  // Showing the settings and turning them on never opens it.
  expect(await page.evaluate(() => (window as unknown as { microphoneRequests: number }).microphoneRequests)).toBe(0);

  await start.click();
  await expect.poll(microphones).toBe(1);
  await handsFree.click();
  await expect.poll(microphones).toBe(0);

  await handsFree.click();
  await start.click();
  await expect.poll(microphones).toBe(1);
  await speech.click();
  await expect.poll(microphones).toBe(0);
});

test("keeps a model download running while another voice mode is shown", async ({ page, open }) => {
  // Answers with the headers and then stalls, so the download stays in progress.
  await page.addInitScript(() => {
    const original = window.fetch;
    window.fetch = (input, init) => {
      if (!String(input instanceof Request ? input.url : input).startsWith("https://huggingface.co/")) return original(input, init);
      const body = new ReadableStream({
        start: (controller) => controller.enqueue(new Uint8Array(1024 * 1024 * 64)),
      });
      return Promise.resolve(new Response(body, { headers: { "content-type": "application/octet-stream" } }));
    };
  });
  await open("settings");
  await page.getByRole("tab", { name: "Chat", exact: true }).click();
  await page.getByText("Local in Browser (WebGPU)", { exact: true }).click();
  const model = page.locator('[data-local-model-id="parakeet-tdt-0.6b-v2-int8"]');
  await model.getByRole("button", { name: "Download", exact: true }).click();
  await expect(model.getByRole("progressbar")).toHaveAttribute("aria-valuenow", /^[1-9]/);

  await page.getByText("Browser (Web Speech API)", { exact: true }).click();
  await expect(model).toHaveCount(0);
  await page.getByText("Local in Browser (WebGPU)", { exact: true }).click();
  await expect(model.getByRole("progressbar")).toHaveAttribute("aria-valuenow", /^[1-9]/);

  // The long progress label stays inside the block at narrow widths.
  const viewport = page.viewportSize()!;
  await page.setViewportSize({ width: 390, height: viewport.height });
  const overflow = await page.getByRole("group", { name: "Local in Browser (WebGPU)" }).evaluate((root) =>
    Array.from(root.querySelectorAll("*"), (element) =>
      Math.round(element.getBoundingClientRect().right - root.getBoundingClientRect().right)).filter((value) => value > 1));
  expect(overflow).toEqual([]);
  await page.setViewportSize(viewport);

  await model.getByRole("button", { name: "Cancel" }).click();
  await expect(model.getByRole("button", { name: "Download", exact: true })).toBeVisible();
  await page.getByText("Provider API (Server)", { exact: true }).click();
});

test("confirms a new Embedding Space and keeps the embedding and image models across a restart", async ({ page, open, restart, checkA11y }) => {
  const dialog = page.getByRole("dialog", { name: "Re-index required" });
  await open("settings");

  await chooseModel(page, pickerOf(page, "Embedding"), "pelenloth-embed-large");
  await expect(dialog).toContainText("Pelenloth Local Embed Large uses a different Embedding Space");
  await checkA11y("settings");
  await dialog.getByRole("button", { name: "Cancel" }).click();
  await expect(dialog).toHaveCount(0);
  await expect(pickerOf(page, "Embedding")).toBeFocused();
  await expect(activeRoute(page, "pelenloth-embed-small")).toBeVisible();

  await chooseModel(page, pickerOf(page, "Embedding"), "pelenloth-embed-large");
  await dialog.getByRole("button", { name: "Replace ladder" }).click();
  await expect(activeRoute(page, "pelenloth-embed-large")).toBeVisible();
  await expect(pickerOf(page, "Embedding")).toBeFocused();

  await chooseModel(page, pickerOf(page, "Image"), "pelenloth-image-detailed");
  await expect(activeRoute(page, "pelenloth-image-detailed")).toBeVisible();
  await expect(dialog).toHaveCount(0);

  await restart("settings");
  await expect(activeRoute(page, "pelenloth-embed-large")).toBeVisible();
  await expect(activeRoute(page, "pelenloth-image-detailed")).toBeVisible();
  // Resetting to the other Embedding Space asks as well, and returns the focus to the editor.
  await page.getByRole("button", { name: "Reset embedding ladder to defaults" }).click();
  await dialog.getByRole("button", { name: "Replace ladder" }).click();
  await expect(activeRoute(page, "pelenloth-embed-small")).toBeVisible();
  await expect(ladderOf(page, "Embedding")).toBeFocused();
});

test("edits the embedding ladder without touching the text ladder", async ({ page, open, restart, checkA11y, guard }) => {
  // The refused save below is a deliberate 400.
  guard.expectFailure("/api/ai/settings/ladders");
  const ladder = ladderOf(page, "Embedding");
  const add = async (model: string) => {
    await chooseModel(page, page.getByRole("button", { name: "Add step to the embedding ladder" }), model);
    await page.getByRole("button", { name: "Save embedding ladder" }).click();
  };
  await open("settings");
  await chooseModel(page, pickerOf(page, "Text"), "pelenloth-fast-v1");
  await expect(activeRoute(page, "pelenloth-fast-v1")).toBeVisible();

  // The server refuses a step from another Embedding Space, and the editor says why.
  await add("pelenloth-embed-large");
  await expect(ladder.getByRole("alert")).toContainText("same Embedding Space");
  await page.getByRole("button", { name: "Discard embedding ladder changes" }).click();
  expect(await order(ladder)).toEqual(["pelenloth-embed-small"]);

  await add("pelenloth-embed-small-q8");
  await expect(ladder.getByText("Saved ladder", { exact: true })).toBeVisible();
  await checkA11y("settings");

  await restart("settings");
  await expect.poll(() => order(ladder)).toEqual(["pelenloth-embed-small", "pelenloth-embed-small-q8"]);
  await page.getByRole("button", { name: "Reset embedding ladder to defaults" }).click();
  await expect.poll(() => order(ladder)).toEqual(["pelenloth-embed-small"]);
  await expect(activeRoute(page, "pelenloth-fast-v1")).toBeVisible();
});

test("shares the speech-to-text draft between the models tab and the voice card", async ({ page, open, restart }) => {
  const ladder = ladderOf(page, "Speech-to-text");
  await open("settings");
  await chooseModel(page, page.getByRole("button", { name: "Add step to the speech-to-text ladder" }), "pelenloth-stt-accurate");
  await page.getByRole("tab", { name: "Chat", exact: true }).click();
  expect(await order(ladder)).toEqual(["pelenloth-stt-fast", "pelenloth-stt-accurate"]);
  await page.getByRole("button", { name: "Save speech-to-text ladder" }).click();
  await expect(ladder.getByText("Saved ladder", { exact: true })).toBeVisible();

  await restart("settings");
  await expect.poll(() => order(ladder)).toEqual(["pelenloth-stt-fast", "pelenloth-stt-accurate"]);
  await page.getByRole("button", { name: "Reset speech-to-text ladder to defaults" }).click();
  await expect.poll(() => order(ladder)).toEqual(["pelenloth-stt-fast"]);
});
