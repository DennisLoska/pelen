import { render, screen, waitFor } from "@solidjs/testing-library";
import { createSignal, Show } from "solid-js";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ChatComposer } from "../../../src/ui/chat/chat-composer.js";
import { FloatingVadButton } from "../../../src/ui/voice/floating-vad-button.js";

const rect = (left: number, top: number, width: number, height: number): DOMRect =>
  ({ left, top, width, height, right: left + width, bottom: top + height, x: left, y: top, toJSON: () => ({}) });

afterEach(() => {
  vi.restoreAllMocks();
});

describe("FloatingVadButton over a ChatComposer", () => {
  /** A 1024x768 window; the button rests 16px from the bottom left, the composer spans `composerLeft..`. */
  const layout = (composerLeft: number) => {
    vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (this: Element) {
      if (this.hasAttribute("data-floating-vad-button")) {
        return rect(16, 704 - Number(this.getAttribute("data-vad-lift") ?? 0), 48, 48);
      }
      return this.hasAttribute("data-chat-composer") ? rect(composerLeft, 700, 600, 56) : rect(0, 0, 0, 0);
    });
  };

  it("lifts above a composer it would cover and settles back when it is gone", async () => {
    layout(12);
    const [open, setOpen] = createSignal(true);
    render(() => (
      <>
        <Show when={open()}><ChatComposer onSend={() => {}} /></Show>
        <FloatingVadButton />
      </>
    ));
    const button = screen.getByRole("button", { name: "Start voice activity detection" });
    // 768 - 700 (composer top) + 8px gap - 16px resting offset
    await waitFor(() => expect(button).toHaveAttribute("data-vad-lift", "60"));
    setOpen(false);
    await waitFor(() => expect(button).not.toHaveAttribute("data-vad-lift"));
  });

  it("stays put beside a composer it does not cover", async () => {
    layout(300);
    render(() => (<><ChatComposer onSend={() => {}} /><FloatingVadButton /></>));
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(screen.getByRole("button", { name: "Start voice activity detection" })).not.toHaveAttribute("data-vad-lift");
  });
});
