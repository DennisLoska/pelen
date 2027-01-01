import type { UiMessage } from "@pelen/kit/chat";
import {
  AttachmentStrip,
  Badge,
  BrowserSpeechSettings,
  Button,
  ChatActivityIndicator,
  ChatComposer,
  ChatLauncher,
  ChatMessage,
  ChatPanel,
  ChatPreferences,
  ChatSessionList,
  ChatSettingsProvider,
  ChatSidebar,
  ChatThread,
  FloatingVadButton,
  LocalVoiceModels,
  Markdown,
  ToolCallPill,
  VadSettings,
  VoiceModeSelect,
  cn,
  createLocalWebGpuEngine,
  createMemoryModelStore,
  createVoiceController,
  useChatSettings,
  type ChatPanelProps,
  type ChatSidebarMode,
  type ComposerAttachment,
  type VoiceController,
} from "@pelen/kit/ui";
import { PALETTES } from "@pelen/kit/themes";
import {
  Show,
  createSignal,
  createUniqueId,
  onCleanup,
  splitProps,
  type Component,
  type JSX,
} from "solid-js";
import { usePreviewTheme } from "../../docs/theme-strip.js";
import {
  createDemoChat,
  demoMessages,
  demoSessions,
  demoSuggestions,
} from "../demo-data.js";
import { usePreviewToast } from "./shared.js";

function Reply() {
  return <Markdown text={"**pelen** renders _safe_ Markdown.\n\n- lists\n- `code`\n- [links](https://example.com)"} />;
}

function SearchCall() {
  return (
    <ToolCallPill
      part={{ type: "tool", id: "call_1", name: "search_docs", args: { query: "chat sidebar" }, status: "done", summary: "3 results" }}
    />
  );
}

function Attachments() {
  const [files, setFiles] = createSignal<ComposerAttachment[]>([
    { id: "1", name: "report.pdf", size: 482_133, mimeType: "application/pdf", status: "ready" },
  ]);
  return <AttachmentStrip attachments={files()} onRemove={(id) => setFiles((all) => all.filter((f) => f.id !== id))} />;
}

function Composer() {
  const showToast = usePreviewToast();
  const [voiceState, setVoiceState] = createSignal<"idle" | "recording" | "transcribing">("idle");
  const [elapsedMs, setElapsedMs] = createSignal(0);
  const [files, setFiles] = createSignal<ComposerAttachment[]>([]);
  let intervalId: ReturnType<typeof setInterval> | undefined;
  let transcribeTimerId: ReturnType<typeof setTimeout> | undefined;
  const clearTimers = () => {
    if (intervalId !== undefined) {
      clearInterval(intervalId);
      intervalId = undefined;
    }
    if (transcribeTimerId !== undefined) {
      clearTimeout(transcribeTimerId);
      transcribeTimerId = undefined;
    }
  };
  onCleanup(clearTimers);
  const toggleVoice = () => {
    if (voiceState() === "idle") {
      clearTimers();
      setElapsedMs(0);
      setVoiceState("recording");
      const startedAt = Date.now();
      intervalId = setInterval(() => setElapsedMs(Date.now() - startedAt), 65);
    } else if (voiceState() === "recording") {
      clearTimers();
      setVoiceState("transcribing");
      transcribeTimerId = setTimeout(() => {
        setVoiceState("idle");
        setElapsedMs(0);
      }, 600);
    }
  };
  return (
    <ChatComposer class="w-full" onSend={(text) => showToast({ title: "Message sent", description: text })}
      attachments={files()} onRemoveAttachment={(id) => setFiles(all => all.filter(file => file.id !== id))}
      onAttach={(attached) => setFiles(all => [...all, ...Array.from(attached, file => ({ id: crypto.randomUUID(), name: file.name, size: file.size, mimeType: file.type, status: "ready" as const }))])}
      voice={{
        state: voiceState(),
        elapsedMs: elapsedMs(),
        onToggle: toggleVoice,
      }} />
  );
}

function Message() {
  return <ChatMessage message={demoMessages[1]!} />;
}

function Thread() {
  return <ChatThread messages={demoMessages} class="h-72 w-full" />;
}

function Sessions() {
  const [sessions, setSessions] = createSignal(demoSessions);
  const [active, setActive] = createSignal("s1");
  const [status, setStatus] = createSignal("");
  return (
    <div class="w-full max-w-xs overflow-hidden rounded-lg border border-border bg-card/40">
      <ChatSessionList
        sessions={sessions()}
        activeId={active()}
        onSelect={setActive}
        onNew={() => {
          const id = crypto.randomUUID();
          setSessions(all => [{ id, title: "New chat", updatedAt: Date.now(), messageCount: 0 }, ...all]);
          setActive(id);
        }}
        onRename={(id, title) => {
          setSessions(all => all.map(s => (s.id === id ? { ...s, title } : s)));
        }}
        sessionActions={(session) => [{
          id: "learn",
          label: "Learn from chat",
          onSelect: () => setStatus(`Learned from "${session.title}".`),
        }]}
        onDelete={(id) => {
          setSessions(all => all.filter(s => s.id !== id));
          if (active() === id) setActive("");
        }}
        onBulkDelete={(ids) => {
          const remove = new Set(ids);
          setSessions(all => all.filter(s => !remove.has(s.id)));
          if (remove.has(active())) setActive("");
        }}
        confirmDelete
      />
      <p role="status" class="min-h-8 border-t border-border px-3 py-2 text-xs text-muted-foreground">{status()}</p>
    </div>
  );
}

export function DemoChatPanel(props: Omit<ChatPanelProps, "chat"> & { initialMessages?: UiMessage[] }) {
  const [fixture, panel] = splitProps(props, ["initialMessages"]);
  const chat = createDemoChat(fixture.initialMessages);

  return (
    <ChatPanel
      chat={chat}
      title="Assistant · scripted"
      suggestions={demoSuggestions}
      class="h-96 w-full"
      {...panel}
    />
  );
}

function SidebarExample(props: { launcher?: boolean }) {
  const theme = usePreviewTheme();
  const [open, setOpen] = createSignal(false);
  const [mode, setMode] = createSignal<ChatSidebarMode>(props.launcher ? "overlay" : "push");
  const [width, setWidth] = createSignal(260);
  const chat = createDemoChat();
  const storageKey = "pelen-docs-width-" + createUniqueId();
  return <div
    data-theme={theme}
    class={cn("relative h-80 w-full overflow-hidden rounded-lg border border-border", theme && PALETTES[theme].scheme === "dark" && "dark")}
    style={theme ? { "color-scheme": PALETTES[theme].scheme } : undefined}
  >
    <div
      class="flex h-full flex-col md:pr-[var(--preview-chat-inset,0px)] md:transition-[padding-right] md:duration-[var(--pelen-chat-transition-duration,200ms)] md:ease-[var(--ease-out-expo)]"
      style={{ "--preview-chat-inset": open() && mode() === "push" ? `${width()}px` : "0px" }}
    >
      <div class="flex items-center justify-between border-b border-border px-4 py-2 text-xs text-muted-foreground">
        <span>Your application</span>
        <Show when={!props.launcher}>
          <div class="flex gap-1">
            <Button size="sm" variant={mode() === "overlay" ? "default" : "ghost"} onClick={() => setMode("overlay")}>Overlay</Button>
            <Button size="sm" variant={mode() === "push" ? "default" : "ghost"} onClick={() => setMode("push")}>Push</Button>
          </div>
        </Show>
      </div>
      <div class="p-4 text-sm text-muted-foreground">
        {props.launcher ? (
          <span>Click the launcher to open the assistant.</span>
        ) : (
          <Button onClick={() => setOpen(true)}>Open sidebar</Button>
        )}
      </div>
    </div>
    <Show when={props.launcher}>
      <ChatLauncher open={open()} onOpen={() => setOpen(true)} draggable={false} class="absolute" />
    </Show>
    <ChatSidebar
      open={open()}
      mode={mode()}
      publishInset={false}
      onWidthChange={setWidth}
      onClose={() => setOpen(false)}
      onNewChat={() => chat.reset()}
      class="absolute h-full max-w-full"
      minWidth={180}
      maxWidth={360}
      defaultWidth={260}
      storageKey={storageKey}
    >
      <ChatPanel chat={chat} variant="drawer" suggestions={["Say hello"]} />
    </ChatSidebar>
  </div>;
}

function ChatActivityPreview() {
  const [streaming, setStreaming] = createSignal(true);
  return (
    <div class="grid w-full max-w-md gap-3">
      <ChatActivityIndicator
        streaming={streaming()}
        label="Drafting reply…"
        steps={[
          { type: "tool", id: "t1", name: "search_docs", args: { query: "guardrails" }, status: "done", summary: "4 matches" },
          ...(streaming()
            ? [{ type: "tool" as const, id: "t2", name: "fetch_telemetry", args: { scope: "host" }, status: "running" as const, activityLabel: "Sampling system metrics…" }]
            : [{ type: "tool" as const, id: "t2", name: "fetch_telemetry", args: { scope: "host" }, status: "done" as const, summary: "CPU 38% · GPU 62%" }]),
        ]}
      />
      <div>
        <Button size="sm" variant="outline" onClick={() => setStreaming((v) => !v)}>
          {streaming() ? "Mark complete" : "Resume streaming"}
        </Button>
      </div>
    </div>
  );
}

const withChatSettings = (blocks: () => JSX.Element): Component => () => (
  <ChatSettingsProvider persist={false} defaults={{ vadEnabled: true }}>
    <div class="w-full">{blocks()}</div>
  </ChatSettingsProvider>
);

/** A voice controller whose downloads finish without the network. */
const withVoice = (blocks: (voice: VoiceController) => JSX.Element): Component => () => {
  const store = createMemoryModelStore();
  const voice = createVoiceController({
    persistMode: false,
    transcribeAudio: async () => ({ text: "" }),
    localEngine: createLocalWebGpuEngine({
      store,
      detectRuntime: async () => ({
        webgpuSupported: true,
        webgpuAdapterAvailable: true,
        wasmSupported: true,
        executionProvider: "webgpu",
        statusMessage: "WebGPU acceleration available.",
      }),
    }),
    localModels: {
      store,
      download: async (model) => {
        for (const file of model.files) await store.put(file.url, new Uint8Array([1, 2, 3]), file.contentType);
        return {};
      },
    },
  });
  return <div class="w-full">{blocks(voice)}</div>;
};

function ChatSettingsSummary() {
  const settings = useChatSettings();
  return (
    <div class="flex flex-wrap items-center gap-2">
      <Badge variant={settings?.showFloatingButton() ? "default" : "outline"}>
        Launcher: {settings?.showFloatingButton() ? "On" : "Off"}
      </Badge>
      <Badge variant={settings?.allowAttachments() ? "default" : "outline"}>
        Uploads: {settings?.allowAttachments() ? "On" : "Off"}
      </Badge>
      <Badge variant={settings?.sttEnabled() ? "default" : "outline"}>
        STT: {settings?.sttEnabled() ? "On" : "Off"}
      </Badge>
    </div>
  );
}

function ChatSettingsProviderPreview() {
  return (
    <ChatSettingsProvider persist={false}>
      <div class="grid w-full gap-4">
        <ChatSettingsSummary />
        <ChatPreferences />
      </div>
    </ChatSettingsProvider>
  );
}

function FloatingVadButtonPreview() {
  const [state, setState] = createSignal<"off" | "listening" | "speech">("off");
  const next = () =>
    setState((prev) => (prev === "off" ? "listening" : prev === "listening" ? "speech" : "off"));
  return (
    <div class="relative flex min-h-24 items-center justify-between gap-4 rounded-lg border border-border bg-muted/20 p-4">
      <div class="flex flex-col gap-1">
        <span class="text-sm font-medium text-foreground">Voice Activity Detection</span>
        <span class="text-xs text-muted-foreground">
          State: <code>{state()}</code> (press Alt+V or click the floating button)
        </span>
      </div>
      <FloatingVadButton
        state={state()}
        onToggle={next}
        respectSettings={false}
        class="static"
      />
    </div>
  );
}

export const chatPreviews: Record<string, Component> = {
  "markdown": Reply,
  "tool-call-pill": SearchCall,
  "attachment-strip": Attachments,
  "chat-composer": Composer,
  "chat-message": Message,
  "chat-thread": Thread,
  "chat-session-list": Sessions,
  "chat-panel": DemoChatPanel,
  "chat-launcher": () => <SidebarExample launcher />,
  "chat-sidebar": () => <SidebarExample />,
  "chat-preferences": withChatSettings(() => <ChatPreferences />),
  "vad-settings": withChatSettings(() => <VadSettings />),
  "voice-mode-select": withVoice((voice) => <VoiceModeSelect controller={voice} />),
  "browser-speech-settings": withVoice((voice) => <BrowserSpeechSettings controller={voice} />),
  "local-voice-models": withVoice((voice) => <LocalVoiceModels controller={voice} />),
  "chat-settings-provider": ChatSettingsProviderPreview,
  "floating-vad-button": FloatingVadButtonPreview,
  "chat-activity-indicator": ChatActivityPreview,
};
