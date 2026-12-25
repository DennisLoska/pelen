import { fireEvent, render, screen } from "@solidjs/testing-library";
import { userEvent } from "@testing-library/user-event";
import { createSignal } from "solid-js";
import { axe } from "vitest-axe";
import { describe, expect, it, vi } from "vitest";
import type { ChatSessionSummary } from "../../src/chat/index.js";
import { ChatSessionList } from "../../src/ui/chat/chat-session-list.js";
import { ChatSidebar } from "../../src/ui/chat/chat-sidebar.js";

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

  it("marks the card data-confirming, manages focus, and cancels confirmation on Escape, Cancel, session select, and New chat", async () => {
    const user = userEvent.setup();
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

    // Open confirmation via userEvent and cancel with real Escape key press
    await user.click(screen.getByRole("button", { name: "Delete Telemetry chat" }));
    expect(firstCard).toHaveAttribute("data-confirming", "true");
    const confirmBtn = screen.getByRole("button", { name: "Confirm delete Telemetry chat" });
    const cancelBtn = screen.getByRole("button", { name: "Cancel delete Telemetry chat" });
    expect(firstCard.contains(confirmBtn)).toBe(true);
    expect(document.activeElement).toBe(cancelBtn);

    await user.keyboard("{Escape}");
    expect(firstCard).not.toHaveAttribute("data-confirming");
    expect(screen.queryByRole("button", { name: "Confirm delete Telemetry chat" })).toBeNull();
    expect(document.activeElement).toBe(
      screen.getByRole("button", { name: "Delete Telemetry chat" }),
    );

    // Open confirmation and cancel by clicking Cancel delete -> returns focus to Delete button
    await user.click(screen.getByRole("button", { name: "Delete Telemetry chat" }));
    expect(document.activeElement).toBe(
      screen.getByRole("button", { name: "Cancel delete Telemetry chat" }),
    );
    await user.click(screen.getByRole("button", { name: "Cancel delete Telemetry chat" }));
    expect(firstCard).not.toHaveAttribute("data-confirming");
    expect(document.activeElement).toBe(
      screen.getByRole("button", { name: "Delete Telemetry chat" }),
    );

    // Open confirmation and cancel by selecting another session (does not steal focus back to Delete)
    await user.click(screen.getByRole("button", { name: "Delete Telemetry chat" }));
    expect(firstCard).toHaveAttribute("data-confirming", "true");
    const secondSessionBtn = screen.getByRole("button", { name: "Theme polish" });
    await user.click(secondSessionBtn);
    expect(onSelect).toHaveBeenCalledWith("s2");
    expect(firstCard).not.toHaveAttribute("data-confirming");
    expect(document.activeElement).toBe(secondSessionBtn);

    // Open confirmation and cancel by clicking New chat (does not steal focus back to Delete)
    await user.click(screen.getByRole("button", { name: "Delete Telemetry chat" }));
    expect(firstCard).toHaveAttribute("data-confirming", "true");
    const newChatBtn = screen.getByRole("button", { name: /new chat/i });
    await user.click(newChatBtn);
    expect(onNew).toHaveBeenCalledTimes(1);
    expect(firstCard).not.toHaveAttribute("data-confirming");
    expect(document.activeElement).toBe(newChatBtn);
    expect(onDelete).not.toHaveBeenCalled();
  });

  it("consumes Escape natively during delete confirmation without closing an enclosing ChatSidebar", async () => {
    const user = userEvent.setup();
    const onClose = vi.fn();
    const onDelete = vi.fn();
    const onDocumentKeyDown = vi.fn();
    document.addEventListener("keydown", onDocumentKeyDown);

    try {
      const { container } = render(() => (
        <ChatSidebar open={true} onClose={onClose} title="Assistant">
          <ChatSessionList
            sessions={SESSIONS}
            activeId="s1"
            onSelect={() => {}}
            onNew={() => {}}
            onDelete={onDelete}
            confirmDelete
          />
        </ChatSidebar>
      ));

      const firstCard = container.querySelectorAll(
        "nav[aria-label='Conversations'] li",
      )[0] as HTMLLIElement;
      const deleteBtn = screen.getByRole("button", { name: "Delete Telemetry chat" });

      await user.click(deleteBtn);
      expect(firstCard).toHaveAttribute("data-confirming", "true");
      expect(document.activeElement).toBe(
        screen.getByRole("button", { name: "Cancel delete Telemetry chat" }),
      );

      // First Escape cancels delete confirmation without reaching document listeners or closing ChatSidebar
      await user.keyboard("{Escape}");
      expect(firstCard).not.toHaveAttribute("data-confirming");
      expect(screen.queryByRole("button", { name: "Confirm delete Telemetry chat" })).toBeNull();
      expect(document.activeElement).toBe(
        screen.getByRole("button", { name: "Delete Telemetry chat" }),
      );
      expect(onClose).not.toHaveBeenCalled();
      expect(onDocumentKeyDown).not.toHaveBeenCalled();
      expect(onDelete).not.toHaveBeenCalled();

      // Second Escape (no longer confirming) bubbles to ChatSidebar and closes it
      await user.keyboard("{Escape}");
      expect(onClose).toHaveBeenCalledTimes(1);
      expect(onDocumentKeyDown).toHaveBeenCalledTimes(1);

      // Verify Escape marks the KeyboardEvent defaultPrevented for listeners checking e.defaultPrevented
      await user.click(screen.getByRole("button", { name: "Delete Telemetry chat" }));
      const cancelBtn = screen.getByRole("button", { name: "Cancel delete Telemetry chat" });
      const escapeEvent = new KeyboardEvent("keydown", {
        key: "Escape",
        bubbles: true,
        cancelable: true,
      });
      cancelBtn.dispatchEvent(escapeEvent);
      expect(escapeEvent.defaultPrevented).toBe(true);
      expect(onClose).toHaveBeenCalledTimes(1);
      expect(firstCard).not.toHaveAttribute("data-confirming");
    } finally {
      document.removeEventListener("keydown", onDocumentKeyDown);
    }
  });

  it("renders full-width session cards with a floating hover delete container and in-card confirmation overlay", async () => {
    const user = userEvent.setup();
    const { container } = render(() => (
      <ChatSessionList
        sessions={SESSIONS}
        activeId="s1"
        onSelect={() => {}}
        onNew={() => {}}
        onDelete={() => {}}
        confirmDelete
      />
    ));

    const ul = container.querySelector("nav[aria-label='Conversations'] ul");
    const firstCard = container.querySelectorAll("nav[aria-label='Conversations'] li")[0] as HTMLLIElement;
    const selectBtn = firstCard.querySelector<HTMLButtonElement>("button[data-slot='session-select']");

    expect(ul?.className).toContain("w-full");
    expect(firstCard.className).toContain("w-full");
    expect(selectBtn?.className).toContain("w-full");

    await user.click(screen.getByRole("button", { name: "Delete Telemetry chat" }));
    expect(firstCard).toHaveAttribute("data-confirming", "true");
    expect(screen.getByText("Delete chat?")).toBeInTheDocument();
  });

  it("formats dates as 6-digit numeric by default and supports custom formatDate", () => {
    const ts = Date.UTC(2026, 11, 7, 12);
    const expectedDefault = new Date(ts).toLocaleDateString(undefined, {
      day: "2-digit",
      month: "2-digit",
      year: "2-digit",
    });

    const { unmount } = render(() => (
      <ChatSessionList
        sessions={[{ id: "s1", title: "Default date", updatedAt: ts, messageCount: 2 }]}
        onSelect={() => {}}
        onNew={() => {}}
      />
    ));

    const defaultTime = screen.getByRole("button", { name: "Default date" }).querySelector("time");
    expect(defaultTime?.textContent).toBe(expectedDefault);
    unmount();

    const formatDate = vi.fn((updatedAt: number, session: ChatSessionSummary) => {
      if (session.id === "s2") return undefined;
      return new Date(updatedAt).toLocaleDateString("en-GB", {
        day: "2-digit",
        month: "2-digit",
        year: "2-digit",
      });
    });

    render(() => (
      <ChatSessionList
        sessions={[
          { id: "s1", title: "European", updatedAt: ts, messageCount: 2 },
          { id: "s2", title: "Hidden date", updatedAt: ts, messageCount: 1 },
        ]}
        formatDate={formatDate}
        onSelect={() => {}}
        onNew={() => {}}
      />
    ));

    expect(formatDate).toHaveBeenCalledWith(ts, expect.objectContaining({ id: "s1" }));
    expect(screen.getByRole("button", { name: "European" }).querySelector("time")?.textContent).toBe("07/12/26");
    expect(screen.getByRole("button", { name: "Hidden date" }).querySelector("time")).toBeNull();
  });

  it("supports bulk selection, select-all, immediate and confirmed bulk delete, and Escape isolation", async () => {
    const user = userEvent.setup();
    const onBulkDelete = vi.fn();
    const onClose = vi.fn();

    const { container } = render(() => (
      <main>
        <ChatSidebar open={true} onClose={onClose} title="Assistant">
          <ChatSessionList
            sessions={SESSIONS}
            activeId="s1"
            onSelect={() => {}}
            onNew={() => {}}
            onDelete={() => {}}
            onBulkDelete={onBulkDelete}
            confirmDelete
          />
        </ChatSidebar>
      </main>
    ));

    // Enter selection mode
    await user.click(screen.getByRole("button", { name: "Select" }));
    const deleteBarBtn = screen.getByRole("button", { name: /select chats to delete/i });
    expect(deleteBarBtn).toBeDisabled();

    // Select one session by clicking its card checkbox
    const firstCheckbox = screen.getByRole("checkbox", { name: "Select Telemetry chat" });
    await user.click(firstCheckbox);
    expect(firstCheckbox).toHaveAttribute("aria-checked", "true");
    expect(screen.getByText("1 selected")).toBeInTheDocument();

    expect(await axe(container)).toHaveNoViolations();

    // Toggle Select all
    const selectAllCheckbox = screen.getByRole("checkbox", { name: "1 selected" });
    await user.click(selectAllCheckbox);
    expect(screen.getByText("2 selected")).toBeInTheDocument();
    expect(screen.getByRole("checkbox", { name: "Select Theme polish" })).toHaveAttribute("aria-checked", "true");

    // Step 1: click Delete selected (2) -> opens inline confirmation in bottom bar
    await user.click(screen.getByRole("button", { name: /delete selected \(2\)/i }));
    expect(onBulkDelete).not.toHaveBeenCalled();
    expect(screen.getByText("Delete 2 chats?")).toBeInTheDocument();

    expect(await axe(container)).toHaveNoViolations();

    // Escape cancels bulk confirmation first, keeping selection mode open and ChatSidebar open
    await user.keyboard("{Escape}");
    expect(screen.queryByText("Delete 2 chats?")).toBeNull();
    expect(screen.getByRole("button", { name: /delete selected \(2\)/i })).toBeInTheDocument();
    expect(onClose).not.toHaveBeenCalled();

    // Confirm bulk delete
    await user.click(screen.getByRole("button", { name: /delete selected \(2\)/i }));
    await user.click(screen.getByRole("button", { name: "Confirm delete 2 selected chats" }));
    expect(onBulkDelete).toHaveBeenCalledTimes(1);
    expect(onBulkDelete).toHaveBeenCalledWith(["s1", "s2"]);
    expect(screen.queryByRole("button", { name: "Cancel selection" })).toBeNull();

    // Re-enter selection mode and verify Escape exits selection mode without closing ChatSidebar
    await user.click(screen.getByRole("button", { name: "Select" }));
    expect(screen.getByRole("button", { name: "Cancel selection" })).toBeInTheDocument();
    await user.keyboard("{Escape}");
    expect(screen.queryByRole("button", { name: "Cancel selection" })).toBeNull();
    expect(onClose).not.toHaveBeenCalled();
  });

  it("executes bulk delete immediately when confirmDelete is false", async () => {
    const user = userEvent.setup();
    const onBulkDelete = vi.fn();

    render(() => (
      <ChatSessionList
        sessions={SESSIONS}
        activeId="s1"
        onSelect={() => {}}
        onNew={() => {}}
        onBulkDelete={onBulkDelete}
      />
    ));

    await user.click(screen.getByRole("button", { name: "Select" }));
    await user.click(screen.getByRole("checkbox", { name: "Select Theme polish" }));
    await user.click(screen.getByRole("button", { name: /delete selected \(1\)/i }));

    expect(onBulkDelete).toHaveBeenCalledTimes(1);
    expect(onBulkDelete).toHaveBeenCalledWith(["s2"]);
  });

  it("renders a centered borderless empty state when there are no sessions", async () => {
    const { container } = render(() => (
      <main>
        <ChatSessionList sessions={[]} onSelect={() => {}} onNew={() => {}} />
      </main>
    ));

    const emptyState = container.querySelector('[data-slot="empty-state"]');
    expect(emptyState).not.toBeNull();
    expect(emptyState?.className).toContain("flex-1");
    expect(emptyState?.className).toContain("items-center");
    expect(emptyState?.className).toContain("justify-center");
    expect(emptyState?.className).not.toContain("border-dashed");
    expect(screen.getByText("No conversations yet")).toBeInTheDocument();
    expect(await axe(container)).toHaveNoViolations();
  });
});
