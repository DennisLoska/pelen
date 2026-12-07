import { AiSettingsPanel, PageHeader } from "pelen/ui";

export function Settings() {
  return (
    <div class="space-y-5">
      <PageHeader title="AI Settings" description="Inspect the provider ladder and choose a model override." />
      <AiSettingsPanel endpoint="/api/ai/settings" />
    </div>
  );
}
