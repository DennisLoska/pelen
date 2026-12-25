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

test("records a voice message", async ({ page, open }) => {
  await open("chat");
  await page.getByRole("button", { name: "Start voice input" }).click();
  await expect(page.getByLabel("Voice recording")).toContainText("0:01");
  await page.getByRole("button", { name: "Stop recording" }).click();
  await expect(page.getByRole("button", { name: /^Remove voice-/ })).toBeVisible();
  const thread = await sendChat(page, question);
  await expect(thread.getByRole("button", { name: "Play audio" })).toBeVisible();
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

  await card.hover();
  await card.getByRole("button", { name: `Delete ${question}`, exact: true }).click();
  await expect(card).toHaveAttribute("data-confirming", "true");
  await expect(card.getByRole("button", { name: `Confirm delete ${question}`, exact: true })).toBeVisible();

  await card.getByRole("button", { name: `Cancel delete ${question}`, exact: true }).click();
  await expect(card).not.toHaveAttribute("data-confirming");
  await expect(card).toBeVisible();

  await card.hover();
  await card.getByRole("button", { name: `Delete ${question}`, exact: true }).click();
  await expect(card).toHaveAttribute("data-confirming", "true");
  await card.getByRole("button", { name: `Confirm delete ${question}`, exact: true }).click();
  await expect(conversations.getByRole("button", { name: question, exact: true })).toHaveCount(0);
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
