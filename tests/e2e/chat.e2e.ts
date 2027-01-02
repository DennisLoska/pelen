import { readFile } from "node:fs/promises";
import type { Page } from "@playwright/test";
import { MARKDOWN_FEATURES } from "../ui/fixtures/markdown-features.js";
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

test("renders a formatted reply", async ({ page, open, checkA11y }) => {
  // The shared fixture message, with its own-site media pointed at files that the demo serves.
  const reply = MARKDOWN_FEATURES.replace("/files/cat.png", "/media/gallery-1.webp")
    .replace("/files/clip.mp4", "/media/demo-clip.mp4")
    .replace("/api/file?path=/home/me/demo.webm", "/media/demo-clip.mp4");
  const events = [
    { type: "session", sessionId: "formatted", messageId: "formatted-reply" },
    { type: "delta", text: reply },
    { type: "done", finishReason: "stop" },
  ];
  await open("chat");
  // A stored conversation first, so that the list beside the scripted reply is not empty.
  await sendChat(page, question);
  await page.route("**/api/chat", (route) =>
    route.fulfill({
      headers: { "content-type": "text/event-stream", "x-pelen-chat": "1" },
      body: events.map((event) => `data: ${JSON.stringify(event)}\n\n`).join(""),
    }),
  );
  await sendChat(page, "Show every feature", 2);
  const thread = page.getByRole("log");
  await expect(thread.getByRole("table")).toBeVisible();
  await expect(thread.getByRole("group", { name: "Video player: a linked video file" })).toBeVisible();
  await expect.poll(() => thread.locator("video").first().evaluate((video: HTMLVideoElement) => video.videoWidth)).toBeGreaterThan(0);
  await expect(thread.getByRole("link", { name: "https://example.com/bare", exact: true })).toBeVisible();
  await thread.getByRole("link", { name: "1", exact: true }).click();
  await expect(thread.getByText("The footnote text.")).toBeInViewport();
  await checkA11y("chat");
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

test("anchors scroll at the user prompt during long streaming and shows Jump to answer when scrolled away", async ({ page, open }) => {
  await page.addInitScript(() => {
    const originalFetch = window.fetch.bind(window);
    const makeParagraphs = (prefix: string, count: number): string =>
      Array.from(
        { length: count },
        (_, i) =>
          `${prefix} paragraph ${i + 1}: Lorem ipsum dolor sit amet, consectetur adipiscing elit. Sed do eiusmod tempor incididunt ut labore et dolore magna aliqua.`,
      ).join("\n\n");

    window.fetch = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      const body = typeof init?.body === "string" ? init.body : "";
      if (url.includes("/api/chat") && !url.includes("/api/chat/") && body.includes("__LONG_STREAM__")) {
        const encoder = new TextEncoder();
        const stream = new ReadableStream<Uint8Array>({
          start(controller) {
            const sendEvent = (payload: Record<string, unknown>): void => {
              controller.enqueue(encoder.encode(`data: ${JSON.stringify(payload)}\n\n`));
            };
            const messageId = `e2e-long-${Date.now()}`;
            sendEvent({ type: "session", sessionId: "e2e-long-stream", messageId });
            sendEvent({
              type: "delta",
              text: `### Start of long answer\n\n${makeParagraphs("Chunk 1", 18)}\n\n`,
            });
            (window as unknown as { __releaseStream?: () => void }).__releaseStream = () => {
              sendEvent({
                type: "delta",
                text: `${makeParagraphs("Chunk 2", 18)}\n\n### End of long answer`,
              });
              sendEvent({
                type: "done",
                finishReason: "stop",
                usage: { inputTokens: 10, outputTokens: 200, totalTokens: 210 },
              });
              controller.close();
            };
          },
        });
        return new Response(stream, {
          status: 200,
          headers: {
            "content-type": "text/event-stream; charset=utf-8",
            "x-pelen-chat": "1",
          },
        });
      }
      return originalFetch(input, init);
    };
  });

  // 1. Full-screen chat: stops scrolling once the user prompt reaches the top.
  await open("chat");
  await sendChat(page, "Show my overdue tasks", 1);
  await page.getByRole("textbox", { name: "Message", exact: true }).fill("__LONG_STREAM__ full screen");
  await page.getByRole("button", { name: "Send message" }).click();

  const log = page.getByRole("log");
  await expect(log.getByText("Start of long answer")).toBeVisible();

  const beforeRelease = await page.evaluate(() => {
    const el = document.querySelector('[role="log"]') as HTMLElement;
    const rows = Array.from(el.querySelectorAll<HTMLElement>("[data-message-id]"));
    const userRow = rows.find((r) => r.textContent?.includes("__LONG_STREAM__ full screen"))!;
    const userOffset = userRow.getBoundingClientRect().top - el.getBoundingClientRect().top;
    return {
      scrollTop: el.scrollTop,
      scrollHeight: el.scrollHeight,
      clientHeight: el.clientHeight,
      userOffset,
    };
  });
  expect(beforeRelease.scrollHeight).toBeGreaterThan(beforeRelease.clientHeight + 200);
  expect(beforeRelease.userOffset).toBeGreaterThanOrEqual(-4);
  expect(beforeRelease.userOffset).toBeLessThanOrEqual(40);
  expect(beforeRelease.scrollHeight - beforeRelease.scrollTop - beforeRelease.clientHeight).toBeGreaterThan(100);

  await page.evaluate(() => {
    (window as unknown as { __releaseStream?: () => void }).__releaseStream?.();
  });
  await expect(log.getByText("End of long answer")).toBeAttached();

  const afterRelease = await page.evaluate(() => {
    const el = document.querySelector('[role="log"]') as HTMLElement;
    return { scrollTop: el.scrollTop, scrollHeight: el.scrollHeight };
  });
  expect(afterRelease.scrollHeight).toBeGreaterThan(beforeRelease.scrollHeight + 200);
  expect(Math.abs(afterRelease.scrollTop - beforeRelease.scrollTop)).toBeLessThanOrEqual(2);
  await expect(page.getByRole("button", { name: "Jump to answer" })).toHaveCount(0);

  // 2. Side panel: manual scroll is preserved and Jump to answer appears centered at the bottom.
  await open("tasks");
  await page.getByRole("button", { name: "Open assistant" }).click();
  const sidebar = page.getByRole("complementary", { name: "Pelenloth AI" });
  await expect(sidebar).toBeVisible();

  await sidebar.getByRole("textbox", { name: "Message", exact: true }).fill("__LONG_STREAM__ side panel");
  await sidebar.getByRole("button", { name: "Send message" }).click();
  const sideLog = sidebar.getByRole("log");
  await expect(sideLog.getByText("Start of long answer")).toBeVisible();

  // User scrolls down past the start of the answer.
  const beforeSideRelease = await sidebar.locator('[role="log"]').evaluate((el: HTMLElement) => {
    el.scrollTop = el.scrollHeight;
    const marker = Array.from(el.querySelectorAll("p")).find((p) =>
      p.textContent?.includes("Chunk 1 paragraph 18"),
    )!;
    return {
      scrollTop: el.scrollTop,
      scrollHeight: el.scrollHeight,
      markerTop: marker.getBoundingClientRect().top - el.getBoundingClientRect().top,
    };
  });
  expect(beforeSideRelease.scrollTop).toBeGreaterThan(200);

  // Finish streaming: visible text must stay put (not jump to the new bottom),
  // and Jump to answer appears at the bottom center.
  await page.evaluate(() => {
    (window as unknown as { __releaseStream?: () => void }).__releaseStream?.();
  });
  await expect(sideLog.getByText("End of long answer")).toBeAttached();

  const afterSideRelease = await sidebar.locator('[role="log"]').evaluate((el: HTMLElement) => {
    const marker = Array.from(el.querySelectorAll("p")).find((p) =>
      p.textContent?.includes("Chunk 1 paragraph 18"),
    )!;
    return {
      scrollTop: el.scrollTop,
      scrollHeight: el.scrollHeight,
      clientHeight: el.clientHeight,
      markerTop: marker.getBoundingClientRect().top - el.getBoundingClientRect().top,
    };
  });
  expect(afterSideRelease.scrollHeight).toBeGreaterThan(beforeSideRelease.scrollHeight + 400);
  expect(
    afterSideRelease.scrollHeight - afterSideRelease.scrollTop - afterSideRelease.clientHeight,
  ).toBeGreaterThan(300);
  expect(Math.abs(afterSideRelease.markerTop - beforeSideRelease.markerTop)).toBeLessThanOrEqual(4);

  const jumpBtn = sidebar.getByRole("button", { name: "Jump to answer" });
  await expect(jumpBtn).toBeVisible();
  await expect(jumpBtn).toHaveAttribute("data-answer-cue", "true");

  // Clicking Jump to answer jumps back to the start of the answer and hides the button.
  await jumpBtn.click();
  await expect(jumpBtn).toHaveCount(0);
  await expect(sideLog.getByText("Start of long answer")).toBeInViewport();
});

test("keeps the composer clear of the floating VAD button on narrow screens", async ({ page, open }) => {
  await page.addInitScript(() => localStorage.setItem("pelen-chat-preferences", JSON.stringify({ vadEnabled: true })));
  for (const viewport of [{ width: 1024, height: 768 }, { width: 390, height: 844 }]) {
    await page.setViewportSize(viewport);
    await open("chat");
    await expect(page.locator("[data-floating-vad-button]")).toBeVisible();
    // A trial click fails when another element would receive it.
    await page.getByRole("button", { name: /^Attach/ }).click({ trial: true, timeout: 5_000 });
  }
});
