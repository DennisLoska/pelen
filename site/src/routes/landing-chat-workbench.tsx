import type { ChatSessionSummary, UiMessage } from "@pelen/kit/chat";
import { ChatSessionList, clampChatWidth, CodeBlock, IconGrip } from "@pelen/kit/ui";
import { createMemo, createSignal, onCleanup, onMount, Show } from "solid-js";
import chatExample from "../examples/assistant.tsx?raw";
import { assetUrl } from "../lib/site";
import { DemoChatPanel } from "../registry/previews/index";

interface SeededSession {
  readonly summary: ChatSessionSummary;
  readonly messages: UiMessage[];
}

function createInitialSessions(): SeededSession[] {
  const now = Date.now();
  const min = 60_000;
  const hour = 60 * min;

  return [
    {
      summary: {
        id: "s-failover",
        title: "OpenAI rate-limit failover",
        updatedAt: now - 2 * min,
        messageCount: 4,
      },
      messages: [
        {
          id: "landing-question",
          role: "user",
          status: "done",
          createdAt: now - 5 * min,
          parts: [{ type: "text", text: "What happens if OpenAI hits a rate limit?" }],
        },
        {
          id: "landing-answer",
          role: "assistant",
          status: "done",
          createdAt: now - 4 * min,
          parts: [
            {
              type: "text",
              text: "**The router tries Anthropic next.** It puts OpenAI in cooldown and skips it on subsequent requests until the cooldown ends.",
            },
          ],
        },
        {
          id: "failover-followup-q",
          role: "user",
          status: "done",
          createdAt: now - 3 * min,
          parts: [
            {
              type: "text",
              text: "Do I need to install separate vendor SDKs for Anthropic, Gemini, and local LM Studio?",
            },
          ],
        },
        {
          id: "failover-followup-a",
          role: "assistant",
          status: "done",
          createdAt: now - 2 * min,
          parts: [
            {
              type: "text",
              text: "No! **Pelen trivia:** `openai` is the sole hard runtime dependency of the entire package. OpenAI (`gpt-6.2-sol`), Anthropic (`claude-sonnet-5-5`), Gemini (`gemini-4-hydrogen`), OpenCode Go (`glm-5.4`), and local LM Studio all run through one quota-aware router with zero extra SDK bloat.",
            },
          ],
        },
      ],
    },
    {
      summary: {
        id: "s-themes",
        title: "Origin of the 20 themes",
        updatedAt: now - 28 * min,
        messageCount: 4,
      },
      messages: [
        {
          id: "themes-q1",
          role: "user",
          status: "done",
          createdAt: now - 31 * min,
          parts: [
            {
              type: "text",
              text: "Where do Pelen's 20 built-in themes come from, and what are the three groups?",
            },
          ],
        },
        {
          id: "themes-a1",
          role: "assistant",
          status: "done",
          createdAt: now - 30 * min,
          parts: [
            {
              type: "text",
              text: "They are organized into **3 core** palettes (Tokyo Night, Rosé Pine, Light), **10 Omarchy desktop themes** (Matte Black, Catppuccin, Gruvbox, Kanagawa, Everforest, Nord, Osaka Jade, Ristretto, Catppuccin Latte, Flexoki Light), and **7 editorial palettes** (Lothendil, Lothendil Light, Gallery, White Cube, Atelier, Parchment, Obsidian).",
            },
          ],
        },
        {
          id: "themes-q2",
          role: "user",
          status: "done",
          createdAt: now - 29 * min,
          parts: [{ type: "text", text: "How does Pelen avoid a white flash on dark mode reload?" }],
        },
        {
          id: "themes-a2",
          role: "assistant",
          status: "done",
          createdAt: now - 28 * min,
          parts: [
            {
              type: "text",
              text: "`themeInlineScript()` injects a tiny pre-paint bootstrap directly into `<head>` that applies `data-theme` before first paint. Every palette also emits 14 `--syn-*` syntax tokens so code blocks re-theme alongside the UI with zero extra CSS.",
            },
          ],
        },
      ],
    },
    {
      summary: {
        id: "s-boundaries",
        title: "Why 19 Entry Points?",
        updatedAt: now - 2 * hour,
        messageCount: 4,
      },
      messages: [
        {
          id: "bound-q1",
          role: "user",
          status: "done",
          createdAt: now - 2 * hour - 3 * min,
          parts: [
            {
              type: "text",
              text: "If one package includes SolidJS UI, tRPC, and file stores, won't my edge server pull SolidJS?",
            },
          ],
        },
        {
          id: "bound-a1",
          role: "assistant",
          status: "done",
          createdAt: now - 2 * hour - 2 * min,
          parts: [
            {
              type: "text",
              text: "Never. **Boundary trivia:** Pelen publishes **15 Web-standard Core** Entry Points (Node, Bun, Deno, Cloudflare Workers, Vercel Edge) and **4 Host** Entry Points (`ai/fs`, `chat/fs`, `eval/fs`, `system/native`). Automated boundary tests verify server imports never pull `solid-js`, and non-RPC apps never install `zod` or `@trpc/*`.",
            },
          ],
        },
        {
          id: "bound-q2",
          role: "user",
          status: "done",
          createdAt: now - 2 * hour - min,
          parts: [{ type: "text", text: "Can I adopt just the router or SSE chat in a React app?" }],
        },
        {
          id: "bound-a2",
          role: "assistant",
          status: "done",
          createdAt: now - 2 * hour,
          parts: [
            {
              type: "text",
              text: "Yes. `@pelen/kit/ai`, `@pelen/kit/server`, `@pelen/kit/chat`, and `@pelen/kit/themes` have zero framework lock-in and run on Web-standard `Request`, `Response`, and `ReadableStream`.",
            },
          ],
        },
      ],
    },
    {
      summary: {
        id: "s-eval",
        title: "Eval Hard-Fail Invariant",
        updatedAt: now - 6 * hour,
        messageCount: 4,
      },
      messages: [
        {
          id: "eval-q1",
          role: "user",
          status: "done",
          createdAt: now - 6 * hour - 3 * min,
          parts: [{ type: "text", text: "What is the Hard-Fail Invariant in @pelen/kit/eval?" }],
        },
        {
          id: "eval-a1",
          role: "assistant",
          status: "done",
          createdAt: now - 6 * hour - 2 * min,
          parts: [
            {
              type: "text",
              text: "Deterministic scorers (schema, regex, and media checks) always execute **before** paid LLM or VLM judges. When a deterministic check hard-fails, Pelen short-circuits immediately so broken outputs never waste judge tokens.",
            },
          ],
        },
        {
          id: "eval-q2",
          role: "user",
          status: "done",
          createdAt: now - 6 * hour - min,
          parts: [{ type: "text", text: "How does it protect judge prompts from prompt injection?" }],
        },
        {
          id: "eval-a2",
          role: "assistant",
          status: "done",
          createdAt: now - 6 * hour,
          parts: [
            {
              type: "text",
              text: "Untrusted model outputs are fenced inside `<untrusted_*>` tags before reaching judge instructions, and run summaries compute Wilson 95% confidence intervals and baseline diffs.",
            },
          ],
        },
      ],
    },
    {
      summary: {
        id: "s-testing",
        title: "Virtual clock & key safety",
        updatedAt: now - 19 * hour,
        messageCount: 4,
      },
      messages: [
        {
          id: "test-q1",
          role: "user",
          status: "done",
          createdAt: now - 19 * hour - 3 * min,
          parts: [
            {
              type: "text",
              text: "How do I test a 30-second 429 cooldown in CI without waiting 30 seconds or using API keys?",
            },
          ],
        },
        {
          id: "test-a1",
          role: "assistant",
          status: "done",
          createdAt: now - 19 * hour - 2 * min,
          parts: [
            {
              type: "text",
              text: "Import `createTestRouter`, `reply`, and `fail` from `@pelen/kit/testing`. It drives the **real** router on a virtual clock across Node, Bun, and Deno so you can advance 30,000ms instantly and assert fallback ladders offline.",
            },
          ],
        },
        {
          id: "test-q2",
          role: "user",
          status: "done",
          createdAt: now - 19 * hour - min,
          parts: [{ type: "text", text: "How does Pelen keep API keys out of browser bundles?" }],
        },
        {
          id: "test-a2",
          role: "assistant",
          status: "done",
          createdAt: now - 19 * hour,
          parts: [
            {
              type: "text",
              text: "Keys resolve strictly server-side from explicit config, Env Sources (`process.env`, `Bun.env`, `Deno.env`, Workers `env`), or `openCodeAuthFile()`. UI routes only expose `configured: true | false`, never raw secrets or raw provider errors.",
            },
          ],
        },
      ],
    },
  ];
}

const DEFAULT_CODE_PX = 388;
const MIN_CODE_PX = 148;
const MAX_CODE_PX = 640;

const DEFAULT_HISTORY_PX = 216;
const MIN_HISTORY_PX = 152;
const MAX_HISTORY_PX = 360;
const COLLAPSED_HISTORY_PX = 48;

const MIN_CHAT_PX = 260;
const HANDLE_PX = 12;
const KEY_STEP = 16;
const KEY_STEP_LARGE = 48;

export function LandingChatWorkbench() {
  const [sessions, setSessions] = createSignal<SeededSession[]>(createInitialSessions());
  const [activeId, setActiveId] = createSignal<string>("s-failover");
  const [sidebarCollapsed, setSidebarCollapsed] = createSignal(false);
  const [containerWidth, setContainerWidth] = createSignal(1184);
  const [codeWidth, setCodeWidth] = createSignal(DEFAULT_CODE_PX);
  const [historyWidth, setHistoryWidth] = createSignal(DEFAULT_HISTORY_PX);
  const [activeDrag, setActiveDrag] = createSignal<"code" | "history" | null>(null);
  let containerEl: HTMLDivElement | undefined;
  let stopDrag: (() => void) | undefined;

  onMount(() => {
    if (typeof window !== "undefined" && window.innerWidth < 960) {
      setSidebarCollapsed(true);
    }
    const host = containerEl;
    if (!host) return;
    const syncWidth = () => {
      const w = host.getBoundingClientRect().width;
      if (w > 0) setContainerWidth(w);
    };
    syncWidth();
    if (typeof ResizeObserver !== "undefined") {
      const ro = new ResizeObserver(syncWidth);
      ro.observe(host);
      onCleanup(() => ro.disconnect());
    }
  });

  onCleanup(() => {
    stopDrag?.();
  });

  const isCompactLayout = () => containerWidth() < 832;

  // Bounded push-layout widths: shrinking or growing one pane pushes adjacent panes cleanly
  // with zero overlapping or crushed columns at any viewport width.
  const layout = createMemo(() => {
    const total = Math.max(320, containerWidth());
    const collapsed = sidebarCollapsed();

    if (isCompactLayout()) {
      const handles = collapsed ? 0 : HANDLE_PX;
      const maxHistory = Math.max(MIN_HISTORY_PX, Math.min(MAX_HISTORY_PX, total - handles - 220));
      const historyPx = collapsed
        ? COLLAPSED_HISTORY_PX
        : clampChatWidth(historyWidth(), MIN_HISTORY_PX, maxHistory, total);
      return {
        codePx: 0,
        codeMax: MAX_CODE_PX,
        historyPx,
        historyMax: maxHistory,
      };
    }

    const handles = collapsed ? HANDLE_PX : HANDLE_PX * 2;
    const reservedForHistoryMin = collapsed ? COLLAPSED_HISTORY_PX : MIN_HISTORY_PX;
    const codeMax = Math.max(
      MIN_CODE_PX,
      Math.min(MAX_CODE_PX, total - reservedForHistoryMin - handles - MIN_CHAT_PX),
    );
    const codePx = clampChatWidth(codeWidth(), MIN_CODE_PX, codeMax, total);

    const historyMax = Math.max(
      MIN_HISTORY_PX,
      Math.min(MAX_HISTORY_PX, total - codePx - handles - MIN_CHAT_PX),
    );
    const historyPx = collapsed
      ? COLLAPSED_HISTORY_PX
      : clampChatWidth(historyWidth(), MIN_HISTORY_PX, historyMax, total);

    return {
      codePx,
      codeMax,
      historyPx,
      historyMax,
    };
  });

  const activeSession = () => {
    const list = sessions();
    return list.find((item) => item.summary.id === activeId()) ?? list[0];
  };

  function handleNewSession() {
    const id = `s-${Date.now().toString(36)}`;
    const next: SeededSession = {
      summary: {
        id,
        title: "New chat",
        updatedAt: Date.now(),
        messageCount: 0,
      },
      messages: [],
    };
    setSessions((all) => [next, ...all]);
    setActiveId(id);
  }

  function handleRenameSession(id: string, title: string) {
    setSessions((all) =>
      all.map((item) =>
        item.summary.id === id ? { ...item, summary: { ...item.summary, title } } : item,
      ),
    );
  }

  function handleDeleteSession(id: string) {
    setSessions((all) => {
      const remaining = all.filter((item) => item.summary.id !== id);
      if (activeId() === id) {
        setActiveId(remaining[0]?.summary.id ?? "");
      }
      return remaining;
    });
  }

  function startPaneDrag(which: "code" | "history", event: PointerEvent) {
    if (event.button !== 0 || !containerEl || stopDrag !== undefined) return;
    event.preventDefault();
    const host = containerEl;
    const handle = event.currentTarget as HTMLElement;
    const pointerId = event.pointerId;
    const startX = event.clientX;
    const startCode = layout().codePx;
    const startHistory = layout().historyPx;
    setActiveDrag(which);

    try {
      handle.setPointerCapture?.(pointerId);
    } catch {
      // Best-effort pointer capture; window listeners still track drag.
    }

    const onMove = (moveEvent: PointerEvent) => {
      if (moveEvent.pointerId !== pointerId || !Number.isFinite(moveEvent.clientX)) return;
      const rect = host.getBoundingClientRect();
      if (rect.width <= 0) return;
      const dx = moveEvent.clientX - startX;
      if (which === "code") {
        const handles = sidebarCollapsed() ? HANDLE_PX : HANDLE_PX * 2;
        const maxCode = Math.max(
          MIN_CODE_PX,
          Math.min(MAX_CODE_PX, rect.width - layout().historyPx - handles - MIN_CHAT_PX),
        );
        setCodeWidth(clampChatWidth(startCode + dx, MIN_CODE_PX, maxCode, rect.width));
      } else {
        const handles = isCompactLayout() ? HANDLE_PX : HANDLE_PX * 2;
        const codeUsed = isCompactLayout() ? 0 : layout().codePx;
        const minChat = isCompactLayout() ? 220 : MIN_CHAT_PX;
        const maxHistory = Math.max(
          MIN_HISTORY_PX,
          Math.min(MAX_HISTORY_PX, rect.width - codeUsed - handles - minChat),
        );
        setHistoryWidth(clampChatWidth(startHistory + dx, MIN_HISTORY_PX, maxHistory, rect.width));
      }
    };

    const endDrag = () => {
      setActiveDrag(null);
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onUp);
      handle.removeEventListener("lostpointercapture", onUp);
      try {
        if (handle.hasPointerCapture?.(pointerId)) {
          handle.releasePointerCapture(pointerId);
        }
      } catch {
        // Ignore if pointer already released.
      }
      stopDrag = undefined;
    };

    const onUp = (upEvent: PointerEvent) => {
      if (upEvent.pointerId !== pointerId) return;
      endDrag();
    };

    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onUp);
    handle.addEventListener("lostpointercapture", onUp);
    stopDrag = endDrag;
  }

  function handleCodeKeyDown(event: KeyboardEvent) {
    const step = event.shiftKey ? KEY_STEP_LARGE : KEY_STEP;
    const max = layout().codeMax;
    const total = containerWidth();
    if (event.key === "ArrowLeft") {
      event.preventDefault();
      setCodeWidth(clampChatWidth(layout().codePx - step, MIN_CODE_PX, max, total));
    } else if (event.key === "ArrowRight") {
      event.preventDefault();
      setCodeWidth(clampChatWidth(layout().codePx + step, MIN_CODE_PX, max, total));
    } else if (event.key === "Home") {
      event.preventDefault();
      setCodeWidth(MIN_CODE_PX);
    } else if (event.key === "End") {
      event.preventDefault();
      setCodeWidth(max);
    } else if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      setCodeWidth(DEFAULT_CODE_PX);
    }
  }

  function handleHistoryKeyDown(event: KeyboardEvent) {
    const step = event.shiftKey ? KEY_STEP_LARGE : KEY_STEP;
    const max = layout().historyMax;
    const total = containerWidth();
    if (event.key === "ArrowLeft") {
      event.preventDefault();
      setHistoryWidth(clampChatWidth(layout().historyPx - step, MIN_HISTORY_PX, max, total));
    } else if (event.key === "ArrowRight") {
      event.preventDefault();
      setHistoryWidth(clampChatWidth(layout().historyPx + step, MIN_HISTORY_PX, max, total));
    } else if (event.key === "Home") {
      event.preventDefault();
      setHistoryWidth(MIN_HISTORY_PX);
    } else if (event.key === "End") {
      event.preventDefault();
      setHistoryWidth(max);
    } else if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      setHistoryWidth(DEFAULT_HISTORY_PX);
    }
  }

  return (
    <div
      ref={(el) => { containerEl = el; }}
      class="landing-chat-preview"
      classList={{ "is-dragging": activeDrag() !== null }}
    >
      <div
        class="landing-chat-code-pane"
        style={{ width: `${layout().codePx}px` }}
      >
        <CodeBlock
          class="landing-chat-code rounded-none border-0 shadow-none"
          filename="assistant.tsx"
          language="tsx"
          showLineNumbers
          code={chatExample.trimEnd()}
        />
      </div>

      <div
        role="separator"
        tabindex="0"
        aria-orientation="vertical"
        aria-label="Resize code block and chat workspace"
        aria-valuemin={MIN_CODE_PX}
        aria-valuemax={Math.round(layout().codeMax)}
        aria-valuenow={Math.round(layout().codePx)}
        title="Drag to resize code pane (double-click to reset)"
        class="landing-chat-resizer landing-chat-resizer--code group focus-visible:bg-primary/20 focus-visible:outline-none"
        classList={{ "is-active": activeDrag() === "code" }}
        onPointerDown={(event) => startPaneDrag("code", event)}
        onKeyDown={handleCodeKeyDown}
        onDblClick={() => setCodeWidth(DEFAULT_CODE_PX)}
      >
        <IconGrip
          size={14}
          class="text-muted-foreground/60 transition-colors group-hover:text-foreground group-focus-visible:text-foreground"
        />
      </div>

      <div class="landing-chat-workspace">
        <div
          class="landing-chat-history-pane"
          style={sidebarCollapsed() ? undefined : { width: `${layout().historyPx}px` }}
        >
          <ChatSessionList
            class="landing-chat-sessions"
            sessions={sessions().map((item) => item.summary)}
            activeId={activeSession()?.summary.id}
            onSelect={setActiveId}
            onNew={handleNewSession}
            onRename={handleRenameSession}
            onDelete={handleDeleteSession}
            confirmDelete
            collapsible
            collapsed={sidebarCollapsed()}
            onCollapsedChange={setSidebarCollapsed}
          />
        </div>

        <Show when={!sidebarCollapsed()}>
          <div
            role="separator"
            tabindex="0"
            aria-orientation="vertical"
            aria-label="Resize chat history and conversation"
            aria-valuemin={MIN_HISTORY_PX}
            aria-valuemax={Math.round(layout().historyMax)}
            aria-valuenow={Math.round(layout().historyPx)}
            title="Drag to resize chat history (double-click to reset)"
            class="landing-chat-resizer landing-chat-resizer--history group focus-visible:bg-primary/20 focus-visible:outline-none"
            classList={{ "is-active": activeDrag() === "history" }}
            onPointerDown={(event) => startPaneDrag("history", event)}
            onKeyDown={handleHistoryKeyDown}
            onDblClick={() => setHistoryWidth(DEFAULT_HISTORY_PX)}
          >
            <IconGrip
              size={14}
              class="text-muted-foreground/60 transition-colors group-hover:text-foreground group-focus-visible:text-foreground"
            />
          </div>
        </Show>

        <div class="landing-chat-pane">
          <Show
            when={activeSession()}
            keyed
            fallback={
              <DemoChatPanel
                initialMessages={[]}
                suggestions={[]}
                variant="drawer"
                class="landing-demo-chat"
                composer={{ placeholder: "Ask about routing or themes…" }}
                header={
                  <div class="landing-chat-header">
                    <img src={assetUrl("images/pelen-mark.svg")} alt="" width={18} height={18} />
                    <span>Assistant</span>
                    <span>Scripted replies</span>
                  </div>
                }
              />
            }
          >
            {(session) => (
              <DemoChatPanel
                initialMessages={session.messages}
                suggestions={[]}
                variant="drawer"
                class="landing-demo-chat"
                composer={{ placeholder: "Ask about routing or themes…" }}
                header={
                  <div class="landing-chat-header">
                    <img src={assetUrl("images/pelen-mark.svg")} alt="" width={18} height={18} />
                    <span>{session.summary.title}</span>
                    <span>Scripted replies</span>
                  </div>
                }
              />
            )}
          </Show>
        </div>
      </div>
    </div>
  );
}
