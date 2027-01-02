import { createEffect, createMemo, createSignal, onCleanup, onMount, Show, type JSX } from "solid-js";
import { cn } from "../cn.js";
import { useChatSettings } from "../chat/chat-settings.js";
import { usePelenUi } from "../i18n/index.js";
import { IconAudio } from "../icons.js";
import { Spinner } from "../primitives/spinner.js";
import { createComposerLift } from "./create-composer-lift.js";
import type { VoiceController } from "./create-voice-controller.js";
import type { FloatingVadPosition, VoiceVadState } from "./types.js";
import { DEFAULT_VAD_SHORTCUT, matchesVadShortcut, parseVadShortcut } from "./vad-shortcut.js";

/** Props for {@link FloatingVadButton}. */
export interface FloatingVadButtonProps {
  /** Shared {@link VoiceController} whose continuous VAD state and toggle handler this button drives. */
  controller?: VoiceController;
  /** Controlled VAD lifecycle state when `controller` is omitted. @default "off" */
  state?: VoiceVadState;
  /** Controlled normalized microphone loudness (`0..1`) while active when `controller` is omitted. */
  level?: number;
  /** Controlled toggle callback when `controller` is omitted. */
  onToggle?: () => void;
  /** Hides the floating button visually while keeping the keyboard shortcut active. @default false */
  hidden?: boolean;
  /**
   * Anchor placement on screen: `"bottom-left"` or `"above-chat"` (stacked above {@link ChatLauncher}).
   * Falls back to {@link ChatSettingsController.floatingVadPosition} or `"bottom-left"`.
   */
  position?: FloatingVadPosition;
  /**
   * Keyboard shortcut that toggles VAD globally (for example `"Alt+V"`).
   * Pass `false` or `""` to disable the keyboard shortcut. Falls back to
   * {@link ChatSettingsController.vadShortcut} or {@link DEFAULT_VAD_SHORTCUT}.
   */
  shortcut?: string | false;
  /**
   * Whether to honor the nearest {@link ChatSettingsProvider} (`sttEnabled`, `vadEnabled`,
   * `showFloatingVadButton`, `floatingVadPosition`, `vadShortcut`).
   * @default true
   */
  respectSettings?: boolean;
  /**
   * Extra vertical offset added above the default bottom margin and `--pelen-bottom-nav-inset`.
   * Numbers are treated as pixels; strings accept any CSS length.
   */
  bottomOffset?: string | number;
  /** Accessible label override for the floating button. */
  label?: string;
  /** Additional classes merged onto the button. */
  class?: string;
}

const ZERO_UNITLESS_RE = /^[+-]?(?:0(?:\.0+)?|\.0+)$/;

function normalizeOffset(value: string | number | undefined): string | undefined {
  if (value === undefined) return undefined;
  if (typeof value === "number") {
    if (!Number.isFinite(value) || value === 0) return undefined;
    return `${value}px`;
  }
  const trimmed = value.trim();
  if (trimmed.length === 0 || ZERO_UNITLESS_RE.test(trimmed)) return undefined;
  return trimmed;
}

/**
 * Floating Voice Activity Detection (VAD) toggle button with global keyboard shortcut support.
 *
 * By default renders in the bottom-left corner (or `"above-chat"` stacked above {@link ChatLauncher}). On desktop it
 * stays clear of the {@link AppShell} sidebar (`--pelen-sidebar-inset`) and of a pushed {@link ChatSidebar}
 * (`--pelen-chat-inset`), and moves up instead of covering a mounted {@link ChatComposer}.
 * Inside a {@link ChatSettingsProvider}, it automatically stays inactive unless both speech-to-text
 * and VAD are enabled, hides visually when `showFloatingVadButton` is `false`, and keeps its global
 * keyboard shortcut (`Alt+V` by default) active even while hidden.
 *
 * @example
 * ```tsx
 * import { ChatSettingsProvider, FloatingVadButton, createVoiceController } from "@pelen/kit/ui";
 *
 * function VadButton() {
 *   // Below the provider, so the controller follows the settings.
 *   const voice = createVoiceController();
 *   return <FloatingVadButton controller={voice} />;
 * }
 *
 * export function App() {
 *   return (
 *     <ChatSettingsProvider defaults={{ vadEnabled: true }}>
 *       <VadButton />
 *     </ChatSettingsProvider>
 *   );
 * }
 * ```
 */
export function FloatingVadButton(props: FloatingVadButtonProps): JSX.Element {
  const ui = usePelenUi();
  const chatSettings = useChatSettings();
  const t = () => ui.messages().chat;

  const respectsSettings = (): boolean => props.respectSettings !== false && chatSettings !== undefined;
  const featureActive = (): boolean => {
    if (!respectsSettings()) return true;
    return chatSettings!.sttEnabled() && chatSettings!.vadEnabled();
  };

  const buttonVisible = (): boolean => {
    if (props.hidden || !featureActive()) return false;
    if (respectsSettings() && !chatSettings!.showFloatingVadButton()) return false;
    return true;
  };

  const effectivePosition = (): FloatingVadPosition =>
    props.position ?? (respectsSettings() ? chatSettings!.floatingVadPosition() : "bottom-left");

  const effectiveShortcut = createMemo<string>(() => {
    if (props.shortcut === false) return "";
    if (typeof props.shortcut === "string") return props.shortcut.trim();
    if (respectsSettings()) return chatSettings!.vadShortcut().trim();
    return DEFAULT_VAD_SHORTCUT;
  });

  const parsedShortcut = createMemo(() => parseVadShortcut(effectiveShortcut()));

  const vadState = (): VoiceVadState => props.state ?? props.controller?.vadState() ?? "off";
  const vadLevel = (): number => {
    const raw = props.level ?? props.controller?.vadLevel() ?? 0;
    return Number.isFinite(raw) ? Math.min(1, Math.max(0, raw)) : 0;
  };

  const triggerToggle = (): void => {
    if (!featureActive()) return;
    if (props.onToggle) {
      props.onToggle();
    } else if (props.controller) {
      void props.controller.toggleVad();
    }
  };

  // Stop active VAD automatically if settings disable STT or VAD.
  createEffect(() => {
    if (!featureActive() && props.controller?.vadActive()) {
      props.controller.stopVad();
    }
  });

  onMount(() => {
    if (typeof window === "undefined") return;
    const onKeyDown = (event: KeyboardEvent): void => {
      if (!featureActive()) return;
      const shortcut = parsedShortcut();
      if (!shortcut) return;
      if (matchesVadShortcut(event, shortcut)) {
        event.preventDefault();
        triggerToggle();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    onCleanup(() => window.removeEventListener("keydown", onKeyDown));
  });

  const accessibleLabel = (): string => {
    if (props.label) return props.label;
    switch (vadState()) {
      case "speech":
        return t().vadListeningSpeech;
      case "listening":
        return t().stopVad;
      case "transcribing":
        return t().transcribing;
      case "off":
      default:
        return t().startVad;
    }
  };

  const buttonTitle = (): string => {
    const shortcut = effectiveShortcut();
    const base = accessibleLabel();
    return shortcut ? `${base} (${shortcut})` : base;
  };

  const [buttonEl, setButtonEl] = createSignal<HTMLButtonElement>();
  const composerLift = createComposerLift(() => (buttonVisible() ? buttonEl() : undefined));

  const bottomStyle = (): string => {
    const extra = normalizeOffset(props.bottomOffset);
    const baseRem = effectivePosition() === "above-chat" ? "5rem" : "1rem";
    const terms = [baseRem, "var(--pelen-bottom-nav-inset, 0px)", "env(safe-area-inset-bottom, 0px)"];
    if (extra) terms.push(extra);
    if (composerLift()) terms.push(`${composerLift()}px`);
    return `calc(${terms.join(" + ")})`;
  };

  const isActive = (): boolean => vadState() !== "off";

  return (
    <Show when={buttonVisible()}>
      <button
        ref={setButtonEl}
        type="button"
        data-floating-vad-button=""
        data-vad-lift={composerLift() || undefined}
        data-vad-position={effectivePosition()}
        data-vad-state={vadState()}
        aria-label={accessibleLabel()}
        aria-pressed={isActive() ? "true" : "false"}
        title={buttonTitle()}
        onClick={triggerToggle}
        style={{
          bottom: bottomStyle(),
          "--pelen-vad-level": vadLevel().toFixed(3),
        }}
        class={cn(
          "fixed z-40 inline-flex h-12 w-12 items-center justify-center rounded-full shadow-lg transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2",
          effectivePosition() === "above-chat"
            ? "right-4 md:right-[calc(1rem+var(--pelen-chat-inset,0px))]"
            : "left-4 md:left-[calc(1rem+var(--pelen-sidebar-inset,0px))]",
          vadState() === "off" &&
            "border border-border bg-card/95 text-foreground hover:bg-accent hover:text-accent-foreground",
          vadState() === "listening" &&
            "bg-primary text-primary-foreground ring-4 ring-primary/25 hover:bg-primary/90",
          vadState() === "speech" &&
            "bg-destructive text-destructive-foreground ring-4 ring-destructive/35 hover:bg-destructive/90",
          vadState() === "transcribing" &&
            "bg-primary/90 text-primary-foreground ring-2 ring-primary/25",
          props.class,
        )}
      >
        <Show when={vadState() === "speech" || vadState() === "listening"}>
          <span
            aria-hidden="true"
            class={cn(
              "pointer-events-none absolute inset-0 rounded-full animate-[pelen-pulse-ring_1.4s_cubic-bezier(0,0,0.2,1)_infinite] motion-reduce:animate-none",
              vadState() === "speech" ? "bg-destructive/40" : "bg-primary/30",
            )}
          />
        </Show>
        <span class="relative inline-flex items-center justify-center">
          <Show
            when={vadState() === "transcribing"}
            fallback={<IconAudio size={20} />}
          >
            <Spinner size={18} label="" aria-hidden="true" />
          </Show>
        </span>
      </button>
    </Show>
  );
}
