import { readFile } from "node:fs/promises";
import type { Page } from "@playwright/test";
import { expect, injectFailure, sendChat, test } from "./fixture.js";

test.use({
  scenario: "default",
  permissions: ["microphone"],
  launchOptions: async ({ launchOptions }, use) => {
    await use({
      ...launchOptions,
      args: [...(launchOptions.args ?? []), "--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream"],
    });
  },
});
const question = "Show my overdue tasks";
/** One transparent pixel. */
const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==", "base64");

/** Opens the actions menu of a conversation and chooses an item. */
async function chooseAction(page: Page, title: string, action: string): Promise<void> {
  const conversations = page.getByRole("navigation", { name: "Conversations" });
  await conversations.locator("li", { has: page.getByRole("button", { name: title, exact: true }) }).hover();
  await conversations.getByRole("button", { name: `Actions for ${title}`, exact: true }).click();
  await page.getByRole("menuitem", { name: action, exact: true }).click();
}

test("answers with tools and keeps history across a reload and a restart", async ({ page, open, restart, checkA11y }) => {
  const thread = page.getByRole("log");
  const answer = thread.getByRole("heading", { name: "Overdue tasks · 1" });
  const history = page.getByRole("navigation", { name: "Conversations" }).getByRole("button", { name: question, exact: true });
  const reopen = async () => {
    await expect(answer).toHaveCount(0);
    await expect(history, "the conversation is in the history").toBeVisible();
    await history.click();
    await expect(thread.getByText(question, { exact: true })).toBeVisible();
    await expect(answer).toBeVisible();
  };
  await open("chat");
  await sendChat(page, question);
  await expect(answer).toBeVisible();
  await expect(thread.getByRole("button", { name: "Send the beta access links", exact: true })).toBeVisible();

  await page.reload();
  await reopen();
  // A reload alone also passes with the engine's in-memory default store. Only a restart proves persistence.
  await restart("chat");
  await reopen();
  await checkA11y("chat");
});

test("recovers from a failed reply", async ({ page, open, guard }) => {
  guard.expectFailure("/api/chat");
  await open("chat");
  await injectFailure(page, "**/api/chat", "http-500");
  await page.getByRole("textbox", { name: "Message", exact: true }).fill(question);
  await page.getByRole("button", { name: "Send message" }).click();
  const alert = page.getByRole("log").getByRole("alert");
  await expect(alert).toContainText("temporarily unavailable");
  await page.unroute("**/api/chat");
  await alert.getByRole("button", { name: "Retry" }).click();
  await expect(page.getByRole("log").getByRole("heading", { name: "Overdue tasks · 1" })).toBeVisible();
});

test("sends an attachment and keeps it", async ({ page, open, restart }) => {
  const thread = page.getByRole("log");
  const image = thread.getByRole("img", { name: "pixel.png" });
  const assertImageLoaded = () =>
    expect.poll(() => image.evaluate((element: HTMLImageElement) => element.naturalWidth)).toBeGreaterThan(0);
  await open("chat");

  const chooser = page.waitForEvent("filechooser");
  await page.getByRole("button", { name: "Attach files" }).click();
  await (await chooser).setFiles({ name: "pixel.png", mimeType: "image/png", buffer: png });
  await expect(page.getByRole("button", { name: "Remove pixel.png" })).toBeVisible();
  await sendChat(page, question);
  await assertImageLoaded();

  await restart("chat");
  await page.getByRole("navigation", { name: "Conversations" }).getByRole("button", { name: question, exact: true }).click();
  await assertImageLoaded();
});

test("records a voice message with the compact flowing waveform pill and inline mic/stop/spinner controls", async ({ page, open }) => {
  await open("chat");
  const textbox = page.getByRole("textbox", { name: "Message", exact: true });
  await page.getByRole("button", { name: "Start voice input" }).click();

  const card = page.getByRole("group", { name: "Voice recording" });
  await expect(card).toBeVisible();
  await expect(card).toContainText("0:01");
  await expect(card.locator("button")).toHaveCount(0);
  await expect(card).not.toContainText(/local|provider|browser/i);

  const waveform = card.locator("[data-voice-waveform]");
  await expect(waveform).toBeVisible();
  const waveformBox = await waveform.boundingBox();
  expect(waveformBox?.width ?? 0).toBeGreaterThan(0);
  expect(waveformBox?.width ?? 999).toBeLessThanOrEqual(105);
  await expect(card.locator("[data-voice-bar]").first()).toBeVisible();

  // Stop button lives inline in the composer, not inside the floating recording pill.
  const stopBtn = page.getByRole("button", { name: "Stop recording" });
  await expect(stopBtn).toBeVisible();
  await expect(stopBtn).toHaveAttribute("aria-pressed", "true");
  // Text input stays visible and usable while the floating card is active.
  await expect(textbox).toBeVisible();

  // Briefly delay transcription so the immediate card removal and inline spinner are observable.
  let releaseTranscribe: (() => void) | undefined;
  const transcribeBlocked = new Promise<void>((resolve) => {
    releaseTranscribe = resolve;
  });
  let transcribeSeen: (() => void) | undefined;
  const transcribeStarted = new Promise<void>((resolve) => {
    transcribeSeen = resolve;
  });
  await page.route("**/api/chat/transcribe", async (route) => {
    transcribeSeen?.();
    await transcribeBlocked;
    await route.continue();
  });

  await stopBtn.click();
  await expect(card).toHaveCount(0);
  await expect(page.locator("[data-voice-transcribing-card]")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Transcribing…" })).toBeVisible();
  await transcribeStarted;
  releaseTranscribe?.();

  await expect(textbox).toHaveValue(question);
  await page.unroute("**/api/chat/transcribe");
  await expect(page.getByRole("button", { name: "Start voice input" })).toBeVisible();

  await page.getByRole("button", { name: "Send message" }).click();
  await expect(page.getByRole("log").getByRole("heading", { name: "Overdue tasks · 1" })).toBeVisible();
});

test("hides prompt starters and deletes a conversation with inline confirmation", async ({ page, open }) => {
  await open("chat");
  await expect(page.getByText("Prompt starters")).toHaveCount(0);
  await expect(page.getByRole("button", { name: /Triage my inbox/i })).toHaveCount(0);

  await sendChat(page, question);

  const conversations = page.getByRole("navigation", { name: "Conversations" });
  const card = conversations.locator("li", {
    has: page.getByRole("button", { name: question, exact: true }),
  });
  await expect(card).toBeVisible();

  await chooseAction(page, question, "Delete");
  await expect(card).toHaveAttribute("data-confirming", "true");
  await expect(card.getByRole("button", { name: `Cancel delete ${question}`, exact: true })).toBeFocused();
  await expect(card.getByRole("button", { name: `Confirm delete ${question}`, exact: true })).toBeVisible();

  await card.getByRole("button", { name: `Cancel delete ${question}`, exact: true }).click();
  await expect(card).not.toHaveAttribute("data-confirming");
  await expect(card).toBeVisible();

  await chooseAction(page, question, "Delete");
  await expect(card).toHaveAttribute("data-confirming", "true");
  await card.getByRole("button", { name: `Confirm delete ${question}`, exact: true }).click();
  await expect(conversations.getByRole("button", { name: question, exact: true })).toHaveCount(0);
});

test("renames a conversation, keeps the title after a restart, and exports it", async ({ page, open, restart, checkA11y }) => {
  const renamed = "Launch checklist";
  const conversations = page.getByRole("navigation", { name: "Conversations" });
  await open("chat");
  await sendChat(page, question);

  await chooseAction(page, question, "Rename");
  const input = conversations.getByRole("textbox", { name: `Rename ${question}`, exact: true });
  await expect(input).toBeFocused();
  await checkA11y("chat");
  await input.press("Escape");
  await expect(conversations.getByRole("button", { name: question, exact: true })).toBeVisible();

  await chooseAction(page, question, "Rename");
  await input.fill(`  ${renamed}  `);
  await input.press("Enter");
  await expect(conversations.getByRole("button", { name: renamed, exact: true })).toBeVisible();
  await expect(conversations.getByRole("button", { name: `Actions for ${renamed}`, exact: true })).toBeFocused();

  await restart("chat");
  await expect(conversations.getByRole("button", { name: renamed, exact: true })).toBeVisible();

  const downloading = page.waitForEvent("download");
  await chooseAction(page, renamed, "Export as Markdown");
  const download = await downloading;
  expect(download.suggestedFilename()).toBe("launch-checklist.md");
  const markdown = await readFile(await download.path(), "utf8");
  expect(markdown).toContain(`# ${renamed}\n\n## You\n\n${question}`);
  expect(markdown).toContain("## Assistant");
});

test("bulk selects and deletes multiple conversations", async ({ page, open, restart }) => {
  await open("chat");
  const firstPrompt = "Show my overdue tasks";
  const secondPrompt = "Summarize my tasks";

  await sendChat(page, firstPrompt);
  await page.getByRole("button", { name: "New chat", exact: true }).click();
  await sendChat(page, secondPrompt);

  const conversations = page.getByRole("navigation", { name: "Conversations" });
  await expect(conversations.getByRole("button", { name: firstPrompt, exact: true })).toBeVisible();
  await expect(conversations.getByRole("button", { name: secondPrompt, exact: true })).toBeVisible();

  await page.getByRole("button", { name: "Select", exact: true }).click();
  await conversations.getByRole("checkbox", { name: `Select ${firstPrompt}`, exact: true }).click();
  await conversations.getByRole("checkbox", { name: `Select ${secondPrompt}`, exact: true }).click();
  await page.getByRole("button", { name: "Delete selected (2)", exact: true }).click();
  await page.getByRole("button", { name: "Confirm delete 2 selected chats", exact: true }).click();

  await expect(conversations.getByRole("button", { name: firstPrompt, exact: true })).toHaveCount(0);
  await expect(conversations.getByRole("button", { name: secondPrompt, exact: true })).toHaveCount(0);

  await restart("chat");
  await expect(conversations.getByRole("button", { name: firstPrompt, exact: true })).toHaveCount(0);
  await expect(conversations.getByRole("button", { name: secondPrompt, exact: true })).toHaveCount(0);
});

test("keeps document scroll locked to the viewport when the chat thread overflows", async ({ page, open }) => {
  await open("chat");
  for (let i = 0; i < 4; i++) {
    await sendChat(page, `Show my overdue tasks (${i + 1})`, i + 1);
  }

  const metrics = await page.evaluate(() => {
    window.scrollTo(0, 9999);
    const log = document.querySelector('[role="log"]');
    return {
      innerHeight: window.innerHeight,
      docScrollHeight: document.documentElement.scrollHeight,
      scrollY: window.scrollY,
      logClientHeight: log?.clientHeight ?? 0,
      logScrollHeight: log?.scrollHeight ?? 0,
    };
  });

  expect(metrics.logScrollHeight).toBeGreaterThan(metrics.logClientHeight);
  expect(metrics.docScrollHeight).toBeLessThanOrEqual(metrics.innerHeight);
  expect(metrics.scrollY).toBe(0);
});
