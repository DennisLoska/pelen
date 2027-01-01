import { createAiSettings, toast, type AiSettingsController, type ToastOptions } from "@pelen/kit/ui";
import type { AiCapability } from "@pelen/kit/chat";
import { onCleanup } from "solid-js";
import { scopeNextToastTheme, usePreviewTheme } from "../../docs/theme-strip.js";
import { createDemoSettingsClient } from "../demo-data.js";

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

/** AI Settings controller over an in-memory client, already loading its first snapshot. */
export function createDemoSettings(capabilities: readonly AiCapability[]): AiSettingsController {
  const settings = createAiSettings({ client: createDemoSettingsClient(capabilities) });
  void settings.refresh();
  return settings;
}
