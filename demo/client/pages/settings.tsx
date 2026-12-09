import { AiSettingsPanel, PageHeader } from "@pelen/kit/ui";
import { aiSettingsClient } from "../trpc.js";

export function Settings() {
  return (
    <div class="space-y-5">
      <PageHeader
        title="AI Settings"
        description="Inspect provider status, usage ledger, budget utilization, and model overrides over tRPC v11."
      />
      <AiSettingsPanel client={aiSettingsClient} />
    </div>
  );
}
