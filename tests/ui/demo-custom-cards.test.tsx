import type { ChatRequest } from "@pelen/kit/chat";
import { render, screen, waitFor } from "@solidjs/testing-library";
import { userEvent } from "@testing-library/user-event";
import { afterEach, expect, it, vi } from "vitest";
import { DEMO_PROPOSAL_PROMPT } from "../../demo/chat-card-prompts.js";
import { ChatProvider } from "../../demo/client/chat-context.js";
import { Assistant } from "../../demo/client/pages/assistant.js";

const requests = vi.hoisted(() => [] as ChatRequest["message"][]);

vi.mock("../../demo/client/trpc.js", async () => {
  const { scriptedTransport: transport } = await import("@pelen/kit/chat");
  return {
    chatTransport: transport({
      speed: 0,
      script: ({ message }) => {
        requests.push(message);
        const done = { type: "done", finishReason: "stop" } as const;
        if (message.content !== DEMO_PROPOSAL_PROMPT) return [done];
        return [
          { type: "session", sessionId: "demo-session", messageId: "proposal-message" },
          {
            type: "custom",
            part: { type: "custom", id: "proposal", kind: "demo.proposal", data: { label: "Run the example job" } },
          },
          done,
        ];
      },
    }),
    pelenClient: { chat: { listSessions: { query: async () => [] } } },
  };
});

afterEach(() => {
  vi.unstubAllGlobals();
});

it("starts the example job with text only and preserves the pending composer submission", async () => {
  vi.stubGlobal("fetch", async () => Response.json({ mode: "mock" }));
  const user = userEvent.setup();
  const { container } = render(() => <ChatProvider><Assistant /></ChatProvider>);
  const composer = screen.getByRole("textbox");
  await waitFor(() => expect(composer).toBeEnabled());
  await user.click(screen.getByRole("button", { name: DEMO_PROPOSAL_PROMPT }));
  const start = await screen.findByRole("button", { name: "Start job" });

  const fileInput = container.querySelector<HTMLInputElement>('input[type="file"]')!;
  await user.upload(fileInput, new File(["draft"], "notes.txt", { type: "text/plain" }));
  await user.type(composer, "My pending draft");
  expect(screen.getByRole("button", { name: "Remove notes.txt" })).toBeVisible();

  await user.click(start);
  expect(requests[1]).toEqual({ content: "Start the example job" });
  expect(composer).toHaveValue("My pending draft");
  expect(screen.getByRole("button", { name: "Remove notes.txt" })).toBeVisible();

  await user.click(screen.getByRole("button", { name: "Send message" }));
  expect(requests[2]).toEqual({
    content: "My pending draft",
    attachments: [{ id: expect.any(String), name: "notes.txt", mimeType: "text/plain", size: 5 }],
  });
  expect(composer).toHaveValue("");
  expect(screen.queryByRole("button", { name: "Remove notes.txt" })).toBeNull();
});
