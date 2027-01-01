import { toast, type ToastOptions } from "@pelen/kit/ui";
import type { AiVoiceSettingsSnapshot } from "@pelen/kit/chat";
import { onCleanup } from "solid-js";
import { scopeNextToastTheme, usePreviewTheme } from "../../docs/theme-strip.js";

export function usePreviewToast(): (opts: ToastOptions) => number {
  const theme = usePreviewTheme();
  const pendingCleanups = new Map<number, () => void>();
  onCleanup(() => {
    for (const cancel of Array.from(pendingCleanups.values())) cancel();
    pendingCleanups.clear();
  });
  return (opts: ToastOptions) => {
    const id = toast(opts);
    if (theme) {
      let settled = false;
      const cancel = scopeNextToastTheme(id, theme, () => {
        settled = true;
        pendingCleanups.delete(id);
      });
      if (!settled) pendingCleanups.set(id, cancel);
    }
    return id;
  };
}

export const DEMO_VOICE_SETTINGS: AiVoiceSettingsSnapshot = {
  source: "defaults",
  editable: true,
  effective: { provider: "openai", model: "gpt-4o-mini-transcribe" },
  effectiveStatus: { state: "ready" },
  override: null,
  providers: [
    {
      id: "openai",
      kind: "openai",
      configured: true,
      state: "ready",
      defaultModel: "gpt-4o-mini-transcribe",
    },
    {
      id: "gemini",
      kind: "gemini",
      configured: false,
      state: "unconfigured",
      defaultModel: "gemini-4-hydrogen",
    },
  ],
  catalog: [
    {
      provider: "openai",
      model: "gpt-4o-mini-transcribe",
      label: "GPT-4o mini Transcribe",
      description: "Fast, low-cost speech-to-text.",
      default: true,
    },
    {
      provider: "openai",
      model: "gpt-4o-transcribe",
      label: "GPT-4o Transcribe",
      description: "High-accuracy speech-to-text.",
    },
    {
      provider: "gemini",
      model: "gemini-4-hydrogen",
      label: "Gemini 4 Hydrogen",
      description: "Fast multimodal audio transcription.",
      default: true,
    },
  ],
  routes: [
    { provider: "openai", model: "gpt-4o-mini-transcribe" },
    { provider: "gemini", model: "gemini-4-hydrogen" },
  ],
};
