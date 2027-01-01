import type { JSX } from "solid-js";
import { PageHeader } from "@pelen/kit/ui";
import { AiSettingsSection } from "../components/AiSettingsSection.tsx";

export function SettingsView(): JSX.Element {
  return (
    <div class="mx-auto flex w-full max-w-5xl flex-col gap-6 px-4 py-6 sm:px-6">
      <PageHeader
        title="Settings"
        description="Choose models, edit their fallback order, and check the providers."
      />
      <AiSettingsSection apiBase="/api" />
    </div>
  );
}
