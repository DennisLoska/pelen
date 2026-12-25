import { fireEvent, render, screen, waitFor } from "@solidjs/testing-library";
import { userEvent } from "@testing-library/user-event";
import { createSignal } from "solid-js";
import { axe } from "vitest-axe";
import { describe, expect, it, vi } from "vitest";
import type { ChatSessionSummary } from "../../src/chat/index.js";
import { ChatSessionList, type ChatSessionAction } from "../../src/ui/chat/chat-session-list.js";
import { ChatSidebar } from "../../src/ui/chat/chat-sidebar.js";

const SESSIONS: ChatSessionSummary[] = [
  { id: "s1", title: "Telemetry chat", updatedAt: Date.UTC(2026, 11, 7), messageCount: 4 },
  { id: "s2", title: "Theme polish", updatedAt: Date.UTC(2026, 11, 6), messageCount: 1 },
];

type User = ReturnType<typeof userEvent.setup>;
const menuButton = (title: string) => screen.getByRole("button", { name: `Actions for ${title}` });
async function openMenu(user: User, title: string): Promise<HTMLElement> {
  await user.click(menuButton(title));
  return screen.findByRole("menu");
}
async function choose(user: User, title: string, item: string): Promise<void> {
  await openMenu(user, title);
  await user.click(await screen.findByRole("menuitem", { name: item }));
}
async function chooseDelete(user: User, title: string): Promise<HTMLElement> {
  await choose(user, title, "Delete");
  const cancel = await screen.findByRole("button", { name: `Cancel delete ${title}` });
  await waitFor(() => expect(document.activeElement).toBe(cancel));
  return cancel;
}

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
    expect(screen.queryByRole("button", { name: /actions for telemetry chat/i })).toBeNull();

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
    const user = userEvent.setup();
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

    await choose(user, "Telemetry chat", "Delete");
    expect(onDelete).toHaveBeenCalledTimes(1);
    expect(onDelete).toHaveBeenCalledWith("s1");
    expect(onSelect).not.toHaveBeenCalled();

    expect(await axe(container)).toHaveNoViolations();
  });

  it("keeps the actions button visible on touch devices", () => {
    render(() => (
      <ChatSessionList
        sessions={SESSIONS}
        activeId="s1"
        onSelect={() => {}}
        onNew={() => {}}
        onDelete={() => {}}
      />
    ));

    const classes = menuButton("Telemetry chat").className.split(/\s+/);
    expect(classes).toContain("size-8");
    expect(classes).toContain("[@media(pointer:fine)]:size-6");
    const reveal = menuButton("Telemetry chat").parentElement!.className.split(/\s+/);
    expect(reveal).toContain("[@media(hover:hover)]:opacity-0");
    expect(reveal).not.toContain("opacity-0");
    expect(reveal).toContain("group-hover:opacity-100");
    expect(reveal).toContain("group-has-[:focus-visible]:opacity-100");
    expect(reveal).toContain("group-data-[menu-open=true]:opacity-100");
  });

  it("supports confirmDelete two-step inline confirmation with cancel and confirm", async () => {
    const user = userEvent.setup();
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
    await chooseDelete(user, "Telemetry chat");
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
    await chooseDelete(user, "Telemetry chat");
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
    const triggerBtn = menuButton("Telemetry chat");
    expect(selectBtn).not.toBeNull();
    expect(activeCard.contains(triggerBtn)).toBe(true);
    expect(selectBtn!.contains(triggerBtn)).toBe(false);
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
    const cancelBtn = await chooseDelete(user, "Telemetry chat");
    expect(firstCard).toHaveAttribute("data-confirming", "true");
    const confirmBtn = screen.getByRole("button", { name: "Confirm delete Telemetry chat" });
    expect(firstCard.contains(confirmBtn)).toBe(true);
    expect(document.activeElement).toBe(cancelBtn);

    await user.keyboard("{Escape}");
    expect(firstCard).not.toHaveAttribute("data-confirming");
    expect(screen.queryByRole("button", { name: "Confirm delete Telemetry chat" })).toBeNull();
    expect(document.activeElement).toBe(menuButton("Telemetry chat"));

    // Open confirmation and cancel by clicking Cancel delete -> returns focus to actions menu button
    await chooseDelete(user, "Telemetry chat");
    await user.click(screen.getByRole("button", { name: "Cancel delete Telemetry chat" }));
    expect(firstCard).not.toHaveAttribute("data-confirming");
    expect(document.activeElement).toBe(menuButton("Telemetry chat"));

    // Open confirmation and cancel by selecting another session (does not steal focus back to menu button)
    await chooseDelete(user, "Telemetry chat");
    expect(firstCard).toHaveAttribute("data-confirming", "true");
    const secondSessionBtn = screen.getByRole("button", { name: "Theme polish" });
    await user.click(secondSessionBtn);
    expect(onSelect).toHaveBeenCalledWith("s2");
    expect(firstCard).not.toHaveAttribute("data-confirming");
    expect(document.activeElement).toBe(secondSessionBtn);

    // Open confirmation and cancel by clicking New chat (does not steal focus back to menu button)
    await chooseDelete(user, "Telemetry chat");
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

      await chooseDelete(user, "Telemetry chat");
      expect(firstCard).toHaveAttribute("data-confirming", "true");

      // First Escape cancels delete confirmation without reaching document listeners or closing ChatSidebar
      await user.keyboard("{Escape}");
      expect(firstCard).not.toHaveAttribute("data-confirming");
      expect(screen.queryByRole("button", { name: "Confirm delete Telemetry chat" })).toBeNull();
      expect(document.activeElement).toBe(menuButton("Telemetry chat"));
      expect(onClose).not.toHaveBeenCalled();
      expect(onDocumentKeyDown).not.toHaveBeenCalled();
      expect(onDelete).not.toHaveBeenCalled();

      // Second Escape (no longer confirming) bubbles to ChatSidebar and closes it
      await user.keyboard("{Escape}");
      expect(onClose).toHaveBeenCalledTimes(1);
      expect(onDocumentKeyDown).toHaveBeenCalledTimes(1);

      // Verify Escape marks the KeyboardEvent defaultPrevented for listeners checking e.defaultPrevented
      const cancelBtn = await chooseDelete(user, "Telemetry chat");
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

    await chooseDelete(user, "Telemetry chat");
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

describe("ChatSessionList actions menu", () => {
  const base = { sessions: SESSIONS, onSelect: () => {}, onNew: () => {} };

  it("renders no trigger without an available action", () => {
    render(() => <ChatSessionList {...base} sessionActions={() => []} />);
    expect(screen.queryByRole("button", { name: /^Actions for/ })).toBeNull();
  });

  it("offers only Delete, without a separator, when only onDelete is set", async () => {
    const user = userEvent.setup();
    render(() => <ChatSessionList {...base} onDelete={() => {}} />);
    await openMenu(user, "Telemetry chat");
    expect(screen.getAllByRole("menuitem").map((item) => item.textContent)).toEqual(["Delete"]);
    expect(screen.queryByRole("separator")).toBeNull();
  });

  it("orders Rename, custom actions, separator and Delete, and passes the current session", async () => {
    const user = userEvent.setup();
    const learn = vi.fn();
    const onSelect = vi.fn();
    const actions = (session: ChatSessionSummary): readonly ChatSessionAction[] => [
      { id: "learn", label: "Learn from chat", icon: () => <svg data-testid="learn-icon" />, onSelect: learn },
      { id: "purge", label: "Purge", destructive: true, disabled: session.id === "s1", onSelect: vi.fn() },
    ];
    render(() => (
      <ChatSessionList {...base} onSelect={onSelect} onRename={() => {}} sessionActions={actions} onDelete={() => {}} />
    ));
    const menu = await openMenu(user, "Telemetry chat");
    expect(screen.getAllByRole("menuitem").map((item) => item.textContent)).toEqual([
      "Rename", "Learn from chat", "Purge", "Delete",
    ]);
    expect(screen.getAllByRole("separator")).toHaveLength(1);
    expect(screen.getByTestId("learn-icon")).toBeInTheDocument();
    expect(screen.getByRole("menuitem", { name: "Purge" })).toHaveAttribute("aria-disabled", "true");
    expect(screen.getByRole("menuitem", { name: "Purge" })).toHaveClass("text-destructive");
    expect(await axe(menu)).toHaveNoViolations();

    await user.click(screen.getByRole("menuitem", { name: "Learn from chat" }));
    expect(learn).toHaveBeenCalledExactlyOnceWith(SESSIONS[0]);
    expect(onSelect).not.toHaveBeenCalled();
    await waitFor(() => expect(document.activeElement).toBe(menuButton("Telemetry chat")));
  });

  it("supports the keyboard from trigger to rename input", async () => {
    const user = userEvent.setup();
    render(() => <ChatSessionList {...base} onRename={() => {}} onDelete={() => {}} />);
    menuButton("Telemetry chat").focus();
    await user.keyboard("{Enter}");
    const rename = await screen.findByRole("menuitem", { name: "Rename" });
    await waitFor(() => expect(document.activeElement).toBe(rename));
    await user.keyboard("{Enter}");
    const input = await screen.findByRole("textbox", { name: "Rename Telemetry chat" });
    await waitFor(() => expect(document.activeElement).toBe(input));
  });

  it("marks only the row with the open menu and hides triggers in selection mode", async () => {
    const user = userEvent.setup();
    const { container } = render(() => (
      <ChatSessionList {...base} onDelete={() => {}} onBulkDelete={() => {}} />
    ));
    const cards = container.querySelectorAll("nav li");
    await openMenu(user, "Telemetry chat");
    expect(cards[0]).toHaveAttribute("data-menu-open", "true");
    await user.click(menuButton("Theme polish"));
    await waitFor(() => {
      expect(cards[0]).not.toHaveAttribute("data-menu-open");
      expect(cards[1]).toHaveAttribute("data-menu-open", "true");
    });
    await user.keyboard("{Escape}");
    await user.click(screen.getByRole("button", { name: "Select" }));
    expect(screen.queryByRole("button", { name: /^Actions for/ })).toBeNull();
  });
});

describe("ChatSessionList inline rename", () => {
  function deferred() {
    let resolve!: () => void;
    let reject!: (error: Error) => void;
    const promise = new Promise<void>((res, rej) => { resolve = res; reject = rej; });
    return { promise, resolve, reject };
  }

  async function startRename(onRename: (id: string, title: string) => void | Promise<void>) {
    const user = userEvent.setup();
    const [sessions, setSessions] = createSignal(SESSIONS);
    const view = render(() => (
      <main>
        <ChatSessionList sessions={sessions()} onSelect={() => {}} onNew={() => {}} onRename={onRename} />
      </main>
    ));
    await choose(user, "Telemetry chat", "Rename");
    const input = await screen.findByRole<HTMLInputElement>("textbox", { name: "Rename Telemetry chat" });
    await waitFor(() => expect(document.activeElement).toBe(input));
    return { user, input, sessions, setSessions, ...view };
  }

  it("prefills and selects the title, then saves the normalized draft", async () => {
    const onRename = vi.fn();
    const { user, input, container } = await startRename(onRename);
    expect(input).toHaveValue("Telemetry chat");
    expect(input).toHaveAttribute("maxlength", "200");
    expect([input.selectionStart, input.selectionEnd]).toEqual([0, "Telemetry chat".length]);
    expect(container.querySelector("nav li")).toHaveAttribute("data-renaming", "true");
    expect(await axe(container)).toHaveNoViolations();

    await user.keyboard("  New   name {Enter}");
    expect(onRename).toHaveBeenCalledExactlyOnceWith("s1", "New name");
    await waitFor(() => expect(document.activeElement).toBe(menuButton("Telemetry chat")));
    expect(screen.queryByRole("textbox")).toBeNull();
  });

  it("closes without a call when unchanged and disables Save when empty", async () => {
    const onRename = vi.fn();
    const { user, input } = await startRename(onRename);
    await user.clear(input);
    expect(screen.getByRole("button", { name: "Save title" })).toBeDisabled();
    await user.type(input, "Telemetry  chat{Enter}");
    expect(screen.queryByRole("textbox")).toBeNull();
    expect(onRename).not.toHaveBeenCalled();
  });

  it("discards on Cancel and Escape, keeps the editor on blur, and ignores Escape during IME input", async () => {
    const onRename = vi.fn();
    const { user, input } = await startRename(onRename);
    await user.type(input, "Draft");
    input.blur();
    expect(screen.getByRole("textbox")).toHaveValue("Telemetry chatDraft");

    input.focus();
    input.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", isComposing: true, bubbles: true }));
    expect(screen.getByRole("textbox")).toBeInTheDocument();
    await user.keyboard("{Escape}");
    await waitFor(() => expect(document.activeElement).toBe(menuButton("Telemetry chat")));

    await choose(user, "Telemetry chat", "Rename");
    expect(await screen.findByRole("textbox")).toHaveValue("Telemetry chat");
    await user.click(screen.getByRole("button", { name: "Cancel rename" }));
    await waitFor(() => expect(document.activeElement).toBe(menuButton("Telemetry chat")));
    expect(onRename).not.toHaveBeenCalled();
  });

  it("shows a busy state, keeps the draft on failure, and retries", async () => {
    const first = deferred();
    const onRename = vi.fn().mockReturnValueOnce(first.promise).mockResolvedValueOnce(undefined);
    const { user, input, container } = await startRename(onRename);
    await user.clear(input);
    await user.type(input, "Retry me");
    await user.click(screen.getByRole("button", { name: "Save title" }));

    expect(container.querySelector('[data-slot="session-rename"]')).toHaveAttribute("aria-busy", "true");
    expect(input).toHaveAttribute("readonly");
    expect(document.activeElement).toBe(input);
    expect(screen.getByRole("button", { name: "Save title" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Cancel rename" })).toBeEnabled();

    first.reject(new Error("secret backend detail"));
    expect(await screen.findByRole("alert")).toHaveTextContent("Could not rename. Try again.");
    expect(screen.queryByText(/secret backend/)).toBeNull();
    expect(input).toHaveAttribute("aria-invalid", "true");
    expect(input).toHaveValue("Retry me");
    expect(await axe(container)).toHaveNoViolations();

    await user.keyboard("{Enter}");
    await waitFor(() => expect(screen.queryByRole("textbox")).toBeNull());
    expect(onRename).toHaveBeenCalledTimes(2);
  });

  it("treats a synchronous throw as a failure", async () => {
    const { user, input } = await startRename(() => { throw new Error("nope"); });
    await user.type(input, "!{Enter}");
    expect(await screen.findByRole("alert")).toBeInTheDocument();
  });

  it("ignores a save that settles after Cancel", async () => {
    const pending = deferred();
    const { user, input } = await startRename(() => pending.promise);
    await user.type(input, "!{Enter}");
    await user.click(screen.getByRole("button", { name: "Cancel rename" }));
    await choose(user, "Theme polish", "Rename");
    const second = await screen.findByRole("textbox", { name: "Rename Theme polish" });
    pending.reject(new Error("late"));
    await Promise.resolve();
    expect(second).toBeInTheDocument();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("keeps the editor, draft and focus across a refetch, and closes when the session disappears", async () => {
    const { user, input, setSessions } = await startRename(() => {});
    await user.type(input, " draft");
    setSessions(SESSIONS.map((session) => ({ ...session, messageCount: session.messageCount + 1 })).reverse());
    expect(screen.getByRole("textbox")).toBe(input);
    expect(input).toHaveValue("Telemetry chat draft");
    expect(screen.getByText("5 messages")).toBeInTheDocument();

    setSessions([SESSIONS[1]!]);
    expect(screen.queryByRole("textbox")).toBeNull();
    setSessions(SESSIONS);
    expect(screen.queryByRole("textbox")).toBeNull();
  });

  it("discards the draft when another session or New chat is chosen", async () => {
    const { user } = await startRename(() => {});
    await user.click(screen.getByRole("button", { name: "Theme polish" }));
    expect(screen.queryByRole("textbox")).toBeNull();
    await choose(user, "Telemetry chat", "Rename");
    await screen.findByRole("textbox");
    await user.click(screen.getByRole("button", { name: "New chat" }));
    expect(screen.queryByRole("textbox")).toBeNull();
  });
});
