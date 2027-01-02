# System telemetry

`@pelen/kit/system` streams live CPU, memory, GPU, and disk telemetry over Fetch-standard HTTP and SSE handlers with matching SolidJS metric cards and a status strip.

## Entry Points

| Entry Point | Runs on | Exports |
| --- | --- | --- |
| `@pelen/kit/system` | Browser and any server runtime | `SystemSnapshot`, `SystemTelemetryClient`, `createTelemetryHistory`, `fetchSystemSnapshot`, `sseSystemTelemetryClient`, `formatPercent`, `formatGib`, `formatBytesPerSec`, `formatTempC` |
| `@pelen/kit/system/server` | Any Fetch runtime (with a custom `SystemProbe`) | `createSystemSampler({ probe })`, `createSystemHandler`, `createSystemSSEHandler` |
| `@pelen/kit/system/native` | Host Entry Point (Node 22.13+, Bun, Deno) | `createNativeSystemProbe`, `createNativeSystemSampler` |

## Server setup

`createNativeSystemSampler()` from `@pelen/kit/system/native` collects CPU, memory, disk, and optional NVIDIA/AMD GPU metrics. It coalesces concurrent requests over `minIntervalMs` so bursts do not overload the host. On edge runtimes or custom environments, pass your own `SystemProbe` to `createSystemSampler({ probe })` from `@pelen/kit/system/server`.

Mount both `GET /api/system` and `GET /api/system/stream` in one line with `systemFeature()` from `@pelen/kit/server`, or wire the standalone Fetch handlers directly:

```ts
import { createPelenServer, systemFeature } from "@pelen/kit/server";
import { createNativeSystemSampler } from "@pelen/kit/system/native";
import { createSystemHandler, createSystemSSEHandler } from "@pelen/kit/system/server";

type Principal = { userId: string };
declare function verifySession(req: Request): Promise<Principal | null>;

const sampler = createNativeSystemSampler({
  minIntervalMs: 1000,
  includeHostname: false, // omitted by default for privacy
  enableGpu: true,
});

// Recommended: one-line mounting with shared authorize, Origin Guard, and error handling
export const pelenServer = createPelenServer<Principal>({
  authorize: verifySession,
  system: systemFeature<Principal>({ sampler, intervalMs: 2000 }),
});

// Or expose standalone Fetch handlers ((req: Request) => Promise<Response>):
export const handleSystemSnapshot = createSystemHandler({
  sampler,
  authorize: async (req) => (await verifySession(req)) !== null,
});

export const handleSystemStream = createSystemSSEHandler({
  sampler,
  intervalMs: 2000,
  heartbeatMs: 15_000,
  authorize: async (req) => (await verifySession(req)) !== null,
});
```

## Client and SSE transport

Use `sseSystemTelemetryClient` from any browser or server runtime for one-shot JSON snapshots and live `AsyncIterable` SSE streaming:

```ts
import { sseSystemTelemetryClient } from "@pelen/kit/system";

const client = sseSystemTelemetryClient("/api/system/stream", {
  snapshotEndpoint: "/api/system",
});

const latest = await client.snapshot();
console.log(latest.cpu.usagePercent, latest.memory.usedBytes);

const controller = new AbortController();
for await (const snapshot of client.stream?.(controller.signal) ?? []) {
  console.log(snapshot.cpu.usagePercent, snapshot.gpus.length);
  if (snapshot.cpu.usagePercent > 95) controller.abort();
}
```

## SolidJS UI components

Connect `createSystemTelemetry` from `@pelen/kit/ui` directly to `<SystemStatusStrip>` and one `<SystemMetricCard>` per host resource:

```tsx
import { SystemMetricCard, SystemStatusStrip, createSystemTelemetry } from "@pelen/kit/ui";

export function HostMonitor() {
  const telemetry = createSystemTelemetry({
    sseEndpoint: "/api/system/stream",
    endpoint: "/api/system",
    historyLength: 60,
  });

  return (
    <div class="grid gap-4">
      <SystemStatusStrip telemetry={telemetry} variant="bar" />
      <div class="grid gap-4 md:grid-cols-2">
        <SystemMetricCard metric="cpu" telemetry={telemetry} />
        <SystemMetricCard metric="ram" telemetry={telemetry} />
        <SystemMetricCard metric="gpu" telemetry={telemetry} />
        <SystemMetricCard metric="disk" telemetry={telemetry} />
      </div>
    </div>
  );
}
```

`SystemMetricCard` takes `metric` (`"cpu"`, `"gpu"`, `"ram"`, `"disk"`), `telemetry` or `snapshot`, `history`, `title` and `class`. The disk card headlines the fullest mount and plots total read and write throughput. `SystemStatusStrip` takes `metrics` to choose what it shows and in which order, for example `metrics={["gpu", "cpu"]}`; its tone covers only those. With several GPUs, the strip and the GPU card both show the busiest one.

To stream over tRPC instead of SSE, pass `client: trpcSystemTelemetryClient(trpc)` from `@pelen/kit/rpc` to `createSystemTelemetry({ client })` (see [RPC](rpc.md)).

## `SystemSnapshot` shape

```ts
import type { SystemSnapshot } from "@pelen/kit/system";
```

| Field | Shape & notes |
| --- | --- |
| `timestamp` | `number` - Unix epoch milliseconds when the sample was captured. |
| `platform` | `string` - OS identifier (`"linux"`, `"darwin"`, `"win32"`). |
| `hostname?` | `string` - Omitted unless `includeHostname: true` is enabled on the server. |
| `uptimeSec` | `number` - Host uptime in seconds. |
| `cpu` | `usagePercent`, per-core `cores[]`, 1/5/15m `loadAvg`, optional `temperatureC` and `model`. |
| `memory` | `totalBytes`, `usedBytes`, `freeBytes`, `cachedBytes`, `swapTotalBytes`, `swapUsedBytes`. |
| `gpus` | Array of GPU entries with `index`, `name`, `vendor`, `utilizationPercent`, `vramUsedBytes`, `vramTotalBytes`, and optional `temperatureC`, `powerWatts`, `powerLimitWatts`, `fanPercent`. |
| `disks` | Array of mount entries with `mount`, `totalBytes`, `usedBytes`, `availableBytes`, and optional `device`, `fsType`, `readBytesPerSec`, `writeBytesPerSec`, `iops`. |

## Security and hygiene

- Hostnames stay omitted by default (`includeHostname: false`) so telemetry endpoints never leak machine names.
- Always supply an `authorize` callback on internet-facing deployments.
- Native OS and GPU probes run via `execFile` with `shell: false` and bounded timeouts, never shell interpolation.
