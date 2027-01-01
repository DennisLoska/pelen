import { render, screen, waitFor, within } from "@solidjs/testing-library";
import { userEvent } from "@testing-library/user-event";
import { axe } from "vitest-axe";
import { describe, expect, it, vi } from "vitest";
import type { AiCapability, AiRoute, AiSettingsSnapshot } from "../../src/chat/index.js";
import { MAX_LADDER_ROUTES as SERVER_LIMIT } from "../../src/chat/ladder-routes.js";
import { MAX_LADDER_ROUTES } from "../../src/ui/ai/merge-models.js";
import { createAiSettings, FallbackLadderEditor } from "../../src/ui/index.js";
import { deferred } from "../helpers/async.js";
import {
  defaultsSnapshot,
  embeddingState,
  fakeSettingsClient,
  savedSnapshot,
  withCapability,
  withSavedLadder,
} from "./fixtures/ai-settings.js";
import { mockRowRects, pointerEvent } from "./helpers/drag.js";
import { mockMatchMedia, REDUCED_MOTION_QUERY } from "./helpers/match-media.js";

const CLAUDE: AiRoute = { provider: "anthropic", model: "claude-x" };
const SONNET: AiRoute = { provider: "anthropic", model: "claude-sonnet" };
const GPT: AiRoute = { provider: "openai", model: "gpt-x" };
const DEEPSEEK: AiRoute = { provider: "opencode-go", model: "deepseek-v4" };
const embeddingSnapshot = withCapability(defaultsSnapshot, "embedding", embeddingState);

async function setup(
  snapshot: AiSettingsSnapshot = defaultsSnapshot,
  options: { capability?: AiCapability; readOnly?: boolean; client?: Parameters<typeof fakeSettingsClient>[1] } = {},
) {
  const client = fakeSettingsClient(snapshot, options.client);
  const settings = createAiSettings({ client });
  const view = render(() => (
    <FallbackLadderEditor capability={options.capability ?? "chat"} readOnly={options.readOnly} settings={settings} />
  ));
  await screen.findByRole("list", { name: / fallback steps$/ });
  return { ...view, client, settings, user: userEvent.setup() };
}

const rows = (): HTMLElement[] =>
  within(screen.getByRole("list", { name: / fallback steps$/ })).getAllByRole("listitem");
/** Model IDs of the steps in display order. */
const order = (): (string | null | undefined)[] =>
  rows().map((row) => row.querySelector("[data-model]")?.getAttribute("data-model"));
const button = (name: string | RegExp): HTMLElement => screen.getByRole("button", { name });
const handleOf = (row: HTMLElement): HTMLElement => row.querySelector("[data-drag-handle]")!;
const drag = (handle: HTMLElement, from: number, to: number): void => {
  handle.dispatchEvent(pointerEvent("pointerdown", { clientY: from }));
  window.dispatchEvent(pointerEvent("pointermove", { clientY: to }));
};
const drop = (clientY: number): void => void window.dispatchEvent(pointerEvent("pointerup", { clientY }));
const httpError = (status: number) => Object.assign(new Error("request failed"), { status });

describe("FallbackLadderEditor", () => {
  it("lists the steps with their provider and what keeps them from answering", async () => {
    const { container } = await setup();
    expect(order()).toEqual(["claude-x", "gpt-x", "deepseek-v4"]);
    expect(rows()[0]).toHaveTextContent("Claude X Anthropic");
    expect(rows()[1]).toHaveTextContent("cooldown until");
    expect(rows()[1]!.querySelector("time")).toHaveAttribute("datetime", "2026-12-06T21:00:00.000Z");
    expect(rows()[2]).toHaveTextContent("unconfigured");
    expect(button("Text model for step 2: GPT X, OpenAI")).toHaveAccessibleDescription(/cooldown until/);
    expect(screen.getByText("Deployment Defaults")).toBeInTheDocument();
    for (const name of ["Save text ladder", "Discard text ladder changes", "Reset text ladder to defaults"]) {
      expect(button(name)).toBeDisabled();
    }
    expect(button("Move Claude X up")).toBeDisabled();
    expect(button("Move DeepSeek V4 down")).toBeDisabled();
    expect(await axe(container)).toHaveNoViolations();
  });

  it("shows a draft until it is saved, and announces the result", async () => {
    const { client, user } = await setup();
    await user.click(button("Move GPT X up"));
    expect(screen.getByText("Unsaved")).toBeInTheDocument();
    expect(client.saveLadder).not.toHaveBeenCalled();
    await user.click(button("Save text ladder"));
    expect(await screen.findByText("Ladder saved.")).toBeInTheDocument();
    expect(client.saveLadder).toHaveBeenCalledWith(
      { capability: "chat", expectedRevision: "r1", routes: [GPT, CLAUDE, DEEPSEEK] },
      expect.any(AbortSignal),
    );
    expect(screen.getByText("Saved ladder")).toBeInTheDocument();
    // The pressed button is disabled now, so the block takes the focus.
    expect(screen.getByRole("group", { name: "Text fallback ladder" })).toHaveFocus();
  });

  it("discards a draft and resets a saved ladder", async () => {
    const { client, user } = await setup(savedSnapshot);
    await user.click(button("Move Claude X up"));
    await user.click(button("Discard text ladder changes"));
    expect(order()).toEqual(["gpt-x", "claude-x"]);
    await user.click(button("Reset text ladder to defaults"));
    await waitFor(() => expect(order()).toEqual(["claude-x", "gpt-x", "deepseek-v4"]));
    expect(client.saveLadder).toHaveBeenCalledWith(
      { capability: "chat", expectedRevision: "r1+", routes: null },
      expect.any(AbortSignal),
    );
  });

  it("asks for models only when a list opens, and replaces a step in place", async () => {
    const { client, user } = await setup();
    const row = rows()[0]!;
    expect(client.models).not.toHaveBeenCalled();
    await user.click(button(/^Text model for step 1/));
    const list = await screen.findByRole("listbox", { name: "Text model for step 1" });
    expect(client.models).toHaveBeenCalledTimes(3);
    // Models of other steps are not offered twice.
    expect(within(list).getAllByRole("option").map((option) => option.dataset["model"]))
      .toEqual(["claude-x", "claude-sonnet", "gpt-mini"]);
    await user.click(within(list).getByRole("option", { name: /Claude Sonnet/ }));
    expect(order()).toEqual(["claude-sonnet", "gpt-x", "deepseek-v4"]);
    expect(rows()[0]).toBe(row);
    expect(row).toHaveAttribute("data-unsaved", "true");
    expect(rows()[1]).not.toHaveAttribute("data-unsaved");
    await waitFor(() => expect(button(/^Text model for step 1/)).toHaveFocus());
  });

  it("adds and removes steps, and keeps the last one", async () => {
    const { user } = await setup(withSavedLadder(defaultsSnapshot, "chat", [CLAUDE]));
    expect(button("Remove Claude X")).toBeDisabled();
    expect(button("Reorder Claude X")).toBeDisabled();
    await user.click(button("Add step to the text ladder"));
    await user.click(await screen.findByRole("option", { name: /Claude Sonnet/ }));
    expect(order()).toEqual(["claude-x", "claude-sonnet"]);
    expect(screen.getByText("Added Anthropic Claude Sonnet at position 2 of 2")).toBeInTheDocument();
    await user.click(button("Remove Claude X"));
    expect(order()).toEqual(["claude-sonnet"]);
    expect(screen.getByText("Removed Claude X")).toBeInTheDocument();
    expect(screen.getByRole("group", { name: "Text fallback ladder" })).toHaveFocus();
  });

  it("stops at the step limit of the server", async () => {
    expect(MAX_LADDER_ROUTES).toBe(SERVER_LIMIT);
    const routes = Array.from({ length: SERVER_LIMIT }, (_, index) => ({ provider: "openai", model: `gpt-${index}` }));
    await setup(withSavedLadder(defaultsSnapshot, "chat", routes));
    expect(screen.getByText(`The ladder is at its limit of ${SERVER_LIMIT} steps.`)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /^Add step/ })).not.toBeInTheDocument();
  });

  it.each([["readOnly", true, true], ["the server", undefined, false]] as const)(
    "has no controls when %s does not allow changes",
    async (_name, readOnly, editable) => {
      const { container, client } = await setup(editable ? defaultsSnapshot : withCapability(defaultsSnapshot, "chat", { editable, ladder: undefined }), { readOnly });
      expect(rows().map((row) => row.textContent)).toEqual([
        expect.stringContaining("Claude X"), expect.stringContaining("GPT X"), expect.stringContaining("DeepSeek V4"),
      ]);
      expect(screen.queryByRole("button")).not.toBeInTheDocument();
      expect(client.models).not.toHaveBeenCalled();
      expect(await axe(container)).toHaveNoViolations();
    },
  );

  it("keeps the list as it was while it closes after the last model was added", async () => {
    // jsdom runs no CSS animations: without these names the list would be gone at once.
    const computed = window.getComputedStyle.bind(window);
    const styles = vi.spyOn(window, "getComputedStyle").mockImplementation((element, pseudo) => {
      const style = computed(element, pseudo);
      const name = element.hasAttribute("data-closed") ? "fade-out" : element.hasAttribute("data-expanded") ? "fade-in" : "none";
      return new Proxy(style, {
        get: (target, key) => {
          if (key === "animationName") return name;
          const value: unknown = Reflect.get(target, key, target);
          return typeof value === "function" ? value.bind(target) : value;
        },
      });
    });
    try {
      const { user } = await setup();
      await user.click(button("Remove DeepSeek V4"));
      await user.click(button("Add step to the text ladder"));
      await user.type(screen.getByRole("combobox"), "deepseek");
      const option = screen.getByRole("option", { name: /DeepSeek V4/ });
      await user.click(option);
      expect(order()).toEqual(["claude-x", "gpt-x", "deepseek-v4"]);
      expect(screen.getByRole("dialog")).toContainElement(option);
    } finally {
      styles.mockRestore();
    }
  });

  it("offers to repair a saved ladder that is no longer valid", async () => {
    const snapshot = withCapability(defaultsSnapshot, "chat", {
      ladder: { revision: "r1", deployment: [CLAUDE], saved: [{ provider: "gone", model: "old" }, CLAUDE], invalid: true },
    });
    const { user, client } = await setup(snapshot);
    expect(screen.getByText(/Save an updated ladder or reset/)).toBeInTheDocument();
    await user.click(button("Remove old"));
    await user.click(button("Save text ladder"));
    await waitFor(() => expect(screen.queryByText(/no longer valid/)).not.toBeInTheDocument());
    expect(client.saveLadder.mock.calls[0]![0].routes).toEqual([CLAUDE]);
  });
});

describe("FallbackLadderEditor failures", () => {
  it.each([
    [400, "chat", "Check that each provider and model is eligible."],
    [400, "embedding", "Every step must be an eligible model in the same Embedding Space."],
    [503, "chat", "Could not update the fallback ladder. Try again."],
  ] as const)("keeps the draft after a %i for %s", async (status, capability, message) => {
    const snapshot = withSavedLadder(embeddingSnapshot, "embedding", [
      { provider: "lmstudio", model: "qwen-embed" }, { provider: "openai", model: "qwen-embed" },
    ]);
    const { user } = await setup(snapshot, {
      capability,
      client: { saveLadder: async () => { throw httpError(status); } },
    });
    const before = order();
    await user.click(screen.getAllByRole("button", { name: /^Move .* down$/ })[0]!);
    await user.click(button(/^Save /));
    expect(await screen.findByRole("alert")).toHaveTextContent(message);
    expect(order().slice(0, 2)).toEqual([before[1], before[0]]);
    expect(button(/^Save /)).toBeEnabled();
    // The next change starts over.
    await user.click(screen.getAllByRole("button", { name: /^Move .* down$/ })[0]!);
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("shows the newer ladder after a conflict and drops the draft on request", async () => {
    const latest = withSavedLadder(defaultsSnapshot, "chat", [SONNET]);
    const get = vi.fn(async () => defaultsSnapshot);
    const { user, container } = await setup(defaultsSnapshot, {
      client: { get, saveLadder: async () => { throw httpError(409); } },
    });
    get.mockResolvedValue(latest);
    await user.click(button("Remove GPT X"));
    await user.click(button("Save text ladder"));
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("This ladder changed since you started editing. It is now:1. Claude Sonnet (Anthropic)");
    expect(order()).toEqual(["claude-x", "deepseek-v4"]);
    expect(button("Save text ladder")).toBeDisabled();
    expect(await axe(container)).toHaveNoViolations();
    await user.click(button("Drop my changes"));
    expect(order()).toEqual(["claude-sonnet"]);
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("lets the user load the newer ladder again when that failed after a conflict", async () => {
    const get = vi.fn(async () => defaultsSnapshot);
    const { user } = await setup(defaultsSnapshot, {
      client: { get, saveLadder: async () => { throw httpError(409); } },
    });
    get.mockRejectedValueOnce(httpError(500));
    await user.click(button("Remove GPT X"));
    await user.click(button("Save text ladder"));
    expect(await screen.findByRole("alert")).toHaveTextContent("The saved ladder changed.");
    get.mockResolvedValue(withSavedLadder(defaultsSnapshot, "chat", [SONNET]));
    await user.click(await screen.findByRole("button", { name: "Try again" }));
    expect(await screen.findByText(/1\. Claude Sonnet/)).toBeInTheDocument();
  });

  it("confirms an embedding ladder of another Embedding Space", async () => {
    const { user, client } = await setup(embeddingSnapshot, { capability: "embedding" });
    await user.click(button(/^Embedding model for step 1/));
    await user.click(await screen.findByRole("option", { name: /Nomic Embed/ }));
    await user.click(button("Save embedding ladder"));
    const dialog = await screen.findByRole("dialog", { name: "Re-index required" });
    expect(dialog).toHaveTextContent("Nomic Embed uses a different Embedding Space.");
    expect(client.saveLadder).not.toHaveBeenCalled();
    await user.click(within(dialog).getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    await waitFor(() => expect(order()).toEqual(["nomic-embed"]));

    await user.click(button("Save embedding ladder"));
    await user.click(await screen.findByRole("button", { name: "Replace ladder" }));
    await waitFor(() => expect(screen.getByText("Saved ladder")).toBeInTheDocument());
    expect(client.saveLadder).toHaveBeenCalledOnce();
  });

  it("keeps an open confirmation when the settings are loaded again", async () => {
    const { user, client, settings } = await setup(embeddingSnapshot, {
      capability: "embedding",
      client: { get: async () => structuredClone(embeddingSnapshot) },
    });
    await user.click(button(/^Embedding model for step 1/));
    await user.click(await screen.findByRole("option", { name: /Nomic Embed/ }));
    await user.click(button("Save embedding ladder"));
    await screen.findByRole("dialog", { name: "Re-index required" });
    await settings.refresh();
    await user.click(screen.getByRole("button", { name: "Replace ladder" }));
    await waitFor(() => expect(client.saveLadder).toHaveBeenCalledOnce());
  });

  it("keeps an open confirmation when the settings are loaded again", async () => {
    const { user, client, settings } = await setup(embeddingSnapshot, {
      capability: "embedding",
      client: { get: async () => structuredClone(embeddingSnapshot) },
    });
    await user.click(button(/^Embedding model for step 1/));
    await user.click(await screen.findByRole("option", { name: /Nomic Embed/ }));
    await user.click(button("Save embedding ladder"));
    await screen.findByRole("dialog", { name: "Re-index required" });
    await settings.refresh();
    await user.click(screen.getByRole("button", { name: "Replace ladder" }));
    await waitFor(() => expect(client.saveLadder).toHaveBeenCalledOnce());
  });

  it("stays usable while a save is running", async () => {
    const answer = deferred<AiSettingsSnapshot>();
    const { user } = await setup(defaultsSnapshot, { client: { saveLadder: () => answer.promise } });
    await user.click(button("Move GPT X up"));
    await user.click(button("Save text ladder"));
    expect(button("Save text ladder")).toHaveAttribute("aria-busy", "true");
    await user.click(button("Remove DeepSeek V4"));
    answer.resolve(withSavedLadder(defaultsSnapshot, "chat", [GPT, CLAUDE, DEEPSEEK]));
    await waitFor(() => expect(button("Save text ladder")).toBeEnabled());
    expect(order()).toEqual(["gpt-x", "claude-x"]);
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("leaves the focus on a control that is used while a save is running", async () => {
    const answer = deferred<AiSettingsSnapshot>();
    const { user } = await setup(defaultsSnapshot, { client: { saveLadder: () => answer.promise } });
    await user.click(button("Move GPT X up"));
    await user.click(button("Save text ladder"));
    const handle = button("Reorder Claude X");
    handle.focus();
    answer.resolve(withSavedLadder(defaultsSnapshot, "chat", [GPT, CLAUDE, DEEPSEEK]));
    expect(await screen.findByText("Ladder saved.")).toBeInTheDocument();
    expect(handle).toHaveFocus();
  });

  it("cannot drop the draft while it replaces a newer ladder", async () => {
    const answer = deferred<AiSettingsSnapshot>();
    const { user, settings } = await setup(defaultsSnapshot, {
      client: {
        get: vi.fn(async () => withSavedLadder(defaultsSnapshot, "chat", [SONNET])).mockResolvedValueOnce(defaultsSnapshot),
        saveLadder: () => answer.promise,
      },
    });
    await user.click(button("Remove GPT X"));
    await settings.refresh();
    await user.click(await screen.findByRole("button", { name: "Replace with my changes" }));
    expect(button("Drop my changes")).toBeDisabled();
  });
});

describe("FallbackLadderEditor reordering", () => {
  it("moves a step with the keyboard, keeps the focus on its handle and announces the position", async () => {
    const { user } = await setup();
    const handle = button("Reorder Claude X");
    const row = rows()[0]!;
    handle.focus();
    await user.keyboard("{ArrowDown}");
    expect(order()).toEqual(["gpt-x", "claude-x", "deepseek-v4"]);
    expect(rows()[1]).toBe(row);
    expect(handle).toHaveFocus();
    expect(screen.getByText("Moved Claude X to position 2 of 3")).toBeInTheDocument();
    await user.keyboard("{End}{ArrowDown}");
    expect(order()).toEqual(["gpt-x", "deepseek-v4", "claude-x"]);
    await user.keyboard("{Home}{ArrowUp}");
    expect(order()).toEqual(["claude-x", "gpt-x", "deepseek-v4"]);
    expect(handle).toHaveFocus();
    // Back at the saved order there is nothing to save.
    expect(button("Save text ladder")).toBeDisabled();
  });

  it("keeps the focus on a move button, or on its counterpart at the end of the list", async () => {
    const { user } = await setup();
    await user.click(button("Move Claude X down"));
    expect(button("Move Claude X down")).toHaveFocus();
    await user.keyboard("{Enter}");
    expect(order()).toEqual(["gpt-x", "deepseek-v4", "claude-x"]);
    expect(button("Move Claude X up")).toHaveFocus();
  });

  it("drags a step and makes room for it", async () => {
    await setup();
    const items = rows();
    mockRowRects(items, [48, 80, 60]);
    drag(handleOf(items[0]!), 24, 184);
    expect(items[0]).toHaveAttribute("data-dragging", "true");
    expect(items[0]!.style.transform).toBe("translate3d(0px, 160px, 0px)");
    expect(items[1]!.style.transform).toBe("translate3d(0px, -56px, 0px)");
    // The numbers show where every step would end up.
    expect(items.map((item) => item.querySelector("[aria-hidden]:not(svg)")?.textContent)).toEqual(["3", "1", "2"]);
    drop(184);
    // The row moves to its final slot before the order changes.
    expect(items[0]!.style.transform).toBe("translate3d(0px, 156px, 0px)");
    await waitFor(() => expect(order()).toEqual(["gpt-x", "deepseek-v4", "claude-x"]));
    expect(rows()[2]).toBe(items[0]);
    expect(items[0]!.style.transform).toBe("");
    expect(screen.getByText("Moved Claude X to position 3 of 3")).toBeInTheDocument();
  });

  it("goes on with a drag when the settings are loaded again", async () => {
    const { settings } = await setup(defaultsSnapshot, { client: { get: async () => structuredClone(defaultsSnapshot) } });
    const items = rows();
    mockRowRects(items);
    drag(handleOf(items[0]!), 26, 100);
    await settings.refresh();
    expect(items[0]).toHaveAttribute("data-dragging", "true");
    drop(100);
    await waitFor(() => expect(order()).toEqual(["gpt-x", "claude-x", "deepseek-v4"]));
  });

  it("goes on with a drag when the settings are loaded again", async () => {
    const { settings } = await setup(defaultsSnapshot, { client: { get: async () => structuredClone(defaultsSnapshot) } });
    const items = rows();
    mockRowRects(items);
    drag(handleOf(items[0]!), 26, 100);
    await settings.refresh();
    expect(items[0]).toHaveAttribute("data-dragging", "true");
    drop(100);
    await waitFor(() => expect(order()).toEqual(["gpt-x", "claude-x", "deepseek-v4"]));
  });

  it("drops at once with reduced motion", async () => {
    const media = mockMatchMedia(REDUCED_MOTION_QUERY, true);
    try {
      await setup();
      const items = rows();
      mockRowRects(items);
      drag(handleOf(items[2]!), 146, 10);
      expect(items[0]!.style.transition).toBe("none");
      drop(10);
      expect(order()).toEqual(["deepseek-v4", "claude-x", "gpt-x"]);
    } finally {
      media.restore();
    }
  });

  it("saves a step that is still moving to its slot", async () => {
    const { user, client } = await setup();
    await user.click(button("Remove GPT X"));
    const items = rows();
    mockRowRects(items);
    drag(handleOf(items[0]!), 26, 100);
    drop(100);
    button("Save text ladder").click();
    await screen.findByText("Ladder saved.");
    expect(client.saveLadder.mock.calls[0]![0].routes).toEqual([DEEPSEEK, CLAUDE]);
  });

  it.each([
    ["Escape", () => window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }))],
    ["pointercancel", () => window.dispatchEvent(pointerEvent("pointercancel", { clientY: 150 }))],
    ["a window blur", () => window.dispatchEvent(new Event("blur"))],
    ["a button released elsewhere", () => window.dispatchEvent(pointerEvent("pointermove", { clientY: 160, buttons: 0 }))],
  ])("cancels a drag on %s", async (_name, stop) => {
    await setup();
    const items = rows();
    mockRowRects(items);
    drag(handleOf(items[0]!), 26, 150);
    expect(items[0]).toHaveAttribute("data-dragging", "true");
    stop();
    expect(items[0]).not.toHaveAttribute("data-dragging");
    drop(150);
    expect(order()).toEqual(["claude-x", "gpt-x", "deepseek-v4"]);
    expect(screen.queryByText("Unsaved")).not.toBeInTheDocument();
  });

  it("starts a drag only from the handle", async () => {
    await setup();
    const items = rows();
    mockRowRects(items);
    for (const target of [items[0]!, within(items[0]!).getByRole("button", { name: /^Text model for step 1/ })]) {
      drag(target, 26, 150);
      expect(items[0]).not.toHaveAttribute("data-dragging");
      drop(150);
    }
    expect(order()).toEqual(["claude-x", "gpt-x", "deepseek-v4"]);
  });
});
