import {
  Alert,
  AlertDescription,
  AlertTitle,
  Button,
  CpuCard,
  DiskCard,
  GpuCard,
  IconPause,
  IconPlay,
  IconRefresh,
  PageHeader,
  RamCard,
  SystemStatusStrip,
} from "@pelen/kit/ui";
import { Show } from "solid-js";
import { useDemoTelemetry } from "../telemetry-context.js";

export function Telemetry() {
  const telemetry = useDemoTelemetry();

  return (
    <div class="space-y-6">
      <PageHeader
        title="Telemetry"
        description="Live host hardware snapshots streamed over tRPC v11 from the shared @pelen/kit/system sampler."
        actions={
          <div class="flex flex-wrap items-center gap-2">
            <Button
              variant="outline"
              size="sm"
              onClick={() => telemetry.setPaused(prev => !prev)}
            >
              <Show when={telemetry.paused()} fallback={<IconPause size={14} class="mr-1.5" />}>
                <IconPlay size={14} class="mr-1.5" />
              </Show>
              {telemetry.paused() ? "Resume stream" : "Pause stream"}
            </Button>
            <Button variant="secondary" size="sm" onClick={() => void telemetry.refresh()}>
              <IconRefresh size={14} class="mr-1.5" />
              Refresh
            </Button>
          </div>
        }
      />

      <Show when={telemetry.error()}>
        {(err) => (
          <Alert variant="warning">
            <AlertTitle>Telemetry warning</AlertTitle>
            <AlertDescription>{err().message}</AlertDescription>
          </Alert>
        )}
      </Show>

      <div class="flex flex-wrap items-center justify-between gap-3">
        <SystemStatusStrip telemetry={telemetry} variant="compact" />
        <span class="font-mono text-xs text-muted-foreground tabular-nums">
          Samples collected: {telemetry.history().length}
        </span>
      </div>

      <div class="grid gap-4 lg:grid-cols-2">
        <CpuCard telemetry={telemetry} />
        <RamCard telemetry={telemetry} />
        <GpuCard telemetry={telemetry} />
        <DiskCard telemetry={telemetry} />
      </div>
    </div>
  );
}
