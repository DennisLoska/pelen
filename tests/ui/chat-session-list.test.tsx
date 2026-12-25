import { fireEvent, render, screen } from "@solidjs/testing-library";
import { createSignal } from "solid-js";
import { axe } from "vitest-axe";
import { describe, expect, it, vi } from "vitest";
import type { ChatSessionSummary } from "../../src/chat/index.js";
import { ChatSessionList } from "../../src/ui/chat/chat-session-list.js";

const SESSIONS: ChatSessionSummary[] = [
  { id: "s1", title: "Telemetry chat", updatedAt: Date.UTC(2026, 11, 7), messageCount: 4 },
  { id: "s2", title: "Theme polish", updatedAt: Date.UTC(2026, 11, 6), messageCount: 1 },
];

describe("ChatSessionList compact header, collapse rail, and delete", () => {
  it("renders a compact single-row header with 'Chats' and an icon-sized New chat button (not w-full)", async () => {
    const onNew = vi.fn();
    const onSelect = vi.fn();

    const { container } = render(() => (
      <main>
        <ChatSessionList
          sessions={SESSIONS}
          activeId="s1"
          onSelect={onSelect}
          onNew={onNew}
        />
      </main>
    ));

    expect(screen.getByText("Chats")).toBeInTheDocument();
    const newBtn = screen.getByRole("button", { name: /new chat/i });
    expect(newBtn.className).not.toContain("w-full");

    await fireEvent.click(newBtn);
    expect(onNew).toHaveBeenCalledTimes(1);

    expect(screen.getByRole("button", { name: "Telemetry chat" })).toHaveAttribute(
      "aria-current",
      "true",
    );
    await fireEvent.click(screen.getByRole("button", { name: "Theme polish" }));
    expect(onSelect).toHaveBeenCalledWith("s2");

    // Collapse toggle and delete buttons are hidden when optional props are omitted
    expect(screen.queryByRole("button", { name: /collapse sessions/i })).toBeNull();
    expect(screen.queryByRole("button", { name: /delete telemetry chat/i })).toBeNull();

    expect(await axe(container)).toHaveNoViolations();
  });

  it("supports uncontrolled collapsible desktop rail showing Expand sessions and New chat", async () => {
    const onNew = vi.fn();
    const { container } = render(() => (
      <main>
        <ChatSessionList
          sessions={SESSIONS}
          activeId="s1"
          onSelect={() => {}}
          onNew={onNew}
          collapsible
        />
      </main>
    ));

    const collapseBtn = screen.getByRole("button", { name: /collapse sessions/i });
    await fireEvent.click(collapseBtn);

    const expandBtn = screen.getByRole("button", { name: /expand sessions/i });
    expect(expandBtn).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /new chat/i })).toBeInTheDocument();
    expect(screen.queryByText("Telemetry chat")).toBeNull();

    await fireEvent.click(screen.getByRole("button", { name: /new chat/i }));
    expect(onNew).toHaveBeenCalledTimes(1);

    expect(await axe(container)).toHaveNoViolations();

    await fireEvent.click(expandBtn);
    expect(screen.getByText("Telemetry chat")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /collapse sessions/i })).toBeInTheDocument();
  });

  it("supports controlled collapsed / onCollapsedChange state", async () => {
    const [collapsed, setCollapsed] = createSignal(false);
    const onCollapsedChange = vi.fn((next: boolean) => setCollapsed(next));

    render(() => (
      <ChatSessionList
        sessions={SESSIONS}
        activeId="s1"
        onSelect={() => {}}
        onNew={() => {}}
        collapsible
        collapsed={collapsed()}
        onCollapsedChange={onCollapsedChange}
      />
    ));

    await fireEvent.click(screen.getByRole("button", { name: /collapse sessions/i }));
    expect(onCollapsedChange).toHaveBeenCalledWith(true);
    expect(screen.getByRole("button", { name: /expand sessions/i })).toBeInTheDocument();

    await fireEvent.click(screen.getByRole("button", { name: /expand sessions/i }));
    expect(onCollapsedChange).toHaveBeenCalledWith(false);
    expect(screen.getByRole("button", { name: /collapse sessions/i })).toBeInTheDocument();
  });

  it("supports immediate per-session delete without triggering onSelect", async () => {
    const onDelete = vi.fn();
    const onSelect = vi.fn();

    const { container } = render(() => (
      <main>
        <ChatSessionList
          sessions={SESSIONS}
          activeId="s1"
          onSelect={onSelect}
          onNew={() => {}}
          onDelete={onDelete}
        />
      </main>
    ));

    await fireEvent.click(screen.getByRole("button", { name: "Delete Telemetry chat" }));
    expect(onDelete).toHaveBeenCalledTimes(1);
    expect(onDelete).toHaveBeenCalledWith("s1");
    expect(onSelect).not.toHaveBeenCalled();

    expect(await axe(container)).toHaveNoViolations();
  });

  it("keeps the per-session delete button visible on touch devices using [@media(hover:hover)]:opacity-0", () => {
    render(() => (
      <ChatSessionList
        sessions={SESSIONS}
        activeId="s1"
        onSelect={() => {}}
        onNew={() => {}}
        onDelete={() => {}}
      />
    ));

    const deleteBtn = screen.getByRole("button", { name: "Delete Telemetry chat" });
    const classes = deleteBtn.className.split(/\s+/);
    expect(classes).toContain("[@media(hover:hover)]:opacity-0");
    expect(classes).not.toContain("opacity-0");
    expect(classes).toContain("group-hover:opacity-100");
    expect(classes).toContain("group-focus-within:opacity-100");
    expect(classes).toContain("focus-visible:opacity-100");
  });

  it("supports confirmDelete two-step inline confirmation with cancel and confirm", async () => {
    const onDelete = vi.fn();
    const onSelect = vi.fn();

    const { container } = render(() => (
      <main>
        <ChatSessionList
          sessions={SESSIONS}
          activeId="s1"
          onSelect={onSelect}
          onNew={() => {}}
          onDelete={onDelete}
          confirmDelete
        />
      </main>
    ));

    // Step 1: click delete -> opens inline confirmation without deleting
    await fireEvent.click(screen.getByRole("button", { name: "Delete Telemetry chat" }));
    expect(onDelete).not.toHaveBeenCalled();
    expect(onSelect).not.toHaveBeenCalled();

    const confirmBtn = screen.getByRole("button", { name: /confirm delete/i });
    const cancelBtn = screen.getByRole("button", { name: /cancel/i });
    expect(confirmBtn).toBeInTheDocument();
    expect(cancelBtn).toBeInTheDocument();

    expect(await axe(container)).toHaveNoViolations();

    // Cancel aborts deletion
    await fireEvent.click(cancelBtn);
    expect(onDelete).not.toHaveBeenCalled();
    expect(screen.queryByRole("button", { name: /confirm delete/i })).toBeNull();

    // Confirm triggers deletion once
    await fireEvent.click(screen.getByRole("button", { name: "Delete Telemetry chat" }));
    await fireEvent.click(screen.getByRole("button", { name: /confirm delete/i }));
    expect(onDelete).toHaveBeenCalledTimes(1);
    expect(onDelete).toHaveBeenCalledWith("s1");
    expect(onSelect).not.toHaveBeenCalled();
  });

  it("renders each session inside a unified card <li> with non-nested select and delete controls and an h-12 header", () => {
    const { container } = render(() => (
      <ChatSessionList
        sessions={SESSIONS}
        activeId="s1"
        onSelect={() => {}}
        onNew={() => {}}
        onDelete={() => {}}
      />
    ));

    const header = screen.getByText("Chats").closest("div");
    expect(header?.className).toContain("h-12");

    const items = container.querySelectorAll("nav[aria-label='Conversations'] li");
    expect(items).toHaveLength(2);

    const activeCard = items[0] as HTMLLIElement;
    const inactiveCard = items[1] as HTMLLIElement;

    expect(activeCard).toHaveAttribute("data-active", "true");
    expect(inactiveCard).not.toHaveAttribute("data-active");
    expect(activeCard.className).toContain("rounded-lg");
    expect(activeCard.className).toContain("border");

    const selectBtn = activeCard.querySelector<HTMLButtonElement>("button[data-slot='session-select']");
    const deleteBtn = screen.getByRole("button", { name: "Delete Telemetry chat" });
    expect(selectBtn).not.toBeNull();
    expect(activeCard.contains(deleteBtn)).toBe(true);
    expect(selectBtn!.contains(deleteBtn)).toBe(false);
  });

  it("marks the card data-confirming and cancels confirmation on Escape, session select, and New chat", async () => {
    const onDelete = vi.fn();
    const onSelect = vi.fn();
    const onNew = vi.fn();

    const { container } = render(() => (
      <ChatSessionList
        sessions={SESSIONS}
        activeId="s1"
        onSelect={onSelect}
        onNew={onNew}
        onDelete={onDelete}
        confirmDelete
      />
    ));

    const firstCard = container.querySelectorAll("nav[aria-label='Conversations'] li")[0] as HTMLLIElement;

    // Open confirmation and cancel with Escape
    await fireEvent.click(screen.getByRole("button", { name: "Delete Telemetry chat" }));
    expect(firstCard).toHaveAttribute("data-confirming", "true");
    const confirmBtn = screen.getByRole("button", { name: "Confirm delete Telemetry chat" });
    expect(firstCard.contains(confirmBtn)).toBe(true);

    await fireEvent.keyDown(confirmBtn, { key: "Escape" });
    expect(firstCard).not.toHaveAttribute("data-confirming");
    expect(screen.queryByRole("button", { name: "Confirm delete Telemetry chat" })).toBeNull();

    // Open confirmation and cancel by selecting another session
    await fireEvent.click(screen.getByRole("button", { name: "Delete Telemetry chat" }));
    expect(firstCard).toHaveAttribute("data-confirming", "true");
    await fireEvent.click(screen.getByRole("button", { name: "Theme polish" }));
    expect(onSelect).toHaveBeenCalledWith("s2");
    expect(firstCard).not.toHaveAttribute("data-confirming");

    // Open confirmation and cancel by clicking New chat
    await fireEvent.click(screen.getByRole("button", { name: "Delete Telemetry chat" }));
    expect(firstCard).toHaveAttribute("data-confirming", "true");
    await fireEvent.click(screen.getByRole("button", { name: /new chat/i }));
    expect(onNew).toHaveBeenCalledTimes(1);
    expect(firstCard).not.toHaveAttribute("data-confirming");
    expect(onDelete).not.toHaveBeenCalled();
  });
});
